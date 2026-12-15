"""Zerodha Console Tradebook CSV and XLSX parser."""

from __future__ import annotations

import csv
import io
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal

import openpyxl

from chavanni.core.ingest.models import (
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "zerodha-v1"


def _parse_date(val: object) -> date:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val).strip()
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return date.fromisoformat(s[:10])


def _rows_from_csv(data: bytes) -> list[dict[str, str]]:
    text = data.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    return [
        {str(k).strip().lower().replace(" ", "_"): str(v or "").strip() for k, v in row.items() if k}
        for row in reader
    ]


def _rows_from_xlsx(data: bytes) -> list[dict[str, object]]:
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers: list[str] | None = None
    out: list[dict[str, object]] = []
    for raw in rows_iter:
        cells = [c for c in raw]
        if headers is None:
            norm = [str(c or "").strip().lower().replace(" ", "_") for c in cells]
            if "symbol" in norm and ("trade_date" in norm or "order_execution_time" in norm):
                headers = norm
            continue
        if not any(cells):
            continue
        row = {headers[i]: cells[i] for i in range(min(len(headers), len(cells))) if headers[i]}
        if row.get("symbol"):
            out.append(row)
    wb.close()
    return out


def parse_zerodha_tradebook(data: bytes, *, is_xlsx: bool = False) -> ParsedStatement:
    """Parse Zerodha Console equity/ETF tradebook CSV or XLSX."""
    rows = _rows_from_xlsx(data) if is_xlsx else _rows_from_csv(data)
    acc_key = "broker:Zerodha:DEFAULT"
    instruments: dict[str, ParsedInstrument] = {}
    events: list[ParsedEvent] = []
    seen_occ: dict[str, int] = defaultdict(int)
    min_d: date | None = None
    max_d: date | None = None

    for row in rows:
        symbol = str(row.get("symbol") or "").strip().upper()
        if not symbol:
            continue
        isin = str(row.get("isin") or "").strip().upper() or None
        exchange = str(row.get("exchange") or "NSE").strip().upper()
        trade_type = str(row.get("trade_type") or "").strip().lower()
        event_type = "BUY" if trade_type in ("buy", "b") else "SELL"
        t_date = _parse_date(row.get("trade_date") or row.get("order_execution_time"))
        qty = abs(Decimal(str(row.get("quantity") or "0")))
        price = abs(Decimal(str(row.get("price") or "0")))
        if qty <= Decimal("0"):
            continue
        amount = (qty * price).quantize(Decimal("0.01"))
        trade_id = str(row.get("trade_id") or "").strip()

        min_d = t_date if min_d is None or t_date < min_d else min_d
        max_d = t_date if max_d is None or t_date > max_d else max_d

        inst_key = isin or f"{exchange}:{symbol}"
        if inst_key not in instruments:
            kind = "etf" if "BEES" in symbol or "ETF" in symbol else ("sgb" if symbol.startswith("SGB") else "equity")
            instruments[inst_key] = ParsedInstrument(
                instrument_key=inst_key,
                kind=kind,
                isin=isin,
                amfi_code=None,
                ticker=symbol,
                exchange=exchange,
                name=symbol,
            )

        dkey = compute_dedup_key(
            event_type=event_type,
            instrument_key=inst_key,
            trade_date=t_date,
            quantity=qty,
            amount=amount,
        )
        occ = seen_occ[dkey]
        seen_occ[dkey] += 1
        events.append(
            ParsedEvent(
                account_key=acc_key,
                instrument_key=inst_key,
                event_type=event_type,
                trade_date=t_date,
                settle_date=None,
                quantity=qty,
                price=price,
                amount=amount,
                dedup_key=dkey,
                occurrence_index=occ,
                detail={"trade_id": trade_id, "exchange": exchange},
                description=f"Zerodha {event_type} {symbol}",
            )
        )

    accounts = [
        ParsedAccount(
            account_key=acc_key,
            kind="demat",
            institution="Zerodha",
            external_id="ZERODHA-PRIMARY",
            detected_pan=None,
            coverage_start=min_d,
            coverage_end=max_d,
        )
    ]
    return ParsedStatement(
        source_kind="zerodha_tradebook",
        parser_version=PARSER_VERSION,
        accounts=accounts,
        instruments=instruments,
        events=events,
        snapshots=[],
    )
