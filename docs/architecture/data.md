# Data

This doc covers the SQLite schema: the append-only ledger, statement snapshots, accounts, dated reference tables, and operational tables. Status: `planned`.

## Responsibilities

Owns: stored facts, statement snapshots, and reference data, and how all three are kept honest.
Does not own: derived numbers (holdings, lots, gains, TWR/XIRR). [tax-and-analytics.md](tax-and-analytics.md) computes those on read.

## Interfaces and flows

```mermaid
erDiagram
  accounts ||--o{ ledger_events : holds
  instruments ||--o{ ledger_events : about
  import_files ||--o{ ledger_events : from
  import_files ||--o{ import_file_coverage : covers
  import_files ||--o{ statement_snapshots : reports
  instruments ||--o{ prices : priced
  instruments ||--o{ corporate_actions : adjusts
  instruments ||--o{ scheme_classification : classified
  ca_proposals |o--o{ corporate_actions : approved_as
```

**`ledger_events`** (append-only; `UPDATE` and `DELETE` are blocked by triggers that `RAISE(ABORT)`)

| Column | Meaning |
| --- | --- |
| `id` | Primary key. For an acquisition event, `id` is also the lot identity. |
| `event_type` | See the event table below. |
| `account_id`, `instrument_id` | Folio/demat/broker account; ISIN-keyed instrument. |
| `trade_date`, `settle_date` | ISO dates. |
| `quantity`, `price`, `amount`, `fees`, `currency` | Decimal text (or fixed-scale integer if Spike 1 picks it); native currency. |
| `related_event_id` | Links switch pairs, mergers, and reversals. |
| `source_kind`, `import_file_id` | For example `cas_cams`, `zerodha_tradebook`, `manual`, `ai_proposal`. |
| `dedup_key`, `occurrence_index` | `UNIQUE(source_kind, account_id, dedup_key, occurrence_index)`. |
| `detail` | JSON for source-specific facts, such as vest FMV, stamp duty, or merger ratio. |

| Event types | Purpose |
| --- | --- |
| `OPENING_LOT` | Seeds pre-history lots when statements do not reach back to account inception. |
| `BUY`, `SELL`, `DIVIDEND_REINVEST`, `RSU_VEST` | Open or close lots. |
| `SWITCH_OUT`, `SWITCH_IN`, `SWITCH_IN_MERGER` | A switch is a taxable sale plus a buy. A merger carries cost and date over. |
| `SEGREGATION` | Splits a scheme's cost into a segregated portfolio by NAV ratio. |
| `SGB_ISSUE`, `REDEMPTION` | Primary SGB subscription (distinct from secondary `BUY` for tax exemption); RBI redemption. |
| `TRANSFER_IN`, `TRANSFER_OUT` | Demat moves that keep the original lot dates. |
| `DIVIDEND`, `INTEREST`, `CONTRIBUTION`, `WITHDRAWAL`, `VALUATION` | Income, EPF/PPF, manual assets. |
| `REVERSAL` | Cancels an earlier event (`related_event_id`). This is the only way to correct a fact or reverse an import. |

**Dedup.** `dedup_key` hashes only stable fields: `event_type`, `instrument_id`, `trade_date`, `quantity`, `amount`. Description text, scheme display names, and running balances are left out. `occurrence_index` numbers identical keys within one file so two real same-day SIP buys both stay.

**Multi-folio files & coverage.** One CAS PDF spans many folios across accounts. `import_files(id, sha256, parser_version, source_kind, imported_at)` stores the file once with `UNIQUE(sha256, parser_version)`. Per-account coverage lives in `import_file_coverage(import_file_id, account_id, coverage_start, coverage_end)`.

**Statement snapshots (for Reconcile).** `statement_snapshots(id, import_file_id, account_id, instrument_id, as_of, reported_units, reported_value, source_kind)` records the printed closing balance from each CAS or depository statement so `Reconcile` can compare reported units against computed lots.

**Accounts & joint folios.** `accounts(id, kind, institution, external_id, owner_pan, holding_pattern, owner_confirmed_at, status, superseded_by)`. The owner confirms `owner_pan` before the first commit. For joint folios, Indian tax attributes lots to the first-holder PAN; if the same folio appears in a secondary holder's CAS, preview flags it as a duplicate/secondary copy and skips it instead of double-counting. Correcting a wrong PAN supersedes the old account (`status='superseded'`) and creates a new active account row (`UNIQUE(kind, institution, external_id)` enforced on active rows only) alongside `REVERSAL` events.

**Reference tables** (dated; rows are added, never overwritten)

| Table | Key | Notes |
| --- | --- | --- |
| `instruments` | `id` | `kind`, `isin`, `amfi_code`, `ticker`, `currency`. |
| `prices` | `(instrument_id, as_of, source)` | NAV, EOD close, SGB clean price (ex-accrued coupon). |
| `corporate_actions` (M2+) | `(instrument_id, action_kind, ex_date, record_date)` | Market-wide splits, bonuses, demergers, ISIN changes; ratio/apportionment in JSON; linked to `ca_proposals` when AI-proposed. |
| `fx_rates` (M3+) | `(pair, convention, as_of, source)` | `convention` ∈ `cg_month_end_ttbr`, `fa_daily_ttbr`, `valuation_spot`; `source_ref` = PDF URL + date. |
| `scheme_classification` | `(instrument_id, effective_from)` | `effective_to`, `basis` (`equity_oriented`, `specified_mf`, `other`), source/evidence. |
| `nav_2018_01_31` | `instrument_id` | 31 Jan 2018 FMV: MF NAV or highest NSE price on 31 Jan 2018. |
| `mf_portfolio_holdings` (M5) | `(scheme_id, month, holding_isin, source)` | Weight, asset type, `is_hedged`. |
| `ca_proposals` (M6) | `id` | Corporate-action and unknown-statement proposals ([ai-assist.md](ai-assist.md)). |

**Operational tables:** `job_runs`, `secrets`, `webauthn_credentials`, `sessions`, `recovery_keys`.

## Choices

- **Use `STRICT` tables with decimals stored as `TEXT`, parsed to `Decimal` (pending Spike 1 verification).** Units, NAVs, and FX rates need different scales. We did not use `REAL`, because floats round money.
- **Work out lots from events; store no mutable lots table.** Every row in `ledger_events` is immutable, so `quantity` never changes and computed remaining balances cannot drift. We did not store a mutable remaining quantity, because it breaks append-only.
- **Keep market-wide corporate actions in a dated reference table, not duplicated per account.** One approved split or demerger applies cleanly across every family PAN holding that ISIN.
- **Use DuckDB only as `:memory:` over Parquet.** Jobs copy only needed rows into `prices`. We did not make DuckDB the primary store, because it failed multi-process lock tests that SQLite WAL passed.
