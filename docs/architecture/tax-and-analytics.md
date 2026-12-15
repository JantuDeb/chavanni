# Tax and analytics

This doc covers numbers derived from the ledger: holdings, valuation, reconciliation, TWR/XIRR returns, capital gains, Schedule 112A CSV export, Schedule FA, EPF taxable interest, look-through overlap, and risk notes. Status: `planned`.

## Responsibilities

Owns: pure computations in `chavanni.core.tax` and `chavanni.core.analytics`.
Does not own: storage ([data.md](data.md)) or fetching rates ([ingestion.md](ingestion.md)). It never writes to the DB.

## Interfaces and flows

```mermaid
flowchart LR
  ev[ledger_events + corporate_actions] --> lots[Lot engine]
  ref[prices, fx_rates, scheme_classification, nav_2018_01_31] --> lots
  lots --> h[Holdings + valuation]
  lots --> rec[Reconcile vs statement_snapshots]
  lots --> g[Realized gains by FY + 112A CSV]
  lots --> fa[Schedule FA by CY]
  h --> r[TWR, XIRR, look-through, risk notes]
```

```python
def load_ledger(conn, as_of: date) -> Ledger: ...                       # one read transaction
def holdings(ledger: Ledger, pan: str | None = None) -> list[Holding]: ...
def open_lots(ledger: Ledger) -> list[Lot]: ...
def reconcile(ledger: Ledger, snapshots: list[Snapshot]) -> list[ReconcileRow]: ...
def realized_gains(ledger: Ledger, fy: str, pan: str) -> GainsReport: ...
def export_schedule_112a_csv(report: GainsReport) -> str: ...
def schedule_fa(ledger: Ledger, calendar_year: int, pan: str) -> ScheduleFA: ...
def twr(ledger: Ledger, start: date, end: date, pan: str | None = None) -> Decimal: ...
def xirr(cashflows: list[tuple[date, Decimal]]) -> Decimal | None: ...
def overlap(a: SchemePortfolio, b: SchemePortfolio) -> Decimal: ...
def effective_stocks(weights: Mapping[str, Decimal]) -> Decimal: ...    # 1 / Σw²
def risk_notes(ledger: Ledger) -> list[RiskNote]: ...
```

**Rules** *(statutory section/rule citations under the Income-tax Act 2025 / Rules 2026 are verified by owner/CA against official text before tax filing; see [vision.md](../vision.md))*

| Area | Rule |
| --- | --- |
| Lot matching | FIFO per `(account, instrument)` for MF folios and Indian demat holdings. Stamp duty allocates to cost proportionally with conservation invariant `Σ(allocated) == original`; STT is not netted. |
| Switch / merger | A switch is a taxable sale plus a buy. `SWITCH_IN_MERGER` carries original cost and acquisition date over. |
| Segregation / split / bonus | `SEGREGATION` splits cost by NAV ratio with original date. Splits rescale lots; bonuses open a lot at zero cost with allotment date. |
| Term and rate | Asset kind + dated `scheme_classification` + dated rule table in `tax/rules.py` (₹1.25L equity LTCG cap applied once per PAN per FY across equity shares and equity MFs). |
| Grandfathering | For equity acquired on or before 31 Jan 2018: deemed cost = `max(actual, min(nav_2018_01_31, sale))` (adjusted for post-2018 splits). |
| Foreign shares (M3) | 24-month LTCG at 12.5% (no ₹1.25L cap); cost/proceeds converted at month-end preceding SBI TTBR (`cg_month_end_ttbr`); Form 44 FTC tracking + ₹1L CA-certificate watch; US $60k estate-tax watch. |
| Schedule FA (M3) | Calendar year (1 Jan–31 Dec): initial, peak, closing value, proceeds, income at daily SBI TTBR (`fa_daily_ttbr`). |
| SGB (M4) | Maturity exemption only for `SGB_ISSUE` primary-subscription lots (Finance Act 2026); secondary `BUY` lots are taxable. |
| EPF / PPF (M4) | EPF interest on employee contributions above ₹2.5L/yr tracked in a taxable bucket; PPF is exempt (EEE). |
| Returns | **TWR** measures portfolio performance from daily/cashflow-boundary valuations (excluding external flow timing). **XIRR** measures investor money-weighted return using only boundary cashflows (IDCW reinvestments open lots, not cashflows); refuses to annualise < 1 year and flags multi-root flows. |
| Look-through (M5) | Value × scheme weight per underlying stock; hedged equity excluded; SEBI Feb-2026 overlap formula (`Σ min(wA, wB)`); effective stocks = `1 / Σw²`. |

**Risk notes** fill the Overview's right margin: statement staleness, reconciliation mismatches, coverage gaps, LTCG harvest headroom, concentration/overlap (M5), US $60k estate watch and Form 44 ₹1L trigger (M3).

Every report row carries its provenance: lot IDs, price row, FX row, and rule version.

## Choices

- **Recompute on every read; store no cached gains (verified in Spike 1).** Revisit only if 50k-event replay exceeds 1 s.
- **Tax rates and thresholds live in dated code tables.** Finance Act changes go through PR review and tests instead of untraceable DB edits.
- **XIRR and TWR live in pure Python core.** A ~30-line bracketed root solver needs no SciPy dependency and handles edge cases explicitly.
