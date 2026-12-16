import type { ColumnDef } from "@tanstack/react-table";
import { Download, Plus, Upload } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { components } from "../api/schema";
import { LedgerTable } from "../components/common/LedgerTable";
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
}

export const HoldingsPage: React.FC<HoldingsPageProps> = ({
  holdings,
  lots,
  events,
  selectedPan,
  privacy,
  onSelectInstrument,
  onOpenManualPanel,
  onOpenInbox,
}) => {
  const [subTab, setSubTab] = useState<"positions" | "lots" | "events">("positions");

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
    </div>
  );
};
