# Chavanni

**Chavanni** is a local-first Indian stocks, mutual funds, SGB, and provident-fund portfolio & tax workbench built for an Indian household tracking investments across multiple PANs — with zero paid APIs, full offline privacy, and an immutable append-only SQLite WAL ledger.

## Features

- **Multi-PAN Indian Family Ledger (Append-Only SQLite WAL):** Tracks holdings across family PANs (`Family` or individual PAN scope) with `Decimal` arithmetic, immutable `ledger_events` (SQLite triggers block `UPDATE`/`DELETE`; corrections append `REVERSAL` events), and dated reference tables.
- **Two-Step Statement Import & Deduplication:** Upload password-protected **CAMS / KFintech CAS PDFs** and **NSDL / CDSL Demat CAS PDFs** (`casparser`, with automatic unlock from encrypted saved CAS passwords), **Zerodha Console Tradebook CSV/XLSX**, **CDSL Easi DPC9** files, or universal CSVs. Preview computes `+ New`, `= Duplicate`, `! Conflict`, and PAN routing before committing atomically.
- **Manual Transaction Entry & Instrument Autocomplete:** Record Buy, Sell, Dividend, Interest, Bonus, Split, EPF/PPF Deposit, or Transfer transactions with live instrument search autocomplete across NSE equities, AMFI mutual funds, SGBs, EPF, and PPF.
- **Statement Reconciliation:** Compares printed CAS and CDSL DPC9 closing unit balances against FIFO lot replay at each statement date (`✓ Matches` vs `▲`/`▼` mismatch).
- **Zero-Cost Bulk Auto-Updates (`systemd --user` timers):**
  - **AMFI `NAVAll.txt`** daily mutual fund NAVs & scheme categories (supports 2026 8-column and legacy 6-column formats).
  - **NSE UDiFF CM Bhavcopy** daily equity, ETF, and SGB EOD closes.
  - **Bulk Historical MF NAVs & 31-Jan-2018 FMVs** (`captn3m0/historical-mf-data` `.db.zst` + offline `casparser-isin`).
  - **Monthly MF Underlying Portfolios** (`captn3m0/india-mutual-funds-info` `.db.zst`).
  - **Nifty 50 Benchmark** comparison & online SQLite backups with `PRAGMA integrity_check`.
- **Indian Tax Engine, Dividends & Schedule 112A Export:** Per-PAN FIFO capital gains under FY 2026-27 rules (₹1.25 L Section 112A exemption across equity shares & equity MFs, 20% Section 111A STCG, 31-Jan-2018 grandfathering adjusted for post-2018 splits, Section 50AA debt MFs, SGB primary vs secondary exemption, EPF > ₹2.5 L taxable interest split), **Dividends & Interest income tracker** (monthly Apr–Mar FY chart, instrument breakdown, CSV export), **Schedule 112A CSV export**, and **Tax Harvesting** candidates.
- **Value Research Online (VRO)-Grade Portfolio Analytics:**
  - **TWR · portfolio** vs **Nifty 50** and **XIRR · your money** (refuses to annualise < 1 year, flags multi-root flows).
  - **Look-through Equity Exposure** combining direct NSE stocks + underlying MF holdings.
  - **SEBI Feb-2026 Pairwise MF Overlap Matrix** (`Σ min(wA, wB)`, excluding hedged equity) & **Effective Stocks (`1 / Σw²`)**.
  - **Sector & Market-Cap Breakdown**, **Direct vs Regular Plan Fee Audit**, and **Proactive Margin Risk/Tax Notes**.
- **Settings Screen, Security & Network AI Access (MCP):** Dedicated **Settings** UI covering MCP & Agents (endpoint URLs, Bearer tokens, client JSON snippets), Family & PANs (add/update PANs, reassign account PANs), Security & Passkeys (WebAuthn passkey registration, saved AES-256-GCM CAS passwords, 128-bit base32 recovery key), and System & Backups (staleness thresholds, manual data sync/backup). Includes both a **stdio MCP server** (`chavanni mcp`) and a **Bearer-token authenticated Streamable HTTP MCP server** mounted at `/mcp` (or standalone `chavanni mcp --http`) for AI agents on other machines.

## Quickstart

### 1. Install Dependencies & Initialize Database

```bash
uv sync --python 3.12
pnpm --dir frontend install
pnpm --dir frontend build

uv run chavanni migrate
```

### 2. Try Immediately with Realistic Demo Data (Optional)

```bash
uv run chavanni seed-demo
uv run chavanni auth bootstrap   # prints a 15-minute passkey registration token
CHAVANNI_COOKIE_SECURE=0 uv run chavanni web --host 127.0.0.1 --port 8765
```

Open `http://127.0.0.1:8765` (for local HTTP dev with `CHAVANNI_COOKIE_SECURE=0`; behind Caddy HTTPS keep the default `Secure` `__Host-` cookie).

## CLI Commands

| Command | Purpose |
| --- | --- |
| `chavanni migrate` | Apply SQLite migrations and enable WAL mode |
| `chavanni web [--host 127.0.0.1] [--port 8765]` | Start FastAPI server serving the Ledger Workbench SPA and `/mcp` Streamable HTTP MCP endpoint |
| `chavanni mcp [--http] [--host 0.0.0.0] [--port 8766]` | Start the DB-enforced read-only MCP server (stdio by default, or standalone Streamable HTTP with `--http`) |
| `chavanni mcp-token create <name> \| list \| revoke <id>` | Create, list, or revoke Bearer tokens for remote Streamable HTTP MCP clients |
| `chavanni import <file> [--password ...] [--pan ...] [--commit]` | Preview (default) or commit a CAS PDF / Zerodha / CDSL DPC9 / CSV file |
| `chavanni run <job>` | Run `sync-nav`, `sync-bhavcopy`, `sync-historical-nav`, `sync-mf-portfolios`, `sync-benchmark`, `sync-all`, or `backup` |
| `chavanni secret set <name>` / `list` | Store or list AES-256-GCM encrypted secrets |
| `chavanni auth bootstrap` | Issue a 15-minute one-time token for registering a WebAuthn passkey |
| `chavanni seed-demo` | Seed a realistic 2-PAN Indian family demo dataset |

## Auto-Updates & Internal HTTPS

Unit files and Caddy configuration live in `deploy/`:

- `deploy/systemd/chavanni-web.service`
- `deploy/systemd/chavanni-sync-nav.{service,timer}` (daily 23:30 IST)
- `deploy/systemd/chavanni-sync-bhavcopy.{service,timer}` (weekdays 19:00 IST)
- `deploy/systemd/chavanni-sync-mf-portfolios.{service,timer}` (monthly 15th)
- `deploy/systemd/chavanni-backup.{service,timer}` (daily 03:30 IST)
- `deploy/Caddyfile` (LAN HTTPS with Cloudflare DNS-01 TLS; no cloud traffic proxying)

### Docker Compose (2-Service: Web + Scheduler)

Run the workbench and scheduled sync/backup jobs (`supercronic` using `deploy/crontab`) as two lightweight containers sharing one built image, bind-mounted to `${HOME}/.local/share/chavanni` and `${HOME}/.config/chavanni`:

```bash
mkdir -p ~/.local/share/chavanni ~/.config/chavanni
cp .env.example .env
# Edit .env with your hostname (for rootless Docker/Podman bind mounts, set CHAVANNI_UID=0 and CHAVANNI_GID=0)
docker compose up -d --build
```

Register your first passkey and view logs:

```bash
docker compose exec web chavanni auth bootstrap
docker compose logs -f
```

## Development & Verification

Run the full check suite (ruff lint, pytest suite, OpenAPI TypeScript schema drift check, TypeScript typecheck, and Vite production build):

```bash
./scripts/check.sh
```

## License

MIT — see [LICENSE](LICENSE).

