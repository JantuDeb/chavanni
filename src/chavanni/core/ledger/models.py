"""Domain dataclasses for the Chavanni ledger, lots, holdings, and reconciliation."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

ZERO = Decimal("0")
ONE = Decimal("1")
HUNDRED = Decimal("100")


@dataclass(frozen=True, slots=True)
class PanInfo:
    pan: str
    label: str
    is_primary: bool


@dataclass(frozen=True, slots=True)
class Account:
    id: int
    kind: str  # mf_folio | demat | broker | fixed_income | manual
    institution: str
    external_id: str
    owner_pan: str | None
    holding_pattern: str
    owner_confirmed_at: str | None
    status: str
    superseded_by: int | None


@dataclass(frozen=True, slots=True)
class Instrument:
    id: int
    kind: str  # mutual_fund | equity | etf | sgb | epf | ppf | custom | benchmark
    isin: str | None
    amfi_code: str | None
    ticker: str | None
    exchange: str | None
    name: str
    amc: str | None
    category: str | None
    sub_category: str | None
    plan_type: str | None  # direct | regular | None
    option_type: str | None  # growth | idcw | None
    sector: str | None
    market_cap: str | None  # large | mid | small | None
    ter: Decimal | None
    currency: str
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def bucket(self) -> str:
        if self.kind == "mutual_fund":
            return "mutual_funds"
        if self.kind in ("equity", "etf"):
            return "equity"
        return "fixed_gold"

    def matches_bucket(self, bucket: str | None) -> bool:
        """Match either fine-grained asset filters (stocks/etfs/mutual_funds) or broad buckets."""
        if not bucket or bucket == "all":
            return True
        if bucket == "mutual_funds":
            return self.kind == "mutual_fund"
        if bucket == "stocks":
            return self.kind == "equity"
        if bucket == "etfs":
            return self.kind == "etf"
        if bucket == "equity":
            return self.kind in ("equity", "etf")
        if bucket == "fixed_gold":
            return self.kind not in ("mutual_fund", "equity", "etf")
        return self.bucket == bucket


@dataclass(frozen=True, slots=True)
class LedgerEvent:
    id: int
    event_type: str
    account_id: int
    instrument_id: int
    trade_date: date
    settle_date: date | None
    quantity: Decimal
    price: Decimal
    amount: Decimal
    fees: Decimal
    currency: str
    related_event_id: int | None
    source_kind: str
    import_file_id: int | None
    dedup_key: str
    occurrence_index: int
    detail: dict[str, Any]


@dataclass(frozen=True, slots=True)
class CorporateAction:
    id: int
    instrument_id: int
    action_kind: str  # SPLIT | BONUS | DEMERGER | MERGER | ISIN_CHANGE
    ex_date: date
    record_date: date | None
    ratio_num: Decimal
    ratio_den: Decimal
    detail: dict[str, Any]
    source: str


@dataclass(frozen=True, slots=True)
class PricePoint:
    instrument_id: int
    as_of: date
    source: str
    price: Decimal
    prev_close: Decimal | None
    currency: str


@dataclass(frozen=True, slots=True)
class SchemeClassRow:
    instrument_id: int
    effective_from: date
    effective_to: date | None
    basis: str  # equity_oriented | specified_mf | other
    source: str


@dataclass(frozen=True, slots=True)
class StatementSnapshot:
    id: int
    import_file_id: int
    account_id: int
    instrument_id: int
    as_of: date
    reported_units: Decimal
    reported_value: Decimal | None
    source_kind: str


@dataclass(frozen=True, slots=True)
class MfHoldingRow:
    scheme_id: int
    month: str
    holding_isin: str
    holding_name: str
    weight: Decimal  # 0..100 percentage
    asset_type: str
    sector: str | None
    market_cap: str | None
    is_hedged: bool
    source: str


@dataclass(slots=True)
class OpenLot:
    lot_id: int
    account_id: int
    instrument_id: int
    owner_pan: str | None
    acq_date: date
    event_type: str
    original_units: Decimal
    remaining_units: Decimal
    unit_cost: Decimal
    remaining_cost: Decimal
    remaining_fees: Decimal
    post_2018_split_factor: Decimal
    is_sgb_primary: bool = False
    is_epf_taxable: bool = False


@dataclass(frozen=True, slots=True)
class ClosedLotMatch:
    sell_event_id: int
    sell_event_type: str
    lot_id: int
    lot_event_type: str
    account_id: int
    instrument_id: int
    owner_pan: str | None
    acq_date: date
    sell_date: date
    units: Decimal
    cost_amount: Decimal
    allocated_acq_fees: Decimal
    sale_amount: Decimal
    allocated_sell_fees: Decimal
    stt: Decimal
    post_2018_split_factor: Decimal
    is_sgb_primary: bool


@dataclass(slots=True)
class CashBalanceState:
    """Tracks EPF/PPF/manual valuation balance buckets."""

    account_id: int
    instrument_id: int
    owner_pan: str | None
    total_contributions: Decimal = ZERO
    total_withdrawals: Decimal = ZERO
    exempt_interest: Decimal = ZERO
    taxable_interest: Decimal = ZERO
    manual_valuation: Decimal | None = None
    manual_valuation_date: date | None = None
    fy_employee_contrib: dict[str, Decimal] = field(default_factory=dict)
    fy_interest: dict[str, tuple[Decimal, Decimal]] = field(default_factory=dict)

    @property
    def balance(self) -> Decimal:
        if self.manual_valuation is not None:
            return self.manual_valuation
        return (
            self.total_contributions
            - self.total_withdrawals
            + self.exempt_interest
            + self.taxable_interest
        )


@dataclass(slots=True)
class Ledger:
    as_of: date
    pans: dict[str, PanInfo]
    accounts: dict[int, Account]
    instruments: dict[int, Instrument]
    events: list[LedgerEvent]
    corporate_actions: dict[int, list[CorporateAction]]
    prices_by_inst: dict[int, list[PricePoint]]
    scheme_classes: dict[int, list[SchemeClassRow]]
    nav_2018: dict[int, Decimal]
    snapshots: list[StatementSnapshot]
    mf_holdings: dict[int, list[MfHoldingRow]]
    import_latest_dates: dict[str, date]
    # Derived read-only indexes (price date lists, events by instrument) built lazily.
    memo: dict[Any, Any] = field(default_factory=dict, repr=False, compare=False)


@dataclass(slots=True)
class ReplayResult:
    open_lots: list[OpenLot]
    closed_matches: list[ClosedLotMatch]
    cash_balances: dict[tuple[int, int], CashBalanceState]
    units_by_acc_inst: dict[tuple[int, int], Decimal]
    unmatched_disposals: list[tuple[int, int, date, Decimal]] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class HoldingSummary:
    instrument_id: int
    isin: str | None
    amfi_code: str | None
    ticker: str | None
    name: str
    kind: str
    bucket: str
    amc: str | None
    category: str | None
    sub_category: str | None
    plan_type: str | None
    sector: str | None
    market_cap: str | None
    ter: Decimal | None
    units: Decimal
    avg_cost: Decimal | None
    cost_basis: Decimal
    latest_price: Decimal | None
    price_date: date | None
    price_source: str | None
    prev_close: Decimal | None
    market_value: Decimal | None
    day_change: Decimal | None
    day_change_pct: Decimal | None
    unrealized_gain: Decimal | None
    unrealized_gain_pct: Decimal | None
    xirr_pct: Decimal | None
    xirr_annualised: bool
    account_ids: tuple[int, ...]
    owner_pans: tuple[str, ...]
    scheme_basis: str


@dataclass(frozen=True, slots=True)
class ReconcileRow:
    account_id: int
    account_label: str
    owner_pan: str | None
    instrument_id: int
    instrument_name: str
    isin: str | None
    as_of: date
    source_kind: str
    reported_units: Decimal
    computed_units: Decimal
    diff_units: Decimal
    reported_value: Decimal | None
    status: str  # match | mismatch
