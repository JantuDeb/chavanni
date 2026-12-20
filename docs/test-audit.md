# Test Audit

Policy for this repository: tests assert behaviour, data, privacy and accessibility contracts. They do not assert prose, comments, docs wording or implementation class names unless the wording itself is the product (legal disclaimer, privacy mask format, export/status codes).

## Categories

- **must-have** — money/tax correctness, privacy/security, import/undo/data integrity, migrations/backups, core parsers and critical user flows/accessibility. These must pass before shipping.
- **good-to-have** — regression coverage for specific past issues, helper/presentation tests, performance spikes, deployment/config checks and docs-drift checks. Useful, but a failure is not a release blocker by itself.
- **not-needed** — tests that only pin copy, docs sentences, source strings, class names or comments. Removed.

## Result

- Current tests: **7,199** (pytest 6,984, Playwright 75, Vitest 140).
- **must-have:** 5,405
- **good-to-have:** 1,794
- **not-needed removed:** 9
- Per-test manifest: [test-audit.csv](test-audit.csv) (suite, file, test, category, reason).

## Removed tests

| File | Test | Why |
| --- | --- | --- |
| `test_issue37_import_guidance.py` | `test_docs_tax_rules_corrects_later_epf_interest_sentence` | docs wording test; docs are not behaviour |
| `test_issue37_review_fixes.py` | `test_docs_tax_rules_says_later_epf_interest_once` | docs wording test; docs are not behaviour |
| `test_depository_settlement.py` | `test_round2_nonblocking_pay_in_wording_and_storage` | copy wording plus trivial import assertion |
| `test_issue138_leftovers_6.py` | `test_merge_kind_wording_and_fraction_wording` | copy wording/plural verb only |
| `test_first_run_and_sample.py` | `test_listed_technical_terms_are_gone_from_main_screens` | source/comment text scan; rendered coverage stays in e2e |
| `test_fund_class.py` | `test_ratio_class_note_matches_the_classes_it_gives` | note wording; class values covered by other tests |
| `test_overview_trust.py` | `test_overview_uses_vs_nifty_50_percentage_points_and_no_alpha` | frontend/backend source scan for wording |
| `test_depository_settlement_r7.py` | `test_frontend_inbox_masks_pan_in_aria_label_and_autoexpands_questions` | frontend source string scan |
| `test_depository_settlement_r8.py` | `test_r8_anb1_inbox_diff_filter_bar_wraps_cleanly` | frontend class-name source scan |

## Refactored copy-coupled tests

- `e2e/first_run_pages.spec.ts`: removed prose assertions for empty states, headings and page copy; now checks rendered headings, actions, links, rows and absence of technical terms. Sample-mode and PAN-scope behaviour stays.
- `tests/test_tax_rules_explain.py`: omission tests assert order and topic terms instead of full sentences.
- `tests/test_look_through_coverage.py`, `tests/test_data_quality_model.py`, `tests/test_review_121_fixes.py`, `tests/test_statement_bonus_stripping.py`, `tests/test_issue138_leftovers_8.py`, `tests/test_issue138_last_import_points.py`, `tests/test_issue185_186_tax_kinds_codes.py`, `tests/test_unknown_cost_basis.py`: assert reason codes, states, counts, values, links and privacy instead of note wording.
- `tests/test_original_cost_transfers_mergers.py`: removed a frontend source-string scan; keeps the API/ledger behaviour assertion.

## Module categories

Every pytest test inherits its module category unless listed as an override/removal above. Frontend suites are classified in [test-audit.csv](test-audit.csv).

| Module | Tests | Category |
| --- | ---: | --- |
| `test_analytics.py` | 3 | must-have |
| `test_audit_regressions.py` | 9 | good-to-have |
| `test_batch_79_86.py` | 38 | good-to-have |
| `test_benchmark_and_overview.py` | 4 | good-to-have |
| `test_bonus_stripping.py` | 63 | must-have |
| `test_bonus_stripping_random.py` | 23 | must-have |
| `test_cdsl_damaged_files.py` | 17 | must-have |
| `test_clock.py` | 6 | must-have |
| `test_corporate_actions_api.py` | 55 | must-have |
| `test_corporate_actions_engine.py` | 32 | must-have |
| `test_corporate_actions_review.py` | 47 | must-have |
| `test_cost_carry_invariant.py` | 300 | must-have |
| `test_data_health.py` | 22 | must-have |
| `test_data_quality_model.py` | 13 | must-have |
| `test_db_and_secrets.py` | 4 | must-have |
| `test_depository_settlement.py` | 485 | must-have |
| `test_depository_settlement_r6.py` | 83 | must-have |
| `test_depository_settlement_r7.py` | 46 | must-have |
| `test_depository_settlement_r8.py` | 79 | must-have |
| `test_dividend_tax_exemption.py` | 22 | must-have |
| `test_epf_and_sgb.py` | 15 | must-have |
| `test_epf_interest_split.py` | 5 | must-have |
| `test_event_edit_validation.py` | 40 | must-have |
| `test_event_mutations.py` | 5 | must-have |
| `test_exemption_order_note.py` | 4 | must-have |
| `test_file_permissions.py` | 15 | must-have |
| `test_first_passkey_from_session.py` | 25 | must-have |
| `test_first_run_and_sample.py` | 7 | must-have |
| `test_fix122c.py` | 22 | good-to-have |
| `test_fix122d.py` | 23 | good-to-have |
| `test_fix122e.py` | 27 | good-to-have |
| `test_fix127.py` | 23 | good-to-have |
| `test_fix133_empty_database.py` | 3 | good-to-have |
| `test_fix133_recovery.py` | 21 | good-to-have |
| `test_fix145.py` | 11 | good-to-have |
| `test_fmv_2018.py` | 30 | must-have |
| `test_frontend_event_edit_helpers.py` | 2 | good-to-have |
| `test_frontend_pan_url_helpers.py` | 1 | good-to-have |
| `test_frontend_size_check.py` | 3 | good-to-have |
| `test_frontend_ui_helpers.py` | 1 | must-have |
| `test_fund_class.py` | 76 | must-have |
| `test_fund_class_import_orders.py` | 119 | must-have |
| `test_fund_class_override.py` | 31 | must-have |
| `test_gain_percentage.py` | 3 | must-have |
| `test_headroom_all_assets.py` | 25 | must-have |
| `test_holding_terms.py` | 48 | must-have |
| `test_immediate_followups.py` | 4 | must-have |
| `test_import_undo_origins.py` | 48 | must-have |
| `test_import_undo_random_search.py` | 64 | must-have |
| `test_import_undo_replay.py` | 103 | must-have |
| `test_import_undo_restore.py` | 52 | must-have |
| `test_import_undo_shared_rows.py` | 117 | must-have |
| `test_impossible_entries.py` | 83 | must-have |
| `test_ingest_and_feeds.py` | 3 | must-have |
| `test_intraday_speculative.py` | 104 | must-have |
| `test_isin_merger_demerger.py` | 18 | must-have |
| `test_isin_review2_fixes.py` | 36 | must-have |
| `test_isin_review3_fixes.py` | 25 | must-have |
| `test_isin_review4_fixes.py` | 11 | must-have |
| `test_isin_review5_data.py` | 15 | must-have |
| `test_isin_review5_figures.py` | 40 | must-have |
| `test_isin_review6_data.py` | 15 | must-have |
| `test_isin_review6_figures.py` | 9 | must-have |
| `test_isin_review7_fixes.py` | 8 | must-have |
| `test_isin_review_fixes.py` | 24 | must-have |
| `test_issue137_backup_leftovers.py` | 18 | good-to-have |
| `test_issue138_last_import_points.py` | 34 | good-to-have |
| `test_issue138_leftovers.py` | 14 | good-to-have |
| `test_issue138_leftovers_2.py` | 49 | good-to-have |
| `test_issue138_leftovers_3.py` | 8 | good-to-have |
| `test_issue138_leftovers_4.py` | 18 | good-to-have |
| `test_issue138_leftovers_4_review.py` | 106 | good-to-have |
| `test_issue138_leftovers_5.py` | 34 | good-to-have |
| `test_issue138_leftovers_6.py` | 27 | good-to-have |
| `test_issue138_leftovers_6_review.py` | 18 | good-to-have |
| `test_issue138_leftovers_6_review2.py` | 13 | good-to-have |
| `test_issue138_leftovers_7.py` | 68 | good-to-have |
| `test_issue138_leftovers_8.py` | 27 | good-to-have |
| `test_issue138_leftovers_8_review2.py` | 14 | good-to-have |
| `test_issue138_leftovers_8_review3.py` | 12 | good-to-have |
| `test_issue150_account_person.py` | 61 | good-to-have |
| `test_issue153_manual_account_person.py` | 40 | good-to-have |
| `test_issue154_demat_links.py` | 15 | good-to-have |
| `test_issue154_outside_demat.py` | 9 | good-to-have |
| `test_issue154_review.py` | 20 | good-to-have |
| `test_issue166_169_app_test.py` | 13 | good-to-have |
| `test_issue174_176_custom_assets.py` | 20 | good-to-have |
| `test_issue174_176_review_r3.py` | 44 | good-to-have |
| `test_issue175_177_balances.py` | 48 | good-to-have |
| `test_issue175_177_small_points.py` | 19 | good-to-have |
| `test_issue177_gift_groups.py` | 28 | good-to-have |
| `test_issue177_gift_rule.py` | 9 | good-to-have |
| `test_issue178_parse_trade_time_notes.py` | 3 | good-to-have |
| `test_issue180_181_readers.py` | 14 | good-to-have |
| `test_issue180_181_review.py` | 31 | good-to-have |
| `test_issue183_demat_statement_units.py` | 35 | good-to-have |
| `test_issue185_186_tax_kinds_codes.py` | 50 | good-to-have |
| `test_issue187_conflict_assignment.py` | 12 | good-to-have |
| `test_issue191_same_day_units.py` | 50 | good-to-have |
| `test_issue192_csv_quotes.py` | 88 | good-to-have |
| `test_issue195_bonus_part_settled.py` | 26 | good-to-have |
| `test_issue201_statement_balance_type.py` | 3 | good-to-have |
| `test_issue202_harvest_with_moves.py` | 4 | good-to-have |
| `test_issue33_export.py` | 5 | good-to-have |
| `test_issue33_full_backup.py` | 6 | good-to-have |
| `test_issue33_migration_fixes.py` | 3 | good-to-have |
| `test_issue33_review_a.py` | 5 | good-to-have |
| `test_issue33_review_b.py` | 10 | good-to-have |
| `test_issue33_second_backup.py` | 6 | good-to-have |
| `test_issue37_import_guidance.py` | 21 | good-to-have |
| `test_issue37_review_fixes.py` | 28 | good-to-have |
| `test_issue37_second_review.py` | 42 | good-to-have |
| `test_issue38.py` | 4 | good-to-have |
| `test_issue40_column_mapping.py` | 73 | good-to-have |
| `test_ledger_and_tax.py` | 3 | must-have |
| `test_look_through_coverage.py` | 31 | must-have |
| `test_loss_set_off.py` | 35 | must-have |
| `test_ltcg_headroom_and_term.py` | 1308 | must-have |
| `test_mcp_hardening.py` | 92 | must-have |
| `test_mcp_http_standalone.py` | 2 | must-have |
| `test_migrate_safety.py` | 28 | must-have |
| `test_new_features.py` | 3 | must-have |
| `test_no_implicit_migration.py` | 130 | must-have |
| `test_nps.py` | 12 | must-have |
| `test_nps_review143.py` | 32 | must-have |
| `test_nps_review143c.py` | 21 | must-have |
| `test_nps_scheme_change_redesign.py` | 26 | must-have |
| `test_one_scheduler.py` | 21 | must-have |
| `test_original_cost_transfers_mergers.py` | 74 | must-have |
| `test_overview_trust.py` | 16 | must-have |
| `test_pan_privacy.py` | 160 | must-have |
| `test_parser_interface.py` | 8 | must-have |
| `test_per_holding_lookups.py` | 4 | must-have |
| `test_performance_paths.py` | 4 | good-to-have |
| `test_pr173_guidance_child.py` | 21 | good-to-have |
| `test_pr173_review3.py` | 8 | good-to-have |
| `test_pr173_review_fixes.py` | 10 | good-to-have |
| `test_price_refresh_fixes.py` | 7 | good-to-have |
| `test_price_refresh_followups.py` | 9 | good-to-have |
| `test_prices_that_matter.py` | 12 | good-to-have |
| `test_privacy_scan.py` | 25 | good-to-have |
| `test_production_fixes.py` | 4 | good-to-have |
| `test_restore.py` | 18 | must-have |
| `test_returns_left_out.py` | 41 | must-have |
| `test_review_121_fixes.py` | 34 | good-to-have |
| `test_review_pr162_a.py` | 1 | good-to-have |
| `test_sale_order_links.py` | 10 | must-have |
| `test_sale_order_property.py` | 16 | must-have |
| `test_sale_order_two_companies.py` | 24 | must-have |
| `test_same_day_following.py` | 10 | must-have |
| `test_scheduler.py` | 4 | must-have |
| `test_security_followups.py` | 67 | good-to-have 4, must-have 63 |
| `test_security_followups_76.py` | 45 | must-have |
| `test_security_headers.py` | 8 | must-have |
| `test_sessions_and_recovery.py` | 14 | must-have |
| `test_shared_rows_schema_upgrade.py` | 1 | must-have |
| `test_spikes.py` | 2 | good-to-have |
| `test_split_holding_period.py` | 45 | must-have |
| `test_statement_bonus_fix136.py` | 61 | must-have |
| `test_statement_bonus_stripping.py` | 31 | must-have |
| `test_statement_parsers.py` | 8 | must-have |
| `test_tax_calculator.py` | 42 | must-have |
| `test_tax_cases.py` | 80 | good-to-have 3, must-have 77 |
| `test_tax_harvesting.py` | 76 | good-to-have 1, must-have 75 |
| `test_tax_pack.py` | 46 | good-to-have 1, must-have 45 |
| `test_tax_rate_labels.py` | 4 | must-have |
| `test_tax_rules_explain.py` | 45 | good-to-have 1, must-have 44 |
| `test_unknown_cost_basis.py` | 26 | must-have |
| `test_unknown_date_order.py` | 62 | must-have |
| `test_unpriced_xirr.py` | 3 | must-have |
| `test_web_auth_and_mcp.py` | 3 | must-have |
| `test_webauthn_localhost.py` | 31 | must-have |
