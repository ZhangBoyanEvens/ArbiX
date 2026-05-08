"""Postgres (Neon) via SQLAlchemy — URL from ``DATABASE_URL`` in repo-root ``.env``."""

from __future__ import annotations

import os
from collections.abc import Generator
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()


def _sqlalchemy_url(url: str) -> str:
    """Use psycopg v3 driver (``psycopg`` package), not legacy psycopg2."""
    if url.startswith("postgresql+psycopg://"):
        return url
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url.removeprefix("postgresql://")
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url.removeprefix("postgres://")
    return url


_engine: Engine | None = None
SessionLocal: sessionmaker[Session] | None = None

if DATABASE_URL:
    _engine = create_engine(
        _sqlalchemy_url(DATABASE_URL),
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=10,
    )
    SessionLocal = sessionmaker(
        autocommit=False, autoflush=False, bind=_engine
    )


def engine() -> Engine | None:
    return _engine


def get_db() -> Generator[Session, None, None]:
    if SessionLocal is None:
        raise RuntimeError("DATABASE_URL is not configured")
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def healthcheck() -> dict[str, Any]:
    """``reachable`` is True after ``SELECT 1``; never includes credentials."""
    if not DATABASE_URL:
        return {"configured": False, "reachable": False, "error": "missing_url"}
    assert _engine is not None
    try:
        with _engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"configured": True, "reachable": True, "error": None}
    except Exception as e:
        msg = f"{type(e).__name__}: {e}"
        if len(msg) > 240:
            msg = msg[:237] + "..."
        return {"configured": True, "reachable": False, "error": msg}
