"""Smoke test from backend/: python scripts/smoke_scrape.py"""
from __future__ import annotations

import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scraper.parsing import (
    carousell_search_url,
    extract_listings,
    extract_prices_regex,
)
from scraper.sync_fetch import fetch_html_basic_sync


def main() -> None:
    queries = ["guitar"]
    for q in queries:
        url = carousell_search_url(q)
        h, err = fetch_html_basic_sync(url)
        print(f"[{q}] fetch_bytes={len(h or '')} err={err}")
        if h:
            rx = len(extract_prices_regex(h))
            li = len(extract_listings(h))
            print(f"[{q}] regex_prices={rx} listing_rows={li}")

    print("--- main.run_scrape (async queue, guitar basic) ---")
    import main as app_main

    r = app_main.main("guitar")
    print(
        "listings=",
        len(r.get("listings") or []),
        "keys=",
        list(r.keys())[:8],
    )


if __name__ == "__main__":
    main()
