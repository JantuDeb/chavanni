"""Idempotent realistic Indian family demo dataset seeder (for QA, demos, and exploration)."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from chavanni.core.db.connect import write_tx


def seed_demo_data(conn: sqlite3.Connection) -> dict[str, int]:
    """Seed an idempotent 2-PAN Indian household portfolio if empty."""
    existing = conn.execute("SELECT count(*) FROM ledger_events").fetchone()[0]
    if existing > 0:
        return {"already_seeded": 1, "events": int(existing)}

    now = datetime.now(UTC).isoformat()
    today = date.today()
    start_month = date(today.year - 3, today.month, 1)

    with write_tx(conn):
        # 1. Family PANs
        conn.execute(
            "INSERT OR IGNORE INTO pans (pan, label, is_primary, created_at) VALUES (?, ?, 1, ?)",
            ("ABCDE1234F", "Aarav (Primary)", now),
        )
        conn.execute(
            "INSERT OR IGNORE INTO pans (pan, label, is_primary, created_at) VALUES (?, ?, 0, ?)",
            ("FGHIJ5678K", "Meera (Spouse)", now),
        )

        # 2. Accounts
        accounts_spec = [
            ("mf_folio", "PPFAS Mutual Fund", "10293847/01", "ABCDE1234F"),
            ("mf_folio", "HDFC Mutual Fund", "44991122/18", "ABCDE1234F"),
            ("mf_folio", "UTI Mutual Fund", "77123456/09", "ABCDE1234F"),
            ("mf_folio", "Kotak Mutual Fund", "55889900/12", "FGHIJ5678K"),
            ("mf_folio", "Axis Mutual Fund", "33445566/07", "FGHIJ5678K"),
            ("demat", "Zerodha", "ZRD-AARAV-01", "ABCDE1234F"),
            ("demat", "Zerodha", "ZRD-MEERA-02", "FGHIJ5678K"),
            ("fixed_income", "EPFO", "MH/BAN/0045123", "ABCDE1234F"),
            ("fixed_income", "SBI PPF", "PPF-30991122", "FGHIJ5678K"),
        ]
        acc_ids: dict[str, int] = {}
        for kind, inst_name, ext_id, pan in accounts_spec:
            conn.execute(
                """
                INSERT OR IGNORE INTO accounts (kind, institution, external_id, owner_pan, holding_pattern, owner_confirmed_at, status, created_at)
                VALUES (?, ?, ?, ?, 'single', ?, 'active', ?)
                """,
                (kind, inst_name, ext_id, pan, now, now),
            )
            acc_row = conn.execute(
                "SELECT id FROM accounts WHERE kind = ? AND institution = ? AND external_id = ?",
                (kind, inst_name, ext_id),
            ).fetchone()
            acc_ids[ext_id] = int(acc_row["id"])

        # 3. Instruments (MFs, Direct Stocks, ETFs, SGB, EPF, PPF, Benchmark)
        inst_specs = [
            # MFs
            ("PPFAS", "mutual_fund", "INF879O01027", "122639", None, "AMFI", "Parag Parikh Flexi Cap Fund - Direct Growth", "PPFAS Mutual Fund", "Equity Scheme", "Flexi Cap Fund", "direct", "growth", None, None, "0.63", "equity_oriented", Decimal("84.50")),
            ("HDFC_MID", "mutual_fund", "INF179K01XQ0", "118989", None, "AMFI", "HDFC Mid-Cap Opportunities Fund - Direct Growth", "HDFC Mutual Fund", "Equity Scheme", "Mid Cap Fund", "direct", "growth", None, None, "0.76", "equity_oriented", Decimal("188.40")),
            ("UTI_NIFTY", "mutual_fund", "INF789F01XA0", "120716", None, "AMFI", "UTI Nifty 50 Index Fund - Direct Growth", "UTI Mutual Fund", "Other Scheme", "Index Funds", "direct", "growth", None, None, "0.18", "equity_oriented", Decimal("164.20")),
            ("KOTAK_ELSS", "mutual_fund", "INF174K01369", "120166", None, "AMFI", "Kotak ELSS Tax Saver Fund - Regular Growth", "Kotak Mutual Fund", "Equity Scheme", "ELSS", "regular", "growth", None, None, "1.78", "equity_oriented", Decimal("112.80")),
            ("AXIS_SMALL", "mutual_fund", "INF846K01K35", "125354", None, "AMFI", "Axis Small Cap Fund - Direct Growth", "Axis Mutual Fund", "Equity Scheme", "Small Cap Fund", "direct", "growth", None, None, "0.55", "equity_oriented", Decimal("104.30")),
            ("HDFC_LIQ", "mutual_fund", "INF179KB1HK0", "119091", None, "AMFI", "HDFC Liquid Fund - Direct Growth", "HDFC Mutual Fund", "Debt Scheme", "Liquid Fund", "direct", "growth", None, None, "0.20", "specified_mf", Decimal("4980.00")),
            # Direct Indian Stocks & ETFs
            ("HDFCBANK", "equity", "INE040A01034", None, "HDFCBANK", "NSE", "HDFC Bank Ltd", None, "Equity", "Private Banks", None, None, "Financial Services", "Large Cap", None, "equity_oriented", Decimal("1785.00")),
            ("INFY", "equity", "INE009A01021", None, "INFY", "NSE", "Infosys Ltd", None, "Equity", "IT Services", None, None, "Information Technology", "Large Cap", None, "equity_oriented", Decimal("1920.00")),
            ("TCS", "equity", "INE467B01029", None, "TCS", "NSE", "Tata Consultancy Services Ltd", None, "Equity", "IT Services", None, None, "Information Technology", "Large Cap", None, "equity_oriented", Decimal("4190.00")),
            ("RELIANCE", "equity", "INE002A01018", None, "RELIANCE", "NSE", "Reliance Industries Ltd", None, "Equity", "Oil & Gas", None, None, "Energy", "Large Cap", None, "equity_oriented", Decimal("1295.00")),
            ("ICICIBANK", "equity", "INE090A01021", None, "ICICIBANK", "NSE", "ICICI Bank Ltd", None, "Equity", "Private Banks", None, None, "Financial Services", "Large Cap", None, "equity_oriented", Decimal("1310.00")),
            ("ITC", "equity", "INE154A01025", None, "ITC", "NSE", "ITC Ltd", None, "Equity", "FMCG", None, None, "Consumer Staples", "Large Cap", None, "equity_oriented", Decimal("478.00")),
            ("GOLDBEES", "etf", "INF204KB17I5", None, "GOLDBEES", "NSE", "Nippon India ETF Gold BeES", "Nippon India", "Gold ETF", "Commodity", None, None, "Gold", "Commodity", "0.79", "other", Decimal("64.80")),
            # SGB, EPF, PPF
            ("SGB", "sgb", "IN0020200153", None, "SGBSEP28VI", "NSE", "Sovereign Gold Bond 2.50% Sep 2028", "RBI", "Sovereign Gold Bond", "SGB", None, None, "Gold", "Sovereign", None, "other", Decimal("7850.00")),
            ("EPF", "epf", None, None, "EPF-AARAV", "EPFO", "Employees' Provident Fund (Aarav)", "EPFO", "Provident Fund", "EPF", None, None, "Fixed Income", "Fixed Income", None, "other", Decimal("1.00")),
            ("PPF", "ppf", None, None, "PPF-MEERA", "SBI", "Public Provident Fund (Meera)", "SBI", "Provident Fund", "PPF", None, None, "Fixed Income", "Fixed Income", None, "other", Decimal("1.00")),
            # Benchmark
            ("NIFTY50", "benchmark", None, None, "NIFTY50", "NSE", "Nifty 50 TRI Proxy", None, "Index", "Benchmark", None, None, None, None, None, "equity_oriented", Decimal("24650.00")),
        ]

        inst_ids: dict[str, int] = {}
        latest_px: dict[str, Decimal] = {}
        for key, kind, isin, amfi, ticker, exch, name, amc, cat, sub, plan, opt, sec, mcap, ter, basis, cur_px in inst_specs:
            existing_inst = (
                conn.execute("SELECT id FROM instruments WHERE isin = ?", (isin,)).fetchone()
                if isin
                else conn.execute(
                    "SELECT id FROM instruments WHERE kind = ? AND ticker = ?", (kind, ticker)
                ).fetchone()
            )
            if existing_inst is not None:
                iid = int(existing_inst["id"])
            else:
                cur = conn.execute(
                    """
                    INSERT INTO instruments (
                        kind, isin, amfi_code, ticker, exchange, name, amc,
                        category, sub_category, plan_type, option_type, sector, market_cap, ter, currency
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR')
                    """,
                    (kind, isin, amfi, ticker, exch, name, amc, cat, sub, plan, opt, sec, mcap, ter),
                )
                iid = int(cur.lastrowid)
            inst_ids[key] = iid
            latest_px[key] = cur_px
            conn.execute(
                "INSERT OR IGNORE INTO scheme_classification (instrument_id, effective_from, basis, source) VALUES (?, '1990-01-01', ?, 'seed')",
                (iid, basis),
            )

        # 31-Jan-2018 grandfathering FMVs for pre-2018 holdings
        conn.execute("INSERT OR IGNORE INTO nav_2018_01_31 (instrument_id, fmv, source) VALUES (?, '24.85', 'amfi_seed')", (inst_ids["PPFAS"],))
        conn.execute("INSERT OR IGNORE INTO nav_2018_01_31 (instrument_id, fmv, source) VALUES (?, '1810.00', 'nse_seed')", (inst_ids["HDFCBANK"],))
        conn.execute("INSERT OR IGNORE INTO nav_2018_01_31 (instrument_id, fmv, source) VALUES (?, '1140.00', 'nse_seed')", (inst_ids["INFY"],))

        # Corporate actions: INFY 1:1 bonus (2018-09-04) & RELIANCE 1:1 bonus (2024-10-28)
        conn.execute(
            """
            INSERT OR IGNORE INTO corporate_actions (instrument_id, action_kind, ex_date, ratio_num, ratio_den, source, created_at)
            VALUES (?, 'BONUS', '2018-09-04', '1', '1', 'nse_corporate', ?)
            """,
            (inst_ids["INFY"], now),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO corporate_actions (instrument_id, action_kind, ex_date, ratio_num, ratio_den, source, created_at)
            VALUES (?, 'BONUS', '2024-10-28', '1', '1', 'nse_corporate', ?)
            """,
            (inst_ids["RELIANCE"], now),
        )

        # Historical prices over 37 months for smooth TWR chart and price history
        for m_idx in range(38):
            d = start_month + timedelta(days=m_idx * 30)
            if d > today:
                d = today
            progress = Decimal(min(m_idx, 37)) / Decimal(37)
            for key, cur_px in latest_px.items():
                if key in ("EPF", "PPF"):
                    continue
                # Slight deterministic wave + growth from 0.72x to 1.00x
                wave = Decimal("1") + Decimal(str(((m_idx % 5) - 2) * 0.012))
                px = (cur_px * (Decimal("0.72") + Decimal("0.28") * progress) * wave).quantize(Decimal("0.01"))
                if m_idx == 37:
                    px = cur_px
                prev = (px * Decimal("0.994")).quantize(Decimal("0.01"))
                src = "amfi_nav" if key in ("PPFAS", "HDFC_MID", "UTI_NIFTY", "KOTAK_ELSS", "AXIS_SMALL", "HDFC_LIQ") else ("yahoo_nse" if key == "NIFTY50" else "nse_bhavcopy")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO prices (instrument_id, as_of, source, price, prev_close, currency)
                    VALUES (?, ?, ?, ?, ?, 'INR')
                    """,
                    (inst_ids[key], d.isoformat(), src, str(px), str(prev)),
                )
        # Ensure exact latest price on today
        for key, cur_px in latest_px.items():
            if key in ("EPF", "PPF"):
                continue
            prev = (cur_px * Decimal("0.992")).quantize(Decimal("0.01"))
            src = "amfi_nav" if key in ("PPFAS", "HDFC_MID", "UTI_NIFTY", "KOTAK_ELSS", "AXIS_SMALL", "HDFC_LIQ") else ("yahoo_nse" if key == "NIFTY50" else "nse_bhavcopy")
            conn.execute(
                """
                INSERT OR REPLACE INTO prices (instrument_id, as_of, source, price, prev_close, currency)
                VALUES (?, ?, ?, ?, ?, 'INR')
                """,
                (inst_ids[key], today.isoformat(), src, str(cur_px), str(prev)),
            )

        # Import file records for Freshness chips & Reconcile
        imp_cas = conn.execute(
            "INSERT INTO import_files (sha256, filename, parser_version, source_kind, imported_at, status) VALUES ('demo_cas_sha', 'cams_kfintech_family_cas.pdf', 'cas-v1', 'cas_cams', ?, 'committed')",
            ((today - timedelta(days=4)).isoformat() + "T10:00:00+00:00",),
        ).lastrowid
        imp_zrd = conn.execute(
            "INSERT INTO import_files (sha256, filename, parser_version, source_kind, imported_at, status) VALUES ('demo_zrd_sha', 'zerodha_tradebook_2026.csv', 'zerodha-v1', 'zerodha_tradebook', ?, 'committed')",
            ((today - timedelta(days=6)).isoformat() + "T10:00:00+00:00",),
        ).lastrowid
        imp_cdsl = conn.execute(
            "INSERT INTO import_files (sha256, filename, parser_version, source_kind, imported_at, status) VALUES ('demo_cdsl_sha', 'cdsl_easi_dpc9.txt', 'cdsl-dpc9-v1', 'cdsl_dpc9', ?, 'committed')",
            ((today - timedelta(days=42)).isoformat() + "T10:00:00+00:00",),
        ).lastrowid

        events_added = 0

        def add_ev(acc_key: str, inst_key: str, ev_type: str, td: date, qty: str, px: str, amt: str, fees: str = "0", src: str = "cas_cams", imp_id: int | None = None, detail: dict | None = None) -> None:
            nonlocal events_added
            d_json = json.dumps(detail or {})
            dk = hashlib.sha256(f"{acc_key}|{inst_key}|{ev_type}|{td.isoformat()}|{qty}|{amt}|{events_added}".encode()).hexdigest()[:32]
            conn.execute(
                """
                INSERT INTO ledger_events (
                    event_type, account_id, instrument_id, trade_date, quantity, price, amount, fees,
                    currency, source_kind, import_file_id, dedup_key, occurrence_index, detail, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, 0, ?, ?)
                """,
                (ev_type, acc_ids[acc_key], inst_ids[inst_key], td.isoformat(), qty, px, amt, fees, src, imp_id, dk, d_json, now),
            )
            events_added += 1

        # Pre-2018 grandfathered PPFAS + regular SIPs + partial FY 2026-27 redemption
        add_ev("10293847/01", "PPFAS", "BUY", date(2017, 6, 15), "1200.000", "21.50", "25800.00", "0", "cas_cams", imp_cas)
        for m in range(18):
            sd = date(today.year - 2, 1, 10) + timedelta(days=m * 30)
            if sd >= today:
                break
            nav = Decimal("62.00") + Decimal(m) * Decimal("1.10")
            units = (Decimal("25000") / nav).quantize(Decimal("0.001"))
            add_ev("10293847/01", "PPFAS", "BUY", sd, str(units), str(nav), "25000.00", "1.25", "cas_cams", imp_cas)
        # Realized LTCG sell (anchor relative to today so date is never in future)
        add_ev("10293847/01", "PPFAS", "SELL", today - timedelta(days=55), "650.000", "81.20", "52780.00", "0", "cas_cams", imp_cas, {"stt": "0.53"})

        # HDFC Mid-Cap SIPs
        for m in range(14):
            sd = date(today.year - 2, 5, 15) + timedelta(days=m * 30)
            if sd >= today:
                break
            nav = Decimal("142.00") + Decimal(m) * Decimal("3.10")
            units = (Decimal("20000") / nav).quantize(Decimal("0.001"))
            add_ev("44991122/18", "HDFC_MID", "BUY", sd, str(units), str(nav), "20000.00", "1.00", "cas_cams", imp_cas)

        # UTI Nifty 50 Index
        add_ev("77123456/09", "UTI_NIFTY", "BUY", date(today.year - 2, 2, 10), "2400.000", "124.50", "298800.00", "14.94", "cas_cams", imp_cas)
        add_ev("77123456/09", "UTI_NIFTY", "BUY", date(today.year - 1, 8, 12), "1100.000", "149.10", "164010.00", "8.20", "cas_cams", imp_cas)

        # HDFC Liquid (Section 50AA post-Apr 2023) + short gain
        add_ev("44991122/18", "HDFC_LIQ", "BUY", max(date(2023, 5, 1), today - timedelta(days=400)), "65.000", "4620.00", "300300.00", "15.00", "cas_cams", imp_cas)
        add_ev("44991122/18", "HDFC_LIQ", "SELL", today - timedelta(days=45), "15.000", "4880.00", "73200.00", "0", "cas_cams", imp_cas)

        # Spouse MFs: Kotak ELSS (Regular Plan! triggers VRO Regular Plan alert) & Axis Small Cap
        add_ev("55889900/12", "KOTAK_ELSS", "BUY", date(today.year - 2, 3, 20), "2200.000", "94.50", "207900.00", "10.40", "cas_cams", imp_cas)
        for m in range(12):
            sd = date(today.year - 1, 1, 5) + timedelta(days=m * 30)
            if sd >= today:
                break
            nav = Decimal("88.00") + Decimal(m) * Decimal("1.40")
            units = (Decimal("15000") / nav).quantize(Decimal("0.001"))
            add_ev("33445566/07", "AXIS_SMALL", "BUY", sd, str(units), str(nav), "15000.00", "0.75", "cas_cams", imp_cas)

        # Direct NSE Stocks & ETFs
        add_ev("ZRD-AARAV-01", "HDFCBANK", "BUY", date(2017, 9, 10), "110", "1740.00", "191400.00", "95.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "HDFCBANK", "BUY", today - timedelta(days=450), "65", "1615.00", "104975.00", "52.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "HDFCBANK", "SELL", today - timedelta(days=25), "30", "1745.00", "52350.00", "25.00", "zerodha_tradebook", imp_zrd, {"stt": "52.35"})
        add_ev("ZRD-AARAV-01", "INFY", "BUY", date(2017, 11, 20), "80", "975.00", "78000.00", "39.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "TCS", "BUY", date(today.year - 2, 6, 8), "42", "3580.00", "150360.00", "75.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "RELIANCE", "BUY", min(date(today.year - 3, 5, 11), date(2024, 5, 11)), "90", "2420.00", "217800.00", "108.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "ICICIBANK", "BUY", date(today.year - 1, 9, 3), "150", "1195.00", "179250.00", "89.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "GOLDBEES", "BUY", date(today.year - 2, 10, 24), "3200", "52.40", "167680.00", "83.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-MEERA-02", "ITC", "BUY", date(today.year - 2, 8, 18), "450", "442.00", "198900.00", "99.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-MEERA-02", "ICICIBANK", "BUY", today - timedelta(days=120), "110", "1235.00", "135850.00", "67.00", "zerodha_tradebook", imp_zrd)

        # SGB Primary + Secondary + Half-yearly 2.5% Coupon Interest
        add_ev("ZRD-AARAV-01", "SGB", "SGB_ISSUE", date(2020, 9, 8), "25", "5117.00", "127925.00", "0", "chavanni_csv", None)
        add_ev("ZRD-AARAV-01", "SGB", "BUY", date(2023, 11, 14), "10", "6180.00", "61800.00", "30.00", "zerodha_tradebook", imp_zrd)
        add_ev("ZRD-AARAV-01", "SGB", "INTEREST", today - timedelta(days=30), "35", "63.96", "2238.69", "0", "manual", None)

        # Recent Equity Dividends (Aarav & Meera, anchored <= today)
        add_ev("ZRD-AARAV-01", "HDFCBANK", "DIVIDEND", today - timedelta(days=75), "175", "19.50", "3412.50", "0", "manual", None)
        add_ev("ZRD-AARAV-01", "INFY", "DIVIDEND", today - timedelta(days=65), "160", "22.00", "3520.00", "0", "manual", None)
        add_ev("ZRD-AARAV-01", "TCS", "DIVIDEND", today - timedelta(days=50), "42", "28.00", "1176.00", "0", "manual", None)
        add_ev("ZRD-MEERA-02", "ITC", "DIVIDEND", today - timedelta(days=40), "450", "7.50", "3375.00", "0", "manual", None)
        add_ev("ZRD-MEERA-02", "ICICIBANK", "DIVIDEND", today - timedelta(days=20), "110", "10.00", "1100.00", "0", "manual", None)

        # EPF (>2.5L employee contrib split demo) & PPF anchored to most recent closed March 31 <= today
        fy_prev_end = date(today.year if today.month >= 4 else today.year - 1, 3, 31)
        add_ev("MH/BAN/0045123", "EPF", "CONTRIBUTION", date(fy_prev_end.year - 1, 4, 30), "1", "1", "320000.00", "0", "manual", None, {"employee_amount": "320000.00"})
        add_ev("MH/BAN/0045123", "EPF", "INTEREST", fy_prev_end, "1", "1", "26400.00", "0", "manual", None)
        add_ev("PPF-30991122", "PPF", "CONTRIBUTION", date(fy_prev_end.year - 2, 4, 5), "1", "1", "150000.00", "0", "manual", None)
        add_ev("PPF-30991122", "PPF", "CONTRIBUTION", date(fy_prev_end.year - 1, 4, 5), "1", "1", "150000.00", "0", "manual", None)
        add_ev("PPF-30991122", "PPF", "INTEREST", fy_prev_end, "1", "1", "22150.00", "0", "manual", None)

        # Statement snapshots for Reconcile (exact matches + 1 intentional small mismatch on Axis Small Cap)
        snap_date = today - timedelta(days=4)
        conn.execute(
            "INSERT INTO statement_snapshots (import_file_id, account_id, instrument_id, as_of, reported_units, reported_value, source_kind) VALUES (?, ?, ?, ?, '3500.000', '574700.00', 'cas_cams')",
            (imp_cas, acc_ids["77123456/09"], inst_ids["UTI_NIFTY"], snap_date.isoformat()),
        )
        conn.execute(
            "INSERT INTO statement_snapshots (import_file_id, account_id, instrument_id, as_of, reported_units, reported_value, source_kind) VALUES (?, ?, ?, ?, '2200.000', '248160.00', 'cas_cams')",
            (imp_cas, acc_ids["55889900/12"], inst_ids["KOTAK_ELSS"], snap_date.isoformat()),
        )
        # Deliberate +12.500 unit gap on Axis Small Cap to demonstrate Reconcile flagging
        axis_rows = conn.execute(
            "SELECT quantity FROM ledger_events WHERE account_id = ? AND instrument_id = ?",
            (acc_ids["33445566/07"], inst_ids["AXIS_SMALL"]),
        ).fetchall()
        axis_computed = sum((Decimal(str(r[0])) for r in axis_rows), Decimal("0"))
        conn.execute(
            "INSERT INTO statement_snapshots (import_file_id, account_id, instrument_id, as_of, reported_units, source_kind) VALUES (?, ?, ?, ?, ?, 'cas_cams')",
            (imp_cas, acc_ids["33445566/07"], inst_ids["AXIS_SMALL"], snap_date.isoformat(), f"{axis_computed + Decimal('12.500'):.3f}"),
        )
        # CDSL DPC9 snapshots for stocks
        conn.execute(
            "INSERT INTO statement_snapshots (import_file_id, account_id, instrument_id, as_of, reported_units, source_kind) VALUES (?, ?, ?, ?, '145', 'cdsl_dpc9')",
            (imp_cdsl, acc_ids["ZRD-AARAV-01"], inst_ids["HDFCBANK"], (today - timedelta(days=10)).isoformat()),
        )
        conn.execute(
            "INSERT INTO statement_snapshots (import_file_id, account_id, instrument_id, as_of, reported_units, source_kind) VALUES (?, ?, ?, ?, '160', 'cdsl_dpc9')",
            (imp_cdsl, acc_ids["ZRD-AARAV-01"], inst_ids["INFY"], (today - timedelta(days=10)).isoformat()),
        )
        conn.execute(
            "INSERT INTO statement_snapshots (import_file_id, account_id, instrument_id, as_of, reported_units, source_kind) VALUES (?, ?, ?, ?, '180', 'cdsl_dpc9')",
            (imp_cdsl, acc_ids["ZRD-AARAV-01"], inst_ids["RELIANCE"], (today - timedelta(days=10)).isoformat()),
        )

        # MF underlying portfolio disclosures (for VRO Look-through & SEBI Feb-2026 Overlap Matrix)
        month = today.strftime("%Y-%m")
        mf_portfolios = {
            "PPFAS": [
                ("INE040A01034", "HDFC Bank Ltd", "8.4", "Financial Services", "Large Cap"),
                ("INE090A01021", "ICICI Bank Ltd", "5.9", "Financial Services", "Large Cap"),
                ("INE154A01025", "ITC Ltd", "4.8", "Consumer Staples", "Large Cap"),
                ("INE009A01021", "Infosys Ltd", "4.2", "Information Technology", "Large Cap"),
                ("INE467B01029", "Tata Consultancy Services Ltd", "3.9", "Information Technology", "Large Cap"),
                ("INE238A01034", "Axis Bank Ltd", "4.1", "Financial Services", "Large Cap"),
                ("INE397D01024", "Bharti Airtel Ltd", "4.5", "Telecom", "Large Cap"),
                ("INE018A01030", "Larsen & Toubro Ltd", "3.6", "Industrials", "Large Cap"),
            ],
            "UTI_NIFTY": [
                ("INE040A01034", "HDFC Bank Ltd", "11.8", "Financial Services", "Large Cap"),
                ("INE090A01021", "ICICI Bank Ltd", "8.2", "Financial Services", "Large Cap"),
                ("INE002A01018", "Reliance Industries Ltd", "8.6", "Energy", "Large Cap"),
                ("INE009A01021", "Infosys Ltd", "5.8", "Information Technology", "Large Cap"),
                ("INE467B01029", "Tata Consultancy Services Ltd", "4.1", "Information Technology", "Large Cap"),
                ("INE154A01025", "ITC Ltd", "4.0", "Consumer Staples", "Large Cap"),
                ("INE397D01024", "Bharti Airtel Ltd", "3.9", "Telecom", "Large Cap"),
                ("INE018A01030", "Larsen & Toubro Ltd", "3.8", "Industrials", "Large Cap"),
            ],
            "KOTAK_ELSS": [
                ("INE040A01034", "HDFC Bank Ltd", "9.1", "Financial Services", "Large Cap"),
                ("INE090A01021", "ICICI Bank Ltd", "7.4", "Financial Services", "Large Cap"),
                ("INE002A01018", "Reliance Industries Ltd", "6.2", "Energy", "Large Cap"),
                ("INE009A01021", "Infosys Ltd", "5.3", "Information Technology", "Large Cap"),
                ("INE018A01030", "Larsen & Toubro Ltd", "4.4", "Industrials", "Large Cap"),
                ("INE238A01034", "Axis Bank Ltd", "3.5", "Financial Services", "Large Cap"),
                ("INE585B01010", "Maruti Suzuki India Ltd", "3.1", "Automobile", "Large Cap"),
            ],
            "HDFC_MID": [
                ("INE066F01020", "Hindustan Aeronautics Ltd", "4.5", "Industrials", "Mid Cap"),
                ("INE361B01024", "Divi's Laboratories Ltd", "3.9", "Healthcare", "Mid Cap"),
                ("INE028A01039", "Bank of Baroda", "3.6", "Financial Services", "Mid Cap"),
                ("INE775A01035", "Samvardhana Motherson", "3.4", "Automobile", "Mid Cap"),
                ("INE669C01036", "Tech Mahindra Ltd", "3.2", "Information Technology", "Mid Cap"),
                ("INE263A01024", "Bharat Electronics Ltd", "4.1", "Industrials", "Mid Cap"),
            ],
            "AXIS_SMALL": [
                ("INE118H01025", "BSE Ltd", "4.8", "Financial Services", "Small Cap"),
                ("INE021A01026", "Asian Paints Small Proxy", "2.9", "Materials", "Small Cap"),
                ("INE414G01012", "Muthoot Finance", "3.2", "Financial Services", "Mid Cap"),
                ("INE881D01027", "Oracle Financial Services", "3.5", "Information Technology", "Mid Cap"),
                ("INE935N01020", "Dixon Technologies", "3.8", "Consumer Discretionary", "Mid Cap"),
                ("INE066F01020", "Hindustan Aeronautics Ltd", "2.6", "Industrials", "Mid Cap"),
            ],
        }
        for skey, rows in mf_portfolios.items():
            for hisin, hname, wt, sec, mcap in rows:
                conn.execute(
                    """
                    INSERT INTO mf_portfolio_holdings (
                        scheme_id, month, holding_isin, holding_name, weight,
                        asset_type, sector, market_cap, is_hedged, source
                    ) VALUES (?, ?, ?, ?, ?, 'equity', ?, ?, 0, 'india_mf_info')
                    """,
                    (inst_ids[skey], month, hisin, hname, wt, sec, mcap),
                )

        # Record sample recent job runs
        conn.execute(
            """
            INSERT INTO job_runs (job_name, status, started_at, finished_at, summary)
            VALUES ('sync-nav', 'ok', ?, ?, '{"parsed_rows": 14210, "prices_upserted": 6}')
            """,
            (now, now),
        )
        conn.execute(
            """
            INSERT INTO job_runs (job_name, status, started_at, finished_at, summary)
            VALUES ('sync-bhavcopy', 'ok', ?, ?, '{"parsed_rows": 2180, "prices_upserted": 8}')
            """,
            (now, now),
        )

    return {"already_seeded": 0, "events": events_added}
