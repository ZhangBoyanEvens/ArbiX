from __future__ import annotations

import math
import re
from collections.abc import Callable
from urllib.parse import quote

from bs4 import BeautifulSoup

_P_PRICE_TITLE = re.compile(
    r'<p\b[^>]*\btitle=["\'](S\$[\d,]+(?:\.\d+)?)["\']',
    re.IGNORECASE,
)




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


def _pick_card_cover_image(card) -> str:
    """Pick main listing photo; skip Karousell badges / tiny icons."""
    fallback = ""
    for img in card.find_all("img", src=True):
        src = (img.get("src") or "").strip()
        if not src or src.startswith("data:"):
            continue
        if "media.karousell.com" not in src:
            continue
        if "/components/" in src or "/build/" in src:
            continue
        style = (img.get("style") or "").replace(" ", "").lower()
        if "height:18px" in style or "height:16px" in style:
            continue
        if img.get("aria-hidden") == "true" and "height:18px" in style:
            continue
        absu = _abs_media_url(src)
        if not absu:
            continue
        if (
            "/cgproduct/" in src
            or "/media/photos/" in src
            or "image_thumbnail" in src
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



def listed_hours_cell_from_row(row: dict[str, str]) -> float | None:
    """Public wrapper for postprocess pipeline."""
    return _listed_hours_cell_from_row(row)

