import { RefreshCw } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "./api/schema";
import {
  HoldingDetailPanel,
  ManualEventPanel,
  type EventEditPayload,
} from "./components/holdings/HoldingsPanels";
import { AppShell, type NavTab, type ThemeMode } from "./components/shell/AppShell";
import { AuthScreen } from "./pages/AuthScreen";
import { HoldingsPage } from "./pages/HoldingsPage";
import { InboxPage } from "./pages/InboxPage";
import { OverlapRiskPage } from "./pages/OverlapRiskPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ReconcilePage } from "./pages/ReconcilePage";
import { SettingsPage } from "./pages/SettingsPage";
import { TaxPage } from "./pages/TaxPage";

type AuthStatusResponse = components["schemas"]["AuthStatusResponse"];
type MetaResponse = components["schemas"]["MetaResponse"];
type OverviewResponse = components["schemas"]["OverviewResponse"];
type HoldingDto = components["schemas"]["HoldingDto"];
type LotDto = components["schemas"]["LotDto"];
type RecentEventDto = components["schemas"]["RecentEventDto"];
type HoldingDetailResponse = components["schemas"]["HoldingDetailResponse"];
type GainsResponse = components["schemas"]["GainsResponse"];
type TaxHarvestResponse = components["schemas"]["TaxHarvestResponse"];
type ReconcileRowDto = components["schemas"]["ReconcileRowDto"];
type LookThroughResponse = components["schemas"]["LookThroughResponse"];
type ImportFileDto = components["schemas"]["ImportFileDto"];
type JobRunDto = components["schemas"]["JobRunDto"];
type ImportPreviewResponse = components["schemas"]["ImportPreviewResponse"];
type IncomeResponse = components["schemas"]["IncomeResponse"];
type SettingsSummaryResponse = components["schemas"]["SettingsSummaryResponse"];
type McpTokenDto = components["schemas"]["McpTokenDto"];
type McpTokenCreatedResponse = components["schemas"]["McpTokenCreatedResponse"];
type PasskeyDto = components["schemas"]["PasskeyDto"];

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) msg = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

const TAB_LOADING_LABELS: Record<NavTab, string> = {
  overview: "Loading portfolio & computing returns…",
  holdings: "Loading holdings, lots & transactions…",
  tax: "Computing capital gains & income schedules…",
  inbox: "Loading statement imports & sync jobs…",
  reconcile: "Comparing ledger balances against statements…",
  overlap: "Computing fund overlap & look-through exposure…",
  settings: "Loading settings & access configuration…",
};

const LoadingCard: React.FC<{ message: string }> = ({ message }) => (
  <div
    role="status"
    aria-live="polite"
    className="border border-[var(--cv-rule)] rounded-[6px] bg-[var(--cv-surface-raised)] p-8 flex flex-col items-center justify-center gap-3 text-center"
  >
    <RefreshCw className="w-5 h-5 text-[var(--cv-accent)] animate-spin" />
    <div className="text-[14px] font-semibold text-[var(--cv-ink)]">{message}</div>
    <div className="text-[12px] text-[var(--cv-ink-muted)]">
      Calculating directly from your local SQLite ledger.
    </div>
  </div>
);

export const App: React.FC = () => {
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null);
  const [tab, setTab] = useState<NavTab>(() => {
    const h = window.location.hash.replace("#", "").split("?")[0] as NavTab;
    return ["overview", "holdings", "tax", "inbox", "reconcile", "overlap", "settings"].includes(h)
      ? h
      : "overview";
  });
  const [selectedPan, setSelectedPan] = useState("");
  const [selectedBucket, setSelectedBucket] = useState("all");
  const [selectedPeriod, setSelectedPeriod] = useState("1Y");
  const [selectedFy, setSelectedFy] = useState("");
  const [selectedInstrumentId, setSelectedInstrumentId] = useState<number | null>(() => {
    const m = window.location.hash.match(/instrument=(\d+)/);
    return m ? Number(m[1]) : null;
  });
  const [manualPanelOpen, setManualPanelOpen] = useState(false);

  const [privacy, setPrivacy] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    return (localStorage.getItem("chavanni_theme") as ThemeMode) || "system";
  });
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");

  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [holdings, setHoldings] = useState<HoldingDto[]>([]);
  const [lots, setLots] = useState<LotDto[]>([]);
  const [events, setEvents] = useState<RecentEventDto[]>([]);
  const [holdingDetail, setHoldingDetail] = useState<HoldingDetailResponse | null>(null);
  const [gains, setGains] = useState<GainsResponse | null>(null);
  const [harvest, setHarvest] = useState<TaxHarvestResponse | null>(null);
  const [income, setIncome] = useState<IncomeResponse | null>(null);
  const [reconcileRows, setReconcileRows] = useState<ReconcileRowDto[]>([]);
  const [lookThrough, setLookThrough] = useState<LookThroughResponse | null>(null);
  const [imports, setImports] = useState<ImportFileDto[]>([]);
  const [jobs, setJobs] = useState<JobRunDto[]>([]);
  const [settingsSummary, setSettingsSummary] = useState<SettingsSummaryResponse | null>(null);
  const [mcpTokens, setMcpTokens] = useState<McpTokenDto[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyDto[]>([]);
  const [secretNames, setSecretNames] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [tabLoading, setTabLoading] = useState(false);
  const [dataEpoch, setDataEpoch] = useState(0);
  const [loadedTabs, setLoadedTabs] = useState<Partial<Record<NavTab, boolean>>>({});

  const epochRef = useRef(0);
  const metaEpochRef = useRef(-1);
  const metaRef = useRef<MetaResponse | null>(null);
  const tabKeyRef = useRef<Partial<Record<NavTab, string>>>({});
  const inflightTabPromiseRef = useRef<Map<string, Promise<void>>>(new Map());
  const activeLoadCountRef = useRef(0);

  // Sync URL hash for deep-linking right panel & screen
  useEffect(() => {
    const base = `#${tab}`;
    const nextHash =
      tab === "holdings" && selectedInstrumentId
        ? `${base}?instrument=${selectedInstrumentId}`
        : base;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, "", nextHash);
    }
  }, [tab, selectedInstrumentId]);

  // Apply light/dark/system theme
  useEffect(() => {
    localStorage.setItem("chavanni_theme", themeMode);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const target = themeMode === "system" ? (mq.matches ? "dark" : "light") : themeMode;
      document.documentElement.setAttribute("data-theme", target);
      setResolvedTheme(target);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [themeMode]);

  // Global keyboard shortcut: 'P' toggles privacy
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.key === "p" || e.key === "P") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA" &&
        document.activeElement?.tagName !== "SELECT"
      ) {
        setPrivacy((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const loadAuth = useCallback(async () => {
    try {
      const res = await apiJson<AuthStatusResponse>("/api/auth/status");
      setAuth(res);
    } catch {
      setBannerError("Cannot reach Chavanni server.");
    }
  }, []);

  useEffect(() => {
    loadAuth();
  }, [loadAuth]);

  const scopeQs = useCallback(() => {
    const p = new URLSearchParams();
    if (selectedPan) p.set("pan", selectedPan);
    if (selectedBucket && selectedBucket !== "all") p.set("bucket", selectedBucket);
    return p.toString();
  }, [selectedPan, selectedBucket]);

  const fetchForTab = useCallback(
    async (targetTab: NavTab, epoch: number, signal?: AbortSignal) => {
      if (!auth?.authenticated || auth.scope !== "full") return;
      const qs = scopeQs();
      const provisionalFy = selectedFy || metaRef.current?.current_fy || "";
      const provisionalSig = `${targetTab}|${epoch}|${qs}|${selectedPeriod}|${provisionalFy}`;
      if (
        metaEpochRef.current === epoch &&
        metaRef.current &&
        tabKeyRef.current[targetTab] ===
          (targetTab === "overview"
            ? `${epoch}|${qs}|${selectedPeriod}`
            : targetTab === "holdings" || targetTab === "overlap" || targetTab === "reconcile"
            ? `${epoch}|${qs}`
            : targetTab === "tax"
            ? `${epoch}|${qs}|${provisionalFy}`
            : `${epoch}`)
      ) {
        return;
      }

      const existingPromise = inflightTabPromiseRef.current.get(provisionalSig);
      if (existingPromise && !signal) {
        await existingPromise;
        return;
      }

      const run = async () => {
        setBannerError(null);
        activeLoadCountRef.current += 1;
        setTabLoading(true);
        const reqInit: RequestInit | undefined = signal ? { signal } : undefined;
        try {
          let m = metaRef.current;
          if (!m || metaEpochRef.current !== epoch) {
            m = await apiJson<MetaResponse>("/api/meta", reqInit);
            if (signal?.aborted) return;
            metaRef.current = m;
            metaEpochRef.current = epoch;
            setMeta(m);
          }

          const fyToUse = selectedFy || m.current_fy;
          if (!selectedFy) setSelectedFy(m.current_fy);

          const tabSig =
            targetTab === "overview"
              ? `${epoch}|${qs}|${selectedPeriod}`
              : targetTab === "holdings" || targetTab === "overlap" || targetTab === "reconcile"
              ? `${epoch}|${qs}`
              : targetTab === "tax"
              ? `${epoch}|${qs}|${fyToUse}`
              : `${epoch}`;

          if (tabKeyRef.current[targetTab] !== tabSig) {
            if (targetTab === "overview") {
              const ovQs = new URLSearchParams(qs);
              ovQs.set("period", selectedPeriod);
              const ov = await apiJson<OverviewResponse>(
                `/api/overview?${ovQs.toString()}`,
                reqInit
              );
              if (signal?.aborted) return;
              setOverview(ov);
            } else if (targetTab === "holdings") {
              const [hs, ltList, evList] = await Promise.all([
                apiJson<HoldingDto[]>(`/api/holdings?${qs}`, reqInit),
                apiJson<LotDto[]>(`/api/lots?${qs}`, reqInit),
                apiJson<RecentEventDto[]>(`/api/events?${qs}`, reqInit),
              ]);
              if (signal?.aborted) return;
              setHoldings(hs);
              setLots(ltList);
              setEvents(evList);
            } else if (targetTab === "tax") {
              const bucketQs =
                selectedBucket && selectedBucket !== "all"
                  ? `&bucket=${encodeURIComponent(selectedBucket)}`
                  : "";
              const incPromise = apiJson<IncomeResponse>(
                `/api/income?fy=${encodeURIComponent(fyToUse)}${
                  selectedPan ? `&pan=${encodeURIComponent(selectedPan)}` : ""
                }${bucketQs}`,
                reqInit
              );
              if (selectedPan && fyToUse) {
                const [incRes, gRes, hRes] = await Promise.all([
                  incPromise,
                  apiJson<GainsResponse>(
                    `/api/gains?fy=${encodeURIComponent(fyToUse)}&pan=${encodeURIComponent(
                      selectedPan
                    )}${bucketQs}`,
                    reqInit
                  ),
                  apiJson<TaxHarvestResponse>(
                    `/api/gains/harvest?fy=${encodeURIComponent(fyToUse)}&pan=${encodeURIComponent(
                      selectedPan
                    )}${bucketQs}`,
                    reqInit
                  ),
                ]);
                if (signal?.aborted) return;
                setIncome(incRes);
                setGains(gRes);
                setHarvest(hRes);
              } else {
                const incRes = await incPromise;
                if (signal?.aborted) return;
                setIncome(incRes);
                setGains(null);
                setHarvest(null);
              }
            } else if (targetTab === "inbox") {
              const [impList, jobList] = await Promise.all([
                apiJson<ImportFileDto[]>("/api/imports", reqInit),
                apiJson<JobRunDto[]>("/api/jobs", reqInit),
              ]);
              if (signal?.aborted) return;
              setImports(impList);
              setJobs(jobList);
            } else if (targetTab === "reconcile") {
              const rec = await apiJson<ReconcileRowDto[]>(
                `/api/reconcile${qs ? `?${qs}` : ""}`,
                reqInit
              );
              if (signal?.aborted) return;
              setReconcileRows(rec);
            } else if (targetTab === "overlap") {
              const ltRes = await apiJson<LookThroughResponse>(
                `/api/analytics/look-through?${qs}`,
                reqInit
              );
              if (signal?.aborted) return;
              setLookThrough(ltRes);
            } else if (targetTab === "settings") {
              const [setSum, tokList, pkList, secList, jobList] = await Promise.all([
                apiJson<SettingsSummaryResponse>("/api/settings/summary", reqInit),
                apiJson<McpTokenDto[]>("/api/settings/mcp-tokens", reqInit),
                apiJson<PasskeyDto[]>("/api/settings/passkeys", reqInit),
                apiJson<string[]>("/api/settings/secrets", reqInit),
                apiJson<JobRunDto[]>("/api/jobs", reqInit),
              ]);
              if (signal?.aborted) return;
              setSettingsSummary(setSum);
              setMcpTokens(tokList);
              setPasskeys(pkList);
              setSecretNames(secList);
              setJobs(jobList);
            }

            tabKeyRef.current[targetTab] = tabSig;
          }

          setLoadedTabs((prev) => (prev[targetTab] ? prev : { ...prev, [targetTab]: true }));
        } catch (err) {
          if ((err as { name?: string })?.name === "AbortError") return;
          setBannerError(err instanceof Error ? err.message : "Failed to load portfolio data");
        } finally {
          inflightTabPromiseRef.current.delete(provisionalSig);
          activeLoadCountRef.current = Math.max(0, activeLoadCountRef.current - 1);
          setTabLoading(activeLoadCountRef.current > 0);
        }
      };

      const p = run();
      inflightTabPromiseRef.current.set(provisionalSig, p);
      await p;
    },
    [auth, scopeQs, selectedPeriod, selectedPan, selectedFy]
  );

  const refreshData = useCallback(async () => {
    const nextEpoch = epochRef.current + 1;
    epochRef.current = nextEpoch;
    setDataEpoch(nextEpoch);
    await fetchForTab(tab, nextEpoch);
  }, [fetchForTab, tab]);

  useEffect(() => {
    const ac = new AbortController();
    fetchForTab(tab, dataEpoch, ac.signal);
    return () => ac.abort();
  }, [fetchForTab, tab, dataEpoch]);

  useEffect(() => {
    if (!auth?.authenticated || selectedInstrumentId === null) {
      setHoldingDetail(null);
      return;
    }
    const ac = new AbortController();
    const qs = selectedPan ? `?pan=${encodeURIComponent(selectedPan)}` : "";
    apiJson<HoldingDetailResponse>(`/api/holdings/${selectedInstrumentId}${qs}`, { signal: ac.signal })
      .then((res) => {
        if (!ac.signal.aborted) setHoldingDetail(res);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name !== "AbortError") setHoldingDetail(null);
      });
    return () => ac.abort();
  }, [auth, selectedInstrumentId, selectedPan, dataEpoch]);

  const handleEditEvent = useCallback(
    async (eventId: number, payload: EventEditPayload) => {
      await apiJson(`/api/events/${eventId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await refreshData();
    },
    [refreshData]
  );

  const handleDeleteEvent = useCallback(
    async (eventId: number) => {
      await apiJson(`/api/events/${eventId}`, { method: "DELETE" });
      await refreshData();
    },
    [refreshData]
  );

  const handleBulkDeleteEvents = useCallback(
    async (eventIds: number[]) => {
      await apiJson("/api/events/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_ids: eventIds }),
      });
      await refreshData();
    },
    [refreshData]
  );

  const handleRemoveInstrument = useCallback(
    async (instrumentId: number, ignoreFutureImports: boolean) => {
      await apiJson(`/api/instruments/${instrumentId}/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pan: selectedPan || null,
          ignore_future_imports: ignoreFutureImports,
          clear_snapshots: true,
        }),
      });
      if (selectedInstrumentId === instrumentId) {
        setSelectedInstrumentId(null);
      }
      await refreshData();
    },
    [refreshData, selectedInstrumentId, selectedPan]
  );

  if (auth === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--cv-surface)] text-[var(--cv-ink-muted)] text-[14px]">
        Loading Chavanni…
      </div>
    );
  }

  if (!auth.authenticated || auth.scope !== "full") {
    return (
      <AuthScreen
        hasPasskeys={auth.has_passkeys}
        rpId={auth.rp_id}
        scope={auth.scope}
        onAuthenticated={loadAuth}
      />
    );
  }

  const pans = meta?.pans || [];

  const activeRightPanel =
    tab === "holdings" && manualPanelOpen ? (
      <ManualEventPanel
        open={true}
        pans={pans}
        onClose={() => setManualPanelOpen(false)}
        onAddManualEvent={async (payload) => {
          await apiJson("/api/manual-events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          await refreshData();
        }}
      />
    ) : tab === "holdings" && holdingDetail !== null ? (
      <HoldingDetailPanel
        detail={holdingDetail}
        selectedPan={selectedPan}
        privacy={privacy}
        themeKey={resolvedTheme}
        onClose={() => setSelectedInstrumentId(null)}
        onAddCorporateAction={async (payload) => {
          await apiJson("/api/corporate-actions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          await refreshData();
        }}
        onEditEvent={handleEditEvent}
        onDeleteEvent={handleDeleteEvent}
        onRemoveInstrument={handleRemoveInstrument}
      />
    ) : undefined;

  return (
    <AppShell
      activeTab={tab}
      onSelectTab={(t) => {
        setTab(t);
        if (t !== "holdings") {
          setSelectedInstrumentId(null);
          setManualPanelOpen(false);
        }
      }}
      pans={pans}
      selectedPan={selectedPan}
      onSelectPan={setSelectedPan}
      selectedBucket={selectedBucket}
      onSelectBucket={setSelectedBucket}
      selectedPeriod={selectedPeriod}
      onSelectPeriod={setSelectedPeriod}
      privacy={privacy}
      onTogglePrivacy={() => setPrivacy((v) => !v)}
      themeMode={themeMode}
      onCycleTheme={() =>
        setThemeMode((m) => (m === "system" ? "light" : m === "light" ? "dark" : "system"))
      }
      onLogout={async () => {
        try {
          await fetch("/api/auth/logout", { method: "POST" });
        } finally {
          epochRef.current = 0;
          metaEpochRef.current = -1;
          metaRef.current = null;
          tabKeyRef.current = {};
          inflightTabPromiseRef.current.clear();
          activeLoadCountRef.current = 0;
          setDataEpoch(0);
          setLoadedTabs({});
          setTabLoading(false);
          setMeta(null);
          setOverview(null);
          setHoldings([]);
          setLots([]);
          setEvents([]);
          setHoldingDetail(null);
          setGains(null);
          setHarvest(null);
          setIncome(null);
          setReconcileRows([]);
          setLookThrough(null);
          setImports([]);
          setJobs([]);
          setSettingsSummary(null);
          setMcpTokens([]);
          setPasskeys([]);
          setSecretNames([]);
          setBannerError(null);
          await loadAuth();
        }
      }}
      loading={tabLoading}
      rightPanel={activeRightPanel}
    >
      {bannerError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-[4px] border border-[var(--cv-error)] bg-[var(--cv-error-soft)] text-[var(--cv-error)] text-[13px]"
        >
          {bannerError}
        </div>
      )}

      {!loadedTabs[tab] ? (
        <LoadingCard message={TAB_LOADING_LABELS[tab]} />
      ) : (
        <>
          {tab === "overview" && overview && (
            <OverviewPage
              data={overview}
              privacy={privacy}
              themeKey={resolvedTheme}
              syncing={syncing}
              onNavigate={(nextTab, extra) => {
                if (extra?.pan) setSelectedPan(extra.pan);
                if (extra?.instrumentId) setSelectedInstrumentId(extra.instrumentId);
                setTab(nextTab);
              }}
              onDismissNote={async (noteKey, action) => {
                try {
                  await apiJson(`/api/notes/${encodeURIComponent(noteKey)}/dismiss`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action, snooze_days: 14 }),
                  });
                  await refreshData();
                } catch (e) {
                  setBannerError(e instanceof Error ? e.message : "Failed to update note");
                }
              }}
              onSyncAll={async () => {
                setSyncing(true);
                setBannerError(null);
                try {
                  const res = await apiJson<{ summary?: { sync_benchmark?: { error?: string } } }>(
                    "/api/jobs/sync-all/run",
                    { method: "POST" }
                  );
                  await refreshData();
                  if (res?.summary?.sync_benchmark?.error) {
                    setBannerError(
                      `AMFI & NSE synced, but Nifty 50 benchmark failed: ${res.summary.sync_benchmark.error}`
                    );
                  }
                } catch (e) {
                  setBannerError(e instanceof Error ? e.message : "Sync failed");
                } finally {
                  setSyncing(false);
                }
              }}
            />
          )}

          {tab === "holdings" && (
            <HoldingsPage
              holdings={holdings}
              lots={lots}
              events={events}
              selectedPan={selectedPan}
              privacy={privacy}
              onSelectInstrument={(id) => {
                setManualPanelOpen(false);
                setSelectedInstrumentId(id);
              }}
              onOpenManualPanel={() => {
                setSelectedInstrumentId(null);
                setManualPanelOpen(true);
              }}
              onOpenInbox={() => {
                setSelectedInstrumentId(null);
                setManualPanelOpen(false);
                setTab("inbox");
              }}
              onEditEvent={handleEditEvent}
              onDeleteEvent={handleDeleteEvent}
              onBulkDeleteEvents={handleBulkDeleteEvents}
              onRemoveInstrument={handleRemoveInstrument}
            />
          )}

          {tab === "tax" && (
            <TaxPage
              pans={pans}
              selectedPan={selectedPan}
              onSelectPan={setSelectedPan}
              availableFys={meta?.available_fys || ["2026-27"]}
              selectedFy={selectedFy || meta?.current_fy || "2026-27"}
              onSelectFy={setSelectedFy}
              gains={gains}
              harvest={harvest}
              income={income}
              privacy={privacy}
              themeKey={resolvedTheme}
            />
          )}

          {tab === "inbox" && (
            <InboxPage
              imports={imports}
              jobs={jobs}
              pans={pans}
              accounts={meta?.accounts || []}
              privacy={privacy}
              onPreview={async (fd) =>
                apiJson<ImportPreviewResponse>("/api/imports/preview", {
                  method: "POST",
                  body: fd,
                })
              }
              onCommit={async (
                token,
                panConfirmations,
                includeConflicts,
                conflictResolutions,
                accountOverrides,
                skipRefresh
              ) => {
                const res = await apiJson<{
                  inserted_events: number;
                  skipped_duplicates: number;
                  inserted_snapshots: number;
                }>("/api/imports/commit", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    preview_token: token,
                    pan_confirmations: panConfirmations,
                    include_conflicts: includeConflicts,
                    conflict_resolutions: conflictResolutions,
                    account_overrides: accountOverrides,
                  }),
                });
                if (!skipRefresh) {
                  await refreshData();
                }
                return res;
              }}
              onBatchComplete={refreshData}
              onReverseImport={async (id) => {
                await apiJson(`/api/imports/${id}/reverse`, { method: "POST" });
                await refreshData();
              }}
              onRunJob={async (jobName) => {
                await apiJson(`/api/jobs/${encodeURIComponent(jobName)}/run`, { method: "POST" });
                await refreshData();
              }}
            />
          )}

          {tab === "reconcile" && (
            <ReconcilePage
              rows={reconcileRows}
              privacy={privacy}
              onFixOpeningLot={(row) => {
                setSelectedInstrumentId(row.instrument_id);
                setTab("holdings");
              }}
            />
          )}

          {tab === "overlap" && lookThrough && (
            <OverlapRiskPage data={lookThrough} privacy={privacy} themeKey={resolvedTheme} />
          )}

          {tab === "settings" && (
        <SettingsPage
          summary={settingsSummary}
          mcpTokens={mcpTokens}
          passkeys={passkeys}
          secretNames={secretNames}
          pans={pans}
          accounts={meta?.accounts || []}
          onUpdatePreferences={async (prefs) => {
            await apiJson("/api/settings/preferences", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ preferences: prefs }),
            });
            await refreshData();
          }}
          onCreateMcpToken={async (label) => {
            const res = await apiJson<McpTokenCreatedResponse>("/api/settings/mcp-tokens", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ label }),
            });
            await refreshData();
            return res;
          }}
          onRevokeMcpToken={async (id) => {
            await apiJson(`/api/settings/mcp-tokens/${id}`, { method: "DELETE" });
            await refreshData();
          }}
          onUpsertPan={async (pan, label, isPrimary) => {
            await apiJson("/api/settings/pans", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pan, label, is_primary: isPrimary }),
            });
            await refreshData();
          }}
          onReassignAccountPan={async (accountId, ownerPan) => {
            await apiJson(`/api/settings/accounts/${accountId}/reassign-pan`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ owner_pan: ownerPan }),
            });
            await refreshData();
          }}
          onDeletePasskey={async (id) => {
            await apiJson(`/api/settings/passkeys/${id}`, { method: "DELETE" });
            await refreshData();
          }}
          onSaveSecret={async (name, value) => {
            await apiJson("/api/settings/secrets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name, value }),
            });
            await refreshData();
          }}
          onDeleteSecret={async (name) => {
            await apiJson(`/api/settings/secrets/${encodeURIComponent(name)}`, {
              method: "DELETE",
            });
            await refreshData();
          }}
          onUpdateSchedule={async (jobName, enabled, cron) => {
            await apiJson(`/api/settings/schedules/${encodeURIComponent(jobName)}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ enabled, cron }),
            });
            await refreshData();
          }}
          onRunJob={async (jobName) => {
            await apiJson(`/api/jobs/${encodeURIComponent(jobName)}/run`, { method: "POST" });
            await refreshData();
          }}
          onRestoreIgnoredInstrument={async (instrumentId) => {
            await apiJson(`/api/settings/ignored-instruments/${instrumentId}`, {
              method: "DELETE",
            });
            await refreshData();
          }}
          onRunBackup={async () => {
            await apiJson("/api/jobs/backup/run", { method: "POST" });
            await refreshData();
          }}
          onResetNotes={async () => {
            await apiJson("/api/settings/notes/reset", { method: "POST" });
            await refreshData();
          }}
          onRefresh={refreshData}
        />
          )}
        </>
      )}
    </AppShell>
  );
};
