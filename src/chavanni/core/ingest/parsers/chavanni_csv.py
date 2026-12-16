"""Universal Chavanni CSV parser for Indian stocks, MFs, SGB, EPF, PPF, and opening lots."""

from __future__ import annotations

import csv
import io
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from chavanni.core.ingest.models import (
    IngestionError,
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "chavanni-csv-v2"

PAN_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")
ALLOWED_KINDS = frozenset({"equity", "etf", "mutual_fund", "sgb", "epf", "ppf", "custom"})
ALLOWED_EVENT_TYPES = frozenset(
    {
        "OPENING_LOT",
        "BUY",
        "SELL",
        "DIVIDEND",
        "DIVIDEND_REINVEST",
        "SWITCH_IN",
        "SWITCH_IN_MERGER",
        "SWITCH_OUT",
        "SWITCH_OUT_MERGER",
        "SEGREGATION",
        "REDEMPTION",
        "SGB_ISSUE",
        "CONTRIBUTION",
        "WITHDRAWAL",
        "INTEREST",
        "VALUATION",
        "TRANSFER_IN",
        "TRANSFER_OUT",
        "RSU_VEST",
    }
)


def _parse_date(val: str, row_num: int) -> date:
    s = val.strip()
    if not s:
        raise IngestionError(f"Chavanni CSV row {row_num}: missing trade_date.")
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d-%b-%Y"):
        try:
            return datetime.strptime(s[:11].strip(), fmt).date()
        except ValueError:
            continue
    try:
        return date.fromisoformat(s[:10])
    except ValueError as exc:
        raise IngestionError(f"Chavanni CSV row {row_num}: invalid trade_date '{s}'.") from exc


def _parse_non_neg_decimal(val: str, field: str, row_num: int, default: str) -> Decimal:
    raw = val.replace(",", "").strip() or default
    try:
        dec = Decimal(raw)
    except InvalidOperation as exc:
        raise IngestionError(f"Chavanni CSV row {row_num}: invalid {field} '{val}'.") from exc
    if not dec.is_finite() or dec < Decimal("0"):
        raise IngestionError(f"Chavanni CSV row {row_num}: {field} must be finite and >= 0.")
    return dec


def parse_chavanni_csv(data: bytes) -> ParsedStatement:
    """Parse universal Chavanni CSV (account,pan,kind,isin,ticker,name,event_type,trade_date,quantity,price,amount,fees)."""
    text = data.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise IngestionError("Chavanni CSV is empty or missing a header row.")

    headers = {str(h).strip().lower() for h in reader.fieldnames if h}
    if "trade_date" not in headers:
        raise IngestionError("Chavanni CSV missing required 'trade_date' column.")
    if not (headers & {"name", "ticker", "isin"}):
        raise IngestionError("Chavanni CSV must contain at least one of 'name', 'ticker', or 'isin'.")

    accounts_map: dict[str, ParsedAccount] = {}
    instruments: dict[str, ParsedInstrument] = {}
    events: list[ParsedEvent] = []
    warnings: list[str] = []
    seen_occ: dict[tuple[str, str], int] = defaultdict(int)

    for row_num, raw in enumerate(reader, start=2):
        row = {str(k).strip().lower(): str(v or "").strip() for k, v in raw.items() if k}
        if not any(row.values()):
            continue

        ev_type = (row.get("event_type") or "BUY").upper()
        if ev_type not in ALLOWED_EVENT_TYPES:
            raise IngestionError(f"Chavanni CSV row {row_num}: unsupported event_type '{ev_type}'.")

        inst_kind = (row.get("kind") or "equity").lower()
        if inst_kind not in ALLOWED_KINDS:
            raise IngestionError(f"Chavanni CSV row {row_num}: unsupported asset kind '{inst_kind}'.")

        isin = row.get("isin", "").upper() or None
        ticker = row.get("ticker", "").upper() or None
        name = row.get("name") or ticker or isin or ""
        if not name:
            raise IngestionError(f"Chavanni CSV row {row_num}: missing instrument name, ticker, and isin.")

        pan = row.get("pan", "").upper() or None
        if pan is not None and not PAN_RE.match(pan):
            raise IngestionError(f"Chavanni CSV row {row_num}: invalid PAN format '{pan}'.")

        ext_acc = row.get("account") or ("MANUAL" if not pan else f"MANUAL-{pan[-4:]}")
        institution = row.get("institution") or ("Manual" if inst_kind in ("epf", "ppf", "custom") else "Broker")
        acc_kind = "fixed_income" if inst_kind in ("epf", "ppf", "custom") else "demat"
        acc_key = f"{acc_kind}:{institution}:{ext_acc}"

        if acc_key not in accounts_map:
            accounts_map[acc_key] = ParsedAccount(
                account_key=acc_key,
                kind=acc_kind,
                institution=institution,
                external_id=ext_acc,
                detected_pan=pan,
            )

        inst_key = isin or f"{inst_kind.upper()}:{ticker or name.upper()}"
        if inst_key not in instruments:
            instruments[inst_key] = ParsedInstrument(
                instrument_key=inst_key,
                kind=inst_kind,
                isin=isin,
                amfi_code=row.get("amfi_code") or None,
                ticker=ticker,
                exchange=row.get("exchange") or ("NSE" if inst_kind in ("equity", "etf") else None),
                name=name,
            )

        t_date = _parse_date(row.get("trade_date", ""), row_num)
        qty = _parse_non_neg_decimal(row.get("quantity", ""), "quantity", row_num, "1")
        if qty == Decimal("0") and ev_type not in ("DIVIDEND", "CONTRIBUTION", "INTEREST", "VALUATION"):
            raise IngestionError(f"Chavanni CSV row {row_num}: quantity must be > 0 for {ev_type}.")
        price = _parse_non_neg_decimal(row.get("price", ""), "price", row_num, "0")
        default_amt = str((qty * price).quantize(Decimal("0.01")))
        amount = _parse_non_neg_decimal(row.get("amount", ""), "amount", row_num, default_amt)
        fees = _parse_non_neg_decimal(row.get("fees", ""), "fees", row_num, "0")

        dkey = compute_dedup_key(
            event_type=ev_type,
            instrument_key=inst_key,
            trade_date=t_date,
            quantity=qty,
            amount=amount,
        )
        occ = seen_occ[(acc_key, dkey)]
        seen_occ[(acc_key, dkey)] += 1
        events.append(
            ParsedEvent(
                account_key=acc_key,
                instrument_key=inst_key,
                event_type=ev_type,
                trade_date=t_date,
                settle_date=None,
                quantity=qty,
                price=price,
                amount=amount,
                fees=fees,
                dedup_key=dkey,
                occurrence_index=occ,
                description=f"CSV {ev_type} {name}",
            )
        )

    if not events:
        warnings.append("Chavanni CSV contained no transaction rows.")

    return ParsedStatement(
        source_kind="chavanni_csv",
        parser_version=PARSER_VERSION,
        accounts=list(accounts_map.values()),
        instruments=instruments,
        events=events,
        snapshots=[],
        warnings=warnings,
    )
