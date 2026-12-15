# Runtime and operations

This doc covers processes, repo layout, database access, scheduled jobs, configuration, and backups. Status: `planned`.

## Responsibilities

Owns: entry points, DB connection rules, migrations, job scheduling and status, backups.
Does not own: money logic ([tax-and-analytics.md](tax-and-analytics.md)) or parsing ([ingestion.md](ingestion.md)).

## Interfaces and flows

| Process | Command | DB mode | Started by |
| --- | --- | --- | --- |
| Web server | `chavanni web` (uvicorn on `127.0.0.1`) | read-write | `chavanni-web.service` (`systemd --user`) |
| MCP, stdio | `chavanni mcp` | DB-enforced read-only (per Spike 2) | the AI client |
| Jobs | `chavanni run <job>` | read-write | `chavanni-<job>.timer` or the owner |

Streamable HTTP MCP (`chavanni mcp --http`) is deferred past M1 until an HTTP-only client needs it.

**Repo layout**

```text
pyproject.toml              # one uv project, one package, console script `chavanni`
src/chavanni/core/          # db/ (connect, migrate, migrations/*.sql), ledger/, ingest/, feeds/,
                            # tax/, analytics/, jobs.py, secrets.py, ai/ (M6)
src/chavanni/web/           # app.py, auth.py, api/, static/ (built SPA, not committed)
src/chavanni/mcp/           # server.py
src/chavanni/cli/           # main.py (argparse)
frontend/                   # Vite + React 19 app; Node is used only at build time
deploy/systemd/             # *.service, *.timer
tests/
```

**Database access rules**

1. The DB lives at `~/.local/share/chavanni/chavanni.db`; `CHAVANNI_DATA_DIR` overrides the folder.
2. Every connection sets `foreign_keys=ON` and `busy_timeout=5000`.
3. Every write uses `BEGIN IMMEDIATE`. One import commit or one sync is one transaction.
4. Read-only connections use the DB-enforced read-only WAL pattern verified in Spike 2 (`PRAGMA query_only=ON` plus verified URI mode).
5. `chavanni migrate` applies numbered SQL files and tracks progress in `PRAGMA user_version`. It also sets `journal_mode=WAL`.
6. A process refuses to start if `user_version` is not the version its code expects.
7. FastAPI handlers are sync `def` functions (they run in a thread pool), with one connection per request.

**Jobs**

- A job is a function registered in `chavanni.core.jobs`. `chavanni run <job>` runs it.
- A run inserts a `job_runs` row (`running`), then sets it to `ok` or `failed` with a summary and the error text.
- A run takes `fcntl.flock` on `locks/<job>.lock`, so a manual run and a timer run never overlap.
- No automatic retries. A failed run stays `failed`; the next timer run tries again.
- Timers use `Persistent=true` so runs missed while the machine was off still happen.

| Job | Default schedule (IST) | Milestone |
| --- | --- | --- |
| `sync-nav` (AMFI daily + bulk historical seed) | daily 23:30 | M1 |
| `backup` | daily 03:30 | M1 |
| `sync-bhavcopy` (NSE) | weekdays 19:00 | M2 |
| `sync-us-prices`, `sync-fx` | daily 07:00 | M3 |
| `sync-mf-portfolios` | monthly | M5 |
| `ai-extract` | weekly or on demand | M6 |

**Configuration and backups**

- Non-secret settings go in `~/.config/chavanni/config.toml`, read with stdlib `tomllib`. Secrets never go there ([security.md](security.md)).
- `chavanni backup` uses `sqlite3.Connection.backup()` and then runs `PRAGMA integrity_check` on the copy. It keeps 14 daily and 12 monthly copies in `backups/`.
- Backups hold encrypted secrets only. The owner stores `master.key` separately.

**Dependencies** (planned; licenses marked `verify` are confirmed in spikes before install)

| Library | Use | License |
| --- | --- | --- |
| `fastapi`, `pydantic`, `uvicorn` | web API | MIT, MIT, BSD-3 |
| `mcp` 2.3.0 | stdio MCP server | MIT |
| `httpx` | all outbound HTTP | BSD-3 |
| `cryptography`, `webauthn` | secrets, passkeys | Apache-2.0/BSD-3, BSD-3 |
| `casparser` 1.5.0, `casparser-isin` | CAS parsing, offline ISIN map | MIT, verify in Spike 1 |
| `openpyxl`, `zstandard`, `duckdb` (M2–M5) | XLSX, `.zst`, Parquet | MIT, BSD-3, MIT |
| `openai`, `exa-py` (M6) | local LLM client, search | Apache-2.0, MIT (verify before M6) |
| Frontend: React 19, Vite, Tailwind 4, shadcn/ui, TanStack Table (v9 or v8 per Spike 3), ECharts 6, `openapi-typescript` | SPA | MIT; ECharts Apache-2.0 |

## Choices

- **Use stdlib `sqlite3` with plain SQL.** The schema is small and append-only, and read-only WAL tuning stays explicit. We did not use SQLAlchemy/Alembic, because they add a layer without a second real need.
- **Use stdlib `argparse` for the CLI.** It is enough for about ten subcommands. We did not use Typer/Click, because they add a dependency for little gain.
- **Use `systemd --user` timers for scheduling.** They catch up on missed runs and keep logs in the journal. We did not use an in-process scheduler, because it stops when the web server stops.
