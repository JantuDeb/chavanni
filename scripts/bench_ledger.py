"""Synthetic large-portfolio benchmark for ledger load, holdings, TWR and /api/overview.

Usage: uv run python scripts/bench_ledger.py [--schemes 25] [--years 10]
Creates an isolated temp database; never touches your real data directory.
"""

from __future__ import annotations

import argparse
import os
import random
import tempfile
import time
from datetime import UTC, date, datetime, timedelta
from pathlib import Path


def build_db(db_path: Path, schemes: int, years: int) -> int:
    from chavanni.core.db.connect import connect_rw, write_tx
    from chavanni.core.db.migrate import migrate

    migrate(db_path)
    conn = connect_rw(db_path)
    rnd = random.Random(42)
    now = datetime.now(UTC).isoformat()
    today = date.today()
    start = date(today.year - years, today.month, 1)
    n_events = 0
    with write_tx(conn):
        conn.execute("INSERT INTO pans (pan, label, is_primary, created_at) VALUES ('ABCDE1234F','Me',1,?)", (now,))
        conn.execute(
            "INSERT INTO import_files (sha256, filename, parser_version, source_kind, imported_at) "
            "VALUES ('x','bench.pdf','v1','cas_cams',?)",
            (now,),
        )
        bench = conn.execute(
            "INSERT INTO instruments (kind, ticker, exchange, name) VALUES ('benchmark','NIFTY50','NSE','Nifty 50')"
        ).lastrowid
        days = (today - start).days + 1
        px = 8000.0
        for i in range(days):
            d = start + timedelta(days=i)
            if d.weekday() >= 5:
                continue
            px *= 1 + rnd.gauss(0.0004, 0.01)
            conn.execute(
                "INSERT INTO prices (instrument_id, as_of, source, price) VALUES (?,?,?,?)",
                (bench, d.isoformat(), "yahoo_nse", f"{px:.2f}"),
            )
        for s in range(schemes):
            acc = conn.execute(
                "INSERT INTO accounts (kind, institution, external_id, owner_pan, owner_confirmed_at, created_at) "
                "VALUES ('mf_folio', ?, ?, 'ABCDE1234F', ?, ?)",
                (f"AMC {s}", f"F{s}", now, now),
            ).lastrowid
            inst = conn.execute(
                "INSERT INTO instruments (kind, isin, amfi_code, name, category, sub_category, plan_type) "
                "VALUES ('mutual_fund', ?, ?, ?, 'Equity Scheme', 'Flexi Cap Fund', 'direct')",
                (f"INF{s:09d}", str(100000 + s), f"Scheme {s} Direct Growth"),
            ).lastrowid
            nav = 10.0 + s
            navs: dict[date, float] = {}
            for i in range(days):
                d = start + timedelta(days=i)
                if d.weekday() >= 5:
                    continue
                nav *= 1 + rnd.gauss(0.0005, 0.009)
                navs[d] = nav
                conn.execute(
                    "INSERT INTO prices (instrument_id, as_of, source, price) VALUES (?,?,?,?)",
                    (inst, d.isoformat(), "amfi", f"{nav:.4f}"),
                )
            nav_days = sorted(navs)
            occ = 0
            for m in range(years * 12):
                y, mo = divmod(start.month - 1 + m, 12)
                d = date(start.year + y, mo + 1, rnd.randint(1, 28))
                d = next((nd for nd in nav_days if nd >= d), None)
                if d is None or d > today:
                    continue
                amt = 5000.0
                qty = amt / navs[d]
                etype = "BUY"
                if m % 17 == 16:
                    etype, amt, qty = "REDEMPTION", 20000.0, 20000.0 / navs[d]
                conn.execute(
                    "INSERT INTO ledger_events (event_type, account_id, instrument_id, trade_date, quantity, price, "
                    "amount, source_kind, import_file_id, dedup_key, occurrence_index, created_at) "
                    "VALUES (?,?,?,?,?,?,?,'cas_cams',1,?,?,?)",
                    (etype, acc, inst, d.isoformat(), f"{qty:.3f}", f"{navs[d]:.4f}", f"{amt:.2f}",
                     f"{d}-{m}", occ, now),
                )
                occ += 1
                n_events += 1
    conn.close()
    return n_events


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--schemes", type=int, default=25)
    ap.add_argument("--years", type=int, default=10)
    args = ap.parse_args()

    tmp = Path(tempfile.mkdtemp(prefix="chavanni-bench-"))
    os.environ["CHAVANNI_DATA_DIR"] = str(tmp / "data")
    os.environ["CHAVANNI_CONFIG_DIR"] = str(tmp / "config")
    os.environ["CHAVANNI_COOKIE_SECURE"] = "0"
    from chavanni.core.analytics.returns import twr_and_series
    from chavanni.core.config import Config
    from chavanni.core.db.connect import connect_rw
    from chavanni.core.ledger.engine import compute_holdings, load_ledger, replay_lots

    cfg = Config.load()
    cfg.ensure_dirs()
    t0 = time.perf_counter()
    n = build_db(cfg.db_path, args.schemes, args.years)
    print(f"built {n} events in {time.perf_counter() - t0:.1f}s at {cfg.db_path}")

    conn = connect_rw(cfg.db_path)
    t = time.perf_counter()
    ledger = load_ledger(conn)
    print(f"load_ledger       {time.perf_counter() - t:7.3f}s")
    t = time.perf_counter()
    rep = replay_lots(ledger)
    print(f"replay_lots       {time.perf_counter() - t:7.3f}s")
    t = time.perf_counter()
    compute_holdings(ledger, rep)
    print(f"compute_holdings  {time.perf_counter() - t:7.3f}s")
    today = date.today()
    for label, start in (("1Y", today - timedelta(days=365)), ("ALL", date(1990, 1, 1))):
        t = time.perf_counter()
        res = twr_and_series(ledger, start, today)
        print(f"twr {label:<4}          {time.perf_counter() - t:7.3f}s  points={len(res.points)} twr={res.twr_pct} bench={res.benchmark_twr_pct}")

    from fastapi.testclient import TestClient

    from chavanni.web.app import create_app
    from chavanni.web.auth import create_session, session_cookie_name

    sess = create_session(conn, scope="full")
    client = TestClient(create_app(cfg))
    client.cookies.set(session_cookie_name(cfg), sess.session_id)
    for path in ("/api/overview?period=1Y", "/api/overview?period=ALL", "/api/holdings", "/api/reconcile",
                 "/api/analytics/look-through", "/api/events"):
        t = time.perf_counter()
        r = client.get(path)
        print(f"GET {path:<32} {r.status_code} {time.perf_counter() - t:7.3f}s")


if __name__ == "__main__":
    main()
