"""Two-step preview/commit ingestion pipeline and import reversal."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Mapping
from datetime import UTC, datetime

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
from chavanni.core.ingest.parsers.cas_pdf import parse_cas_pdf
from chavanni.core.ingest.parsers.cdsl_dpc9 import parse_cdsl_dpc9
from chavanni.core.ingest.parsers.chavanni_csv import parse_chavanni_csv
from chavanni.core.ingest.parsers.zerodha import parse_zerodha_tradebook

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB


class IngestionError(ValueError):
    """Raised on unsupported format, bad password, or invalid import state."""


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
        return parse_zerodha_tradebook(raw_bytes, is_xlsx=True)

    if kind == "cdsl_dpc9" or lower_name.endswith(".dpc9") or raw_bytes[:3] == b"01~":
        return parse_cdsl_dpc9(raw_bytes)

    if kind == "zerodha_tradebook" or lower_name.endswith(".csv"):
        head = raw_bytes[:1024].decode("utf-8-sig", errors="replace").lower()
        if "symbol" in head and "trade_date" in head and "trade_type" in head:
            return parse_zerodha_tradebook(raw_bytes, is_xlsx=False)
        if "event_type" in head and "trade_date" in head:
            return parse_chavanni_csv(raw_bytes)
        if kind == "zerodha_tradebook":
            return parse_zerodha_tradebook(raw_bytes, is_xlsx=False)
        return parse_chavanni_csv(raw_bytes)

    raise IngestionError(
        f"Unrecognized file format for '{filename}'. Supported: CAS PDF, Zerodha CSV/XLSX, CDSL DPC9, Chavanni CSV."
    )


def _find_existing_account(conn: sqlite3.Connection, acc: ParsedAccount) -> sqlite3.Row | None:
    return conn.execute(
        """
        SELECT * FROM accounts
        WHERE kind = ? AND institution = ? AND external_id = ? AND status = 'active'
        """,
        (acc.kind, acc.institution, acc.external_id),
    ).fetchone()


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

    diff_events: list[DiffEvent] = []
    for ev in parsed.events:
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
                )
            )
            continue

        acc_id = existing_acc_ids.get(ev.account_key)
        status = "new"
        reason = "New transaction"

        if acc_id is not None:
            # Check exact dedup key match in active (non-reversed) events
            existing_row = conn.execute(
                """
                SELECT le.id, le.trade_date, le.quantity, le.amount, le.price
                FROM ledger_events le
                WHERE le.source_kind = ? AND le.account_id = ?
                  AND le.dedup_key = ? AND le.occurrence_index = ?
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
            elif ev.detail.get("demat_opening_balance"):
                inst_row = _find_existing_instrument(conn, inst)
                if inst_row is not None:
                    has_history = conn.execute(
                        """
                        SELECT 1 FROM ledger_events le
                        WHERE le.account_id = ? AND le.instrument_id = ?
                          AND NOT EXISTS (
                              SELECT 1 FROM ledger_events rev
                              WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                          )
                        LIMIT 1
                        """,
                        (acc_id, int(inst_row["id"])),
                    ).fetchone()
                    if has_history is not None:
                        status = "duplicate"
                        reason = "Account already has ledger history (closing balance saved for Reconcile only)"
            if status == "new":
                # Check for same-day same-instrument conflict with differing amount/units
                inst_row = _find_existing_instrument(conn, inst)
                if inst_row is not None:
                    same_day = conn.execute(
                        """
                        SELECT le.id, le.quantity, le.amount FROM ledger_events le
                        WHERE le.account_id = ? AND le.instrument_id = ?
                          AND le.trade_date = ? AND le.event_type = ?
                          AND le.dedup_key != ?
                          AND NOT EXISTS (
                              SELECT 1 FROM ledger_events rev
                              WHERE rev.event_type = 'REVERSAL' AND rev.related_event_id = le.id
                          )
                        """,
                        (acc_id, int(inst_row["id"]), ev.trade_date.isoformat(), ev.event_type, ev.dedup_key),
                    ).fetchone()
                    if same_day is not None:
                        status = "conflict"
                        reason = (
                            f"Same-day {ev.event_type} exists (#{same_day['id']}: "
                            f"{same_day['quantity']} units, ₹{same_day['amount']})"
                        )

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
        warnings=parsed.warnings,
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
        acc_id = int(row["id"])
        if confirmed_pan and row["owner_pan"] != confirmed_pan and row["owner_pan"] is None:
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


def commit_import(
    conn: sqlite3.Connection,
    config: Config,
    preview: ImportPreview,
    raw_bytes: bytes,
    *,
    pan_confirmations: Mapping[str, str] | None = None,
    include_conflicts: bool = False,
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

    confirmations = {k: v.strip().upper() for k, v in (pan_confirmations or {}).items() if v.strip()}
    for u in preview.unconfirmed_accounts:
        if u.needs_confirmation and not confirmations.get(u.account_key) and not u.detected_pan:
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
        for acc in preview.accounts:
            pan = confirmations.get(acc.account_key) or acc.detected_pan
            if pan:
                _upsert_pan(conn, pan, now)
            acc_id = _upsert_account(conn, acc, pan, now)
            account_ids[acc.account_key] = acc_id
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

        for diff in preview.diff_events:
            if diff.status == "duplicate":
                continue
            if diff.status == "conflict" and not include_conflicts:
                skipped_dups += 1
                continue
            ev = diff.event
            acc_id = account_ids[ev.account_key]
            inst_id = instrument_ids[ev.instrument_key]
            # Handle re-import after reversal safely by incrementing occurrence_index if needed
            occ = ev.occurrence_index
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
            conn.execute(
                """
                INSERT INTO statement_snapshots (
                    import_file_id, account_id, instrument_id, as_of,
                    reported_units, reported_value, source_kind
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    import_file_id,
                    acc_id,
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
            "UPDATE import_files SET status = 'reversed' WHERE id = ?",
            (import_file_id,),
        )
    return reversed_count
