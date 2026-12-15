import React, { useEffect, useMemo, useRef, useState } from "react";
import type { components } from "../../api/schema";
import { LedgerChart } from "../../charts/LedgerChart";
import { Money, ReturnBadge } from "../money/Money";
import { RightPanel } from "../shell/RightPanel";

type HoldingDetailResponse = components["schemas"]["HoldingDetailResponse"];
type PanDto = components["schemas"]["PanDto"];

export interface HoldingDetailPanelProps {
  detail: HoldingDetailResponse | null;
  privacy: boolean;
  themeKey: string;
  onClose: () => void;
  onAddCorporateAction: (payload: Record<string, unknown>) => Promise<void>;
}

export const HoldingDetailPanel: React.FC<HoldingDetailPanelProps> = ({
  detail,
  privacy,
  themeKey,
  onClose,
  onAddCorporateAction,
}) => {
  const [caFormOpen, setCaFormOpen] = useState(false);
  const [caForm, setCaForm] = useState({
    action_kind: "SPLIT",
    ex_date: new Date().toISOString().slice(0, 10),
    ratio_num: "2",
    ratio_den: "1",
  });

  const detailPriceOption = useMemo(() => {
    const hist = detail?.price_history || [];
    return (tokens: ReturnType<typeof import("../../charts/theme").readChartTokens>) => ({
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
  }, [detail]);

  return (
    <RightPanel
      open={detail !== null}
      title={detail?.holding.name || ""}
      subtitle={
        detail
          ? `${detail.holding.kind.toUpperCase()} · ${
              detail.holding.isin || detail.holding.ticker || "Manual"
            }`
          : undefined
      }
      onClose={onClose}
    >
      {detail && (
        <div className="space-y-4 text-[13px]">
          <div className="grid grid-cols-2 gap-2 p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)]">
            <div>
              <div className="text-[11px] text-[var(--cv-ink-muted)]">Market value</div>
              <div className="text-[16px] font-semibold">
                <Money value={detail.holding.market_value} privacy={privacy} decimals={2} />
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--cv-ink-muted)]">Unrealized P&amp;L</div>
              <div className="text-[14px] font-semibold">
                <Money
                  value={detail.holding.unrealized_gain}
                  privacy={privacy}
                  decimals={2}
                  signed
                  showArrow
                  pct={detail.holding.unrealized_gain_pct}
                />
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--cv-ink-muted)]">Cost basis</div>
              <div>
                <Money value={detail.holding.cost_basis} privacy={privacy} decimals={2} />
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--cv-ink-muted)]">Return</div>
              <ReturnBadge
                kind="XIRR"
                ratePct={detail.holding.xirr_pct}
                annualised={detail.holding.xirr_annualised}
              />
            </div>
          </div>

          {detail.fmv_2018_01_31 && (
            <div className="p-2 rounded-[4px] border border-[var(--cv-rule)] text-[12px]">
              31 Jan 2018 Grandfathering FMV:{" "}
              <span className="font-semibold font-mono-code">₹{detail.fmv_2018_01_31}</span>
            </div>
          )}

          {detail.price_history.length > 1 && (
            <LedgerChart
              title="Price / NAV history"
              ariaSummary="Historical price chart"
              height={170}
              themeKey={themeKey}
              buildOption={detailPriceOption}
              tableHeaders={["Date", "Price (₹)", "Source"]}
              tableRows={detail.price_history
                .slice(-20)
                .reverse()
                .map((p) => [p.as_of, p.price, p.source])}
            />
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold">Open FIFO lots ({detail.lots.length})</h4>
              {(detail.holding.kind === "equity" || detail.holding.kind === "etf") && (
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
                    instrument_id: detail.holding.instrument_id,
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
                  {detail.lots.map((l) => (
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
            <h4 className="font-semibold">Recent events ({detail.events.length})</h4>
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
                  {detail.events.slice(0, 15).map((ev) => (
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
  );
};

export interface ManualEventPanelProps {
  open: boolean;
  pans: PanDto[];
  onClose: () => void;
  onAddManualEvent: (payload: Record<string, string>) => Promise<void>;
}

export const ManualEventPanel: React.FC<ManualEventPanelProps> = ({
  open,
  pans,
  onClose,
  onAddManualEvent,
}) => {
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (!mForm.pan && pans[0]?.pan) {
      setMForm((prev) => ({ ...prev, pan: pans[0].pan }));
    }
  }, [pans, mForm.pan]);

  useEffect(() => {
    if (open) {
      setFormErr(null);
      setTimeout(() => firstInputRef.current?.focus(), 50);
    }
  }, [open]);

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormErr(null);
    try {
      const amt =
        mForm.amount ||
        (Number(mForm.quantity || "1") * Number(mForm.price || "0")).toFixed(2);
      await onAddManualEvent({ ...mForm, amount: amt });
      setMForm((prev) => ({
        ...prev,
        name: "",
        ticker: "",
        isin: "",
        price: "",
        amount: "",
      }));
      onClose();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Failed to save event");
    } finally {
      setBusy(false);
    }
  };

  return (
    <RightPanel
      open={open}
      title="Add manual transaction or asset"
      subtitle="Appends an immutable ledger event"
      onClose={onClose}
    >
      <form onSubmit={submitManual} className="space-y-3 text-[13px]">
        <label className="block">
          <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">PAN</span>
          <input
            ref={firstInputRef}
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
          <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">
            Instrument name
          </span>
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
            <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">
              ISIN (optional)
            </span>
            <input
              value={mForm.isin}
              onChange={(e) => setMForm({ ...mForm, isin: e.target.value.toUpperCase() })}
              placeholder="INE040A01034"
              className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] font-mono-code"
            />
          </label>
          <label className="block">
            <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">
              Ticker (optional)
            </span>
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
            <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">
              Total amount (₹)
            </span>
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
  );
};
