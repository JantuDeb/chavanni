import { AlertTriangle, CheckCircle2, Info, RefreshCw, Upload, X } from "lucide-react";
import React, { useMemo } from "react";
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

  const chartOption = useMemo(
    () => (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => ({
      tooltip: {
        trigger: "axis" as const,
        backgroundColor: tokens.surfaceRaised,
        borderColor: tokens.rule,
        textStyle: { color: tokens.ink, fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: tokens.inkMuted, fontSize: 11 },
      },
      grid: { left: 48, right: 16, top: 28, bottom: 26 },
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
          lineStyle: { color: tokens.accent, width: 2 },
          itemStyle: { color: tokens.accent },
          data: series.map((p) => Number(p.twr_pct)),
        },
        {
          name: "Nifty 50",
          type: "line" as const,
          smooth: false,
          connectNulls: true,
          showSymbol: false,
          lineStyle: { color: tokens.inkMuted, width: 1.5, type: "dashed" as const },
          itemStyle: { color: tokens.inkMuted },
          data: series.map((p) => (p.benchmark_pct !== null ? Number(p.benchmark_pct) : null)),
        },
      ],
    }),
    [series]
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
      {/* Lead Sentence */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3 pb-3 border-b border-[var(--cv-rule)]">
        <div className="max-w-[72ch] space-y-2">
          <p className="font-serif-lead text-[var(--cv-ink)]">
            {privacy ? maskInrText(data.lead_sentence) : data.lead_sentence}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
            <span>
              <span className="text-[var(--cv-ink-muted)] mr-1.5">Net worth:</span>
              <span className="font-semibold">
                <Money value={data.net_worth} privacy={privacy} />
              </span>
            </span>
            <span>
              <span className="text-[var(--cv-ink-muted)] mr-1.5">Invested:</span>
              <Money value={data.total_invested} privacy={privacy} />
            </span>
            <span>
              <span className="text-[var(--cv-ink-muted)] mr-1.5">Unrealized:</span>
              <Money
                value={data.total_gain}
                privacy={privacy}
                signed
                showArrow
                pct={data.total_gain_pct}
              />
            </span>
            <span>
              <span className="text-[var(--cv-ink-muted)] mr-1.5">1D:</span>
              <Money
                value={data.day_change}
                privacy={privacy}
                signed
                showArrow
                pct={data.day_change_pct}
              />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px]">
            <ReturnBadge
              kind="TWR"
              ratePct={data.twr_pct}
              annualised={data.twr_annualised}
            />
            <ReturnBadge
              kind="XIRR"
              ratePct={data.xirr_pct}
              annualised={data.xirr_annualised}
            />
            {data.benchmark_twr_pct !== null ? (
              <span className="text-[12px] text-[var(--cv-ink-muted)]">
                Nifty 50: {Number(data.benchmark_twr_pct) >= 0 ? "+" : "−"}
                {Math.abs(Number(data.benchmark_twr_pct)).toFixed(1)}%
              </span>
            ) : (
              series.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--cv-ink-muted)]">
                  <span>Nifty 50 not synced yet ·</span>
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={onSyncAll}
                    className="text-[var(--cv-accent)] hover:underline disabled:opacity-60 font-semibold"
                  >
                    Sync Nifty 50
                  </button>
                </span>
              )
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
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
          {/* TWR vs Benchmark Chart */}
          <LedgerChart
            title="Time-Weighted Return vs Nifty 50"
            ariaSummary="Line chart comparing portfolio Time-Weighted Return against Nifty 50."
            height={230}
            themeKey={themeKey}
            buildOption={chartOption}
            tableHeaders={["Date", "Portfolio Value (₹)", "Invested (₹)", "TWR %", "Nifty 50 %"]}
            tableRows={series.map((p) => [
              p.as_of,
              privacy ? "₹ •••••" : Number(p.portfolio_value).toLocaleString("en-IN"),
              privacy ? "₹ •••••" : Number(p.invested).toLocaleString("en-IN"),
              `${p.twr_pct}%`,
              p.benchmark_pct !== null ? `${p.benchmark_pct}%` : "—",
            ])}
          />

          {/* Asset Allocation Ledger Table */}
          <section className="space-y-2">
            <h2 className="text-[16px] font-semibold">Asset allocation</h2>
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
