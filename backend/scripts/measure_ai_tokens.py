"""One-off: random query + quantity=30, print DeepSeek token usage from job result."""
from __future__ import annotations

import random
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import asyncio

from scraper.jobs import ScrapeJobMessage
from scraper.runtime import ScraperRuntime
from scraper.settings import ScraperSettings


SAMPLE_QUERIES = [
    "iphone 15",
    "nintendo switch",
    "dyson v12",
    "rtx 4070",
    "sony wh-1000xm5",
    "macbook air m2",
    "guitar",
    "bicycle",
    "ps5",
    "airpods pro",
]


async def run_once(query: str, quantity: int = 30) -> None:
    r = ScraperRuntime(ScraperSettings.from_env())
    await r.startup()
    try:
        rec = await r.job_store.create_job(query, "basic", quantity)
        await r.enqueue(
            ScrapeJobMessage(
                job_id=rec.job_id,
                query=query,
                scrape_mode="basic",
                quantity=quantity,
            )
        )
        out = await r.job_store.wait_result(
            rec.job_id, r.settings.legacy_wait_timeout_sec
        )
        if not out:
            print("error: no job record")
            return
        print(f"query={query!r} quantity={quantity} status={out.status}")
        if out.status != "completed" or not out.result:
            print("error:", out.error or out.result)
            return
        res = out.result
        n_list = len(res.get("listings") or [])
        print(f"listings_returned={n_list}")
        usage = res.get("ai_token_usage")
        if usage:
            print("ai_token_usage:", usage)
            total = usage.get("total_tokens")
            if total is not None:
                print(f"total_tokens={total}")
        else:
            print(
                "ai_token_usage: (missing — check DEEPSEEK_API_KEY or API did not return usage)"
            )
    finally:
        await r.shutdown()


def main() -> None:
    q = random.choice(SAMPLE_QUERIES)
    asyncio.run(run_once(q, 30))


if __name__ == "__main__":
    main()
