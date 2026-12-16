"""Two-step preview/commit ingestion pipeline and import reversal."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from chavanni.core.config import Config
from chavanni.core.db.connect import write_tx
from chavanni.core.ingest.models import (
    DiffEvent,
    ImportPreview,
    ImportResult,
    ParsedAccount,
    ParsedInstrument,
    ParsedStatement,
    UnconfirmedAccount,
)
from chavanni.core.ingest.parsers.cas_pdf import normalize_folio, parse_cas_pdf
from chavanni.core.ingest.parsers.cdsl_dpc9 import parse_cdsl_csv, parse_cdsl_dpc9
from chavanni.core.ingest.parsers.chavanni_csv import parse_chavanni_csv
from chavanni.core.ingest.parsers.zerodha import parse_zerodha_tradebook

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB
PAN_FORMAT_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")
VALID_CONFLICT_RESOLUTIONS = frozenset({"skip", "keep_both", "replace_existing"})
ACQUISITION_TYPES = frozenset(
    {
        "OPENING_LOT",
        "BUY",
        "DIVIDEND_REINVEST",
        "SWITCH_IN",
        "SWITCH_IN_MERGER",
        "SEGREGATION",
        "SGB_ISSUE",
        "TRANSFER_IN",
        "RSU_VEST",
    }
)
DISPOSAL_TYPES = frozenset({"SELL", "SWITCH_OUT", "REDEMPTION", "TRANSFER_OUT"})


class IngestionError(ValueError):
    """Raised on unsupported format, bad password, or invalid import state."""


def _is_cdsl_csv_head(head: str) -> bool:
    if "central depository services" in head or "bo id" in head or "boid" in head:
        if "isin" in head or "holding" in head or "debit/credit" in head or "dr/cr" in head:
            return True
    if "free quantity" in head or "total holding quantity" in head:
        return True
    if "isin" in head and ("debit/credit" in head or "dr/cr" in head) and (
        "txn date" in head or "transaction date" in head or "settlement id" in head
    ):
        return True
    return False


def detect_and_parse(
    raw_bytes: bytes,
    filename: str,
    *,
    password: str | None = None,
    source_kind: str | None = None,
) -> ParsedStatement:
    """Detect statement format from extension/content and parse into normalized objects."""
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise IngestionError(f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload cap.")
    if not raw_bytes:
        raise IngestionError("Uploaded file is empty.")

    lower_name = filename.lower()
    kind = source_kind.lower() if source_kind else None

    if kind in ("cas_cams", "cas_kfintech", "cas") or lower_name.endswith(".pdf") or raw_bytes[:5] == b"%PDF-":
        return parse_cas_pdf(raw_bytes, password=password)

    if kind == "zerodha_xlsx" or lower_name.endswith(".xlsx"):
        return parse_zerodha_tradebook(raw_bytes, is_xlsx=True, filename=filename)

    if kind == "cdsl_csv":
        return parse_cdsl_csv(raw_bytes)

    if kind == "cdsl_dpc9" or lower_name.endswith(".dpc9") or raw_bytes.lstrip(b"\xef\xbb\xbf")[:3] == b"01~":
        return parse_cdsl_dpc9(raw_bytes)

    if kind == "zerodha_tradebook" or lower_name.endswith(".csv"):
        head = raw_bytes[:4096].decode("utf-8-sig", errors="replace").lower()
        if "symbol" in head and ("trade_date" in head or "order_execution_time" in head) and (
            "trade_type" in head or "trade_id" in head
        ):
            return parse_zerodha_tradebook(raw_bytes, is_xlsx=False, filename=filename)
        if _is_cdsl_csv_head(head):
            return parse_cdsl_csv(raw_bytes)
        if "event_type" in head and "trade_date" in head:
            return parse_chavanni_csv(raw_bytes)
        if kind == "zerodha_tradebook":
            return parse_zerodha_tradebook(raw_bytes, is_xlsx=False, filename=filename)
        return parse_chavanni_csv(raw_bytes)

    raise IngestionError(
        f"Unrecognized file format for '{filename}'. Supported: CAS PDF, Zerodha CSV/XLSX, CDSL DPC9/CSV, Chavanni CSV."
    )


def _split_folio(ext_id: str) -> tuple[str, str]:
    norm = normalize_folio(ext_id).upper()
    if "/" in norm:
        base_raw, suffix_raw = norm.split("/", 1)
    else:
        base_raw, suffix_raw = norm, ""
    base = base_raw.strip().lstrip("0") or base_raw.strip()
    suf = suffix_raw.strip().lstrip("0")
    return base, suf


def _amc_first_token(inst: str) -> str:
    tokens = [t for t in inst.strip().lower().split() if t]
    return tokens[0] if tokens else ""


def _find_existing_account(conn: sqlite3.Connection, acc: ParsedAccount) -> sqlite3.Row | None:
    row = conn.execute(
        """
        SELECT * FROM accounts
        WHERE kind = ? AND institution = ? AND external_id = ? AND status = 'active'
        """,
        (acc.kind, acc.institution, acc.external_id),
    ).fetchone()
    if row is not None:
        return row

    if acc.kind == "mf_folio":
        base, suf = _split_folio(acc.external_id)
        amc_tok = _amc_first_token(acc.institution)
        candidates = conn.execute(
            "SELECT * FROM accounts WHERE kind = 'mf_folio' AND status = 'active'"
        ).fetchall()
        generic_amcs = {"mutual fund", "unknown", ""}
        is_acc_generic = acc.institution.strip().lower() in generic_amcs
        for cand in candidates:
            cand_base, cand_suf = _split_folio(cand["external_id"])
            cand_tok = _amc_first_token(cand["institution"])
            is_cand_generic = cand["institution"].strip().lower() in generic_amcs
            if acc.detected_pan and cand["owner_pan"] and acc.detected_pan != cand["owner_pan"]:
                if acc.holding_pattern != "joint":
                    continue
            if not base or cand_base != base:
                continue
            # Never merge distinct non-default sub-folios (e.g. 123456/01 vs 123456/02)
            if suf and cand_suf and suf != cand_suf:
                continue
            if is_acc_generic or is_cand_generic:
                # For generic AMC placeholders (Demat CAS SOA-MF or Summary CAS), allow base match if suffixes are compatible
                return cand
            if amc_tok and cand_tok == amc_tok:
                return cand
    return None


def _find_existing_instrument(conn: sqlite3.Connection, inst: ParsedInstrument) -> sqlite3.Row | None:
    if inst.isin:
        row = conn.execute("SELECT * FROM instruments WHERE isin = ?", (inst.isin,)).fetchone()
        if row:
            return row
    if inst.amfi_code:
        row = conn.execute("SELECT * FROM instruments WHERE amfi_code = ?", (inst.amfi_code,)).fetchone()
        if row:
            return row
    if inst.ticker:
        row = conn.execute(
            "SELECT * FROM instruments WHERE ticker = ? AND kind = ?",
            (inst.ticker, inst.kind),
        ).fetchone()
        if row:
            return row
    return None


def _has_active_history(conn: sqlite3.Connection, account_id: int, instrument_id: int) -> bool:
    row = conn.execute(
        """
        SELECT 1 FROM ledger_events le
        WHERE le.account_id = ? AND le.instrument_id = ?
          AND le.event_type != 'REVERSAL'
          AND NOT EXISTS (
              SELECT 1 FROM ledger_events rev
              WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
          )
        LIMIT 1
        """,
        (account_id, instrument_id),
    ).fetchone()
    return row is not None


def _find_other_pan_history_account(
    conn: sqlite3.Connection,
    pan: str,
    instrument_id: int,
    exclude_account_id: int | None,
    inst_kind: str,
) -> sqlite3.Row | None:
    allowed_kinds = ("mf_folio", "demat", "broker") if inst_kind == "mutual_fund" else ("demat", "broker")
    placeholders = ",".join("?" for _ in allowed_kinds)
    params: list[object] = [pan, instrument_id, *allowed_kinds]
    excl_sql = ""
    if exclude_account_id is not None:
        excl_sql = "AND a.id != ?"
        params.append(exclude_account_id)
    return conn.execute(
        f"""
        SELECT a.id, a.institution, a.external_id
        FROM ledger_events le
        JOIN accounts a ON a.id = le.account_id
        WHERE a.owner_pan = ? AND a.status = 'active'
          AND le.instrument_id = ?
          AND le.event_type != 'REVERSAL'
          AND a.kind IN ({placeholders})
          {excl_sql}
          AND NOT EXISTS (
              SELECT 1 FROM ledger_events rev
              WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
          )
        ORDER BY CASE WHEN a.institution = 'Zerodha' THEN 0 WHEN a.kind = 'mf_folio' THEN 0 ELSE 1 END, a.id ASC
        LIMIT 1
        """,
        tuple(params),
    ).fetchone()


def preview_import(
    conn: sqlite3.Connection,
    raw_bytes: bytes,
    filename: str,
    *,
    password: str | None = None,
    source_kind: str | None = None,
    force_reparse: bool = False,
) -> ImportPreview:
    """Pure read-only preview: classifies +New, =Duplicate, !Conflict and PAN confirmations."""
    file_sha = hashlib.sha256(raw_bytes).hexdigest()
    parsed = detect_and_parse(raw_bytes, filename, password=password, source_kind=source_kind)
    warnings = list(parsed.warnings)

    existing_file = conn.execute(
        """
        SELECT id, status FROM import_files
        WHERE sha256 = ? AND parser_version = ?
        """,
        (file_sha, parsed.parser_version),
    ).fetchone()
    already_imported = bool(
        existing_file is not None and existing_file["status"] == "committed" and not force_reparse
    )

    acc_by_key = {a.account_key: a for a in parsed.accounts}
    unconfirmed: list[UnconfirmedAccount] = []
    existing_acc_ids: dict[str, int] = {}
    effective_pan_by_key: dict[str, str | None] = {}
    secondary_joint_keys: set[str] = set()

    for acc in parsed.accounts:
        row = _find_existing_account(conn, acc)
        existing_pan = row["owner_pan"] if row else None
        if row:
            existing_acc_ids[acc.account_key] = int(row["id"])

        is_secondary = False
        if acc.holding_pattern == "joint" and existing_pan and acc.detected_pan and existing_pan != acc.detected_pan:
            is_secondary = True
            secondary_joint_keys.add(acc.account_key)

        needs_conf = existing_pan is None or (
            acc.detected_pan is not None and existing_pan != acc.detected_pan and not is_secondary
        )
        # Disambiguate generic ZERODHA-PRIMARY tradebooks when no Client ID is in file
        if acc.external_id == "ZERODHA-PRIMARY" and row is not None and acc.detected_pan is None:
            needs_conf = True

        effective_pan_by_key[acc.account_key] = acc.detected_pan or existing_pan
        unconfirmed.append(
            UnconfirmedAccount(
                account_key=acc.account_key,
                institution=acc.institution,
                external_id=acc.external_id,
                kind=acc.kind,
                detected_pan=acc.detected_pan,
                existing_pan=existing_pan,
                holding_pattern=acc.holding_pattern,
                needs_confirmation=needs_conf,
                is_secondary_joint_copy=is_secondary,
            )
        )

    # Warn if importing Zerodha trades while demat_opening_balance OPENING_LOTs already exist for overlapping ISINs
    if parsed.source_kind == "zerodha_tradebook" and parsed.instruments:
        demat_overlap_names: list[str] = []
        for inst in parsed.instruments.values():
            inst_row = _find_existing_instrument(conn, inst)
            if inst_row is None:
                continue
            has_demat_open = conn.execute(
                """
                SELECT 1 FROM ledger_events le
                WHERE le.instrument_id = ? AND le.event_type = 'OPENING_LOT'
                  AND json_extract(le.detail, '$.demat_opening_balance') = 1
                  AND NOT EXISTS (
                      SELECT 1 FROM ledger_events rev
                      WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                  )
                LIMIT 1
                """,
                (int(inst_row["id"]),),
            ).fetchone()
            if has_demat_open is not None:
                demat_overlap_names.append(inst.ticker or inst.name)
        if demat_overlap_names:
            sample_names = ", ".join(demat_overlap_names[:5])
            warnings.append(
                f"Existing Demat CAS opening balances found for {sample_names}. "
                "Link this Zerodha import to the existing Demat account or reverse the Demat opening-lot import to avoid double-counting shares."
            )

    diff_events: list[DiffEvent] = []
    for row_idx, ev in enumerate(parsed.events):
        acc = acc_by_key[ev.account_key]
        inst = parsed.instruments[ev.instrument_key]
        acc_label = f"{acc.institution} · {acc.external_id}"

        if ev.account_key in secondary_joint_keys:
            diff_events.append(
                DiffEvent(
                    status="duplicate",
                    reason="Secondary joint-holder CAS copy (attributed to first holder PAN)",
                    account_key=ev.account_key,
                    account_label=acc_label,
                    instrument_key=ev.instrument_key,
                    instrument_name=inst.name,
                    isin=inst.isin,
                    event_type=ev.event_type,
                    trade_date=ev.trade_date,
                    quantity=ev.quantity,
                    price=ev.price,
                    amount=ev.amount,
                    fees=ev.fees,
                    dedup_key=ev.dedup_key,
                    occurrence_index=ev.occurrence_index,
                    event=ev,
                    row_index=row_idx,
                    conflicting_event_id=None,
                )
            )
            continue

        acc_id = existing_acc_ids.get(ev.account_key)
        eff_pan = effective_pan_by_key.get(ev.account_key)
        status = "new"
        reason = "New transaction"
        conflicting_id: int | None = None
        inst_row = _find_existing_instrument(conn, inst)

        if acc_id is not None:
            # 1. Exact dedup key match in active (non-reversed) events
            existing_row = conn.execute(
                """
                SELECT le.id, le.trade_date, le.quantity, le.amount, le.price
                FROM ledger_events le
                WHERE le.source_kind = ? AND le.account_id = ?
                  AND le.dedup_key = ? AND le.occurrence_index = ?
                  AND le.event_type != 'REVERSAL'
                  AND NOT EXISTS (
                      SELECT 1 FROM ledger_events rev
                      WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                  )
                """,
                (parsed.source_kind, acc_id, ev.dedup_key, ev.occurrence_index),
            ).fetchone()
            if existing_row is not None:
                status = "duplicate"
                reason = f"Matches existing ledger event #{existing_row['id']}"

        # 2. Opening-balance-only guard (Demat CAS, SOA-MF from Demat CAS, Summary CAS)
        is_opening_only = bool(
            ev.detail.get("opening_balance_only") or ev.detail.get("demat_opening_balance")
        )
        if status == "new" and is_opening_only and inst_row is not None:
            inst_id = int(inst_row["id"])
            if acc_id is not None and _has_active_history(conn, acc_id, inst_id):
                status = "duplicate"
                reason = "Account already has ledger history (closing balance saved for Reconcile only)"
            elif eff_pan:
                other_acc = _find_other_pan_history_account(
                    conn, eff_pan, inst_id, acc_id, inst.kind
                )
                if other_acc is not None:
                    status = "duplicate"
                    other_lbl = f"{other_acc['institution']} · {other_acc['external_id']}"
                    reason = (
                        f"PAN already has ledger history in {other_lbl} "
                        "(closing balance saved for Reconcile only)"
                    )

        # 3. Same-account same-day conflict (ignoring distinct exchange trade_ids)
        if status == "new" and acc_id is not None and inst_row is not None:
            incoming_trade_id = str(ev.detail.get("trade_id") or "").strip()
            same_day_rows = conn.execute(
                """
                SELECT le.id, le.quantity, le.amount, le.detail FROM ledger_events le
                WHERE le.account_id = ? AND le.instrument_id = ?
                  AND le.trade_date = ? AND le.event_type = ?
                  AND le.dedup_key != ?
                  AND le.event_type != 'REVERSAL'
                  AND NOT EXISTS (
                      SELECT 1 FROM ledger_events rev
                      WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                  )
                ORDER BY le.id ASC
                """,
                (acc_id, int(inst_row["id"]), ev.trade_date.isoformat(), ev.event_type, ev.dedup_key),
            ).fetchall()
            for srow in same_day_rows:
                try:
                    sdetail = json.loads(srow["detail"] or "{}")
                except json.JSONDecodeError:
                    sdetail = {}
                existing_trade_id = str(sdetail.get("trade_id") or "").strip()
                if incoming_trade_id and existing_trade_id and incoming_trade_id != existing_trade_id:
                    continue
                status = "conflict"
                conflicting_id = int(srow["id"])
                reason = (
                    f"Same-day {ev.event_type} exists (#{srow['id']}: "
                    f"{srow['quantity']} units, ₹{srow['amount']})"
                )
                break

        # 4. Cross-source / T+2 settlement-window conflict check within same PAN
        if status == "new" and eff_pan and inst_row is not None and not is_opening_only:
            ev_is_acq = ev.event_type in ACQUISITION_TYPES
            ev_is_disp = ev.event_type in DISPOSAL_TYPES
            if ev_is_acq or ev_is_disp:
                d_lo = (ev.trade_date - timedelta(days=2)).isoformat()
                d_hi = (ev.trade_date + timedelta(days=2)).isoformat()
                target_types = ACQUISITION_TYPES if ev_is_acq else DISPOSAL_TYPES
                placeholders = ",".join("?" for _ in target_types)
                excl_sql = "AND le.account_id != ?" if acc_id is not None else ""
                params: list[object] = [
                    eff_pan,
                    int(inst_row["id"]),
                    d_lo,
                    d_hi,
                    *sorted(target_types),
                ]
                if acc_id is not None:
                    params.append(acc_id)
                cross_rows = conn.execute(
                    f"""
                    SELECT le.id, le.trade_date, le.event_type, le.quantity, le.amount,
                           a.institution, a.external_id
                    FROM ledger_events le
                    JOIN accounts a ON a.id = le.account_id
                    WHERE a.owner_pan = ? AND a.status = 'active'
                      AND le.instrument_id = ?
                      AND le.trade_date BETWEEN ? AND ?
                      AND le.event_type IN ({placeholders})
                      {excl_sql}
                      AND NOT EXISTS (
                          SELECT 1 FROM ledger_events rev
                          WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                      )
                    ORDER BY le.id ASC
                    """,
                    tuple(params),
                ).fetchall()
                for crow in cross_rows:
                    cqty = abs(Decimal(crow["quantity"]))
                    camt = abs(Decimal(crow["amount"]))
                    if cqty != abs(ev.quantity):
                        continue
                    amt_close = (
                        abs(camt - abs(ev.amount)) <= Decimal("1.00")
                        or camt == Decimal("0")
                        or abs(ev.amount) == Decimal("0")
                    )
                    if not amt_close:
                        continue
                    status = "conflict"
                    conflicting_id = int(crow["id"])
                    other_lbl = f"{crow['institution']} · {crow['external_id']}"
                    reason = (
                        f"Cross-source match in {other_lbl} (#{crow['id']} on {crow['trade_date']}: "
                        f"{crow['quantity']} units, ₹{crow['amount']})"
                    )
                    break

        diff_events.append(
            DiffEvent(
                status=status,
                reason=reason,
                account_key=ev.account_key,
                account_label=acc_label,
                instrument_key=ev.instrument_key,
                instrument_name=inst.name,
                isin=inst.isin,
                event_type=ev.event_type,
                trade_date=ev.trade_date,
                quantity=ev.quantity,
                price=ev.price,
                amount=ev.amount,
                fees=ev.fees,
                dedup_key=ev.dedup_key,
                occurrence_index=ev.occurrence_index,
                event=ev,
                row_index=row_idx,
                conflicting_event_id=conflicting_id,
            )
        )

    return ImportPreview(
        file_sha256=file_sha,
        filename=filename,
        source_kind=parsed.source_kind,
        parser_version=parsed.parser_version,
        already_imported=already_imported,
        existing_import_id=int(existing_file["id"]) if existing_file else None,
        accounts=parsed.accounts,
        instruments=parsed.instruments,
        unconfirmed_accounts=unconfirmed,
        diff_events=diff_events,
        snapshots=parsed.snapshots,
        warnings=warnings,
    )


def _upsert_pan(conn: sqlite3.Connection, pan: str, now: str) -> None:
    existing = conn.execute("SELECT pan FROM pans WHERE pan = ?", (pan,)).fetchone()
    if existing is None:
        is_first = conn.execute("SELECT count(*) FROM pans").fetchone()[0] == 0
        label = "Primary" if is_first else f"Member {pan[-4:]}"
        conn.execute(
            "INSERT INTO pans (pan, label, is_primary, created_at) VALUES (?, ?, ?, ?)",
            (pan, label, 1 if is_first else 0, now),
        )


def _upsert_account(
    conn: sqlite3.Connection,
    acc: ParsedAccount,
    confirmed_pan: str | None,
    now: str,
) -> int:
    row = _find_existing_account(conn, acc)
    if row is not None:
        # Multi-PAN disambiguation for generic ZERODHA-PRIMARY
        if (
            acc.external_id == "ZERODHA-PRIMARY"
            and confirmed_pan
            and row["owner_pan"]
            and row["owner_pan"] != confirmed_pan
        ):
            disambig_ext = f"ZERODHA-{confirmed_pan[-4:]}"
            disambig_acc = ParsedAccount(
                account_key=f"demat:Zerodha:{disambig_ext}",
                kind=acc.kind,
                institution=acc.institution,
                external_id=disambig_ext,
                detected_pan=confirmed_pan,
                holding_pattern=acc.holding_pattern,
                holder_names=acc.holder_names,
                coverage_start=acc.coverage_start,
                coverage_end=acc.coverage_end,
            )
            return _upsert_account(conn, disambig_acc, confirmed_pan, now)

        acc_id = int(row["id"])
        if confirmed_pan and row["owner_pan"] is None:
            conn.execute(
                "UPDATE accounts SET owner_pan = ?, owner_confirmed_at = ? WHERE id = ?",
                (confirmed_pan, now, acc_id),
            )
        return acc_id

    cur = conn.execute(
        """
        INSERT INTO accounts (
            kind, institution, external_id, owner_pan, holding_pattern,
            owner_confirmed_at, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
        """,
        (
            acc.kind,
            acc.institution,
            acc.external_id,
            confirmed_pan,
            acc.holding_pattern,
            now if confirmed_pan else None,
            now,
        ),
    )
    return int(cur.lastrowid)


def _upsert_instrument(conn: sqlite3.Connection, inst: ParsedInstrument) -> int:
    row = _find_existing_instrument(conn, inst)
    if row is not None:
        return int(row["id"])
    cur = conn.execute(
        """
        INSERT INTO instruments (
            kind, isin, amfi_code, ticker, exchange, name, amc,
            category, sub_category, plan_type, option_type, currency
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            inst.kind,
            inst.isin,
            inst.amfi_code,
            inst.ticker,
            inst.exchange,
            inst.name,
            inst.amc,
            inst.category,
            inst.sub_category,
            inst.plan_type,
            inst.option_type,
            inst.currency,
        ),
    )
    return int(cur.lastrowid)


def _append_reversal_for_event(
    conn: sqlite3.Connection,
    target_event_id: int,
    import_file_id: int,
    now: str,
) -> None:
    already_rev = conn.execute(
        "SELECT 1 FROM ledger_events WHERE event_type = 'REVERSAL' AND related_event_id = ? LIMIT 1",
        (target_event_id,),
    ).fetchone()
    if already_rev is not None:
        return
    r = conn.execute("SELECT * FROM ledger_events WHERE id = ?", (target_event_id,)).fetchone()
    if r is None:
        raise IngestionError(f"Conflicting event #{target_event_id} does not exist.")
    dkey = hashlib.sha256(f"REVERSAL|{r['id']}|REPLACE|{import_file_id}".encode()).hexdigest()[:32]
    conn.execute(
        """
        INSERT INTO ledger_events (
            event_type, account_id, instrument_id, trade_date, settle_date,
            quantity, price, amount, fees, currency, related_event_id,
            source_kind, import_file_id, dedup_key, occurrence_index, detail, created_at
        ) VALUES ('REVERSAL', ?, ?, ?, ?, ?, ?, ?, '0', ?, ?, 'reversal', ?, ?, 0, ?, ?)
        """,
        (
            r["account_id"],
            r["instrument_id"],
            r["trade_date"],
            r["settle_date"],
            r["quantity"],
            r["price"],
            r["amount"],
            r["currency"],
            r["id"],
            import_file_id,
            dkey,
            json.dumps({"reversed_event_id": r["id"], "replaced_by_import_file_id": import_file_id}),
            now,
        ),
    )


def commit_import(
    conn: sqlite3.Connection,
    config: Config,
    preview: ImportPreview,
    raw_bytes: bytes,
    *,
    pan_confirmations: Mapping[str, str] | None = None,
    include_conflicts: bool = False,
    conflict_resolutions: Mapping[int, str] | None = None,
    account_overrides: Mapping[str, int] | None = None,
) -> ImportResult:
    """Atomically commit a previewed import in one BEGIN IMMEDIATE transaction."""
    if preview.already_imported and preview.existing_import_id is not None:
        return ImportResult(
            import_file_id=preview.existing_import_id,
            file_sha256=preview.file_sha256,
            already_imported=True,
            inserted_events=0,
            skipped_duplicates=preview.duplicate_count,
            inserted_snapshots=0,
            warnings=preview.warnings,
        )

    resolutions: dict[int, str] = {}
    for raw_idx, raw_act in (conflict_resolutions or {}).items():
        act = str(raw_act).strip().lower()
        if act not in VALID_CONFLICT_RESOLUTIONS:
            raise IngestionError(f"Unsupported conflict resolution '{raw_act}'.")
        resolutions[int(raw_idx)] = act

    overrides: dict[str, int] = {}
    for acc_k, target_id in (account_overrides or {}).items():
        if target_id is None:
            continue
        tid = int(target_id)
        row = conn.execute(
            "SELECT id FROM accounts WHERE id = ? AND status = 'active'", (tid,)
        ).fetchone()
        if row is None:
            raise IngestionError(f"Invalid account override id {tid} for {acc_k}.")
        overrides[acc_k] = tid

    confirmations = {k: v.strip().upper() for k, v in (pan_confirmations or {}).items() if v.strip()}
    for acc_k, pan_val in confirmations.items():
        if not PAN_FORMAT_RE.match(pan_val):
            raise IngestionError(f"Invalid PAN format '{pan_val}' for {acc_k}. Expected e.g. ABCDE1234F.")
    for u in preview.unconfirmed_accounts:
        if u.account_key in overrides:
            continue
        if u.needs_confirmation and not confirmations.get(u.account_key) and not u.detected_pan and not u.existing_pan:
            raise IngestionError(
                f"PAN confirmation required for {u.institution} · {u.external_id}."
            )

    config.ensure_dirs()
    raw_dest = config.imports_dir / preview.file_sha256
    if not raw_dest.exists():
        raw_dest.write_bytes(raw_bytes)

    now = datetime.now(UTC).isoformat()
    inserted_events = 0
    skipped_dups = preview.duplicate_count
    inserted_snaps = 0

    with write_tx(conn):
        existing_imp = conn.execute(
            "SELECT id FROM import_files WHERE sha256 = ? AND parser_version = ?",
            (preview.file_sha256, preview.parser_version),
        ).fetchone()
        if existing_imp is not None:
            import_file_id = int(existing_imp["id"])
            conn.execute(
                "UPDATE import_files SET status = 'committed', imported_at = ? WHERE id = ?",
                (now, import_file_id),
            )
            conn.execute(
                "DELETE FROM statement_snapshots WHERE import_file_id = ?",
                (import_file_id,),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO import_files (sha256, filename, parser_version, source_kind, imported_at, status, summary)
                VALUES (?, ?, ?, ?, ?, 'committed', ?)
                """,
                (
                    preview.file_sha256,
                    preview.filename,
                    preview.parser_version,
                    preview.source_kind,
                    now,
                    json.dumps({"warnings": preview.warnings}),
                ),
            )
            import_file_id = int(cur.lastrowid)

        account_ids: dict[str, int] = {}
        account_pans: dict[str, str | None] = {}
        for acc in preview.accounts:
            pan = confirmations.get(acc.account_key) or acc.detected_pan
            if pan:
                _upsert_pan(conn, pan, now)
            if acc.account_key in overrides:
                acc_id = overrides[acc.account_key]
                acc_row = conn.execute("SELECT owner_pan FROM accounts WHERE id = ?", (acc_id,)).fetchone()
                existing_acc_pan = acc_row["owner_pan"] if acc_row else None
                eff_pan = existing_acc_pan or pan
                if pan and acc_row and existing_acc_pan is None:
                    conn.execute(
                        "UPDATE accounts SET owner_pan = ?, owner_confirmed_at = ? WHERE id = ?",
                        (pan, now, acc_id),
                    )
            else:
                acc_id = _upsert_account(conn, acc, pan, now)
                acc_row = conn.execute("SELECT owner_pan FROM accounts WHERE id = ?", (acc_id,)).fetchone()
                eff_pan = pan or (acc_row["owner_pan"] if acc_row else None)
            account_ids[acc.account_key] = acc_id
            account_pans[acc.account_key] = eff_pan
            conn.execute(
                """
                INSERT INTO import_file_coverage (import_file_id, account_id, coverage_start, coverage_end)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(import_file_id, account_id) DO UPDATE SET
                    coverage_start = excluded.coverage_start,
                    coverage_end = excluded.coverage_end
                """,
                (
                    import_file_id,
                    acc_id,
                    acc.coverage_start.isoformat() if acc.coverage_start else None,
                    acc.coverage_end.isoformat() if acc.coverage_end else None,
                ),
            )

        instrument_ids: dict[str, int] = {}
        for inst_key, inst in preview.instruments.items():
            instrument_ids[inst_key] = _upsert_instrument(conn, inst)

        reversed_demat_pairs: set[tuple[int, int]] = set()
        for diff in preview.diff_events:
            if diff.status == "duplicate":
                continue
            action = "insert"
            if diff.status == "conflict":
                action = resolutions.get(
                    diff.row_index,
                    "keep_both" if include_conflicts else "skip",
                )
                if action == "skip":
                    skipped_dups += 1
                    continue
                if action == "replace_existing":
                    if diff.conflicting_event_id is None:
                        raise IngestionError(
                            f"Conflict row #{diff.row_index} has no conflicting_event_id to replace."
                        )
                    _append_reversal_for_event(conn, diff.conflicting_event_id, import_file_id, now)

            ev = diff.event
            acc_id = account_ids[ev.account_key]
            inst_id = instrument_ids[ev.instrument_key]
            is_opening_only = bool(
                ev.detail.get("opening_balance_only") or ev.detail.get("demat_opening_balance")
            )

            # Prevent silent duplicate insertion when account was disambiguated or overridden at commit time
            occ = ev.occurrence_index
            if action != "keep_both":
                active_dup = conn.execute(
                    """
                    SELECT 1 FROM ledger_events le
                    WHERE le.source_kind = ? AND le.account_id = ?
                      AND le.dedup_key = ? AND le.occurrence_index = ?
                      AND le.event_type != 'REVERSAL'
                      AND NOT EXISTS (
                          SELECT 1 FROM ledger_events rev
                          WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                      )
                    LIMIT 1
                    """,
                    (preview.source_kind, acc_id, ev.dedup_key, occ),
                ).fetchone()
                if active_dup is not None:
                    skipped_dups += 1
                    continue

            # If linking broker/trade history into an account that already holds demat opening-balance OPENING_LOTs,
            # automatically reverse those superseded opening lots so shares are never double-counted.
            if not is_opening_only and (acc_id, inst_id) not in reversed_demat_pairs:
                reversed_demat_pairs.add((acc_id, inst_id))
                superseded_lots = conn.execute(
                    """
                    SELECT le.id FROM ledger_events le
                    WHERE le.account_id = ? AND le.instrument_id = ?
                      AND le.event_type = 'OPENING_LOT'
                      AND (
                          json_extract(le.detail, '$.demat_opening_balance') = 1
                          OR json_extract(le.detail, '$.opening_balance_only') = 1
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM ledger_events rev
                          WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                      )
                    """,
                    (acc_id, inst_id),
                ).fetchall()
                for slot in superseded_lots:
                    _append_reversal_for_event(conn, int(slot["id"]), import_file_id, now)

            # Handle re-import after reversal (or keep_both) safely by incrementing occurrence_index if needed
            while (
                conn.execute(
                    """
                    SELECT 1 FROM ledger_events
                    WHERE source_kind = ? AND account_id = ? AND dedup_key = ? AND occurrence_index = ?
                    """,
                    (preview.source_kind, acc_id, ev.dedup_key, occ),
                ).fetchone()
                is not None
            ):
                occ += 1

            conn.execute(
                """
                INSERT INTO ledger_events (
                    event_type, account_id, instrument_id, trade_date, settle_date,
                    quantity, price, amount, fees, currency, source_kind,
                    import_file_id, dedup_key, occurrence_index, detail, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev.event_type,
                    acc_id,
                    inst_id,
                    ev.trade_date.isoformat(),
                    ev.settle_date.isoformat() if ev.settle_date else None,
                    str(ev.quantity),
                    str(ev.price),
                    str(ev.amount),
                    str(ev.fees),
                    ev.currency,
                    preview.source_kind,
                    import_file_id,
                    ev.dedup_key,
                    occ,
                    json.dumps(ev.detail),
                    now,
                ),
            )
            inserted_events += 1

        for snap in preview.snapshots:
            acc_id = account_ids[snap.account_key]
            inst_id = instrument_ids[snap.instrument_key]
            inst_obj = preview.instruments[snap.instrument_key]
            eff_pan = account_pans.get(snap.account_key)

            # Route snapshots to the primary account with ledger history when this account has none
            snap_acc_id = acc_id
            if eff_pan and not _has_active_history(conn, acc_id, inst_id):
                allowed_kinds = (
                    ("mf_folio", "demat", "broker")
                    if inst_obj.kind == "mutual_fund"
                    else ("demat", "broker")
                )
                placeholders = ",".join("?" for _ in allowed_kinds)
                primary_matches = conn.execute(
                    f"""
                    SELECT DISTINCT a.id, a.institution, a.kind
                    FROM ledger_events le
                    JOIN accounts a ON a.id = le.account_id
                    WHERE a.owner_pan = ? AND a.status = 'active' AND a.id != ?
                      AND a.kind IN ({placeholders})
                      AND le.instrument_id = ?
                      AND le.event_type != 'REVERSAL'
                      AND NOT EXISTS (
                          SELECT 1 FROM ledger_events rev
                          WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                      )
                    ORDER BY CASE WHEN a.institution = 'Zerodha' THEN 0 WHEN a.kind = 'mf_folio' THEN 0 ELSE 1 END, a.id ASC
                    """,
                    (eff_pan, acc_id, *allowed_kinds, inst_id),
                ).fetchall()
                if len(primary_matches) == 1:
                    snap_acc_id = int(primary_matches[0]["id"])
                elif len(primary_matches) > 1:
                    preferred = [
                        r
                        for r in primary_matches
                        if r["institution"] == "Zerodha" or r["kind"] == "mf_folio"
                    ]
                    if len(preferred) == 1:
                        snap_acc_id = int(preferred[0]["id"])

            conn.execute(
                """
                INSERT INTO statement_snapshots (
                    import_file_id, account_id, instrument_id, as_of,
                    reported_units, reported_value, source_kind
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    import_file_id,
                    snap_acc_id,
                    inst_id,
                    snap.as_of.isoformat(),
                    str(snap.reported_units),
                    str(snap.reported_value) if snap.reported_value is not None else None,
                    preview.source_kind,
                ),
            )
            inserted_snaps += 1

    return ImportResult(
        import_file_id=import_file_id,
        file_sha256=preview.file_sha256,
        already_imported=False,
        inserted_events=inserted_events,
        skipped_duplicates=skipped_dups,
        inserted_snapshots=inserted_snaps,
        warnings=preview.warnings,
    )


def reverse_import(conn: sqlite3.Connection, import_file_id: int) -> int:
    """Append REVERSAL events for all active events in an import batch (never deletes)."""
    now = datetime.now(UTC).isoformat()
    reversed_count = 0
    with write_tx(conn):
        rows = conn.execute(
            """
            SELECT le.* FROM ledger_events le
            WHERE le.import_file_id = ? AND le.event_type != 'REVERSAL'
              AND NOT EXISTS (
                  SELECT 1 FROM ledger_events r
                  WHERE r.event_type = 'REVERSAL' AND r.related_event_id = le.id
              )
            """,
            (import_file_id,),
        ).fetchall()

        for r in rows:
            dkey = hashlib.sha256(f"REVERSAL|{r['id']}".encode()).hexdigest()[:32]
            conn.execute(
                """
                INSERT INTO ledger_events (
                    event_type, account_id, instrument_id, trade_date, settle_date,
                    quantity, price, amount, fees, currency, related_event_id,
                    source_kind, import_file_id, dedup_key, occurrence_index, detail, created_at
                ) VALUES ('REVERSAL', ?, ?, ?, ?, ?, ?, ?, '0', ?, ?, 'reversal', ?, ?, 0, ?, ?)
                """,
                (
                    r["account_id"],
                    r["instrument_id"],
                    r["trade_date"],
                    r["settle_date"],
                    r["quantity"],
                    r["price"],
                    r["amount"],
                    r["currency"],
                    r["id"],
                    import_file_id,
                    dkey,
                    json.dumps({"reversed_event_id": r["id"]}),
                    now,
                ),
            )
            reversed_count += 1

        conn.execute(
            "DELETE FROM statement_snapshots WHERE import_file_id = ?",
            (import_file_id,),
        )
        conn.execute(
            "UPDATE import_files SET status = 'reversed' WHERE id = ?",
            (import_file_id,),
        )
    return reversed_count
