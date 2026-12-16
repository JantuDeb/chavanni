"""Regression tests for real-deployment production fixes."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from chavanni.core.config import Config
from chavanni.core.db.connect import connect_rw, write_tx
from chavanni.core.db.migrate import migrate
from chavanni.core.ingest.pipeline import commit_import, preview_import
from chavanni.web.app import create_app
from chavanni.web.auth import create_session, session_cookie_name


def _auth_client(tmp_path: Path) -> tuple[Config, TestClient]:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    sess = create_session(conn, scope="full")
    conn.close()
    app = create_app(cfg)
    client = TestClient(app, base_url="https://localhost")
    client.cookies.set(session_cookie_name(cfg), sess.session_id)
    return cfg, client


def test_freshness_chips_omit_unimported_sources_and_track_imported(tmp_path: Path) -> None:
    cfg, client = _auth_client(tmp_path)
    conn = connect_rw(cfg.db_path)

    # Import only Zerodha CSV; never import CDSL DPC9 or CAS PDF
    z_csv = (
        b"symbol,isin,trade_date,exchange,trade_type,quantity,price,trade_id\n"
        b"INFY,INE009A01021,2026-04-10,NSE,buy,5,1800.00,T1\n"
    )
    prev = preview_import(conn, z_csv, "tradebook.csv")
    commit_import(
        conn,
        cfg,
        prev,
        z_csv,
        pan_confirmations={u.account_key: "ABCDE1234F" for u in prev.unconfirmed_accounts},
    )
    conn.close()

    with client:
        ov = client.get("/api/overview").json()
        kinds = {c["source_kind"]: c for c in ov["freshness_chips"]}
        assert "zerodha_tradebook" in kinds
        assert kinds["zerodha_tradebook"]["stale"] is False
        assert "cdsl_dpc9" not in kinds
        assert "cas_cams" not in kinds
        assert {"sync-nav", "sync-bhavcopy", "sync-benchmark"} <= set(kinds.keys())

        # Now import a CDSL DPC9 file; chip appears and is fresh today, stale if backdated 60 days
        conn = connect_rw(cfg.db_path)
        dpc9 = (
            b"01~1208160012345678~ABCDE1234F~2026-10-31\n"
            b"05~INE009A01021~INFOSYS LTD~CR~2026-04-10~5~1800.00\n"
            b"04~INE009A01021~INFOSYS LTD~5~9000.00~2026-10-31\n"
        )
        prev2 = preview_import(conn, dpc9, "cdsl.dpc9")
        res2 = commit_import(conn, cfg, prev2, dpc9)
        conn.close()

        ov2 = client.get("/api/overview").json()
        kinds2 = {c["source_kind"]: c for c in ov2["freshness_chips"]}
        assert "cdsl_dpc9" in kinds2
        assert kinds2["cdsl_dpc9"]["stale"] is False
        assert kinds2["cdsl_dpc9"]["age_days"] == 0

        # Backdate the CDSL DPC9 import beyond staleness threshold (35d) -> stale=True
        conn = connect_rw(cfg.db_path)
        old_ts = datetime.combine(date.today() - timedelta(days=60), datetime.min.time(), tzinfo=UTC).isoformat()
        with write_tx(conn):
            conn.execute("UPDATE import_files SET imported_at = ? WHERE id = ?", (old_ts, res2.import_file_id))
        conn.close()

        ov3 = client.get("/api/overview").json()
        kinds3 = {c["source_kind"]: c for c in ov3["freshness_chips"]}
        assert kinds3["cdsl_dpc9"]["stale"] is True
        assert kinds3["cdsl_dpc9"]["age_days"] == 60
