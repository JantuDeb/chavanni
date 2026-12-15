import { AlertTriangle, CheckCircle2 } from "lucide-react";
import React, { useMemo } from "react";
import type { components } from "../api/schema";
import { LedgerChart } from "../charts/LedgerChart";
import { Money } from "../components/money/Money";

type LookThroughResponse = components["schemas"]["LookThroughResponse"];

export interface OverlapRiskPageProps {
  data: LookThroughResponse;
  privacy: boolean;
  themeKey: string;
}

export const OverlapRiskPage: React.FC<OverlapRiskPageProps> = ({
  data,
  privacy,
  themeKey,
}) => {
  const sectorOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => {
      const top = data.sector_allocation.slice(0, 8).reverse();
      return {
        tooltip: {
          trigger: "axis" as const,
          backgroundColor: tokens.surfaceRaised,
          borderColor: tokens.rule,
          textStyle: { color: tokens.ink, fontSize: 12 },
        },
        grid: { left: 135, right: 36, top: 10, bottom: 24 },
        xAxis: {
          type: "value" as const,
          axisLabel: { color: tokens.inkMuted, fontSize: 11, formatter: "{value}%" },
          splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
        },
        yAxis: {
          type: "category" as const,
          data: top.map((s) => s.label),
          axisLabel: { color: tokens.ink, fontSize: 11 },
        },
        series: [
          {
            type: "bar" as const,
            data: top.map((s) => Number(s.pct)),
            itemStyle: { color: tokens.accent },
            barMaxWidth: 18,
          },
        ],
      };
    },
    [data.sector_allocation]
  );

  const capOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => {
      const slices = data.market_cap_allocation.slice().reverse();
      return {
        tooltip: {
          trigger: "axis" as const,
          backgroundColor: tokens.surfaceRaised,
          borderColor: tokens.rule,
          textStyle: { color: tokens.ink, fontSize: 12 },
        },
        grid: { left: 110, right: 36, top: 10, bottom: 24 },
        xAxis: {
          type: "value" as const,
          axisLabel: { color: tokens.inkMuted, fontSize: 11, formatter: "{value}%" },
          splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
        },
        yAxis: {
          type: "category" as const,
          data: slices.map((s) => s.label),
          axisLabel: { color: tokens.ink, fontSize: 11 },
        },
        series: [
          {
            type: "bar" as const,
            data: slices.map((s) => Number(s.pct)),
            itemStyle: { color: tokens.gain },
            barMaxWidth: 20,
          },
        ],
      };
    },
    [data.market_cap_allocation]
  );

  const overlapLookup = useMemo(() => {
    const map = new Map<string, { pct: string; common: number }>();
    for (const c of data.overlap_matrix) {
      map.set(`${c.scheme_a_id}:${c.scheme_b_id}`, {
        pct: c.overlap_pct,
        common: c.common_stocks,
      });
    }
    return map;
  }, [data.overlap_matrix]);

  const schemes = data.mf_schemes as Array<{
    instrument_id: number;
    name: string;
    market_value: string;
  }>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[20px] font-semibold">Look-through, Overlap &amp; Plan Audit</h1>
        <p className="text-[13px] text-[var(--cv-ink-muted)]">
          Combines direct NSE stock holdings with underlying mutual fund portfolios using SEBI
          Feb-2026 overlap rules (hedged equity excluded).
        </p>
      </div>

      {/* Headline Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
          <div className="text-[12px] text-[var(--cv-ink-muted)]">Look-through Equity</div>
          <div className="text-[18px] font-semibold mt-0.5">
            <Money value={data.total_equity_value} privacy={privacy} />
          </div>
        </div>
        <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
          <div className="text-[12px] text-[var(--cv-ink-muted)]">
            Effective Stocks (1 / Σw²)
          </div>
          <div className="text-[18px] font-semibold mt-0.5">
            {data.effective_stocks ?? "—"}
          </div>
        </div>
        <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
          <div className="text-[12px] text-[var(--cv-ink-muted)]">Top-10 Concentration</div>
          <div className="text-[18px] font-semibold mt-0.5">
            {data.top_10_concentration_pct !== null ? `${data.top_10_concentration_pct}%` : "—"}
          </div>
        </div>
        <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
          <div className="text-[12px] text-[var(--cv-ink-muted)]">Regular-plan fee drag / yr</div>
          <div className="text-[18px] font-semibold mt-0.5 text-[var(--cv-warning)]">
            <Money value={data.estimated_annual_commission_drag} privacy={privacy} />
          </div>
        </div>
      </div>

      {/* Sector & Market-Cap Horizontal Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <LedgerChart
          title="Look-through Sector Exposure"
          ariaSummary="Horizontal bar chart of look-through equity sector exposure."
          height={230}
          themeKey={themeKey}
          buildOption={sectorOption}
          tableHeaders={["Sector", "Value (₹)", "Weight %"]}
          tableRows={data.sector_allocation.map((s) => [
            s.label,
            privacy ? "₹ •••••" : Number(s.value).toLocaleString("en-IN"),
            `${s.pct}%`,
          ])}
        />
        <LedgerChart
          title="Market Cap Allocation"
          ariaSummary="Horizontal bar chart of Large, Mid, and Small cap split."
          height={230}
          themeKey={themeKey}
          buildOption={capOption}
          tableHeaders={["Market Cap", "Value (₹)", "Weight %"]}
          tableRows={data.market_cap_allocation.map((s) => [
            s.label,
            privacy ? "₹ •••••" : Number(s.value).toLocaleString("en-IN"),
            `${s.pct}%`,
          ])}
        />
      </div>

      {/* SEBI Feb-2026 Pairwise Overlap Matrix */}
      {schemes.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-[16px] font-semibold">
            Mutual Fund Pairwise Overlap Matrix (SEBI Σ min(wA, wB))
          </h2>
          <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
            <table className="cv-ledger-table">
              <thead>
                <tr>
                  <th>Scheme</th>
                  {schemes.map((s) => (
                    <th key={s.instrument_id} className="num max-w-[140px] truncate">
                      {s.name.split(" - ")[0]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {schemes.map((sa) => (
                  <tr key={sa.instrument_id}>
                    <td className="font-semibold max-w-[220px] truncate">{sa.name}</td>
                    {schemes.map((sb) => {
                      const cell = overlapLookup.get(`${sa.instrument_id}:${sb.instrument_id}`);
                      const pctNum = cell ? Number(cell.pct) : 0;
                      const isSelf = sa.instrument_id === sb.instrument_id;
                      const high = !isSelf && pctNum >= 40;
                      return (
                        <td
                          key={sb.instrument_id}
                          className={`num ${
                            isSelf
                              ? "text-[var(--cv-ink-muted)]"
                              : high
                              ? "font-semibold text-[var(--cv-warning)] bg-[var(--cv-warning-soft)]"
                              : ""
                          }`}
                          title={cell ? `${cell.common} common stocks` : undefined}
                        >
                          {cell ? `${cell.pct}%` : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Look-through Underlying Stocks */}
      <section className="space-y-2">
        <h2 className="text-[16px] font-semibold">
          True Underlying Stock Exposure ({data.underlying_stocks.length} stocks)
        </h2>
        <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
          <table className="cv-ledger-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Sector / Cap</th>
                <th className="num">Direct %</th>
                <th className="num">Via MFs %</th>
                <th className="num">Total %</th>
                <th className="num">Total Value</th>
                <th>Held via funds</th>
              </tr>
            </thead>
            <tbody>
              {data.underlying_stocks.slice(0, 25).map((u) => (
                <tr key={u.isin}>
                  <td>
                    <div className="font-semibold">{u.name}</div>
                    <div className="font-mono-code text-[11px] text-[var(--cv-ink-muted)]">
                      {u.isin}
                    </div>
                  </td>
                  <td className="text-[12px] text-[var(--cv-ink-muted)]">
                    {u.sector} · {u.market_cap}
                  </td>
                  <td className="num">{u.direct_pct}%</td>
                  <td className="num">{u.mf_pct}%</td>
                  <td className="num font-semibold">{u.total_pct}%</td>
                  <td className="num">
                    <Money value={u.total_value} privacy={privacy} />
                  </td>
                  <td className="text-[11px] text-[var(--cv-ink-muted)] max-w-[220px] truncate">
                    {u.fund_names.length > 0 ? u.fund_names.join(", ") : "Direct only"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Regular vs Direct Plan Audit */}
      <section className="space-y-2">
        <h2 className="text-[16px] font-semibold">Direct vs Regular Plan Audit</h2>
        <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
          <table className="cv-ledger-table">
            <thead>
              <tr>
                <th>Plan</th>
                <th>Mutual Fund Scheme</th>
                <th className="num">Market Value</th>
                <th className="num">TER %</th>
                <th className="num">Est. Annual Drag</th>
              </tr>
            </thead>
            <tbody>
              {data.plan_audit.map((p) => (
                <tr key={p.instrument_id}>
                  <td>
                    {p.plan_type === "regular" ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] border border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)] text-[11px] font-semibold">
                        <AlertTriangle className="w-3 h-3" />
                        Regular
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] border border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)] text-[11px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        Direct
                      </span>
                    )}
                  </td>
                  <td className="font-semibold">{p.scheme_name}</td>
                  <td className="num">
                    <Money value={p.market_value} privacy={privacy} />
                  </td>
                  <td className="num">{p.ter ? `${p.ter}%` : "—"}</td>
                  <td className="num">
                    {p.estimated_annual_drag ? (
                      <span className="text-[var(--cv-warning)] font-semibold">
                        <Money value={p.estimated_annual_drag} privacy={privacy} />
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
