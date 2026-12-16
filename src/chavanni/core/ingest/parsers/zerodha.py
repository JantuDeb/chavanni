"""Zerodha Console Tradebook CSV and XLSX parser."""

from __future__ import annotations

import csv
import io
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import openpyxl

from chavanni.core.ingest.models import (
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "zerodha-v2"

ALLOWED_SEGMENTS = frozenset({"", "EQ", "MF", "SM", "BE", "BZ", "GB", "SLB"})
CLIENT_ID_FOR_RE = re.compile(r"tradebook\s+(?:for|of)\s+((?=[A-Z0-9]*\d)[A-Z]{2,3}[A-Z0-9]{3,5})\b", re.I)
CLIENT_ID_TOKEN_RE = re.compile(r"\b((?=[A-Z0-9]*\d)[A-Z]{2,3}[A-Z0-9]{3,5})\b")
FILENAME_CLIENT_RE = re.compile(r"tradebook[-_]((?=[A-Z0-9]*\d)[A-Z]{2,3}[A-Z0-9]{3,5})\b", re.I)


def _clean_ref_id(val: object) -> str:
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val or "").strip()


def _parse_date(val: object) -> date:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val or "").strip()
    if not s:
        raise ValueError("Empty trade date")
    # Handle ISO timestamps like 2025-12-04T13:52:22 or 2025-12-04 13:52:22
    if len(s) >= 10 and s[4] in ("-", "/") and s[7] in ("-", "/"):
        date_part = s[:10].replace("/", "-")
        try:
            return date.fromisoformat(date_part)
        except ValueError:
            pass
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d-%b-%Y"):
        try:
            return datetime.strptime(s[:11].strip(), fmt).date()
        except ValueError:
            continue
    return date.fromisoformat(s[:10])


def _clean_decimal(val: object) -> Decimal | None:
    s = str(val if val is not None else "").replace(",", "").strip()
    if not s:
        return None
    try:
        return Decimal(s)
    except InvalidOperation:
        return None


def _normalize_symbol(symbol: str) -> str:
    sym = symbol.strip().upper()
    for suffix in ("-EQ", "-BE", "-BZ", "-SM"):
        if sym.endswith(suffix) and len(sym) > len(suffix):
            return sym[: -len(suffix)]
    return sym


def _extract_client_id_from_text(text: str) -> str | None:
    m = CLIENT_ID_FOR_RE.search(text)
    if m:
        return m.group(1).upper()
    return None


def _extract_client_id_from_filename(filename: str | None) -> str | None:
    if not filename:
        return None
    m = FILENAME_CLIENT_RE.search(filename)
    if m:
        return m.group(1).upper()
    return None


def _rows_from_csv(data: bytes) -> list[dict[str, str]]:
    text = data.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    return [
        {str(k).strip().lower().replace(" ", "_"): str(v or "").strip() for k, v in row.items() if k}
        for row in reader
    ]


def _rows_from_xlsx(data: bytes) -> tuple[list[dict[str, Any]], str | None]:
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    out: list[dict[str, Any]] = []
    detected_client_id: str | None = None

    try:
        for ws in wb.worksheets:
            headers: list[str] | None = None
            for raw in ws.iter_rows(values_only=True):
                cells = [c for c in raw]
                if headers is None:
                    # Inspect pre-header metadata rows for Client ID
                    if detected_client_id is None:
                        non_empty = [str(c).strip() for c in cells if c is not None and str(c).strip()]
                        joined = " ".join(non_empty)
                        detected_client_id = _extract_client_id_from_text(joined)
                        if detected_client_id is None:
                            for idx, cell_txt in enumerate(non_empty):
                                if "client id" in cell_txt.lower() or "user id" in cell_txt.lower():
                                    # Check same cell after colon or next cell
                                    m = CLIENT_ID_TOKEN_RE.search(cell_txt)
                                    if m:
                                        detected_client_id = m.group(1).upper()
                                        break
                                    if idx + 1 < len(non_empty):
                                        m2 = CLIENT_ID_TOKEN_RE.search(non_empty[idx + 1])
                                        if m2:
                                            detected_client_id = m2.group(1).upper()
                                            break
                    norm = [str(c or "").strip().lower().replace(" ", "_") for c in cells]
                    if "symbol" in norm and ("trade_date" in norm or "order_execution_time" in norm):
                        headers = norm
                    continue
                if not any(cells):
                    continue
                row = {headers[i]: cells[i] for i in range(min(len(headers), len(cells))) if headers[i]}
                if row.get("symbol"):
                    out.append(row)
    finally:
        wb.close()

    return out, detected_client_id


def parse_zerodha_tradebook(
    data: bytes,
    *,
    is_xlsx: bool = False,
    filename: str | None = None,
) -> ParsedStatement:
    """Parse Zerodha Console equity/ETF tradebook CSV or XLSX."""
    detected_client_id: str | None = None
    if is_xlsx:
        rows, detected_client_id = _rows_from_xlsx(data)
    else:
        rows = _rows_from_csv(data)

    if detected_client_id is None:
        detected_client_id = _extract_client_id_from_filename(filename)

    external_id = f"ZERODHA-{detected_client_id}" if detected_client_id else "ZERODHA-PRIMARY"
    acc_key = f"demat:Zerodha:{external_id}"

    instruments: dict[str, ParsedInstrument] = {}
    events: list[ParsedEvent] = []
    warnings: list[str] = []
    seen_occ: dict[str, int] = defaultdict(int)
    min_d: date | None = None
    max_d: date | None = None

    skipped_segments: dict[str, int] = defaultdict(int)
    malformed_rows = 0
    missing_isin_symbols: set[str] = set()

    for idx, row in enumerate(rows, start=1):
        raw_symbol = str(row.get("symbol") or "").strip().upper()
        if not raw_symbol:
            continue
        symbol = _normalize_symbol(raw_symbol)

        segment = str(row.get("segment") or "").strip().upper()
        if segment not in ALLOWED_SEGMENTS:
            skipped_segments[segment] += 1
            continue

        trade_type = str(row.get("trade_type") or row.get("type") or "").strip().lower()
        if trade_type in ("buy", "b"):
            event_type = "BUY"
        elif trade_type in ("sell", "s"):
            event_type = "SELL"
        else:
            malformed_rows += 1
            warnings.append(f"Row {idx} ({symbol}): skipped unsupported trade_type {trade_type!r}.")
            continue

        qty_dec = _clean_decimal(row.get("quantity"))
        price_dec = _clean_decimal(row.get("price"))
        if qty_dec is None or price_dec is None or qty_dec <= Decimal("0") or price_dec < Decimal("0"):
            malformed_rows += 1
            warnings.append(f"Row {idx} ({symbol}): skipped malformed quantity/price.")
            continue
        qty = abs(qty_dec)
        price = abs(price_dec)

        try:
            t_date = _parse_date(row.get("trade_date") or row.get("order_execution_time"))
        except ValueError:
            malformed_rows += 1
            warnings.append(f"Row {idx} ({symbol}): skipped invalid trade_date.")
            continue

        isin = str(row.get("isin") or "").strip().upper() or None
        if isin is None:
            missing_isin_symbols.add(symbol)

        exchange = str(row.get("exchange") or "NSE").strip().upper() or "NSE"
        series = str(row.get("series") or "").strip().upper()
        trade_id = _clean_ref_id(row.get("trade_id"))
        order_id = _clean_ref_id(row.get("order_id"))
        exec_time = str(row.get("order_execution_time") or "").strip()
        amount = (qty * price).quantize(Decimal("0.01"))

        min_d = t_date if min_d is None or t_date < min_d else min_d
        max_d = t_date if max_d is None or t_date > max_d else max_d

        inst_key = isin or f"{exchange}:{symbol}"
        if inst_key not in instruments:
            if segment == "MF":
                kind = "mutual_fund"
                inst_exch = "AMFI"
            else:
                kind = (
                    "etf"
                    if "BEES" in symbol or "ETF" in symbol
                    else ("sgb" if symbol.startswith("SGB") else "equity")
                )
                inst_exch = exchange
            instruments[inst_key] = ParsedInstrument(
                instrument_key=inst_key,
                kind=kind,
                isin=isin,
                amfi_code=None,
                ticker=symbol,
                exchange=inst_exch,
                name=symbol,
            )

        dkey = compute_dedup_key(
            event_type=event_type,
            instrument_key=inst_key,
            trade_date=t_date,
            quantity=qty,
            amount=amount,
            external_ref=trade_id or None,
        )
        occ = seen_occ[dkey]
        seen_occ[dkey] += 1
        detail: dict[str, Any] = {
            "trade_id": trade_id,
            "order_id": order_id,
            "exchange": exchange,
        }
        if segment:
            detail["segment"] = segment
        if series:
            detail["series"] = series
        if exec_time:
            detail["order_execution_time"] = exec_time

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
                detail=detail,
                description=f"Zerodha {event_type} {symbol}",
            )
        )

    if skipped_segments:
        seg_txt = ", ".join(f"{k}:{v}" for k, v in sorted(skipped_segments.items()))
        total_skip = sum(skipped_segments.values())
        warnings.append(
            f"Skipped {total_skip} non-delivery segment row(s) ({seg_txt}); only EQ/MF/delivery rows are imported."
        )
    if missing_isin_symbols:
        warnings.append(
            f"Missing ISIN for symbol(s): {', '.join(sorted(missing_isin_symbols))}; matched by exchange ticker."
        )

    accounts = [
        ParsedAccount(
            account_key=acc_key,
            kind="demat",
            institution="Zerodha",
            external_id=external_id,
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
        warnings=warnings,
    )
