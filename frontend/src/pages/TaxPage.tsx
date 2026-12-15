import { Download } from "lucide-react";
import React, { useState } from "react";
import type { components } from "../api/schema";
import { Money } from "../components/money/Money";

type PanDto = components["schemas"]["PanDto"];
type GainsResponse = components["schemas"]["GainsResponse"];
type TaxHarvestResponse = components["schemas"]["TaxHarvestResponse"];

export interface TaxPageProps {
  pans: PanDto[];
  selectedPan: string;
  onSelectPan: (pan: string) => void;
  availableFys: string[];
  selectedFy: string;
  onSelectFy: (fy: string) => void;
  gains: GainsResponse | null;
  harvest: TaxHarvestResponse | null;
  privacy: boolean;
}

export const TaxPage: React.FC<TaxPageProps> = ({
  pans,
  selectedPan,
  onSelectPan,
  availableFys,
  selectedFy,
  onSelectFy,
  gains,
  harvest,
  privacy,
}) => {
  const [tab, setTab] = useState<"realized" | "harvest">("realized");

  if (!selectedPan) {
    return (
      <div className="space-y-4">
        <div className="border border-[var(--cv-rule-strong)] rounded-[6px] bg-[var(--cv-surface-raised)] p-6 max-w-xl space-y-3">
          <h1 className="text-[20px] font-semibold">Select a PAN for Tax &amp; Schedule 112A</h1>
          <p className="text-[13px] text-[var(--cv-ink-muted)] leading-relaxed">
            Indian capital gains exemptions (including the ₹1.25 L Section 112A LTCG cap) apply
            per Permanent Account Number. Choose a family member&apos;s PAN below to compute
            deterministic FIFO gains and tax harvesting headroom.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {pans.map((p) => (
              <button
                key={p.pan}
                type="button"
                onClick={() => onSelectPan(p.pan)}
                className="px-3 py-2 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] hover:border-[var(--cv-accent)] text-left"
              >
                <div className="font-semibold text-[13px]">{p.label}</div>
                <div className="font-mono-code text-[12px] text-[var(--cv-ink-muted)]">{p.pan}</div>
              </button>
            ))}
          </div>
        </div>
        <p className="text-[12px] text-[var(--cv-ink-muted)] pt-2 border-t border-[var(--cv-rule)]">
          Estimates for planning. Not tax advice. Check with your CA before you file.
        </p>
      </div>
    );
  }

  const limitNum = Number(gains?.ltcg_112a_exemption_limit || 125000);
  const usedNum = Number(gains?.ltcg_112a_exemption_used || 0);
  const pctUsed = limitNum > 0 ? Math.min(100, (usedNum / limitNum) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[20px] font-semibold">Tax &amp; Schedule 112A</h1>
          <span className="font-mono-code text-[12px] px-2 py-0.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
            PAN {selectedPan}
          </span>
          <select
            aria-label="Financial Year"
            value={selectedFy}
            onChange={(e) => onSelectFy(e.target.value)}
            className="text-[13px] px-2.5 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]"
          >
            {availableFys.map((fy) => (
              <option key={fy} value={fy}>
                FY {fy} (Apr–Mar)
              </option>
            ))}
          </select>
        </div>

        <a
          href={`/api/gains/schedule-112a.csv?fy=${encodeURIComponent(selectedFy)}&pan=${encodeURIComponent(selectedPan)}`}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] text-[13px] font-semibold"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Schedule 112A CSV</span>
        </a>
      </div>

      {/* Exemption Summary Strip */}
      {gains && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
            <div className="text-[12px] text-[var(--cv-ink-muted)]">Equity LTCG (112A)</div>
            <div className="text-[18px] font-semibold mt-0.5">
              <Money value={gains.ltcg_112a_gain} privacy={privacy} signed showArrow />
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-[var(--cv-surface-sunken)] overflow-hidden">
              <div
                className="h-full bg-[var(--cv-accent)]"
                style={{ width: `${pctUsed}%` }}
              />
            </div>
            <div className="text-[11px] text-[var(--cv-ink-muted)] mt-1">
              Headroom: <Money value={gains.ltcg_112a_headroom} privacy={privacy} /> of ₹1.25 L
            </div>
          </div>

          <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
            <div className="text-[12px] text-[var(--cv-ink-muted)]">Equity STCG (111A @ 20%)</div>
            <div className="text-[18px] font-semibold mt-0.5">
              <Money value={gains.stcg_111a_gain} privacy={privacy} signed showArrow />
            </div>
            <div className="text-[11px] text-[var(--cv-ink-muted)] mt-1">
              Est. tax: <Money value={gains.estimated_stcg_111a_tax} privacy={privacy} />
            </div>
          </div>

          <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
            <div className="text-[12px] text-[var(--cv-ink-muted)]">Debt / 50AA (Slab)</div>
            <div className="text-[18px] font-semibold mt-0.5">
              <Money value={gains.stcg_slab_gain} privacy={privacy} signed showArrow />
            </div>
            <div className="text-[11px] text-[var(--cv-ink-muted)] mt-1">
              Other LTCG (112): <Money value={gains.ltcg_112_gain} privacy={privacy} />
            </div>
          </div>

          <div className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)]">
            <div className="text-[12px] text-[var(--cv-ink-muted)]">Est. CG Tax (112A+111A+112)</div>
            <div className="text-[18px] font-semibold mt-0.5">
              <Money
                value={
                  Number(gains.estimated_ltcg_112a_tax) +
                  Number(gains.estimated_stcg_111a_tax) +
                  Number(gains.estimated_ltcg_112_tax)
                }
                privacy={privacy}
              />
            </div>
            <div className="text-[11px] text-[var(--cv-ink-muted)] mt-1">
              Taxable 112A: <Money value={gains.ltcg_112a_taxable} privacy={privacy} />
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1 border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] p-0.5 w-fit">
        <button
          type="button"
          onClick={() => setTab("realized")}
          className={`px-3 py-1 rounded-[3px] text-[13px] ${
            tab === "realized"
              ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
              : "text-[var(--cv-ink-muted)]"
          }`}
        >
          Realized gains ({gains?.rows.length || 0})
        </button>
        <button
          type="button"
          onClick={() => setTab("harvest")}
          className={`px-3 py-1 rounded-[3px] text-[13px] ${
            tab === "harvest"
              ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
              : "text-[var(--cv-ink-muted)]"
          }`}
        >
          Tax harvesting
        </button>
      </div>

      {tab === "realized" && gains && (
        <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
          <table className="cv-ledger-table">
            <thead>
              <tr>
                <th>Sell date</th>
                <th>Acq date</th>
                <th>Instrument</th>
                <th>Section</th>
                <th className="num">Units</th>
                <th className="num">Cost (₹)</th>
                <th className="num">Proceeds (₹)</th>
                <th className="num">Gain (₹)</th>
              </tr>
            </thead>
            <tbody>
              {gains.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-6 text-[var(--cv-ink-muted)]">
                    No realized disposals for PAN {selectedPan} in FY {selectedFy}.
                  </td>
                </tr>
              ) : (
                gains.rows.map((r) => (
                  <tr key={`${r.sell_event_id}-${r.lot_id}`}>
                    <td className="font-mono-code text-[12px]">{r.sell_date}</td>
                    <td className="font-mono-code text-[12px]">{r.acq_date}</td>
                    <td>
                      <div className="font-semibold">{r.instrument_name}</div>
                      <div className="text-[11px] text-[var(--cv-ink-muted)]">
                        {r.holding_days}d · {r.term}
                        {r.grandfathered ? " · 2018 Grandfathered" : ""}
                      </div>
                    </td>
                    <td className="font-mono-code text-[12px]">{r.section}</td>
                    <td className="num">{Number(r.units).toFixed(3)}</td>
                    <td className="num">
                      <Money value={r.cost_of_acquisition} privacy={privacy} decimals={2} />
                    </td>
                    <td className="num">
                      <Money value={r.sale_consideration} privacy={privacy} decimals={2} />
                    </td>
                    <td className="num font-semibold">
                      <Money value={r.gain} privacy={privacy} decimals={2} signed showArrow />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "harvest" && harvest && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold">
              LTCG Exemption Harvesting (Headroom:{" "}
              <Money value={harvest.ltcg_112a_headroom} privacy={privacy} />)
            </h2>
            <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
              <table className="cv-ledger-table">
                <thead>
                  <tr>
                    <th>Instrument</th>
                    <th>Acq</th>
                    <th className="num">Value</th>
                    <th className="num">Unrealized LTCG</th>
                  </tr>
                </thead>
                <tbody>
                  {harvest.gain_harvest_candidates.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="text-center py-4 text-[var(--cv-ink-muted)]">
                        No open LTCG equity lots eligible.
                      </td>
                    </tr>
                  ) : (
                    harvest.gain_harvest_candidates.map((c) => (
                      <tr key={c.lot_id}>
                        <td className="font-semibold">{c.instrument_name}</td>
                        <td className="font-mono-code text-[11px]">{c.acq_date}</td>
                        <td className="num">
                          <Money value={c.market_value} privacy={privacy} />
                        </td>
                        <td className="num">
                          <Money value={c.unrealized_gain} privacy={privacy} signed showArrow />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold">Tax-Loss Harvesting Candidates</h2>
            <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
              <table className="cv-ledger-table">
                <thead>
                  <tr>
                    <th>Instrument</th>
                    <th>Term</th>
                    <th className="num">Value</th>
                    <th className="num">Unrealized Loss</th>
                  </tr>
                </thead>
                <tbody>
                  {harvest.loss_harvest_candidates.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="text-center py-4 text-[var(--cv-ink-muted)]">
                        No unrealized loss lots found.
                      </td>
                    </tr>
                  ) : (
                    harvest.loss_harvest_candidates.map((c) => (
                      <tr key={c.lot_id}>
                        <td className="font-semibold">{c.instrument_name}</td>
                        <td>{c.term}</td>
                        <td className="num">
                          <Money value={c.market_value} privacy={privacy} />
                        </td>
                        <td className="num">
                          <Money value={c.unrealized_gain} privacy={privacy} signed showArrow />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <footer className="text-[12px] text-[var(--cv-ink-muted)] pt-2 border-t border-[var(--cv-rule)]">
        Estimates for planning. Not tax advice. Check with your CA before you file.
      </footer>
    </div>
  );
};
