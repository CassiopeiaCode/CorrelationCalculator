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
    sort_order INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS variables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('independent', 'dependent')),
    value_type TEXT NOT NULL CHECK (value_type IN ('float', 'bool')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(project_id, name),
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    deleted_at TEXT DEFAULT NULL,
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
        project_columns = {row[1] for row in conn.execute("PRAGMA table_info(projects)").fetchall()}
        if "sort_order" not in project_columns:
            conn.execute("ALTER TABLE projects ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0")
        if "deleted_at" not in project_columns:
            conn.execute("ALTER TABLE projects ADD COLUMN deleted_at TEXT DEFAULT NULL")

        columns = {row[1] for row in conn.execute("PRAGMA table_info(variables)").fetchall()}
        if "sort_order" not in columns:
            conn.execute("ALTER TABLE variables ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0")
        if "deleted_at" not in columns:
            conn.execute("ALTER TABLE variables ADD COLUMN deleted_at TEXT DEFAULT NULL")

        record_columns = {row[1] for row in conn.execute("PRAGMA table_info(records)").fetchall()}
        if "deleted_at" not in record_columns:
            conn.execute("ALTER TABLE records ADD COLUMN deleted_at TEXT DEFAULT NULL")

        ordered_projects = conn.execute("SELECT id FROM projects ORDER BY created_at, id").fetchall()
        for index, row in enumerate(ordered_projects, start=1):
            conn.execute("UPDATE projects SET sort_order = ? WHERE id = ? AND sort_order = 0", (index, row[0]))

        ordered_rows = conn.execute(
            "SELECT id, project_id FROM variables ORDER BY project_id, kind, id"
        ).fetchall()
        current_project_id = None
        current_sort_order = 0
        for row in ordered_rows:
            if row[1] != current_project_id:
                current_project_id = row[1]
                current_sort_order = 1
            else:
                current_sort_order += 1
            conn.execute(
                "UPDATE variables SET sort_order = ? WHERE id = ? AND sort_order = 0",
                (current_sort_order, row[0]),
            )


@contextmanager
def get_connection():
    ensure_database()
    with sqlite3.connect(get_db_path()) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        yield conn
