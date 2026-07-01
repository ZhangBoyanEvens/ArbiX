"""
Minimal Neon-backed users: compact table `u` (i, n, h, t).
JWT auth; registration gated by REGISTRATION_SECRET (default EVEN).
"""
from __future__ import annotations

import os
import re
import secrets
import time
from typing import Annotated, Any

import bcrypt
import jwt
from fastapi import APIRouter, HTTPException, Header
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError

from clerk_auth import (
    ClerkSession,
    clerk_configured,
    fetch_clerk_profile,
    username_for_clerk,
    verify_clerk_session_token,
)

# --- URL helper (avoid importing main) ---
def _database_url_for_sqlalchemy(raw: str) -> str:
    u = raw.strip()
    if not u:
        return u
    if u.startswith("postgresql://") and not u.startswith("postgresql+"):
        return "postgresql+psycopg://" + u.removeprefix("postgresql://")
    return u


_engine: Engine | None = None

_U_RE = re.compile(r"^[a-z0-9_]{3,32}$")
_UID_CACHE: dict[str, tuple[int, float]] = {}
_UID_CACHE_TTL_SEC = 300


def _norm_username(raw: str) -> str:
    return raw.strip().lower()


def get_auth_engine() -> Engine | None:
    global _engine
    url = (os.getenv("DATABASE_URL") or "").strip()
    if not url:
        return None
    if _engine is None:
        _engine = create_engine(
            _database_url_for_sqlalchemy(url),
            pool_pre_ping=True,
            connect_args={"connect_timeout": 10},
        )
    return _engine


def init_minimal_user_db() -> bool:
    """Create table `u` and seed admin if missing. Returns False if no DATABASE_URL."""
    eng = get_auth_engine()
    if eng is None:
        return False
    base_ddl = """
    CREATE TABLE IF NOT EXISTS u (
      i SERIAL PRIMARY KEY,
      n VARCHAR(32) NOT NULL UNIQUE,
      h VARCHAR(72) NOT NULL,
      t TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    """
    migrate = """
    ALTER TABLE u ADD COLUMN IF NOT EXISTS c VARCHAR(64);
    ALTER TABLE u ADD COLUMN IF NOT EXISTS e VARCHAR(255);
    ALTER TABLE u ALTER COLUMN h DROP NOT NULL;
    """
    index_ddl = """
    CREATE UNIQUE INDEX IF NOT EXISTS u_c_unique ON u(c) WHERE c IS NOT NULL;
    """
    raw_admin = (os.getenv("DEFAULT_ADMIN_USER") or "admin").strip()
    admin_user = _norm_username(raw_admin) if raw_admin else "admin"
    if not _U_RE.match(admin_user):
        admin_user = "admin"
    admin_pass = (os.getenv("DEFAULT_ADMIN_PASSWORD") or "admin123").strip() or "admin123"
    with eng.begin() as conn:
        conn.execute(text(base_ddl))
        conn.execute(text(migrate))
        conn.execute(text(index_ddl))
        row = conn.execute(
            text("SELECT i FROM u WHERE n = :n LIMIT 1"),
            {"n": admin_user},
        ).fetchone()
        if row is None:
            hp = bcrypt.hashpw(admin_pass.encode("utf-8"), bcrypt.gensalt(rounds=12))
            conn.execute(
                text("INSERT INTO u (n, h) VALUES (:n, :h)"),
                {"n": admin_user, "h": hp.decode("ascii")},
            )
    return True


def _jwt_secret() -> str:
    s = (os.getenv("JWT_SECRET") or "").strip()
    if s:
        return s
    return "dev-only-change-me"


def _reg_secret() -> str:
    return (os.getenv("REGISTRATION_SECRET") or "EVEN").strip()


def _issue_token(user_id: int) -> str:
    exp = int(time.time()) + 7 * 24 * 3600
    return jwt.encode(
        {"sub": str(user_id), "exp": exp},
        _jwt_secret(),
        algorithm="HS256",
    )


def _decode_token(token: str) -> int:
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=["HS256"])
        sub = payload.get("sub")
        return int(sub)
    except Exception as exc:
        raise HTTPException(status_code=401, detail="invalid token") from exc


def upsert_clerk_user(session: ClerkSession) -> int:
    """Link Clerk user to Neon row `u`; create on first sign-in."""
    eng = _require_db()
    with eng.connect() as conn:
        row = conn.execute(
            text("SELECT i, e FROM u WHERE c = :c LIMIT 1"),
            {"c": session.clerk_id},
        ).fetchone()
    if row is not None:
        uid = int(row[0])
        if session.email and str(row[1] or "") != session.email:
            with eng.begin() as conn:
                conn.execute(
                    text("UPDATE u SET e = :e WHERE i = :i"),
                    {"e": session.email, "i": uid},
                )
        return uid

    base = username_for_clerk(session.clerk_id, session.email)
    last_exc: Exception | None = None
    for attempt in range(8):
        un = base if attempt == 0 else f"{base[:28]}_{attempt}"
        if not _U_RE.match(un):
            un = f"u_{session.clerk_id[-8:].lower()}"
        try:
            with eng.begin() as conn:
                ins = conn.execute(
                    text(
                        "INSERT INTO u (n, h, c, e) VALUES (:n, NULL, :c, :e) RETURNING i"
                    ),
                    {"n": un, "c": session.clerk_id, "e": session.email},
                ).fetchone()
            assert ins is not None
            return int(ins[0])
        except IntegrityError as exc:
            last_exc = exc
            with eng.connect() as conn:
                again = conn.execute(
                    text("SELECT i FROM u WHERE c = :c LIMIT 1"),
                    {"c": session.clerk_id},
                ).fetchone()
            if again is not None:
                return int(again[0])
    raise HTTPException(status_code=503, detail="could not provision user") from last_exc


def _resolve_clerk_user_id(token: str) -> int:
    session = verify_clerk_session_token(token)
    now = time.time()
    cached = _UID_CACHE.get(session.clerk_id)
    if cached and cached[1] > now:
        return cached[0]

    eng = get_auth_engine()
    if eng is not None:
        with eng.connect() as conn:
            row = conn.execute(
                text("SELECT i FROM u WHERE c = :c LIMIT 1"),
                {"c": session.clerk_id},
            ).fetchone()
        if row is not None:
            uid = int(row[0])
            _UID_CACHE[session.clerk_id] = (uid, now + _UID_CACHE_TTL_SEC)
            return uid
    if not session.email or not session.display_name:
        profile = fetch_clerk_profile(session.clerk_id)
        session = ClerkSession(
            clerk_id=session.clerk_id,
            email=session.email or profile.email,
            display_name=session.display_name or profile.display_name,
        )
    uid = upsert_clerk_user(session)
    _UID_CACHE[session.clerk_id] = (uid, now + _UID_CACHE_TTL_SEC)
    return uid


router = APIRouter(tags=["auth"])


class LoginBody(BaseModel):
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=128)


class RegisterBody(BaseModel):
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=6, max_length=128)
    security_code: str = Field(min_length=1, max_length=64)


def _require_db() -> Engine:
    eng = get_auth_engine()
    if eng is None:
        raise HTTPException(status_code=503, detail="database not configured")
    return eng


@router.post("/auth/login")
def auth_login(body: LoginBody) -> dict[str, Any]:
    eng = _require_db()
    un = _norm_username(body.username)
    if not _U_RE.match(un):
        raise HTTPException(status_code=400, detail="invalid username")
    with eng.connect() as conn:
        row = conn.execute(
            text("SELECT i, h FROM u WHERE n = :n LIMIT 1"),
            {"n": un},
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=401, detail="bad credentials")
    uid, stored = int(row[0]), row[1]
    if not stored:
        raise HTTPException(status_code=401, detail="bad credentials")
    if not bcrypt.checkpw(body.password.encode("utf-8"), str(stored).encode("ascii")):
        raise HTTPException(status_code=401, detail="bad credentials")
    token = _issue_token(uid)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": uid, "username": un},
    }


@router.post("/auth/register")
def auth_register(body: RegisterBody) -> dict[str, Any]:
    eng = _require_db()
    if not secrets.compare_digest(body.security_code.strip(), _reg_secret()):
        raise HTTPException(status_code=403, detail="invalid security code")
    un = _norm_username(body.username)
    if not _U_RE.match(un):
        raise HTTPException(
            status_code=400,
            detail="username: 3–32 chars, lowercase letters, digits, underscore",
        )
    hp = bcrypt.hashpw(body.password.encode("utf-8"), bcrypt.gensalt(rounds=12))
    try:
        with eng.begin() as conn:
            row = conn.execute(
                text("INSERT INTO u (n, h) VALUES (:n, :h) RETURNING i"),
                {"n": un, "h": hp.decode("ascii")},
            ).fetchone()
    except IntegrityError:
        raise HTTPException(status_code=409, detail="username taken") from None
    assert row is not None
    uid = int(row[0])
    token = _issue_token(uid)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": uid, "username": un},
    }


def bearer_user_id(authorization: str | None) -> int:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="missing bearer token")
    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="invalid token") from exc
    alg = header.get("alg")
    if alg == "HS256":
        return _decode_token(token)
    if clerk_configured():
        return _resolve_clerk_user_id(token)
    raise HTTPException(status_code=401, detail="invalid token")


def _user_row(uid: int) -> dict[str, Any]:
    eng = _require_db()
    with eng.connect() as conn:
        row = conn.execute(
            text("SELECT n, c, e FROM u WHERE i = :i LIMIT 1"),
            {"i": uid},
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=401, detail="user not found")
    return {
        "id": uid,
        "username": str(row[0]),
        "clerk_id": str(row[1]) if row[1] else None,
        "email": str(row[2]) if row[2] else None,
    }


@router.get("/auth/me")
def auth_me(
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> dict[str, Any]:
    if authorization is None:
        raise HTTPException(status_code=401, detail="missing authorization header")
    return _user_row(bearer_user_id(authorization))
