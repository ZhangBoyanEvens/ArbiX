from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _repo_root() -> Path:
    return Path(__file__).resolve().parent.parent.parent


def _env_int(key: str, default: int) -> int:
    raw = (os.getenv(key) or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_float(key: str, default: float) -> float:
    raw = (os.getenv(key) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


@dataclass(frozen=True)
class ScraperSettings:
    """Defaults favour stability over speed. Override via environment variables."""

    max_concurrent_scrapes: int = 3
    """Global cap on scrape executions at once (semaphore)."""

    queue_workers: int = 4
    """Concurrent coroutines dequeuing jobs; real parallelism capped by semaphore."""

    pre_scrape_jitter_min_sec: float = 2.0
    pre_scrape_jitter_max_sec: float = 6.0
    retry_jitter_min_sec: float = 4.0
    retry_jitter_max_sec: float = 12.0

    max_http_retries: int = 4
    backoff_base_sec: float = 2.0
    backoff_max_sec: float = 90.0

    cooldown_sec: float = 120.0
    throttle_min_concurrency: int = 1
    adaptive_success_decay: float = 0.92

    http_timeout_sec: float = 30.0
    legacy_wait_timeout_sec: float = 180.0

    cookie_jar_path: Path = field(
        default_factory=lambda: _repo_root() / ".cache" / "carousell_cookies.json"
    )
    browser_user_data_dir: Path = field(
        default_factory=lambda: _repo_root() / ".cache" / "playwright_carousell"
    )

    @classmethod
    def from_env(cls) -> ScraperSettings:
        root = _repo_root()
        cookie = (os.getenv("SCRAPE_COOKIE_JAR_PATH") or "").strip()
        browser_dir = (os.getenv("SCRAPE_BROWSER_USER_DATA") or "").strip()
        return cls(
            max_concurrent_scrapes=max(
                1, min(8, _env_int("SCRAPE_MAX_CONCURRENT", 3))
            ),
            queue_workers=max(1, min(16, _env_int("SCRAPE_QUEUE_WORKERS", 4))),
            pre_scrape_jitter_min_sec=_env_float("SCRAPE_PRE_JITTER_MIN", 2.0),
            pre_scrape_jitter_max_sec=_env_float("SCRAPE_PRE_JITTER_MAX", 6.0),
            retry_jitter_min_sec=_env_float("SCRAPE_RETRY_JITTER_MIN", 4.0),
            retry_jitter_max_sec=_env_float("SCRAPE_RETRY_JITTER_MAX", 12.0),
            max_http_retries=max(0, min(12, _env_int("SCRAPE_MAX_HTTP_RETRIES", 4))),
            backoff_base_sec=_env_float("SCRAPE_BACKOFF_BASE_SEC", 2.0),
            backoff_max_sec=_env_float("SCRAPE_BACKOFF_MAX_SEC", 90.0),
            cooldown_sec=_env_float("SCRAPE_COOLDOWN_SEC", 120.0),
            throttle_min_concurrency=max(
                1, min(3, _env_int("SCRAPE_MIN_CONCURRENCY", 1))
            ),
            adaptive_success_decay=_env_float("SCRAPE_ADAPTIVE_DECAY", 0.92),
            http_timeout_sec=_env_float("SCRAPE_HTTP_TIMEOUT", 30.0),
            legacy_wait_timeout_sec=_env_float("SCRAPE_LEGACY_WAIT_SEC", 180.0),
            cookie_jar_path=Path(cookie)
            if cookie
            else root / ".cache" / "carousell_cookies.json",
            browser_user_data_dir=Path(browser_dir)
            if browser_dir
            else root / ".cache" / "playwright_carousell",
        )

