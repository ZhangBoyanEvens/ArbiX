from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING

import httpx

from scraper.deepseek_client import DeepseekConfig
from scraper.jobs import InMemoryJobStore, ScrapeJobMessage
from scraper import runtime_log
from scraper.service import run_scrape_for_message

if TYPE_CHECKING:
    from scraper.adaptive_throttle import AdaptiveThrottle
    from scraper.browser_pool import BrowserScraperPool
    from scraper.concurrency_gate import ConcurrencyGate
    from scraper.http_transport import SharedCarousellHttp
    from scraper.settings import ScraperSettings

logger = logging.getLogger(__name__)


async def scrape_worker_loop(
    worker_id: int,
    queue: asyncio.Queue[ScrapeJobMessage | None],
    *,
    http: SharedCarousellHttp,
    browser_pool: BrowserScraperPool,
    deepseek_client: httpx.AsyncClient,
    deepseek_cfg: DeepseekConfig,
    throttle: AdaptiveThrottle,
    gate: ConcurrencyGate,
    job_store: InMemoryJobStore,
    settings: ScraperSettings,
) -> None:
    while True:
        msg = await queue.get()
        try:
            if msg is None:
                return
            await job_store.mark_running(msg.job_id)
            await runtime_log.append(
                msg.job_id,
                msg.task_label,
                "采集阶段",
                f"Worker {worker_id} 开始 job query={msg.query!r} mode={msg.scrape_mode} qty={msg.quantity}",
            )
            payload = await run_scrape_for_message(
                msg,
                http=http,
                browser_pool=browser_pool,
                deepseek_client=deepseek_client,
                deepseek_cfg=deepseek_cfg,
                throttle=throttle,
                gate=gate,
                settings=settings,
            )
            await job_store.mark_completed(msg.job_id, payload)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.exception("scrape worker %s failed job", worker_id)
            if msg is not None:
                await runtime_log.append(
                    msg.job_id,
                    msg.task_label,
                    "错误",
                    f"{type(e).__name__}: {e}",
                )
                await job_store.mark_failed(msg.job_id, str(e))
        finally:
            queue.task_done()
