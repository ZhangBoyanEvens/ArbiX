"""Download Natural Earth countries and keep eastern-hemisphere features."""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/"
    "geojson/ne_110m_admin_0_countries.geojson"
)
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "geo" / "eastern-countries.geojson"


def iter_coords(geometry: dict):
    gtype = geometry.get("type")
    coords = geometry.get("coordinates")
    if not coords:
        return
    if gtype == "Polygon":
        for ring in coords:
            for lon, lat in ring:
                yield lon, lat
    elif gtype == "MultiPolygon":
        for poly in coords:
            for ring in poly:
                for lon, lat in ring:
                    yield lon, lat


def max_longitude(geometry: dict) -> float:
    return max(lon for lon, _ in iter_coords(geometry))


def main() -> None:
    with urllib.request.urlopen(URL, timeout=60) as resp:
        data = json.load(resp)

    features = []
    for feature in data.get("features", []):
        props = feature.get("properties") or {}
        iso = str(props.get("ISO_A2") or "").strip().lower()
        if not iso or iso == "-99":
            continue
        geom = feature.get("geometry")
        if not geom:
            continue
        if max_longitude(geom) <= 0:
            continue
        continent = str(props.get("CONTINENT") or "").strip()
        if continent == "Africa":
            continue
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": iso,
                    "name": props.get("ADMIN") or props.get("NAME") or iso.upper(),
                },
                "geometry": geom,
            }
        )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {len(features)} features to {OUT}")


if __name__ == "__main__":
    main()
