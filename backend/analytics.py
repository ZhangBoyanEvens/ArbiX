"""Analytics dashboard API — price snapshots + placeholder fallbacks."""

from __future__ import annotations

import hashlib
import math
from datetime import date, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Query

from price_monitoring import (
    MetricKind,
    performance_series_payload,
    price_summary_payload,
    price_trends_from_series,
    price_trends_payload,
)
from user_auth import get_auth_engine

router = APIRouter(prefix="/analytics", tags=["analytics"])

_COUNTRY_SEED = [
    ("in", "India"),
    ("cn", "China"),
    ("gb", "United Kingdom"),
    ("au", "Australia"),
    ("de", "Germany"),
    ("jp", "Japan"),
    ("fr", "France"),
    ("sa", "Saudi Arabia"),
    ("za", "South Africa"),
    ("kr", "South Korea"),
    ("id", "Indonesia"),
    ("ae", "United Arab Emirates"),
    ("eg", "Egypt"),
    ("tr", "Turkey"),
    ("ru", "Russia"),
]


def _seed(*parts: str) -> int:
    digest = hashlib.sha256("|".join(parts).encode()).hexdigest()
    return int(digest[:8], 16)


def _pct_delta(seed: int, slot: int, scale: float = 40.0) -> float:
    raw = ((seed >> (slot * 4)) & 0xF) / 15
    return round((raw - 0.55) * scale, 1)


MAX_CHART_DAYS = 90


def _format_axis_label(d: date) -> str:
    return d.isoformat()


def _daily_axis(start: date, end: date) -> list[date]:
    if start > end:
        start, end = end, start
    span = (end - start).days + 1
    if span > MAX_CHART_DAYS:
        start = end - timedelta(days=MAX_CHART_DAYS - 1)
    out: list[date] = []
    cursor = start
    while cursor <= end:
        out.append(cursor)
        cursor += timedelta(days=1)
    return out


def _series_points(
    seed: int,
    start: date,
    end: date,
    labels: list[str],
    base: float,
    spread: float,
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for i, label in enumerate(labels):
        t = i / max(1, len(labels) - 1)
        wave = ((seed >> (i % 8)) & 0xFF) / 255
        y = base + spread * t + (wave - 0.5) * spread * 0.35
        out.append({"x": label, "y": max(0, round(y))})
    return out


def _daily_series_points(
    seed: int,
    start: date,
    end: date,
    base: float,
    spread: float,
    phase: float = 0.0,
) -> list[dict[str, Any]]:
    axis = _daily_axis(start, end)
    total = len(axis)
    out: list[dict[str, Any]] = []
    for i, day in enumerate(axis):
        t = i / max(1, total - 1)
        micro = ((seed >> (i % 12)) & 0xFF) / 255
        wave_a = math.sin((t * math.pi * 2.6) + phase + seed * 0.0007)
        wave_b = math.sin((t * math.pi * 5.4) + phase * 1.3) * 0.42
        wave_c = math.sin((t * math.pi * 11.0) + phase * 0.5) * 0.18
        ripple = (micro - 0.5) * 0.22
        y = base + spread * t + spread * (wave_a * 0.34 + wave_b + wave_c + ripple)
        out.append({"x": _format_axis_label(day), "y": max(0, round(y, 1))})
    return out


@router.get("/dashboard")
def analytics_dashboard(
    task_id: str | None = Query(default=None),
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    countries: str | None = Query(default=None, description="Comma-separated ISO codes"),
    metric: MetricKind = Query(default="median"),
) -> dict[str, Any]:
    today = date.today()
    start_d = start or today.replace(day=max(1, today.day - 7))
    end_d = end or today
    if start_d > end_d:
        start_d, end_d = end_d, start_d

    task_key = task_id or "default"
    use_demo_data = task_id is None
    seed = _seed(task_key, start_d.isoformat(), end_d.isoformat(), countries or "")

    countries_filter = {c.strip().lower() for c in (countries or "").split(",") if c.strip()}

    country_rows: list[dict[str, Any]] = []
    for idx, (iso, name) in enumerate(_COUNTRY_SEED):
        if countries_filter and iso not in countries_filter:
            continue
        value = 400 + ((seed >> (idx * 3)) & 0x7FF) + idx * 97
        country_rows.append(
            {
                "id": iso,
                "name": name,
                "value": value,
                "delta": _pct_delta(seed, idx + 3),
            }
        )
    country_rows.sort(key=lambda row: row["value"], reverse=True)

    eng = get_auth_engine()
    performance_series = performance_series_payload(
        eng,
        task_id=task_key,
        uid=None,
        start=start_d,
        end=end_d,
        metric=metric,
    )
    price_base = 180 + (seed % 120)
    price_spread = 90 + (seed % 80)
    placeholder_median = _daily_series_points(
        seed, start_d, end_d, price_base, price_spread, phase=0.0
    )
    placeholder_average = _daily_series_points(
        seed, start_d, end_d, price_base + 40, price_spread, phase=0.35
    )
    placeholder_volume = _daily_series_points(
        seed, start_d, end_d, 18, 12, phase=0.0
    )

    if not performance_series and use_demo_data:
        if metric == "volume":
            performance_series = [
                {
                    "id": "volume",
                    "label": "Listing volume",
                    "fill": True,
                    "data": placeholder_volume,
                }
            ]
        elif metric == "average":
            performance_series = [
                {
                    "id": "average",
                    "label": "Average price",
                    "fill": True,
                    "data": placeholder_average,
                }
            ]
        else:
            performance_series = [
                {
                    "id": "median",
                    "label": "Median price",
                    "fill": True,
                    "data": placeholder_median,
                }
            ]

    price_trends = price_trends_payload(
        eng,
        task_id=task_key,
        uid=None,
        start=start_d,
        end=end_d,
    )
    if not price_trends and use_demo_data:
        price_trends = price_trends_from_series(
            placeholder_median,
            placeholder_average,
            placeholder_volume,
        )

    price_summary = price_summary_payload(price_trends)

    return {
        "metrics": {
            "medianPrice": price_summary["median"],
            "averagePrice": price_summary["average"],
        },
        "performanceSeries": performance_series,
        "keywordSeries": [
            {
                "id": "top3",
                "label": "1st page — Top 3",
                "fill": True,
                "data": _daily_series_points(seed, start_d, end_d, 640, 180, phase=0.2),
            },
            {
                "id": "top10",
                "label": "1st page — Top 10",
                "fill": True,
                "data": _daily_series_points(seed, start_d, end_d, 1800, 260, phase=0.4),
            },
            {
                "id": "top20",
                "label": "2nd page — Top 20",
                "dashed": True,
                "data": _daily_series_points(seed, start_d, end_d, 2200, 210, phase=0.9),
            },
        ],
        "deviceSlices": [
            {"id": "desktop", "label": "Desktop", "value": 1500 + (seed % 600)},
            {"id": "mobile", "label": "Mobile", "value": 120 + (seed % 180)},
            {"id": "tablet", "label": "Tablet", "value": 3 + (seed % 12)},
        ],
        "keywordSummaries": [
            {
                "label": "Top 3",
                "value": 640 + (seed % 220),
                "delta": _pct_delta(seed, 6, 45),
            },
            {
                "label": "Top 10",
                "value": 1800 + (seed % 700),
                "delta": _pct_delta(seed, 7, 30),
            },
            {
                "label": "Top 20",
                "value": 2200 + (seed % 500),
                "delta": _pct_delta(seed, 8, 25),
            },
        ],
        "deviceSummaries": [
            {
                "label": "Desktop",
                "value": 1500 + (seed % 600),
                "delta": _pct_delta(seed, 9, 40),
                "icon": "desktop",
            },
            {
                "label": "Mobile",
                "value": 120 + (seed % 180),
                "delta": _pct_delta(seed, 10, 45),
                "icon": "mobile",
            },
            {
                "label": "Tablet",
                "value": 3 + (seed % 12),
                "delta": _pct_delta(seed, 11, 35),
                "icon": "tablet",
            },
        ],
        "countries": country_rows,
    }
