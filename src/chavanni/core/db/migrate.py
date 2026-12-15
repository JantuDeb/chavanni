"""Schema migration runner using PRAGMA user_version."""

from __future__ import annotations

from pathlib import Path

from chavanni.core.db.connect import SCHEMA_VERSION, connect_rw

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"


def migrate(db_path: Path) -> int:
    """Ensure WAL mode and apply pending numbered SQL migrations."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = connect_rw(db_path, check_version=False)
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
        current = int(conn.execute("PRAGMA user_version").fetchone()[0])

        files = sorted(MIGRATIONS_DIR.glob("*.sql"))
        for sql_file in files:
            prefix = sql_file.name.split("_", 1)[0]
            version = int(prefix)
            if version <= current:
                continue
            script = sql_file.read_text(encoding="utf-8")
            # executescript commits any open transaction automatically
            conn.executescript(script)
            conn.execute(f"PRAGMA user_version = {version}")
            current = version

        if current != SCHEMA_VERSION:
            raise RuntimeError(f"Expected schema version {SCHEMA_VERSION}, got {current}")
        return current
    finally:
        conn.close()
