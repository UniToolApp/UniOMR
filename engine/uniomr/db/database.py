"""SQLite access layer with forward-only migrations.

Migrations are the numbered ``NNN_*.sql`` files next to this module and are
tracked with ``PRAGMA user_version``. Every connection enables foreign keys and
WAL journaling so that the desktop app can save automatically and safely.
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

MIGRATIONS_DIR = Path(__file__).resolve().parent


def utcnow() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _migrations() -> list[tuple[int, Path]]:
    out = []
    for p in sorted(MIGRATIONS_DIR.glob("[0-9][0-9][0-9]_*.sql")):
        out.append((int(p.name[:3]), p))
    return out


class Database:
    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self._lock = threading.RLock()
        self._conn = self._open(self.path)
        self.migrate()

    @staticmethod
    def _open(path: Path) -> sqlite3.Connection:
        path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
        return conn

    # ------------------------------------------------------------------ schema
    @property
    def schema_version(self) -> int:
        return self._conn.execute("PRAGMA user_version").fetchone()[0]

    def migrate(self) -> None:
        with self._lock:
            current = self.schema_version
            for version, path in _migrations():
                if version <= current:
                    continue
                sql = path.read_text(encoding="utf-8")
                self._conn.execute("BEGIN")
                try:
                    for stmt in _split_sql(sql):
                        self._conn.execute(stmt)
                    self._conn.execute(f"PRAGMA user_version = {version}")
                    self._conn.execute("COMMIT")
                except Exception:
                    self._conn.execute("ROLLBACK")
                    raise

    # ------------------------------------------------------------------ queries
    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield self._conn
                self._conn.execute("COMMIT")
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def execute(self, sql: str, params: tuple | dict = ()) -> sqlite3.Cursor:
        with self._lock:
            return self._conn.execute(sql, params)

    # Rows are fetched while the lock is held: the connection is shared by the
    # RPC threads and the background grading thread.
    def one(self, sql: str, params: tuple | dict = ()) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(sql, params).fetchone()
        return dict(row) if row else None

    def all(self, sql: str, params: tuple | dict = ()) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def scalar(self, sql: str, params: tuple | dict = ()) -> Any:
        with self._lock:
            row = self._conn.execute(sql, params).fetchone()
        return row[0] if row else None

    def log(self, level: str, source: str, message: str, context: Any = None) -> None:
        self.execute(
            "INSERT INTO event_log(ts, level, source, message, context_json) VALUES (?,?,?,?,?)",
            (utcnow(), level, source, message, json.dumps(context, ensure_ascii=False) if context is not None else None),
        )

    # ------------------------------------------------------------------ backup
    def backup_to(self, dest: Path | str) -> Path:
        """Consistent online backup using SQLite's backup API."""
        dest = Path(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(dest.suffix + ".partial")
        if tmp.exists():
            tmp.unlink()
        with self._lock:
            target = sqlite3.connect(str(tmp))
            try:
                self._conn.backup(target)
            finally:
                target.close()
        tmp.replace(dest)
        return dest

    def restore_from(self, src: Path | str) -> None:
        """Replace the live database with a backup after validating it."""
        src = Path(src)
        check = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
        try:
            if check.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("Backup file failed SQLite integrity check")
            tables = {r[0] for r in check.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"university_profile", "templates", "sheet_layouts"} <= tables:
                raise ValueError("File is not a UniOMR database backup")
            version = check.execute("PRAGMA user_version").fetchone()[0]
        finally:
            check.close()
        latest = max(v for v, _ in _migrations())
        if version > latest:
            raise ValueError("Backup was created by a newer UniOMR version")
        with self._lock:
            # Safety copy of the current database before overwriting it.
            self.backup_to(self.path.with_name(self.path.stem + ".before-restore.sqlite3"))
            source = sqlite3.connect(str(src))
            try:
                source.backup(self._conn)
            finally:
                source.close()
            self.migrate()

    def close(self) -> None:
        with self._lock:
            self._conn.close()


def _split_sql(sql: str) -> list[str]:
    """Split a migration file into statements.

    Migration files must not contain semicolons inside comments or string
    literals (no triggers are used), which keeps this split trivial and
    lets each statement run inside one explicit transaction.
    """
    return [s.strip() for s in sql.split(";") if s.strip() and not all(
        ln.strip().startswith("--") or not ln.strip() for ln in s.splitlines())]
