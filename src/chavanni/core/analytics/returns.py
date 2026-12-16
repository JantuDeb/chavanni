"""Pure-Python XIRR solver and chain-linked Time-Weighted Return (TWR) engine."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from chavanni.core.ledger.engine import CASH_LEDGER_KINDS, latest_price, replay_lots
from chavanni.core.ledger.models import HUNDRED, ZERO, Ledger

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

    for ev in ledger.events:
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
        if bucket and bucket != "all" and inst.bucket != bucket:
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
    rep = replay_lots(ledger, as_of=target_date)
    total_val = ZERO
    total_cost = ZERO

    trade_px_on_date: dict[int, Decimal] = {}
    for ev in ledger.events:
        if ev.trade_date == target_date and ev.price > ZERO:
            acc = ledger.accounts.get(ev.account_id)
            if acc is None or acc.status == "superseded":
                continue
            if pan and acc.owner_pan != pan:
                continue
            trade_px_on_date[ev.instrument_id] = ev.price

    for lot in rep.open_lots:
        if pan and lot.owner_pan != pan:
            continue
        if lot.remaining_units <= ZERO:
            continue
        inst = ledger.instruments[lot.instrument_id]
        if bucket and bucket != "all" and inst.bucket != bucket:
            continue
        cost = lot.remaining_cost + lot.remaining_fees
        total_cost += cost
        pt = latest_price(ledger, lot.instrument_id, target_date, max_step_back_days=45)
        if pt is not None:
            total_val += lot.remaining_units * pt.price
        elif lot.instrument_id in trade_px_on_date:
            total_val += lot.remaining_units * trade_px_on_date[lot.instrument_id]
        else:
            total_val += cost

    for (_, inst_id), state in rep.cash_balances.items():
        if pan and state.owner_pan != pan:
            continue
        inst = ledger.instruments[inst_id]
        if bucket and bucket != "all" and inst.bucket != bucket:
            continue
        total_val += state.balance
        total_cost += state.total_contributions - state.total_withdrawals

    return total_val, total_cost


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
) -> TwrSeries:
    """Compute chain-linked TWR across cashflow boundaries and compare against Nifty 50."""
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
        if bucket and bucket != "all" and inst.bucket != bucket:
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

    for i, d in enumerate(dates):
        val, inv = _portfolio_value_on(ledger, d, pan=pan, bucket=bucket)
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
        points=points,
    )
