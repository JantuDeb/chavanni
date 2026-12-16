"""Regression tests for real-deployment production fixes."""

from __future__ import annotations

import sqlite3
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
import zstandard as zstd
from fastapi.testclient import TestClient

from chavanni.core.analytics.lookthrough import compute_look_through
from chavanni.core.config import Config
from chavanni.core.db.connect import connect_rw, write_tx
from chavanni.core.db.migrate import migrate
from chavanni.core.feeds.mf_portfolios import sync_mf_portfolios
from chavanni.core.ingest.pipeline import commit_import, preview_import
from chavanni.core.ledger.engine import load_ledger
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


def _write_zst_sqlite(db_path: Path, zst_path: Path, setup_fn) -> None:
    ext = sqlite3.connect(str(db_path))
    setup_fn(ext)
    ext.commit()
    ext.close()
    zst_path.write_bytes(zstd.ZstdCompressor().compress(db_path.read_bytes()))


def test_mf_portfolios_captn3m0_schema_overlap_and_error_on_unknown(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)

    now = "2026-12-01T00:00:00Z"
    with write_tx(conn):
        conn.execute(
            "INSERT INTO pans (pan, label, is_primary, created_at) VALUES ('ABCDE1234F', 'Self', 1, ?)",
            (now,),
        )
        acc_id = int(
            conn.execute(
                "INSERT INTO accounts (kind, institution, external_id, owner_pan, holding_pattern, created_at) "
                "VALUES ('mf_folio', 'PPFAS', '12345', 'ABCDE1234F', 'single', ?)",
                (now,),
            ).lastrowid
        )
        demat_id = int(
            conn.execute(
                "INSERT INTO accounts (kind, institution, external_id, owner_pan, holding_pattern, created_at) "
                "VALUES ('demat', 'Zerodha', 'Z1', 'ABCDE1234F', 'single', ?)",
                (now,),
            ).lastrowid
        )
        mf1 = int(
            conn.execute(
                "INSERT INTO instruments (kind, isin, amfi_code, exchange, name, amc, currency) "
                "VALUES ('mutual_fund', 'INF879O01027', '122639', 'AMFI', 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth', 'PPFAS Mutual Fund', 'INR')"
            ).lastrowid
        )
        mf2 = int(
            conn.execute(
                "INSERT INTO instruments (kind, isin, amfi_code, exchange, name, amc, currency) "
                "VALUES ('mutual_fund', 'INF109K01Z48', '120586', 'AMFI', 'ICICI Prudential Bluechip Fund - Direct Plan - Growth', 'ICICI Prudential Mutual Fund', 'INR')"
            ).lastrowid
        )
        mf_fof = int(
            conn.execute(
                "INSERT INTO instruments (kind, isin, amfi_code, exchange, name, amc, currency) "
                "VALUES ('mutual_fund', 'INF247L01718', '145552', 'AMFI', 'Motilal Oswal Nasdaq 100 FOF - Direct Plan - Growth', 'Motilal Oswal', 'INR')"
            ).lastrowid
        )
        eq1 = int(
            conn.execute(
                "INSERT INTO instruments (kind, isin, ticker, exchange, name, currency) "
                "VALUES ('equity', 'INE040A01034', 'HDFCBANK', 'NSE', 'HDFC Bank Ltd', 'INR')"
            ).lastrowid
        )
        for iid, aid, amt, qty, px in [
            (mf1, acc_id, "100000", "1000", "100"),
            (mf2, acc_id, "100000", "1000", "100"),
            (mf_fof, acc_id, "50000", "1000", "50"),
            (eq1, demat_id, "20000", "10", "2000"),
        ]:
            conn.execute(
                "INSERT INTO ledger_events (event_type, account_id, instrument_id, trade_date, quantity, price, amount, fees, source_kind, dedup_key, occurrence_index, created_at) "
                "VALUES ('BUY', ?, ?, '2026-04-01', ?, ?, ?, '0', 'manual', ?, 0, ?)",
                (aid, iid, qty, px, amt, f"k_{iid}", now),
            )
            conn.execute(
                "INSERT INTO prices (instrument_id, as_of, source, price, currency) VALUES (?, '2026-12-15', 'amfi_nav', ?, 'INR')",
                (iid, px),
            )

    zst_path = tmp_path / "portfolio.db.zst"

    def _build_captn3m0(ext: sqlite3.Connection) -> None:
        ext.execute("CREATE TABLE schemes (scheme_id TEXT PRIMARY KEY, amc TEXT, name TEXT)")
        ext.execute(
            "CREATE TABLE holdings (scheme_id TEXT, period TEXT, as_on TEXT, section TEXT, subsection TEXT, "
            "name TEXT, isin TEXT, industry_rating TEXT, quantity REAL, market_value_lakh REAL, pct_nav REAL, ytm REAL)"
        )
        ext.executemany(
            "INSERT INTO schemes VALUES (?, ?, ?)",
            [
                ("PPFAS_FLEXI", "PPFAS Mutual Fund", "Parag Parikh Flexi Cap Fund"),
                ("ICICI_BLUE", "ICICI Prudential Mutual Fund", "ICICI Pru Bluechip Fund"),
                ("MOTILAL_NASDAQ_ACTIVE", "Motilal Oswal", "Motilal Oswal Nasdaq 100"),  # Must NOT match FoF
            ],
        )
        # PPFAS: old period 2026-10 + latest period 2026-11 (percentage pct_nav, hedged & debt rows)
        ext.executemany(
            "INSERT INTO holdings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                ("PPFAS_FLEXI", "2026-10", "2026-10-31", "Equity & Equity Related", "Listed", "HDFC Bank Ltd", "INE040A01034", "Banks", 100, 10, 5.0, None),
                ("PPFAS_FLEXI", "2026-11", "2026-11-30", "Equity & Equity Related", "Listed", "HDFC Bank Ltd", "INE040A01034", "Banks", 100, 10, 8.5, None),
                ("PPFAS_FLEXI", "2026-11", "2026-11-30", "Equity & Equity Related", "Listed", "Infosys Ltd", "INE009A01021", "IT - Software", 50, 8, 6.0, None),
                ("PPFAS_FLEXI", "2026-11", "2026-11-30", "Derivatives", "Stock Futures", "HDFC Bank Futures", "INE040A01034_FUT", "Banks", 10, 2, 4.0, None),
                ("PPFAS_FLEXI", "2026-11", "2026-11-30", "Debt", "TREPS", "TREPS", "TREPS0001", "Sovereign", 1, 5, 5.0, 6.5),
                # ICICI Bluechip: fractional weights (0.075, 0.05 -> scaled x100 to 7.5%, 5.0%)
                ("ICICI_BLUE", "2026-11", "2026-11-30", "Equity & Equity Related", "Listed", "HDFC Bank Ltd", "INE040A01034", "Banks", 100, 10, 0.075, None),
                ("ICICI_BLUE", "2026-11", "2026-11-30", "Equity & Equity Related", "Listed", "ICICI Bank Ltd", "INE090A01021", "Banks", 80, 9, 0.05, None),
                # Motilal non-FoF should not match FoF
                ("MOTILAL_NASDAQ_ACTIVE", "2026-11", "2026-11-30", "Equity & Equity Related", "Listed", "Reliance Ind", "INE002A01018", "Oil, Gas & Consumable Fuels", 10, 5, 10.0, None),
            ],
        )

    _write_zst_sqlite(tmp_path / "ext_port.db", zst_path, _build_captn3m0)
    res = sync_mf_portfolios(conn, local_zst_path=zst_path)
    assert res["held_schemes"] == 3
    assert res["matched_schemes"] == 2
    assert res["holdings_upserted"] == 6
    assert res["equity_sectors_backfilled"] >= 1

    # Direct equity HDFC Bank sector was backfilled from portfolio disclosures
    hdfc_sec = conn.execute("SELECT sector FROM instruments WHERE id = ?", (eq1,)).fetchone()["sector"]
    assert hdfc_sec == "Banks"

    ledger = load_ledger(conn, as_of=date(2026, 12, 16))
    lt = compute_look_through(ledger)
    assert len(lt.mf_schemes) == 2
    assert lt.effective_stocks is not None and lt.effective_stocks > Decimal("1")
    assert lt.top_10_concentration_pct is not None and lt.top_10_concentration_pct > Decimal("0")
    pair = next(
        c for c in lt.overlap_matrix if c.scheme_a_id == mf1 and c.scheme_b_id == mf2
    )
    assert pair.common_stocks == 1
    assert pair.overlap_pct == Decimal("7.5")
    assert any(s.label == "Banks" for s in lt.sector_allocation)

    # Unsupported schema raises RuntimeError instead of silently succeeding with 0 rows
    bad_zst = tmp_path / "bad_port.db.zst"
    _write_zst_sqlite(tmp_path / "bad.db", bad_zst, lambda c: c.execute("CREATE TABLE weird (x INT)"))
    with pytest.raises(RuntimeError, match="Unsupported portfolio.db schema"):
        sync_mf_portfolios(conn, local_zst_path=bad_zst)
    conn.close()

