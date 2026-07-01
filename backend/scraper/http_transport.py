from __future__ import annotations

import json
import random
from pathlib import Path
from typing import TYPE_CHECKING

import httpx

from scraper.adaptive_throttle import AdaptiveThrottle
from scraper.constants import CAROUSELL_HTTP_HEADERS
from scraper.retry_policy import RetrySleeper, should_retry_http_status
from scraper.settings import ScraperSettings

if TYPE_CHECKING:
    pass


class SharedCarousellHttp:
    """
    Long-lived httpx.AsyncClient with persisted cookie jar.
    All Carousell list fetches should go through fetch_search_html.
    """

    def __init__(self, settings: ScraperSettings) -> None:
        self._settings = settings
        self._client: httpx.AsyncClient | None = None
        self._path = settings.cookie_jar_path

    async def __aenter__(self) -> SharedCarousellHttp:
        await self.startup()
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.shutdown()

    def _load_cookie_dict(self) -> dict[str, str]:
        if not self._path.is_file():
            return {}
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {str(k): str(v) for k, v in data.items()}
        except (OSError, json.JSONDecodeError):
            pass
        return {}

    async def _persist_cookies(self, client: httpx.AsyncClient) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            jar = dict(client.cookies)
            self._path.write_text(json.dumps(jar, indent=0), encoding="utf-8")
        except OSError:
            pass

    async def startup(self) -> None:
        if self._client is not None:
            return
        cookies = self._load_cookie_dict()
        timeout = httpx.Timeout(self._settings.http_timeout_sec)
        limits = httpx.Limits(max_keepalive_connections=5, max_connections=10)
        self._client = httpx.AsyncClient(
            headers=CAROUSELL_HTTP_HEADERS,
            cookies=cookies,
            timeout=timeout,
            follow_redirects=True,
            limits=limits,
        )

    async def shutdown(self) -> None:
        if self._client is None:
            return
        await self._persist_cookies(self._client)
        await self._client.aclose()
        self._client = None

    async def fetch_search_html(
        self,
        url: str,
        throttle: AdaptiveThrottle,
        rng: random.Random,
    ) -> tuple[str | None, str | None, int | None]:
        """
        Returns (html, error_message, last_status_code).
        Retries only on 429/5xx/transient network errors — never on 403.
        """
        assert self._client is not None
        client = self._client
        sleeper = RetrySleeper(self._settings, rng)
        last_status: int | None = None
        last_err: str | None = None

        for attempt in range(self._settings.max_http_retries + 1):
            if attempt > 0:
                await sleeper.sleep_before_retry(attempt - 1)

            try:
                resp = await client.get(url)
            except httpx.HTTPError as e:
                last_err = f"{type(e).__name__}: {e}"
                last_status = None
                if attempt < self._settings.max_http_retries:
                    await throttle.on_rate_limited(429)
                    continue
                return None, last_err, last_status
            except Exception as e:
                return None, f"{type(e).__name__}: {e}", last_status

            last_status = resp.status_code
            if resp.status_code == 200:
                await throttle.on_success()
                await self._persist_cookies(client)
                return resp.text, None, 200

            if resp.status_code == 403:
                await throttle.on_forbidden(403)
                return None, f"HTTP {resp.status_code}", 403

            if should_retry_http_status(resp.status_code):
                await throttle.on_rate_limited(resp.status_code)
                last_err = f"HTTP {resp.status_code}"
                if attempt >= self._settings.max_http_retries:
                    break
                continue

            return None, f"HTTP {resp.status_code}", resp.status_code

        return None, last_err or "fetch failed", last_status
