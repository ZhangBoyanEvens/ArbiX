"""
Verify Clerk session JWTs and resolve Clerk user ids to Neon table `u`.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Any

import httpx
import jwt
from fastapi import HTTPException
from jwt import PyJWKClient

_ISSUER_CACHE: str | None = None
_ISSUER_LOOKUP_DONE = False
_JWK_CLIENTS: dict[str, PyJWKClient] = {}

_U_RE = re.compile(r"^[a-z0-9_]{3,32}$")


@dataclass(frozen=True)
class ClerkSession:
    clerk_id: str
    email: str | None
    display_name: str | None


def _clerk_secret() -> str:
    return (os.getenv("CLERK_SECRET_KEY") or "").strip()


def clerk_configured() -> bool:
    return bool(_clerk_secret()) or bool(
        (os.getenv("CLERK_JWT_ISSUER") or os.getenv("CLERK_FRONTEND_API_URL") or "").strip()
    )


def _fetch_issuer_from_clerk_api() -> str:
    secret = _clerk_secret()
    if not secret:
        return ""
    try:
        with httpx.Client(timeout=10) as client:
            headers = {"Authorization": f"Bearer {secret}"}
            # Clerk moved frontend_api_url off /v1/instance; domains is reliable.
            r = client.get("https://api.clerk.com/v1/domains", headers=headers)
            if r.status_code == 200:
                payload = r.json() or {}
                for item in payload.get("data") or []:
                    if not isinstance(item, dict):
                        continue
                    url = str(item.get("frontend_api_url") or "").strip().rstrip("/")
                    if url:
                        return url
            # Legacy instance payload (older Clerk API responses).
            r = client.get("https://api.clerk.com/v1/instance", headers=headers)
            if r.status_code == 200:
                url = str((r.json() or {}).get("frontend_api_url") or "").strip().rstrip("/")
                if url:
                    return url
    except Exception:
        return ""
    return ""


def _issuer_from_token(token: str) -> str:
    try:
        payload = jwt.decode(token, options={"verify_signature": False})
    except jwt.InvalidTokenError:
        return ""
    return str(payload.get("iss") or "").strip().rstrip("/")


def clerk_jwt_issuer() -> str:
    global _ISSUER_CACHE, _ISSUER_LOOKUP_DONE
    if _ISSUER_LOOKUP_DONE:
        return _ISSUER_CACHE or ""
    explicit = (
        (os.getenv("CLERK_JWT_ISSUER") or os.getenv("CLERK_FRONTEND_API_URL") or "")
        .strip()
        .rstrip("/")
    )
    if explicit:
        _ISSUER_CACHE = explicit
    else:
        _ISSUER_CACHE = _fetch_issuer_from_clerk_api() or None
    _ISSUER_LOOKUP_DONE = True
    return _ISSUER_CACHE or ""


def _jwks_client(issuer: str) -> PyJWKClient:
    resolved = issuer.strip().rstrip("/")
    if not resolved:
        raise HTTPException(
            status_code=503,
            detail="clerk not configured (set CLERK_SECRET_KEY or CLERK_JWT_ISSUER)",
        )
    if resolved not in _JWK_CLIENTS:
        _JWK_CLIENTS[resolved] = PyJWKClient(
            f"{resolved}/.well-known/jwks.json",
            cache_keys=True,
        )
    return _JWK_CLIENTS[resolved]


def verify_clerk_session_token(token: str) -> ClerkSession:
    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="invalid token") from exc

    if header.get("alg") == "HS256":
        raise HTTPException(status_code=401, detail="not a clerk session token")

    issuer = clerk_jwt_issuer()
    if not issuer:
        issuer = _issuer_from_token(token)
        if issuer:
            global _ISSUER_CACHE, _ISSUER_LOOKUP_DONE
            _ISSUER_CACHE = issuer
            _ISSUER_LOOKUP_DONE = True
    if not issuer:
        raise HTTPException(status_code=503, detail="clerk issuer unavailable")

    token_issuer = _issuer_from_token(token)
    issuers = [issuer]
    if token_issuer and token_issuer not in issuers:
        issuers.append(token_issuer)

    last_exc: jwt.InvalidTokenError | None = None
    payload: dict[str, Any] | None = None
    for candidate in issuers:
        try:
            signing_key = _jwks_client(candidate).get_signing_key_from_jwt(token)
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                issuer=candidate,
                options={"verify_aud": False},
            )
            break
        except jwt.ExpiredSignatureError as exc:
            raise HTTPException(status_code=401, detail="clerk token expired") from exc
        except jwt.InvalidTokenError as exc:
            last_exc = exc
            payload = None

    if payload is None:
        raise HTTPException(status_code=401, detail="invalid clerk token") from last_exc

    clerk_id = str(payload.get("sub") or "").strip()
    if not clerk_id:
        raise HTTPException(status_code=401, detail="clerk token missing sub")

    email = payload.get("email")
    if isinstance(email, str):
        email = email.strip() or None
    else:
        email = None

    name = payload.get("name") or payload.get("full_name")
    if isinstance(name, str):
        name = name.strip() or None
    else:
        name = None

    return ClerkSession(clerk_id=clerk_id, email=email, display_name=name)


def fetch_clerk_profile(clerk_id: str) -> ClerkSession:
    secret = _clerk_secret()
    if not secret:
        return ClerkSession(clerk_id=clerk_id, email=None, display_name=None)
    try:
        with httpx.Client(timeout=10) as client:
            r = client.get(
                f"https://api.clerk.com/v1/users/{clerk_id}",
                headers={"Authorization": f"Bearer {secret}"},
            )
        if r.status_code != 200:
            return ClerkSession(clerk_id=clerk_id, email=None, display_name=None)
        data: dict[str, Any] = r.json() or {}
    except Exception:
        return ClerkSession(clerk_id=clerk_id, email=None, display_name=None)

    emails = data.get("email_addresses") or []
    primary_id = data.get("primary_email_address_id")
    email: str | None = None
    for item in emails:
        if not isinstance(item, dict):
            continue
        if primary_id and item.get("id") == primary_id:
            email = str(item.get("email_address") or "").strip() or None
            break
    if not email and emails and isinstance(emails[0], dict):
        email = str(emails[0].get("email_address") or "").strip() or None

    first = (data.get("first_name") or "").strip()
    last = (data.get("last_name") or "").strip()
    display = f"{first} {last}".strip() or None
    if not display:
        display = str(data.get("username") or "").strip() or None

    return ClerkSession(clerk_id=clerk_id, email=email, display_name=display)


def username_for_clerk(clerk_id: str, email: str | None) -> str:
    if email and "@" in email:
        local = email.split("@", 1)[0].lower()
        local = re.sub(r"[^a-z0-9_]", "_", local).strip("_")
        if len(local) >= 3 and _U_RE.match(local):
            return local[:32]
    slug = re.sub(r"[^a-z0-9_]", "", clerk_id.lower().removeprefix("user_"))
    if len(slug) >= 3:
        return slug[:32]
    digest = re.sub(r"[^a-z0-9]", "", clerk_id.lower())[-28:]
    base = f"u_{digest}" if digest else "u_clerk"
    return base[:32] if _U_RE.match(base[:32]) else f"u_{digest[:28]}"
