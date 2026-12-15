# Interfaces

This doc covers the web API and SPA, the read-only stdio MCP server, and the CLI. All three call `chavanni.core`. Status: `planned`.

## Responsibilities

Owns: transport, request validation, and serialization.
Does not own: business logic, which lives in core. Interfaces never run SQL outside core functions.

## Interfaces and flows

**Web (`chavanni.web`)**

- FastAPI serves the built `frontend/` SPA at `/` (unknown paths fall back to `index.html`) and JSON/CSV at `/api/*`.
- Every route requires an authenticated session ([security.md](security.md)). The only exceptions are the minimal liveness endpoint `GET /api/health` (returns `{"status": "ok"}` only), login shell assets, and `/api/auth/*`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Minimal liveness check (`{"status": "ok"}`, no version/schema disclosure) |
| `GET /api/overview` | Net worth, allocation, TWR, XIRR, freshness chips, right-margin risk notes |
| `GET /api/holdings`, `GET /api/lots`, `GET /api/events` | Positions, open lots, and ledger events filtered by `pan`, bucket, and `as_of` |
| `GET /api/reconcile` | Statement closing balances vs computed holdings with deltas |
| `GET /api/gains?fy=2026-27&pan=` | Realized FIFO capital gains report (per PAN) |
| `GET /api/gains/schedule-112a.csv?fy=2026-27&pan=` | Schedule 112A CSV export (per PAN) |
| `GET /api/schedule-fa?year=2026&pan=` | Calendar-year Schedule FA + CSV export (M3) |
| `GET /api/analytics/look-through` | SEBI overlap matrix and effective stocks (M5) |
| `POST /api/imports/preview` | Upload statement; returns read-only `ImportPreview` (`+ New`, `= Dup`, `! Conflict`, PANs) |
| `POST /api/imports/commit` | Commit a previewed import with confirmed `owner_pan` mappings |
| `POST /api/imports/{id}/reverse` | Append `REVERSAL` events for an import batch (never deletes rows) |
| `POST /api/manual-events` | Manual assets, `OPENING_LOT`, valuations, reversals |
| `GET /api/jobs`, `POST /api/jobs/{job}/run` | `job_runs` status and manual trigger |
| `GET /api/proposals`, `POST /api/proposals/{id}/approve`, `.../reject` | AI corporate-action & unknown-statement proposal review (M6) |

**SPA (`frontend/`).** A Ledger Workbench built with React 19, Vite, Tailwind 4, shadcn/ui, TanStack Table (v9 or v8 per Spike 3), and ECharts 6.
- Matches the 6 unified left-rail destinations in [design-language.md](../design-language.md): `Overview`, `Holdings` (positions, lots, events), `Tax` (FY gains / 112A + CY Schedule FA), `Inbox` (uploads, job runs, M6 proposals), `Reconcile`, and `Overlap & Risk`.

**MCP (`chavanni.mcp`).** Uses `MCPServer` from `mcp` 2.3.0 over **stdio** with DB-enforced read-only access (per Spike 2). Streamable HTTP MCP is deferred past M1.

| Tool | Returns |
| --- | --- |
| `get_overview`, `get_holdings`, `get_lots`, `list_events` | Same data as the web API, with `as_of` and provenance |
| `get_reconcile_status`, `get_job_status` | Statement vs ledger deltas; feed freshness |
| `get_realized_gains`, `get_schedule_fa` | Per-PAN tax reports |
| `get_look_through` (M5) | Overlap and concentration |
| `simulate_ca_impact` (M6) | Dry-run before/after tax and lot impact; no writes |

**CLI (`chavanni.cli`)**

| Command | Purpose |
| --- | --- |
| `chavanni migrate` | Apply schema migrations |
| `chavanni web`, `chavanni mcp` | Start web server or stdio MCP server |
| `chavanni import <file> [--source] [--commit]` | Preview (default) or commit a statement |
| `chavanni run <job>` | Run a sync, backup, or `ai-extract` job |
| `chavanni secret set <name>` | Store an encrypted secret (read from prompt, never argv) |
| `chavanni auth bootstrap` | Issue one-time token for first passkey registration |

## Choices

- **Generate TypeScript types from FastAPI's OpenAPI with `openapi-typescript` at build time.** The repo `Check` script fails on type drift. We did not hand-write types, because they drift silently.
- **Ship stdio read-only MCP in M1 and defer HTTP MCP.** Stdio works immediately with local agents, stays offline when the web app is stopped, and needs no token-management surface in M1.
- **Run no long jobs inline in FastAPI.** Long syncs run via the job runner with `flock` locks and write progress to `job_runs`.
