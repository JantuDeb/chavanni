import * as echarts from "echarts";
import React, { useEffect, useRef, useState } from "react";
import { readChartTokens } from "./theme";

export interface LedgerChartProps {
  title: string;
  ariaSummary: string;
  height?: number;
  themeKey: string;
  buildOption: (tokens: ReturnType<typeof readChartTokens>) => echarts.EChartsOption;
  tableHeaders: string[];
  tableRows: Array<Array<string | number>>;
  headerExtra?: React.ReactNode;
}

export const LedgerChart: React.FC<LedgerChartProps> = ({
  title,
  ariaSummary,
  height = 240,
  themeKey,
  buildOption,
  tableHeaders,
  tableRows,
  headerExtra,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const buildOptionRef = useRef(buildOption);
  buildOptionRef.current = buildOption;
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    if (showTable || !containerRef.current) return;
    const el = containerRef.current;
    const chart = echarts.init(el, undefined, { renderer: "svg" });
    chartRef.current = chart;

    const tokens = readChartTokens();
    chart.setOption(buildOptionRef.current(tokens), true);

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [showTable, themeKey]);

  useEffect(() => {
    if (showTable || !chartRef.current) return;
    const tokens = readChartTokens();
    chartRef.current.setOption(buildOption(tokens), true);
  }, [showTable, themeKey, buildOption]);

  return (
    <section className="border border-[var(--cv-rule)] rounded-[6px] bg-[var(--cv-surface-raised)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h3 className="text-[13px] font-semibold text-[var(--cv-ink)]">{title}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {headerExtra}
          <button
            type="button"
            aria-pressed={showTable}
            onClick={() => setShowTable((v) => !v)}
            className="text-[12px] px-2 py-0.5 rounded-[4px] border border-[var(--cv-rule)] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] hover:border-[var(--cv-rule-strong)]"
          >
            {showTable ? `Show chart (${tableRows.length})` : "Show as table"}
          </button>
        </div>
      </div>

      {showTable ? (
        <div className="overflow-auto max-h-[300px] border border-[var(--cv-rule)] rounded-[4px]">
          <table className="cv-ledger-table">
            <thead className="sticky top-0 z-10">
              <tr>
                {tableHeaders.map((h, i) => (
                  <th key={h} className={i > 0 ? "num" : ""}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={tableHeaders.length}
                    className="text-center py-6 text-[var(--cv-ink-muted)]"
                  >
                    No data points available for this period yet.
                  </td>
                </tr>
              ) : (
                tableRows.map((row, idx) => (
                  <tr key={idx}>
                    {row.map((cell, ci) => (
                      <td key={ci} className={ci > 0 ? "num" : ""}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          ref={containerRef}
          role="img"
          aria-label={ariaSummary}
          style={{ width: "100%", height: `${height}px` }}
        />
      )}
    </section>
  );
};
