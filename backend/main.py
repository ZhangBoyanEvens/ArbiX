import json
import math
import os
import re
import time
from collections.abc import Callable
import urllib.error
import urllib.request
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlparse

import httpx
from dotenv import load_dotenv
from bs4 import BeautifulSoup
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

_REPO_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_REPO_ROOT / ".env")

import db as db_mod

# DeepSeek（OpenAI 兼容接口，密钥仅后端读取，勿使用 VITE_ 暴露到前端）
DEEPSEEK_API_KEY = (os.getenv("DEEPSEEK_API_KEY") or "").strip()
DEEPSEEK_API_BASE = (
    os.getenv("DEEPSEEK_API_BASE") or "https://api.deepseek.com"
).strip().rstrip("/")
DEEPSEEK_MODEL = (os.getenv("DEEPSEEK_MODEL") or "deepseek-chat").strip()

# 与浏览器接近，降低被 403 的概率（仍可能被风控）
_DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

# 列表卡片里常见：<p ... title="S$230" ...>（class 会哈希变，用 title 更稳）
_P_PRICE_TITLE = re.compile(
    r'<p\b[^>]*\btitle=["\'](S\$[\d,]+(?:\.\d+)?)["\']',
    re.IGNORECASE,
)

ScrapeMode = Literal["basic", "advanced", "browser"]

# 进阶用 httpx：勿加 Sec-Fetch-*（部分站点会对「不像真实导航」的请求直接 403）
_ADVANCED_HEADERS = {
    "User-Agent": _DEFAULT_UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-SG,en;q=0.9",
    "Accept-Encoding": "gzip, deflate",
    "Connection": "keep-alive",
}


def _is_valid_sg_price(s: str) -> bool:
    return bool(re.match(r"^S\$[\d,]+(?:\.\d+)?$", s.strip()))


def carousell_search_url(query: str) -> str:
    segment = quote(query, safe="")
    return (
        f"https://www.carousell.sg/search/{segment}"
        "?addRecent=true&canChangeKeyword=true&includeSuggestions=true"
        "&t-search_query_source=direct_search"
    )


def extract_prices_regex(html: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for m in _P_PRICE_TITLE.finditer(html):
        price = m.group(1)
        if price not in seen:
            seen.add(price)
            out.append(price)
    return out


def extract_prices_bs4(html: str) -> list[str]:
    soup = BeautifulSoup(html, "lxml")
    seen: set[str] = set()
    out: list[str] = []
    for p in soup.select("p[title]"):
        t = (p.get("title") or "").strip()
        if _is_valid_sg_price(t) and t not in seen:
            seen.add(t)
            out.append(t)
    return out


def _is_product_listing_href(href: str) -> bool:
    """Carousell listing links: legacy /p/, /product/, certified -P…-PV…, C2C -i… slugs."""
    path = (href or "").split("?")[0].strip()
    if not path.startswith("/") or path.startswith("//"):
        return False
    pl = path.lower()
    if "/p/" in path or "/product/" in pl:
        return True
    if re.search(r"-(?:P|PV)\d{4,}", path):
        return True
    if re.search(r"-[iI]\d{6,}\b", path):
        return True
    return False


def _listing_full_url(href: str) -> str:
    h = href.strip()
    return h if h.startswith("http") else f"https://www.carousell.sg{h}"


_P_PRICE_IN_TEXT = re.compile(r"S\$[\d,]+(?:\.\d+)?")

# Carousell 列表卡片常见「上架多久」：英文相对时间 + 少量中文
_LISTED_JUST_RE = re.compile(
    r"(?i)\b(?:just\s+now|(?:a\s+)?few\s+(?:seconds?|moments?)\s*ago)\b"
)
_HOURS_PER_MONTH = 24 * 30.4375
_HOURS_PER_YEAR = 24 * 365.25
_LISTED_EN_SPECS: list[tuple[re.Pattern[str], Callable[[int], float]]] = [
    (re.compile(r"(?i)(\d+)\s*months?\s*ago"), lambda n: n * _HOURS_PER_MONTH),
    (re.compile(r"(?i)(\d+)\s*mos\s*ago"), lambda n: n * _HOURS_PER_MONTH),
    (re.compile(r"(?i)(\d+)\s*years?\s*ago"), lambda n: n * _HOURS_PER_YEAR),
    (re.compile(r"(?i)(\d+)\s*yrs?\s*ago"), lambda n: n * _HOURS_PER_YEAR),
    (re.compile(r"(?i)(\d+)\s*weeks?\s*ago"), lambda n: n * 168.0),
    (re.compile(r"(?i)(\d+)\s*wks?\s*ago"), lambda n: n * 168.0),
    (re.compile(r"(?i)(\d+)\s*wk\s*ago"), lambda n: n * 168.0),
    (re.compile(r"(?i)(\d+)\s*days?\s*ago"), lambda n: n * 24.0),
    (re.compile(r"(?i)(\d+)\s*d\s*ago"), lambda n: n * 24.0),
    (re.compile(r"(?i)(\d+)\s*hours?\s*ago"), lambda n: float(n)),
    (re.compile(r"(?i)(\d+)\s*hrs?\s*ago"), lambda n: float(n)),
    (re.compile(r"(?i)(\d+)\s*h\s*ago"), lambda n: float(n)),
    (re.compile(r"(?i)(\d+)\s*minutes?\s*ago"), lambda n: n / 60.0),
    (re.compile(r"(?i)(\d+)\s*mins?\s*ago"), lambda n: n / 60.0),
    (re.compile(r"(?i)(\d+)\s*m\s*ago"), lambda n: n / 60.0),
    (re.compile(r"(?i)(\d+)\s*seconds?\s*ago"), lambda n: n / 3600.0),
    (re.compile(r"(?i)(\d+)\s*secs?\s*ago"), lambda n: n / 3600.0),
    (re.compile(r"(?i)(\d+)\s*s\s*ago"), lambda n: n / 3600.0),
]
_LISTED_ZH_SPECS: list[tuple[re.Pattern[str], Callable[[int], float]]] = [
    (re.compile(r"(\d+)\s*个月\s*前"), lambda n: n * _HOURS_PER_MONTH),
    (re.compile(r"(\d+)\s*年\s*前"), lambda n: n * _HOURS_PER_YEAR),
    (re.compile(r"(\d+)\s*(?:周|星期)\s*前"), lambda n: n * 168.0),
    (re.compile(r"(\d+)\s*天\s*前"), lambda n: n * 24.0),
    (re.compile(r"(\d+)\s*小时\s*前"), lambda n: float(n)),
    (re.compile(r"(\d+)\s*分钟\s*前"), lambda n: n / 60.0),
    (re.compile(r"(\d+)\s*(?:秒|秒钟)\s*前"), lambda n: n / 3600.0),
]


def _parse_relative_listed_hours(text: str) -> float | None:
    """将「3 days ago」「3天前」等转为自发布起的小时数；无法识别则 None。"""
    if not text or not str(text).strip():
        return None
    t = str(text).strip()
    if _LISTED_JUST_RE.search(t):
        return 0.0
    for pat, conv in _LISTED_EN_SPECS:
        m = pat.search(t)
        if m:
            n = int(m.group(1))
            if n < 0:
                continue
            h = conv(n)
            if math.isfinite(h) and h >= 0:
                return h
    for pat, conv in _LISTED_ZH_SPECS:
        m = pat.search(t)
        if m:
            n = int(m.group(1))
            if n < 0:
                continue
            h = conv(n)
            if math.isfinite(h) and h >= 0:
                return h
    return None


def _extract_listed_hours_from_element(root) -> float | None:
    """在单张列表卡片子树内查找上架相对时间。"""
    for attr in ("aria-label", "title"):
        for el in root.find_all(attrs={attr: True}):
            raw = (el.get(attr) or "").strip()
            if not raw or len(raw) > 160:
                continue
            h = _parse_relative_listed_hours(raw)
            if h is not None:
                return h
    lines = root.get_text("\n", strip=True).split("\n")
    for line in lines:
        line = line.strip()
        if not line or len(line) > 100:
            continue
        h = _parse_relative_listed_hours(line)
        if h is not None:
            return h
    combined = " ".join(x.strip() for x in lines if x.strip())
    if combined and len(combined) <= 4000:
        h = _parse_relative_listed_hours(combined)
        if h is not None:
            return h
    return None


def _listed_hours_cell_from_row(row: dict[str, str]) -> float | None:
    raw = (row.get("listed_hours") or "").strip()
    if not raw:
        return None
    try:
        v = float(raw)
    except ValueError:
        return None
    if not math.isfinite(v) or v < 0:
        return None
    return v


def _format_listed_hours_for_row(hours: float | None) -> str:
    if hours is None:
        return ""
    if not math.isfinite(hours) or hours < 0:
        return ""
    return f"{hours:.6g}"


def _urls_from_img_or_source(el) -> list[str]:
    """Collect candidate URLs from lazy-load attrs and srcset."""
    out: list[str] = []
    if el.name == "img":
        for attr in (
            "src",
            "data-src",
            "data-lazy-src",
            "data-original",
            "data-lazy",
            "data-image",
        ):
            v = (el.get(attr) or "").strip()
            if v:
                out.append(v)
    if el.name in ("img", "source"):
        ss = (el.get("srcset") or "").strip()
        if ss:
            for chunk in ss.split(","):
                part = chunk.strip().split()
                if part:
                    out.append(part[0])
    return out


def _is_karousell_listing_asset_url(absu: str) -> bool:
    """Karousell uses several CDNs (not only media.karousell.com)."""
    u = (absu or "").strip().lower()
    if not u or u.startswith("data:"):
        return False
    if "/components/" in u or "/build/" in u:
        return False
    try:
        if u.startswith("//"):
            u = "https:" + u
        p = urlparse(u)
        host = (p.hostname or "").lower()
        path = (p.path or "").lower()
    except Exception:
        return False
    if host.endswith(".karousell.com") or host == "karousell.com":
        return True
    if host in ("www.carousell.sg", "carousell.sg") and (
        "/media/" in path or "photo" in path or "product" in path
    ):
        return True
    return False


def _pick_card_cover_image(card) -> str:
    """Pick main listing photo; skip Karousell badges / tiny icons."""
    fallback = ""
    for el in card.find_all(["img", "source"]):
        for raw in _urls_from_img_or_source(el):
            src = raw.strip()
            if not src or src.startswith("data:"):
                continue
            absu = _abs_media_url(src)
            if not absu or not _is_karousell_listing_asset_url(absu):
                continue
            if el.name == "img":
                style = (el.get("style") or "").replace(" ", "").lower()
                if "height:18px" in style or "height:16px" in style:
                    continue
                if el.get("aria-hidden") == "true" and "height:18px" in style:
                    continue
            low = absu.lower()
            if (
                "/cgproduct/" in low
                or "/media/photos/" in low
                or "image_thumbnail" in low
                or "/products/" in low
                or "sl3-cdn" in low
                or "mweb-cdn" in low
            ):
                return absu
            if not fallback:
                fallback = absu
    return fallback


def _extract_sg_price_from_element(el) -> str | None:
    for p in el.find_all("p", title=True):
        t = (p.get("title") or "").strip()
        if _is_valid_sg_price(t):
            return t
    blob = el.get_text(" ", strip=True)
    m = _P_PRICE_IN_TEXT.search(blob)
    if m and _is_valid_sg_price(m.group(0)):
        return m.group(0)
    return None


def _extract_card_heading(card) -> str:
    for tag in card.find_all(["span", "p"]):
        st = tag.get("style") or ""
        if "--max-line" not in st:
            continue
        txt = tag.get_text(strip=True)
        if txt and not _P_PRICE_IN_TEXT.search(txt):
            return txt
    for img in card.find_all("img", alt=True):
        alt = (img.get("alt") or "").strip()
        if alt:
            return alt
    return "—"


def _extract_card_condition_secondary(
    card, heading: str, price: str
) -> str:
    skip = {"buyer protection"}
    for span in card.find_all("span"):
        st = (span.get("style") or "").lower()
        if "#6d6e71" not in st:
            continue
        txt = span.get_text(strip=True)
        if not txt or txt == heading:
            continue
        if _is_valid_sg_price(txt):
            continue
        if txt.lower() in skip:
            continue
        return txt
    return "—"


def _abs_media_url(raw: str) -> str:
    """Normalize img/script CDN URLs on Carousell search cards."""
    h = (raw or "").strip()
    if not h or h.startswith("data:"):
        return ""
    if h.startswith("http://") or h.startswith("https://"):
        return h
    if h.startswith("//"):
        return "https:" + h
    if h.startswith("/"):
        return f"https://www.carousell.sg{h}"
    return h


def extract_listings(html: str) -> list[dict[str, str]]:
    """
    Parse Carousell search cards: supports legacy p[title]=S$… and current layout
    (span prices, certified /certified-…-P…-PV… links, /p/ C2C).
    """
    soup = BeautifulSoup(html, "lxml")
    rows: list[dict[str, str]] = []
    seen_href: set[str] = set()

    for price_p in soup.select("p[title]"):
        price = (price_p.get("title") or "").strip()
        if not _is_valid_sg_price(price):
            continue
        wrap = price_p.parent
        if wrap is None:
            continue
        card = wrap.find_parent("a", href=True)
        if card is None:
            continue
        href = (card.get("href") or "").strip()
        if not _is_product_listing_href(href):
            continue
        full_url = _listing_full_url(href)
        if full_url in seen_href:
            continue
        seen_href.add(full_url)

        image_url = _pick_card_cover_image(card)
        name = ""
        img = card.find("img")
        if img:
            name = (img.get("alt") or img.get("title") or "").strip()

        heading = ""
        for p in card.find_all("p"):
            st = p.get("style") or ""
            if "--max-line" in st:
                txt = p.get_text(strip=True)
                if txt and not _is_valid_sg_price(txt):
                    heading = txt
                    break

        if not heading:
            heading = _extract_card_heading(card)
        if not heading or heading == "—":
            heading = name or "—"

        condition = ""
        skip_words = {"buyer protection"}
        for sib in wrap.next_siblings:
            if getattr(sib, "name", None) != "p":
                continue
            txt = sib.get_text(strip=True)
            if not txt or txt == price or txt == heading:
                continue
            if _is_valid_sg_price(txt):
                continue
            if txt.lower() in skip_words:
                continue
            condition = txt
            break
        if not condition:
            condition = _extract_card_condition_secondary(
                card, heading, price
            )

        listed_h = _extract_listed_hours_from_element(card)
        rows.append(
            {
                "name": name or heading or "—",
                "title": heading or name or "—",
                "price": price,
                "condition": condition or "—",
                "url": full_url,
                "image_url": image_url,
                "listed_hours": _format_listed_hours_for_row(listed_h),
            }
        )

    for a in soup.select("a[href]"):
        href = (a.get("href") or "").strip()
        if not href.startswith("/") or href.startswith("//"):
            continue
        if not _is_product_listing_href(href):
            continue
        full_url = _listing_full_url(href)
        if full_url in seen_href:
            continue
        price = _extract_sg_price_from_element(a)
        if not price:
            continue
        image_url = _pick_card_cover_image(a)
        seen_href.add(full_url)
        heading = _extract_card_heading(a)
        name = ""
        for im in a.find_all("img", alt=True):
            alt = (im.get("alt") or "").strip()
            if alt:
                name = alt
                break
        if not heading or heading == "—":
            heading = name or "—"
        condition = _extract_card_condition_secondary(a, heading, price)
        listed_h = _extract_listed_hours_from_element(a)
        rows.append(
            {
                "name": name or heading or "—",
                "title": heading or name or "—",
                "price": price,
                "condition": condition or "—",
                "url": full_url,
                "image_url": image_url,
                "listed_hours": _format_listed_hours_for_row(listed_h),
            }
        )

    return rows


def fetch_html_basic(url: str, timeout: float = 20.0) -> tuple[str | None, str | None]:
    req = urllib.request.Request(url, headers={"User-Agent": _DEFAULT_UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace"), None
    except urllib.error.HTTPError as e:
        return None, f"HTTP {e.code}: {e.reason}"
    except Exception as e:
        return None, f"{type(e).__name__}: {e}"


def fetch_html_httpx(url: str) -> tuple[str | None, str | None]:
    """进阶：httpx + 退避重试；部分站点会拦 httpx（403），由上层再 urllib 兜底。"""
    delays = (0.0, 0.8, 1.6)
    last_err: str | None = None
    for delay in delays:
        if delay:
            time.sleep(delay)
        try:
            r = httpx.get(
                url,
                timeout=30.0,
                follow_redirects=True,
                headers=_ADVANCED_HEADERS,
            )
            if r.status_code == 200:
                return r.text, None
            last_err = f"HTTP {r.status_code}"
        except httpx.HTTPError as e:
            last_err = f"{type(e).__name__}: {e}"
        except Exception as e:
            last_err = f"{type(e).__name__}: {e}"
    return None, last_err or "unknown error"


def scrape_playwright(url: str) -> tuple[list[dict[str, str]], str | None]:
    """浏览器渲染后取 HTML，再走与静态页相同的 extract_listings。"""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return (
            [],
            "browser 模式需: pip install playwright && playwright install chromium",
        )

    err: str | None = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                context = browser.new_context(
                    user_agent=_DEFAULT_UA,
                    locale="en-SG",
                    timezone_id="Asia/Singapore",
                )
                page = context.new_page()
                page.goto(url, wait_until="domcontentloaded", timeout=45000)
                try:
                    page.wait_for_selector("p[title^='S$']", timeout=20000)
                except Exception:
                    pass
                html = page.content()
                context.close()
            finally:
                browser.close()
    except Exception as e:
        return [], f"{type(e).__name__}: {e}"

    listings = extract_listings(html)
    return listings, err


def _clamp_quantity(n: int) -> int:
    return max(1, min(int(n), 200))


def _listing_api_shape(
    row: dict[str, str],
    ai_match_score: int | None = None,
    brand: str | None = None,
) -> dict[str, str | int | float | None]:
    """API payload for UI: image, price, condition, link, AI score, optional brand (no title)."""
    lh = _listed_hours_cell_from_row(row)
    return {
        "price": row.get("price", "—"),
        "condition": row.get("condition", "—"),
        "url": row.get("url", ""),
        "image_url": row.get("image_url", "") or "",
        "ai_match_score": ai_match_score,
        "brand": brand,
        "listed_age_hours": lh,
    }


def _normalize_brand_from_model(raw: object) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    s = " ".join(s.split())
    if len(s) > 64:
        s = s[:64].rstrip()
    return s or None


def _parse_price_numeric(raw: str) -> float | None:
    """Parse S$ amount for sorting; tolerates prefixes like \"From S$558\" in card text."""
    t = (raw or "").strip()
    m = _P_PRICE_IN_TEXT.search(t)
    if m:
        t = m.group(0)
    if not t.upper().startswith("S$"):
        return None
    t = t[2:].strip().replace(",", "")
    try:
        v = float(t)
    except ValueError:
        return None
    if not math.isfinite(v) or v < 0:
        return None
    return v


def _median_sorted(vals: list[float]) -> float | None:
    if not vals:
        return None
    s = sorted(vals)
    n = len(s)
    m = n // 2
    return s[m] if n % 2 else (s[m - 1] + s[m]) / 2


def _deepseek_batch_match_scores_and_brands(
    query: str, rows: list[dict[str, str]]
) -> tuple[list[int | None], list[str | None]]:
    """
    将用户搜索词 + 每条 title/price 送 DeepSeek，返回与 rows 等长的匹配分与品牌。
    品牌从标题中推断；无把握时 brand 为 None。未配置密钥或请求失败时分数与品牌均为 None。
    """
    n = len(rows)
    if n == 0:
        return [], []
    if not DEEPSEEK_API_KEY:
        return [None] * n, [None] * n

    nums: list[float] = []
    for r in rows:
        p = _parse_price_numeric(r.get("price", ""))
        if p is not None:
            nums.append(p)
    price_hint = ""
    if nums:
        lo, hi = min(nums), max(nums)
        med = _median_sorted(nums)
        if med is not None:
            price_hint = (
                f"本批有效价格（S$）：最低 {lo:.2f}，中位数 {med:.2f}，最高 {hi:.2f}。"
            )

    items: list[dict[str, str | int]] = []
    for i, r in enumerate(rows):
        title = (r.get("title") or r.get("name") or "—").strip()
        if len(title) > 240:
            title = title[:237] + "..."
        items.append({"i": i, "title": title, "price": r.get("price", "—")})

    user_prompt = f"""你是二手商品检索助手。用户搜索意图（关键词）：「{query}」

{price_hint}

请阅读下列商品（每条含编号 i、标题 title、价格 price）。判断每条是否与用户真正想买的商品**相关**，并结合价格是否相对合理，给出推荐程度分数。

重要规则：
- 若用户要找的是某类配件或单品（如显卡、镜头、耳机），而标题是整机、套装、或明显不同品类（例如用户搜「RTX5060」想买显卡，标题却是「RTX5060 电竞笔记本」），相关性必须打低分。
- 标题与用户意图高度一致时，分数应高。
- 价格：在判断为相关的前提下，若价格相对同批极端异常可略扣分；若完全不相关，价格因素次要。

为每条商品输出 0–100 的整数 score：100 表示非常匹配且值得推荐，0 表示完全不相关或货不对板。

同时根据每条 title 判断是否明示**主流消费品牌/厂商**（如 Apple、Samsung、Sony、Nike、Dyson）；若标题能明确识别则填写 brand（常用英文或官方拼写，简短）；若无法判断、无品牌、或仅为型号/品类词则 brand 设为空字符串 ""。

商品列表：
{json.dumps(items, ensure_ascii=False)}

必须只输出一个 JSON 对象，不要 markdown 代码块，不要其它说明文字。格式严格为：
{{"scores":[{{"i":0,"score":整数,"brand":"字符串或空"}},{{"i":1,"score":整数,"brand":""}},...]}}
要求 scores 数组长度恰好为 {n}，且每个整数 i 从 0 到 {n - 1} 各出现恰好一次，score 为 0–100 的整数；brand 为字符串。"""

    url = f"{DEEPSEEK_API_BASE}/v1/chat/completions"
    payload = {
        "model": DEEPSEEK_MODEL,
        "messages": [
            {
                "role": "system",
                "content": "你只输出合法 JSON 对象，顶层键为 scores，值为含 i、score、brand 的数组。",
            },
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
        "max_tokens": min(4000, 200 + n * 48),
    }
    headers = {
        "Authorization": f"Bearer {DEEPSEEK_API_KEY}",
        "Content-Type": "application/json",
    }
    try:
        with httpx.Client(timeout=120.0) as client:
            r = client.post(url, json=payload, headers=headers)
        if r.status_code != 200:
            return [None] * n, [None] * n
        data = r.json()
        content = (
            (data.get("choices") or [{}])[0]
            .get("message", {})
            .get("content", "")
            .strip()
        )
        if not content:
            return [None] * n, [None] * n
        if content.startswith("```"):
            lines = content.split("\n")
            inner = "\n".join(lines[1:])
            if inner.rstrip().endswith("```"):
                inner = inner.rstrip()[:-3]
            content = inner.strip()
        parsed = json.loads(content)
        arr = parsed.get("scores")
        if not isinstance(arr, list):
            return [None] * n, [None] * n
        out: list[int | None] = [None] * n
        out_brands: list[str | None] = [None] * n
        for item in arr:
            if not isinstance(item, dict):
                continue
            i = item.get("i")
            s = item.get("score")
            if isinstance(i, int) and 0 <= i < n:
                try:
                    sc = int(s)
                    out[i] = max(0, min(100, sc))
                except (TypeError, ValueError):
                    pass
                b = _normalize_brand_from_model(item.get("brand"))
                if b is not None:
                    out_brands[i] = b
        return out, out_brands
    except Exception:
        return [None] * n, [None] * n


def _apply_outlier_trim(listings: list[dict[str, str]], x: int) -> list[dict[str, str]]:
    """
    用户目标展示条数为 x（按价格从低到高）：

    - 有效条数 n >= need（need = x + ⌊0.1x⌋ + ⌊0.2x⌋）：在 cheapest need 条里去掉最便宜 ⌊0.1x⌋、
      最贵 ⌊0.2x⌋，保留至多 x 条（1.3x 去极值）。
    - n >= x 但 n < need：无法凑满扩池，不做去极值，直接取最便宜的 x 条。
    - n < x：不做去极值，有多少返回多少（全量按价升序）。
    """
    x = _clamp_quantity(x)
    low_drop = int(x * 0.1)
    high_drop = int(x * 0.2)
    need = x + low_drop + high_drop

    scored: list[tuple[float, dict[str, str]]] = []
    for row in listings:
        p = _parse_price_numeric(row.get("price", ""))
        if p is None:
            continue
        scored.append((p, row))

    if not scored:
        # Avoid returning zero rows when HTML had listings but price text was non-standard
        if not listings:
            return []
        return list(listings)[:x]

    scored.sort(key=lambda t: t[0])
    n = len(scored)
    rows = [r for _, r in scored]

    if n < x:
        return rows

    if n < need:
        return rows[:x]

    pool = rows[:need]
    ln = len(pool)
    if ln <= low_drop + high_drop:
        return rows[:x]

    return pool[low_drop : ln - high_drop][:x]


def _apply_quantity_limit(payload: dict, quantity: int, query: str) -> dict:
    x = _clamp_quantity(quantity)
    raw = list(payload.get("listings") or [])
    trimmed = _apply_outlier_trim(raw, x)
    scores, brands = _deepseek_batch_match_scores_and_brands(query, trimmed)
    clipped = [
        _listing_api_shape(
            r,
            scores[i] if i < len(scores) else None,
            brands[i] if i < len(brands) else None,
        )
        for i, r in enumerate(trimmed)
    ]
    payload["listings"] = clipped
    payload["prices"] = [r["price"] for r in clipped]
    payload["quantity_limit"] = x
    hrs_ok = [
        h
        for r in trimmed
        if (h := _listed_hours_cell_from_row(r)) is not None
    ]
    payload["avg_listed_hours"] = (
        sum(hrs_ok) / len(hrs_ok) if hrs_ok else None
    )
    return payload


def run_scrape(
    query: str,
    scrape_mode: ScrapeMode,
    quantity: int = 50,
) -> dict:
    url = carousell_search_url(query)

    if scrape_mode == "browser":
        listings, berr = scrape_playwright(url)
        prices = [x["price"] for x in listings]
        scrape_note: str | None = None
        if berr and not listings:
            scrape_note = berr
        elif not listings:
            scrape_note = "渲染完成但未解析到列表卡片（无价格块）。"
        return _apply_quantity_limit(
            {
                "site_payloads": [url],
                "prices": prices,
                "listings": listings,
                "scrape_note": scrape_note,
                "scrape_mode": scrape_mode,
            },
            quantity,
            query,
        )

    transport_note: str | None = None
    if scrape_mode == "basic":
        html, err = fetch_html_basic(url)
    else:
        html, h_err = fetch_html_httpx(url)
        if html is None:
            html, err = fetch_html_basic(url)
            if html is not None:
                err = None
                transport_note = f"httpx 不可用（{h_err}），已改用 urllib 拉取。"
        else:
            err = None

    listings: list[dict[str, str]] = []
    prices: list[str] = []
    scrape_note: str | None = None
    fallback_note = ""

    if html is not None:
        listings = extract_listings(html)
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

    return _apply_quantity_limit(
        {
            "site_payloads": [url],
            "prices": prices,
            "listings": listings,
            "scrape_note": scrape_note,
            "scrape_mode": scrape_mode,
        },
        quantity,
        query,
    )


# 兼容旧调用名
def main(query: str) -> dict:
    return run_scrape(query, "basic", 50)


app = FastAPI(title="React Workflow site links")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=r"http://(127\.0\.0\.1|localhost):\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/integrations/deepseek")
def deepseek_env_status():
    """查看 DeepSeek 环境是否已配置（不返回密钥）。"""
    return {
        "configured": bool(DEEPSEEK_API_KEY),
        "api_base": DEEPSEEK_API_BASE,
        "chat_completions_url": f"{DEEPSEEK_API_BASE}/v1/chat/completions",
        "default_model": DEEPSEEK_MODEL,
    }


@app.get("/integrations/database")
def database_status():
    """Postgres（如 Neon）是否已配置且可连通（不返回连接串）。"""
    return db_mod.healthcheck()


def _allowed_listing_image_host(host: str) -> bool:
    h = (host or "").lower()
    return (
        h.endswith(".karousell.com")
        or h == "karousell.com"
        or h.endswith(".carousell.sg")
        or h == "carousell.sg"
        or h.endswith(".carousell.com")
        or h == "carousell.com"
    )


@app.get("/proxy-listing-image")
def proxy_listing_image(url: str):
    """
    代拉 Carousell 图片：本地页面直连 CDN 常因 Referer/防盗链失败，
    后端带 carousell.sg Referer 再返回字节流。
    """
    if not url or len(url) > 4096:
        raise HTTPException(status_code=400, detail="bad url")
    try:
        p = urlparse(url)
        host = (p.hostname or "").lower()
        scheme = (p.scheme or "").lower()
    except Exception:
        raise HTTPException(status_code=400, detail="bad url")
    if scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="bad url")
    if not _allowed_listing_image_host(host):
        raise HTTPException(status_code=400, detail="host not allowed")
    try:
        r = httpx.get(
            url,
            timeout=25.0,
            follow_redirects=True,
            headers={
                "User-Agent": _DEFAULT_UA,
                "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
                "Referer": "https://www.carousell.sg/",
            },
        )
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="fetch failed")
    if r.status_code != 200:
        raise HTTPException(
            status_code=502, detail=f"upstream status {r.status_code}"
        )
    ct = (r.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
    if not ct.startswith("image/"):
        ct = "image/jpeg"
    return Response(content=r.content, media_type=ct)


class SitePayloadsBody(BaseModel):
    query: str
    scrape_mode: ScrapeMode = Field(default="basic")
    quantity: int = Field(default=30, ge=1, le=200)

    @field_validator("query")
    @classmethod
    def strip_query(cls, v: str) -> str:
        return v.strip()


@app.post("/site-payloads")
def site_payloads(body: SitePayloadsBody):
    if not body.query:
        raise HTTPException(status_code=400, detail="query is empty")
    return run_scrape(body.query, body.scrape_mode, body.quantity)
