import { AlertTriangle, CheckCircle2 } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { components } from "../api/schema";
import { Money } from "../components/money/Money";

type ReconcileRowDto = components["schemas"]["ReconcileRowDto"];

export interface ReconcilePageProps {
  rows: ReconcileRowDto[];
  privacy: boolean;
  onFixOpeningLot: (row: ReconcileRowDto) => void;
}

export const ReconcilePage: React.FC<ReconcilePageProps> = ({
  rows,
  privacy,
  onFixOpeningLot,
}) => {
  const [filter, setFilter] = useState<"all" | "mismatch" | "ok">("all");
  const mismatchCount = rows.filter((r) => r.status === "mismatch").length;
  const matchedCount = rows.length - mismatchCount;

  const filteredRows = useMemo(() => {
    if (filter === "mismatch") return rows.filter((r) => r.status === "mismatch");
    if (filter === "ok") return rows.filter((r) => r.status !== "mismatch");
    return rows;
  }, [rows, filter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">
            Reconcile statements vs computed ledger
          </h1>
          <p className="text-[13px] text-[var(--cv-ink-muted)]">
            Compares closing unit balances from CAMS/KFintech CAS and CDSL DPC9 statements against
            FIFO ledger replay as of each statement date.
          </p>
        </div>
        <span
          className={`px-3 py-1 rounded-[6px] border text-[12px] font-semibold whitespace-nowrap ${
            mismatchCount > 0
              ? "border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)]"
              : "border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)]"
          }`}
        >
          {mismatchCount > 0
            ? `${mismatchCount} mismatch${mismatchCount > 1 ? "es" : ""} found`
            : "All statements match"}
        </span>
      </div>

      {/* 3-Stat Summary Strip + Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid grid-cols-3 gap-3 w-full sm:w-auto">
          <div className="cv-card px-3.5 py-2.5">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
              Checked
            </div>
            <div className="text-[17px] font-semibold">{rows.length}</div>
          </div>
          <div className="cv-card px-3.5 py-2.5">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
              Matched ✓
            </div>
            <div className="text-[17px] font-semibold text-[var(--cv-gain)]">{matchedCount}</div>
          </div>
          <div className="cv-card px-3.5 py-2.5">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-[var(--cv-ink-muted)]">
              Mismatches
            </div>
            <div
              className={`text-[17px] font-semibold ${
                mismatchCount > 0 ? "text-[var(--cv-warning)]" : "text-[var(--cv-ink-muted)]"
              }`}
            >
              {mismatchCount}
            </div>
          </div>
        </div>

        <div className="inline-flex items-center border border-[var(--cv-rule)] rounded-[8px] bg-[var(--cv-surface-raised)] p-1 text-[12px] shadow-[var(--cv-shadow-card)]">
          {(
            [
              ["all", `All (${rows.length})`],
              ["mismatch", `Mismatches (${mismatchCount})`],
              ["ok", `Matched (${matchedCount})`],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`px-2.5 py-1 rounded-[6px] ${
                filter === id
                  ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                  : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {mismatchCount > 0 && (
        <div className="cv-card p-3.5 border-[var(--cv-warning)]/60 bg-[var(--cv-warning-soft)]/50 text-[12.5px] text-[var(--cv-ink)] flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-[var(--cv-warning)] shrink-0 mt-0.5" />
          <span>
            Mismatches usually indicate a missing opening lot prior to your earliest uploaded
            statement, or an unrecorded stock split/bonus. Click <strong>Inspect / fix →</strong>{" "}
            on any mismatched row to review its lots and transactions.
          </span>
        </div>
      )}

      <div className="cv-card overflow-x-auto">
        <table className="cv-ledger-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Instrument</th>
              <th>Account</th>
              <th>As of</th>
              <th className="num">Statement units</th>
              <th className="num">Computed units</th>
              <th className="num">Difference</th>
              <th className="num">Statement value</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-8 text-[var(--cv-ink-muted)]">
                  {rows.length === 0
                    ? "No statement closing snapshots recorded yet. Upload a CAS PDF or CDSL DPC9 in Inbox."
                    : "No rows match this filter."}
                </td>
              </tr>
            ) : (
              filteredRows.map((r) => {
                const diff = Number(r.diff_units);
                const isMismatch = r.status === "mismatch";
                return (
                  <tr
                    key={`${r.account_id}-${r.instrument_id}-${r.as_of}`}
                    className={isMismatch ? "bg-[var(--cv-warning-soft)]/35" : ""}
                  >
                    <td>
                      {isMismatch ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)] text-[11px] font-semibold whitespace-nowrap">
                          <AlertTriangle className="w-3 h-3" />
                          Mismatch
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--cv-gain)]/40 bg-[var(--cv-gain-soft)] text-[var(--cv-gain)] text-[11px] font-semibold whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3" />✓ Matches
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="font-semibold">{r.instrument_name}</div>
                      <div className="font-mono-code text-[11px] text-[var(--cv-ink-muted)]">
                        {r.isin || r.source_kind}
                      </div>
                    </td>
                    <td className="text-[12px] whitespace-nowrap">{r.account_label}</td>
                    <td className="font-mono-code text-[12px] whitespace-nowrap">{r.as_of}</td>
                    <td className="num">{Number(r.reported_units).toFixed(4)}</td>
                    <td className="num">{Number(r.computed_units).toFixed(4)}</td>
                    <td
                      className={`num font-semibold whitespace-nowrap ${
                        isMismatch ? "text-[var(--cv-loss)]" : "text-[var(--cv-ink-muted)]"
                      }`}
                    >
                      {isMismatch
                        ? `${diff > 0 ? "▲ +" : "▼ −"}${Math.abs(diff).toFixed(4)}`
                        : "0.0000"}
                    </td>
                    <td className="num">
                      <Money value={r.reported_value} privacy={privacy} />
                    </td>
                    <td className="whitespace-nowrap">
                      {isMismatch && (
                        <button
                          type="button"
                          onClick={() => onFixOpeningLot(r)}
                          className="text-[12px] text-[var(--cv-accent)] font-semibold hover:underline whitespace-nowrap"
                        >
                          Inspect / fix →
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
