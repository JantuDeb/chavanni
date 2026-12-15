"""Read-only stdio MCP server backed by DB-enforced read-only SQLite WAL access."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from mcp.server import MCPServer

from chavanni.core.analytics.lookthrough import compute_look_through
from chavanni.core.analytics.returns import portfolio_cashflows, twr_and_series, xirr
from chavanni.core.config import Config
from chavanni.core.db.connect import connect_ro
from chavanni.core.ledger.engine import (
    compute_holdings,
    compute_reconcile,
    indian_fy,
    load_ledger,
    replay_lots,
)
from chavanni.core.ledger.models import ZERO
from chavanni.core.secrets import mask_pan
from chavanni.core.tax.gains import realized_gains, tax_harvesting


def create_mcp_server(config: Config | None = None) -> MCPServer:
    cfg = config or Config.load()
    mcp = MCPServer("Chavanni")

    def _open_ro():
        return connect_ro(cfg.db_path)

    @mcp.tool()
    def get_overview(pan: str | None = None, bucket: str = "all", as_of: str | None = None) -> dict[str, Any]:
        """Return portfolio net worth, cost basis, TWR, XIRR, and provenance as of date."""
        eff_date = date.fromisoformat(as_of) if as_of else date.today()
        conn = _open_ro()
        try:
            ledger = load_ledger(conn, as_of=eff_date)
        finally:
            conn.close()
        rep = replay_lots(ledger)
        hs = compute_holdings(ledger, rep, pan=pan, bucket=bucket)
        invested = sum((h.cost_basis for h in hs), ZERO)
        valued = [h for h in hs if h.market_value is not None]
        net_worth = sum((h.market_value for h in valued), ZERO) if valued else None
        twr_res = twr_and_series(ledger, date(eff_date.year, 4, 1) if eff_date.month >= 4 else date(eff_date.year - 1, 4, 1), eff_date, pan=pan, bucket=bucket)
        xirr_res = xirr(portfolio_cashflows(ledger, pan=pan, bucket=bucket, current_value=net_worth))
        gain = (net_worth - invested) if net_worth is not None else None
        return {
            "as_of": eff_date.isoformat(),
            "scope": mask_pan(pan) if pan else "Family",
            "bucket": bucket,
            "holdings_count": len(hs),
            "total_invested": f"{invested:.2f}",
            "net_worth": f"{net_worth:.2f}" if net_worth is not None else None,
            "unrealized_gain": f"{gain:.2f}" if gain is not None else None,
            "twr_pct": str(twr_res.twr_pct) if twr_res.twr_pct is not None else None,
            "twr_annualised": twr_res.annualised,
            "xirr_pct": str(xirr_res.rate_pct) if xirr_res.rate_pct is not None else None,
            "xirr_annualised": xirr_res.annualised,
        }

    @mcp.tool()
    def get_holdings(pan: str | None = None, bucket: str = "all", as_of: str | None = None) -> list[dict[str, Any]]:
        """List valued holdings with units, cost basis, price provenance, and XIRR."""
        eff_date = date.fromisoformat(as_of) if as_of else date.today()
        conn = _open_ro()
        try:
            ledger = load_ledger(conn, as_of=eff_date)
        finally:
            conn.close()
        hs = compute_holdings(ledger, pan=pan, bucket=bucket)
        return [
            {
                "instrument_id": h.instrument_id,
                "name": h.name,
                "isin": h.isin,
                "kind": h.kind,
                "plan_type": h.plan_type,
                "units": f"{h.units:.4f}",
                "cost_basis": f"{h.cost_basis:.2f}",
                "latest_price": f"{h.latest_price:.2f}" if h.latest_price is not None else None,
                "price_date": h.price_date.isoformat() if h.price_date else None,
                "price_source": h.price_source,
                "market_value": f"{h.market_value:.2f}" if h.market_value is not None else None,
                "xirr_pct": str(h.xirr_pct) if h.xirr_pct is not None else None,
            }
            for h in hs
        ]

    @mcp.tool()
    def get_lots(pan: str | None = None, instrument_id: int | None = None) -> list[dict[str, Any]]:
        """List open FIFO lots with acquisition dates, remaining units, and cost basis."""
        conn = _open_ro()
        try:
            ledger = load_ledger(conn)
        finally:
            conn.close()
        rep = replay_lots(ledger)
        out = []
        for lot in rep.open_lots:
            if pan and lot.owner_pan != pan:
                continue
            if instrument_id is not None and lot.instrument_id != instrument_id:
                continue
            if lot.remaining_units <= ZERO:
                continue
            inst = ledger.instruments[lot.instrument_id]
            out.append(
                {
                    "lot_id": lot.lot_id,
                    "instrument_id": lot.instrument_id,
                    "instrument_name": inst.name,
                    "isin": inst.isin,
                    "acq_date": lot.acq_date.isoformat(),
                    "remaining_units": f"{lot.remaining_units:.4f}",
                    "remaining_cost": f"{lot.remaining_cost:.2f}",
                    "holding_days": (ledger.as_of - lot.acq_date).days,
                }
            )
        return out

    @mcp.tool()
    def list_events(pan: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        """List recent append-only ledger events."""
        conn = _open_ro()
        try:
            ledger = load_ledger(conn)
        finally:
            conn.close()
        out = []
        for ev in reversed(ledger.events):
            acc = ledger.accounts[ev.account_id]
            inst = ledger.instruments[ev.instrument_id]
            if pan and acc.owner_pan != pan:
                continue
            out.append(
                {
                    "id": ev.id,
                    "trade_date": ev.trade_date.isoformat(),
                    "event_type": ev.event_type,
                    "instrument_name": inst.name,
                    "quantity": f"{ev.quantity:.4f}",
                    "price": f"{ev.price:.2f}",
                    "amount": f"{ev.amount:.2f}",
                    "source_kind": ev.source_kind,
                }
            )
            if len(out) >= limit:
                break
        return out

    @mcp.tool()
    def get_reconcile_status(pan: str | None = None) -> list[dict[str, Any]]:
        """Compare statement closing balances against computed FIFO holdings."""
        conn = _open_ro()
        try:
            ledger = load_ledger(conn)
        finally:
            conn.close()
        return [
            {
                "account_label": r.account_label,
                "instrument_name": r.instrument_name,
                "as_of": r.as_of.isoformat(),
                "reported_units": f"{r.reported_units:.4f}",
                "computed_units": f"{r.computed_units:.4f}",
                "diff_units": f"{r.diff_units:.4f}",
                "status": r.status,
            }
            for r in compute_reconcile(ledger, pan=pan)
        ]

    @mcp.tool()
    def get_job_status(limit: int = 10) -> list[dict[str, Any]]:
        """Return recent sync and backup job runs."""
        conn = _open_ro()
        try:
            rows = conn.execute(
                "SELECT job_name, status, started_at, finished_at, summary, error FROM job_runs ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        finally:
            conn.close()
        return [dict(r) for r in rows]

    @mcp.tool()
    def get_realized_gains(pan: str, fy: str | None = None) -> dict[str, Any]:
        """Compute per-PAN realized FIFO capital gains for a financial year."""
        target_fy = fy or indian_fy(date.today())
        conn = _open_ro()
        try:
            ledger = load_ledger(conn)
        finally:
            conn.close()
        rep = realized_gains(ledger, target_fy, pan)
        return {
            "fy": rep.fy,
            "pan": mask_pan(rep.pan),
            "ltcg_112a_gain": f"{rep.ltcg_112a_gain:.2f}",
            "ltcg_112a_exemption_limit": f"{rep.ltcg_112a_exemption_limit:.2f}",
            "ltcg_112a_headroom": f"{rep.ltcg_112a_headroom:.2f}",
            "ltcg_112a_taxable": f"{rep.ltcg_112a_taxable:.2f}",
            "stcg_111a_gain": f"{rep.stcg_111a_gain:.2f}",
            "stcg_slab_gain": f"{rep.stcg_slab_gain:.2f}",
            "rows_count": len(rep.rows),
        }

    @mcp.tool()
    def get_tax_harvesting(pan: str, fy: str | None = None) -> dict[str, Any]:
        """Return tax-gain and tax-loss harvesting opportunities for a PAN."""
        target_fy = fy or indian_fy(date.today())
        conn = _open_ro()
        try:
            ledger = load_ledger(conn)
        finally:
            conn.close()
        res = tax_harvesting(ledger, target_fy, pan)
        return {
            "fy": res.fy,
            "ltcg_112a_headroom": f"{res.ltcg_112a_headroom:.2f}",
            "gain_candidates": [
                {
                    "instrument_name": c.instrument_name,
                    "unrealized_gain": f"{c.unrealized_gain:.2f}",
                    "market_value": f"{c.market_value:.2f}",
                }
                for c in res.gain_harvest_candidates[:10]
            ],
            "loss_candidates": [
                {
                    "instrument_name": c.instrument_name,
                    "unrealized_gain": f"{c.unrealized_gain:.2f}",
                    "term": c.term,
                }
                for c in res.loss_harvest_candidates[:10]
            ],
        }

    @mcp.tool()
    def get_look_through(pan: str | None = None) -> dict[str, Any]:
        """Compute SEBI Feb-2026 look-through overlap, effective stocks, and regular-plan drag."""
        conn = _open_ro()
        try:
            ledger = load_ledger(conn)
        finally:
            conn.close()
        lt = compute_look_through(ledger, pan=pan)
        return {
            "total_equity_value": f"{lt.total_equity_value:.2f}",
            "effective_stocks": str(lt.effective_stocks) if lt.effective_stocks else None,
            "top_10_concentration_pct": str(lt.top_10_concentration_pct) if lt.top_10_concentration_pct else None,
            "regular_plan_value": f"{lt.regular_plan_value:.2f}",
            "estimated_annual_commission_drag": f"{lt.estimated_annual_commission_drag:.2f}",
            "top_stocks": [
                {
                    "name": u.name,
                    "isin": u.isin,
                    "total_pct": str(u.total_pct),
                    "direct_pct": str(u.direct_pct),
                    "mf_pct": str(u.mf_pct),
                }
                for u in lt.underlying_stocks[:15]
            ],
            "high_overlap_pairs": [
                {
                    "scheme_a": c.scheme_a_name,
                    "scheme_b": c.scheme_b_name,
                    "overlap_pct": str(c.overlap_pct),
                    "common_stocks": c.common_stocks,
                }
                for c in lt.overlap_matrix
                if c.scheme_a_id < c.scheme_b_id and c.overlap_pct >= Decimal("25")
            ],
        }

    return mcp


def run_mcp_stdio(config: Config | None = None) -> None:
    server = create_mcp_server(config)
    server.run(transport="stdio")
