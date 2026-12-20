"""Derived report caching: reuse on unchanged data and invalidation on every input change."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

from fastapi.testclient import TestClient

from chavanni.core.config import Config
from chavanni.core.db.connect import connect_rw, write_tx
from chavanni.core.db.migrate import migrate
from chavanni.core.ledger.cache import LedgerCache
from chavanni.web.app import create_app
from chavanni.web.auth import create_session, session_cookie_name


def _setup(tmp_path: Path) -> tuple[Config, object]:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    now = "2026-12-20T00:00:00+00:00"
    with write_tx(conn):
        conn.execute(
            "INSERT INTO pans (pan, label, is_primary, created_at) VALUES ('ABCDE1234F', 'Me', 1, ?)",
            (now,),
        )
        acc = conn.execute(
            "INSERT INTO accounts (kind, institution, external_id, owner_pan, status, created_at) "
            "VALUES ('demat', 'Zerodha', 'Z1', 'ABCDE1234F', 'active', ?)",
            (now,),
        ).lastrowid
        inst = conn.execute(
            "INSERT INTO instruments (kind, isin, ticker, name) VALUES ('equity', 'INE009A01021', 'INFY', 'Infosys')"
        ).lastrowid
        conn.execute(
            "INSERT INTO ledger_events (event_type, account_id, instrument_id, trade_date, quantity, "
            "price, amount, fees, currency, source_kind, dedup_key, occurrence_index, detail, created_at) "
            "VALUES ('BUY', ?, ?, '2026-01-10', '10', '100', '1000', '0', 'INR', 'manual', 'k', 0, '{}', ?)",
            (acc, inst, now),
        )
        conn.execute(
            "INSERT INTO prices (instrument_id, as_of, source, price, currency) "
            "VALUES (?, '2026-12-18', 'nse_bhavcopy', '120', 'INR')",
            (inst,),
        )
    sess = create_session(conn, scope="full")
    conn.close()
    client = TestClient(create_app(cfg), base_url="https://localhost")
    client.cookies.set(session_cookie_name(cfg), sess.session_id)
    return cfg, client


def test_ledger_cache_derived_reuses_and_clears_on_ledger_write(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    now = "2026-12-20T00:00:00+00:00"
    with write_tx(conn):
        conn.execute(
            "INSERT INTO pans (pan, label, is_primary, created_at) VALUES ('ABCDE1234F', 'Me', 1, ?)",
            (now,),
        )
    conn.close()
    cache = LedgerCache(cfg.db_path)
    calls: list[int] = []

    def compute() -> int:
        calls.append(1)
        return len(calls)

    try:
        ledger = cache.get()
        assert cache.derived(ledger, ("x", 1), compute) == 1
        assert cache.derived(ledger, ("x", 1), compute) == 1
        assert len(calls) == 1
        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute("UPDATE pans SET label = 'Renamed' WHERE is_primary = 1")
        conn.close()
        fresh = cache.get()
        assert fresh is not ledger
        assert cache.derived(fresh, ("x", 1), compute) == 2
        assert len(calls) == 2
    finally:
        cache.close()


def test_ledger_fingerprint_sees_coverage_and_skipped_conflict_writes(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    now = "2026-12-20T00:00:00+00:00"
    with write_tx(conn):
        conn.execute(
            "INSERT INTO pans (pan, label, is_primary, created_at) VALUES ('ABCDE1234F', 'Me', 1, ?)",
            (now,),
        )
        conn.execute(
            "INSERT INTO import_files (sha256, filename, parser_version, source_kind, imported_at, status) "
            "VALUES ('sha', 'f.csv', '1', 'zerodha_tradebook', ?, 'committed')",
            (now,),
        )
        conn.execute(
            "INSERT INTO accounts (kind, institution, external_id, owner_pan, status, created_at) "
            "VALUES ('demat', 'Zerodha', 'Z1', 'ABCDE1234F', 'active', ?)",
            (now,),
        )
    conn.close()
    cache = LedgerCache(cfg.db_path)
    try:
        first = cache.get()
        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute(
                "INSERT INTO import_file_coverage (import_file_id, account_id, coverage_start, coverage_end) "
                "VALUES (1, 1, '2026-01-01', '2026-01-31')"
            )
        conn.close()
        second = cache.get()
        assert second is not first
        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute(
                "INSERT INTO skipped_conflicts (import_file_id, pan, account_kind, account_institution, "
                "account_external_id, incoming_fingerprint, ledger_fingerprint, created_at) "
                "VALUES (1, 'ABCDE1234F', 'demat', 'Zerodha', 'Z1', 'a', 'b', ?)",
                (now,),
            )
        conn.close()
        third = cache.get()
        assert third is not second
    finally:
        cache.close()


def test_overview_report_is_cached_until_relevant_inputs_change(
    tmp_path: Path, monkeypatch
) -> None:
    from chavanni.web.routes import portfolio as portfolio_routes

    cfg, client = _setup(tmp_path)
    original = portfolio_routes.compute_overview
    calls: list[str] = []

    def counted(*args, **kwargs):
        calls.append(str(kwargs.get("period")))
        return original(*args, **kwargs)

    monkeypatch.setattr(portfolio_routes, "compute_overview", counted)
    with client:
        first = client.get("/api/overview?period=ALL")
        second = client.get("/api/overview?period=ALL")
        assert first.status_code == second.status_code == 200
        assert first.json() == second.json()
        assert len(calls) == 1

        # A dismissed note is read by risk notes: it must invalidate without a ledger change.
        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute(
                "INSERT INTO dismissed_notes (note_key, action, until_date, updated_at) "
                "VALUES ('score:test', 'dismiss', NULL, '2026-12-20T00:00:00+00:00')"
            )
        conn.close()
        assert client.get("/api/overview?period=ALL").status_code == 200
        assert len(calls) == 2

        # A ledger table write rebuilds the ledger and drops its cached reports.
        before_value = client.get("/api/overview?period=ALL").json()["net_worth"]
        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute("UPDATE prices SET price = '150'")
        conn.close()
        changed = client.get("/api/overview?period=ALL").json()
        assert len(calls) == 3
        assert changed["net_worth"] != before_value


def test_data_health_report_is_cached_until_settings_runs_or_backups_change(
    tmp_path: Path, monkeypatch
) -> None:
    from chavanni.web.routes import portfolio as portfolio_routes

    cfg, client = _setup(tmp_path)
    original = portfolio_routes.build_data_health
    calls: list[int] = []

    def counted(*args, **kwargs):
        calls.append(1)
        return original(*args, **kwargs)

    monkeypatch.setattr(portfolio_routes, "build_data_health", counted)
    with client:
        assert client.get("/api/data-health").status_code == 200
        assert client.get("/api/data-health").status_code == 200
        assert len(calls) == 1

        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES ('staleness_nav_days', '5', '2026-12-20') "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
        conn.close()
        assert client.get("/api/data-health").status_code == 200
        assert len(calls) == 2

        conn = connect_rw(cfg.db_path)
        with write_tx(conn):
            conn.execute(
                "INSERT INTO job_runs (job_name, status, started_at, finished_at, summary) "
                "VALUES ('sync-nav', 'ok', '2026-12-20T00:00:00+00:00', '2026-12-20T00:00:00+00:00', '{}')"
            )
            conn.execute(
                "INSERT INTO price_feed_candidates (isin, ticker, name, trade_date, kind, source) "
                "VALUES ('INF000A05001', 'TEST', 'Test Fund', '2026-12-18', 'mutual_fund', 'feed')"
            )
        conn.close()
        assert client.get("/api/data-health").status_code == 200
        assert len(calls) == 3

        daily = cfg.backups_dir / "daily"
        daily.mkdir(parents=True, exist_ok=True)
        (daily / "chavanni-2026-12-20.db").write_bytes(b"not a database")
        assert client.get("/api/data-health").status_code == 200
        assert len(calls) == 4


def test_cached_overview_response_still_serializes_dates(tmp_path: Path) -> None:
    _cfg, client = _setup(tmp_path)
    with client:
        data = client.get("/api/overview?period=ALL").json()
        assert data["as_of"] == date.today().isoformat() or isinstance(data["as_of"], str)
        assert json.loads(json.dumps(data)) == data
