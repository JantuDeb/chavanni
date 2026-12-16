import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, Download, Pencil, Plus, Trash2, Upload } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { components } from "../api/schema";
import { LedgerTable } from "../components/common/LedgerTable";
import type { EventEditPayload } from "../components/holdings/HoldingsPanels";
import { Money, ReturnBadge } from "../components/money/Money";

type HoldingDto = components["schemas"]["HoldingDto"];
type LotDto = components["schemas"]["LotDto"];
type RecentEventDto = components["schemas"]["RecentEventDto"];

export interface HoldingsPageProps {
  holdings: HoldingDto[];
  lots: LotDto[];
  events: RecentEventDto[];
  selectedPan?: string;
  privacy: boolean;
  onSelectInstrument: (id: number | null) => void;
  onOpenManualPanel: () => void;
  onOpenInbox: () => void;
  onEditEvent: (eventId: number, payload: EventEditPayload) => Promise<void>;
  onDeleteEvent: (eventId: number) => Promise<void>;
  onBulkDeleteEvents: (eventIds: number[]) => Promise<void>;
  onRemoveInstrument: (instrumentId: number, ignoreFutureImports: boolean) => Promise<void>;
}

const EDIT_EVENT_TYPES = [
  "OPENING_LOT",
  "BUY",
  "SELL",
  "SWITCH_IN",
  "SWITCH_OUT",
  "REDEMPTION",
  "DIVIDEND",
  "DIVIDEND_REINVEST",
  "INTEREST",
  "CONTRIBUTION",
  "WITHDRAWAL",
  "TRANSFER_IN",
  "TRANSFER_OUT",
  "SGB_ISSUE",
  "RSU_VEST",
];

export const HoldingsPage: React.FC<HoldingsPageProps> = ({
  holdings,
  lots,
  events,
  selectedPan,
  privacy,
  onSelectInstrument,
  onOpenManualPanel,
  onOpenInbox,
  onEditEvent,
  onDeleteEvent,
  onBulkDeleteEvents,
  onRemoveInstrument,
}) => {
  const [subTab, setSubTab] = useState<"positions" | "lots" | "events">("positions");
  const [selectedEventIds, setSelectedEventIds] = useState<Set<number>>(() => new Set());
  const [editingEv, setEditingEv] = useState<RecentEventDto | null>(null);
  const [editDraft, setEditDraft] = useState<EventEditPayload>({
    event_type: "BUY",
    trade_date: "",
    quantity: "",
    price: "",
    amount: "",
    fees: "0",
  });
  const [confirmDeleteEvId, setConfirmDeleteEvId] = useState<number | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<HoldingDto | null>(null);
  const [removeIgnore, setRemoveIgnore] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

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
      {
        id: "actions",
        header: "Action",
        cell: ({ row }) => (
          <button
            type="button"
            aria-label={`Remove holding ${row.original.name}`}
            title="Remove holding & all transactions"
            onClick={(e) => {
              e.stopPropagation();
              setActionErr(null);
              setActionMsg(null);
              setRemoveTarget(row.original);
              setRemoveIgnore(true);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] border border-[var(--cv-rule)] text-[11px] text-[var(--cv-ink-muted)] hover:border-[var(--cv-loss)] hover:text-[var(--cv-loss)]"
          >
            <Trash2 className="w-3 h-3" />
            <span>Remove</span>
          </button>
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
      {
        id: "select",
        header: "Sel",
        cell: ({ row }) => {
          const id = row.original.id;
          const checked = selectedEventIds.has(id);
          return (
            <input
              type="checkbox"
              aria-label={`Select transaction ${id}`}
              checked={checked}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                setSelectedEventIds((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(id);
                  else next.delete(id);
                  return next;
                });
              }}
            />
          );
        },
      },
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
      {
        id: "ev_actions",
        header: "Actions",
        cell: ({ row }) => {
          const ev = row.original;
          if (confirmDeleteEvId === ev.id) {
            return (
              <span
                className="inline-flex items-center gap-1 text-[11px]"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={async () => {
                    setActionBusy(true);
                    setActionErr(null);
                    try {
                      await onDeleteEvent(ev.id);
                      setConfirmDeleteEvId(null);
                      setSelectedEventIds((prev) => {
                        const next = new Set(prev);
                        next.delete(ev.id);
                        return next;
                      });
                      setActionMsg(`Deleted transaction #${ev.id}.`);
                    } catch (err) {
                      setActionErr(
                        err instanceof Error ? err.message : "Failed to delete transaction"
                      );
                    } finally {
                      setActionBusy(false);
                    }
                  }}
                  className="px-1.5 py-0.5 rounded-[3px] bg-[var(--cv-error)] text-white font-semibold"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteEvId(null)}
                  className="px-1.5 py-0.5 rounded-[3px] border border-[var(--cv-rule)]"
                >
                  Cancel
                </button>
              </span>
            );
          }
          return (
            <span
              className="inline-flex items-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label={`Edit event ${ev.id}`}
                title="Edit transaction"
                onClick={() => {
                  setConfirmDeleteEvId(null);
                  setActionErr(null);
                  setActionMsg(null);
                  setEditingEv(ev);
                  setEditDraft({
                    event_type: ev.event_type,
                    trade_date: ev.trade_date,
                    quantity: ev.quantity,
                    price: ev.price,
                    amount: ev.amount,
                    fees: ev.fees,
                  });
                }}
                className="p-1 rounded-[3px] border border-[var(--cv-rule)] text-[var(--cv-ink-muted)] hover:text-[var(--cv-accent)] hover:border-[var(--cv-accent)]"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label={`Delete event ${ev.id}`}
                title="Delete transaction"
                onClick={() => {
                  setEditingEv(null);
                  setActionErr(null);
                  setActionMsg(null);
                  setConfirmDeleteEvId(ev.id);
                }}
                className="p-1 rounded-[3px] border border-[var(--cv-rule)] text-[var(--cv-ink-muted)] hover:text-[var(--cv-loss)] hover:border-[var(--cv-loss)]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          );
        },
      },
    ],
    [privacy, selectedEventIds, confirmDeleteEvId, actionBusy, onDeleteEvent]
  );

  const totalCost = holdings.reduce((s, h) => s + Number(h.cost_basis), 0);
  const totalValue = holdings.reduce(
    (s, h) => s + (h.market_value !== null ? Number(h.market_value) : 0),
    0
  );
  const totalGain = totalValue - totalCost;
  const totalGainPct = totalCost > 0 ? (totalGain / totalCost) * 100 : null;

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenInbox}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] hover:border-[var(--cv-accent)]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import CAS / Excel</span>
          </button>
          <button
            type="button"
            onClick={onOpenManualPanel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] hover:border-[var(--cv-accent)]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add transaction / asset</span>
          </button>
          <a
            href={
              selectedPan
                ? `/api/export/ledger.csv?pan=${encodeURIComponent(selectedPan)}`
                : "/api/export/ledger.csv"
            }
            download="chavanni_ledger.csv"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] text-[13px] hover:border-[var(--cv-accent)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </a>
        </div>
      </div>

      {actionMsg && (
        <div className="p-2.5 rounded-[4px] border border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)] text-[13px] font-semibold">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div className="p-2.5 rounded-[4px] border border-[var(--cv-error)] bg-[var(--cv-error-soft)] text-[var(--cv-error)] text-[13px]">
          {actionErr}
        </div>
      )}

      {removeTarget && (
        <div className="p-3 rounded-[4px] border border-[var(--cv-loss)] bg-[var(--cv-loss-soft)] space-y-2 text-[13px]">
          <div className="font-semibold flex items-center gap-1.5 text-[var(--cv-loss)]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Remove {removeTarget.name} &amp; all its transactions?</span>
          </div>
          <p className="text-[12px] text-[var(--cv-ink-muted)]">
            Reverses every transaction for this holding
            {selectedPan ? ` (PAN ${selectedPan})` : ""} and clears its reconciliation snapshots so
            it disappears from holdings, returns, and reports.
          </p>
          <label className="flex items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={removeIgnore}
              onChange={(e) => setRemoveIgnore(e.target.checked)}
            />
            <span>Ignore this instrument in future CAS / broker imports</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={actionBusy}
              onClick={async () => {
                setActionBusy(true);
                setActionErr(null);
                try {
                  const targetName = removeTarget.name;
                  await onRemoveInstrument(removeTarget.instrument_id, removeIgnore);
                  setRemoveTarget(null);
                  setActionMsg(
                    removeIgnore
                      ? `Removed '${targetName}' and added to Ignored Instruments.`
                      : `Removed '${targetName}'.`
                  );
                } catch (err) {
                  setActionErr(
                    err instanceof Error ? err.message : "Failed to remove instrument"
                  );
                } finally {
                  setActionBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-[4px] bg-[var(--cv-loss)] text-white text-[12px] font-semibold disabled:opacity-50"
            >
              {actionBusy ? "Removing…" : "Remove all transactions"}
            </button>
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              className="px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] text-[12px]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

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
          onRowClick={(h) => onSelectInstrument(h.instrument_id)}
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
        <div className="space-y-3">
          {editingEv && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setActionBusy(true);
                setActionErr(null);
                try {
                  await onEditEvent(editingEv.id, editDraft);
                  setActionMsg(`Updated transaction #${editingEv.id} (${editingEv.instrument_name}).`);
                  setEditingEv(null);
                } catch (err) {
                  setActionErr(
                    err instanceof Error ? err.message : "Failed to update transaction"
                  );
                } finally {
                  setActionBusy(false);
                }
              }}
              className="p-3 rounded-[4px] border border-[var(--cv-accent)] bg-[var(--cv-surface-raised)] space-y-2 text-[13px]"
            >
              <div className="font-semibold">
                Edit transaction #{editingEv.id} · {editingEv.instrument_name}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                <select
                  aria-label="Event type"
                  value={editDraft.event_type}
                  onChange={(e) => setEditDraft({ ...editDraft, event_type: e.target.value })}
                  className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px]"
                >
                  {EDIT_EVENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Trade date"
                  type="date"
                  required
                  value={editDraft.trade_date}
                  onChange={(e) => setEditDraft({ ...editDraft, trade_date: e.target.value })}
                  className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px]"
                />
                <input
                  aria-label="Units"
                  type="text"
                  required
                  placeholder="Units"
                  value={editDraft.quantity}
                  onChange={(e) => setEditDraft({ ...editDraft, quantity: e.target.value })}
                  className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px]"
                />
                <input
                  aria-label="Price"
                  type="text"
                  required
                  placeholder="Price"
                  value={editDraft.price}
                  onChange={(e) => setEditDraft({ ...editDraft, price: e.target.value })}
                  className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px]"
                />
                <input
                  aria-label="Amount"
                  type="text"
                  required
                  placeholder="Amount"
                  value={editDraft.amount}
                  onChange={(e) => setEditDraft({ ...editDraft, amount: e.target.value })}
                  className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px]"
                />
                <input
                  aria-label="Fees"
                  type="text"
                  required
                  placeholder="Fees"
                  value={editDraft.fees}
                  onChange={(e) => setEditDraft({ ...editDraft, fees: e.target.value })}
                  className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px]"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-3 py-1 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] text-[12px] font-semibold disabled:opacity-50"
                >
                  {actionBusy ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingEv(null)}
                  className="px-3 py-1 rounded-[4px] border border-[var(--cv-rule)] text-[12px]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <LedgerTable
            data={events}
            columns={eventColumns}
            numericColumnIds={["quantity", "price", "amount"]}
            onRowClick={(e) => onSelectInstrument(e.instrument_id)}
            renderToolbar={(filtered) => (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                {filtered.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmBulkDelete(false);
                      setSelectedEventIds(new Set(filtered.map((r) => r.id)));
                    }}
                    className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] hover:border-[var(--cv-accent)]"
                  >
                    Select visible ({filtered.length})
                  </button>
                )}
                {selectedEventIds.size > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmBulkDelete(false);
                        setSelectedEventIds(new Set());
                      }}
                      className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]"
                    >
                      Clear
                    </button>
                    {!confirmBulkDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDelete(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] border border-[var(--cv-loss)] bg-[var(--cv-loss-soft)] text-[var(--cv-loss)] font-semibold"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete selected ({selectedEventIds.size})</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={async () => {
                            setActionBusy(true);
                            setActionErr(null);
                            try {
                              const ids = Array.from(selectedEventIds);
                              await onBulkDeleteEvents(ids);
                              setSelectedEventIds(new Set());
                              setConfirmBulkDelete(false);
                              setActionMsg(`Deleted ${ids.length} selected transaction(s).`);
                            } catch (err) {
                              setActionErr(
                                err instanceof Error
                                  ? err.message
                                  : "Failed to delete selected transactions"
                              );
                            } finally {
                              setActionBusy(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-[4px] bg-[var(--cv-loss)] text-white font-semibold disabled:opacity-50"
                        >
                          {actionBusy ? "Deleting…" : `Confirm delete (${selectedEventIds.size})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBulkDelete(false)}
                          className="px-2 py-1 rounded-[4px] border border-[var(--cv-rule)]"
                        >
                          Cancel
                        </button>
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
          />
        </div>
      )}
    </div>
  );
};
