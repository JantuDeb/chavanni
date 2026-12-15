import React, { useEffect } from "react";
import { X } from "lucide-react";

export interface RightPanelProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const RightPanel: React.FC<RightPanelProps> = ({
  open,
  title,
  subtitle,
  onClose,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <aside
      aria-label={title}
      className="cv-panel-slide fixed top-[48px] bottom-0 right-0 z-30 w-full sm:w-[440px] min-[1440px]:sticky min-[1440px]:top-[48px] min-[1440px]:h-[calc(100vh-48px)] min-[1440px]:z-auto min-[1440px]:shrink-0 bg-[var(--cv-surface-raised)] border-l border-[var(--cv-rule-strong)] shadow-[var(--cv-shadow-raised)] flex flex-col"
    >
      <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-[var(--cv-rule)] shrink-0">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold leading-snug text-[var(--cv-ink)] truncate">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[12px] text-[var(--cv-ink-muted)] mt-0.5 truncate">
              {subtitle}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          className="p-1.5 rounded-[4px] border border-[var(--cv-rule)] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">{children}</div>
    </aside>
  );
};
