from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path

from dotenv import load_dotenv


load_dotenv()


SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS variables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('independent', 'dependent')),
    value_type TEXT NOT NULL CHECK (value_type IN ('float', 'bool')),
    created_at TEXT NOT NULL,
    UNIQUE(project_id, name),
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS record_values (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id INTEGER NOT NULL,
    variable_id INTEGER NOT NULL,
    value_text TEXT,
    is_null INTEGER NOT NULL DEFAULT 0 CHECK (is_null IN (0, 1)),
    UNIQUE(record_id, variable_id),
    FOREIGN KEY(record_id) REFERENCES records(id) ON DELETE CASCADE,
    FOREIGN KEY(variable_id) REFERENCES variables(id) ON DELETE CASCADE
);
"""


def get_db_path() -> Path:
    import os

    return Path(os.getenv("DAILY_APP_DB", "data/app.db"))


def ensure_database() -> None:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.executescript(SCHEMA)


@contextmanager
def get_connection():
    ensure_database()
    with sqlite3.connect(get_db_path()) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        yield conn
