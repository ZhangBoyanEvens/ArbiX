from __future__ import annotations

import asyncio
from typing import Any

from scraper.constants import DEFAULT_UA
from scraper.settings import ScraperSettings


class BrowserScraperPool:
    """
    Single persistent Chromium context (cookies + storage).
    Limits concurrent pages with a semaphore to avoid burst navigations.
    """

    def __init__(self, settings: ScraperSettings) -> None:
        self._settings = settings
        self._playwright: Any = None
        self._context: Any = None
        self._page_sem = asyncio.Semaphore(max(1, min(3, settings.max_concurrent_scrapes)))
        self._start_lock = asyncio.Lock()
        self._started = False

    async def ensure_started(self) -> None:
        async with self._start_lock:
            if self._started:
                return
            try:
                from playwright.async_api import async_playwright
            except ImportError as e:
                raise RuntimeError(
                    "browser 模式需: pip install playwright && playwright install chromium"
                ) from e

            self._settings.browser_user_data_dir.mkdir(parents=True, exist_ok=True)
            self._playwright = await async_playwright().start()
            self._context = await self._playwright.chromium.launch_persistent_context(
                user_data_dir=str(self._settings.browser_user_data_dir),
                headless=True,
                user_agent=DEFAULT_UA,
                locale="en-SG",
                timezone_id="Asia/Singapore",
                viewport={"width": 1280, "height": 720},
            )
            self._started = True

    async def shutdown(self) -> None:
        async with self._start_lock:
            if not self._started:
                return
            if self._context:
                await self._context.close()
                self._context = None
            if self._playwright:
                await self._playwright.stop()
                self._playwright = None
            self._started = False

    async def fetch_search_html(self, url: str) -> tuple[str | None, str | None]:
        await self.ensure_started()
        assert self._context is not None
        async with self._page_sem:
            page = await self._context.new_page()
            try:
                await page.goto(
                    url, wait_until="domcontentloaded", timeout=45000
                )
                try:
                    await page.wait_for_selector(
                        "p[title^='S$']", timeout=20000
                    )
                except Exception:
                    pass
                html = await page.content()
                return html, None
            except Exception as e:
                return None, f"{type(e).__name__}: {e}"
            finally:
                await page.close()
