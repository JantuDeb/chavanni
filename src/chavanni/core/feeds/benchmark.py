"""Free Nifty 50 benchmark index historical close sync."""

from __future__ import annotations

import math
import sqlite3
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

import httpx

from chavanni.core.db.connect import write_tx

NIFTY_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=10y&interval=1d"
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0 Safari/537.36"}


def sync_nifty_benchmark(
    conn: sqlite3.Connection,
    http: httpx.Client | None = None,
) -> dict[str, int]:
    """Ensure BENCHMARK:NIFTY50 instrument exists and sync daily index closes."""
    own_client = http is None
    client = http or httpx.Client(timeout=30.0, follow_redirects=True, headers=HEADERS)
    try:
        resp = client.get(NIFTY_CHART_URL)
        resp.raise_for_status()
        payload = resp.json()
    finally:
        if own_client:
            client.close()

    result = (payload.get("chart") or {}).get("result") or []
    if not result:
        return {"prices_upserted": 0}

    timestamps = result[0].get("timestamp") or []
    closes = ((result[0].get("indicators") or {}).get("quote") or [{}])[0].get("close") or []

    with write_tx(conn):
        row = conn.execute(
            "SELECT id FROM instruments WHERE kind = 'benchmark' AND ticker = 'NIFTY50'"
        ).fetchone()
        if row is None:
            cur = conn.execute(
                """
                INSERT INTO instruments (kind, ticker, exchange, name, currency)
                VALUES ('benchmark', 'NIFTY50', 'NSE', 'Nifty 50 TRI Proxy', 'INR')
                """
            )
            bench_id = int(cur.lastrowid)
        else:
            bench_id = int(row["id"])

        upserted = 0
        ist = ZoneInfo("Asia/Kolkata")
        for ts, close in zip(timestamps, closes, strict=False):
            if ts is None or close is None:
                continue
            try:
                close_f = float(close)
            except (TypeError, ValueError):
                continue
            if not math.isfinite(close_f) or close_f <= 0:
                continue
            d = datetime.fromtimestamp(int(ts), tz=ist).date().isoformat()
            px = Decimal(str(round(close_f, 2)))
            conn.execute(
                """
                INSERT INTO prices (instrument_id, as_of, source, price, currency)
                VALUES (?, ?, 'yahoo_nse', ?, 'INR')
                ON CONFLICT(instrument_id, as_of, source) DO UPDATE SET
                    price = excluded.price
                """,
                (bench_id, d, str(px)),
            )
            upserted += 1

    return {"prices_upserted": upserted}
