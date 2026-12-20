import { X } from "lucide-react";
import React from "react";
import type { components } from "../../api/schema";
import type { OverviewNavigate } from "../../lib/overview";
import { maskInrText } from "../../lib/privacy";

type OverviewResponse = components["schemas"]["OverviewResponse"];

export const OverviewMarginNotes: React.FC<{
  data: OverviewResponse;
  privacy: boolean;
  onDismissNote: (noteKey: string, action: "dismiss" | "snooze") => void;
  onNavigate: OverviewNavigate;
}> = ({ data, privacy, onDismissNote, onNavigate }) => (
  <aside aria-label="Margin notes" className="xl:sticky xl:top-[68px]">
    <div className="flex items-baseline justify-between border-b border-[var(--cv-ink)] pb-1.5">
      <h2 className="font-mono-code text-[10px] font-semibold uppercase tracking-[0.13em] text-[var(--cv-ink-muted)]">
        Worth knowing
      </h2>
      <span className="font-mono-code text-[10px] text-[var(--cv-ink-muted)]">
        {data.risk_notes.length}
      </span>
    </div>

    {data.risk_notes.length === 0 ? (
      <p className="py-3 text-[12px] text-[var(--cv-ink-muted)] border-b border-[var(--cv-rule)]">
        Nothing needs attention in this scope.
      </p>
    ) : (
      data.risk_notes.map((note) => (
        <div
          key={note.note_key}
          className="py-3 border-b border-[var(--cv-rule)] space-y-1.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5">
              <span
                aria-hidden="true"
                className={`mt-1.5 w-1.5 h-1.5 shrink-0 ${
                  note.severity === "warning"
                    ? "bg-[var(--cv-warning)]"
                    : "bg-[var(--cv-accent)]"
                }`}
              />
              <h3 className="font-serif-display text-[15px] font-semibold leading-tight">
                {note.title}
              </h3>
            </div>
            <button
              type="button"
              title="Dismiss note"
              aria-label={`Dismiss ${note.title}`}
              onClick={() => onDismissNote(note.note_key, "dismiss")}
              className="text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] p-0.5"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          <p className="text-[12px] text-[var(--cv-ink-muted)] leading-snug">
            {privacy ? maskInrText(note.body) : note.body}
          </p>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (note.link_path.startsWith("/tax")) {
                  const m = note.link_path.match(/[?&]pan_id=([^&]+)/);
                  onNavigate("tax", { panId: m ? decodeURIComponent(m[1]) : undefined });
                } else if (note.link_path.startsWith("/reconcile")) {
                  onNavigate("reconcile");
                } else if (note.link_path.startsWith("/overlap")) {
                  onNavigate("overlap");
                } else if (note.link_path.startsWith("/inbox")) {
                  onNavigate("inbox");
                } else {
                  onNavigate("holdings");
                }
              }}
              className="text-[11px] font-semibold text-[var(--cv-accent)] hover:underline underline-offset-2"
            >
              {note.link_label} →
            </button>
            <button
              type="button"
              onClick={() => onDismissNote(note.note_key, "snooze")}
              className="text-[10px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] underline underline-offset-2"
            >
              Snooze 14d
            </button>
          </div>
        </div>
      ))
    )}
  </aside>
);
