"""Price monitoring snapshots for analytics charts.

Each successful task scrape within the configured price range produces one
daily snapshot (median / average / listing volume). Analytics reads these
points for the Performance over time chart.
"""

from __future__ import annotations

import math
import re
from datetime import date
from typing import Any, Literal

from sqlalchemy import text
from sqlalchemy.engine import Engine

from user_auth import get_auth_engine

MetricKind = Literal["median", "average", "volume"]

_PRICE_RE = re.compile(r"S\$[\d,]+(?:\.\d+)?", re.IGNORECASE)

_METRIC_COLUMN = {
    "median": "median_price",
    "average": "average_price",
    "volume": "listing_volume",
}

_METRIC_LABEL = {
    "median": "Median price",
    "average": "Average price",
    "volume": "Listing volume",
}


def init_price_monitoring_db() -> bool:
    eng = get_auth_engine()
    if eng is None:
        return False
    ddl = """
    ALTER TABLE t ADD COLUMN IF NOT EXISTS price_min NUMERIC;
    ALTER TABLE t ADD COLUMN IF NOT EXISTS price_max NUMERIC;
    ALTER TABLE t ADD COLUMN IF NOT EXISTS scrape_interval VARCHAR(8);

    CREATE TABLE IF NOT EXISTS price_snapshots (
      id SERIAL PRIMARY KEY,
      task_id VARCHAR(36) NOT NULL REFERENCES t(id) ON DELETE CASCADE,
      uid INTEGER NOT NULL REFERENCES u(i) ON DELETE CASCADE,
      sampled_on DATE NOT NULL,
      median_price NUMERIC,
      average_price NUMERIC,
      listing_volume INTEGER NOT NULL DEFAULT 0,
      listing_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (task_id, sampled_on)
    );
    CREATE INDEX IF NOT EXISTS price_snapshots_task_day
      ON price_snapshots (task_id, sampled_on);
    """
    with eng.begin() as conn:
        conn.execute(text(ddl))
    return True


def parse_price_numeric(raw: object) -> float | None:
    t = str(raw or "").strip()
    m = _PRICE_RE.search(t)
    if m:
        t = m.group(0)
    if not t.upper().startswith("S$"):
        return None
    try:
        v = float(t[2:].strip().replace(",", ""))
    except ValueError:
        return None
    if not math.isfinite(v) or v < 0:
        return None
    return v


def optional_price_bound(raw: object) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v) or v < 0:
        return None
    return v


def _ai_match_score(raw: object) -> float | None:
    if raw is None:
        return None
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v) or v <= 0:
        return None
    return v


def aggregate_listing_prices(
    listings: list[dict[str, Any]] | None,
    *,
    price_min: float | None = None,
    price_max: float | None = None,
    use_ai_weights: bool = False,
) -> dict[str, float | int | None]:
    """Filter listings to the monitored range and compute chart metrics.

    Median is always unweighted. Average uses AI match scores as weights when
    ``use_ai_weights`` is True (Σ price×score / Σ score); otherwise arithmetic
    mean. Weighted mode skips rows without a positive ``ai_match_score``.
    """
    nums: list[float] = []
    weighted: list[tuple[float, float]] = []
    total = 0
    for row in listings or []:
        total += 1
        price = parse_price_numeric(row.get("price"))
        if price is None:
            continue
        if price_min is not None and price < price_min:
            continue
        if price_max is not None and price > price_max:
            continue
        nums.append(price)
        if use_ai_weights:
            score = _ai_match_score(row.get("ai_match_score"))
            if score is not None:
                weighted.append((price, score))

    if not nums:
        return {
            "median_price": None,
            "average_price": None,
            "listing_volume": 0,
            "listing_count": total,
        }

    nums.sort()
    n = len(nums)
    mid = n // 2
    median = nums[mid] if n % 2 else (nums[mid - 1] + nums[mid]) / 2

    if use_ai_weights and weighted:
        weight_sum = sum(w for _, w in weighted)
        average = sum(p * w for p, w in weighted) / weight_sum
    else:
        average = sum(nums) / n

    return {
        "median_price": round(median, 2),
        "average_price": round(average, 2),
        "listing_volume": n,
        "listing_count": total,
    }


def record_price_snapshot(
    eng: Engine,
    *,
    task_id: str,
    uid: int,
    listings: list[dict[str, Any]] | None,
    price_min: float | None = None,
    price_max: float | None = None,
    use_ai_weights: bool = False,
    sampled_on: date | None = None,
) -> dict[str, Any] | None:
    """Upsert one daily snapshot after a scrape completes."""
    day = sampled_on or date.today()
    stats = aggregate_listing_prices(
        listings,
        price_min=price_min,
        price_max=price_max,
        use_ai_weights=use_ai_weights,
    )
    with eng.begin() as conn:
        conn.execute(
            text(
                """
                INSERT INTO price_snapshots (
                  task_id, uid, sampled_on,
                  median_price, average_price, listing_volume, listing_count
                ) VALUES (
                  :task_id, :uid, :sampled_on,
                  :median_price, :average_price, :listing_volume, :listing_count
                )
                ON CONFLICT (task_id, sampled_on) DO UPDATE SET
                  median_price = EXCLUDED.median_price,
                  average_price = EXCLUDED.average_price,
                  listing_volume = EXCLUDED.listing_volume,
                  listing_count = EXCLUDED.listing_count,
                  created_at = now()
                """
            ),
            {
                "task_id": task_id,
                "uid": uid,
                "sampled_on": day,
                "median_price": stats["median_price"],
                "average_price": stats["average_price"],
                "listing_volume": stats["listing_volume"],
                "listing_count": stats["listing_count"],
            },
        )
    return {"sampled_on": day.isoformat(), **stats}


def fetch_price_series(
    eng: Engine,
    *,
    task_id: str,
    uid: int | None = None,
    start: date,
    end: date,
    metric: MetricKind = "median",
) -> list[dict[str, Any]]:
    """Daily points for the Performance chart (only days with snapshots)."""
    if start > end:
        start, end = end, start
    column = _METRIC_COLUMN[metric]
    uid_clause = "AND uid = :uid" if uid is not None else ""
    with eng.connect() as conn:
        rows = conn.execute(
            text(
                f"""
                SELECT sampled_on, {column} AS value
                FROM price_snapshots
                WHERE task_id = :task_id
                  {uid_clause}
                  AND sampled_on >= :start
                  AND sampled_on <= :end
                  AND {column} IS NOT NULL
                ORDER BY sampled_on ASC
                """
            ),
            {
                "task_id": task_id,
                "uid": uid,
                "start": start,
                "end": end,
            },
        ).fetchall()

    out: list[dict[str, Any]] = []
    for row in rows:
        value = row.value
        if value is None:
            continue
        y = float(value) if metric != "volume" else int(value)
        out.append({"x": row.sampled_on.isoformat(), "y": y})
    return out


def _period_change_pct(start_val: float, end_val: float) -> float:
    if start_val == 0:
        return 0.0 if end_val == 0 else 100.0
    return round((end_val - start_val) / start_val * 100, 1)


def _trend_item(
    metric_id: MetricKind,
    start_val: float | int | None,
    end_val: float | int | None,
) -> dict[str, Any]:
    start = float(start_val) if start_val is not None else None
    end = float(end_val) if end_val is not None else None
    change: float | None = None
    if start is not None and end is not None and start != end:
        change = _period_change_pct(start, end)
    return {
        "id": metric_id,
        "label": _METRIC_LABEL[metric_id],
        "start": start,
        "end": end,
        "changePct": change,
    }


def fetch_snapshot_rows(
    eng: Engine,
    *,
    task_id: str,
    uid: int | None,
    start: date,
    end: date,
) -> list[Any]:
    if start > end:
        start, end = end, start
    uid_clause = "AND uid = :uid" if uid is not None else ""
    with eng.connect() as conn:
        return conn.execute(
            text(
                f"""
                SELECT sampled_on, median_price, average_price, listing_volume
                FROM price_snapshots
                WHERE task_id = :task_id
                  {uid_clause}
                  AND sampled_on >= :start
                  AND sampled_on <= :end
                ORDER BY sampled_on ASC
                """
            ),
            {"task_id": task_id, "uid": uid, "start": start, "end": end},
        ).fetchall()


def price_trends_payload(
    eng: Engine | None,
    *,
    task_id: str,
    uid: int | None,
    start: date,
    end: date,
) -> list[dict[str, Any]]:
    """Period start → end change % for median, average, and volume."""
    if eng is None:
        return []
    rows = fetch_snapshot_rows(
        eng, task_id=task_id, uid=uid, start=start, end=end
    )
    if len(rows) < 1:
        return []
    if len(rows) == 1:
        only = rows[0]
        return [
            _trend_item("median", only.median_price, only.median_price),
            _trend_item("average", only.average_price, only.average_price),
            _trend_item("volume", only.listing_volume, only.listing_volume),
        ]
    head, tail = rows[0], rows[-1]
    return [
        _trend_item("median", head.median_price, tail.median_price),
        _trend_item("average", head.average_price, tail.average_price),
        _trend_item("volume", head.listing_volume, tail.listing_volume),
    ]


def price_trends_from_series(
    median: list[dict[str, Any]],
    average: list[dict[str, Any]],
    volume: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Derive head/tail trends from chart point arrays (placeholder fallback)."""
    def ends(points: list[dict[str, Any]]) -> tuple[float | None, float | None]:
        if not points:
            return None, None
        return points[0]["y"], points[-1]["y"]

    m0, m1 = ends(median)
    a0, a1 = ends(average)
    v0, v1 = ends(volume)
    return [
        _trend_item("median", m0, m1),
        _trend_item("average", a0, a1),
        _trend_item("volume", v0, v1),
    ]


def performance_series_payload(
    eng: Engine | None,
    *,
    task_id: str,
    uid: int | None,
    start: date,
    end: date,
    metric: MetricKind = "median",
) -> list[dict[str, Any]]:
    """Build LineChart series; empty list when no DB or no snapshots yet."""
    if eng is None:
        return []
    points = fetch_price_series(
        eng, task_id=task_id, uid=uid, start=start, end=end, metric=metric
    )
    if not points:
        return []
    return [
        {
            "id": metric,
            "label": _METRIC_LABEL[metric],
            "fill": True,
            "data": points,
        }
    ]


def price_summary_payload(
    price_trends: list[dict[str, Any]],
) -> dict[str, dict[str, float | None]]:
    """Headline cards: period-end price + start→end change %."""
    by_id = {str(item.get("id")): item for item in price_trends}

    def card(metric: MetricKind) -> dict[str, float | None]:
        row = by_id.get(metric, {})
        end = row.get("end")
        change = row.get("changePct")
        value = round(float(end), 2) if end is not None else None
        delta = float(change) if change is not None else None
        return {"value": value, "delta": delta}

    return {
        "median": card("median"),
        "average": card("average"),
    }
