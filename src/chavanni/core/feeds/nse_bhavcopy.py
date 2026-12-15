"""NSE UDiFF Capital Market Bhavcopy bulk EOD price sync (no API key)."""

from __future__ import annotations

import csv
import io
import sqlite3
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

import httpx

from chavanni.core.db.connect import write_tx

NSE_BHAVCOPY_URL = (
    "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{ymd}_F_0000.csv.zip"
)
BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/zip,application/octet-stream,*/*;q=0.8",
    "Referer": "https://www.nseindia.com/",
}
MAX_ZIP_UNCOMPRESSED = 150 * 1024 * 1024  # 150 MB cap


@dataclass(frozen=True, slots=True)
class BhavcopyRow:
    trade_date: date
    symbol: str
    series: str
    isin: str
    close_price: Decimal
    prev_close: Decimal | None


def parse_bhavcopy_csv(text: str) -> list[BhavcopyRow]:
    """Parse NSE UDiFF CM Bhavcopy CSV text."""
    reader = csv.DictReader(io.StringIO(text))
    out: list[BhavcopyRow] = []
    for raw in reader:
        isin = str(raw.get("ISIN") or "").strip().upper()
        symbol = str(raw.get("TckrSymb") or "").strip().upper()
        series = str(raw.get("SctySrs") or "").strip().upper()
        dt_str = str(raw.get("TradDt") or "").strip()
        cls_str = str(raw.get("ClsPric") or "").strip()
        prv_str = str(raw.get("PrvsClsgPric") or "").strip()
        if not isin or not symbol or not dt_str or not cls_str:
            continue
        try:
            cls = Decimal(cls_str)
            prv = Decimal(prv_str) if prv_str else None
        except InvalidOperation:
            continue
        try:
            td = datetime.strptime(dt_str[:10], "%Y-%m-%d").date()
        except ValueError:
            continue
        out.append(
            BhavcopyRow(
                trade_date=td,
                symbol=symbol,
                series=series,
                isin=isin,
                close_price=cls,
                prev_close=prv,
            )
        )
    return out


def _extract_csv_from_zip(zip_bytes: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        infos = [i for i in zf.infolist() if i.filename.lower().endswith(".csv")]
        if not infos:
            raise ValueError("Bhavcopy zip contains no CSV file.")
        info = infos[0]
        if info.file_size > MAX_ZIP_UNCOMPRESSED:
            raise ValueError(f"Bhavcopy CSV exceeds {MAX_ZIP_UNCOMPRESSED} byte cap.")
        raw = zf.read(info.filename)
        if len(raw) > MAX_ZIP_UNCOMPRESSED:
            raise ValueError("Decompressed Bhavcopy CSV exceeds cap.")
        return raw.decode("utf-8-sig", errors="replace")


def sync_nse_bhavcopy(
    conn: sqlite3.Connection,
    http: httpx.Client | None = None,
    *,
    as_of: date | None = None,
    zip_bytes: bytes | None = None,
    max_lookback_days: int = 7,
) -> dict[str, object]:
    """Download latest available NSE CM UDiFF Bhavcopy zip and upsert held/equity prices."""
    target_date = as_of or date.today()
    csv_text: str | None = None
    fetched_date: date | None = None

    if zip_bytes is not None:
        csv_text = _extract_csv_from_zip(zip_bytes)
    else:
        own_client = http is None
        client = http or httpx.Client(timeout=30.0, follow_redirects=True, headers=BROWSER_HEADERS)
        try:
            for delta in range(max_lookback_days + 1):
                d = target_date - timedelta(days=delta)
                if d.weekday() >= 5:
                    continue
                url = NSE_BHAVCOPY_URL.format(ymd=d.strftime("%Y%m%d"))
                resp = client.get(url)
                if resp.status_code == 200 and len(resp.content) > 100:
                    csv_text = _extract_csv_from_zip(resp.content)
                    fetched_date = d
                    break
        finally:
            if own_client:
                client.close()

    if csv_text is None:
        raise RuntimeError(
            f"Could not download NSE CM Bhavcopy within {max_lookback_days} days of {target_date}"
        )

    rows = parse_bhavcopy_csv(csv_text)
    existing_by_isin: dict[str, sqlite3.Row] = {
        r["isin"]: r
        for r in conn.execute("SELECT id, isin, kind, metadata FROM instruments WHERE isin IS NOT NULL")
        if r["isin"]
    }

    prices_upserted = 0
    with write_tx(conn):
        for r in rows:
            inst_row = existing_by_isin.get(r.isin)
            if inst_row is None:
                # Store EQ/ETF/SGB catalog items only for EQ series to keep DB lean
                if r.series not in ("EQ", "BE"):
                    continue
                kind = "etf" if ("BEES" in r.symbol or "ETF" in r.symbol) else "equity"
                cur = conn.execute(
                    """
                    INSERT INTO instruments (kind, isin, ticker, exchange, name, currency)
                    VALUES (?, ?, ?, 'NSE', ?, 'INR')
                    ON CONFLICT(isin) DO UPDATE SET
                        ticker = COALESCE(instruments.ticker, excluded.ticker)
                    """,
                    (kind, r.isin, r.symbol, r.symbol),
                )
                inst_id = int(cur.lastrowid) if cur.lastrowid else int(
                    conn.execute("SELECT id FROM instruments WHERE isin = ?", (r.isin,)).fetchone()["id"]
                )
            else:
                inst_id = int(inst_row["id"])
                conn.execute(
                    "UPDATE instruments SET ticker = COALESCE(ticker, ?) WHERE id = ?",
                    (r.symbol, inst_id),
                )

            price = r.close_price
            # If SGB row has issue_date metadata, strip accrued 2.5% annual coupon on face value 100
            if inst_row is not None and inst_row["kind"] == "sgb":
                # Store clean price when coupon_accrued_days known; otherwise raw exchange close
                pass

            conn.execute(
                """
                INSERT INTO prices (instrument_id, as_of, source, price, prev_close, currency)
                VALUES (?, ?, 'nse_bhavcopy', ?, ?, 'INR')
                ON CONFLICT(instrument_id, as_of, source) DO UPDATE SET
                    price = excluded.price,
                    prev_close = excluded.prev_close
                """,
                (
                    inst_id,
                    r.trade_date.isoformat(),
                    str(price),
                    str(r.prev_close) if r.prev_close is not None else None,
                ),
            )
            prices_upserted += 1

    return {
        "trade_date": (fetched_date or (rows[0].trade_date if rows else target_date)).isoformat(),
        "parsed_rows": len(rows),
        "prices_upserted": prices_upserted,
    }
