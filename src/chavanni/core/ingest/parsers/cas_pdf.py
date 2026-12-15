"""CAMS / KFintech CAS PDF parser powered by casparser + casparser-isin."""

from __future__ import annotations

import io
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal

import casparser
from casparser.enums import TransactionType
from casparser_isin import MFISINDb

from chavanni.core.ingest.models import (
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedSnapshot,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "cas-v1"

TXN_MAP: dict[str, str] = {
    "PURCHASE": "BUY",
    "PURCHASE_SIP": "BUY",
    "REDEMPTION": "SELL",
    "DIVIDEND_REINVEST": "DIVIDEND_REINVEST",
    "DIVIDEND_PAYOUT": "DIVIDEND",
    "SWITCH_IN": "SWITCH_IN",
    "SWITCH_IN_MERGER": "SWITCH_IN_MERGER",
    "SWITCH_OUT": "SWITCH_OUT",
    "SWITCH_OUT_MERGER": "SWITCH_OUT",
    "SEGREGATION": "SEGREGATION",
    "BONUS": "BUY",
    "GIFT_IN": "TRANSFER_IN",
    "GIFT_OUT": "TRANSFER_OUT",
    "TRANSMISSION_IN": "TRANSFER_IN",
    "TRANSMISSION_OUT": "TRANSFER_OUT",
}


def _parse_date(val: str | date | None) -> date | None:
    if val is None:
        return None
    if isinstance(val, date):
        return val
    s = str(val).strip()
    for fmt in ("%Y-%m-%d", "%d-%b-%Y", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return date.fromisoformat(s)


def _dec(val: object, default: Decimal = Decimal("0")) -> Decimal:
    if val is None or val == "":
        return default
    return Decimal(str(val))


def _infer_plan_option(name: str) -> tuple[str, str]:
    low = name.lower()
    plan = "direct" if "direct" in low else ("regular" if "regular" in low else "direct")
    option = "idcw" if ("idcw" in low or "dividend" in low) else "growth"
    return plan, option


def parse_cas_pdf(data: bytes, *, password: str | None = None) -> ParsedStatement:
    """Parse CAMS or KFintech CAS PDF bytes into normalized accounts, events, and snapshots."""
    cas_data = casparser.read_cas_pdf(io.BytesIO(data), password=password or "", output="dict")
    file_type = str(cas_data.get("file_type") or "CAMS").upper()
    source_kind = "cas_kfintech" if "KFIN" in file_type else "cas_cams"

    stmt_period = cas_data.get("statement_period") or {}
    cov_start = _parse_date(stmt_period.get("from"))
    cov_end = _parse_date(stmt_period.get("to"))

    accounts: list[ParsedAccount] = []
    instruments: dict[str, ParsedInstrument] = {}
    events: list[ParsedEvent] = []
    snapshots: list[ParsedSnapshot] = []
    warnings: list[str] = []

    folios = cas_data.get("folios") or []
    with MFISINDb() as isin_db:
        for folio in folios:
            folio_no = str(folio.get("folio") or "").strip()
            if not folio_no:
                continue
            amc = str(folio.get("amc") or "Mutual Fund").strip()
            pan_raw = folio.get("PAN")
            pan = str(pan_raw).strip().upper() if pan_raw else None
            acc_key = f"mf_folio:{amc}:{folio_no}"
            accounts.append(
                ParsedAccount(
                    account_key=acc_key,
                    kind="mf_folio",
                    institution=amc,
                    external_id=folio_no,
                    detected_pan=pan,
                    holding_pattern="single",
                    coverage_start=cov_start,
                    coverage_end=cov_end,
                )
            )

            seen_occ: dict[str, int] = defaultdict(int)
            for scheme in folio.get("schemes") or []:
                scheme_name = str(scheme.get("scheme") or "").strip()
                isin = scheme.get("isin") or None
                amfi = str(scheme.get("amfi")) if scheme.get("amfi") else None
                scheme_type = scheme.get("type") or None

                if isin and (not amfi or not scheme_type):
                    rows = isin_db.direct_isin_lookup(isin)
                    if rows:
                        amfi = amfi or str(rows[0]["amfi_code"] or "") or None
                        scheme_type = scheme_type or rows[0]["type"]

                inst_key = isin or f"MF:{amfi or re.sub(r'\\s+', '_', scheme_name.upper())}"
                plan_type, option_type = _infer_plan_option(scheme_name)
                if inst_key not in instruments:
                    instruments[inst_key] = ParsedInstrument(
                        instrument_key=inst_key,
                        kind="mutual_fund",
                        isin=isin,
                        amfi_code=amfi,
                        ticker=None,
                        exchange="AMFI",
                        name=scheme_name,
                        amc=amc,
                        category=scheme_type,
                        plan_type=plan_type,
                        option_type=option_type,
                    )

                # Group stamp duty and STT rows by date so they attach to primary txns
                txns = scheme.get("transactions") or []
                stamp_by_date: dict[date, Decimal] = defaultdict(Decimal)
                stt_by_date: dict[date, Decimal] = defaultdict(Decimal)
                primary_txns: list[tuple[dict, str, date]] = []

                for txn in txns:
                    t_date = _parse_date(txn.get("date"))
                    if t_date is None:
                        continue
                    raw_type = str(txn.get("type") or "UNKNOWN")
                    if isinstance(txn.get("type"), TransactionType):
                        raw_type = txn["type"].name
                    raw_type = raw_type.split(".")[-1].upper()
                    amt = abs(_dec(txn.get("amount")))

                    if raw_type == "STAMP_DUTY_TAX":
                        stamp_by_date[t_date] += amt
                        continue
                    if raw_type == "STT_TAX":
                        stt_by_date[t_date] += amt
                        continue
                    if raw_type in ("TDS_TAX", "MISC", "UNKNOWN"):
                        continue

                    mapped = TXN_MAP.get(raw_type)
                    if not mapped:
                        warnings.append(f"Skipped unsupported CAS transaction type {raw_type} in folio {folio_no}")
                        continue
                    primary_txns.append((txn, mapped, t_date))

                for txn, mapped, t_date in primary_txns:
                    units = abs(_dec(txn.get("units")))
                    amt = abs(_dec(txn.get("amount")))
                    nav = abs(_dec(txn.get("nav")))
                    if units == Decimal("0") and mapped != "DIVIDEND":
                        continue

                    fees = Decimal("0")
                    detail: dict = {"description": str(txn.get("description") or "")}
                    if mapped in ("BUY", "SWITCH_IN") and stamp_by_date.get(t_date, Decimal("0")) > 0:
                        fees = stamp_by_date.pop(t_date)
                    if mapped in ("SELL", "SWITCH_OUT") and stt_by_date.get(t_date, Decimal("0")) > 0:
                        detail["stt"] = str(stt_by_date.pop(t_date))

                    dkey = compute_dedup_key(
                        event_type=mapped,
                        instrument_key=inst_key,
                        trade_date=t_date,
                        quantity=units,
                        amount=amt,
                    )
                    occ = seen_occ[dkey]
                    seen_occ[dkey] += 1
                    events.append(
                        ParsedEvent(
                            account_key=acc_key,
                            instrument_key=inst_key,
                            event_type=mapped,
                            trade_date=t_date,
                            settle_date=None,
                            quantity=units,
                            price=nav,
                            amount=amt,
                            fees=fees,
                            dedup_key=dkey,
                            occurrence_index=occ,
                            detail=detail,
                            description=detail["description"],
                        )
                    )

                # Closing snapshot for Reconcile
                close_units = scheme.get("close")
                val_obj = scheme.get("valuation") or {}
                snap_date = _parse_date(val_obj.get("date")) or cov_end
                if close_units is not None and snap_date is not None:
                    snapshots.append(
                        ParsedSnapshot(
                            account_key=acc_key,
                            instrument_key=inst_key,
                            as_of=snap_date,
                            reported_units=_dec(close_units),
                            reported_value=(
                                _dec(val_obj.get("value")) if val_obj.get("value") is not None else None
                            ),
                        )
                    )

    return ParsedStatement(
        source_kind=source_kind,
        parser_version=PARSER_VERSION,
        accounts=accounts,
        instruments=instruments,
        events=events,
        snapshots=snapshots,
        warnings=warnings,
    )
