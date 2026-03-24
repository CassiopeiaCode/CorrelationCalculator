from __future__ import annotations

import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from dotenv import load_dotenv
from starlette.middleware.sessions import SessionMiddleware

from app.analysis import (
    build_auto_fit,
    build_fit,
    display_decimal,
    normalize_decimal_text,
    parse_value,
    pearson_correlation,
)
from app.database import ensure_database, get_connection


load_dotenv()

UTC_PLUS_8 = timezone(timedelta(hours=8))


def get_app_password() -> str:
    return os.getenv("DAILY_APP_PASSWORD", "admin123")


def get_app_host() -> str:
    return os.getenv("DAILY_APP_HOST", "127.0.0.1")


def get_app_port() -> int:
    raw_port = os.getenv("DAILY_APP_PORT", "8000")
    try:
        return int(raw_port)
    except ValueError as exc:
        raise ValueError("DAILY_APP_PORT must be an integer.") from exc


@asynccontextmanager
async def lifespan(_: FastAPI):
    ensure_database()
    yield


app = FastAPI(title="Daily Correlation Calculator", lifespan=lifespan)
app.add_middleware(
    SessionMiddleware,
    secret_key=os.getenv("DAILY_APP_SECRET", "dev-secret"),
    same_site="lax",
)

STATIC_DIR = os.path.join(os.path.dirname(__file__), "..", "static")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


class LoginPayload(BaseModel):
    password: str


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""


class ProjectUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""


class ProjectReorderPayload(BaseModel):
    project_ids: list[int]


class VariableCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    kind: str
    value_type: str


class VariableRename(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class VariableReorderPayload(BaseModel):
    variable_ids: list[int]


class RecordCreate(BaseModel):
    display_name: str | None = None


class RecordRename(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)


class RecordValuePayload(BaseModel):
    variable_id: int
    value_text: str | None = None
    is_null: bool = False


class RecordSave(BaseModel):
    values: list[RecordValuePayload]


def now_text() -> str:
    return datetime.now(UTC).astimezone(UTC_PLUS_8).strftime("%Y-%m-%d %H:%M:%S")


def require_auth(request: Request) -> None:
    if not request.session.get("authenticated"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")


def row_to_project(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "sort_order": row["sort_order"],
        "deleted_at": row["deleted_at"],
        "created_at": row["created_at"],
    }


def fetch_project_or_404(project_id: int, *, include_deleted: bool = False) -> dict[str, Any]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Project not found.")
        if not include_deleted and row["deleted_at"] is not None:
            raise HTTPException(status_code=404, detail="Project not found.")
        return row_to_project(row)


def fetch_project_detail(project_id: int) -> dict[str, Any]:
    with get_connection() as conn:
        project_row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if project_row is None or project_row["deleted_at"] is not None:
            raise HTTPException(status_code=404, detail="Project not found.")

        variable_rows = conn.execute(
            """
            SELECT * FROM variables
            WHERE project_id = ? AND deleted_at IS NULL
            ORDER BY sort_order, id
            """,
            (project_id,),
        ).fetchall()
        record_rows = conn.execute(
            """
            SELECT * FROM records
            WHERE project_id = ? AND deleted_at IS NULL
            ORDER BY created_at DESC, id DESC
            """,
            (project_id,),
        ).fetchall()

        return {
            **row_to_project(project_row),
            "variables": [
                {
                    "id": row["id"],
                    "name": row["name"],
                    "kind": row["kind"],
                    "value_type": row["value_type"],
                    "sort_order": row["sort_order"],
                    "created_at": row["created_at"],
                }
                for row in variable_rows
            ],
            "records": [
                {
                    "id": row["id"],
                    "display_name": row["display_name"],
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                }
                for row in record_rows
            ],
        }


def fetch_record_detail(project_id: int, record_id: int) -> dict[str, Any]:
    with get_connection() as conn:
        record = conn.execute(
            "SELECT * FROM records WHERE id = ? AND project_id = ?", (record_id, project_id)
        ).fetchone()
        if record is None or record["deleted_at"] is not None:
            raise HTTPException(status_code=404, detail="Record not found.")

        variable_rows = conn.execute(
            """
            SELECT v.id, v.name, v.kind, v.value_type, rv.value_text, rv.is_null
            FROM variables v
            LEFT JOIN record_values rv
                ON rv.variable_id = v.id AND rv.record_id = ?
            WHERE v.project_id = ? AND v.deleted_at IS NULL
            ORDER BY v.sort_order, v.id
            """,
            (record_id, project_id),
        ).fetchall()
        return {
            "id": record["id"],
            "project_id": record["project_id"],
            "display_name": record["display_name"],
            "created_at": record["created_at"],
            "updated_at": record["updated_at"],
            "values": [
                {
                    "variable_id": row["id"],
                    "name": row["name"],
                    "kind": row["kind"],
                    "value_type": row["value_type"],
                    "value_text": row["value_text"],
                    "display_value": display_decimal(row["value_text"]) if row["value_text"] else "",
                    "is_null": bool(row["is_null"]) if row["is_null"] is not None else True,
                }
                for row in variable_rows
            ],
        }


def collect_pairs(project_id: int, x_id: int, y_id: int):
    with get_connection() as conn:
        variable_rows = conn.execute(
            """
            SELECT * FROM variables
            WHERE project_id = ? AND id IN (?, ?) AND deleted_at IS NULL
            """,
            (project_id, x_id, y_id),
        ).fetchall()
        if len(variable_rows) != 2:
            raise HTTPException(status_code=404, detail="Variable not found.")
        variables = {row["id"]: dict(row) for row in variable_rows}
        if variables[x_id]["kind"] != "independent" or variables[y_id]["kind"] != "dependent":
            raise HTTPException(status_code=400, detail="Variable kinds do not match X/Y requirements.")

        rows = conn.execute(
            """
            SELECT xv.value_text AS x_value, yv.value_text AS y_value
            FROM records r
            LEFT JOIN record_values xv
                ON xv.record_id = r.id AND xv.variable_id = ?
            LEFT JOIN record_values yv
                ON yv.record_id = r.id AND yv.variable_id = ?
            WHERE r.project_id = ? AND r.deleted_at IS NULL
            ORDER BY r.created_at, r.id
            """,
            (x_id, y_id, project_id),
        ).fetchall()

        pairs = []
        for row in rows:
            x_value = parse_value(row["x_value"], variables[x_id]["value_type"])
            y_value = parse_value(row["y_value"], variables[y_id]["value_type"])
            if x_value is None or y_value is None:
                continue
            pairs.append((x_value, y_value))
        return pairs, variables[x_id], variables[y_id]


def fetch_project_trash(project_id: int) -> dict[str, Any]:
    fetch_project_or_404(project_id)
    with get_connection() as conn:
        variable_rows = conn.execute(
            """
            SELECT * FROM variables
            WHERE project_id = ? AND deleted_at IS NOT NULL
            ORDER BY deleted_at DESC, id DESC
            """,
            (project_id,),
        ).fetchall()
        record_rows = conn.execute(
            """
            SELECT * FROM records
            WHERE project_id = ? AND deleted_at IS NOT NULL
            ORDER BY deleted_at DESC, id DESC
            """,
            (project_id,),
        ).fetchall()
    return {
        "variables": [dict(row) for row in variable_rows],
        "records": [dict(row) for row in record_rows],
    }


@app.get("/")
def index() -> FileResponse:
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


@app.post("/api/login")
def login(payload: LoginPayload, request: Request) -> dict[str, bool]:
    if payload.password != get_app_password():
        raise HTTPException(status_code=401, detail="Invalid password.")
    request.session["authenticated"] = True
    return {"ok": True}


@app.post("/api/logout")
def logout(request: Request) -> dict[str, bool]:
    request.session.clear()
    return {"ok": True}


@app.get("/api/session")
def session_state(request: Request) -> dict[str, bool]:
    return {"authenticated": bool(request.session.get("authenticated"))}


@app.get("/api/projects")
def list_projects(_: None = Depends(require_auth)) -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY sort_order, id"
        ).fetchall()
        return [row_to_project(row) for row in rows]


@app.get("/api/trash/projects")
def list_project_trash(_: None = Depends(require_auth)) -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC"
        ).fetchall()
        return [row_to_project(row) for row in rows]


@app.post("/api/projects")
def create_project(payload: ProjectCreate, _: None = Depends(require_auth)) -> dict[str, Any]:
    try:
        with get_connection() as conn:
            next_sort_order = conn.execute(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM projects"
            ).fetchone()[0]
            cursor = conn.execute(
                "INSERT INTO projects (name, description, sort_order, created_at) VALUES (?, ?, ?, ?)",
                (payload.name.strip(), payload.description.strip(), next_sort_order, now_text()),
            )
            project_id = cursor.lastrowid
    except Exception as exc:
        if "UNIQUE constraint failed" in str(exc):
            raise HTTPException(status_code=400, detail="Project name already exists.") from exc
        raise
    return fetch_project_or_404(project_id)


@app.put("/api/projects/reorder")
def reorder_projects(payload: ProjectReorderPayload, _: None = Depends(require_auth)) -> dict[str, bool]:
    with get_connection() as conn:
        rows = conn.execute("SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY sort_order, id").fetchall()
        existing_ids = [row["id"] for row in rows]
        if sorted(payload.project_ids) != sorted(existing_ids):
            raise HTTPException(status_code=400, detail="Project order payload does not match active projects.")
        for sort_order, project_id in enumerate(payload.project_ids, start=1):
            conn.execute(
                "UPDATE projects SET sort_order = ? WHERE id = ? AND deleted_at IS NULL",
                (sort_order, project_id),
            )
    return {"ok": True}


@app.put("/api/projects/{project_id}")
def update_project(project_id: int, payload: ProjectUpdate, _: None = Depends(require_auth)) -> dict[str, Any]:
    with get_connection() as conn:
        cursor = conn.execute(
            "UPDATE projects SET name = ?, description = ? WHERE id = ? AND deleted_at IS NULL",
            (payload.name.strip(), payload.description.strip(), project_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Project not found.")
    return fetch_project_or_404(project_id)


@app.get("/api/projects/{project_id}")
def project_detail(project_id: int, _: None = Depends(require_auth)) -> dict[str, Any]:
    return fetch_project_detail(project_id)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, _: None = Depends(require_auth)) -> dict[str, bool]:
    fetch_project_or_404(project_id)
    with get_connection() as conn:
        conn.execute(
            "UPDATE projects SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
            (now_text(), project_id),
        )
    return {"ok": True}


@app.post("/api/trash/projects/{project_id}/restore")
def restore_project(project_id: int, _: None = Depends(require_auth)) -> dict[str, bool]:
    project = fetch_project_or_404(project_id, include_deleted=True)
    if project["deleted_at"] is None:
        raise HTTPException(status_code=400, detail="Project is not in trash.")
    with get_connection() as conn:
        next_sort_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM projects"
        ).fetchone()[0]
        conn.execute(
            "UPDATE projects SET deleted_at = NULL, sort_order = ? WHERE id = ?",
            (next_sort_order, project_id),
        )
    return {"ok": True}


@app.post("/api/projects/{project_id}/variables")
def create_variable(project_id: int, payload: VariableCreate, _: None = Depends(require_auth)) -> dict[str, Any]:
    if payload.kind not in {"independent", "dependent"}:
        raise HTTPException(status_code=400, detail="Invalid variable kind.")
    if payload.value_type not in {"float", "bool"}:
        raise HTTPException(status_code=400, detail="Invalid variable type.")
    fetch_project_or_404(project_id)
    try:
        with get_connection() as conn:
            next_sort_order = conn.execute(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM variables WHERE project_id = ?",
                (project_id,),
            ).fetchone()[0]
            cursor = conn.execute(
                """
                INSERT INTO variables (project_id, name, kind, value_type, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (project_id, payload.name.strip(), payload.kind, payload.value_type, next_sort_order, now_text()),
            )
            variable_id = cursor.lastrowid
            row = conn.execute("SELECT * FROM variables WHERE id = ?", (variable_id,)).fetchone()
            return dict(row)
    except Exception as exc:
        if "UNIQUE constraint failed" in str(exc):
            raise HTTPException(status_code=400, detail="Variable name already exists in this project.") from exc
        raise


@app.get("/api/projects/{project_id}/trash")
def project_trash(project_id: int, _: None = Depends(require_auth)) -> dict[str, Any]:
    return fetch_project_trash(project_id)


@app.put("/api/projects/{project_id}/variables/reorder")
def reorder_variables(
    project_id: int, payload: VariableReorderPayload, _: None = Depends(require_auth)
) -> dict[str, bool]:
    detail = fetch_project_detail(project_id)
    existing_ids = [item["id"] for item in detail["variables"]]
    if sorted(payload.variable_ids) != sorted(existing_ids):
        raise HTTPException(status_code=400, detail="Variable order payload does not match project variables.")
    with get_connection() as conn:
        for sort_order, variable_id in enumerate(payload.variable_ids, start=1):
            conn.execute(
                "UPDATE variables SET sort_order = ? WHERE id = ? AND project_id = ? AND deleted_at IS NULL",
                (sort_order, variable_id, project_id),
            )
    return {"ok": True}


@app.put("/api/projects/{project_id}/variables/{variable_id}")
def rename_variable(project_id: int, variable_id: int, payload: VariableRename, _: None = Depends(require_auth)):
    try:
        with get_connection() as conn:
            cursor = conn.execute(
                "UPDATE variables SET name = ? WHERE id = ? AND project_id = ?",
                (payload.name.strip(), variable_id, project_id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Variable not found.")
            row = conn.execute("SELECT * FROM variables WHERE id = ?", (variable_id,)).fetchone()
            return dict(row)
    except HTTPException:
        raise
    except Exception as exc:
        if "UNIQUE constraint failed" in str(exc):
            raise HTTPException(status_code=400, detail="Variable name already exists in this project.") from exc
        raise


@app.delete("/api/projects/{project_id}/variables/{variable_id}")
def delete_variable(project_id: int, variable_id: int, _: None = Depends(require_auth)) -> dict[str, bool]:
    fetch_project_or_404(project_id)
    with get_connection() as conn:
        cursor = conn.execute(
            """
            UPDATE variables
            SET deleted_at = ?
            WHERE id = ? AND project_id = ? AND deleted_at IS NULL
            """,
            (now_text(), variable_id, project_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Variable not found.")
    return {"ok": True}


@app.post("/api/projects/{project_id}/trash/variables/{variable_id}/restore")
def restore_variable(project_id: int, variable_id: int, _: None = Depends(require_auth)) -> dict[str, bool]:
    fetch_project_or_404(project_id)
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM variables WHERE id = ? AND project_id = ?",
            (variable_id, project_id),
        ).fetchone()
        if row is None or row["deleted_at"] is None:
            raise HTTPException(status_code=404, detail="Variable not found in trash.")
        next_sort_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM variables WHERE project_id = ?",
            (project_id,),
        ).fetchone()[0]
        conn.execute(
            "UPDATE variables SET deleted_at = NULL, sort_order = ? WHERE id = ? AND project_id = ?",
            (next_sort_order, variable_id, project_id),
        )
    return {"ok": True}


@app.post("/api/projects/{project_id}/records")
def create_record(project_id: int, payload: RecordCreate, _: None = Depends(require_auth)):
    fetch_project_or_404(project_id)
    timestamp = now_text()
    display_name = payload.display_name.strip() if payload.display_name else timestamp
    with get_connection() as conn:
        cursor = conn.execute(
            """
            INSERT INTO records (project_id, display_name, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            """,
            (project_id, display_name, timestamp, timestamp),
        )
        record_id = cursor.lastrowid
    return fetch_record_detail(project_id, record_id)


@app.get("/api/projects/{project_id}/records/{record_id}")
def record_detail(project_id: int, record_id: int, _: None = Depends(require_auth)):
    return fetch_record_detail(project_id, record_id)


@app.put("/api/projects/{project_id}/records/{record_id}")
def rename_record(project_id: int, record_id: int, payload: RecordRename, _: None = Depends(require_auth)):
    with get_connection() as conn:
        cursor = conn.execute(
            "UPDATE records SET display_name = ?, updated_at = ? WHERE id = ? AND project_id = ? AND deleted_at IS NULL",
            (payload.display_name.strip(), now_text(), record_id, project_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Record not found.")
    return fetch_record_detail(project_id, record_id)


@app.delete("/api/projects/{project_id}/records/{record_id}")
def delete_record(project_id: int, record_id: int, _: None = Depends(require_auth)) -> dict[str, bool]:
    fetch_project_or_404(project_id)
    with get_connection() as conn:
        cursor = conn.execute(
            """
            UPDATE records
            SET deleted_at = ?
            WHERE id = ? AND project_id = ? AND deleted_at IS NULL
            """,
            (now_text(), record_id, project_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Record not found.")
    return {"ok": True}


@app.post("/api/projects/{project_id}/trash/records/{record_id}/restore")
def restore_record(project_id: int, record_id: int, _: None = Depends(require_auth)) -> dict[str, bool]:
    fetch_project_or_404(project_id)
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM records WHERE id = ? AND project_id = ?",
            (record_id, project_id),
        ).fetchone()
        if row is None or row["deleted_at"] is None:
            raise HTTPException(status_code=404, detail="Record not found in trash.")
        conn.execute(
            "UPDATE records SET deleted_at = NULL WHERE id = ? AND project_id = ?",
            (record_id, project_id),
        )
    return {"ok": True}


@app.put("/api/projects/{project_id}/records/{record_id}/values")
def save_record_values(project_id: int, record_id: int, payload: RecordSave, _: None = Depends(require_auth)):
    detail = fetch_project_detail(project_id)
    variable_map = {item["id"]: item for item in detail["variables"]}
    fetch_record_detail(project_id, record_id)
    with get_connection() as conn:
        for item in payload.values:
            variable = variable_map.get(item.variable_id)
            if variable is None:
                raise HTTPException(status_code=400, detail=f"Variable {item.variable_id} does not belong to project.")

            value_text = item.value_text.strip() if item.value_text is not None else None
            is_null = item.is_null or value_text in {None, ""}
            if variable["value_type"] == "bool" and not is_null and value_text not in {"0", "1"}:
                raise HTTPException(status_code=400, detail=f"Variable {variable['name']} requires 0 or 1.")
            if variable["value_type"] == "float" and not is_null:
                try:
                    value_text = normalize_decimal_text(value_text)
                except (InvalidOperation, TypeError, ValueError) as exc:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Variable {variable['name']} requires a valid number or expression.",
                    ) from exc
            conn.execute(
                """
                INSERT INTO record_values (record_id, variable_id, value_text, is_null)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(record_id, variable_id)
                DO UPDATE SET value_text = excluded.value_text, is_null = excluded.is_null
                """,
                (record_id, item.variable_id, None if is_null else value_text, 1 if is_null else 0),
            )
        conn.execute("UPDATE records SET updated_at = ? WHERE id = ? AND project_id = ?", (now_text(), record_id, project_id))
    return fetch_record_detail(project_id, record_id)


@app.get("/api/projects/{project_id}/insights/correlation")
def correlation_matrix(project_id: int, _: None = Depends(require_auth)):
    detail = fetch_project_detail(project_id)
    independents = [item for item in detail["variables"] if item["kind"] == "independent"]
    dependents = [item for item in detail["variables"] if item["kind"] == "dependent"]
    matrix = []
    for independent in independents:
        row = {"x_variable": independent, "values": []}
        for dependent in dependents:
            pairs, _, _ = collect_pairs(project_id, independent["id"], dependent["id"])
            row["values"].append(
                {
                    "y_variable": dependent,
                    "correlation": pearson_correlation(pairs),
                    "points_used": len(pairs),
                }
            )
        matrix.append(row)
    return {"independents": independents, "dependents": dependents, "matrix": matrix}


@app.get("/api/projects/{project_id}/insights/fit")
def fit_insight(
    project_id: int,
    x_variable_id: int,
    y_variable_id: int,
    model: str = "",
    predict_x: float | None = None,
    _: None = Depends(require_auth),
):
    pairs, x_variable, y_variable = collect_pairs(project_id, x_variable_id, y_variable_id)
    try:
        fit = build_auto_fit(pairs, predict_x=predict_x) if not model else build_fit(pairs, model, predict_x=predict_x)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "x_variable": x_variable,
        "y_variable": y_variable,
        "model": fit.model,
        "formula": fit.formula,
        "r2": fit.r2,
        "coefficients": fit.coefficients,
        "points_used": fit.points_used,
        "scatter": [{"x": x, "y": y} for x, y in pairs],
        "curve": fit.curve,
        "predicted_y": fit.predicted_y,
    }


def run() -> None:
    uvicorn.run("app.main:app", host=get_app_host(), port=get_app_port(), reload=False)


if __name__ == "__main__":
    run()
