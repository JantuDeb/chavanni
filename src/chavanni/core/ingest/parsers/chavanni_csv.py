"""Universal Chavanni CSV parser for Indian stocks, MFs, SGB, EPF, PPF, and opening lots."""

from __future__ import annotations

import csv
import io
from collections import defaultdict
from datetime import date
from decimal import Decimal

from chavanni.core.ingest.models import (
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "chavanni-csv-v1"


def parse_chavanni_csv(data: bytes) -> ParsedStatement:
    """Parse universal Chavanni CSV (account,pan,kind,isin,ticker,name,event_type,trade_date,quantity,price,amount,fees)."""
    text = data.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))

    accounts_map: dict[str, ParsedAccount] = {}
    instruments: dict[str, ParsedInstrument] = {}
    events: list[ParsedEvent] = []
    seen_occ: dict[tuple[str, str], int] = defaultdict(int)

    for raw in reader:
        row = {str(k).strip().lower(): str(v or "").strip() for k, v in raw.items() if k}
        ev_type = (row.get("event_type") or "BUY").upper()
        inst_kind = (row.get("kind") or "equity").lower()
        isin = row.get("isin", "").upper() or None
        ticker = row.get("ticker", "").upper() or None
        name = row.get("name") or ticker or isin or "Asset"
        pan = row.get("pan", "").upper() or None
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

        t_date = date.fromisoformat(row["trade_date"])
        qty = abs(Decimal(row.get("quantity") or "1"))
        price = abs(Decimal(row.get("price") or "0"))
        amount = abs(Decimal(row.get("amount") or str((qty * price).quantize(Decimal("0.01")))))
        fees = abs(Decimal(row.get("fees") or "0"))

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

    return ParsedStatement(
        source_kind="chavanni_csv",
        parser_version=PARSER_VERSION,
        accounts=list(accounts_map.values()),
        instruments=instruments,
        events=events,
        snapshots=[],
    )
