"""Offline monthly MF portfolio disclosure bulk sync (captn3m0/india-mutual-funds-info)."""

from __future__ import annotations

import io
import re
import sqlite3
import tempfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

import httpx
import zstandard as zstd

from chavanni.core.db.connect import write_tx

PORTFOLIO_DB_RELEASE_API = (
    "https://api.github.com/repos/captn3m0/india-mutual-funds-info/releases/latest"
)
MAX_DECOMPRESSED_BYTES = 500 * 1024 * 1024


def sync_mf_portfolios(
    conn: sqlite3.Connection,
    http: httpx.Client | None = None,
    *,
    local_zst_path: Path | None = None,
) -> dict[str, int]:
    """Import latest-month underlying stock holdings for held MFs from portfolio.db.zst."""
    held = conn.execute(
        """
        SELECT DISTINCT i.id, i.isin, i.amfi_code, i.name
        FROM instruments i
        JOIN ledger_events le ON le.instrument_id = i.id
        WHERE i.kind = 'mutual_fund'
        """
    ).fetchall()
    if not held:
        return {"held_schemes": 0, "holdings_upserted": 0}

    isin_to_id = {str(r["isin"]): int(r["id"]) for r in held if r["isin"]}
    if local_zst_path is not None:
        zst_bytes = local_zst_path.read_bytes()
    else:
        own_client = http is None
        client = http or httpx.Client(timeout=120.0, follow_redirects=True)
        try:
            rel = client.get(PORTFOLIO_DB_RELEASE_API)
            rel.raise_for_status()
            assets = rel.json().get("assets", [])
            dl_url = next(
                (a["browser_download_url"] for a in assets if a["name"].endswith(".db.zst")),
                None,
            )
            if not dl_url:
                raise RuntimeError("No .db.zst asset in captn3m0/india-mutual-funds-info release.")
            resp = client.get(dl_url)
            resp.raise_for_status()
            zst_bytes = resp.content
        finally:
            if own_client:
                client.close()

    dctx = zstd.ZstdDecompressor()
    upserted = 0
    with tempfile.NamedTemporaryFile(suffix=".db") as tmp_db:
        with dctx.stream_reader(io.BytesIO(zst_bytes)) as reader:
            total = 0
            while True:
                chunk = reader.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_DECOMPRESSED_BYTES:
                    raise ValueError("Decompressed portfolio.db exceeds safety cap.")
                tmp_db.write(chunk)
        tmp_db.flush()

        ext = sqlite3.connect(f"file:{tmp_db.name}?mode=ro", uri=True)
        ext.row_factory = sqlite3.Row
        try:
            cols = {
                r["name"] for r in ext.execute("PRAGMA table_info(holdings)").fetchall()
            }
            req_cols = {"scheme_isin", "month", "isin", "name", "pct_nav", "industry", "asset_type"}
            if req_cols <= cols:
                isins = list(isin_to_id.keys())
                ph = ",".join("?" for _ in isins)
                rows = ext.execute(
                    f"""
                    SELECT scheme_isin, month, isin, name, pct_nav, industry, asset_type
                    FROM holdings WHERE scheme_isin IN ({ph})
                    """,
                    isins,
                ).fetchall()
                with write_tx(conn):
                    for r in rows:
                        scheme_id = isin_to_id.get(str(r["scheme_isin"]))
                        if scheme_id is None or not r["isin"]:
                            continue
                        month_str = str(r["month"] or "").strip()[:7]
                        if not re.match(r"^\d{4}-\d{2}$", month_str):
                            continue
                        try:
                            w = Decimal(str(r["pct_nav"] or "0"))
                        except InvalidOperation:
                            continue
                        if not w.is_finite() or w <= Decimal("0"):
                            continue
                        asset_t = str(r["asset_type"] or "equity").lower().strip()
                        is_hedged = 1 if "hedg" in asset_t or "deriv" in asset_t else 0
                        norm_asset = (
                            "equity"
                            if ("equity" in asset_t or asset_t in ("eq", "stock", "stocks"))
                            else asset_t
                        )
                        conn.execute(
                            """
                            INSERT INTO mf_portfolio_holdings (
                                scheme_id, month, holding_isin, holding_name, weight,
                                asset_type, sector, is_hedged, source
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'india_mf_info')
                            ON CONFLICT(scheme_id, month, holding_isin, source) DO UPDATE SET
                                holding_name = excluded.holding_name,
                                weight = excluded.weight,
                                asset_type = excluded.asset_type,
                                sector = excluded.sector,
                                is_hedged = excluded.is_hedged
                            """,
                            (
                                scheme_id,
                                month_str,
                                str(r["isin"]).upper(),
                                str(r["name"] or r["isin"]),
                                str(w),
                                norm_asset,
                                r["industry"],
                                is_hedged,
                            ),
                        )
                        upserted += 1
        finally:
            ext.close()

    return {"held_schemes": len(isin_to_id), "holdings_upserted": upserted}
