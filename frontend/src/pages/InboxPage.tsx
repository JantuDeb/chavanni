import { AlertTriangle, Download, Play, RotateCcw, Upload } from "lucide-react";
import React, { useRef, useState } from "react";
import type { components } from "../api/schema";
import { Money } from "../components/money/Money";

type ImportPreviewResponse = components["schemas"]["ImportPreviewResponse"];
type ImportFileDto = components["schemas"]["ImportFileDto"];
type JobRunDto = components["schemas"]["JobRunDto"];
type PanDto = components["schemas"]["PanDto"];
type AccountDto = components["schemas"]["AccountDto"];

export interface InboxPageProps {
  imports: ImportFileDto[];
  jobs: JobRunDto[];
  pans: PanDto[];
  accounts: AccountDto[];
  privacy: boolean;
  onPreview: (formData: FormData) => Promise<ImportPreviewResponse>;
  onCommit: (
    previewToken: string,
    panConfirmations: Record<string, string>,
    includeConflicts: boolean,
    conflictResolutions: Record<number, string>,
    accountOverrides: Record<string, number>
  ) => Promise<{ inserted_events: number; skipped_duplicates: number; inserted_snapshots: number }>;
  onReverseImport: (importId: number) => Promise<void>;
  onRunJob: (jobName: string) => Promise<void>;
}

const JOB_LIST = [
  { name: "sync-nav", label: "AMFI Daily NAVs (NAVAll.txt)", schedule: "Daily 23:30 IST" },
  { name: "sync-bhavcopy", label: "NSE UDiFF CM Bhavcopy", schedule: "Weekdays 19:00 IST" },
  { name: "sync-historical-nav", label: "Bulk Historical MF NAVs + 2018 FMV", schedule: "On demand" },
  { name: "sync-mf-portfolios", label: "MF Monthly Holdings (Look-through)", schedule: "Monthly 15th" },
  { name: "sync-benchmark", label: "Nifty 50 Benchmark Index", schedule: "On demand" },
  { name: "backup", label: "SQLite WAL Backup & Integrity Check", schedule: "Daily 03:30 IST" },
];

export const InboxPage: React.FC<InboxPageProps> = ({
  imports,
  jobs,
  pans,
  accounts,
  privacy,
  onPreview,
  onCommit,
  onReverseImport,
  onRunJob,
}) => {
  const [subTab, setSubTab] = useState<"upload" | "history" | "jobs">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [password, setPassword] = useState("");
  const [sourceKind, setSourceKind] = useState("");
  const [stepText, setStepText] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [panMap, setPanMap] = useState<Record<string, string>>({});
  const [conflictResolutions, setConflictResolutions] = useState<Record<number, string>>({});
  const [accountOverrides, setAccountOverrides] = useState<Record<string, number>>({});
  const [commitResult, setCommitResult] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runningJob, setRunningJob] = useState<string | null>(null);

  const selectFile = (nextFile: File | null) => {
    setFile(nextFile);
    if (!nextFile && fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setPreview(null);
    setError(null);
    setCommitResult(null);
    setConflictResolutions({});
    setAccountOverrides({});
    setStepText(null);
  };

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setError(null);
    setCommitResult(null);
    setStepText("Reading statement & matching folios…");
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (password) fd.append("password", password);
      if (sourceKind) fd.append("source_kind", sourceKind);
      const res = await onPreview(fd);
      setPreview(res);
      const initMap: Record<string, string> = {};
      for (const acc of res.unconfirmed_accounts) {
        initMap[acc.account_key] =
          acc.existing_pan || acc.detected_pan || (pans.length === 1 ? pans[0].pan : "");
      }
      setPanMap(initMap);
      const initConflicts: Record<number, string> = {};
      for (const d of res.diff_events) {
        if (d.status === "conflict") {
          initConflicts[d.row_index ?? 0] = "skip";
        }
      }
      setConflictResolutions(initConflicts);
      setAccountOverrides({});
      setStepText("Ready to review");
    } catch (err) {
      setStepText(null);
      setError(err instanceof Error ? err.message : "Failed to parse file");
    }
  };

  const handleCommit = async () => {
    if (!preview || committing) return;
    setError(null);
    setCommitting(true);
    setStepText("Committing transactions…");
    try {
      const res = await onCommit(
        preview.preview_token,
        panMap,
        false,
        conflictResolutions,
        accountOverrides
      );
      setCommitResult(
        `Committed ${res.inserted_events} transactions (${res.skipped_duplicates} duplicates skipped, ${res.inserted_snapshots} snapshots saved).`
      );
      setPreview(null);
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setConflictResolutions({});
      setAccountOverrides({});
      setStepText(null);
    } catch (err) {
      setStepText("Ready to review");
      setError(err instanceof Error ? err.message : "Commit failed");
    } finally {
      setCommitting(false);
    }
  };

  const downloadCsvTemplate = () => {
    const sample = [
      "account,pan,kind,isin,ticker,name,event_type,trade_date,quantity,price,amount,fees",
      "ZERODHA,ABCDE1234F,equity,INE040A01034,HDFCBANK,HDFC Bank Ltd,BUY,2026-04-10,10,1750.00,17500.00,18.00",
      "PPF-SBI,ABCDE1234F,ppf,,,Public Provident Fund,CONTRIBUTION,2026-04-05,1,1,150000.00,0",
    ].join("\n");
    const blob = new Blob([sample], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "chavanni_import_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const conflictCommitCount = preview
    ? preview.diff_events.filter(
        (d) =>
          d.status === "conflict" &&
          (conflictResolutions[d.row_index ?? 0] || "skip") !== "skip"
      ).length
    : 0;
  const totalCommitCount = preview ? preview.new_count + conflictCommitCount : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[20px] font-semibold">Inbox &amp; Sync</h1>
        <div className="flex items-center gap-1 border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] p-0.5">
          {(
            [
              ["upload", "Import statement"],
              ["history", `Import history (${imports.length})`],
              ["jobs", "Auto-sync & backups"],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1 rounded-[3px] text-[13px] ${
                subTab === id
                  ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                  : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {subTab === "upload" && (
        <div className="space-y-4">
          <form
            onSubmit={handlePreview}
            className="border border-[var(--cv-rule-strong)] rounded-[6px] bg-[var(--cv-surface-raised)] p-4 space-y-3"
          >
            <div className="text-[13px] text-[var(--cv-ink-muted)]">
              Drop a password-protected CAMS/KFintech CAS PDF, Zerodha Console CSV/XLSX, CDSL
              Easi DPC9/CSV file, or Chavanni CSV. Preview computes{" "}
              <span className="font-semibold text-[var(--cv-gain)]">+ New</span>,{" "}
              <span className="font-semibold">= Duplicate</span>, and{" "}
              <span className="font-semibold text-[var(--cv-warning)]">! Conflict</span> before
              writing anything.
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) selectFile(dropped);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`p-5 rounded-[4px] border border-dashed cursor-pointer text-center transition-colors ${
                dragActive
                  ? "border-[var(--cv-accent)] bg-[var(--cv-accent-soft)]"
                  : "border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] hover:border-[var(--cv-accent)]"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.csv,.xlsx,.dpc9,.txt"
                onChange={(e) => selectFile(e.target.files?.[0] || null)}
                className="hidden"
              />
              <Upload className="w-5 h-5 mx-auto mb-1.5 text-[var(--cv-ink-muted)]" />
              {file ? (
                <div className="text-[13px]">
                  <span className="font-semibold text-[var(--cv-ink)]">{file.name}</span>{" "}
                  <span className="text-[var(--cv-ink-muted)]">
                    ({(file.size / 1024).toFixed(1)} KB) — click to replace
                  </span>
                </div>
              ) : (
                <div className="text-[13px] text-[var(--cv-ink-muted)]">
                  <span className="font-semibold text-[var(--cv-accent)]">
                    Drop a statement file here or click to browse
                  </span>
                  <div className="text-[11px] mt-1">
                    Supports: CAMS / KFintech MF CAS PDF · NSDL / CDSL Demat CAS PDF · Zerodha
                    Console CSV / XLSX · CDSL Easi DPC9 / CSV · Chavanni CSV
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <label className="block">
                <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">
                  CAS PDF password (if any)
                </span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Leave blank to try saved CAS passwords from Settings"
                  className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[13px]"
                />
              </label>

              <label className="block">
                <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)]">
                  Format override
                </span>
                <select
                  value={sourceKind}
                  onChange={(e) => setSourceKind(e.target.value)}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[13px]"
                >
                  <option value="">Auto-detect</option>
                  <option value="cas">CAS PDF (CAMS / KFintech / NSDL / CDSL)</option>
                  <option value="zerodha_tradebook">Zerodha Tradebook CSV</option>
                  <option value="zerodha_xlsx">Zerodha Tradebook XLSX</option>
                  <option value="cdsl_dpc9">CDSL Easi DPC9 (~-delimited)</option>
                  <option value="cdsl_csv">CDSL Easi Transaction-cum-Holding CSV</option>
                  <option value="chavanni_csv">Chavanni Universal CSV</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={!file}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] text-[13px] font-semibold hover:border-[var(--cv-accent)] disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Preview diff</span>
              </button>
              <button
                type="button"
                onClick={downloadCsvTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[12px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download CSV template</span>
              </button>
              {stepText && (
                <span className="text-[12px] text-[var(--cv-ink-muted)]">{stepText}</span>
              )}
            </div>
          </form>

          {error && (
            <div className="p-3 rounded-[4px] border border-[var(--cv-error)] bg-[var(--cv-error-soft)] text-[var(--cv-error)] text-[13px]">
              {error}
            </div>
          )}

          {commitResult && (
            <div className="p-3 rounded-[4px] border border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)] text-[13px] font-semibold">
              {commitResult}
            </div>
          )}

          {preview && (
            <div className="border border-[var(--cv-rule-strong)] rounded-[6px] bg-[var(--cv-surface-raised)] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--cv-rule)]">
                <div>
                  <h2 className="text-[16px] font-semibold">
                    Diff preview: {preview.filename}
                  </h2>
                  <p className="text-[12px] text-[var(--cv-ink-muted)]">
                    Source: {preview.source_kind} ({preview.parser_version}) · +{preview.new_count}{" "}
                    new, = {preview.duplicate_count} duplicate, ! {preview.conflict_count} conflict,{" "}
                    {preview.snapshot_count} closing snapshots
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={preview.already_imported || committing}
                    onClick={handleCommit}
                    className="px-4 py-1.5 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] text-[13px] font-semibold disabled:opacity-50"
                  >
                    {preview.already_imported
                      ? "Already imported (idempotent)"
                      : committing
                      ? "Committing…"
                      : `Commit ${totalCommitCount} transaction${totalCommitCount === 1 ? "" : "s"}`}
                  </button>
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <div className="p-3 rounded-[4px] border border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)] text-[12px] space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Parser &amp; reconciliation notices ({preview.warnings.length})</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {preview.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="md:hidden p-2 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] text-[var(--cv-ink-muted)] text-[12px]">
                Tip: scroll horizontally below to inspect all diff columns before committing.
              </div>

              {preview.unconfirmed_accounts.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[13px] font-semibold">Account PAN routing</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {preview.unconfirmed_accounts.map((acc) => (
                      <div
                        key={acc.account_key}
                        className="p-2.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold truncate">
                              {acc.institution} · {acc.external_id}
                            </div>
                            <div className="text-[11px] text-[var(--cv-ink-muted)]">
                              {acc.is_secondary_joint_copy
                                ? "Secondary joint copy (skipped)"
                                : acc.needs_confirmation
                                ? "Confirm PAN before commit"
                                : "Matched existing PAN"}
                            </div>
                          </div>
                          <input
                            type="text"
                            value={panMap[acc.account_key] || ""}
                            onChange={(e) =>
                              setPanMap({
                                ...panMap,
                                [acc.account_key]: e.target.value.toUpperCase(),
                              })
                            }
                            placeholder="ABCDE1234F"
                            className="w-28 px-2 py-1 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] font-mono-code text-[12px]"
                          />
                        </div>

                        {!acc.is_secondary_joint_copy && accounts.length > 0 && (
                          <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--cv-ink-muted)]">
                            <span>Link to existing account</span>
                            <select
                              value={accountOverrides[acc.account_key] ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (!val) {
                                  const next = { ...accountOverrides };
                                  delete next[acc.account_key];
                                  setAccountOverrides(next);
                                  return;
                                }
                                const id = Number(val);
                                setAccountOverrides({
                                  ...accountOverrides,
                                  [acc.account_key]: id,
                                });
                                const matched = accounts.find((a) => a.id === id);
                                if (matched?.owner_pan) {
                                  setPanMap({
                                    ...panMap,
                                    [acc.account_key]: matched.owner_pan,
                                  });
                                }
                              }}
                              className="max-w-[200px] px-1.5 py-0.5 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] text-[11px] text-[var(--cv-ink)]"
                            >
                              <option value="">Auto (create or match)</option>
                              {accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.institution} · {a.external_id} ({a.owner_pan || "No PAN"})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="border border-[var(--cv-rule)] rounded-[4px] overflow-x-auto max-h-[380px]">
                <table className="cv-ledger-table">
                  <thead>
                    <tr>
                      <th>Diff</th>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Instrument</th>
                      <th>Account</th>
                      <th className="num">Units</th>
                      <th className="num">Amount</th>
                      <th>Reason / Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.diff_events.map((d, idx) => {
                      const rowIdx = d.row_index ?? idx;
                      return (
                        <tr key={rowIdx}>
                          <td>
                            <span
                              className={`px-1.5 py-0.5 text-[11px] rounded-[3px] border font-semibold ${
                                d.status === "new"
                                  ? "border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)]"
                                  : d.status === "conflict"
                                  ? "border-[var(--cv-warning)] bg-[var(--cv-warning-soft)] text-[var(--cv-warning)]"
                                  : "border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[var(--cv-ink-muted)]"
                              }`}
                            >
                              {d.status === "new"
                                ? "+ New"
                                : d.status === "conflict"
                                ? "! Conflict"
                                : "= Duplicate"}
                            </span>
                          </td>
                          <td className="font-mono-code text-[12px]">{d.trade_date}</td>
                          <td>{d.event_type}</td>
                          <td className="font-semibold">{d.instrument_name}</td>
                          <td className="text-[12px] text-[var(--cv-ink-muted)]">
                            {d.account_label}
                          </td>
                          <td className="num">{Number(d.quantity).toFixed(4)}</td>
                          <td className="num">
                            <Money value={d.amount} privacy={privacy} decimals={2} />
                          </td>
                          <td className="text-[12px] text-[var(--cv-ink-muted)]">
                            <div>{d.reason}</div>
                            {d.status === "conflict" && (
                              <select
                                aria-label={`Conflict resolution for row ${rowIdx}`}
                                value={conflictResolutions[rowIdx] || "skip"}
                                onChange={(e) =>
                                  setConflictResolutions({
                                    ...conflictResolutions,
                                    [rowIdx]: e.target.value,
                                  })
                                }
                                className="mt-1 px-1.5 py-0.5 rounded-[4px] border border-[var(--cv-warning)] bg-[var(--cv-surface)] text-[11px] text-[var(--cv-ink)]"
                              >
                                <option value="skip">Skip (keep existing)</option>
                                <option value="keep_both">Keep both</option>
                                {d.conflicting_event_id !== null &&
                                  d.conflicting_event_id !== undefined && (
                                    <option value="replace_existing">
                                      Replace existing (#{d.conflicting_event_id})
                                    </option>
                                  )}
                              </select>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === "history" && (
        <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
          <table className="cv-ledger-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Filename</th>
                <th>Source</th>
                <th>Imported at</th>
                <th className="num">Events</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {imports.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-6 text-[var(--cv-ink-muted)]">
                    No statements imported yet. Drop a CAS PDF or Zerodha tradebook above.
                  </td>
                </tr>
              ) : (
                imports.map((imp) => (
                  <tr key={imp.id}>
                    <td className="font-mono-code">#{imp.id}</td>
                    <td className="font-semibold">{imp.filename}</td>
                    <td>{imp.source_kind}</td>
                    <td className="font-mono-code text-[12px]">{imp.imported_at.slice(0, 16)}</td>
                    <td className="num">{imp.event_count}</td>
                    <td>{imp.status}</td>
                    <td>
                      {imp.status === "committed" && (
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            try {
                              await onReverseImport(imp.id);
                            } catch (err) {
                              setError(
                                err instanceof Error ? err.message : "Failed to reverse import"
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--cv-rule)] text-[12px] hover:border-[var(--cv-loss)] hover:text-[var(--cv-loss)]"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reverse</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "jobs" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {JOB_LIST.map((j) => (
              <div
                key={j.name}
                className="p-3 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-[13px]">{j.label}</div>
                  <div className="text-[12px] text-[var(--cv-ink-muted)]">
                    Schedule: {j.schedule} · Zero API cost
                  </div>
                </div>
                <button
                  type="button"
                  disabled={runningJob !== null}
                  onClick={async () => {
                    setError(null);
                    setRunningJob(j.name);
                    try {
                      await onRunJob(j.name);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : `Job ${j.name} failed`);
                    } finally {
                      setRunningJob(null);
                    }
                  }}
                  className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] text-[12px] font-semibold hover:border-[var(--cv-accent)] disabled:opacity-50"
                >
                  <Play className="w-3 h-3" />
                  <span>{runningJob === j.name ? "Running…" : "Run now"}</span>
                </button>
              </div>
            ))}
          </div>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold">Recent job runs</h2>
            <div className="border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface-raised)] overflow-x-auto">
              <table className="cv-ledger-table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Started</th>
                    <th>Summary / Error</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono-code font-semibold">{r.job_name}</td>
                      <td>
                        <span
                          className={`px-1.5 py-0.5 text-[11px] rounded-[3px] border ${
                            r.status === "ok"
                              ? "border-[var(--cv-gain)] bg-[var(--cv-gain-soft)] text-[var(--cv-gain)]"
                              : r.status === "failed"
                              ? "border-[var(--cv-error)] bg-[var(--cv-error-soft)] text-[var(--cv-error)]"
                              : "border-[var(--cv-rule)]"
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="font-mono-code text-[12px]">{r.started_at.slice(0, 19)}</td>
                      <td className="font-mono-code text-[11px] text-[var(--cv-ink-muted)] max-w-[360px] truncate">
                        {r.error || r.summary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
