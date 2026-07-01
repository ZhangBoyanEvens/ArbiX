from __future__ import annotations

import urllib.error
import urllib.request

from scraper.constants import DEFAULT_UA


def fetch_html_basic_sync(url: str, timeout: float = 20.0) -> tuple[str | None, str | None]:
    """Last-resort synchronous fetch (urllib) in a thread — separate TCP from httpx."""
    req = urllib.request.Request(url, headers={"User-Agent": DEFAULT_UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace"), None
    except urllib.error.HTTPError as e:
        return None, f"HTTP {e.code}: {e.reason}"
    except Exception as e:
        return None, f"{type(e).__name__}: {e}"
