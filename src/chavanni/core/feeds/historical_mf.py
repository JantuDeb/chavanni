"""Bulk historical MF NAV and 31-Jan-2018 FMV sync (captn3m0/historical-mf-data + casparser-isin)."""

from __future__ import annotations

import io
import sqlite3
import tempfile
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path

import httpx
import zstandard as zstd
from casparser_isin import MFISINDb

from chavanni.core.db.connect import write_tx

HISTORICAL_MF_RELEASE_API = (
    "https://api.github.com/repos/captn3m0/historical-mf-data/releases/latest"
)
MAX_DECOMPRESSED_BYTES = 800 * 1024 * 1024  # 800 MB cap


def seed_2018_fmvs_offline(conn: sqlite3.Connection) -> int:
    """Seed 31-Jan-2018 grandfathering NAVs for held MFs from offline casparser-isin DB."""
    mf_rows = conn.execute(
        "SELECT id, isin FROM instruments WHERE kind = 'mutual_fund' AND isin IS NOT NULL"
    ).fetchall()
    updated = 0
    with MFISINDb() as isin_db, write_tx(conn):
        for r in mf_rows:
            nav = isin_db.nav_lookup(r["isin"])
            if nav is not None and nav > Decimal("0"):
                conn.execute(
                    """
                    INSERT INTO nav_2018_01_31 (instrument_id, fmv, source)
                    VALUES (?, ?, 'casparser_isin')
                    ON CONFLICT(instrument_id) DO NOTHING
                    """,
                    (r["id"], str(nav)),
                )
                updated += 1
    return updated


def sync_historical_mf_navs(
    conn: sqlite3.Connection,
    http: httpx.Client | None = None,
    *,
    local_zst_path: Path | None = None,
    lookback_years: int = 5,
) -> dict[str, int]:
    """Import historical NAVs for held MF schemes from bulk funds.db.zst + offline 2018 FMVs."""
    fmv_seeded = seed_2018_fmvs_offline(conn)

    held = conn.execute(
        """
        SELECT DISTINCT i.id, i.isin, i.amfi_code
        FROM instruments i
        JOIN ledger_events le ON le.instrument_id = i.id
        WHERE i.kind IN ('mutual_fund', 'etf')
        """
    ).fetchall()
    if not held:
        return {"fmv_2018_seeded": fmv_seeded, "held_schemes": 0, "prices_upserted": 0}

    amfi_to_id = {str(r["amfi_code"]): int(r["id"]) for r in held if r["amfi_code"]}
    isin_to_id = {str(r["isin"]): int(r["id"]) for r in held if r["isin"]}
    missing_amfi = [
        (int(r["id"]), str(r["isin"]))
        for r in held
        if not r["amfi_code"] and r["isin"]
    ]
    if missing_amfi:
        try:
            with MFISINDb() as isin_db:
                for iid, isin_val in missing_amfi:
                    try:
                        info = isin_db.direct_isin_lookup(isin_val)
                    except Exception:
                        info = None
                    code = None
                    if isinstance(info, dict):
                        code = info.get("amfi_code") or info.get("scheme_code")
                    elif info is not None:
                        code = getattr(info, "amfi_code", None) or getattr(info, "scheme_code", None)
                    if code:
                        amfi_to_id[str(code)] = iid
        except Exception:
            pass

    if local_zst_path is not None:
        zst_bytes = local_zst_path.read_bytes()
    else:
        own_client = http is None
        client = http or httpx.Client(timeout=120.0, follow_redirects=True)
        try:
            rel = client.get(HISTORICAL_MF_RELEASE_API)
            rel.raise_for_status()
            assets = rel.json().get("assets", [])
            dl_url = next(
                (a["browser_download_url"] for a in assets if a["name"].endswith(".db.zst")),
                None,
            )
            if not dl_url:
                raise RuntimeError("No .db.zst asset found in captn3m0/historical-mf-data release.")
            resp = client.get(dl_url)
            resp.raise_for_status()
            zst_bytes = resp.content
        finally:
            if own_client:
                client.close()

    cutoff = (date.today() - timedelta(days=365 * lookback_years)).isoformat()
    dctx = zstd.ZstdDecompressor()
    prices_upserted = 0

    with tempfile.NamedTemporaryFile(suffix=".db") as tmp_db:
        with dctx.stream_reader(io.BytesIO(zst_bytes)) as reader:
            total = 0
            while True:
                chunk = reader.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_DECOMPRESSED_BYTES:
                    raise ValueError("Decompressed historical-mf-data exceeds safety cap.")
                tmp_db.write(chunk)
        tmp_db.flush()

        ext = sqlite3.connect(f"file:{tmp_db.name}?mode=ro", uri=True)
        ext.row_factory = sqlite3.Row
        try:
            tables = {
                r[0]
                for r in ext.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            if "nav" in tables and amfi_to_id:
                nav_cols = {
                    r["name"] for r in ext.execute("PRAGMA table_info(nav)").fetchall()
                }
                if {"scheme_code", "date", "nav"} <= nav_cols:
                    codes = list(amfi_to_id.keys())
                    placeholders = ",".join("?" for _ in codes)
                    rows = ext.execute(
                        f"""
                        SELECT scheme_code, date, nav FROM nav
                        WHERE scheme_code IN ({placeholders}) AND date >= ?
                        """,
                        (*codes, cutoff),
                    ).fetchall()
                    with write_tx(conn):
                        for row in rows:
                            inst_id = amfi_to_id.get(str(row["scheme_code"]))
                            if inst_id is None:
                                continue
                            d_str = str(row["date"] or "")[:10]
                            try:
                                date.fromisoformat(d_str)
                                nav_val = Decimal(str(row["nav"]))
                            except (ValueError, InvalidOperation):
                                continue
                            if not nav_val.is_finite() or nav_val <= Decimal("0"):
                                continue
                            conn.execute(
                                """
                                INSERT INTO prices (instrument_id, as_of, source, price, currency)
                                VALUES (?, ?, 'historical_mf_db', ?, 'INR')
                                ON CONFLICT(instrument_id, as_of, source) DO NOTHING
                                """,
                                (inst_id, d_str, str(nav_val)),
                            )
                            prices_upserted += 1
        finally:
            ext.close()

    return {
        "fmv_2018_seeded": fmv_seeded,
        "held_schemes": len(isin_to_id) or len(amfi_to_id),
        "prices_upserted": prices_upserted,
    }
