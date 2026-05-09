"""Smoke test: run from repo root or backend: python scripts/smoke_scrape.py"""
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import (
    extract_listings,
    extract_prices_regex,
    fetch_html_basic,
    mercari_search_url,
    run_scrape,
)


def main() -> None:
    queries = ["guitar", "iphone 13"]
    for q in queries:
        url = mercari_search_url(q)
        h, err = fetch_html_basic(url)
        print(f"[{q}] fetch_bytes={len(h or '')} err={err}")
        if h:
            rx = len(extract_prices_regex(h))
            li = len(extract_listings(h))
            print(f"[{q}] regex_prices={rx} listing_rows={li}")

    print("--- run_scrape modes (guitar) ---")
    for mode in ("basic", "advanced", "browser"):
        r = run_scrape("guitar", mode)  # type: ignore[arg-type]
        note = r.get("scrape_note")
        print(
            f"{mode}: listings={len(r.get('listings') or [])} "
            f"prices={len(r['prices'])} note_len={len(note or '')}"
        )


if __name__ == "__main__":
    main()
