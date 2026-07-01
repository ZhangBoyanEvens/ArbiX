from __future__ import annotations

import random
from dataclasses import dataclass

from scraper.settings import ScraperSettings


def should_retry_http_status(status_code: int | None) -> bool:
    """Only 429 and 5xx are retried (per product requirements)."""
    if status_code is None:
        return True
    if status_code == 429:
        return True
    return status_code >= 500


def exponential_backoff_seconds(attempt_index: int, settings: ScraperSettings) -> float:
    """attempt_index starts at 0 after first failure; bounded exponential."""
    raw = settings.backoff_base_sec * (2**attempt_index)
    return min(settings.backoff_max_sec, raw)


@dataclass
class RetrySleeper:
    """Combines exponential backoff with mandatory random jitter (no immediate retry)."""

    settings: ScraperSettings
    rng: random.Random

    async def sleep_before_retry(self, attempt_index: int) -> None:
        import asyncio

        base = exponential_backoff_seconds(attempt_index, self.settings)
        lo, hi = self.settings.retry_jitter_min_sec, self.settings.retry_jitter_max_sec
        jitter = self.rng.uniform(lo, hi)
        await asyncio.sleep(base + jitter)
