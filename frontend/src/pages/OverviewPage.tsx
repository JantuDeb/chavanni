import { AlertTriangle, CheckCircle2, Info, RefreshCw, TrendingDown, TrendingUp, Upload, X } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { components } from "../api/schema";
import { LedgerChart } from "../charts/LedgerChart";
import { Money, ReturnBadge } from "../components/money/Money";
import type { NavTab } from "../components/shell/AppShell";

type OverviewResponse = components["schemas"]["OverviewResponse"];

export interface OverviewPageProps {
  data: OverviewResponse;
  privacy: boolean;
  themeKey: string;
  onNavigate: (tab: NavTab, extra?: { pan?: string; instrumentId?: number }) => void;
  onDismissNote: (noteKey: string, action: "dismiss" | "snooze") => void;
  onSyncAll: () => void;
  syncing: boolean;
}

function maskInrText(text: string): string {
  return text.replace(/₹\s*[\d,]+(?:\.\d+)?(?:\s*(?:Cr|L|K)\b)?/g, "₹••••");
}

function fmtCompactInr(val: number, privacy: boolean): string {
  if (privacy) return "₹••••";
  const abs = Math.abs(val);
  const sign = val < 0 ? "−" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
  return `${sign}₹${abs.toFixed(0)}`;
}

function truncLabel(s: string, max = 24): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  data,
  privacy,
  themeKey,
  onNavigate,
  onDismissNote,
  onSyncAll,
  syncing,
}) => {
  const series = data.twr_series;
  const [perfMode, setPerfMode] = useState<"twr" | "wealth">("twr");
  const [breakdownMode, setBreakdownMode] = useState<"cap" | "sector">("cap");

  const assetMix = useMemo(() => data.asset_mix || [], [data.asset_mix]);
  const capMix = useMemo(() => data.market_cap_mix || [], [data.market_cap_mix]);
  const sectorMix = useMemo(() => data.sector_mix || [], [data.sector_mix]);
  const topHoldings = useMemo(() => data.top_holdings || [], [data.top_holdings]);
  const topGainers = useMemo(() => data.top_gainers || [], [data.top_gainers]);
  const topLosers = useMemo(() => data.top_losers || [], [data.top_losers]);
  const monthlyCfs = useMemo(() => data.monthly_cashflows || [], [data.monthly_cashflows]);

  const alphaPct =
    data.twr_pct !== null && data.benchmark_twr_pct !== null
      ? Number(data.twr_pct) - Number(data.benchmark_twr_pct)
      : null;

  // 1. Hero Chart: Returns vs Nifty 50 (%) OR Wealth Growth (₹)
  const heroChartOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => {
      if (perfMode === "wealth") {
        return {
          tooltip: {
            trigger: "axis" as const,
            backgroundColor: tokens.surfaceRaised,
            borderColor: tokens.rule,
            textStyle: { color: tokens.ink, fontSize: 12 },
            valueFormatter: (val: unknown) =>
              typeof val === "number" ? fmtCompactInr(val, privacy) : String(val ?? "—"),
          },
          legend: {
            top: 0,
            right: 0,
            textStyle: { color: tokens.inkMuted, fontSize: 11 },
          },
          grid: { left: 64, right: 16, top: 30, bottom: 26 },
          xAxis: {
            type: "category" as const,
            data: series.map((p) => p.as_of),
            axisLine: { lineStyle: { color: tokens.rule } },
            axisLabel: { color: tokens.inkMuted, fontSize: 11 },
          },
          yAxis: {
            type: "value" as const,
            axisLabel: {
              color: tokens.inkMuted,
              fontSize: 11,
              formatter: (v: number) => fmtCompactInr(v, privacy),
            },
            splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
          },
          series: [
            {
              name: "Portfolio Value",
              type: "line" as const,
              smooth: false,
              showSymbol: false,
              lineStyle: { color: tokens.accent, width: 2.2 },
              itemStyle: { color: tokens.accent },
              areaStyle: { color: tokens.accent, opacity: 0.1 },
              data: series.map((p) => Number(p.portfolio_value)),
            },
            {
              name: "Net Invested",
              type: "line" as const,
              smooth: false,
              showSymbol: false,
              lineStyle: { color: tokens.inkMuted, width: 1.6, type: "dashed" as const },
              itemStyle: { color: tokens.inkMuted },
              data: series.map((p) => Number(p.invested)),
            },
          ],
        };
      }

      return {
        tooltip: {
          trigger: "axis" as const,
          backgroundColor: tokens.surfaceRaised,
          borderColor: tokens.rule,
          textStyle: { color: tokens.ink, fontSize: 12 },
          valueFormatter: (val: unknown) =>
            typeof val === "number" ? `${val >= 0 ? "+" : ""}${val.toFixed(1)}%` : "—",
        },
        legend: {
          top: 0,
          right: 0,
          textStyle: { color: tokens.inkMuted, fontSize: 11 },
        },
        grid: { left: 52, right: 16, top: 30, bottom: 26 },
        xAxis: {
          type: "category" as const,
          data: series.map((p) => p.as_of),
          axisLine: { lineStyle: { color: tokens.rule } },
          axisLabel: { color: tokens.inkMuted, fontSize: 11 },
        },
        yAxis: {
          type: "value" as const,
          axisLabel: { color: tokens.inkMuted, fontSize: 11, formatter: "{value}%" },
          splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
        },
        series: [
          {
            name: "Portfolio TWR",
            type: "line" as const,
            smooth: false,
            showSymbol: false,
            lineStyle: { color: tokens.accent, width: 2.2 },
            itemStyle: { color: tokens.accent },
            areaStyle: { color: tokens.accent, opacity: 0.08 },
            data: series.map((p) => Number(p.twr_pct)),
          },
          {
            name: "Nifty 50 TRI",
            type: "line" as const,
            smooth: false,
            connectNulls: true,
            showSymbol: false,
            lineStyle: { color: tokens.warning, width: 1.8, type: "dashed" as const },
            itemStyle: { color: tokens.warning },
            data: series.map((p) => (p.benchmark_pct !== null ? Number(p.benchmark_pct) : null)),
          },
        ],
      };
    },
    [series, perfMode, privacy]
  );

  // 2. Asset Mix Donut
  const assetDonutOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => ({
      color: tokens.palette,
      tooltip: {
        trigger: "item" as const,
        backgroundColor: tokens.surfaceRaised,
        borderColor: tokens.rule,
        textStyle: { color: tokens.ink, fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { name: string; value: number; percent: number };
          return `${p.name}<br/>${fmtCompactInr(Number(p.value || 0), privacy)} (${p.percent}%)`;
        },
      },
      legend: {
        type: "scroll" as const,
        orient: "vertical" as const,
        right: 4,
        top: "middle",
        textStyle: { color: tokens.ink, fontSize: 11 },
        formatter: (name: string) => {
          const row = assetMix.find((s) => s.label === name);
          return row ? `${truncLabel(name, 20)} (${row.pct}%)` : name;
        },
      },
      series: [
        {
          name: "Asset Mix",
          type: "pie" as const,
          radius: ["48%", "76%"],
          center: ["30%", "50%"],
          label: { show: false },
          itemStyle: { borderColor: tokens.surfaceRaised, borderWidth: 2 },
          data: assetMix.map((s) => ({ name: s.label, value: Number(s.value) })),
        },
      ],
    }),
    [assetMix, privacy]
  );

  // 3. Market Cap Donut OR Sector Exposure Horizontal Bars
  const capOrSectorOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => {
      if (breakdownMode === "sector") {
        const rows = [...sectorMix].reverse();
        return {
          tooltip: {
            trigger: "axis" as const,
            backgroundColor: tokens.surfaceRaised,
            borderColor: tokens.rule,
            textStyle: { color: tokens.ink, fontSize: 12 },
            formatter: (params: unknown) => {
              const arr = params as Array<{ name: string; value: number }>;
              const p = arr[0];
              if (!p) return "";
              const found = sectorMix.find((s) => s.label === p.name);
              return `${p.name}: ${p.value}% (${fmtCompactInr(Number(found?.value || 0), privacy)})`;
            },
          },
          grid: { left: 118, right: 32, top: 8, bottom: 20 },
          xAxis: {
            type: "value" as const,
            axisLabel: { color: tokens.inkMuted, fontSize: 10, formatter: "{value}%" },
            splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
          },
          yAxis: {
            type: "category" as const,
            data: rows.map((s) => truncLabel(s.label, 18)),
            axisLine: { lineStyle: { color: tokens.rule } },
            axisLabel: { color: tokens.ink, fontSize: 11 },
          },
          series: [
            {
              name: "Sector Weight %",
              type: "bar" as const,
              barMaxWidth: 14,
              itemStyle: { color: tokens.accent, borderRadius: [0, 3, 3, 0] },
              data: rows.map((s) => Number(s.pct)),
            },
          ],
        };
      }

      return {
        color: tokens.palette,
        tooltip: {
          trigger: "item" as const,
          backgroundColor: tokens.surfaceRaised,
          borderColor: tokens.rule,
          textStyle: { color: tokens.ink, fontSize: 12 },
          formatter: (params: unknown) => {
            const p = params as { name: string; value: number; percent: number };
            return `${p.name}<br/>${fmtCompactInr(Number(p.value || 0), privacy)} (${p.percent}%)`;
          },
        },
        legend: {
          type: "scroll" as const,
          orient: "vertical" as const,
          right: 4,
          top: "middle",
          textStyle: { color: tokens.ink, fontSize: 11 },
          formatter: (name: string) => {
            const row = capMix.find((s) => s.label === name);
            return row ? `${name} (${row.pct}%)` : name;
          },
        },
        series: [
          {
            name: "Market Cap",
            type: "pie" as const,
            radius: ["48%", "76%"],
            center: ["30%", "50%"],
            label: { show: false },
            itemStyle: { borderColor: tokens.surfaceRaised, borderWidth: 2 },
            data: capMix.map((s) => ({ name: s.label, value: Number(s.value) })),
          },
        ],
      };
    },
    [breakdownMode, capMix, sectorMix, privacy]
  );

  // 4. Top Holdings Bar Chart
  const topHoldingsOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => {
      const rows = [...topHoldings].reverse();
      return {
        tooltip: {
          trigger: "axis" as const,
          backgroundColor: tokens.surfaceRaised,
          borderColor: tokens.rule,
          textStyle: { color: tokens.ink, fontSize: 12 },
          formatter: (params: unknown) => {
            const arr = params as Array<{ dataIndex: number }>;
            const idx = arr[0]?.dataIndex;
            const item = idx !== undefined ? rows[idx] : undefined;
            if (!item) return "";
            const gain = item.unrealized_gain_pct !== null ? `${Number(item.unrealized_gain_pct) >= 0 ? "+" : ""}${item.unrealized_gain_pct}%` : "—";
            return `${item.name}<br/>Weight: ${item.weight_pct}% · Value: ${fmtCompactInr(Number(item.market_value), privacy)} · P&L: ${gain}`;
          },
        },
        grid: { left: 138, right: 34, top: 8, bottom: 20 },
        xAxis: {
          type: "value" as const,
          axisLabel: { color: tokens.inkMuted, fontSize: 10, formatter: "{value}%" },
          splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
        },
        yAxis: {
          type: "category" as const,
          data: rows.map((h) => truncLabel(h.name, 20)),
          axisLine: { lineStyle: { color: tokens.rule } },
          axisLabel: { color: tokens.ink, fontSize: 11 },
        },
        series: [
          {
            name: "Portfolio Weight %",
            type: "bar" as const,
            barMaxWidth: 14,
            itemStyle: { color: tokens.accent, borderRadius: [0, 3, 3, 0] },
            data: rows.map((h) => Number(h.weight_pct)),
          },
        ],
      };
    },
    [topHoldings, privacy]
  );

  // 5. Monthly Cashflow Pace (Last 12 Months)
  const monthlyCashflowOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => ({
      tooltip: {
        trigger: "axis" as const,
        backgroundColor: tokens.surfaceRaised,
        borderColor: tokens.rule,
        textStyle: { color: tokens.ink, fontSize: 12 },
        valueFormatter: (val: unknown) =>
          typeof val === "number" ? fmtCompactInr(Math.abs(val), privacy) : "—",
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: tokens.inkMuted, fontSize: 11 },
      },
      grid: { left: 58, right: 12, top: 28, bottom: 24 },
      xAxis: {
        type: "category" as const,
        data: monthlyCfs.map((m) => m.label),
        axisLine: { lineStyle: { color: tokens.rule } },
        axisLabel: { color: tokens.inkMuted, fontSize: 10 },
      },
      yAxis: {
        type: "value" as const,
        axisLabel: {
          color: tokens.inkMuted,
          fontSize: 10,
          formatter: (v: number) => fmtCompactInr(v, privacy),
        },
        splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
      },
      series: [
        {
          name: "Inflows",
          type: "bar" as const,
          stack: "cf",
          barMaxWidth: 16,
          itemStyle: { color: tokens.gain, borderRadius: [2, 2, 0, 0] },
          data: monthlyCfs.map((m) => Number(m.inflow)),
        },
        {
          name: "Outflows",
          type: "bar" as const,
          stack: "cf",
          barMaxWidth: 16,
          itemStyle: { color: tokens.loss, borderRadius: [0, 0, 2, 2] },
          data: monthlyCfs.map((m) => -Number(m.outflow)),
        },
      ],
    }),
    [monthlyCfs, privacy]
  );

  const allocTotalCost = data.allocation_rows.reduce((s, r) => s + Number(r.cost_basis), 0);
  const allocTotalVal = data.allocation_rows.reduce(
    (s, r) => s + (r.market_value !== null ? Number(r.market_value) : 0),
    0
  );
  const allocTotalGain = allocTotalVal - allocTotalCost;
  const allocTotalGainPct = allocTotalCost > 0 ? (allocTotalGain / allocTotalCost) * 100 : null;

  return (
    <div className="space-y-5">
      {/* Compact Header & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight">
            {data.scope_label} Overview
          </h1>
          <p className="text-[12px] text-[var(--cv-ink-muted)] truncate">
            {privacy ? maskInrText(data.lead_sentence) : data.lead_sentence}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate("inbox")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] font-semibold hover:border-[var(--cv-accent)]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import CAS / Excel</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={onSyncAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] font-semibold hover:border-[var(--cv-accent)] disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            <span>{syncing ? "Syncing feeds…" : "Sync free feeds"}</span>
          </button>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-[6px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Current Net Worth
          </div>
          <div className="text-[22px] font-semibold leading-tight">
            <Money value={data.net_worth} privacy={privacy} />
          </div>
          <div className="text-[12px] text-[var(--cv-ink-muted)]">
            1D:{" "}
            <Money
              value={data.day_change}
              privacy={privacy}
              signed
              showArrow
              pct={data.day_change_pct}
            />
          </div>
        </div>

        <div className="p-3.5 rounded-[6px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Unrealized P&amp;L
          </div>
          <div className="text-[20px] font-semibold leading-tight">
            <Money
              value={data.total_gain}
              privacy={privacy}
              signed
              showArrow
              pct={data.total_gain_pct}
            />
          </div>
          <div className="text-[12px] text-[var(--cv-ink-muted)]">
            Invested: <Money value={data.total_invested} privacy={privacy} />
          </div>
        </div>

        <div className="p-3.5 rounded-[6px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Portfolio TWR vs Nifty 50
          </div>
          <div className="pt-0.5">
            <ReturnBadge kind="TWR" ratePct={data.twr_pct} annualised={data.twr_annualised} />
          </div>
          <div className="text-[12px] text-[var(--cv-ink-muted)]">
            {data.benchmark_twr_pct !== null ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>
                  Nifty 50: {Number(data.benchmark_twr_pct) >= 0 ? "+" : "−"}
                  {Math.abs(Number(data.benchmark_twr_pct)).toFixed(1)}%
                  {data.twr_annualised ? " p.a." : ""}
                </span>
                {alphaPct !== null && (
                  <span
                    className={`font-semibold ${
                      alphaPct >= 0 ? "text-[var(--cv-gain)]" : "text-[var(--cv-loss)]"
                    }`}
                  >
                    ({alphaPct >= 0 ? "+" : "−"}
                    {Math.abs(alphaPct).toFixed(1)}% alpha)
                  </span>
                )}
              </span>
            ) : (
              <span>Click &ldquo;Sync free feeds&rdquo; for Nifty 50 TRI</span>
            )}
          </div>
        </div>

        <div className="p-3.5 rounded-[6px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] space-y-1">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
            Your Money (XIRR)
          </div>
          <div className="pt-0.5">
            <ReturnBadge kind="XIRR" ratePct={data.xirr_pct} annualised={data.xirr_annualised} />
          </div>
          <div className="text-[12px] text-[var(--cv-ink-muted)]">
            {data.holdings_count} active holding{data.holdings_count === 1 ? "" : "s"} ·{" "}
            {data.xirr_multi_root_warning ? "Multi-root flagged" : "Money-weighted"}
          </div>
        </div>
      </div>

      {/* Freshness Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {data.freshness_chips.map((chip) => (
          <button
            key={chip.source_kind}
            type="button"
            onClick={() => onNavigate("inbox")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[12px] ${
              chip.stale
                ? "border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)]"
                : "border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
            }`}
          >
            {chip.stale ? (
              <AlertTriangle className="w-3 h-3" />
            ) : (
              <CheckCircle2 className="w-3 h-3 text-[var(--cv-gain)]" />
            )}
            <span>
              {chip.label} · {chip.age_days !== null ? `${chip.age_days} d` : "never"}
            </span>
          </button>
        ))}
      </div>

      {/* Main Content + 280px Margin Notes */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          {/* Hero Performance / Wealth Growth Chart */}
          <LedgerChart
            title={
              perfMode === "twr"
                ? "Time-Weighted Return vs Nifty 50 TRI"
                : "Portfolio Growth vs Net Invested"
            }
            ariaSummary="Chart comparing portfolio performance against Nifty 50 TRI and invested capital."
            height={250}
            themeKey={`${themeKey}-${perfMode}-${privacy}`}
            buildOption={heroChartOption}
            headerExtra={
              <div className="inline-flex items-center border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface)] p-0.5 text-[11px]">
                <button
                  type="button"
                  aria-pressed={perfMode === "twr"}
                  onClick={() => setPerfMode("twr")}
                  className={`px-2 py-0.5 rounded-[3px] ${
                    perfMode === "twr"
                      ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                      : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                  }`}
                >
                  Returns vs Nifty 50
                </button>
                <button
                  type="button"
                  aria-pressed={perfMode === "wealth"}
                  onClick={() => setPerfMode("wealth")}
                  className={`px-2 py-0.5 rounded-[3px] ${
                    perfMode === "wealth"
                      ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                      : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                  }`}
                >
                  Wealth Growth (₹)
                </button>
              </div>
            }
            tableHeaders={["Date", "Portfolio Value (₹)", "Invested (₹)", "TWR %", "Nifty 50 %"]}
            tableRows={series.map((p) => [
              p.as_of,
              privacy ? "₹ •••••" : Number(p.portfolio_value).toLocaleString("en-IN"),
              privacy ? "₹ •••••" : Number(p.invested).toLocaleString("en-IN"),
              `${p.twr_pct}%`,
              p.benchmark_pct !== null ? `${p.benchmark_pct}%` : "—",
            ])}
          />

          {/* 2-Col Visual Allocation: Asset Mix Donut & Market Cap / Top Sectors */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <LedgerChart
              title="Asset Mix"
              ariaSummary="Donut chart of portfolio value split by asset category."
              height={220}
              themeKey={`${themeKey}-asset-${privacy}`}
              buildOption={assetDonutOption}
              tableHeaders={["Category", "Value (₹)", "Share"]}
              tableRows={assetMix.map((s) => [
                s.label,
                privacy ? "₹ •••••" : Number(s.value).toLocaleString("en-IN"),
                `${s.pct}%`,
              ])}
            />

            <LedgerChart
              title={breakdownMode === "cap" ? "Equity Market Cap Mix" : "Top Sector Exposure"}
              ariaSummary="Equity breakdown by market capitalization and sector."
              height={220}
              themeKey={`${themeKey}-${breakdownMode}-${privacy}`}
              buildOption={capOrSectorOption}
              headerExtra={
                <div className="inline-flex items-center border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    aria-pressed={breakdownMode === "cap"}
                    onClick={() => setBreakdownMode("cap")}
                    className={`px-2 py-0.5 rounded-[3px] ${
                      breakdownMode === "cap"
                        ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                        : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                    }`}
                  >
                    Market Cap
                  </button>
                  <button
                    type="button"
                    aria-pressed={breakdownMode === "sector"}
                    onClick={() => setBreakdownMode("sector")}
                    className={`px-2 py-0.5 rounded-[3px] ${
                      breakdownMode === "sector"
                        ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                        : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                    }`}
                  >
                    Top Sectors
                  </button>
                </div>
              }
              tableHeaders={[
                breakdownMode === "cap" ? "Market Cap" : "Sector",
                "Value (₹)",
                "Share",
              ]}
              tableRows={(breakdownMode === "cap" ? capMix : sectorMix).map((s) => [
                s.label,
                privacy ? "₹ •••••" : Number(s.value).toLocaleString("en-IN"),
                `${s.pct}%`,
              ])}
            />
          </div>

          {/* 2-Col Top Holdings & 12M Investment Pace */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <LedgerChart
              title="Top Holdings by Weight"
              ariaSummary="Horizontal bar chart of top holdings by portfolio percentage."
              height={230}
              themeKey={`${themeKey}-toph-${privacy}`}
              buildOption={topHoldingsOption}
              tableHeaders={["Holding", "Weight", "Value (₹)", "P&L %"]}
              tableRows={topHoldings.map((h) => [
                h.name,
                `${h.weight_pct}%`,
                privacy ? "₹ •••••" : Number(h.market_value).toLocaleString("en-IN"),
                h.unrealized_gain_pct !== null ? `${h.unrealized_gain_pct}%` : "—",
              ])}
            />

            <LedgerChart
              title="Monthly Cashflows (Last 12M)"
              ariaSummary="Bar chart of monthly inflows and outflows over the past 12 months."
              height={230}
              themeKey={`${themeKey}-cf-${privacy}`}
              buildOption={monthlyCashflowOption}
              tableHeaders={["Month", "Inflows (₹)", "Outflows (₹)", "Net (₹)"]}
              tableRows={monthlyCfs.map((m) => [
                m.label,
                privacy ? "₹ •••••" : Number(m.inflow).toLocaleString("en-IN"),
                privacy ? "₹ •••••" : Number(m.outflow).toLocaleString("en-IN"),
                privacy ? "₹ •••••" : Number(m.net).toLocaleString("en-IN"),
              ])}
            />
          </div>

          {/* Top Gainers & Top Losers Cards */}
          {(topGainers.length > 0 || topLosers.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-[var(--cv-rule)] rounded-[6px] bg-[var(--cv-surface-raised)] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[var(--cv-gain)]" />
                    <span>Top Gainers</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate("holdings")}
                    className="text-[11px] text-[var(--cv-accent)] hover:underline"
                  >
                    All holdings →
                  </button>
                </div>
                {topGainers.length === 0 ? (
                  <p className="text-[12px] text-[var(--cv-ink-muted)] py-2">
                    No priced holdings with gains yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--cv-rule)]">
                    {topGainers.map((h) => (
                      <button
                        key={h.instrument_id}
                        type="button"
                        onClick={() =>
                          onNavigate("holdings", { instrumentId: h.instrument_id })
                        }
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--cv-surface-sunken)] rounded-[3px] px-1"
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-semibold truncate">{h.name}</div>
                          <div className="text-[11px] text-[var(--cv-ink-muted)]">
                            <Money value={h.market_value} privacy={privacy} /> · {h.weight_pct}%
                          </div>
                        </div>
                        <div className="text-right shrink-0 text-[12px]">
                          <Money
                            value={h.unrealized_gain}
                            privacy={privacy}
                            signed
                            showArrow
                            pct={h.unrealized_gain_pct}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-[var(--cv-rule)] rounded-[6px] bg-[var(--cv-surface-raised)] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold flex items-center gap-1.5">
                    <TrendingDown className="w-3.5 h-3.5 text-[var(--cv-loss)]" />
                    <span>Losers / Laggards</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate("overlap")}
                    className="text-[11px] text-[var(--cv-accent)] hover:underline"
                  >
                    Overlap &amp; risk →
                  </button>
                </div>
                {topLosers.length === 0 ? (
                  <p className="text-[12px] text-[var(--cv-ink-muted)] py-2">
                    All priced holdings in this scope are currently in profit.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--cv-rule)]">
                    {topLosers.map((h) => (
                      <button
                        key={h.instrument_id}
                        type="button"
                        onClick={() =>
                          onNavigate("holdings", { instrumentId: h.instrument_id })
                        }
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--cv-surface-sunken)] rounded-[3px] px-1"
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-semibold truncate">{h.name}</div>
                          <div className="text-[11px] text-[var(--cv-ink-muted)]">
                            <Money value={h.market_value} privacy={privacy} /> · {h.weight_pct}%
                          </div>
                        </div>
                        <div className="text-right shrink-0 text-[12px]">
                          <Money
                            value={h.unrealized_gain}
                            privacy={privacy}
                            signed
                            showArrow
                            pct={h.unrealized_gain_pct}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Asset Allocation Ledger Table */}
          <section className="space-y-2">
            <h2 className="text-[16px] font-semibold">Asset allocation summary</h2>
            <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
              <table className="cv-ledger-table">
                <thead>
                  <tr>
                    <th>Bucket</th>
                    <th className="num">Invested</th>
                    <th className="num">Current value</th>
                    <th className="num">Weight</th>
                    <th className="num">Unrealized gain</th>
                  </tr>
                </thead>
                <tbody>
                  {data.allocation_rows.map((row) => (
                    <tr key={row.label}>
                      <td className="font-semibold">{row.label}</td>
                      <td className="num">
                        <Money value={row.cost_basis} privacy={privacy} />
                      </td>
                      <td className="num font-semibold">
                        <Money value={row.market_value} privacy={privacy} />
                      </td>
                      <td className="num">{row.pct}%</td>
                      <td className="num">
                        <Money
                          value={row.unrealized_gain}
                          privacy={privacy}
                          signed
                          showArrow
                          pct={row.unrealized_gain_pct}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="num">
                      <Money value={allocTotalCost} privacy={privacy} />
                    </td>
                    <td className="num">
                      <Money value={allocTotalVal} privacy={privacy} />
                    </td>
                    <td className="num">100.0%</td>
                    <td className="num">
                      <Money
                        value={allocTotalGain}
                        privacy={privacy}
                        signed
                        showArrow
                        pct={allocTotalGainPct}
                      />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Recent Ledger Activity */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold">Recent activity</h2>
              <button
                type="button"
                onClick={() => onNavigate("holdings")}
                className="text-[12px] text-[var(--cv-accent)] hover:underline"
              >
                Open full ledger →
              </button>
            </div>
            <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
              <table className="cv-ledger-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Instrument</th>
                    <th>Account</th>
                    <th className="num">Units</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent_events.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() => onNavigate("holdings", { instrumentId: ev.instrument_id })}
                      className="cursor-pointer"
                    >
                      <td className="font-mono-code text-[12px]">{ev.trade_date}</td>
                      <td>
                        <span className="px-1.5 py-0.5 text-[11px] rounded-[3px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]">
                          {ev.event_type}
                        </span>
                      </td>
                      <td className="font-semibold max-w-[240px] truncate">{ev.instrument_name}</td>
                      <td className="text-[var(--cv-ink-muted)] text-[12px]">
                        {ev.account_label}
                      </td>
                      <td className="num">{Number(ev.quantity).toFixed(3)}</td>
                      <td className="num">
                        <Money value={ev.amount} privacy={privacy} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* 280px Right Margin Risk & Tax Notes */}
        <aside className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[var(--cv-ink-muted)] uppercase tracking-wider">
              Margin Notes
            </h2>
            <span className="text-[12px] text-[var(--cv-ink-muted)]">
              {data.risk_notes.length}
            </span>
          </div>

          {data.risk_notes.length === 0 ? (
            <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] text-[13px] text-[var(--cv-ink-muted)]">
              No active risk or tax alerts in this scope.
            </div>
          ) : (
            data.risk_notes.map((note) => (
              <div
                key={note.note_key}
                className={`p-3 rounded-[4px] border bg-[var(--cv-surface-raised)] space-y-1.5 ${
                  note.severity === "warning"
                    ? "border-[var(--cv-warning)]"
                    : "border-[var(--cv-rule-strong)]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                    {note.severity === "warning" ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[var(--cv-warning)] shrink-0" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-[var(--cv-accent)] shrink-0" />
                    )}
                    <span>{note.title}</span>
                  </div>
                  <button
                    type="button"
                    title="Dismiss note"
                    onClick={() => onDismissNote(note.note_key, "dismiss")}
                    className="text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-[12px] text-[var(--cv-ink-muted)] leading-relaxed">
                  {privacy ? maskInrText(note.body) : note.body}
                </p>
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (note.link_path.startsWith("/tax")) {
                        const m = note.link_path.match(/pan=([^&]+)/);
                        onNavigate("tax", { pan: m ? m[1] : undefined });
                      } else if (note.link_path.startsWith("/reconcile")) {
                        onNavigate("reconcile");
                      } else if (note.link_path.startsWith("/overlap")) {
                        onNavigate("overlap");
                      } else if (note.link_path.startsWith("/inbox")) {
                        onNavigate("inbox");
                      } else {
                        onNavigate("holdings");
                      }
                    }}
                    className="text-[12px] font-semibold text-[var(--cv-accent)] hover:underline"
                  >
                    {note.link_label} →
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismissNote(note.note_key, "snooze")}
                    className="text-[11px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                  >
                    Snooze 14d
                  </button>
                </div>
              </div>
            ))
          )}
        </aside>
      </div>
    </div>
  );
};
