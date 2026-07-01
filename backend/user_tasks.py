"""
Per-user scrape tasks persisted in Postgres (table `t`).
Requires DATABASE_URL and JWT auth (same as user_auth).
"""

from __future__ import annotations

import json
import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Header, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.engine import Engine

from user_auth import bearer_user_id, get_auth_engine
from price_monitoring import (
    init_price_monitoring_db,
    optional_price_bound,
    record_price_snapshot,
)

RUN_WAIT_SEC = 120.0

router = APIRouter(prefix="/tasks", tags=["tasks"])

ScrapeModeLiteral = Literal["basic", "advanced", "browser"]
ResultStatusLiteral = Literal["pending", "loading", "error", "ok"]
AiInsightLiteral = Literal["on", "off"]


def init_user_tasks_db() -> bool:
    eng = get_auth_engine()
    if eng is None:
        return False
    ddl = """
    CREATE TABLE IF NOT EXISTS t (
      id VARCHAR(36) PRIMARY KEY,
      uid INTEGER NOT NULL REFERENCES u(i) ON DELETE CASCADE,
      task_name VARCHAR(120) NOT NULL,
      item TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      scrape_mode VARCHAR(16) NOT NULL DEFAULT 'basic',
      quantity INTEGER NOT NULL DEFAULT 30,
      ai_insight VARCHAR(8) NOT NULL DEFAULT 'on',
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at BIGINT NOT NULL,
      result_status VARCHAR(16) NOT NULL DEFAULT 'pending',
      result_message TEXT,
      result_listings JSONB,
      last_job_id VARCHAR(64),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS t_uid_created ON t(uid, created_at DESC);
    """
    with eng.begin() as conn:
        conn.execute(text(ddl))
    init_price_monitoring_db()
    return True


def _require_db() -> Engine:
    eng = get_auth_engine()
    if eng is None:
        raise HTTPException(status_code=503, detail="database not configured")
    return eng


def _uid(authorization: str | None) -> int:
    return bearer_user_id(authorization)


class TaskResultPayload(BaseModel):
    status: ResultStatusLiteral
    message: str | None = None
    listings: list[dict[str, Any]] | None = None


class TaskBody(BaseModel):
    id: str = Field(min_length=8, max_length=36)
    task_name: str = Field(min_length=1, max_length=120)
    item: str = ""
    description: str = ""
    scrape_mode: ScrapeModeLiteral = "basic"
    quantity: int = Field(default=30, ge=1, le=200)
    ai_insight: AiInsightLiteral = "on"
    enabled: bool = True
    price_min: float | None = Field(default=None, ge=0)
    price_max: float | None = Field(default=None, ge=0)
    scrape_interval: str | None = Field(default=None, max_length=8)
    created_at: int | None = None
    result: TaskResultPayload = Field(
        default_factory=lambda: TaskResultPayload(status="pending")
    )
    last_job_id: str | None = Field(default=None, max_length=64)

    @field_validator("task_name", "item", "description", mode="before")
    @classmethod
    def strip_str(cls, v: Any) -> Any:
        if isinstance(v, str):
            return v.strip()
        return v

    @field_validator("task_name")
    @classmethod
    def task_name_nonempty(cls, v: str) -> str:
        if not v:
            raise ValueError("task_name is empty")
        return v


class TaskPatchBody(BaseModel):
    task_name: str | None = Field(default=None, max_length=120)
    item: str | None = None
    description: str | None = None
    scrape_mode: ScrapeModeLiteral | None = None
    quantity: int | None = Field(default=None, ge=1, le=200)
    ai_insight: AiInsightLiteral | None = None
    enabled: bool | None = None
    price_min: float | None = Field(default=None, ge=0)
    price_max: float | None = Field(default=None, ge=0)
    scrape_interval: str | None = Field(default=None, max_length=8)
    result: TaskResultPayload | None = None
    last_job_id: str | None = Field(default=None, max_length=64)


def _row_to_api(row: Any, *, include_listings: bool = True) -> dict[str, Any]:
    status = str(row.result_status or "pending")
    if status == "loading":
        status = "pending"
    result: dict[str, Any] = {"status": status}
    if status == "error":
        result["message"] = row.result_message or ""
    elif status == "ok":
        if include_listings and hasattr(row, "result_listings"):
            raw = row.result_listings
            if isinstance(raw, str):
                try:
                    raw = json.loads(raw)
                except json.JSONDecodeError:
                    raw = []
            result["listings"] = raw if isinstance(raw, list) else []
        listing_count = getattr(row, "listing_count", None)
        if listing_count is not None:
            result["listing_count"] = int(listing_count)
        elif include_listings and "listings" in result:
            result["listing_count"] = len(result["listings"])

    return {
        "id": str(row.id),
        "task_name": str(row.task_name),
        "item": str(row.item or ""),
        "description": str(row.description or ""),
        "scrape_mode": str(row.scrape_mode or "basic"),
        "quantity": int(row.quantity),
        "ai_insight": str(row.ai_insight or "on"),
        "enabled": bool(row.enabled),
        "price_min": float(row.price_min) if row.price_min is not None else None,
        "price_max": float(row.price_max) if row.price_max is not None else None,
        "scrape_interval": str(row.scrape_interval) if row.scrape_interval else None,
        "created_at": int(row.created_at),
        "result": result,
        "last_job_id": str(row.last_job_id) if row.last_job_id else None,
    }


def _result_to_db(result: TaskResultPayload) -> tuple[str, str | None, Any]:
    status = result.status
    if status == "loading":
        status = "pending"
    msg: str | None = None
    listings: Any = None
    if status == "error":
        msg = (result.message or "")[:4000]
    elif status == "ok":
        listings = json.dumps(result.listings or [])
    return status, msg, listings


_TASK_COLUMNS = """
id, task_name, item, description, scrape_mode, quantity,
ai_insight, enabled, price_min, price_max, scrape_interval,
created_at, result_status, result_message, result_listings, last_job_id
"""

_TASK_LIST_COLUMNS = """
id, task_name, item, description, scrape_mode, quantity,
ai_insight, enabled, price_min, price_max, scrape_interval,
created_at, result_status, result_message, last_job_id,
CASE
  WHEN result_status = 'ok' THEN jsonb_array_length(COALESCE(result_listings, '[]'::jsonb))
  ELSE NULL
END AS listing_count
"""


def _maybe_record_snapshot(
    eng: Engine,
    *,
    uid: int,
    task_id: str,
    listings: list[dict[str, Any]] | None,
    price_min: float | None,
    price_max: float | None,
    ai_insight: str = "on",
) -> None:
    if not listings:
        return
    record_price_snapshot(
        eng,
        task_id=task_id,
        uid=uid,
        listings=listings,
        price_min=price_min,
        price_max=price_max,
        use_ai_weights=ai_insight != "off",
    )


def _insert_row(conn: Any, uid: int, body: TaskBody) -> None:
    created = body.created_at if body.created_at is not None else int(time.time() * 1000)
    rs, msg, listings = _result_to_db(body.result)
    conn.execute(
        text(
            """
            INSERT INTO t (
              id, uid, task_name, item, description, scrape_mode, quantity,
              ai_insight, enabled, price_min, price_max, scrape_interval,
              created_at, result_status, result_message,
              result_listings, last_job_id
            ) VALUES (
              :id, :uid, :task_name, :item, :description, :scrape_mode, :quantity,
              :ai_insight, :enabled, :price_min, :price_max, :scrape_interval,
              :created_at, :result_status, :result_message,
              :result_listings, :last_job_id
            )
            """
        ),
        {
            "id": body.id,
            "uid": uid,
            "task_name": body.task_name,
            "item": body.item,
            "description": body.description,
            "scrape_mode": body.scrape_mode,
            "quantity": body.quantity,
            "ai_insight": body.ai_insight,
            "enabled": body.enabled,
            "price_min": body.price_min,
            "price_max": body.price_max,
            "scrape_interval": body.scrape_interval,
            "created_at": created,
            "result_status": rs,
            "result_message": msg,
            "result_listings": listings,
            "last_job_id": body.last_job_id,
        },
    )


@router.get("")
def list_tasks(
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    uid = _uid(authorization)
    eng = _require_db()
    with eng.connect() as conn:
        rows = conn.execute(
            text(
                f"""
                SELECT {_TASK_LIST_COLUMNS}
                FROM t
                WHERE uid = :uid
                ORDER BY created_at DESC
                """
            ),
            {"uid": uid},
        ).fetchall()
    return {"tasks": [_row_to_api(r, include_listings=False) for r in rows]}


@router.get("/{task_id}")
def get_task(
    task_id: str,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    uid = _uid(authorization)
    eng = _require_db()
    with eng.connect() as conn:
        row = conn.execute(
            text(
                f"""
                SELECT {_TASK_COLUMNS}
                FROM t
                WHERE id = :id AND uid = :uid
                LIMIT 1
                """
            ),
            {"id": task_id, "uid": uid},
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="task not found")
    return _row_to_api(row, include_listings=True)


@router.post("", status_code=201)
def create_task(
    body: TaskBody,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    uid = _uid(authorization)
    eng = _require_db()
    try:
        with eng.begin() as conn:
            exists = conn.execute(
                text("SELECT 1 FROM t WHERE id = :id AND uid = :uid LIMIT 1"),
                {"id": body.id, "uid": uid},
            ).fetchone()
            if exists:
                raise HTTPException(status_code=409, detail="task id already exists")
            _insert_row(conn, uid, body)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if body.result.status == "ok":
        _maybe_record_snapshot(
            eng,
            uid=uid,
            task_id=body.id,
            listings=body.result.listings,
            price_min=body.price_min,
            price_max=body.price_max,
            ai_insight=body.ai_insight,
        )
    return _row_to_api_after(eng, uid, body.id)


@router.put("/{task_id}")
def replace_task(
    task_id: str,
    body: TaskBody,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    if body.id != task_id:
        raise HTTPException(status_code=400, detail="id mismatch")
    uid = _uid(authorization)
    eng = _require_db()
    rs, msg, listings = _result_to_db(body.result)
    with eng.begin() as conn:
        row = conn.execute(
            text(
                """
                UPDATE t SET
                  task_name = :task_name,
                  item = :item,
                  description = :description,
                  scrape_mode = :scrape_mode,
                  quantity = :quantity,
                  ai_insight = :ai_insight,
                  enabled = :enabled,
                  price_min = :price_min,
                  price_max = :price_max,
                  scrape_interval = :scrape_interval,
                  result_status = :result_status,
                  result_message = :result_message,
                  result_listings = :result_listings,
                  last_job_id = :last_job_id,
                  updated_at = now()
                WHERE id = :id AND uid = :uid
                """
            ),
            {
                "id": task_id,
                "uid": uid,
                "task_name": body.task_name,
                "item": body.item,
                "description": body.description,
                "scrape_mode": body.scrape_mode,
                "quantity": body.quantity,
                "ai_insight": body.ai_insight,
                "enabled": body.enabled,
                "price_min": body.price_min,
                "price_max": body.price_max,
                "scrape_interval": body.scrape_interval,
                "result_status": rs,
                "result_message": msg,
                "result_listings": listings,
                "last_job_id": body.last_job_id,
            },
        )
        if row.rowcount == 0:
            raise HTTPException(status_code=404, detail="task not found")
    if body.result.status == "ok":
        _maybe_record_snapshot(
            eng,
            uid=uid,
            task_id=task_id,
            listings=body.result.listings,
            price_min=body.price_min,
            price_max=body.price_max,
            ai_insight=body.ai_insight,
        )
    return _row_to_api_after(eng, uid, task_id)


@router.patch("/{task_id}")
def patch_task(
    task_id: str,
    body: TaskPatchBody,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    uid = _uid(authorization)
    eng = _require_db()
    sets: list[str] = ["updated_at = now()"]
    params: dict[str, Any] = {"id": task_id, "uid": uid}
    snapshot_listings: list[dict[str, Any]] | None = None

    if body.task_name is not None:
        sets.append("task_name = :task_name")
        params["task_name"] = body.task_name.strip()
    if body.item is not None:
        sets.append("item = :item")
        params["item"] = body.item.strip()
    if body.description is not None:
        sets.append("description = :description")
        params["description"] = body.description.strip()
    if body.scrape_mode is not None:
        sets.append("scrape_mode = :scrape_mode")
        params["scrape_mode"] = body.scrape_mode
    if body.quantity is not None:
        sets.append("quantity = :quantity")
        params["quantity"] = body.quantity
    if body.ai_insight is not None:
        sets.append("ai_insight = :ai_insight")
        params["ai_insight"] = body.ai_insight
    if body.enabled is not None:
        sets.append("enabled = :enabled")
        params["enabled"] = body.enabled
    if body.price_min is not None:
        sets.append("price_min = :price_min")
        params["price_min"] = body.price_min
    if body.price_max is not None:
        sets.append("price_max = :price_max")
        params["price_max"] = body.price_max
    if body.scrape_interval is not None:
        sets.append("scrape_interval = :scrape_interval")
        params["scrape_interval"] = body.scrape_interval
    if body.last_job_id is not None:
        sets.append("last_job_id = :last_job_id")
        params["last_job_id"] = body.last_job_id or None
    if body.result is not None:
        rs, msg, listings = _result_to_db(body.result)
        sets.append("result_status = :result_status")
        sets.append("result_message = :result_message")
        sets.append("result_listings = :result_listings")
        params["result_status"] = rs
        params["result_message"] = msg
        params["result_listings"] = listings
        if body.result.status == "ok":
            snapshot_listings = body.result.listings

    if len(sets) == 1:
        raise HTTPException(status_code=400, detail="no fields to update")

    sql = f"UPDATE t SET {', '.join(sets)} WHERE id = :id AND uid = :uid"
    with eng.begin() as conn:
        row = conn.execute(text(sql), params)
        if row.rowcount == 0:
            raise HTTPException(status_code=404, detail="task not found")
    if snapshot_listings is not None:
        row = _row_to_api_after(eng, uid, task_id)
        _maybe_record_snapshot(
            eng,
            uid=uid,
            task_id=task_id,
            listings=snapshot_listings,
            price_min=row.get("price_min"),
            price_max=row.get("price_max"),
            ai_insight=str(row.get("ai_insight") or "on"),
        )
        return row
    return _row_to_api_after(eng, uid, task_id)


def _mark_task_running(eng: Engine, uid: int, task_id: str, job_id: str) -> None:
    with eng.begin() as conn:
        row = conn.execute(
            text(
                """
                UPDATE t SET
                  result_status = 'pending',
                  result_message = NULL,
                  last_job_id = :job_id,
                  updated_at = now()
                WHERE id = :id AND uid = :uid
                """
            ),
            {"id": task_id, "uid": uid, "job_id": job_id},
        )
        if row.rowcount == 0:
            raise HTTPException(status_code=404, detail="task not found")


def _apply_scrape_result(
    eng: Engine,
    uid: int,
    task_id: str,
    job_id: str,
    *,
    payload: dict[str, Any] | None,
    error: str | None,
) -> dict[str, Any]:
    if error or not payload:
        result = TaskResultPayload(
            status="error",
            message=(error or "scrape failed")[:4000],
        )
    else:
        listings = payload.get("listings") or []
        if not isinstance(listings, list):
            listings = []
        result = TaskResultPayload(status="ok", listings=listings)

    rs, msg, listings_json = _result_to_db(result)
    with eng.begin() as conn:
        conn.execute(
            text(
                """
                UPDATE t SET
                  result_status = :result_status,
                  result_message = :result_message,
                  result_listings = :result_listings,
                  last_job_id = :job_id,
                  updated_at = now()
                WHERE id = :id AND uid = :uid
                """
            ),
            {
                "id": task_id,
                "uid": uid,
                "job_id": job_id,
                "result_status": rs,
                "result_message": msg,
                "result_listings": listings_json,
            },
        )
    row = _row_to_api_after(eng, uid, task_id)
    if result.status == "ok":
        _maybe_record_snapshot(
            eng,
            uid=uid,
            task_id=task_id,
            listings=result.listings,
            price_min=row.get("price_min"),
            price_max=row.get("price_max"),
            ai_insight=str(row.get("ai_insight") or "on"),
        )
        row = _row_to_api_after(eng, uid, task_id)
    return row


@router.post("/{task_id}/run")
async def run_task(
    task_id: str,
    request: Request,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    """Enqueue a scrape for this task and persist results when finished."""
    runtime = getattr(request.app.state, "scraper_runtime", None)
    if runtime is None:
        raise HTTPException(status_code=503, detail="scraper runtime unavailable")

    uid = _uid(authorization)
    eng = _require_db()
    task = _row_to_api_after(eng, uid, task_id)
    query = str(task.get("item") or "").strip()
    if not query:
        raise HTTPException(status_code=400, detail="task search query is empty")

    from scraper.jobs import ScrapeJobMessage

    scrape_mode = task.get("scrape_mode") or "basic"
    quantity = int(task.get("quantity") or 30)
    task_name = str(task.get("task_name") or "")

    rec = await runtime.job_store.create_job(query, scrape_mode, quantity)
    _mark_task_running(eng, uid, task_id, rec.job_id)
    await runtime.enqueue(
        ScrapeJobMessage(
            job_id=rec.job_id,
            query=query,
            scrape_mode=scrape_mode,
            quantity=quantity,
            task_label=task_name or None,
        )
    )

    waited = await runtime.job_store.wait_result(rec.job_id, RUN_WAIT_SEC)
    if not waited:
        raise HTTPException(status_code=500, detail="job lost")

    if waited.status in ("pending", "running"):
        return {
            "task": _row_to_api_after(eng, uid, task_id),
            "job_id": rec.job_id,
            "status": "running",
        }

    if waited.status == "failed":
        updated = _apply_scrape_result(
            eng,
            uid,
            task_id,
            rec.job_id,
            payload=None,
            error=waited.error,
        )
        return {"task": updated, "job_id": rec.job_id, "status": "failed"}

    updated = _apply_scrape_result(
        eng,
        uid,
        task_id,
        rec.job_id,
        payload=waited.result,
        error=None,
    )
    return {"task": updated, "job_id": rec.job_id, "status": "completed"}


@router.delete("/{task_id}")
def delete_task(
    task_id: str,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, bool]:
    uid = _uid(authorization)
    eng = _require_db()
    with eng.begin() as conn:
        row = conn.execute(
            text("DELETE FROM t WHERE id = :id AND uid = :uid"),
            {"id": task_id, "uid": uid},
        )
        if row.rowcount == 0:
            raise HTTPException(status_code=404, detail="task not found")
    return {"ok": True}


def _row_to_api_after(eng: Engine, uid: int, task_id: str) -> dict[str, Any]:
    with eng.connect() as conn:
        row = conn.execute(
            text(
                f"""
                SELECT {_TASK_COLUMNS}
                FROM t WHERE id = :id AND uid = :uid LIMIT 1
                """
            ),
            {"id": task_id, "uid": uid},
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="task not found")
    return _row_to_api(row, include_listings=True)
