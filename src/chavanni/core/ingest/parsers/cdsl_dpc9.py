"""CDSL Easi DPC9 tilde-delimited statement parser (holdings snapshots + transactions)."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal

from chavanni.core.ingest.models import (
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedSnapshot,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "cdsl-dpc9-v1"


def _parse_dpc9_date(val: str) -> date:
    s = val.strip()
    for fmt in ("%d%m%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return date.fromisoformat(s)


def parse_cdsl_dpc9(data: bytes) -> ParsedStatement:
    """Parse CDSL Easi DPC9 line-typed (~-separated) statement text."""
    text = data.decode("utf-8-sig", errors="replace")
    bo_id = "CDSL-DEMAT"
    pan: str | None = None
    stmt_date = date.today()

    instruments: dict[str, ParsedInstrument] = {}
    events: list[ParsedEvent] = []
    snapshots: list[ParsedSnapshot] = []
    seen_occ: dict[str, int] = defaultdict(int)

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split("~")]
        rec = parts[0]

        if rec == "01" and len(parts) >= 3:
            # 01~BO_ID~PAN~AS_OF_DATE
            bo_id = parts[1] or bo_id
            if len(parts) >= 3 and parts[2]:
                pan = parts[2].upper()
            if len(parts) >= 4 and parts[3]:
                stmt_date = _parse_dpc9_date(parts[3])
        elif rec == "04" and len(parts) >= 4:
            # 04~ISIN~NAME~UNITS[~VALUE][~AS_OF]
            isin = parts[1].upper()
            name = parts[2] or isin
            units = Decimal(parts[3] or "0")
            val = Decimal(parts[4]) if len(parts) >= 5 and parts[4] else None
            snap_d = _parse_dpc9_date(parts[5]) if len(parts) >= 6 and parts[5] else stmt_date
            acc_key = f"demat:CDSL:{bo_id}"
            if isin not in instruments:
                instruments[isin] = ParsedInstrument(
                    instrument_key=isin,
                    kind="equity",
                    isin=isin,
                    amfi_code=None,
                    ticker=None,
                    exchange="NSE",
                    name=name,
                )
            snapshots.append(
                ParsedSnapshot(
                    account_key=acc_key,
                    instrument_key=isin,
                    as_of=snap_d,
                    reported_units=units,
                    reported_value=val,
                )
            )
        elif rec == "05" and len(parts) >= 6:
            # 05~ISIN~NAME~DR_CR~DATE~QTY[~PRICE]
            isin = parts[1].upper()
            name = parts[2] or isin
            drcr = parts[3].upper()
            t_date = _parse_dpc9_date(parts[4])
            qty = abs(Decimal(parts[5] or "0"))
            price = Decimal(parts[6]) if len(parts) >= 7 and parts[6] else Decimal("0")
            amt = (qty * price).quantize(Decimal("0.01"))
            ev_type = "TRANSFER_IN" if drcr in ("CR", "IN", "C", "BUY") else "TRANSFER_OUT"
            acc_key = f"demat:CDSL:{bo_id}"
            if isin not in instruments:
                instruments[isin] = ParsedInstrument(
                    instrument_key=isin,
                    kind="equity",
                    isin=isin,
                    amfi_code=None,
                    ticker=None,
                    exchange="NSE",
                    name=name,
                )
            dkey = compute_dedup_key(
                event_type=ev_type,
                instrument_key=isin,
                trade_date=t_date,
                quantity=qty,
                amount=amt,
            )
            occ = seen_occ[dkey]
            seen_occ[dkey] += 1
            events.append(
                ParsedEvent(
                    account_key=acc_key,
                    instrument_key=isin,
                    event_type=ev_type,
                    trade_date=t_date,
                    settle_date=None,
                    quantity=qty,
                    price=price,
                    amount=amt,
                    dedup_key=dkey,
                    occurrence_index=occ,
                    description=f"CDSL DPC9 {drcr} {name}",
                )
            )

    acc_key = f"demat:CDSL:{bo_id}"
    accounts = [
        ParsedAccount(
            account_key=acc_key,
            kind="demat",
            institution="CDSL",
            external_id=bo_id,
            detected_pan=pan,
            coverage_end=stmt_date,
        )
    ]
    return ParsedStatement(
        source_kind="cdsl_dpc9",
        parser_version=PARSER_VERSION,
        accounts=accounts,
        instruments=instruments,
        events=events,
        snapshots=snapshots,
    )
