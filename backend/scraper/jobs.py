from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass, field

from scraper.types import JobStatus, ScrapeMode


@dataclass
class ScrapeJobMessage:
    job_id: str
    query: str
    scrape_mode: ScrapeMode
    quantity: int
    """Optional UI label for runtime logs (task name)."""
    task_label: str | None = None


@dataclass
class JobRecord:
    job_id: str
    status: JobStatus
    result: dict | None
    error: str | None
    created_at: float
    completed_at: float | None = None
    done: asyncio.Event = field(default_factory=asyncio.Event)


class InMemoryJobStore:
    """
    Process-local job store. Swap for Redis + poll worker for horizontal scale.
    """

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._jobs: dict[str, JobRecord] = {}

    async def create_job(
        self, query: str, scrape_mode: ScrapeMode, quantity: int
    ) -> JobRecord:
        job_id = uuid.uuid4().hex
        rec = JobRecord(
            job_id=job_id,
            status="pending",
            result=None,
            error=None,
            created_at=time.time(),
        )
        async with self._lock:
            self._jobs[job_id] = rec
        return rec

    async def get(self, job_id: str) -> JobRecord | None:
        async with self._lock:
            return self._jobs.get(job_id)

    async def mark_running(self, job_id: str) -> None:
        async with self._lock:
            r = self._jobs.get(job_id)
            if r:
                r.status = "running"

    async def mark_completed(self, job_id: str, payload: dict) -> None:
        async with self._lock:
            r = self._jobs.get(job_id)
            if not r:
                return
            r.status = "completed"
            r.result = payload
            r.completed_at = time.time()
            r.done.set()

    async def mark_failed(self, job_id: str, message: str) -> None:
        async with self._lock:
            r = self._jobs.get(job_id)
            if not r:
                return
            r.status = "failed"
            r.error = message
            r.completed_at = time.time()
            r.done.set()

    async def wait_result(
        self, job_id: str, timeout_sec: float
    ) -> JobRecord | None:
        rec = await self.get(job_id)
        if not rec:
            return None
        try:
            await asyncio.wait_for(rec.done.wait(), timeout=timeout_sec)
        except asyncio.TimeoutError:
            return rec
        return rec
