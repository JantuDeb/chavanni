# Ingestion

This doc covers two-step preview/commit statement imports and bulk price, NAV, FX, and portfolio feeds from M1 to M5. Status: `planned`.

## Responsibilities

Owns: turning files and feed responses into candidate events, snapshots, or reference rows; dedup and conflict detection; and atomic commits.
Does not own: tax math ([tax-and-analytics.md](tax-and-analytics.md)) or AI proposal discovery ([ai-assist.md](ai-assist.md)).

## Interfaces and flows

```mermaid
flowchart LR
  f[Statement file] --> s[Store raw bytes by sha256 in imports/]
  s --> p["parse(bytes) - pure"]
  p --> pre["preview_import: route PANs, dedup, flag conflicts"]
  pre --> rev{Owner reviews diff & confirms PANs}
  rev -- commit --> w["BEGIN IMMEDIATE: commit_import (events + snapshots + coverage)"]
```

```python
def parse(data: bytes, *, password: str | None) -> ParsedStatement: ...
# ParsedStatement: source_kind, parser_version, accounts, events, snapshots, coverage, warnings

def preview_import(conn, path: Path, *, source_kind: str | None = None, force_reparse: bool = False) -> ImportPreview: ...
# ImportPreview: file_sha256, parser_version, unconfirmed_accounts, new_events, duplicate_events,
#                conflict_events, snapshots, warnings (pure read-only; writes nothing to DB)

def commit_import(conn, preview: ImportPreview, *, pan_confirmations: Mapping[str, str]) -> ImportResult: ...
# Atomic BEGIN IMMEDIATE write. Re-importing the same (sha256, parser_version) without force_reparse is a no-op.

def sync_<feed>(conn, http: httpx.Client, as_of: date) -> SyncResult: ...
```

**Statements**

| M | Source | Format | Tool | Notes |
| --- | --- | --- | --- | --- |
| M1 | CAMS/KFintech CAS | password PDF | `casparser` 1.5.0 + `casparser-isin` | Extracts events, closing unit snapshots, switches, mergers, segregations, stamp duty, STT (verified in Spike 1). |
| M2 | Zerodha Console tradebook | CSV/XLSX | `csv`, `openpyxl` | Trade-level `BUY`/`SELL`. |
| M2 | CDSL Easi DPC9 | positional, line-typed text | custom parser | Holdings + transfers; reconciles against tradebook. |
| M3 | E*TRADE | CSV/XLSX | `csv`, `openpyxl` | Uses `Adjusted Cost Basis` for RSU sales. |
| M3 | Schwab brokerage + EAC | CSV, 2 EAC layouts | `csv` | Detects layout from header; dedups EAC vests against main CSV. |
| M4 | EPF passbook | PDF | PDF text parser (verify tool in M4) | Tracks employee contributions above ₹2.5L/year separately. |
| M4 | PPF passbook | bank export | to decide in M4 | EEE tax treatment. |
| M4 | Manual assets | web form | — | `VALUATION` and `OPENING_LOT` events. |

**Feeds (bulk-first to protect holdings privacy)**

| M | Feed | Writes | Notes |
| --- | --- | --- | --- |
| M1 | AMFI `NAVAll.txt` | `prices` | Follow 302 redirect; semicolon fields; daily bulk (all schemes). |
| M1 | Bulk historical MF NAV archive (e.g., `captn3m0/historical-mf-data` SQLite, verified in Spike 3) | `prices`, `nav_2018_01_31` | Bulk download so third parties never learn held schemes; needed for TWR and 31-Jan-2018 grandfathering. |
| M1 | Bulk AMFI / `casparser-isin` scheme metadata (verified in Spike 3) | `scheme_classification` | Seeds dated equity/debt/hybrid classes, with owner override when needed. |
| M2 | NSE CM bhavcopy zip | `prices` | Send a browser User-Agent; includes ISIN column and SGB rows. |
| M2 | TejHQ / `tej-bazaar` Parquet | `prices`, `corporate_actions` | DuckDB `:memory:` scan; copy only held ISINs locally. |
| M3 | Tiingo | `prices` (US) | Free personal API key stored as an encrypted secret. |
| M3 | Frankfurter | `fx_rates` (`valuation_spot`) | ECB reference rates. |
| M3 | SBI TTBR community CSVs | `fx_rates` (TTBR conventions) | Store source PDF URL and date per rate. |
| M4 | Bhavcopy SGB rows | `prices` | Strip accrued 2.5% coupon before storing clean price. |
| M5 | `captn3m0/india-mutual-funds-info` `portfolio.db.zst` | `mf_portfolio_holdings` | Offline, monthly bulk archive. |
| M5 | Charlie API (`api.charliealpha.in`) | `mf_portfolio_holdings` | Cached locally; fills gaps (verify terms in M5). |

## Choices

- **Separate `preview_import` (read-only) from `commit_import` (atomic write).** The owner always inspects `+ New`, `= Duplicate`, `! Conflict`, and unconfirmed PANs before writing a single row. We did not commit on upload, because silent mis-routing or duplicate imports destroy trust.
- **Key file idempotency on `(sha256, parser_version)` with raw files kept by `sha256`.** Re-uploading the same file is a safe no-op, while upgrading a parser lets the owner re-parse saved raw files cleanly.
- **Prefer bulk archives over per-scheme APIs.** Downloading full AMFI/historical SQLite/bhavcopy files avoids leaking which schemes the family holds. We did not make per-scheme `mfapi.in` calls our default historical source, because per-scheme requests reveal holdings.
- **Each account has one primary transaction source; secondary sources reconcile only.** We did not merge transactions from multiple overlapping sources blindly, because that causes double counting.
- **Price and FX lookups step back deterministically.** A lookup for date D uses the latest `as_of` ≤ D within a fixed window; past that window it flags the missing date instead of interpolating.
