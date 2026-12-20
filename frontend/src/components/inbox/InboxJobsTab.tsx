import { Play } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { jobScheduleText } from "../../lib/cron";
import { formatIst } from "../../lib/istDate";
import { JOB_LIST, type JobRunDto, type ScheduledJobDto } from "../../lib/inbox";
import type { InboxImportState } from "../../hooks/useInboxImport";
import { InboxErrorBanner } from "./InboxErrorBanner";

export const InboxJobsTab: React.FC<{
  s: InboxImportState;
  jobs: JobRunDto[];
  scheduledJobs: ScheduledJobDto[];
  sampleMode?: boolean;
  focusJob?: string | null;
  onNavigateSettings?: () => void;
  onRunJob: (jobName: string) => Promise<void>;
}> = ({
  s,
  jobs,
  scheduledJobs,
  sampleMode = false,
  focusJob = null,
  onNavigateSettings,
  onRunJob,
}) => {
  const { error, setError, runningJob, setRunningJob } = s;
  const scheduledByName = new Map(scheduledJobs.map((j) => [j.job_name, j]));
  const focusedJob = focusJob ? JOB_LIST.find((j) => j.name === focusJob) : undefined;
  const jobRefs = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    if (!focusJob) return;
    const el = jobRefs.current[focusJob];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [focusJob]);
  return (
    <div className="space-y-4">
      <InboxErrorBanner error={error} />
          <div className="cv-card p-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--cv-ink-muted)]">
            <span>
              Want to pause or customize recurring schedules? Configure cron timers live without
              restarting.
            </span>
            {onNavigateSettings && (
              <button
                type="button"
                onClick={onNavigateSettings}
                className="font-semibold text-[var(--cv-accent)] hover:underline"
              >
                Configure schedules in Settings →
              </button>
            )}
          </div>
          {focusedJob && (
            <div
              role="status"
              className="rounded-[2px] border border-[var(--cv-accent)]/50 bg-[var(--cv-accent-soft)] px-3 py-2 text-[12px] text-[var(--cv-ink)] leading-relaxed"
            >
              Run <strong className="font-semibold">{focusedJob.label}</strong> below to fix the
              item you opened.
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {JOB_LIST.map((j) => {
              const sched = scheduledByName.get(j.name);
              const schedule = j.onDemand
                ? "On demand"
                : sched
                ? jobScheduleText(sched.enabled, sched.cron)
                : "Schedule unavailable";
              return (
                <div
                  key={j.name}
                  ref={(el) => {
                    jobRefs.current[j.name] = el;
                  }}
                  data-job={j.name}
                  className={`cv-card p-4 flex flex-col justify-between gap-3 ${
                    focusJob === j.name
                      ? "border-[var(--cv-accent)] ring-2 ring-[var(--cv-accent)]/30"
                      : ""
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="font-semibold text-[13.5px]">{j.label}</div>
                      {focusJob === j.name && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-[2px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] text-[10.5px] font-semibold whitespace-nowrap">
                          Needed for this fix
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[var(--cv-ink-muted)] mt-0.5">
                      Schedule: {schedule} · Zero API cost
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={runningJob !== null || (sampleMode && j.name !== "backup")}
                      title={sampleMode && j.name !== "backup" ? "Not available with sample data" : undefined}
                      onClick={async () => {
                        setError(null);
                        setRunningJob(j.name);
                        try {
                          await onRunJob(j.name);
                        } catch (err) {
                          const message =
                            err instanceof Error ? err.message : `Job ${j.name} failed`;
                          setError(
                            message.toLowerCase().includes("already running")
                              ? "That sync is already running in the background. Wait for it to finish, then refresh."
                              : message
                          );
                        } finally {
                          setRunningJob(null);
                        }
                      }}
                      className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[2px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface)] text-[12px] font-semibold hover:border-[var(--cv-accent)] disabled:opacity-50"
                    >
                      <Play className="w-3 h-3" />
                      <span>{runningJob === j.name ? "Running…" : "Run now"}</span>
                    </button>
                    {sampleMode && j.name !== "backup" && (
                      <span className="text-[11px] text-[var(--cv-ink-muted)]">Not available with sample data</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold">Recent job runs</h2>
            {jobs.length === 0 ? (
              <div className="cv-card p-5 text-center text-[12.5px] text-[var(--cv-ink-muted)] leading-relaxed">
                No sync or backup runs yet. Use Run now above, or let the scheduler run them at the
                times set in Settings.
              </div>
            ) : (
            <div className="cv-card overflow-x-auto" tabIndex={0}>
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
                          className={`px-1.5 py-0.5 text-[11px] font-semibold rounded-[2px] border ${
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
                      <td className="font-mono-code text-[12px] whitespace-nowrap">
                        {formatIst(r.started_at, { seconds: true })}
                      </td>
                      <td className="font-mono-code text-[11px] text-[var(--cv-ink-muted)] max-w-[360px] truncate">
                        {r.error || r.summary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </section>
    </div>
  );
};
