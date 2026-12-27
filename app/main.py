"""
Alerta Hídrica Formosa — Real-Time Civic & Scientific Hydrological Web Platform.
Lead Author: Gabriel Oscar Casco <omegavirtualmachine@gmail.com>
Independent Scientific Researcher, Formosa, Argentina.
"""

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
from app.elevation import DATA_DIR, ElevationEngine
from app.live_data import LiveTelemetryService

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "static")

app = FastAPI(
    title="Alerta Hídrica Formosa — Plataforma Cívica y Científica en Tiempo Real",
    description=(
        "Monitor hidrológico, cartográfico y meteorológico en tiempo real de la Ciudad de Formosa "
        "y su expansión suroeste (Virgen del Carmen, Lote Rural 222, Pueblo de Dios y Riacho San Hilario). "
        "Combina datos oficiales en vivo de PNA, INA, IGN, RENABAP, ESA Sentinel-1C SAR y Open-Meteo/GloFAS."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

elev_engine = ElevationEngine()
live_service = LiveTelemetryService()


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "service": "alerta-hidrica-formosa",
        "dem_shape": [elev_engine.h, elev_engine.w],
        "bounds": [elev_engine.minlon, elev_engine.minlat, elev_engine.maxlon, elev_engine.maxlat],
    }


@app.get("/api/live/all")
async def get_live_all(refresh: bool = Query(False, description="Forzar actualización en vivo saltando caché")):
    return await live_service.get_all(force_refresh=refresh)


@app.get("/api/point")
async def query_point(
    lat: float = Query(..., description="Latitud en grados decimales (ej. -26.2525)"),
    lon: float = Query(..., description="Longitud en grados decimales (ej. -58.2550)"),
    level: Optional[float] = Query(None, description="Nivel del río opcional para simular (m)"),
):
    live = await live_service.get_all()
    live_level = level if level is not None else live["puerto_formosa_live_m"]
    fc_peak = live["prediction"].get("pico_prediccion_clima_m", live_level)
    return elev_engine.query_point(lat, lon, live_level=live_level, forecast_peak=fc_peak)


@app.get("/api/profile")
async def query_profile(
    lat1: float = Query(...),
    lon1: float = Query(...),
    lat2: float = Query(...),
    lon2: float = Query(...),
    steps: int = Query(100, ge=20, le=250),
):
    live = await live_service.get_all()
    prof = elev_engine.compute_profile(lat1, lon1, lat2, lon2, steps=steps)
    prof["live_level_m"] = live["puerto_formosa_live_m"]
    prof["forecast_peak_m"] = live["prediction"].get("pico_prediccion_clima_m", live["puerto_formosa_live_m"])
    return prof


@app.get("/api/overlay/aptitud.png")
async def overlay_aptitud():
    return FileResponse(os.path.join(DATA_DIR, "overlay_aptitud.png"), media_type="image/png")


@app.get("/api/overlay/s1c.png")
async def overlay_s1c():
    return FileResponse(os.path.join(DATA_DIR, "overlay_s1c_water.png"), media_type="image/png")


@app.get("/api/overlay/flood.png")
async def overlay_flood(level: float = Query(10.14, ge=6.0, le=14.0)):
    q_lvl = round(level * 20.0) / 20.0  # 5 cm steps for super-fast LRU caching
    png = elev_engine.render_flood_level_png(q_lvl)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/flood-stats")
async def flood_stats(level: float = Query(10.14, ge=6.0, le=14.0)):
    return elev_engine.area_below_level_stats(level)


@app.get("/api/geojson/renabap")
async def geojson_renabap():
    return JSONResponse(elev_engine.renabap)


@app.get("/api/geojson/ign-benchmarks")
async def geojson_ign_benchmarks():
    return JSONResponse(elev_engine.benchmarks)


@app.get("/api/geojson/defenses")
async def geojson_defenses():
    return JSONResponse(elev_engine.defenses_waterways)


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


@app.get("/api/export/barrios.csv")
async def export_barrios_csv():
    buf = io.StringIO()
    cols = [
        "id_renabap", "nombre", "familias", "viviendas",
        "cota_p10", "cota_med", "cota_p90",
        "pct_lt_969", "pct_lt_1014", "pct_lt_1073", "pct_ge_1220",
        "sar_water_24_pct", "lat", "lon",
    ]
    w = csv.DictWriter(buf, fieldnames=cols)
    w.writeheader()
    for ft in elev_engine.renabap["features"]:
        p = ft["properties"]
        w.writerow({k: p.get(k) for k in cols})
    return PlainTextResponse(
        buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="formosa_barrios_riesgo_calibrado.csv"'},
    )


@app.get("/api/export/barrios.json")
async def export_barrios_json():
    rows = [ft["properties"] for ft in elev_engine.renabap["features"]]
    rows.sort(key=lambda x: x.get("pct_lt_1014", 0), reverse=True)
    return JSONResponse(rows)


# Mount static frontend last so /api/* routes take priority
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
