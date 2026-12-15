import type { ColumnDef } from "@tanstack/react-table";
import { Download, Plus } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { components } from "../api/schema";
import { LedgerChart } from "../charts/LedgerChart";
import { LedgerTable } from "../components/common/LedgerTable";
import { Money, ReturnBadge } from "../components/money/Money";
import { RightPanel } from "../components/shell/RightPanel";

type HoldingDto = components["schemas"]["HoldingDto"];
type LotDto = components["schemas"]["LotDto"];
type RecentEventDto = components["schemas"]["RecentEventDto"];
type HoldingDetailResponse = components["schemas"]["HoldingDetailResponse"];
type PanDto = components["schemas"]["PanDto"];

export interface HoldingsPageProps {
  holdings: HoldingDto[];
  lots: LotDto[];
  events: RecentEventDto[];
  pans: PanDto[];
  privacy: boolean;
  themeKey: string;
  selectedDetail: HoldingDetailResponse | null;
  onSelectInstrument: (id: number | null) => void;
  onAddManualEvent: (payload: Record<string, string>) => Promise<void>;
  onAddCorporateAction: (payload: Record<string, unknown>) => Promise<void>;
}

export const HoldingsPage: React.FC<HoldingsPageProps> = ({
  holdings,
  lots,
  events,
  pans,
  privacy,
  themeKey,
  selectedDetail,
  onSelectInstrument,
  onAddManualEvent,
  onAddCorporateAction,
}) => {
  const [subTab, setSubTab] = useState<"positions" | "lots" | "events">("positions");
  const [manualOpen, setManualOpen] = useState(false);
  const [caFormOpen, setCaFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const [mForm, setMForm] = useState({
    pan: pans[0]?.pan || "",
    kind: "equity",
    name: "",
    ticker: "",
    isin: "",
    event_type: "BUY",
    trade_date: new Date().toISOString().slice(0, 10),
    quantity: "1",
    price: "",
    amount: "",
    fees: "0",
    account_institution: "Manual",
  });

  const [caForm, setCaForm] = useState({
    action_kind: "SPLIT",
    ex_date: new Date().toISOString().slice(0, 10),
    ratio_num: "2",
    ratio_den: "1",
  });

  const posColumns = useMemo<ColumnDef<HoldingDto, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Holding",
        cell: ({ row }) => {
          const h = row.original;
          return (
            <div className="min-w-[200px]">
              <div className="font-semibold text-[var(--cv-ink)] flex items-center gap-1.5">
                <span className="truncate max-w-[280px]">{h.name}</span>
                {h.plan_type === "regular" && (
                  <span className="px-1.5 py-0.2 rounded-[3px] text-[10px] border border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)]">
                    Regular
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--cv-ink-muted)] font-mono-code">
                {h.isin || h.ticker || h.kind.toUpperCase()}
                {h.sub_category ? ` · ${h.sub_category}` : ""}
              </div>
            </div>
          );
        },
      },
      {
        id: "units",
        accessorFn: (r) => Number(r.units),
        header: "Units",
        cell: ({ row }) =>
          row.original.kind === "epf" || row.original.kind === "ppf"
            ? "—"
            : Number(row.original.units).toLocaleString("en-IN", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 3,
              }),
      },
      {
        id: "avg_cost",
        accessorFn: (r) => (r.avg_cost !== null ? Number(r.avg_cost) : -1),
        header: "Avg cost",
        cell: ({ row }) => (
          <Money value={row.original.avg_cost} privacy={privacy} decimals={2} />
        ),
      },
      {
        id: "latest_price",
        accessorFn: (r) => (r.latest_price !== null ? Number(r.latest_price) : -1),
        header: "Price / NAV",
        cell: ({ row }) => (
          <div>
            <Money value={row.original.latest_price} privacy={false} decimals={2} />
            {row.original.price_date && (
              <div className="text-[10px] text-[var(--cv-ink-muted)]">
                {row.original.price_date}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "cost_basis",
        accessorFn: (r) => Number(r.cost_basis),
        header: "Invested",
        cell: ({ row }) => <Money value={row.original.cost_basis} privacy={privacy} />,
      },
      {
        id: "market_value",
        accessorFn: (r) => (r.market_value !== null ? Number(r.market_value) : -1),
        header: "Market value",
        cell: ({ row }) => (
          <span className="font-semibold">
            <Money value={row.original.market_value} privacy={privacy} />
          </span>
        ),
      },
      {
        id: "unrealized_gain",
        accessorFn: (r) => (r.unrealized_gain !== null ? Number(r.unrealized_gain) : -999999999),
        header: "Unrealized P&L",
        cell: ({ row }) => (
          <Money
            value={row.original.unrealized_gain}
            privacy={privacy}
            signed
            showArrow
            pct={row.original.unrealized_gain_pct}
          />
        ),
      },
      {
        id: "xirr_pct",
        accessorFn: (r) => (r.xirr_pct !== null ? Number(r.xirr_pct) : -999),
        header: "XIRR · your money",
        cell: ({ row }) => (
          <ReturnBadge
            kind="XIRR"
            ratePct={row.original.xirr_pct}
            annualised={row.original.xirr_annualised}
            compact
          />
        ),
      },
    ],
    [privacy]
  );

  const lotColumns = useMemo<ColumnDef<LotDto, unknown>[]>(
    () => [
      { accessorKey: "acq_date", header: "Acq date" },
      {
        accessorKey: "instrument_name",
        header: "Instrument",
        cell: ({ row }) => (
          <span className="font-semibold truncate max-w-[240px] block">
            {row.original.instrument_name}
          </span>
        ),
      },
      { accessorKey: "account_label", header: "Account" },
      {
        id: "remaining_units",
        accessorFn: (r) => Number(r.remaining_units),
        header: "Open units",
        cell: ({ row }) => Number(row.original.remaining_units).toFixed(3),
      },
      {
        id: "remaining_cost",
        accessorFn: (r) => Number(r.remaining_cost),
        header: "Cost basis",
        cell: ({ row }) => <Money value={row.original.remaining_cost} privacy={privacy} />,
      },
      {
        id: "market_value",
        accessorFn: (r) => (r.market_value !== null ? Number(r.market_value) : -1),
        header: "Market value",
        cell: ({ row }) => <Money value={row.original.market_value} privacy={privacy} />,
      },
      {
        id: "holding_days",
        accessorKey: "holding_days",
        header: "Term",
        cell: ({ row }) => (
          <span
            className={`px-1.5 py-0.5 text-[11px] rounded-[3px] border ${
              row.original.term_status === "LTCG"
                ? "border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)]"
                : "border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[var(--cv-ink-muted)]"
            }`}
          >
            {row.original.term_status} · {row.original.holding_days}d
          </span>
        ),
      },
    ],
    [privacy]
  );

  const eventColumns = useMemo<ColumnDef<RecentEventDto, unknown>[]>(
    () => [
      { accessorKey: "trade_date", header: "Date" },
      { accessorKey: "event_type", header: "Event" },
      {
        accessorKey: "instrument_name",
        header: "Instrument",
        cell: ({ row }) => <span className="font-semibold">{row.original.instrument_name}</span>,
      },
      { accessorKey: "account_label", header: "Account" },
      {
        id: "quantity",
        accessorFn: (r) => Number(r.quantity),
        header: "Units",
        cell: ({ row }) => Number(row.original.quantity).toFixed(4),
      },
      {
        id: "price",
        accessorFn: (r) => Number(r.price),
        header: "Price",
        cell: ({ row }) => <Money value={row.original.price} privacy={false} decimals={2} />,
      },
      {
        id: "amount",
        accessorFn: (r) => Number(r.amount),
        header: "Amount",
        cell: ({ row }) => <Money value={row.original.amount} privacy={privacy} decimals={2} />,
      },
      { accessorKey: "source_kind", header: "Source" },
    ],
    [privacy]
  );

  const totalCost = holdings.reduce((s, h) => s + Number(h.cost_basis), 0);
  const totalValue = holdings.reduce(
    (s, h) => s + (h.market_value !== null ? Number(h.market_value) : 0),
    0
  );
  const totalGain = totalValue - totalCost;
  const totalGainPct = totalCost > 0 ? (totalGain / totalCost) * 100 : null;

  const detailPriceOption = useMemo(() => {
    const hist = selectedDetail?.price_history || [];
    return (tokens: ReturnType<typeof import("../charts/theme").readChartTokens>) => ({
      tooltip: {
        trigger: "axis" as const,
        backgroundColor: tokens.surfaceRaised,
        borderColor: tokens.rule,
        textStyle: { color: tokens.ink, fontSize: 12 },
      },
      grid: { left: 48, right: 12, top: 12, bottom: 24 },
      xAxis: {
        type: "category" as const,
        data: hist.map((p) => p.as_of),
        axisLabel: { color: tokens.inkMuted, fontSize: 10 },
      },
      yAxis: {
        type: "value" as const,
        scale: true,
        axisLabel: { color: tokens.inkMuted, fontSize: 10 },
        splitLine: { lineStyle: { color: tokens.rule, type: "dashed" as const } },
      },
      series: [
        {
          name: "Price / NAV",
          type: "line" as const,
          showSymbol: false,
          lineStyle: { color: tokens.accent, width: 2 },
          data: hist.map((p) => Number(p.price)),
        },
      ],
    });
  }, [selectedDetail]);

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormErr(null);
    try {
      const amt =
        mForm.amount ||
        (Number(mForm.quantity || "1") * Number(mForm.price || "0")).toFixed(2);
      await onAddManualEvent({ ...mForm, amount: amt });
      setManualOpen(false);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Failed to save event");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] p-0.5">
          {(["positions", "lots", "events"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSubTab(t)}
              className={`px-3 py-1 rounded-[3px] text-[13px] capitalize ${
                subTab === t
                  ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                  : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
              }`}
            >
              {t === "positions"
                ? `Positions (${holdings.length})`
                : t === "lots"
                ? `Open lots (${lots.length})`
                : `Ledger events (${events.length})`}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setManualOpen(true);
              onSelectInstrument(null);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] hover:border-[var(--cv-accent)]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add transaction / asset</span>
          </button>
          <a
            href="/api/export/ledger.csv"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] hover:border-[var(--cv-accent)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </a>
        </div>
      </div>

      {subTab === "positions" && (
        <LedgerTable
          data={holdings}
          columns={posColumns}
          numericColumnIds={[
            "units",
            "avg_cost",
            "latest_price",
            "cost_basis",
            "market_value",
            "unrealized_gain",
            "xirr_pct",
          ]}
          onRowClick={(h) => {
            setManualOpen(false);
            onSelectInstrument(h.instrument_id);
          }}
          footerRow={
            holdings.length > 0 ? (
              <tr>
                <td>Total ({holdings.length})</td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">
                  <Money value={totalCost} privacy={privacy} />
                </td>
                <td className="num">
                  <Money value={totalValue} privacy={privacy} />
                </td>
                <td className="num">
                  <Money
                    value={totalGain}
                    privacy={privacy}
                    signed
                    showArrow
                    pct={totalGainPct}
                  />
                </td>
                <td className="num">—</td>
              </tr>
            ) : undefined
          }
        />
      )}

      {subTab === "lots" && (
        <LedgerTable
          data={lots}
          columns={lotColumns}
          numericColumnIds={["remaining_units", "remaining_cost", "market_value", "holding_days"]}
          onRowClick={(l) => onSelectInstrument(l.instrument_id)}
        />
      )}

      {subTab === "events" && (
        <LedgerTable
          data={events}
          columns={eventColumns}
          numericColumnIds={["quantity", "price", "amount"]}
          onRowClick={(e) => onSelectInstrument(e.instrument_id)}
        />
      )}

      {/* Holding Detail Right Panel */}
      <RightPanel
        open={selectedDetail !== null && !manualOpen}
        title={selectedDetail?.holding.name || ""}
        subtitle={
          selectedDetail
            ? `${selectedDetail.holding.kind.toUpperCase()} · ${
                selectedDetail.holding.isin || selectedDetail.holding.ticker || "Manual"
              }`
            : undefined
        }
        onClose={() => onSelectInstrument(null)}
      >
        {selectedDetail && (
          <div className="space-y-4 text-[13px]">
            <div className="grid grid-cols-2 gap-2 p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]">
              <div>
                <div className="text-[11px] text-[var(--cv-ink-muted)]">Market value</div>
                <div className="text-[16px] font-semibold">
                  <Money value={selectedDetail.holding.market_value} privacy={privacy} decimals={2} />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--cv-ink-muted)]">Unrealized P&amp;L</div>
                <div className="text-[14px] font-semibold">
                  <Money
                    value={selectedDetail.holding.unrealized_gain}
                    privacy={privacy}
                    decimals={2}
                    signed
                    showArrow
                    pct={selectedDetail.holding.unrealized_gain_pct}
                  />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--cv-ink-muted)]">Cost basis</div>
                <div>
                  <Money value={selectedDetail.holding.cost_basis} privacy={privacy} decimals={2} />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--cv-ink-muted)]">Return</div>
                <ReturnBadge
                  kind="XIRR"
                  ratePct={selectedDetail.holding.xirr_pct}
                  annualised={selectedDetail.holding.xirr_annualised}
                />
              </div>
            </div>

            {selectedDetail.fmv_2018_01_31 && (
              <div className="p-2 rounded-[4px] border border-[var(--cv-rule)] text-[12px]">
                31 Jan 2018 Grandfathering FMV:{" "}
                <span className="font-semibold font-mono-code">
                  ₹{selectedDetail.fmv_2018_01_31}
                </span>
              </div>
            )}

            {selectedDetail.price_history.length > 1 && (
              <LedgerChart
                title="Price / NAV history"
                ariaSummary="Historical price chart"
                height={170}
                themeKey={themeKey}
                buildOption={detailPriceOption}
                tableHeaders={["Date", "Price (₹)", "Source"]}
                tableRows={selectedDetail.price_history
                  .slice(-20)
                  .reverse()
                  .map((p) => [p.as_of, p.price, p.source])}
              />
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold">Open FIFO lots ({selectedDetail.lots.length})</h4>
                {(selectedDetail.holding.kind === "equity" ||
                  selectedDetail.holding.kind === "etf") && (
                  <button
                    type="button"
                    onClick={() => setCaFormOpen((v) => !v)}
                    className="text-[11px] text-[var(--cv-accent)] hover:underline"
                  >
                    + Add split / bonus
                  </button>
                )}
              </div>

              {caFormOpen && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await onAddCorporateAction({
                      instrument_id: selectedDetail.holding.instrument_id,
                      ...caForm,
                    });
                    setCaFormOpen(false);
                  }}
                  className="p-2.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] space-y-2"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={caForm.action_kind}
                      onChange={(e) => setCaForm({ ...caForm, action_kind: e.target.value })}
                      className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]"
                    >
                      <option value="SPLIT">Split</option>
                      <option value="BONUS">Bonus</option>
                    </select>
                    <input
                      type="date"
                      value={caForm.ex_date}
                      onChange={(e) => setCaForm({ ...caForm, ex_date: e.target.value })}
                      className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]"
                    />
                    <input
                      type="text"
                      placeholder="New (e.g. 2)"
                      value={caForm.ratio_num}
                      onChange={(e) => setCaForm({ ...caForm, ratio_num: e.target.value })}
                      className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]"
                    />
                    <input
                      type="text"
                      placeholder="Old (e.g. 1)"
                      value={caForm.ratio_den}
                      onChange={(e) => setCaForm({ ...caForm, ratio_den: e.target.value })}
                      className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] text-[12px] font-semibold"
                  >
                    Save corporate action
                  </button>
                </form>
              )}

              <div className="border border-[var(--cv-rule)] rounded-[4px] overflow-x-auto">
                <table className="cv-ledger-table">
                  <thead>
                    <tr>
                      <th>Acq</th>
                      <th className="num">Units</th>
                      <th className="num">Cost</th>
                      <th>Term</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedDetail.lots.map((l) => (
                      <tr key={l.lot_id}>
                        <td className="font-mono-code text-[11px]">{l.acq_date}</td>
                        <td className="num">{Number(l.remaining_units).toFixed(3)}</td>
                        <td className="num">
                          <Money value={l.remaining_cost} privacy={privacy} decimals={2} />
                        </td>
                        <td>{l.term_status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-1.5">
              <h4 className="font-semibold">Recent events ({selectedDetail.events.length})</h4>
              <div className="border border-[var(--cv-rule)] rounded-[4px] overflow-x-auto">
                <table className="cv-ledger-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th className="num">Qty</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedDetail.events.slice(0, 15).map((ev) => (
                      <tr key={ev.id}>
                        <td className="font-mono-code text-[11px]">{ev.trade_date}</td>
                        <td>{ev.event_type}</td>
                        <td className="num">{Number(ev.quantity).toFixed(3)}</td>
                        <td className="num">
                          <Money value={ev.amount} privacy={privacy} decimals={2} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </RightPanel>

      {/* Manual Transaction / Asset Right Panel */}
      <RightPanel
        open={manualOpen}
        title="Add manual transaction or asset"
        subtitle="Appends an immutable ledger event"
        onClose={() => setManualOpen(false)}
      >
        <form onSubmit={submitManual} className="space-y-3 text-[13px]">
          <label className="block">
            <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">PAN</span>
            <input
              required
              value={mForm.pan}
              onChange={(e) => setMForm({ ...mForm, pan: e.target.value.toUpperCase() })}
              placeholder="ABCDE1234F"
              className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] font-mono-code"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Asset kind</span>
              <select
                value={mForm.kind}
                onChange={(e) => setMForm({ ...mForm, kind: e.target.value })}
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
              >
                <option value="equity">Indian Stock</option>
                <option value="etf">ETF</option>
                <option value="mutual_fund">Mutual Fund</option>
                <option value="sgb">SGB</option>
                <option value="epf">EPF</option>
                <option value="ppf">PPF</option>
                <option value="custom">Custom Asset</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Event type</span>
              <select
                value={mForm.event_type}
                onChange={(e) => setMForm({ ...mForm, event_type: e.target.value })}
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
              >
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
                <option value="OPENING_LOT">OPENING_LOT</option>
                <option value="SGB_ISSUE">SGB_ISSUE</option>
                <option value="CONTRIBUTION">CONTRIBUTION</option>
                <option value="INTEREST">INTEREST</option>
                <option value="VALUATION">VALUATION</option>
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Instrument name</span>
            <input
              required
              value={mForm.name}
              onChange={(e) => setMForm({ ...mForm, name: e.target.value })}
              placeholder="e.g. HDFC Bank Ltd or PPF"
              className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">ISIN (optional)</span>
              <input
                value={mForm.isin}
                onChange={(e) => setMForm({ ...mForm, isin: e.target.value.toUpperCase() })}
                placeholder="INE040A01034"
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] font-mono-code"
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Ticker (optional)</span>
              <input
                value={mForm.ticker}
                onChange={(e) => setMForm({ ...mForm, ticker: e.target.value.toUpperCase() })}
                placeholder="HDFCBANK"
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] font-mono-code"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Trade date</span>
              <input
                required
                type="date"
                value={mForm.trade_date}
                onChange={(e) => setMForm({ ...mForm, trade_date: e.target.value })}
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Quantity</span>
              <input
                required
                value={mForm.quantity}
                onChange={(e) => setMForm({ ...mForm, quantity: e.target.value })}
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Price / NAV</span>
              <input
                required
                value={mForm.price}
                onChange={(e) => setMForm({ ...mForm, price: e.target.value })}
                placeholder="1750.00"
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">Total amount (₹)</span>
              <input
                value={mForm.amount}
                onChange={(e) => setMForm({ ...mForm, amount: e.target.value })}
                placeholder="Auto qty × price"
                className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]"
              />
            </label>
          </div>

          {formErr && (
            <div className="p-2 rounded-[4px] border border-[var(--cv-error)] bg-[var(--cv-error-soft)] text-[var(--cv-error)] text-[12px]">
              {formErr}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2 px-3 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
          >
            {busy ? "Recording event…" : "Append ledger event"}
          </button>
        </form>
      </RightPanel>
    </div>
  );
};
