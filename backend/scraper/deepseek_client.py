from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass

import httpx

from scraper.parsing import listed_hours_cell_from_row
from scraper import runtime_log


@dataclass(frozen=True)
class DeepseekConfig:
    api_key: str
    api_base: str
    model: str

    @classmethod
    def from_env(cls) -> DeepseekConfig:
        return cls(
            api_key=(os.getenv("DEEPSEEK_API_KEY") or "").strip(),
            api_base=(
                os.getenv("DEEPSEEK_API_BASE") or "https://api.deepseek.com"
            )
            .strip()
            .rstrip("/"),
            model=(os.getenv("DEEPSEEK_MODEL") or "deepseek-chat").strip(),
        )


def _parse_price_numeric(raw: str) -> float | None:
    import re

    _P_PRICE_IN_TEXT = re.compile(r"S\$[\d,]+(?:\.\d+)?")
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


def _usage_from_response(data: object) -> dict[str, int] | None:
    if not isinstance(data, dict):
        return None
    raw = data.get("usage")
    if not isinstance(raw, dict):
        return None
    out: dict[str, int] = {}
    for key in ("prompt_tokens", "completion_tokens", "total_tokens"):
        v = raw.get(key)
        if isinstance(v, int) and v >= 0:
            out[key] = v
    return out or None


async def deepseek_batch_match_scores_and_brands(
    client: httpx.AsyncClient,
    cfg: DeepseekConfig,
    query: str,
    rows: list[dict[str, str]],
) -> tuple[list[int | None], list[str | None], dict[str, int] | None]:
    n = len(rows)
    if n == 0:
        return [], [], None
    if not cfg.api_key:
        return [None] * n, [None] * n, None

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

    url = f"{cfg.api_base}/v1/chat/completions"
    payload = {
        "model": cfg.model,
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
        "Authorization": f"Bearer {cfg.api_key}",
        "Content-Type": "application/json",
    }
    try:
        r = await client.post(url, json=payload, headers=headers, timeout=120.0)
        if r.status_code != 200:
            return [None] * n, [None] * n, None
        data = r.json()
        usage = _usage_from_response(data)
        content = (
            (data.get("choices") or [{}])[0]
            .get("message", {})
            .get("content", "")
            .strip()
        )
        if not content:
            return [None] * n, [None] * n, usage
        if content.startswith("```"):
            lines = content.split("\n")
            inner = "\n".join(lines[1:])
            if inner.rstrip().endswith("```"):
                inner = inner.rstrip()[:-3]
            content = inner.strip()
        parsed = json.loads(content)
        arr = parsed.get("scores")
        if not isinstance(arr, list):
            return [None] * n, [None] * n, usage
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
        return out, out_brands, usage
    except Exception:
        return [None] * n, [None] * n, None


def listing_api_shape(
    row: dict[str, str],
    ai_match_score: int | None = None,
    brand: str | None = None,
) -> dict[str, str | int | float | None]:
    lh = listed_hours_cell_from_row(row)
    return {
        "price": row.get("price", "—"),
        "condition": row.get("condition", "—"),
        "url": row.get("url", ""),
        "image_url": row.get("image_url", "") or "",
        "ai_match_score": ai_match_score,
        "brand": brand,
        "listed_age_hours": lh,
    }


def clamp_quantity(n: int) -> int:
    return max(1, min(int(n), 200))


def apply_outlier_trim(listings: list[dict[str, str]], x: int) -> list[dict[str, str]]:
    x = clamp_quantity(x)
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


async def apply_quantity_limit_async(
    payload: dict,
    quantity: int,
    query: str,
    deepseek: httpx.AsyncClient,
    cfg: DeepseekConfig,
    *,
    job_id: str = "",
    task_label: str | None = None,
) -> dict:
    x = clamp_quantity(quantity)
    raw = list(payload.get("listings") or [])
    trimmed = apply_outlier_trim(raw, x)
    if job_id:
        if not cfg.api_key:
            await runtime_log.append(
                job_id,
                task_label,
                "AI分析",
                f"未配置 DEEPSEEK_API_KEY，跳过远程打分；保留截断后 {len(trimmed)} 条 listing。",
            )
        else:
            await runtime_log.append(
                job_id,
                task_label,
                "AI分析",
                f"对 {len(trimmed)} 条 listing 调用 DeepSeek 打分（上限 {x}）…",
            )
    scores, brands, usage = await deepseek_batch_match_scores_and_brands(
        deepseek, cfg, query, trimmed
    )
    if job_id and cfg.api_key:
        if usage is not None:
            await runtime_log.append(
                job_id,
                task_label,
                "AI分析",
                f"DeepSeek 返回完成，token 用量: {usage}",
            )
        else:
            await runtime_log.append(
                job_id,
                task_label,
                "AI分析",
                "DeepSeek 调用结束（响应中无 token 统计）。",
            )
    if usage:
        payload["ai_token_usage"] = usage
    clipped = [
        listing_api_shape(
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
        if (h := listed_hours_cell_from_row(r)) is not None
    ]
    payload["avg_listed_hours"] = (
        sum(hrs_ok) / len(hrs_ok) if hrs_ok else None
    )
    return payload
