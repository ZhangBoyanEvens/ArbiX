"""
FastAPI entrypoint: scrape jobs are queued and processed by async workers.
See scraper/README.md for architecture and tuning.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv

_load_root = Path(__file__).resolve().parent.parent
load_dotenv(_load_root / ".env")

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

from scraper.deepseek_client import DeepseekConfig
from scraper.jobs import ScrapeJobMessage
from scraper import runtime_log
from scraper.runtime import ScraperRuntime
from scraper.settings import ScraperSettings
from scraper.types import ScrapeMode
from user_auth import get_auth_engine, init_minimal_user_db, router as auth_router
from user_tasks import init_user_tasks_db, router as tasks_router
from analytics import router as analytics_router

runtime = ScraperRuntime(ScraperSettings.from_env())


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.scraper_runtime = runtime
    await runtime.startup()
    init_minimal_user_db()
    init_user_tasks_db()
    yield
    await runtime.shutdown()


app = FastAPI(title="React Workflow site links", lifespan=lifespan)

app.include_router(auth_router)
app.include_router(tasks_router)
app.include_router(analytics_router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=r"http://(127\.0\.0\.1|localhost):\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, bool]:
    return {"ok": True}


@app.get("/integrations/deepseek")
def deepseek_env_status() -> dict[str, Any]:
    cfg = DeepseekConfig.from_env()
    return {
        "configured": bool(cfg.api_key),
        "api_base": cfg.api_base,
        "chat_completions_url": f"{cfg.api_base}/v1/chat/completions",
        "default_model": cfg.model,
    }


def _database_url_for_sqlalchemy(raw: str) -> str:
    u = raw.strip()
    if not u:
        return u
    if u.startswith("postgresql://") and not u.startswith("postgresql+"):
        return "postgresql+psycopg://" + u.removeprefix("postgresql://")
    return u


@app.get("/integrations/clerk")
def clerk_status() -> dict[str, Any]:
    from clerk_auth import clerk_configured, clerk_jwt_issuer

    issuer = clerk_jwt_issuer()
    return {
        "configured": clerk_configured(),
        "issuer": issuer or None,
        "neon_linked": bool((os.getenv("DATABASE_URL") or "").strip()),
    }


@app.get("/integrations/database")
def database_status() -> dict[str, Any]:
    """Probe DATABASE_URL (Neon / Postgres). Frontend uses reachable flag."""
    url = (os.getenv("DATABASE_URL") or "").strip()
    if not url:
        return {"configured": False, "reachable": False}
    eng = get_auth_engine()
    if eng is None:
        return {"configured": True, "reachable": False}
    try:
        from sqlalchemy import text

        with eng.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"configured": True, "reachable": True}
    except Exception:
        return {"configured": True, "reachable": False}


@app.get("/integrations/database/arbix-stats")
def arbix_database_stats() -> dict[str, Any]:
    """ArbiX table counts for the /arbixdbd dashboard (no PII)."""
    url = (os.getenv("DATABASE_URL") or "").strip()
    if not url:
        return {"configured": False, "reachable": False}
    eng = get_auth_engine()
    if eng is None:
        return {"configured": True, "reachable": False}
    try:
        from sqlalchemy import text

        with eng.connect() as conn:
            conn.execute(text("SELECT 1"))
            users = int(conn.execute(text("SELECT count(*) FROM u")).scalar() or 0)
            tasks = int(conn.execute(text("SELECT count(*) FROM t")).scalar() or 0)
            ok_tasks = int(
                conn.execute(
                    text("SELECT count(*) FROM t WHERE result_status = 'ok'")
                ).scalar()
                or 0
            )
            try:
                snapshots = int(
                    conn.execute(text("SELECT count(*) FROM price_snapshots")).scalar()
                    or 0
                )
            except Exception:
                snapshots = 0
            task_rows = conn.execute(
                text(
                    """
                    SELECT id, task_name, result_status, uid, created_at
                    FROM t
                    ORDER BY created_at DESC
                    LIMIT 50
                    """
                )
            ).fetchall()
        return {
            "configured": True,
            "reachable": True,
            "tables": ["u", "t", "price_snapshots"],
            "counts": {
                "users": users,
                "tasks": tasks,
                "tasks_ok": ok_tasks,
                "price_snapshots": snapshots,
            },
            "recent_tasks": [
                {
                    "id": str(r.id),
                    "task_name": str(r.task_name),
                    "result_status": str(r.result_status),
                    "uid": int(r.uid),
                    "created_at": int(r.created_at),
                }
                for r in task_rows
            ],
        }
    except Exception as exc:
        return {
            "configured": True,
            "reachable": False,
            "error": str(exc)[:400],
        }


class SitePayloadsBody(BaseModel):
    query: str
    scrape_mode: ScrapeMode = Field(default="basic")
    quantity: int = Field(default=30, ge=1, le=200)
    task_label: str | None = Field(default=None, max_length=120)

    @field_validator("query")
    @classmethod
    def strip_query(cls, v: str) -> str:
        return v.strip()

    @field_validator("task_label")
    @classmethod
    def strip_task_label(cls, v: str | None) -> str | None:
        if v is None:
            return None
        s = v.strip()
        return s or None


class CreateJobResponse(BaseModel):
    job_id: str
    status: Literal["pending"]


class JobStatusResponse(BaseModel):
    job_id: str
    status: Literal["pending", "running", "completed", "failed"]
    result: dict[str, Any] | None = None
    error: str | None = None


@app.post("/scrape/jobs", response_model=CreateJobResponse, status_code=202)
async def create_scrape_job(body: SitePayloadsBody) -> CreateJobResponse:
    if not body.query:
        raise HTTPException(status_code=400, detail="query is empty")
    rec = await runtime.job_store.create_job(
        body.query, body.scrape_mode, body.quantity
    )
    await runtime.enqueue(
        ScrapeJobMessage(
            job_id=rec.job_id,
            query=body.query,
            scrape_mode=body.scrape_mode,
            quantity=body.quantity,
            task_label=body.task_label,
        )
    )
    return CreateJobResponse(job_id=rec.job_id, status="pending")


@app.get("/scrape/jobs/{job_id}", response_model=JobStatusResponse)
async def get_scrape_job(job_id: str) -> JobStatusResponse:
    rec = await runtime.job_store.get(job_id)
    if not rec:
        raise HTTPException(status_code=404, detail="job not found")
    return JobStatusResponse(
        job_id=rec.job_id,
        status=rec.status,
        result=rec.result,
        error=rec.error,
    )


@app.post("/site-payloads")
async def site_payloads(body: SitePayloadsBody) -> dict[str, Any]:
    """
    Backward-compatible: enqueue then block until the job finishes (or timeout).
    Prefer POST /scrape/jobs + polling for responsive UIs.
    """
    if not body.query:
        raise HTTPException(status_code=400, detail="query is empty")
    rec = await runtime.job_store.create_job(
        body.query, body.scrape_mode, body.quantity
    )
    await runtime.enqueue(
        ScrapeJobMessage(
            job_id=rec.job_id,
            query=body.query,
            scrape_mode=body.scrape_mode,
            quantity=body.quantity,
            task_label=body.task_label,
        )
    )
    waited = await runtime.job_store.wait_result(
        rec.job_id, runtime.settings.legacy_wait_timeout_sec
    )
    if not waited:
        raise HTTPException(status_code=500, detail="job lost")
    if waited.status == "pending" or waited.status == "running":
        raise HTTPException(
            status_code=504,
            detail=(
                f"Scrape still running after {runtime.settings.legacy_wait_timeout_sec}s; "
                f"poll GET /scrape/jobs/{rec.job_id}"
            ),
        )
    if waited.status == "failed":
        raise HTTPException(status_code=502, detail=waited.error or "scrape failed")
    assert waited.result is not None
    return waited.result


@app.get("/runtime/logs")
async def get_runtime_logs(after: int = 0) -> dict[str, Any]:
    if after < 0:
        after = 0
    lines, seq = await runtime_log.get_since(after)
    return {"lines": lines, "seq": seq}


@app.delete("/runtime/logs")
async def clear_runtime_logs() -> dict[str, bool]:
    await runtime_log.clear()
    return {"ok": True}


def main(query: str) -> dict[str, Any]:
    """Sync CLI helper (blocking); for scripts only."""
    import asyncio

    async def _once() -> dict[str, Any]:
        r = ScraperRuntime(ScraperSettings.from_env())
        await r.startup()
        try:
            rec = await r.job_store.create_job(query, "basic", 50)
            await r.enqueue(
                ScrapeJobMessage(
                    job_id=rec.job_id,
                    query=query,
                    scrape_mode="basic",
                    quantity=50,
                )
            )
            out = await r.job_store.wait_result(
                rec.job_id, r.settings.legacy_wait_timeout_sec
            )
            if out and out.status == "completed" and out.result:
                return out.result
            return {"error": out.error if out else "timeout"}
        finally:
            await r.shutdown()

    return asyncio.run(_once())
