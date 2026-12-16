"""Tests for DB-backed IST cron scheduler, schedule API, sync-all benchmark, and batch commit."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from chavanni.core.config import Config
from chavanni.core.db.connect import connect_rw
from chavanni.core.db.migrate import migrate
from chavanni.core.ingest.pipeline import commit_import, preview_import
from chavanni.core.jobs import run_job
from chavanni.core.scheduler import IST, cron_matches, next_run_ist, validate_cron
from chavanni.web.app import create_app
from chavanni.web.auth import create_session, session_cookie_name


def test_cron_validation_matching_and_next_run() -> None:
    assert validate_cron("  */15   19  *  *   1-5 ") == "*/15 19 * * 1-5"

    # Sunday matches both 0 and 7
    sun = datetime(2026, 12, 13, 4, 0, tzinfo=IST)
    assert cron_matches("0 4 * * 0", sun) is True
    assert cron_matches("0 4 * * 7", sun) is True
    assert cron_matches("0 4 * * 1-5", sun) is False

    # Weekdays 19:00 IST
    mon = datetime(2026, 12, 14, 19, 0, tzinfo=IST)
    assert cron_matches("0 19 * * 1-5", mon) is True
    assert cron_matches("*/15 19 * * 1-5", datetime(2026, 12, 14, 19, 30, tzinfo=IST)) is True

    # Standard cron DOM + DOW OR semantics when both are restricted
    fri_15 = datetime(2026, 5, 15, 6, 0, tzinfo=IST)
    wed_15 = datetime(2026, 4, 15, 6, 0, tzinfo=IST)
    mon_04 = datetime(2026, 4, 13, 6, 0, tzinfo=IST)
    assert cron_matches("0 6 15 * 1", fri_15) is True  # DOM matches
    assert cron_matches("0 6 15 * 1", mon_04) is True  # DOW matches
    assert cron_matches("0 6 15 * 1", wed_15) is True  # DOM matches

    nxt = next_run_ist("30 23 * * *", after=datetime(2026, 12, 16, 23, 30, tzinfo=IST))
    assert nxt == datetime(2026, 12, 17, 23, 30, tzinfo=IST)

    for bad in ("* * *", "60 12 * * *", "0 24 * * *", "0 12 32 * *", "0 12 * * 9", "0 12 * * 5-2"):
        try:
            validate_cron(bad)
            raise AssertionError(f"Expected ValueError for cron {bad!r}")
        except ValueError:
            pass


def test_settings_schedule_api_crud_and_validation(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    sess = create_session(conn, scope="full")
    conn.close()

    app = create_app(cfg)
    with TestClient(app, base_url="https://localhost") as client:
        client.cookies.set(session_cookie_name(cfg), sess.session_id)
        hdrs = {"Origin": "https://localhost"}

        r0 = client.get("/api/settings/summary")
        assert r0.status_code == 200
        jobs = r0.json()["scheduled_jobs"]
        by_name = {j["job_name"]: j for j in jobs}
        assert {"sync-bhavcopy", "sync-nav", "sync-benchmark", "sync-mf-portfolios", "backup"} <= set(
            by_name.keys()
        )
        assert by_name["sync-nav"]["enabled"] is True
        assert by_name["sync-nav"]["next_run_at"] is not None

        # Pause sync-nav and update its cron
        r1 = client.put(
            "/api/settings/schedules/sync-nav",
            json={"enabled": False, "cron": "15 22 * * 1-5"},
            headers=hdrs,
        )
        assert r1.status_code == 200
        b1 = r1.json()
        assert b1["enabled"] is False
        assert b1["cron"] == "15 22 * * 1-5"
        assert b1["next_run_at"] is None

        # Re-enable and verify next_run_at recomputes
        r2 = client.put(
            "/api/settings/schedules/sync-nav",
            json={"enabled": True, "cron": "15 22 * * 1-5"},
            headers=hdrs,
        )
        assert r2.status_code == 200
        assert r2.json()["enabled"] is True
        assert r2.json()["next_run_at"] is not None

        # Bad cron -> 400
        r_bad = client.put(
            "/api/settings/schedules/sync-nav",
            json={"enabled": True, "cron": "99 * * * *"},
            headers=hdrs,
        )
        assert r_bad.status_code == 400

        # Unknown job -> 404
        r_unk = client.put(
            "/api/settings/schedules/not-a-job",
            json={"enabled": True, "cron": "0 12 * * *"},
            headers=hdrs,
        )
        assert r_unk.status_code == 404


def test_sync_all_includes_benchmark_and_survives_benchmark_error(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)

    with (
        patch("chavanni.core.jobs.sync_amfi_nav", return_value={"prices_upserted": 10}) as m_nav,
        patch("chavanni.core.jobs.sync_nse_bhavcopy", return_value={"prices_upserted": 5}) as m_bhav,
        patch("chavanni.core.jobs.sync_nifty_benchmark", side_effect=RuntimeError("Yahoo offline")),
    ):
        res = run_job(cfg, "sync-all")
        assert res.status == "ok"
        assert m_nav.called and m_bhav.called
        assert res.summary["sync_nav"] == {"prices_upserted": 10}
        assert res.summary["sync_bhavcopy"] == {"prices_upserted": 5}
        assert "Yahoo offline" in str(res.summary["sync_benchmark"]["error"])


def test_batch_preview_then_sequential_commit_deduplicates_overlap(tmp_path: Path) -> None:
    """Previewing two overlapping Zerodha exports first, then committing sequentially, deduplicates cleanly."""
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    try:
        fy1 = (
            b"symbol,isin,trade_date,exchange,segment,trade_type,quantity,price,trade_id\n"
            b"INFY,INE009A01021,2024-05-02,NSE,EQ,buy,10,1450.00,TR101\n"
            b"TCS,INE467B01029,2025-03-20,NSE,EQ,buy,5,3900.00,TR102\n"
        )
        # Overlap contains TR102 again plus a new trade TR103
        fy2 = (
            b"symbol,isin,trade_date,exchange,segment,trade_type,quantity,price,trade_id\n"
            b"TCS,INE467B01029,2025-03-20,NSE,EQ,buy,5,3900.00,TR102\n"
            b"HDFCBANK,INE040A01034,2025-06-10,NSE,EQ,buy,8,1750.00,TR103\n"
        )

        # Preview BOTH before committing either
        p1 = preview_import(conn, fy1, "tradebook-2024.csv")
        p2 = preview_import(conn, fy2, "tradebook-2025.csv")
        assert p1.new_count == 2 and p2.new_count == 2

        pan_map = {u.account_key: "ABCDE1234F" for u in [*p1.unconfirmed_accounts, *p2.unconfirmed_accounts]}
        c1 = commit_import(conn, cfg, p1, fy1, pan_confirmations=pan_map)
        c2 = commit_import(conn, cfg, p2, fy2, pan_confirmations=pan_map)
        assert c1.inserted_events == 2
        assert c2.inserted_events == 1
        assert c2.skipped_duplicates == 1

        total_events = conn.execute("SELECT count(*) FROM ledger_events").fetchone()[0]
        assert total_events == 3
    finally:
        conn.close()
