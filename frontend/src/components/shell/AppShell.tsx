import {
  ArrowLeftRight,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Inbox,
  Layers,
  LayoutDashboard,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  PieChart,
  RefreshCw,
  Settings,
  Sun,
} from "lucide-react";
import React, { useState } from "react";

export type NavTab =
  | "overview"
  | "holdings"
  | "tax"
  | "inbox"
  | "reconcile"
  | "overlap"
  | "settings";

export type ThemeMode = "system" | "light" | "dark";

export interface PanOption {
  pan: string;
  label: string;
}

export interface AppShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pans: PanOption[];
  selectedPan: string;
  onSelectPan: (pan: string) => void;
  selectedBucket: string;
  onSelectBucket: (bucket: string) => void;
  selectedPeriod: string;
  onSelectPeriod: (period: string) => void;
  privacy: boolean;
  onTogglePrivacy: () => void;
  themeMode: ThemeMode;
  onCycleTheme: () => void;
  onLogout: () => void;
  loading?: boolean;
  rightPanel?: React.ReactNode;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "holdings", label: "Holdings", icon: Layers },
  { id: "tax", label: "Tax", icon: FileSpreadsheet },
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "reconcile", label: "Reconcile", icon: ArrowLeftRight },
  { id: "overlap", label: "Overlap & Risk", icon: PieChart },
  { id: "settings", label: "Settings", icon: Settings },
];

const BUCKETS = [
  { id: "all", label: "All" },
  { id: "mutual_funds", label: "MFs" },
  { id: "stocks", label: "Stocks" },
  { id: "etfs", label: "ETFs" },
  { id: "fixed_gold", label: "Fixed/Gold" },
];

const PERIODS = ["1M", "6M", "1Y", "FY", "CY", "ALL"];

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  pans,
  selectedPan,
  onSelectPan,
  selectedBucket,
  onSelectBucket,
  selectedPeriod,
  onSelectPeriod,
  privacy,
  onTogglePrivacy,
  themeMode,
  onCycleTheme,
  onLogout,
  loading = false,
  rightPanel,
  children,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  const ThemeIcon =
    themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Monitor;

  return (
    <div className="min-h-screen flex bg-[var(--cv-surface)] text-[var(--cv-ink)]">
      {/* Desktop & Tablet Left Rail: 200px >=1280px, 56px 768..1279px */}
      <aside className="hidden md:flex md:flex-col md:w-[56px] xl:w-[200px] shrink-0 border-r border-[var(--cv-rule)] bg-[var(--cv-surface)] sticky top-0 h-screen">
        <div className="h-[48px] px-3 flex items-center gap-2 border-b border-[var(--cv-rule)]">
          <span className="w-6 h-6 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] flex items-center justify-center font-semibold text-[13px] shrink-0">
            ₹
          </span>
          <span className="hidden xl:inline font-semibold text-[15px] tracking-tight">
            Chavanni
          </span>
        </div>

        <nav className="flex-1 py-2 px-1.5 space-y-0.5" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[4px] text-[13px] transition-colors ${
                  active
                    ? "bg-[var(--cv-accent-soft)] text-[var(--cv-accent)] font-semibold"
                    : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] hover:bg-[var(--cv-surface-sunken)]"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="hidden xl:inline truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-2 border-t border-[var(--cv-rule)] text-[11px] text-[var(--cv-ink-muted)] hidden xl:block">
          <div>Local-first · SQLite WAL</div>
          <div className="mt-0.5">Shortcut: P privacy · / filter</div>
        </div>
      </aside>

      {/* Main Column + Optional Push Right Panel */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* 48px Top Scope Bar */}
        <header className="h-[48px] px-3 sm:px-5 border-b border-[var(--cv-rule)] bg-[var(--cv-surface-raised)] sticky top-0 relative z-20 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 overflow-x-auto">
            <span className="text-[12px] font-semibold text-[var(--cv-ink-muted)] hidden sm:inline">
              Scope:
            </span>
            <select
              aria-label="PAN scope"
              value={selectedPan}
              onChange={(e) => onSelectPan(e.target.value)}
              className="text-[13px] px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] text-[var(--cv-ink)]"
            >
              <option value="">Family (All PANs)</option>
              {pans.map((p) => (
                <option key={p.pan} value={p.pan}>
                  {p.label} · {p.pan.slice(-4)}
                </option>
              ))}
            </select>

            <span className="text-[var(--cv-ink-muted)] hidden sm:inline">▸</span>

            <div
              className="inline-flex items-center border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface)] p-0.5 shrink-0"
              role="group"
              aria-label="Asset type"
            >
              {BUCKETS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={selectedBucket === b.id}
                  onClick={() => onSelectBucket(b.id)}
                  className={`px-2 py-0.5 text-[12px] rounded-[3px] whitespace-nowrap ${
                    selectedBucket === b.id
                      ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                      : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <div
              className="hidden lg:inline-flex items-center border border-[var(--cv-rule)] rounded-[4px] bg-[var(--cv-surface)] p-0.5 ml-1"
              role="group"
              aria-label="Period"
            >
              {PERIODS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSelectPeriod(p)}
                  className={`px-2 py-0.5 text-[12px] rounded-[3px] ${
                    selectedPeriod === p
                      ? "bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold"
                      : "text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {loading && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] border border-[var(--cv-accent)] bg-[var(--cv-accent-soft)] text-[var(--cv-accent)] text-[11px] font-semibold"
              >
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span className="hidden sm:inline">Updating…</span>
              </span>
            )}
            <button
              type="button"
              onClick={onTogglePrivacy}
              title="Toggle privacy masking (shortcut: P)"
              aria-pressed={privacy}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[12px] ${
                privacy
                  ? "border-[var(--cv-accent)] bg-[var(--cv-accent-soft)] text-[var(--cv-accent)] font-semibold"
                  : "border-[var(--cv-rule)] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
              }`}
            >
              {privacy ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{privacy ? "Masked" : "Privacy"}</span>
            </button>

            <button
              type="button"
              onClick={onCycleTheme}
              title={`Theme: ${themeMode}`}
              aria-label={`Theme: ${themeMode}`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] text-[12px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
            >
              <ThemeIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline capitalize">{themeMode}</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] border border-[var(--cv-rule)] text-[12px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
          {loading && (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--cv-accent)] animate-pulse"
            />
          )}
        </header>

        <div className="flex-1 flex min-w-0">
          <main className="flex-1 min-w-0 p-4 sm:p-6 pb-20 md:pb-6">{children}</main>
          {rightPanel}
        </div>
      </div>

      {/* Mobile Bottom Tab Bar (<768px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-20 bg-[var(--cv-surface-raised)] border-t border-[var(--cv-rule-strong)] flex items-center justify-around h-14 px-1"
      >
        {NAV_ITEMS.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMoreOpen(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] ${
                active ? "text-[var(--cv-accent)] font-semibold" : "text-[var(--cv-ink-muted)]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <div className="relative">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] ${
              activeTab === "reconcile" ||
              activeTab === "overlap" ||
              activeTab === "settings"
                ? "text-[var(--cv-accent)] font-semibold"
                : "text-[var(--cv-ink-muted)]"
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
            <span>More</span>
          </button>
          {moreOpen && (
            <div className="absolute bottom-14 right-0 w-44 rounded-[6px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-raised)] shadow-[var(--cv-shadow-raised)] p-1">
              {NAV_ITEMS.slice(4).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMoreOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-[13px] rounded-[4px] hover:bg-[var(--cv-surface-sunken)]"
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </nav>
    </div>
  );
};
