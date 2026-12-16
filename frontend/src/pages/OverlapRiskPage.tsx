import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { components } from "../api/schema";
import { LedgerChart } from "../charts/LedgerChart";
import { InfoTip } from "../components/common/InfoTip";
import { LedgerTable } from "../components/common/LedgerTable";
import { Money } from "../components/money/Money";

type LookThroughResponse = components["schemas"]["LookThroughResponse"];
type UnderlyingStockDto = components["schemas"]["UnderlyingStockDto"];

export interface OverlapRiskPageProps {
  data: LookThroughResponse;
  privacy: boolean;
  themeKey: string;
  onRunJob?: (jobName: string) => Promise<void>;
}

function overlapCellStyle(pct: number, isSelf: boolean): string {
  if (isSelf) {
    return "bg-[var(--cv-surface-sunken)] text-[var(--cv-ink-muted)]";
  }
  if (pct >= 40) {
    return "font-semibold text-[var(--cv-loss)] bg-[var(--cv-loss-soft)]";
  }
  if (pct >= 20) {
    return "font-semibold text-[var(--cv-warning)] bg-[var(--cv-warning-soft)]";
  }
  if (pct > 0) {
    return "text-[var(--cv-accent)] bg-[var(--cv-accent-soft)]/50";
  }
  return "text-[var(--cv-ink-muted)]";
}

export const OverlapRiskPage: React.FC<OverlapRiskPageProps> = ({
  data,
  privacy,
  themeKey,
  onRunJob,
}) => {
  const [syncingMf, setSyncingMf] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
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
        grid: { left: 138, right: 38, top: 10, bottom: 24 },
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
            itemStyle: { color: tokens.accent, borderRadius: [0, 4, 4, 0] },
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
        grid: { left: 110, right: 38, top: 10, bottom: 24 },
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
            itemStyle: { color: tokens.gold, borderRadius: [0, 4, 4, 0] },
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

  const effNum = data.effective_stocks ? Number(data.effective_stocks) : null;
  const effHealth =
    effNum === null
      ? null
      : effNum < 10
      ? { label: "Concentrated", cls: "text-[var(--cv-warning)] bg-[var(--cv-warning-soft)]" }
      : effNum <= 20
      ? { label: "Moderate", cls: "text-[var(--cv-accent)] bg-[var(--cv-accent-soft)]" }
      : { label: "Diversified", cls: "text-[var(--cv-gain)] bg-[var(--cv-gain-soft)]" };

  const top10Num =
    data.top_10_concentration_pct !== null ? Number(data.top_10_concentration_pct) : null;
  const feeDragNum = Number(data.estimated_annual_commission_drag || 0);

  const stockColumns = useMemo<ColumnDef<UnderlyingStockDto, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Company",
        cell: ({ row }) => (
          <div>
            <div className="font-semibold">{row.original.name}</div>
            <div className="font-mono-code text-[11px] text-[var(--cv-ink-muted)]">
              {row.original.isin}
            </div>
          </div>
        ),
      },
      {
        id: "sector_cap",
        accessorFn: (r) => `${r.sector} · ${r.market_cap}`,
        header: "Sector / Cap",
        cell: ({ row }) => (
          <span className="text-[12px] text-[var(--cv-ink-muted)]">
            {row.original.sector} · {row.original.market_cap}
          </span>
        ),
      },
      {
        id: "direct_pct",
        accessorFn: (r) => Number(r.direct_pct),
        header: "Direct %",
        cell: ({ row }) => `${row.original.direct_pct}%`,
      },
      {
        id: "mf_pct",
        accessorFn: (r) => Number(r.mf_pct),
        header: "Via MFs %",
        cell: ({ row }) => `${row.original.mf_pct}%`,
      },
      {
        id: "total_pct",
        accessorFn: (r) => Number(r.total_pct),
        header: "Total %",
        cell: ({ row }) => {
          const dPct = Number(row.original.direct_pct || 0);
          const mPct = Number(row.original.mf_pct || 0);
          const tot = Math.max(0.1, dPct + mPct);
          return (
            <div className="inline-flex items-center justify-end gap-2">
              <div
                className="w-12 h-1.5 rounded-full bg-[var(--cv-surface-sunken)] overflow-hidden hidden sm:flex"
                title={`Direct ${dPct}% · Via MFs ${mPct}%`}
              >
                <div
                  style={{ width: `${(dPct / tot) * 100}%`, backgroundColor: "var(--cv-accent)" }}
                />
                <div
                  style={{ width: `${(mPct / tot) * 100}%`, backgroundColor: "var(--cv-gold)" }}
                />
              </div>
              <span className="font-semibold">{row.original.total_pct}%</span>
            </div>
          );
        },
      },
      {
        id: "total_value",
        accessorFn: (r) => Number(r.total_value),
        header: "Total Value",
        cell: ({ row }) => <Money value={row.original.total_value} privacy={privacy} />,
      },
      {
        id: "fund_names",
        accessorFn: (r) => (r.fund_names.length > 0 ? r.fund_names.join(", ") : "Direct only"),
        header: "Held via funds",
        cell: ({ row }) => {
          const text =
            row.original.fund_names.length > 0
              ? row.original.fund_names.join(", ")
              : "Direct only";
          return (
            <span
              title={text}
              className="text-[11px] text-[var(--cv-ink-muted)] max-w-[240px] truncate block"
            >
              {text}
            </span>
          );
        },
      },
    ],
    [privacy]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight">
          Look-through, Overlap &amp; Plan Audit
        </h1>
        <p className="text-[13px] text-[var(--cv-ink-muted)]">
          Combines direct NSE stock holdings with underlying mutual fund portfolios using SEBI
          Feb-2026 overlap rules (hedged equity excluded).
        </p>
      </div>

      {/* Headline Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="cv-card p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Look-through Equity
          </div>
          <div className="text-[20px] font-semibold">
            <Money value={data.total_equity_value} privacy={privacy} />
          </div>
          <div className="text-[11px] text-[var(--cv-ink-muted)]">
            Direct stocks + equity MF underlying
          </div>
        </div>

        <div className="cv-card p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)] flex items-center gap-1">
            <span>Effective Stocks (1 / Σw²)</span>
            <InfoTip term="EFFECTIVE_STOCKS" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[20px] font-semibold">{data.effective_stocks ?? "—"}</span>
            {effHealth && (
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${effHealth.cls}`}>
                {effHealth.label}
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--cv-ink-muted)]">
            {data.underlying_stocks.length} disclosed stocks total
          </div>
        </div>

        <div className="cv-card p-4 space-y-1.5">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Top-10 Concentration
          </div>
          <div className="text-[20px] font-semibold">
            {top10Num !== null ? `${data.top_10_concentration_pct}%` : "—"}
          </div>
          {top10Num !== null && (
            <div className="h-1.5 rounded-full bg-[var(--cv-surface-sunken)] overflow-hidden">
              <div
                className={`h-full ${
                  top10Num >= 75 ? "bg-[var(--cv-warning)]" : "bg-[var(--cv-accent)]"
                }`}
                style={{ width: `${Math.min(100, top10Num)}%` }}
              />
            </div>
          )}
        </div>

        <div className="cv-card p-4 space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Regular-plan fee drag / yr
          </div>
          {feeDragNum > 0 ? (
            <>
              <div className="text-[20px] font-semibold text-[var(--cv-warning)]">
                <Money value={data.estimated_annual_commission_drag} privacy={privacy} />
              </div>
              <div className="text-[11px] text-[var(--cv-ink-muted)]">
                Switch Regular plans to Direct to save
              </div>
            </>
          ) : (
            <>
              <div className="text-[20px] font-semibold text-[var(--cv-gain)]">
                ₹0 · All Direct ✓
              </div>
              <div className="text-[11px] text-[var(--cv-ink-muted)]">
                Zero distributor commission drag
              </div>
            </>
          )}
        </div>
      </div>

      {/* Sector & Market-Cap Horizontal Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <LedgerChart
          title="Look-through Sector Exposure"
          ariaSummary="Horizontal bar chart of look-through equity sector exposure."
          height={235}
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
          height={235}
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

      {/* Empty-disclosures prompt when user holds MFs but sync-mf-portfolios hasn't populated holdings */}
      {data.plan_audit.length > 0 && schemes.length === 0 && (
        <div className="cv-card p-4 border-[var(--cv-warning)]/60 bg-[var(--cv-warning-soft)] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--cv-warning)]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Mutual fund portfolio disclosures not yet synced</span>
            </div>
            <p className="text-[12px] text-[var(--cv-ink)] leading-relaxed">
              You hold {data.plan_audit.length} mutual fund scheme
              {data.plan_audit.length === 1 ? "" : "s"}, but monthly underlying stock disclosures
              haven&apos;t been imported yet—so MF overlap, look-through stocks, and MF sector
              exposures are not included below.
            </p>
            {syncError && (
              <p className="text-[12px] text-[var(--cv-error)] font-semibold">{syncError}</p>
            )}
          </div>
          {onRunJob && (
            <button
              type="button"
              disabled={syncingMf}
              onClick={async () => {
                setSyncError(null);
                setSyncingMf(true);
                try {
                  await onRunJob("sync-mf-portfolios");
                } catch (err) {
                  setSyncError(
                    err instanceof Error ? err.message : "Failed to sync MF portfolio holdings"
                  );
                } finally {
                  setSyncingMf(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[var(--cv-accent)] hover:bg-[var(--cv-accent-hover)] text-[var(--cv-accent-ink)] text-[12px] font-semibold disabled:opacity-60 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingMf ? "animate-spin" : ""}`} />
              <span>{syncingMf ? "Syncing MF Holdings…" : "Sync MF Holdings Now"}</span>
            </button>
          )}
        </div>
      )}

      {/* SEBI Feb-2026 Pairwise Overlap Matrix Heatmap */}
      {schemes.length > 0 && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
              <span>Mutual Fund Pairwise Overlap Matrix (SEBI Σ min(wA, wB))</span>
              <InfoTip term="SEBI_OVERLAP" />
            </h2>
            <div className="flex items-center gap-2 text-[11px] text-[var(--cv-ink-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[var(--cv-accent-soft)] border border-[var(--cv-rule)]" />
                &lt;20%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[var(--cv-warning-soft)] border border-[var(--cv-warning)]/40" />
                20–39%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[var(--cv-loss-soft)] border border-[var(--cv-loss)]/40" />
                ≥40% high
              </span>
            </div>
          </div>

          <div className="cv-card overflow-x-auto">
            <table className="cv-ledger-table">
              <thead>
                <tr>
                  <th>Scheme</th>
                  {schemes.map((s) => (
                    <th
                      key={s.instrument_id}
                      title={s.name}
                      className="num max-w-[150px] truncate"
                    >
                      {s.name.split(" - ")[0]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {schemes.map((sa) => (
                  <tr key={sa.instrument_id}>
                    <td className="font-semibold max-w-[230px] truncate" title={sa.name}>
                      {sa.name}
                    </td>
                    {schemes.map((sb) => {
                      const cell = overlapLookup.get(`${sa.instrument_id}:${sb.instrument_id}`);
                      const pctNum = cell ? Number(cell.pct) : 0;
                      const isSelf = sa.instrument_id === sb.instrument_id;
                      return (
                        <td
                          key={sb.instrument_id}
                          className={`num transition-colors ${overlapCellStyle(pctNum, isSelf)}`}
                          title={
                            isSelf
                              ? `Disclosed equity holdings sum: ${cell?.pct || "0"}%`
                              : cell
                              ? `${cell.common} common stocks (${cell.pct}% overlap)`
                              : undefined
                          }
                        >
                          {isSelf ? (
                            <span className="text-[11px]">Self ({cell?.pct ?? "100"}%)</span>
                          ) : cell ? (
                            `${cell.pct}%`
                          ) : (
                            "—"
                          )}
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

      {/* Searchable Look-through Underlying Stocks (ALL stocks) */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold">
            True Underlying Stock Exposure ({data.underlying_stocks.length} stocks)
          </h2>
          <div className="flex items-center gap-3 text-[11px] text-[var(--cv-ink-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2 rounded-[2px] bg-[var(--cv-accent)]" /> Direct
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2 rounded-[2px] bg-[var(--cv-gold)]" /> Via MFs
            </span>
          </div>
        </div>

        <LedgerTable
          data={data.underlying_stocks}
          columns={stockColumns}
          searchPlaceholder="Search company, ISIN, sector, or fund…"
          numericColumnIds={["direct_pct", "mf_pct", "total_pct", "total_value"]}
        />
      </section>

      {/* Regular vs Direct Plan Audit */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold">Direct vs Regular Plan Audit</h2>
          {feeDragNum > 0 && (
            <span className="text-[12px] text-[var(--cv-warning)] font-semibold">
              Estimated 10-yr compounded drag: ~
              <Money value={Math.round(feeDragNum * 14)} privacy={privacy} />
            </span>
          )}
        </div>
        <div className="cv-card overflow-x-auto">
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
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)] text-[11px] font-semibold">
                        <AlertTriangle className="w-3 h-3" />
                        Regular
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--cv-gain)]/40 bg-[var(--cv-gain-soft)] text-[var(--cv-gain)] text-[11px] font-semibold">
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
