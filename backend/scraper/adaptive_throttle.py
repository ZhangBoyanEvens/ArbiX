from __future__ import annotations

import asyncio
import random
import time

from scraper.settings import ScraperSettings


class AdaptiveThrottle:
    """
    Reacts to 403/429 by widening delays, lowering effective concurrency, and cooldown.
    Successful fetches slowly decay stress multipliers.
    """

    def __init__(self, settings: ScraperSettings) -> None:
        self._settings = settings
        self._lock = asyncio.Lock()
        self._delay_multiplier = 1.0
        self._concurrency_penalty = 0
        self._cooldown_until_mono = 0.0

    async def effective_max_concurrent(self, base: int) -> int:
        async with self._lock:
            v = base - self._concurrency_penalty
            return max(self._settings.throttle_min_concurrency, v)

    async def wait_cooldown(self) -> None:
        import asyncio

        while True:
            now = time.monotonic()
            async with self._lock:
                until = self._cooldown_until_mono
            if now >= until:
                return
            await asyncio.sleep(min(2.0, until - now))

    async def pre_scrape_delay(self, rng: random.Random) -> None:
        import asyncio

        lo, hi = (
            self._settings.pre_scrape_jitter_min_sec,
            self._settings.pre_scrape_jitter_max_sec,
        )
        async with self._lock:
            mult = self._delay_multiplier
        await asyncio.sleep(rng.uniform(lo, hi) * mult)

    async def on_forbidden(self, status: int = 403) -> None:
        async with self._lock:
            self._delay_multiplier = min(4.0, self._delay_multiplier * 1.45)
            self._concurrency_penalty = min(
                self._settings.max_concurrent_scrapes - 1,
                self._concurrency_penalty + 1,
            )
            self._cooldown_until_mono = max(
                self._cooldown_until_mono,
                time.monotonic() + self._settings.cooldown_sec * 0.35,
            )

    async def on_rate_limited(self, status: int = 429) -> None:
        async with self._lock:
            self._delay_multiplier = min(5.0, self._delay_multiplier * 1.6)
            self._concurrency_penalty = min(
                self._settings.max_concurrent_scrapes - 1,
                self._concurrency_penalty + 1,
            )
            self._cooldown_until_mono = max(
                self._cooldown_until_mono,
                time.monotonic() + self._settings.cooldown_sec,
            )

    async def on_success(self) -> None:
        async with self._lock:
            self._delay_multiplier = max(
                1.0,
                self._delay_multiplier * self._settings.adaptive_success_decay,
            )
            if self._concurrency_penalty > 0 and random.random() < 0.25:
                self._concurrency_penalty -= 1
