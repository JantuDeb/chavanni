"""Pure-Python XIRR solver and chain-linked Time-Weighted Return (TWR) engine."""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from chavanni.core.ledger.engine import (
    CASH_LEDGER_KINDS,
    latest_price,
    replay_checkpoints,
)
from chavanni.core.ledger.models import HUNDRED, ZERO, Ledger, LedgerEvent

INFLOW_TYPES = frozenset(
    {
        "OPENING_LOT",
        "BUY",
        "SWITCH_IN",
        "SGB_ISSUE",
        "CONTRIBUTION",
        "TRANSFER_IN",
        "RSU_VEST",
    }
)
OUTFLOW_TYPES = frozenset({"SELL", "SWITCH_OUT", "REDEMPTION", "WITHDRAWAL", "DIVIDEND", "TRANSFER_OUT"})


@dataclass(frozen=True, slots=True)
class XirrResult:
    rate_pct: Decimal | None
    annualised: bool
    multi_root_warning: bool = False


@dataclass(frozen=True, slots=True)
class TwrPoint:
    as_of: date
    portfolio_value: Decimal
    invested: Decimal
    twr_pct: Decimal
    benchmark_pct: Decimal | None


@dataclass(frozen=True, slots=True)
class TwrSeries:
    twr_pct: Decimal | None
    annualised: bool
    benchmark_twr_pct: Decimal | None
    points: list[TwrPoint]


def _xnpv(rate: float, cashflows: list[tuple[float, float]]) -> float:
    return sum(amt / ((1.0 + rate) ** t) for t, amt in cashflows)


def xirr(cashflows: list[tuple[date, Decimal]]) -> XirrResult:
    """Compute money-weighted XIRR in pure Python.

    Refuses to annualise when span < 365 days (returns simple return with annualised=False)
    and flags potential multi-root cashflow streams.
    """
    by_date: dict[date, Decimal] = defaultdict(Decimal)
    for d, amt in cashflows:
        by_date[d] += amt
    filtered = [(d, amt) for d, amt in sorted(by_date.items()) if amt != ZERO]
    if len(filtered) < 2:
        return XirrResult(rate_pct=None, annualised=False)

    start_d = filtered[0][0]
    end_d = filtered[-1][0]
    span_days = (end_d - start_d).days
    if span_days <= 0:
        return XirrResult(rate_pct=None, annualised=False)

    has_pos = any(amt > ZERO for _, amt in filtered)
    has_neg = any(amt < ZERO for _, amt in filtered)
    if not (has_pos and has_neg):
        return XirrResult(rate_pct=None, annualised=False)

    # Check sign changes for multi-root warning
    signs = [1 if amt > ZERO else -1 for _, amt in filtered]
    sign_changes = sum(1 for i in range(1, len(signs)) if signs[i] != signs[i - 1])

    if span_days < 365:
        invested = sum((-amt for _, amt in filtered if amt < ZERO), ZERO)
        returned = sum((amt for _, amt in filtered if amt > ZERO), ZERO)
        if invested <= ZERO:
            return XirrResult(rate_pct=None, annualised=False)
        simple_pct = ((returned - invested) / invested * HUNDRED).quantize(Decimal("0.1"))
        return XirrResult(
            rate_pct=simple_pct,
            annualised=False,
            multi_root_warning=sign_changes > 1,
        )

    pts = [((d - start_d).days / 365.0, float(amt)) for d, amt in filtered]

    # Scan brackets in (-0.999, 100.0) to detect roots reliably
    grid = [-0.999, -0.95, -0.75, -0.5, -0.25, -0.1, 0.0, 0.08, 0.15, 0.3, 0.6, 1.0, 2.0, 5.0, 10.0, 25.0, 100.0]
    roots: list[float] = []
    vals = []
    for g in grid:
        try:
            v = _xnpv(g, pts)
            vals.append((g, v if math.isfinite(v) else float("nan")))
        except Exception:
            vals.append((g, float("nan")))

    for i in range(len(vals) - 1):
        a, fa = vals[i]
        b, fb = vals[i + 1]
        if fa != fa or fb != fb:
            continue
        if fa == 0.0:
            roots.append(a)
            continue
        if fa * fb < 0:
            lo, hi, flo = a, b, fa
            for _ in range(80):
                mid = (lo + hi) / 2.0
                try:
                    fmid = _xnpv(mid, pts)
                except (OverflowError, ZeroDivisionError, ValueError):
                    break
                if not math.isfinite(fmid):
                    break
                if abs(fmid) < 1e-9 or (hi - lo) < 1e-8:
                    roots.append(mid)
                    break
                if flo * fmid < 0:
                    hi = mid
                else:
                    lo, flo = mid, fmid
            else:
                roots.append((lo + hi) / 2.0)

    if vals and vals[-1][1] == 0.0:
        roots.append(vals[-1][0])

    if not roots:
        return XirrResult(rate_pct=None, annualised=True, multi_root_warning=sign_changes > 1)

    # Prefer the root closest to 12%
    best = min(roots, key=lambda r: abs(r - 0.12))
    pct = Decimal(str(round(best * 100.0, 1)))
    return XirrResult(
        rate_pct=pct,
        annualised=True,
        multi_root_warning=(len(roots) > 1 or sign_changes > 1),
    )


def _events_for_instrument(ledger: Ledger, instrument_id: int) -> list[LedgerEvent]:
    idx = ledger.memo.get("events_by_inst")
    if idx is None:
        built: dict[int, list[LedgerEvent]] = defaultdict(list)
        for ev in ledger.events:
            built[ev.instrument_id].append(ev)
        idx = dict(built)
        ledger.memo["events_by_inst"] = idx
    return idx.get(instrument_id, [])


def portfolio_cashflows(
    ledger: Ledger,
    *,
    pan: str | None = None,
    bucket: str | None = None,
    instrument_id: int | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    current_value: Decimal | None = None,
) -> list[tuple[date, Decimal]]:
    """Extract investor cashflows (negative = invested, positive = withdrawn/terminal)."""
    cutoff = end_date or ledger.as_of
    cfs: list[tuple[date, Decimal]] = []

    source = ledger.events if instrument_id is None else _events_for_instrument(ledger, instrument_id)
    for ev in source:
        if ev.trade_date > cutoff:
            continue
        if start_date and ev.trade_date < start_date:
            continue
        acc = ledger.accounts.get(ev.account_id)
        if acc is None or acc.status == "superseded":
            continue
        if pan and acc.owner_pan != pan:
            continue
        inst = ledger.instruments[ev.instrument_id]
        if instrument_id is not None and inst.id != instrument_id:
            continue
        if not inst.matches_bucket(bucket):
            continue

        # Dividend reinvestments and mergers are internal, not external cashflows
        if ev.event_type in INFLOW_TYPES:
            cfs.append((ev.trade_date, -(ev.amount + ev.fees)))
        elif ev.event_type in OUTFLOW_TYPES:
            cfs.append((ev.trade_date, max(ZERO, ev.amount - ev.fees)))
        elif ev.event_type == "INTEREST":
            if inst.kind not in CASH_LEDGER_KINDS and ev.amount > ZERO:
                cfs.append((ev.trade_date, max(ZERO, ev.amount - ev.fees)))

    if current_value is not None and current_value > ZERO:
        cfs.append((cutoff, current_value))
    return cfs


def xirr_for_instrument(
    ledger: Ledger,
    instrument_id: int,
    *,
    pan: str | None = None,
    current_value: Decimal | None = None,
) -> XirrResult:
    cfs = portfolio_cashflows(
        ledger,
        pan=pan,
        instrument_id=instrument_id,
        current_value=current_value,
    )
    return xirr(cfs)


def _portfolio_value_on(
    ledger: Ledger,
    target_date: date,
    *,
    pan: str | None = None,
    bucket: str | None = None,
) -> tuple[Decimal, Decimal]:
    """Return (market_value, net_invested) on `target_date`."""
    return _portfolio_values_on_dates(ledger, [target_date], pan=pan, bucket=bucket)[0]


def _portfolio_values_on_dates(
    ledger: Ledger,
    dates: list[date],
    *,
    pan: str | None = None,
    bucket: str | None = None,
) -> list[tuple[Decimal, Decimal]]:
    """Return (market_value, net_invested) for each sorted unique date using ONE replay pass."""
    if not dates:
        return []
    cps = replay_checkpoints(ledger, dates)

    trade_px_events: dict[int, list[tuple[date, Decimal]]] = defaultdict(list)
    for ev in ledger.events:
        if ev.price > ZERO:
            acc = ledger.accounts.get(ev.account_id)
            if acc is None or acc.status == "superseded":
                continue
            if pan and acc.owner_pan != pan:
                continue
            trade_px_events[ev.instrument_id].append((ev.trade_date, ev.price))

    trade_px_dates: dict[int, list[date]] = {}
    trade_px_vals: dict[int, list[Decimal]] = {}
    for inst_id, pairs in trade_px_events.items():
        pairs.sort(key=lambda x: x[0])
        trade_px_dates[inst_id] = [p[0] for p in pairs]
        trade_px_vals[inst_id] = [p[1] for p in pairs]

    ca_dates_by_inst: dict[int, list[date]] = {}
    for inst_id, cas in ledger.corporate_actions.items():
        ca_ds = sorted(
            ca.ex_date for ca in cas if ca.action_kind in ("SPLIT", "BONUS", "DEMERGER")
        )
        if ca_ds:
            ca_dates_by_inst[inst_id] = ca_ds

    scoped: list[tuple[int, list]] = []
    for (acc_id, inst_id), series in cps.items():
        acc = ledger.accounts.get(acc_id)
        if acc is None or (pan and acc.owner_pan != pan):
            continue
        inst = ledger.instruments[inst_id]
        if not inst.matches_bucket(bucket):
            continue
        scoped.append((inst_id, series))

    out: list[tuple[Decimal, Decimal]] = []
    for i, d in enumerate(dates):
        total_val = ZERO
        total_cost = ZERO
        px_cache: dict[int, Decimal | None] = {}
        for inst_id, series in scoped:
            units, cost, cash_val = series[i]
            if cash_val is not None:
                total_val += cash_val
                total_cost += cost
                continue
            if units <= ZERO:
                continue
            total_cost += cost
            if inst_id not in px_cache:
                pt = latest_price(ledger, inst_id, d, max_step_back_days=45)
                if pt is not None:
                    px_cache[inst_id] = pt.price
                else:
                    td_list = trade_px_dates.get(inst_id)
                    t_idx = bisect_right(td_list, d) - 1 if td_list else -1
                    if t_idx >= 0:
                        td = td_list[t_idx]  # type: ignore[index]
                        ca_ds = ca_dates_by_inst.get(inst_id)
                        ca_crosses = (
                            bisect_right(ca_ds, d) > bisect_right(ca_ds, td)
                            if ca_ds
                            else False
                        )
                        px_cache[inst_id] = None if ca_crosses else trade_px_vals[inst_id][t_idx]
                    else:
                        px_cache[inst_id] = None
            px = px_cache[inst_id]
            total_val += units * px if px is not None else cost
        out.append((total_val, total_cost))
    return out


def _downsample(points: list[TwrPoint], max_points: int) -> list[TwrPoint]:
    if max_points < 2 or len(points) <= max_points:
        return points
    step = (len(points) - 1) / (max_points - 1)
    idxs = sorted({round(i * step) for i in range(max_points)} | {0, len(points) - 1})
    return [points[i] for i in idxs]


def _benchmark_instrument_id(ledger: Ledger) -> int | None:
    for inst in ledger.instruments.values():
        if inst.kind == "benchmark" and (inst.ticker == "NIFTY50" or "NIFTY" in inst.name.upper()):
            return inst.id
    return None


def _sample_dates(start: date, end: date, flow_dates: set[date]) -> list[date]:
    """Generate monthly sample dates plus cashflow dates and endpoints."""
    dates: set[date] = {start, end}
    cur = date(start.year, start.month, 1)
    while cur <= end:
        # Month-end or 15th
        nxt = (cur.replace(day=28) + timedelta(days=4)).replace(day=1)
        month_end = nxt - timedelta(days=1)
        if start <= month_end <= end:
            dates.add(month_end)
        cur = nxt
    for fd in flow_dates:
        if start <= fd <= end:
            dates.add(fd)
    return sorted(dates)


def twr_and_series(
    ledger: Ledger,
    start: date,
    end: date,
    *,
    pan: str | None = None,
    bucket: str | None = None,
    max_points: int | None = None,
) -> TwrSeries:
    """Compute chain-linked TWR across cashflow boundaries and compare against Nifty 50.

    `max_points` only thins the returned chart series; the headline TWR always uses every
    cashflow boundary.
    """
    # Group external cashflows by date
    flows_by_date: dict[date, Decimal] = defaultdict(Decimal)
    first_event_date: date | None = None
    for ev in ledger.events:
        if ev.trade_date > end:
            continue
        acc = ledger.accounts.get(ev.account_id)
        if acc is None or acc.status == "superseded":
            continue
        if pan and acc.owner_pan != pan:
            continue
        inst = ledger.instruments[ev.instrument_id]
        if not inst.matches_bucket(bucket):
            continue
        if first_event_date is None or ev.trade_date < first_event_date:
            first_event_date = ev.trade_date
        if ev.event_type in INFLOW_TYPES:
            flows_by_date[ev.trade_date] += ev.amount + ev.fees
        elif ev.event_type in OUTFLOW_TYPES:
            flows_by_date[ev.trade_date] -= max(ZERO, ev.amount - ev.fees)
        elif ev.event_type == "INTEREST":
            if inst.kind not in CASH_LEDGER_KINDS and ev.amount > ZERO:
                flows_by_date[ev.trade_date] -= max(ZERO, ev.amount - ev.fees)

    if first_event_date is None:
        return TwrSeries(twr_pct=None, annualised=False, benchmark_twr_pct=None, points=[])

    eff_start = max(start, first_event_date)
    if eff_start >= end:
        val, inv = _portfolio_value_on(ledger, end, pan=pan, bucket=bucket)
        return TwrSeries(
            twr_pct=ZERO,
            annualised=False,
            benchmark_twr_pct=None,
            points=[
                TwrPoint(
                    as_of=end,
                    portfolio_value=val.quantize(Decimal("0.01")),
                    invested=inv.quantize(Decimal("0.01")),
                    twr_pct=ZERO,
                    benchmark_pct=None,
                )
            ],
        )

    dates = _sample_dates(eff_start, end, set(flows_by_date.keys()))
    bench_id = _benchmark_instrument_id(ledger)
    bench_start = (
        latest_price(ledger, bench_id, eff_start, max_step_back_days=15) if bench_id else None
    )
    if bench_id and bench_start is None:
        for bp in ledger.prices_by_inst.get(bench_id, []):
            if bp.as_of >= eff_start:
                bench_start = bp
                break

    cumulative_factor = Decimal("1")
    prev_val = ZERO
    points: list[TwrPoint] = []
    values = _portfolio_values_on_dates(ledger, dates, pan=pan, bucket=bucket)

    for i, d in enumerate(dates):
        val, inv = values[i]
        if i > 0:
            net_flow = flows_by_date.get(d, ZERO)
            if prev_val > ZERO:
                sub_return = (val - net_flow) / prev_val
                if sub_return > ZERO:
                    cumulative_factor *= sub_return
        prev_val = val

        bench_pct: Decimal | None = None
        if bench_id and bench_start and bench_start.price > ZERO and d >= bench_start.as_of:
            b_pt = latest_price(ledger, bench_id, d, max_step_back_days=15)
            if b_pt is not None:
                bench_pct = ((b_pt.price / bench_start.price - Decimal("1")) * HUNDRED).quantize(
                    Decimal("0.1")
                )

        twr_so_far = ((cumulative_factor - Decimal("1")) * HUNDRED).quantize(Decimal("0.1"))
        points.append(
            TwrPoint(
                as_of=d,
                portfolio_value=val.quantize(Decimal("0.01")),
                invested=inv.quantize(Decimal("0.01")),
                twr_pct=twr_so_far,
                benchmark_pct=bench_pct,
            )
        )

    span_days = (end - eff_start).days
    total_factor = float(cumulative_factor)
    annualised = span_days >= 365
    if annualised and total_factor > 0:
        ann_rate = (total_factor ** (365.0 / span_days)) - 1.0
        headline_twr = Decimal(str(round(ann_rate * 100.0, 1)))
    else:
        headline_twr = ((cumulative_factor - Decimal("1")) * HUNDRED).quantize(Decimal("0.1"))

    bench_headline: Decimal | None = None
    if bench_id and bench_start and bench_start.price > ZERO:
        b_end = latest_price(ledger, bench_id, end, max_step_back_days=15)
        if b_end is not None and b_end.as_of >= bench_start.as_of:
            bench_span_days = (b_end.as_of - bench_start.as_of).days
            ratio = float(b_end.price / bench_start.price)
            if annualised and bench_span_days > 0 and ratio > 0:
                b_ann = (ratio ** (365.0 / bench_span_days)) - 1.0
                bench_headline = Decimal(str(round(b_ann * 100.0, 1)))
            elif bench_span_days == 0:
                bench_headline = ZERO
            else:
                bench_headline = ((b_end.price / bench_start.price - Decimal("1")) * HUNDRED).quantize(
                    Decimal("0.1")
                )

    return TwrSeries(
        twr_pct=headline_twr,
        annualised=annualised,
        benchmark_twr_pct=bench_headline,
        points=_downsample(points, max_points) if max_points else points,
    )
