# AI assist (M6)

This doc covers propose-only AI extraction for rare corporate actions (demergers, mergers, rights, ISIN changes) and unknown statement formats (PDF/CSV/XLSX without a deterministic parser). Status: `planned`.

## Responsibilities

Owns: Exa filing search, local LLM structured extraction, deterministic validators, dry-run simulation, and the `ca_proposals` lifecycle.
Does not own: ledger writes or interactive chat UI. Only an explicit owner approval in the web UI appends events or corporate actions, through the same core code as manual entry. Interactive portfolio Q&A runs in external AI agents connected via MCP.

## Interfaces and flows

```mermaid
flowchart LR
  j[ai-extract job or unknown file] --> x[Exa search on allowlisted hosts / PDF text]
  x --> l[Local LLM: typed JSON + verbatim quotes]
  l --> v[Deterministic validators]
  v --> s[simulate_ca_impact / preview_import]
  s --> p[(ca_proposals: proposed)]
  p --> o{Owner review in Inbox / Proposals}
  o -- approve --> e[Append corporate_actions or ledger_events]
  o -- reject --> r[status: rejected]
```

**`ca_proposals`**

`id, proposal_kind (corporate_action | statement_extract), instrument_id, payload (JSON), evidence_url, evidence_sha256, evidence_quotes (JSON), model, prompt_version, validator_results (JSON), simulation (JSON), status (proposed | approved | rejected | superseded), decided_at, applied_ids (JSON)`

**Validators** (all must pass before a row becomes `proposed`)

1. Every evidence quote appears verbatim in the fetched filing or statement text after whitespace normalization.
2. Ratios/percentages and dates pass deterministic bounds (e.g., demerger cost apportionment sums to `100.00 ± 0.01%`, positive integer ratios, ordered dates).
3. For corporate actions, the owner holds the instrument on the record date and no equal `corporate_actions` row already exists; any new ISIN passes check-digit validation.
4. For unknown statements, extracted quantities and amounts reconcile arithmetically against statement totals in code—the LLM never performs arithmetic.

**Model access**

- Uses an OpenAI-compatible client pointed at `ai.ganglion.shaanlab.com` (temperature 0; structured-output JSON capability verified before M6).
- Filing lookup uses `exa-py` restricted to an explicit allowlist of primary exchange/IR hosts (re-checked after redirects).
- `opencode-go` via `pi` runs only on synthetic dummy data in tests, never on real family holdings.

**Dry-run and apply.** `simulate_ca_impact(proposal) -> Impact` computes before/after lots, quantities, and FY tax deltas. Approval runs the exact same function and commits in one `BEGIN IMMEDIATE` transaction.

## Choices

- **The model proposes and the owner approves.** One wrong ratio or extracted number corrupts cost basis across years. We did not auto-apply validated proposals, because validators check form and arithmetic, not ground truth.
- **Reuse external MCP clients for Q&A instead of building an in-app chat drawer.** The owner already connects agents via MCP; dropping an in-app chat UI keeps M6 lean and focused on high-value extraction proposals.
- **Evidence must come from allowlisted hosts and match verbatim quotes.** Fetched text is untrusted data, and verbatim quotes make review fast and checkable.
