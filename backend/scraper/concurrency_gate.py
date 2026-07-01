from __future__ import annotations

import asyncio

from scraper.adaptive_throttle import AdaptiveThrottle


class ConcurrencyGate:
    """
    Limits in-flight scrapes using throttle-adjusted max concurrency
    (drops under 403/429 pressure).
    """

    def __init__(self, throttle: AdaptiveThrottle, base_max: int) -> None:
        self._throttle = throttle
        self._base_max = max(1, base_max)
        self._cond = asyncio.Condition()
        self._in_use = 0

    async def acquire(self) -> None:
        while True:
            limit = await self._throttle.effective_max_concurrent(self._base_max)
            async with self._cond:
                if self._in_use < limit:
                    self._in_use += 1
                    return
            await asyncio.sleep(0.08)

    async def release(self) -> None:
        async with self._cond:
            self._in_use = max(0, self._in_use - 1)
            self._cond.notify_all()

    class _Token:
        def __init__(self, gate: ConcurrencyGate) -> None:
            self._gate = gate

        async def __aenter__(self) -> None:
            await self._gate.acquire()

        async def __aexit__(self, *args: object) -> None:
            await self._gate.release()

    def slot(self) -> _Token:
        return ConcurrencyGate._Token(self)
