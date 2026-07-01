from __future__ import annotations

import asyncio
import random
import secrets
import time

import httpx

from scraper.adaptive_throttle import AdaptiveThrottle
from scraper.browser_pool import BrowserScraperPool
from scraper.concurrency_gate import ConcurrencyGate
from scraper.deepseek_client import (
    DeepseekConfig,
    apply_quantity_limit_async,
)
from scraper.http_transport import SharedCarousellHttp
from scraper.jobs import ScrapeJobMessage
from scraper import runtime_log
from scraper.parsing import (
    carousell_search_url,
    extract_listings,
    extract_prices_bs4,
    extract_prices_regex,
)
from scraper.settings import ScraperSettings
from scraper.sync_fetch import fetch_html_basic_sync
from scraper.types import ScrapeMode


async def _rt(
    job_id: str,
    task_label: str | None,
    tag: str,
    message: str,
) -> None:
    if not job_id:
        return
    await runtime_log.append(job_id, task_label, tag, message)


async def run_scrape_for_message(
    msg: ScrapeJobMessage,
    *,
    http: SharedCarousellHttp,
    browser_pool: BrowserScraperPool,
    deepseek_client: httpx.AsyncClient,
    deepseek_cfg: DeepseekConfig,
    throttle: AdaptiveThrottle,
    gate: ConcurrencyGate,
    settings: ScraperSettings,
) -> dict:
    return await run_scrape_async(
        query=msg.query,
        scrape_mode=msg.scrape_mode,
        quantity=msg.quantity,
        http=http,
        browser_pool=browser_pool,
        deepseek_client=deepseek_client,
        deepseek_cfg=deepseek_cfg,
        throttle=throttle,
        gate=gate,
        settings=settings,
        job_id=msg.job_id,
        task_label=msg.task_label,
    )


async def run_scrape_async(
    *,
    query: str,
    scrape_mode: ScrapeMode,
    quantity: int,
    http: SharedCarousellHttp,
    browser_pool: BrowserScraperPool,
    deepseek_client: httpx.AsyncClient,
    deepseek_cfg: DeepseekConfig,
    throttle: AdaptiveThrottle,
    gate: ConcurrencyGate,
    settings: ScraperSettings,
    job_id: str = "",
    task_label: str | None = None,
) -> dict:
    rng = random.Random(int.from_bytes(secrets.token_bytes(8), "big"))
    url = carousell_search_url(query)

    await _rt(
        job_id,
        task_label,
        "采集阶段",
        f"编排开始 mode={scrape_mode} qty={quantity} query={query!r}",
    )
    await _rt(job_id, task_label, "采集阶段", url)

    await throttle.wait_cooldown()
    async with gate.slot():
        await throttle.wait_cooldown()
        t_pre = time.monotonic()
        await throttle.pre_scrape_delay(rng)
        await _rt(
            job_id,
            task_label,
            "反爬",
            f"预抓取随机等待 {time.monotonic() - t_pre:.2f}s（抖动含自适应倍率）",
        )

        if scrape_mode == "browser":
            await _rt(job_id, task_label, "采集阶段", "Playwright 拉取搜索页…")
            html, berr = await browser_pool.fetch_search_html(url)
            listings: list[dict[str, str]] = []
            if html:
                listings = await asyncio.to_thread(extract_listings, html)
            scrape_note: str | None = None
            if berr and not listings:
                scrape_note = berr
            elif not listings:
                scrape_note = "渲染完成但未解析到列表卡片（无价格块）。"
            await _rt(
                job_id,
                task_label,
                "API捕获",
                f"浏览器渲染后解析 listing {len(listings)} 条"
                + (f"；{berr}" if berr else ""),
            )
            base = {
                "site_payloads": [url],
                "prices": [x["price"] for x in listings],
                "listings": listings,
                "scrape_note": scrape_note,
                "scrape_mode": scrape_mode,
            }
            out = await apply_quantity_limit_async(
                base,
                quantity,
                query,
                deepseek_client,
                deepseek_cfg,
                job_id=job_id,
                task_label=task_label,
            )
            await _rt(
                job_id,
                task_label,
                "日志",
                f"完成，返回 {len(out.get('listings') or [])} 条 listing",
            )
            return out

        await _rt(job_id, task_label, "HTTP", "httpx 请求搜索页…")
        html, err, _status = await http.fetch_search_html(url, throttle, rng)
        if html:
            await _rt(
                job_id,
                task_label,
                "HTTP",
                f"httpx 响应 status={_status}",
            )
        else:
            await _rt(
                job_id,
                task_label,
                "HTTP",
                f"httpx 未拿到页面 status={_status} err={err!r}"[:480],
            )
        transport_note: str | None = None
        # Carousell 常对 httpx 返回 403；urllib 仍可能成功。basic/advanced 都需兜底（旧版 basic 即 urllib）。
        if html is None and scrape_mode in ("basic", "advanced"):
            prior_err = err
            u_lo, u_hi = 1.5, 4.0
            u_wait = rng.uniform(u_lo, u_hi)
            await _rt(
                job_id,
                task_label,
                "反爬",
                f"urllib 前随机等待 {u_wait:.2f}s（范围 {u_lo}-{u_hi}s）",
            )
            await asyncio.sleep(u_wait)
            html_fb, _err_fb = await asyncio.to_thread(
                fetch_html_basic_sync, url
            )
            if html_fb:
                html = html_fb
                err = None
                transport_note = (
                    f"httpx 失败（{prior_err}），已改用 urllib。"
                    if prior_err
                    else "已用 urllib 兜底。"
                )
                await throttle.on_success()
                await _rt(job_id, task_label, "API捕获", "urllib 兜底拉取成功")
            else:
                await _rt(
                    job_id,
                    task_label,
                    "API捕获",
                    f"urllib 兜底仍失败: {_err_fb!r}"[:400],
                )

        listings: list[dict[str, str]] = []
        prices: list[str] = []
        scrape_note: str | None = None
        fallback_note = ""

        if html is not None:
            listings = await asyncio.to_thread(extract_listings, html)
            if not listings:
                prices_only: list[str] = []
                if scrape_mode == "advanced":
                    prices_only = extract_prices_bs4(html)
                    if not prices_only:
                        prices_only = extract_prices_regex(html)
                        if prices_only:
                            fallback_note = "未解析到完整卡片，已用正则仅提取价格。"
                    if transport_note:
                        fallback_note = (
                            f"{fallback_note} {transport_note}".strip()
                            if fallback_note
                            else transport_note
                        )
                else:
                    prices_only = extract_prices_regex(html)

                listings = [
                    {
                        "name": "—",
                        "title": "—",
                        "price": p,
                        "condition": "—",
                        "url": "",
                        "image_url": "",
                        "listed_hours": "",
                    }
                    for p in prices_only
                ]

                if not listings:
                    scrape_note = (
                        "页面已获取，但未匹配到 p[title='S$…'] 价格（页面结构可能已变）。"
                    )
                    if scrape_mode == "advanced" and transport_note:
                        scrape_note = f"{transport_note} {scrape_note}"
                elif fallback_note:
                    scrape_note = fallback_note
            else:
                if scrape_mode == "advanced" and transport_note:
                    scrape_note = transport_note

            prices = [x["price"] for x in listings]
        else:
            scrape_note = f"未抓取到页面: {err}"

        await _rt(
            job_id,
            task_label,
            "API捕获",
            f"本轮解析 listing {len(listings)} 条",
        )
        if scrape_note:
            await _rt(job_id, task_label, "日志", scrape_note[:600])

        base = {
            "site_payloads": [url],
            "prices": prices,
            "listings": listings,
            "scrape_note": scrape_note,
            "scrape_mode": scrape_mode,
        }
        out = await apply_quantity_limit_async(
            base,
            quantity,
            query,
            deepseek_client,
            deepseek_cfg,
            job_id=job_id,
            task_label=task_label,
        )
        await _rt(
            job_id,
            task_label,
            "日志",
            f"完成，返回 {len(out.get('listings') or [])} 条 listing",
        )
        return out
