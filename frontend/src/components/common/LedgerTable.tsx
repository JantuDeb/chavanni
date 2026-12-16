import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Search } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";

export interface LedgerTableProps<T> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  searchPlaceholder?: string;
  onRowClick?: (row: T) => void;
  footerRow?: React.ReactNode;
  emptyMessage?: string;
  initialSorting?: SortingState;
  numericColumnIds?: string[];
  renderToolbar?: (filteredRows: T[]) => React.ReactNode;
}

export function LedgerTable<T>({
  data,
  columns,
  searchPlaceholder = "Filter rows… (press /)",
  onRowClick,
  footerRow,
  emptyMessage = "No matching records.",
  initialSorting = [],
  numericColumnIds = [],
  renderToolbar,
}: LedgerTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [globalFilter, setGlobalFilter] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA" &&
        document.activeElement?.tagName !== "SELECT"
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const table = useReactTable({
    data,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  const numSet = new Set(numericColumnIds);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="w-3.5 h-3.5 text-[var(--cv-ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            ref={inputRef}
            type="search"
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full pl-8 pr-2.5 py-1 text-[13px] rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-muted)]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {renderToolbar && renderToolbar(table.getFilteredRowModel().rows.map((r) => r.original))}
          <span className="text-[12px] text-[var(--cv-ink-muted)]">
            {table.getFilteredRowModel().rows.length} rows
          </span>
        </div>
      </div>

      <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
        <table className="cv-ledger-table">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header, idx) => {
                  const isNum = numSet.has(header.column.id);
                  const sorted = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      onClick={header.column.getToggleSortingHandler()}
                      className={`${isNum ? "num" : ""} ${
                        idx === 0 ? "cv-sticky-col" : ""
                      } cursor-pointer select-none hover:text-[var(--cv-ink)]`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                        {sorted === "asc" && <ArrowUp className="w-3 h-3" />}
                        {sorted === "desc" && <ArrowDown className="w-3 h-3" />}
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="text-center py-6 text-[var(--cv-ink-muted)]"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={onRowClick ? "cursor-pointer" : ""}
                >
                  {row.getVisibleCells().map((cell, idx) => {
                    const isNum = numSet.has(cell.column.id);
                    return (
                      <td
                        key={cell.id}
                        className={`${isNum ? "num" : ""} ${
                          idx === 0 ? "cv-sticky-col" : ""
                        }`}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
          {footerRow && <tfoot>{footerRow}</tfoot>}
        </table>
      </div>
    </div>
  );
}
