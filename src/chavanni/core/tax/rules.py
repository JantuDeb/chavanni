"""Dated Indian capital gains tax rule tables (FY 2024-25 through FY 2026-27+)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

BUDGET_2024_CUTOFF = date(2024, 7, 23)
SECTION_50AA_CUTOFF = date(2023, 4, 1)
GRANDFATHERING_DATE = date(2018, 1, 31)

RULE_VERSION = "IN-FY2026-27-v1"


@dataclass(frozen=True, slots=True)
class TaxRuleDecision:
    rule_version: str
    section: str  # 112A | 111A | 112 | 50AA | EXEMPT
    term: str  # LTCG | STCG | EXEMPT
    rate_pct: Decimal | None  # None means slab rate
    holding_days: int
    ltcg_threshold_days: int


def equity_ltcg_exemption(fy: str) -> Decimal:
    """Annual per-PAN Section 112A exemption limit."""
    start_year = int(fy.split("-")[0])
    if start_year >= 2024:
        return Decimal("125000")
    return Decimal("100000")


def classify_disposal(
    *,
    kind: str,
    scheme_basis: str,
    acq_date: date,
    sell_date: date,
    sell_event_type: str,
    is_sgb_primary: bool,
) -> TaxRuleDecision:
    """Classify a closed lot match under Indian Income-tax rules."""
    days = (sell_date - acq_date).days

    # Sovereign Gold Bonds: RBI maturity redemption of primary subscription is exempt
    if kind == "sgb" and is_sgb_primary and sell_event_type == "REDEMPTION":
        return TaxRuleDecision(
            rule_version=RULE_VERSION,
            section="EXEMPT",
            term="EXEMPT",
            rate_pct=Decimal("0"),
            holding_days=days,
            ltcg_threshold_days=2922,
        )

    post_budget_24 = sell_date >= BUDGET_2024_CUTOFF

    # Listed Indian Equity, Equity ETF, Equity-oriented Mutual Fund
    if scheme_basis == "equity_oriented":
        threshold = 365
        if days > threshold:
            return TaxRuleDecision(
                rule_version=RULE_VERSION,
                section="112A",
                term="LTCG",
                rate_pct=Decimal("12.5") if post_budget_24 else Decimal("10"),
                holding_days=days,
                ltcg_threshold_days=threshold,
            )
        return TaxRuleDecision(
            rule_version=RULE_VERSION,
            section="111A",
            term="STCG",
            rate_pct=Decimal("20") if post_budget_24 else Decimal("15"),
            holding_days=days,
            ltcg_threshold_days=threshold,
        )

    # Specified Mutual Fund (Section 50AA — debt/liquid <=35% equity)
    if scheme_basis == "specified_mf":
        if acq_date >= SECTION_50AA_CUTOFF:
            return TaxRuleDecision(
                rule_version=RULE_VERSION,
                section="50AA",
                term="STCG",
                rate_pct=None,  # Slab rate
                holding_days=days,
                ltcg_threshold_days=999999,
            )
        threshold = 730 if post_budget_24 else 1095
        if days > threshold:
            return TaxRuleDecision(
                rule_version=RULE_VERSION,
                section="112",
                term="LTCG",
                rate_pct=Decimal("12.5") if post_budget_24 else Decimal("20"),
                holding_days=days,
                ltcg_threshold_days=threshold,
            )
        return TaxRuleDecision(
            rule_version=RULE_VERSION,
            section="50AA",
            term="STCG",
            rate_pct=None,
            holding_days=days,
            ltcg_threshold_days=threshold,
        )

    # Other assets (Gold ETF, SGB secondary sale, Hybrid <=65% equity)
    threshold = 730 if post_budget_24 else 1095
    if days > threshold:
        return TaxRuleDecision(
            rule_version=RULE_VERSION,
            section="112",
            term="LTCG",
            rate_pct=Decimal("12.5") if post_budget_24 else Decimal("20"),
            holding_days=days,
            ltcg_threshold_days=threshold,
        )
    return TaxRuleDecision(
        rule_version=RULE_VERSION,
        section="SLAB",
        term="STCG",
        rate_pct=None,
        holding_days=days,
        ltcg_threshold_days=threshold,
    )
