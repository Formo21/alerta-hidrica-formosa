"""
OSRM Street-Level Safe Evacuation Routing + DEM / Cut-Road Hazard Segmentation (v3.4.3).
Evaluates every vertex of the OSRM driving route to the nearest safe high-ground point
against the calibrated IGN DEM and active citizen `corte_camino` reports.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

from app.elevation import MultiRegionElevationEngine, _haversine_km


def split_route_by_hazard(
    coords_lonlat: List[List[float]],
    sample_esc: Callable[[float, float], Optional[float]],
    live_level: float,
    avoid_reports: List[Dict[str, float]],
) -> Dict[str, Any]:
    if len(coords_lonlat) < 2:
        return {"segments": [], "flooded_pct": 0.0, "near_cut_count": 0, "min_elevation_m": None}

    statuses: List[str] = []
    min_elev: Optional[float] = None
    flooded_samples = 0
    matched_cuts = set()

    for pt in coords_lonlat:
        lon, lat = float(pt[0]), float(pt[1])
        e = sample_esc(lat, lon)
        if e is not None and (min_elev is None or e < min_elev):
            min_elev = e
        is_near_cut = False
        for j, rep in enumerate(avoid_reports):
            if _haversine_km(lat, lon, rep["lat"], rep["lon"]) <= 0.25:
                is_near_cut = True
                matched_cuts.add(j)
        if is_near_cut:
            statuses.append("cut_warning")
            flooded_samples += 1
        elif e is not None and e < live_level:
            statuses.append("flooded")
            flooded_samples += 1
        else:
            statuses.append("safe")

    sev = {"safe": 0, "flooded": 1, "cut_warning": 2}
    segments: List[Dict[str, Any]] = []
    for i in range(1, len(coords_lonlat)):
        p1 = [float(coords_lonlat[i - 1][1]), float(coords_lonlat[i - 1][0])]
        p2 = [float(coords_lonlat[i][1]), float(coords_lonlat[i][0])]
        st = statuses[i - 1] if sev[statuses[i - 1]] >= sev[statuses[i]] else statuses[i]
        if segments and segments[-1]["status"] == st:
            segments[-1]["coords"].append(p2)
        else:
            segments.append({"status": st, "coords": [p1, p2]})

    return {
        "segments": segments,
        "flooded_pct": round(flooded_samples / len(coords_lonlat) * 100.0, 1),
        "near_cut_count": len(matched_cuts),
        "min_elevation_m": round(min_elev, 2) if min_elev is not None else None,
    }


async def compute_safe_road_route(
    *,
    lat: float,
    lon: float,
    live_level: float,
    elev_engine: MultiRegionElevationEngine,
    acopio_centers: List[Dict[str, Any]],
    avoid_reports: List[Dict[str, float]],
) -> Dict[str, Any]:
    base = elev_engine.find_nearest_safe(lat, lon, acopio_centers)
    if not base.get("found") or not base.get("safe_point"):
        return base

    reg = elev_engine.get_region(base["region"])
    dest_lat = base["safe_point"]["lat"]
    dest_lon = base["safe_point"]["lon"]

    road_ok = False
    road_dist_km: Optional[float] = None
    drive_min: Optional[int] = None
    segments: List[Dict[str, Any]] = []
    flooded_pct = 0.0
    near_cut_count = 0
    min_elev: Optional[float] = None

    try:
        url = (
            f"https://router.project-osrm.org/route/v1/driving/"
            f"{lon:.6f},{lat:.6f};{dest_lon:.6f},{dest_lat:.6f}"
            f"?overview=full&geometries=geojson"
        )
        async with httpx.AsyncClient(
            timeout=7.0,
            headers={"User-Agent": "AlertaHidricaFormosa/3.4 (Independent Scientific Civic Monitor)"},
        ) as client:
            r = await client.get(url)
            if r.status_code == 200:
                j = r.json()
                routes = j.get("routes") or []
                if routes:
                    route = routes[0]
                    coords = (route.get("geometry") or {}).get("coordinates")
                    if isinstance(coords, list) and len(coords) >= 2:
                        road_ok = True
                        road_dist_km = round(float(route.get("distance", 0.0)) / 1000.0, 2)
                        drive_min = max(1, int(round(float(route.get("duration", 60.0)) / 60.0)))
                        split = split_route_by_hazard(coords, reg.sample_esc, live_level, avoid_reports)
                        segments = split["segments"]
                        flooded_pct = split["flooded_pct"]
                        near_cut_count = split["near_cut_count"]
                        min_elev = split["min_elevation_m"]
    except Exception:
        road_ok = False

    if not road_ok:
        warning = "No se pudo consultar el trazado vial en vivo; se muestra línea directa orientativa."
    elif near_cut_count > 0:
        warning = f"⚠️ Atención: la ruta pasa cerca de {near_cut_count} tramo(s) reportado(s) como cortado(s). Evaluá desvíos y no cruces agua en movimiento."
    elif flooded_pct > 0:
        warning = f"⚠️ Atención: el {flooded_pct}% del trazado atraviesa cotas por debajo del río actual ({live_level:.2f} m). Si hay defensa intacta, verificá transitabilidad."
    else:
        warning = "✅ El trazado vial hacia la zona alta se mantiene por encima del nivel actual del río."

    return {
        **base,
        "road_route": {
            "available": road_ok,
            "distance_km": road_dist_km if road_dist_km is not None else base["safe_point"]["distancia_km"],
            "driving_min": drive_min,
            "flooded_pct": flooded_pct,
            "near_cut_reports": near_cut_count,
            "min_elevation_m": min_elev,
            "warning": warning,
            "segments": segments,
        },
    }
