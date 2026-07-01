from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field

import httpx

from scraper.adaptive_throttle import AdaptiveThrottle
from scraper.browser_pool import BrowserScraperPool
from scraper.concurrency_gate import ConcurrencyGate
from scraper.deepseek_client import DeepseekConfig
from scraper.http_transport import SharedCarousellHttp
from scraper.jobs import InMemoryJobStore, ScrapeJobMessage
from scraper.settings import ScraperSettings
from scraper.workers import scrape_worker_loop

logger = logging.getLogger(__name__)


@dataclass
class ScraperRuntime:
    settings: ScraperSettings
    job_store: InMemoryJobStore = field(default_factory=InMemoryJobStore)
    queue: asyncio.Queue[ScrapeJobMessage | None] = field(
        default_factory=lambda: asyncio.Queue(maxsize=512)
    )
    http: SharedCarousellHttp | None = None
    browser_pool: BrowserScraperPool | None = None
    deepseek_client: httpx.AsyncClient | None = None
    deepseek_cfg: DeepseekConfig = field(
        default_factory=DeepseekConfig.from_env
    )
    throttle: AdaptiveThrottle | None = None
    gate: ConcurrencyGate | None = None
    _worker_tasks: list[asyncio.Task[None]] = field(default_factory=list)

    async def startup(self) -> None:
        self.settings.cookie_jar_path.parent.mkdir(parents=True, exist_ok=True)
        self.settings.browser_user_data_dir.mkdir(parents=True, exist_ok=True)

        self.throttle = AdaptiveThrottle(self.settings)
        self.gate = ConcurrencyGate(
            self.throttle, self.settings.max_concurrent_scrapes
        )
        self.http = SharedCarousellHttp(self.settings)
        await self.http.startup()

        self.browser_pool = BrowserScraperPool(self.settings)

        self.deepseek_client = httpx.AsyncClient(
            timeout=httpx.Timeout(120.0),
            limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
        )

        n = self.settings.queue_workers
        for i in range(n):
            t = asyncio.create_task(
                scrape_worker_loop(
                    i,
                    self.queue,
                    http=self.http,
                    browser_pool=self.browser_pool,
                    deepseek_client=self.deepseek_client,
                    deepseek_cfg=self.deepseek_cfg,
                    throttle=self.throttle,
                    gate=self.gate,
                    job_store=self.job_store,
                    settings=self.settings,
                ),
                name=f"scrape-worker-{i}",
            )
            self._worker_tasks.append(t)
        logger.info(
            "scraper runtime started: workers=%s max_concurrent=%s",
            n,
            self.settings.max_concurrent_scrapes,
        )

    async def shutdown(self) -> None:
        for _ in self._worker_tasks:
            await self.queue.put(None)
        if self._worker_tasks:
            await asyncio.gather(
                *self._worker_tasks, return_exceptions=True
            )
        self._worker_tasks.clear()

        if self.http:
            await self.http.shutdown()
            self.http = None
        if self.browser_pool:
            await self.browser_pool.shutdown()
            self.browser_pool = None
        if self.deepseek_client:
            await self.deepseek_client.aclose()
            self.deepseek_client = None
        logger.info("scraper runtime stopped")

    async def enqueue(self, msg: ScrapeJobMessage) -> None:
        assert self.http is not None
        await self.queue.put(msg)
