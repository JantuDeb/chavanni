# Chavanni

Chavanni is a local-first Linux portfolio web app for an Indian family tracking investments across multiple Permanent Account Numbers (PANs).

## Problem

An Indian household managing investments across multiple family PANs has no clean, private tool to track everything in one place. Today, the owner tracks Indian mutual funds in Value Research Online (VRO). VRO locks data inside its platform with no clean export, requires manual entry, and double-counts re-uploaded Consolidated Account Statements (CAS). VRO also omits US equities, provident funds, and custom assets, puts analytics behind paywalls, and offers no Model Context Protocol (MCP) access.

For example, before filing Indian tax returns, the owner downloads fresh CAMS and KFintech CAS PDFs for two family members. Uploading the new statement into VRO creates duplicate mutual fund entries instead of reconciling against prior history. The owner must then maintain separate spreadsheets for Zerodha shares, E*TRADE Restricted Stock Units (RSUs), Sovereign Gold Bonds (SGBs), and custom assets. Employees' Provident Fund (EPF) and Public Provident Fund (PPF) balances sit outside VRO too. Preparing per-PAN Schedule 112A capital gains, US Schedule FA holdings, and portfolio overlap becomes slow, manual, and error-prone.

## Vision

The owner opens Chavanni over internal home HTTPS from a Linux desktop or phone and signs in with a WebAuthn passkey. The Ledger Workbench opens with a plain-sentence Overview summarizing total family net worth, allocation, and recent changes. Right-margin notes surface timely risk and tax alerts, such as stale statements, concentration drift, or approaching per-PAN tax limits.

Next, the owner drops a fresh CAS PDF, a Zerodha file, and an E*TRADE or Charles Schwab statement onto the Inbox screen. Chavanni detects each format, confirms the target PAN, and shows a side-by-side deduplication diff preview (`+ New`, `= Duplicate`, `! Conflict`) before writing any data. After commit, the Reconcile view checks computed holdings against statement closing balances so missing transactions stand out immediately.

Holdings screens show clearly labelled Time-Weighted Return (TWR) and Extended Internal Rate of Return (XIRR) for each PAN or the whole family. At tax time, Chavanni produces deterministic First-In, First-Out (FIFO) worksheets: Schedule 112A CSVs, foreign Schedule FA tables, and Form 44 credit summaries. For unknown statements or rare corporate actions, a propose-only AI assistant uses a local model and Exa search behind deterministic dry-run approval gates. Meanwhile, the owner's AI agents query the live family portfolio safely through a read-only MCP server without exposing data to the cloud.

## Goals

What the first useful version (M1) lets a person do:

- A person can upload password-protected CAMS or KFintech CAS files, confirm per-PAN routing, and approve a deduplication diff preview before saving.
- A person can sync bulk daily and historical Association of Mutual Funds in India (AMFI) Net Asset Values (NAVs) and view family or per-PAN holdings.
- A person can inspect clearly labelled XIRR and TWR returns alongside a Reconcile screen that flags unit mismatches against CAS closing balances.
- A person can compute lot-level FIFO capital gains (FY 2026-27 rules, ₹1.25L per-PAN cap, 31-Jan-2018 grandfathering) and export a Schedule 112A CSV.
- A person can sign in over internal HTTPS with a WebAuthn passkey or recovery key and query data locally through a read-only stdio MCP server.

### Later milestones (`planned`)

- **M2 — Indian stocks and ETFs (`planned`):** A person can import Zerodha and CDSL Easi DPC9 files, sync bulk NSE End-of-Day (EOD) prices, track split/bonus lots, and reconcile demat balances.
- **M3 — Foreign equities (`planned`):** A person can track E*TRADE and Charles Schwab stocks, ETFs, RSUs, and Employee Stock Purchase Plans (ESPPs) with US EOD prices. Chavanni applies SBI Telegraphic Transfer Buying Rate (TTBR) rules to produce 24-month Long-Term Capital Gains (LTCG) and Jan–Dec Schedule FA peak/closing tables, plus Form 44 Foreign Tax Credit (FTC) worksheets, ₹1L CA-certificate watches, and US $60k estate tax flags.
- **M4 — SGB, EPF, PPF, and custom assets (`planned`):** A person can track SGBs with primary-versus-secondary exemption rules, EPF with taxable-interest splits above ₹2.5L/year, PPF, and custom manual assets.
- **M5 — Deep analytics and risk rules (`planned`):** A person can inspect SEBI Feb-2026 look-through overlap, effective stock counts, benchmark comparisons, and proactive alerts for concentration, drift, tax harvesting, and stale data.
- **M6 — Propose-only AI and filing assistant (`planned`):** A person can extract unknown statements and look up rare corporate-action filings using the local LLM and Exa behind deterministic dry-run approval gates, while using external AI agents over MCP for interactive Q&A.

## Non-goals

- We do not fetch Gmail emails, connect broker OAuth, or scrape broker portals, because manual file uploads keep credentials private and imports explicit.
- We do not execute trades, place orders, or stream live intraday ticks, because Chavanni is an EOD portfolio tracking and tax workbench.
- We do not file Indian tax returns or give legal tax advice, because Chavanni produces deterministic worksheets for the owner and a Chartered Accountant.
- We do not build public hosting, multi-tenant SaaS, or a native mobile app, because internal home HTTPS with a responsive web UI fits one household.
- We do not track futures, options, intraday speculation, or cryptocurrency, because the family portfolio holds long-term equity, debt, gold, and provident assets.

## Constraints

- **Platform and language:** Chavanni runs as a local-first Linux server using a Python core (`chavanni.core`), FastAPI, and SQLite in Write-Ahead Logging (WAL) mode. The UI is a static-built React, Vite, Tailwind, and shadcn single-page app (`frontend/`) where Node is build-time only. Background syncs run via `systemd --user` timers.
- **Cost:** The core stack uses free, open-source software. The owner already provides an Exa API key and a local OpenAI-compatible model server at `ai.ganglion.shaanlab.com`. A free personal Tiingo API key is allowed for US EOD equity prices. `opencode-go` via `pi` is allowed only for dummy-data testing.
- **Privacy and data:** All portfolio data stays in one local SQLite WAL database on a disk-encrypted Linux machine. Chavanni encrypts secrets (CAS passwords, Exa/Tiingo keys) using a `0600` local master keyfile (`~/.config/chavanni/master.key`, optional `systemd-creds`, no KDE keyring). Price sync prefers bulk feeds so third parties do not learn family holdings. Every HTTP route (except minimal liveness `/api/health`, login shell, and `/api/auth/*`) requires WebAuthn passkey authentication behind internal Caddy HTTPS (DNS-01 TLS, not cloud-proxied), with a recovery key fallback. The MCP server uses DB-enforced read-only SQLite access.
- **Appetite:** Chavanni is a long-lived, solo-maintained family tool built incrementally across six milestones using cohesive, chunky vertical slices.

## Prior art

| Project | What it does well | Why it is not enough for us |
| --- | --- | --- |
| Value Research Online (VRO) | Tracks Indian mutual funds in a hosted web app. | Locks data in with no clean export, needs manual entry, double-counts CAS uploads, lacks US/PF tracking, paywalls analytics, and has no MCP. |
| folioman | Open-source tracker for Indian mutual funds. | Uses AGPL licensing and tracks mutual funds only. |
| networthy | MIT-licensed open-source tracker. | Very early stage; lacks Indian tax computation and import deduplication. |
| Ghostfolio | Self-hosted web portfolio tracker. | Lacks a cash ledger and shows misleading Return on Average Investment (ROAI). |
| Portfolio Performance | Local-first portfolio tracker with mature analytics. | Desktop-only app limited to FIFO-only lot handling, without a web workbench or Indian multi-PAN tax engine. |
| Wealthfolio | Local-first Rust and SQLite app with a good lot model. | Relies on paid broker sync and lacks Indian multi-PAN CAS and tax worksheets. |
| Artos | Mobile tracker built for Indian retail portfolios. | Closed-source Android-only app; cannot run as a local Linux web app. |
| Kuvera / INDmoney / Tickertape | Convenience tracking and retail analytics for Indian investors. | Cloud-hosted platforms requiring PAN, OTP, or email access, with paywalled overlap analytics. |

## Open questions

The single list of unresolved project questions.

| Question | How we answer it (spike, owner, milestone) | What waits on it |
| --- | --- | --- |
| Can `casparser` 1.5.0 extract per-folio PANs, closing balances, joint-folio holders, and switch/merger/segregation/stamp-duty/STT rows, and does pure-Python `Decimal` replay over 50k events finish <1s with `₹0.00` drift? | Spike 1 (before M1) | M1 schema, CAS parser, and caching decision |
| How does DB-enforced read-only SQLite WAL access behave for `mcp` 2.3.0 (`MCPServer`) on cold WAL starts (missing `-shm`), live checkpoints, and writers starting after readers? | Spike 2 (before M1) | Setup issue and M1 stdio MCP server |
| Which bulk, zero-leak sources supply M1 historical NAVs (for TWR), 31-Jan-2018 grandfathering NAVs, and dated `scheme_classification`, and does the React 19 / TanStack Table / ECharts 6 / self-hosted font stack meet our theme, privacy, and glyph requirements? | Spike 3 (before M1) | M1 TWR/tax reference feeds and Ledger Workbench UI |
| What permanent internal hostname (WebAuthn RP ID) will Caddy serve, is Cloudflare used for DNS-01 TLS only (never proxying traffic), and does `systemd --user` support `systemd-creds` (v256+)? | Owner check before M1 auth & secrets | M1 passkey auth, Caddy config, and secret key loading |
| Where do off-machine encrypted backups and the `master.key` backup live, and what staleness thresholds apply per statement source? | Owner decision during M1 | M1 backup job and freshness chips |
| What are the verified statutory section/rule numbers and dates under Income-tax Act 2025 / Rules 2026 (Section 50AA hybrid cutoff, Rule 206 perquisite TTBR date, Rule 9D EPF split, SGB `s.70(1)(x)`, Form 44)? | Owner / CA check against statute before M1 & M3/M4 tax exports | M1 hybrid tax rules, M3 US tax, M4 SGB/EPF tax |
| M2 ingestion details: Zerodha tradebook vs CDSL DPC9 primary source, and DuckDB `httpfs` vs local Parquet download for TejHQ? | M2 planning / spike | M2 Indian stocks & corporate actions |
| M3 foreign details: US lot policy per account (FIFO vs specific-lot), canonical SBI TTBR CSV repo & max step-back days, and Schwab EAC vs main CSV dedup keys? | Owner + M3 planning | M3 foreign equities & Schedule FA |
| M4 fixed-income details: SGB issue/coupon-date source (for stripping accrued interest) and exact owner EPF/PPF bank passbook formats? | M4 planning | M4 SGB, EPF, and PPF |
| M5 analytics details: month-alignment rule when two schemes' disclosures differ, hedged-equity flag in `portfolio.db` / Charlie API, and Charlie API caching terms? | M5 planning | M5 look-through overlap & risk notes |
| M6 AI & future access details: model & JSON-schema capability on `ai.ganglion.shaanlab.com`, allowlisted exchange-filing hosts, whether Streamable HTTP MCP or an in-app chat drawer is needed, and whether a spouse login is needed later? | Owner + M6 planning | M6 AI assist & optional HTTP MCP |
