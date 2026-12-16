"""CDSL Easi DPC9 tilde-delimited and UDiFF Transaction-cum-Holding CSV parser."""

from __future__ import annotations

import csv
import io
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from chavanni.core.ingest.models import (
    ParsedAccount,
    ParsedEvent,
    ParsedInstrument,
    ParsedSnapshot,
    ParsedStatement,
    compute_dedup_key,
)

PARSER_VERSION = "cdsl-dpc9-v2"

ISIN_RE = re.compile(r"^IN[A-Z0-9]{10}$")
PAN_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")
BOID_RE = re.compile(r"^\d{16}$")
PERIOD_RANGE_RE = re.compile(
    r"(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}-\d{2}-\d{2})\s+to\s+(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}-\d{2}-\d{2})",
    re.I,
)


def _parse_cdsl_date(val: str) -> date | None:
    s = val.strip()
    if not s:
        return None
    for fmt in ("%d%m%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d-%b-%Y"):
        try:
            return datetime.strptime(s[:11].strip(), fmt).date()
        except ValueError:
            continue
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


def _dec(val: object) -> Decimal | None:
    s = str(val if val is not None else "").replace(",", "").strip()
    if not s:
        return None
    try:
        return Decimal(s)
    except InvalidOperation:
        return None


def _infer_kind(isin: str, name: str) -> tuple[str, str | None]:
    up = name.upper()
    if isin.startswith("IN0020") or "SGB" in up or "SOVEREIGN GOLD" in up:
        return "sgb", "NSE"
    if "ETF" in up or "BEES" in up:
        return "etf", "NSE"
    if isin.startswith("INF"):
        return "mutual_fund", "AMFI"
    return "equity", "NSE"


def _ensure_instrument(
    instruments: dict[str, ParsedInstrument], isin: str, name: str
) -> None:
    if isin in instruments:
        return
    kind, exch = _infer_kind(isin, name)
    instruments[isin] = ParsedInstrument(
        instrument_key=isin,
        kind=kind,
        isin=isin,
        amfi_code=None,
        ticker=None,
        exchange=exch,
        name=name or isin,
    )


def _parse_dpc9_txn_fields(parts: list[str], fallback_date: date) -> tuple[str, str, str, date, Decimal, Decimal, str] | None:
    """Extract (isin, name, ev_type, trade_date, qty, price, drcr) from multi-column DPC9 txn row."""
    isin_idx = next((i for i, p in enumerate(parts) if ISIN_RE.match(p.upper())), None)
    if isin_idx is None:
        return None
    isin = parts[isin_idx].upper()

    primary_drcr = ""
    fallback_drcr = ""
    t_date: date | None = None
    decimal_nums: list[Decimal] = []
    int_nums: list[Decimal] = []
    text_candidates: list[str] = []

    for i, raw in enumerate(parts):
        if i == 0 or i == isin_idx:
            continue
        tok = raw.strip()
        if not tok:
            continue
        up = tok.upper()
        if up in ("CR", "DR", "CREDIT", "DEBIT", "BUY", "SELL"):
            if not primary_drcr:
                primary_drcr = up
            continue
        if up in ("C", "D", "IN", "OUT"):
            if not fallback_drcr:
                fallback_drcr = up
            continue
        parsed_d = _parse_cdsl_date(tok)
        if parsed_d is not None and not tok.isdigit():
            if t_date is None:
                t_date = parsed_d
            continue
        if len(tok) == 8 and tok.isdigit() and parsed_d is not None and 1990 <= parsed_d.year <= 2100:
            if t_date is None:
                t_date = parsed_d
            continue
        if BOID_RE.match(tok) or PAN_RE.match(up) or re.match(r"^\d{8}$", tok):
            continue
        dec_val = _dec(tok)
        if dec_val is not None:
            if "." in tok:
                decimal_nums.append(abs(dec_val))
            else:
                int_nums.append(abs(dec_val))
            continue
        text_candidates.append(tok)

    drcr = primary_drcr or fallback_drcr
    nums = decimal_nums or int_nums
    if not drcr or not nums:
        return None
    qty = nums[0]
    if qty <= Decimal("0"):
        return None
    price = nums[1] if len(nums) >= 2 else Decimal("0")
    name = max(text_candidates, key=len) if text_candidates else isin
    ev_type = "TRANSFER_IN" if drcr in ("CR", "IN", "C", "BUY", "CREDIT") else "TRANSFER_OUT"
    return isin, name, ev_type, (t_date or fallback_date), qty, price, drcr


def parse_cdsl_dpc9(data: bytes) -> ParsedStatement:
    """Parse CDSL Easi DPC9 line-typed (~-separated) statement text."""
    text = data.decode("utf-8-sig", errors="replace")
    bo_id = "CDSL-DEMAT"
    pan: str | None = None
    stmt_date = date.today()
    cov_start: date | None = None

    instruments: dict[str, ParsedInstrument] = {}
    raw_snapshots: list[tuple[str, date, Decimal, Decimal | None]] = []
    raw_events: list[tuple[str, str, date, Decimal, Decimal, str, dict[str, Any]]] = []
    warnings: list[str] = []

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split("~")]
        rec = parts[0]

        if rec == "01" and len(parts) >= 2:
            # Supports both compact `01~BO_ID~PAN~DATE` and real CDSL header `01~DP_ID~...~DDMMYYYY~...`
            if len(parts) <= 5 and len(parts) >= 3:
                bo_id = parts[1] or bo_id
                if parts[2]:
                    cand_pan = parts[2].upper()
                    if PAN_RE.match(cand_pan):
                        pan = cand_pan
                if len(parts) >= 4 and parts[3]:
                    d = _parse_cdsl_date(parts[3])
                    if d:
                        stmt_date = d
            else:
                for p in parts[1:]:
                    up = p.upper()
                    if BOID_RE.match(p):
                        bo_id = p
                    elif PAN_RE.match(up):
                        pan = up
                    else:
                        d = _parse_cdsl_date(p)
                        if d and 1990 <= d.year <= 2100:
                            stmt_date = d
        elif rec in ("02", "03"):
            for p in parts[1:]:
                up = p.upper()
                if BOID_RE.match(p):
                    bo_id = p
                elif PAN_RE.match(up):
                    pan = up
        elif rec == "04" and len(parts) >= 4:
            # Compact layout: 04~ISIN~NAME~UNITS[~VALUE][~AS_OF]
            if len(parts) <= 7 and ISIN_RE.match(parts[1].upper()):
                isin = parts[1].upper()
                name = parts[2] or isin
                units = _dec(parts[3]) or Decimal("0")
                val = _dec(parts[4]) if len(parts) >= 5 and parts[4] else None
                snap_d = (
                    (_parse_cdsl_date(parts[5]) if len(parts) >= 6 and parts[5] else None)
                    or stmt_date
                )
                _ensure_instrument(instruments, isin, name)
                raw_snapshots.append((isin, snap_d, units, val))
            else:
                # Real CDSL DPC9: `04` can be a multi-column transaction or client master row
                for p in parts[1:]:
                    up = p.upper()
                    if BOID_RE.match(p):
                        bo_id = p
                    elif PAN_RE.match(up):
                        pan = up
                parsed_txn = _parse_dpc9_txn_fields(parts, stmt_date)
                if parsed_txn is not None:
                    isin, name, ev_type, t_date, qty, price, drcr = parsed_txn
                    _ensure_instrument(instruments, isin, name)
                    cov_start = t_date if cov_start is None or t_date < cov_start else cov_start
                    raw_events.append(
                        (
                            isin,
                            ev_type,
                            t_date,
                            qty,
                            price,
                            f"CDSL DPC9 {drcr} {name}",
                            {"cdsl_depository_txn": True},
                        )
                    )
        elif rec == "05" and len(parts) >= 6:
            # Compact: 05~ISIN~NAME~DR_CR~DATE~QTY[~PRICE] or multi-column transfer
            if ISIN_RE.match(parts[1].upper()) and parts[3].upper() in (
                "CR",
                "DR",
                "IN",
                "OUT",
                "C",
                "D",
                "BUY",
                "SELL",
            ):
                isin = parts[1].upper()
                name = parts[2] or isin
                drcr = parts[3].upper()
                t_date = _parse_cdsl_date(parts[4]) or stmt_date
                qty = abs(_dec(parts[5]) or Decimal("0"))
                price = _dec(parts[6]) if len(parts) >= 7 and parts[6] else Decimal("0")
                price = price or Decimal("0")
                ev_type = "TRANSFER_IN" if drcr in ("CR", "IN", "C", "BUY") else "TRANSFER_OUT"
                _ensure_instrument(instruments, isin, name)
                cov_start = t_date if cov_start is None or t_date < cov_start else cov_start
                raw_events.append(
                    (
                        isin,
                        ev_type,
                        t_date,
                        qty,
                        price,
                        f"CDSL DPC9 {drcr} {name}",
                        {"cdsl_depository_txn": True},
                    )
                )
            else:
                parsed_txn = _parse_dpc9_txn_fields(parts, stmt_date)
                if parsed_txn is not None:
                    isin, name, ev_type, t_date, qty, price, drcr = parsed_txn
                    _ensure_instrument(instruments, isin, name)
                    cov_start = t_date if cov_start is None or t_date < cov_start else cov_start
                    raw_events.append(
                        (
                            isin,
                            ev_type,
                            t_date,
                            qty,
                            price,
                            f"CDSL DPC9 {drcr} {name}",
                            {"cdsl_depository_txn": True},
                        )
                    )
        elif rec == "07" and len(parts) >= 4:
            # Real CDSL DPC9 ISIN holding balance record
            isin_idx = next((i for i, p in enumerate(parts) if ISIN_RE.match(p.upper())), None)
            if isin_idx is not None:
                isin = parts[isin_idx].upper()
                decimal_nums: list[Decimal] = []
                int_nums: list[Decimal] = []
                texts: list[str] = []
                snap_d = stmt_date
                for i, p in enumerate(parts):
                    if i == 0 or i == isin_idx or not p:
                        continue
                    if BOID_RE.match(p) or PAN_RE.match(p.upper()) or re.match(r"^\d{8}$", p):
                        continue
                    d = _parse_cdsl_date(p)
                    if d and (not p.isdigit() or (len(p) == 8 and 1990 <= d.year <= 2100)):
                        snap_d = d
                        continue
                    dv = _dec(p)
                    if dv is not None:
                        if "." in p:
                            decimal_nums.append(dv)
                        else:
                            int_nums.append(dv)
                    else:
                        texts.append(p)
                nums = decimal_nums or int_nums
                if nums:
                    units = abs(nums[0])
                    val = abs(nums[1]) if len(nums) >= 2 else None
                    name = max(texts, key=len) if texts else isin
                    _ensure_instrument(instruments, isin, name)
                    raw_snapshots.append((isin, snap_d, units, val))

    acc_key = f"demat:CDSL:{bo_id}"
    seen_occ: dict[str, int] = defaultdict(int)
    events: list[ParsedEvent] = []
    for isin, ev_type, t_date, qty, price, desc, detail in raw_events:
        if qty <= Decimal("0"):
            continue
        amt = (qty * price).quantize(Decimal("0.01"))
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
                detail=detail,
                description=desc,
            )
        )

    snapshots = [
        ParsedSnapshot(
            account_key=acc_key,
            instrument_key=isin,
            as_of=snap_d,
            reported_units=units,
            reported_value=val,
        )
        for isin, snap_d, units, val in raw_snapshots
    ]

    accounts = [
        ParsedAccount(
            account_key=acc_key,
            kind="demat",
            institution="CDSL",
            external_id=bo_id,
            detected_pan=pan,
            coverage_start=cov_start,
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
        warnings=warnings,
    )


def parse_cdsl_csv(data: bytes) -> ParsedStatement:
    """Parse CDSL Easi/Easiest UDiFF Transaction-cum-Holding CSV (SOT + SOH sections)."""
    text = data.decode("utf-8-sig", errors="replace")
    rows = list(csv.reader(io.StringIO(text)))

    bo_id = "CDSL-DEMAT"
    pan: str | None = None
    holder_name: str | None = None
    cov_start: date | None = None
    cov_end: date | None = None

    instruments: dict[str, ParsedInstrument] = {}
    raw_events: list[tuple[str, str, date, Decimal, str, dict[str, Any], str | None]] = []
    raw_snapshots: list[tuple[str, Decimal, Decimal | None]] = []
    warnings: list[str] = []

    section: str | None = None  # "sot" | "soh"
    headers: list[str] = []

    for row in rows:
        cells = [c.strip() for c in row]
        if not any(cells):
            section = None
            headers = []
            continue

        norm_cells = [c.lower() for c in cells]

        # Metadata detection before or between tables
        if section is None:
            joined = " ".join(c for c in cells if c)
            first = norm_cells[0] if norm_cells else ""
            if first in ("bo id", "boid", "demat account") and len(cells) >= 2 and cells[1]:
                bo_id = cells[1].strip()
                continue
            if first in ("client name", "holder name", "name") and len(cells) >= 2 and cells[1]:
                holder_name = cells[1].strip()
                continue
            if first == "pan" and len(cells) >= 2 and PAN_RE.match(cells[1].upper()):
                pan = cells[1].upper()
                continue
            if first == "period" and len(cells) >= 2 and cells[1]:
                m = PERIOD_RANGE_RE.search(cells[1])
                if m:
                    cov_start = _parse_cdsl_date(m.group(1))
                    cov_end = _parse_cdsl_date(m.group(2))
                continue

            has_isin = "isin" in norm_cells
            if has_isin and (
                "debit/credit" in norm_cells
                or "dr/cr" in norm_cells
                or "txn date" in norm_cells
                or "transaction date" in norm_cells
            ):
                section = "sot"
                headers = norm_cells
                continue
            if has_isin and (
                "total holding quantity" in norm_cells
                or "free quantity" in norm_cells
                or "current balance" in norm_cells
                or "holding quantity" in norm_cells
            ):
                section = "soh"
                headers = norm_cells
                continue
            # Also capture BOID / PAN if embedded inline in header lines
            for c in cells:
                if BOID_RE.match(c):
                    bo_id = c
                elif PAN_RE.match(c.upper()):
                    pan = c.upper()
                elif "to" in c.lower():
                    m = PERIOD_RANGE_RE.search(c)
                    if m:
                        cov_start = cov_start or _parse_cdsl_date(m.group(1))
                        cov_end = cov_end or _parse_cdsl_date(m.group(2))
            _ = joined
            continue

        row_map = {headers[i]: cells[i] for i in range(min(len(headers), len(cells))) if headers[i]}
        isin = str(row_map.get("isin") or "").strip().upper()
        if not ISIN_RE.match(isin):
            continue
        name = str(
            row_map.get("security description")
            or row_map.get("security name")
            or row_map.get("company name")
            or isin
        ).strip()
        _ensure_instrument(instruments, isin, name)

        if section == "sot":
            t_date_str = str(row_map.get("txn date") or row_map.get("transaction date") or "").strip()
            t_date = _parse_cdsl_date(t_date_str)
            drcr = str(row_map.get("debit/credit") or row_map.get("dr/cr") or "").strip().upper()
            qty = _dec(row_map.get("quantity"))
            if t_date is None or qty is None or qty == Decimal("0") or not drcr:
                continue
            ev_type = "TRANSFER_IN" if drcr in ("CR", "C", "CREDIT", "IN") else "TRANSFER_OUT"
            settle_id = str(row_map.get("settlement id") or "").strip()
            counter_bo = str(row_map.get("counter party bo id") or "").strip()
            desc = str(row_map.get("description") or f"CDSL {drcr} {name}").strip()
            detail: dict[str, Any] = {
                "cdsl_depository_txn": True,
                "description": desc,
            }
            if settle_id:
                detail["settlement_id"] = settle_id
            if counter_bo:
                detail["counter_bo_id"] = counter_bo
            raw_events.append((isin, ev_type, t_date, abs(qty), desc, detail, settle_id or None))
            cov_end = t_date if cov_end is None or t_date > cov_end else cov_end
        elif section == "soh":
            total_qty = _dec(
                row_map.get("total holding quantity")
                or row_map.get("holding quantity")
                or row_map.get("current balance")
            )
            if total_qty is None:
                parts_qty = [
                    _dec(row_map.get("free quantity")) or Decimal("0"),
                    _dec(row_map.get("locked quantity")) or Decimal("0"),
                    _dec(row_map.get("pledged quantity")) or Decimal("0"),
                    _dec(row_map.get("earmarked quantity")) or Decimal("0"),
                ]
                total_qty = sum(parts_qty, Decimal("0"))
            mkt_val = _dec(
                row_map.get("market value (inr)")
                or row_map.get("market value")
                or row_map.get("value")
            )
            raw_snapshots.append((isin, abs(total_qty), abs(mkt_val) if mkt_val is not None else None))

    as_of = cov_end or date.today()
    acc_key = f"demat:CDSL:{bo_id}"
    seen_occ: dict[str, int] = defaultdict(int)
    events: list[ParsedEvent] = []
    for isin, ev_type, t_date, qty, desc, detail, ext_ref in raw_events:
        dkey = compute_dedup_key(
            event_type=ev_type,
            instrument_key=isin,
            trade_date=t_date,
            quantity=qty,
            amount=Decimal("0"),
            external_ref=ext_ref,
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
                price=Decimal("0"),
                amount=Decimal("0"),
                dedup_key=dkey,
                occurrence_index=occ,
                detail=detail,
                description=desc,
            )
        )

    snapshots = [
        ParsedSnapshot(
            account_key=acc_key,
            instrument_key=isin,
            as_of=as_of,
            reported_units=qty,
            reported_value=val,
        )
        for isin, qty, val in raw_snapshots
    ]

    if events:
        warnings.append(
            "CDSL depository statement transactions carry quantities without execution prices. "
            "Use Zerodha tradebook for exact stock cost basis and link/dedup overlapping depository transfers."
        )

    accounts = [
        ParsedAccount(
            account_key=acc_key,
            kind="demat",
            institution="CDSL",
            external_id=bo_id,
            detected_pan=pan,
            holder_names=(holder_name,) if holder_name else (),
            coverage_start=cov_start,
            coverage_end=as_of,
        )
    ]
    return ParsedStatement(
        source_kind="cdsl_dpc9",
        parser_version=PARSER_VERSION,
        accounts=accounts,
        instruments=instruments,
        events=events,
        snapshots=snapshots,
        warnings=warnings,
    )
