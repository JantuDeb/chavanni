# Design language

Chavanni is a calm, print-style money workbench: dense tables of tabular digits, thin ledger rules and one muted accent colour. Principles:
1. **Numbers come first.** Every view leads with exact, aligned, labelled figures.
2. **Scope is always visible.** The user always sees which Family, PAN, bucket, period and currency a number covers.
3. **Review before you commit.** Imports and AI proposals show a diff first and change data only on an explicit action.
4. **Never rely on colour alone.** Gain, loss and state always carry a glyph or a word.
5. **Keep it private by default.** One key hides every amount.

Anti-patterns: card-grid dashboards, neon or gradient accents, count-up number animations, modals that hide the table under them, a bare "return" with no TWR/XIRR label, `₹0` shown in place of unknown data, and toasts that are the only proof an action happened.

## Users, devices and accessibility

- **Users:** One owner who manages the family's money across several PANs, Indian and US holdings, and tax filings. The owner is expert and uses the app often, so density beats hand-holding.
- **Devices and viewports:** The app is desktop-first, in a Linux browser at 1280px or wider, with keyboard and pointer. Tablets (768–1023px) and phones (<768px) reach it over internal HTTPS and are read-focused; import commit and proposal approval stay desktop-only.
- **Accessibility:** WCAG 2.2 AA (4.5:1 text, 3:1 UI and chart lines). Every primary action works from the keyboard (`P` for privacy, `Esc` closes the panel, `/` filters tables). The focus ring is 2px accent with an offset and is always visible. Charts have an `aria` summary and a "Show as table" view. Masked amounts read as "amount hidden" to screen readers.

## Tokens

Tokens live in `frontend/src/styles/theme.css` (planned) as Tailwind 4 `@theme` CSS variables. ECharts reads the same variables through `frontend/src/charts/theme.ts` (planned).

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| `surface` | warm paper, ~`#FAF9F6` | graphite, ~`#151617` | page |
| `surface-raised` | white | ~`#1D1F21` | right panel, sheets |
| `ink` / `ink-muted` | ~`#1A1A1A` / ~`#6B6B6B` | ~`#E8E6E1` / ~`#9A9893` | text, labels |
| `rule` | ~`#E4E1DA` | ~`#2C2E31` | 1px ledger lines, borders |
| `accent` | ink blue, ~`#2F5D8A` | ~`#7FA7D1` | the primary button, focus, links, selection |
| `gain` / `loss` | green / brick red | lighter tints of the same | always with `▲` / `▼` |
| `warning` | amber | amber | stale data, `! Conflict`, tax limits |
| `error` | red | red | failed parse, blocked action |

- **Theme policy:** `system` is the default. The light and dark themes get equal care, and each is checked for contrast on its own. Neither theme is an inversion of the other.
- **Typography:** All fonts are self-hosted and load from no CDN. **Inter** is the UI and number font, with `tabular-nums` set globally. **Source Serif 4** is used only for the Overview lead sentence. **IBM Plex Mono** is used for ISINs, folio numbers, PANs and the recovery key. Sizes: 13px for table cells, 14px for body text, 16/20/24px for headings, and 22px serif for the lead. Two weights only: 400 and 600.
- **Spacing, radius and elevation:** The grid unit is 4px. Table rows are 32px on desktop and 2-line rows on phones. Radius is 4px for controls and 6px for panels. Use rules, not shadows. Only `surface-raised` layers get one soft shadow. A totals row sits under a double rule, like a printed ledger.
- **Motion:** 120ms ease-out for hover and focus, 200ms for the panel slide. With `prefers-reduced-motion`, panels appear without a slide. Numbers never animate.

## Numbers and money

All amounts render through one `<Money>` primitive (planned, `frontend/src/components/money/`). This primitive applies grouping, currency, sign and privacy masking.

| Case | Format |
| --- | --- |
| INR in tables and the detail panel | `₹4,21,38,560` (Indian grouping, whole rupees; paise in the detail panel and in exports) |
| INR in the lead and chart axes | `₹1.25 L`, `₹4.21 Cr` |
| USD holding | `$12,345.67` with the line `₹10,50,822 at ₹85.12/$ · FX source & date` |
| Value converted by the `₹/$` switch | prefixed `≈`; the FX rate and its source date show on hover |
| Change | `▲ +₹12,430 (+2.4%)` / `▼ −₹12,430 (−2.4%)` (true minus `−`) |
| Returns | always `TWR · portfolio` and `XIRR · your money`; 1 decimal place; `p.a.` when annualised |
| Unknown or not yet loaded | `—`, never `₹0` |
| Masked (privacy on) | fixed-width `₹ •••••`; percentages stay visible |
| Dates and periods | `31 Mar 2026`; `FY 26-27 (Apr–Mar)`, `CY 2026 (Jan–Dec)` |

Numeric columns are right-aligned and decimal-aligned. Labels go in the header, not in the cells.

## Layout and navigation

```mermaid
flowchart LR
  rail["Left rail: Overview, Holdings, Tax, Inbox, Reconcile, Overlap & Risk"] --- main["Scope bar on top + dense main area"] --- panel["Right panel: detail / diff / proposal"]
```

- **Shell:** The left rail is fixed and 200px wide with text labels (`Overview`, `Holdings`, `Tax`, `Inbox`, `Reconcile`, `Overlap & Risk`). From 1024px to 1279px it collapses to a 56px icon rail with tooltips. The top scope bar is 48px high and holds: `Family ▸ PAN ▸ Bucket` · period switch · `₹/$` · privacy toggle · account. The main area is fluid for tables. Prose has a maximum width of 72ch.
- **Screen hierarchy:** `Holdings` houses positions, expandable lots, and ledger events. `Tax` houses FY Capital Gains (Schedule 112A, Form 44) and CY Schedule FA. `Inbox` houses statement uploads, background job runs, and (M6) AI proposals.
- **Right panel:** A non-modal panel, 440px wide, that slides in. At 1440px and wider it pushes the content aside; below 1440px it overlays the content. The URL records the open panel, so you can deep-link to it. `Esc` closes it.
- **Overview:** One serif lead sentence comes first. Example: "Net worth is ₹4.21 Cr, up 3.1% this FY. TWR · portfolio is 11.4%; XIRR · your money is 12.2%." (Benchmark comparison joins in M5.) Clickable freshness chips follow it. The tables come next. A right margin column, 280px wide, holds margin notes. Below 1280px the notes stack under the lead.
- **Tax:** Tax covers one PAN only. In Family scope, the screen shows a PAN picker in place of the data. The `FY (Apr–Mar)` / `CY (Jan–Dec)` switch sits in the page header. A footer that always stays visible reads: "Estimates for planning. Not tax advice. Check with your CA before you file."
- **Phone and tablet:** A bottom tab bar holds `Overview`, `Holdings`, `Tax`, `Inbox` and `More`. `More` holds Reconcile and Overlap & Risk. Details open as full-screen sheets. The scope bar collapses to one chip that opens a sheet.
- **Hierarchy:** One filled accent button per view: `Commit` in Inbox, `Approve` on a proposal, `Export CSV` in Tax. All other buttons are quiet (outline or text).

## Component patterns and states

- **Primitives:** shadcn/ui in `frontend/src/components/ui/` (planned). The data table (TanStack Table) has a sticky header, a sticky first column, sort, `/` filter and a double-ruled totals row. Charts use ECharts lines and bars only, with no pies above 5 slices and no 3D.
- **Domain components (planned):** `ScopeBar`, `PeriodSwitch`, `FreshnessChip` (`CAMS · 12 d`; a stale chip is amber with `!` and opens Inbox filtered to that source), `MarginNote` (dismiss or snooze; links to its source screen), `DiffBadge` (`+ New`, `= Duplicate`, `! Conflict`), `PanChip` (needs confirmation on joint or unclear folios), and `ProposalReview` (M6: verbatim filing quote with page reference, dry-run before/after tax table, and Approve/Reject with a reason). Interactive AI Q&A lives in external MCP clients rather than an in-app chat drawer.
- **Reconcile:** A two-column "Statement vs computed" table. A difference column shows `▲`/`▼` and the amount. A row that matches shows `✓ Matches`.
- **Empty state:** One plain sentence and one action. Example: "No statements yet. Drop a CAS PDF anywhere on this page."
- **Loading / busy state:** Show skeleton rows in the table's shape after 300ms. Do not put spinners inside tables. In an import, each file row shows its current step: "Reading PDF", "Matching folios", "Ready to review".
- **Error state:** Show the error inline, next to its cause. Use a banner only for app-wide faults (server unreachable, session expired). Say what happened and what to do next. Example: "Page 3 of `cas_nov.pdf` has no folio table. Upload the full CAS, not a summary."
- **Destructive / confirm:** Commit, Approve, reverse import (appending `REVERSAL` events; raw statements and ledger rows are never deleted), and recovery-key actions need a confirmation stating exact counts, for example "Add 42 transactions, skip 3 duplicates, 1 conflict unresolved". These actions stay desktop-only.
- **Done / success:** Show a status line in place in the panel or the row ("Committed 42 transactions · 03:12"). Use a toast only for background jobs that finish off-screen.
- **Auth:** A centred card with one button, "Sign in with passkey", and a text link, "Use recovery key". The recovery key input is in mono, grouped in blocks of 4.

## Voice and copy

- **Tone and casing:** Sentence case everywhere. Plain and direct, with no exclamation marks and no "Oops". Each button label is a verb plus an object ("Commit 42 transactions", "Export Schedule FA CSV").
- **Messages:** Lead with the fact, then the action. Write exact numbers, not "some". Define terms (TWR, XIRR, LTCG, Schedule FA) in a hover tooltip the first time they appear on a screen. Margin notes state the trigger and the headroom: "LTCG harvest headroom: ₹62,400 left of ₹1.25 L this FY."

## Choices

- **Fixed rail + scope bar + right panel.** The owner cross-checks figures against the table, so the table must stay visible. We did not use a card-grid dashboard, because cards break comparisons and waste rows. We did not use modals, because they hide the table under them.
- **Full values in tables, compact `L`/`Cr` only in the lead and charts.** Reconciliation needs exact figures. We did not use compact values everywhere, because they hide differences of a few rupees.
- **Fixed-width mask for privacy.** We did not use a CSS `blur`, because it leaks the digit count and screenshots can be partly read.
- **Glyph + colour for gain and loss.** We did not use colour alone, because it fails colour-blind users and grayscale prints.
- **Light and dark themes with equal care.** We did not ship dark-only, because printed and daytime use needs a paper look.
- **Serif only for the Overview lead.** It gives a "briefing" tone without hurting table density. We did not use a serif in tables, because serif digits align less cleanly.
- **Self-hosted fonts, no CDN.** The app runs on a private network and must not leak use to third parties.
- **Phones read-focused.** Commit, approve, and reverse stay desktop-only so wide diffs are always reviewed safely.
