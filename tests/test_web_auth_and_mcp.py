"""Tests for Web API security/auth, recovery scope, endpoints, and read-only stdio MCP server."""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from chavanni.core.config import Config
from chavanni.core.db.connect import connect_rw
from chavanni.core.db.migrate import migrate
from chavanni.core.seed_demo import seed_demo_data
from chavanni.mcp.server import create_mcp_server
from chavanni.web.app import create_app
from chavanni.web.auth import (
    _generate_recovery_key,
    create_session,
    issue_bootstrap_token,
    session_cookie_name,
)


def test_web_auth_boundaries_and_portfolio_endpoints(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    seed_demo_data(conn)
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        rec_key = _generate_recovery_key(conn)
        conn.execute("COMMIT")
    tok = issue_bootstrap_token(conn)
    assert len(tok) > 10
    sess = create_session(conn, scope="full")
    conn.close()

    app = create_app(cfg)
    client = TestClient(app, base_url="https://localhost")

    # /api/health returns strictly {"status": "ok"}
    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.json() == {"status": "ok"}

    # Protected routes reject unauthenticated access
    assert client.get("/api/overview").status_code == 401
    assert client.get("/api/holdings").status_code == 401
    assert client.get("/api/gains?fy=2026-27&pan=ABCDE1234F").status_code == 401

    # Recovery key creates passkey_recovery_only session that cannot read portfolio data
    r_rec = client.post("/api/auth/recovery/login", json={"recovery_key": rec_key})
    assert r_rec.status_code == 200
    assert r_rec.json()["scope"] == "passkey_recovery_only"
    assert client.get("/api/overview").status_code == 403

    # Origin header CSRF check blocks foreign origins
    r_bad_origin = client.post(
        "/api/auth/logout",
        headers={"Origin": "https://evil.example.com"},
    )
    assert r_bad_origin.status_code == 403

    # Full session cookie unlocks all endpoints
    client.cookies.clear()
    client.cookies.set(session_cookie_name(cfg), sess.session_id)
    ov = client.get("/api/overview")
    assert ov.status_code == 200
    ov_json = ov.json()
    assert float(ov_json["net_worth"]) > 0
    assert "TWR · portfolio" in ov_json["lead_sentence"]

    hs = client.get("/api/holdings").json()
    assert len(hs) >= 14
    first_id = hs[0]["instrument_id"]
    det = client.get(f"/api/holdings/{first_id}")
    assert det.status_code == 200
    assert len(det.json()["lots"]) >= 1

    csv_resp = client.get("/api/gains/schedule-112a.csv?fy=2026-27&pan=ABCDE1234F")
    assert csv_resp.status_code == 200
    assert "ISIN Code" in csv_resp.text

    # Preview -> Commit -> Reverse over HTTP
    z_csv = (
        b"symbol,isin,trade_date,exchange,trade_type,quantity,price,trade_id\n"
        b"TCS,INE467B01029,2026-10-05,NSE,buy,5,4100.00,Z99\n"
    )
    prev_r = client.post(
        "/api/imports/preview",
        files={"file": ("z.csv", z_csv, "text/csv")},
        headers={"Origin": "https://localhost"},
    )
    assert prev_r.status_code == 200
    prev_data = prev_r.json()
    assert prev_data["new_count"] == 1
    acc_key = prev_data["unconfirmed_accounts"][0]["account_key"]

    comm_r = client.post(
        "/api/imports/commit",
        json={
            "preview_token": prev_data["preview_token"],
            "pan_confirmations": {acc_key: "ABCDE1234F"},
        },
        headers={"Origin": "https://localhost"},
    )
    assert comm_r.status_code == 200
    imp_id = comm_r.json()["import_file_id"]
    assert comm_r.json()["inserted_events"] == 1

    rev_r = client.post(
        f"/api/imports/{imp_id}/reverse",
        headers={"Origin": "https://localhost"},
    )
    assert rev_r.status_code == 200
    assert rev_r.json()["reversed_events"] == 1

    # Manual event, search, note dismiss, and ledger CSV export
    man_r = client.post(
        "/api/manual-events",
        json={
            "pan": "ABCDE1234F",
            "kind": "ppf",
            "name": "Public Provident Fund",
            "event_type": "CONTRIBUTION",
            "trade_date": "2026-04-05",
            "quantity": "1",
            "price": "1",
            "amount": "50000",
        },
        headers={"Origin": "https://localhost"},
    )
    assert man_r.status_code == 200
    srch = client.get("/api/instruments/search?q=HDFC")
    assert srch.status_code == 200 and len(srch.json()) >= 1
    dis = client.post(
        "/api/notes/plan:regular_drag/dismiss",
        json={"action": "snooze", "snooze_days": 7},
        headers={"Origin": "https://localhost"},
    )
    assert dis.status_code == 200
    exp = client.get("/api/export/ledger.csv")
    assert exp.status_code == 200 and "trade_date" in exp.text


def test_mcp_readonly_tools(tmp_path: Path) -> None:
    cfg = Config.load(data_dir=tmp_path / "data", config_dir=tmp_path / "cfg")
    cfg.ensure_dirs()
    migrate(cfg.db_path)
    conn = connect_rw(cfg.db_path)
    seed_demo_data(conn)
    conn.close()

    mcp = create_mcp_server(cfg)
    tools = asyncio.run(mcp.list_tools())
    tool_names = {t.name for t in tools}
    assert {
        "get_overview",
        "get_holdings",
        "get_lots",
        "list_events",
        "get_reconcile_status",
        "get_job_status",
        "get_realized_gains",
        "get_tax_harvesting",
        "get_look_through",
    }.issubset(tool_names)

    res = asyncio.run(mcp.call_tool("get_overview", {}))
    assert res is not None
