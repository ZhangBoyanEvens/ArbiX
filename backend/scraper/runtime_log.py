"""Process-local ring buffer of formatted scrape log lines for GET /runtime/logs."""

from __future__ import annotations

import asyncio
from collections import deque
from datetime import datetime

_MAX_LINES = 8000

_lock = asyncio.Lock()
_seq = 0
_buffer: deque[tuple[int, str]] = deque(maxlen=_MAX_LINES)


async def append(
    job_id: str,
    task_label: str | None,
    tag: str,
    message: str,
) -> None:
    if not job_id:
        return
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    label = (task_label or "—").strip() or "—"
    tag_clean = (tag or "日志").strip() or "日志"
    line = f"[{ts}] [任务:{label}] [job:{job_id}] [{tag_clean}] {message}"
    global _seq
    async with _lock:
        _seq += 1
        _buffer.append((_seq, line))


async def get_since(after: int) -> tuple[list[str], int]:
    async with _lock:
        out = [ln for s, ln in _buffer if s > after]
        return out, _seq


async def clear() -> None:
    global _seq
    async with _lock:
        _buffer.clear()
        _seq = 0
