"""
Alerta Hídrica Formosa v2.0 — Real-Time Civic & Scientific Hydrological Web Platform.
Lead Author: Gabriel Oscar Casco <omegavirtualmachine@gmail.com>
Independent Scientific Researcher, Formosa, Argentina.
"""

from contextlib import asynccontextmanager
import csv
import io
import os
from typing import Optional

from fastapi import FastAPI, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from app.civic_data import (
    ACOPIO_AND_AID_CENTERS,
    DONATION_PRIORITIES,
    EMERGENCY_CONTACTS,
    QUICK_LOCATIONS,
    SAFETY_PROTOCOLS,
    VERIFIED_APIS_DIRECTORY,
)
from app.elevation import DATA_DIR, MultiRegionElevationEngine
from app.live_data import LiveTelemetryService

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "static")

elev_engine = MultiRegionElevationEngine()
live_service = LiveTelemetryService()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pre-warm live telemetry asynchronously in background on boot (zero blocking!)
    live_service.trigger_background_refresh()
    yield


app = FastAPI(
    title="Alerta Hídrica Formosa v2.0 — Plataforma Cívica y Científica en Tiempo Real",
    description=(
        "Monitor hidrológico, cartográfico y meteorológico multi-región en tiempo real para "
        "Formosa Capital (Mojón de Fierro → Virgen del Carmen, Lote Rural 222 y Pueblo de Dios) "
        "y Clorinda / Puerto Pilcomayo. Con conectividad hidráulica real, calibración IGN (MAD 0,23 m), "
        "Sentinel-1C SAR 10 m, PNA, INA, RENABAP y Open-Meteo/GloFAS."
    ),
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.api_route("/api/health", methods=["GET", "HEAD"])
async def health():
    return {
        "status": "ok",
        "service": "alerta-hidrica-formosa",
        "version": "2.0.0",
        "regions": list(elev_engine.regions.keys()),
    }


@app.get("/api/regions")
async def get_regions():
    return elev_engine.get_regions_metadata()


@app.get("/api/live/all")
async def get_live_all(refresh: bool = Query(False, description="Forzar actualización en vivo esperando a las APIs")):
    return await live_service.get_all(force_refresh=refresh)


@app.get("/api/point")
async def query_point(
    lat: float = Query(..., description="Latitud decimal (ej. -26.2525)"),
    lon: float = Query(..., description="Longitud decimal (ej. -58.2550)"),
    level: Optional[float] = Query(None, description="Nivel simulado opcional (m)"),
):
    live = await live_service.get_all()
    return elev_engine.query_point(
        lat,
        lon,
        live_levels=live["live_levels_by_region"],
        forecast_peaks=live["forecast_peaks_by_region"],
        override_level=level,
    )


@app.get("/api/profile")
async def query_profile(
    lat1: float = Query(...),
    lon1: float = Query(...),
    lat2: float = Query(...),
    lon2: float = Query(...),
    region: str = Query("formosa"),
    steps: int = Query(100, ge=20, le=250),
):
    live = await live_service.get_all()
    prof = elev_engine.compute_profile(region, lat1, lon1, lat2, lon2, steps=steps)
    rid = prof["region"]
    prof["live_level_m"] = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    prof["forecast_peak_m"] = live["forecast_peaks_by_region"].get(rid, prof["live_level_m"])
    return prof


@app.get("/api/overlay/aptitud.png")
async def overlay_aptitud(region: str = Query("formosa")):
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(region, live["puerto_formosa_live_m"])
    q_lvl = round(lvl * 20.0) / 20.0
    png = elev_engine.render_aptitud_png(region, q_lvl)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=300"})


@app.get("/api/overlay/s1c.png")
async def overlay_s1c(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    return FileResponse(os.path.join(DATA_DIR, f"overlay_s1c_{rid}.png"), media_type="image/png")


@app.get("/api/overlay/flood.png")
async def overlay_flood(
    region: str = Query("formosa"),
    level: float = Query(10.14, ge=4.0, le=14.0),
    mode: str = Query("connected", pattern="^(connected|bathtub)$"),
):
    rid = "clorinda" if region == "clorinda" else "formosa"
    q_lvl = round(level * 20.0) / 20.0
    png = elev_engine.render_flood_level_png(rid, q_lvl, mode)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/flood-stats")
async def flood_stats(
    region: str = Query("formosa"),
    level: float = Query(10.14, ge=4.0, le=14.0),
    mode: str = Query("connected", pattern="^(connected|bathtub)$"),
):
    rid = "clorinda" if region == "clorinda" else "formosa"
    return elev_engine.flood_stats(rid, level, mode)


@app.get("/api/barrios/ranking")
async def barrios_ranking(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    return {
        "region": rid,
        "live_level_m": lvl,
        "barrios": elev_engine.get_live_barrio_ranking(rid, lvl),
    }


@app.get("/api/geojson/renabap")
async def geojson_renabap(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    reg = elev_engine.get_region(rid)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    # Attach live dynamically interpolated pct_lt_actual while stripping raw 41-point array to keep payload slim
    from app.elevation import _pct_below_from_quantiles

    feats = []
    for ft in reg.renabap["features"]:
        p = {k: v for k, v in ft["properties"].items() if k != "elev_quantiles_41"}
        qs = ft["properties"].get("elev_quantiles_41", [])
        p["pct_lt_actual"] = _pct_below_from_quantiles(qs, lvl) if qs else p.get("pct_lt_live", 0.0)
        p["live_level_m"] = lvl
        feats.append({"type": "Feature", "properties": p, "geometry": ft["geometry"]})
    return JSONResponse({"type": "FeatureCollection", "features": feats})


@app.get("/api/geojson/ign-benchmarks")
async def geojson_ign_benchmarks(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    return JSONResponse(elev_engine.get_region(rid).benchmarks)


@app.get("/api/geojson/defenses")
async def geojson_defenses(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    return JSONResponse(elev_engine.get_region(rid).defenses_waterways)


@app.get("/api/geojson/emergency-facilities")
async def geojson_emergency_facilities():
    return JSONResponse(elev_engine.emergency_facilities)


@app.get("/api/emergency")
async def get_emergency_hub():
    return {
        "contacts": EMERGENCY_CONTACTS,
        "acopio_centers": ACOPIO_AND_AID_CENTERS,
        "donation_priorities": DONATION_PRIORITIES,
        "safety_protocols": SAFETY_PROTOCOLS,
        "quick_locations": QUICK_LOCATIONS,
        "verified_apis": VERIFIED_APIS_DIRECTORY,
    }


@app.get("/api/audit")
async def scientific_audit():
    live = await live_service.get_all()
    return {
        "version": "2.0.0",
        "updated_at_art": live["updated_at_art"],
        "is_seed_cache": live["is_seed_cache"],
        "last_refresh_ms": live["last_refresh_ms"],
        "upstream_status": {
            "prefectura_naval_argentina": live["pna"]["live"],
            "ina_observed": live["ina"]["live_obs"],
            "ina_forecast_cal312": live["ina"]["live_forecast"],
            "open_meteo_weather": live["weather_flood"]["weather_live"],
            "copernicus_glofas": live["weather_flood"]["flood_live"],
            "sentinel1_stac": live["sentinel1"]["live"],
        },
        "calibration": elev_engine.calibration_audit,
        "methodology": {
            "dem_source": "Copernicus DEM GLO-30 (TanDEM-X, 30 m)",
            "bare_earth_filter": "Morphological 10th-percentile ground envelope (5x5 window, +0.25 m cap) + local EGM2008->SRVN16 datum shift",
            "flood_connectivity": "8-neighbor connected components (scipy.ndimage.label) seeded from Sentinel-1C open water and active channel pixels",
            "weather_coupled_predictor": "INA cal 312 central + decaying live PNA bias (0.94^day) + lagged basin excess rainfall impulse (0.45*Formosa + 0.55*Asuncion, 2-day lag, +0.015 m / 10 mm excess above 8 mm/day, capped at +0.35 m)",
        },
    }


@app.get("/api/export/barrios.csv")
async def export_barrios_csv(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    rows = elev_engine.get_live_barrio_ranking(rid, lvl)
    buf = io.StringIO()
    cols = [
        "region", "id_renabap", "nombre", "localidad", "familias", "viviendas",
        "cota_p10", "cota_med", "cota_p90", "pct_lt_actual", "pct_lt_1983",
        "pct_ge_seg", "sar_water_24_pct", "lat", "lon",
    ]
    w = csv.DictWriter(buf, fieldnames=cols)
    w.writeheader()
    for r in rows:
        w.writerow({k: r.get(k) for k in cols})
    return PlainTextResponse(
        buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{rid}_barrios_riesgo_en_vivo.csv"'},
    )


@app.get("/api/export/barrios.json")
async def export_barrios_json(region: str = Query("formosa")):
    rid = "clorinda" if region == "clorinda" else "formosa"
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    return JSONResponse(elev_engine.get_live_barrio_ranking(rid, lvl))


@app.get("/favicon.ico")
async def favicon():
    return FileResponse(os.path.join(STATIC_DIR, "favicon.svg"), media_type="image/svg+xml")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.api_route("/", methods=["GET", "HEAD"])
async def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
