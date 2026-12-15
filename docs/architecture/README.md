# Architecture

Chavanni is a self-hosted portfolio and Indian-tax ledger for one owner on one Linux machine. It runs as several small Python processes. All processes share one library, `chavanni.core`, and one SQLite database in WAL mode (write-ahead logging, which lets readers work while one writer writes). This shape keeps the MCP server and the scheduled jobs working when the web server is down, and it keeps all money logic in one tested place. All parts are `planned`; no code exists yet.

## Context

```mermaid
flowchart LR
  owner[Owner in browser] -->|LAN HTTPS + passkey| caddy[Caddy, Cloudflare DNS-01 TLS]
  caddy --> web[chavanni.web]
  ai[AI client] -->|stdio| mcp[chavanni.mcp]
  timers[systemd --user timers] --> cli[chavanni.cli]
  web & mcp & cli --> core[chavanni.core]
  core --> db[(SQLite WAL file)]
  cli --> feeds[AMFI, historical NAVs, NSE, Tiingo, FX, TejHQ, MF portfolios]
  cli --> llm[Local LLM + Exa, M6]
```

## Parts

| Part | What it does | Technology | Status | Doc |
| --- | --- | --- | --- | --- |
| Runtime | Processes, repo layout, DB access rules, jobs, backups | Python 3.12+, `uv`, `systemd --user` | planned | [runtime.md](runtime.md) |
| Data | Append-only ledger, snapshots, dated reference tables | SQLite (stdlib `sqlite3`), DuckDB `:memory:` for Parquet | planned | [data.md](data.md) |
| Ingestion | Preview/commit statement parsers and bulk price/NAV/FX feeds | `casparser`, `httpx`, `openpyxl`, DuckDB | planned | [ingestion.md](ingestion.md) |
| Tax and analytics | Lots, reconciliation, TWR/XIRR, gains, Schedule FA, look-through, risk notes | `chavanni.core` (pure Python) | planned | [tax-and-analytics.md](tax-and-analytics.md) |
| Interfaces | Web API + SPA, read-only stdio MCP server, CLI | FastAPI, React 19, `mcp` 2.3.0, argparse | planned | [interfaces.md](interfaces.md) |
| Security | Passkey auth, encrypted secrets, untrusted input | `webauthn`, `cryptography` | planned | [security.md](security.md) |
| AI assist (M6) | Proposes unknown-statement extractions and rare corporate actions; never applies them | OpenAI-compatible local LLM, `exa-py` | planned | [ai-assist.md](ai-assist.md) |

Each milestone (M1 mutual funds → M6 AI assist) adds parsers, tables, and screens to these parts.

## Choices

- **One shared core, several small processes, one SQLite WAL file.** Each process stays thin, and a crash in one process does not stop the others. We did not use one FastAPI process for everything, because MCP over stdio and the jobs would then depend on web uptime.
- **An append-only event ledger is the only fact store.** Holdings, lots, and gains are computed from events, so a rule fix recomputes all history correctly. We did not use a mutable holdings table, because it loses the audit trail.
- **Reference data is dated and never overwritten.** A tax report for any past date gives the same answer again. We did not keep "latest value only" tables, because old reports would then change silently.
- **A passkey is required on every HTTP route except minimal liveness and login endpoints.** Caddy forwards from loopback, so a loopback exemption would expose everything. We did not trust the local network, for the same reason.
- **Secrets are encrypted with a local 0600 keyfile.** This works the same in FastAPI, the CLI, and `systemd --user` timers. We did not use the OS keyring, because it is unreliable on Linux/KDE and missing in timer sessions.
- **The AI proposes and the owner approves.** Model output never writes ledger events directly. We did not auto-apply validated proposals, because one wrong ratio corrupts cost basis for years.

## Unknowns

Open technical and owner questions live in "Open questions" in [vision.md](../vision.md), each linked to its spike or milestone.
