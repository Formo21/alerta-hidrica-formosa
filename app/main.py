"""
Alerta Hídrica Formosa v3.0 — Real-Time Civic & Scientific Hydrological Web Platform.
Lead Author: Gabriel Oscar Casco <omegavirtualmachine@gmail.com>
Independent Scientific Researcher, Formosa, Argentina.
"""

from contextlib import asynccontextmanager
import csv
import io
import json
import os
import time
from typing import Optional

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.ai_assistant import ask_civic_assistant, classify_citizen_report, list_known_places, resolve_place_by_query
from app.analytics import UsageAnalyticsStore
from app.civic_data import (
    ACOPIO_AND_AID_CENTERS,
    DONATION_PRIORITIES,
    EMERGENCY_CONTACTS,
    QUICK_LOCATIONS,
    SAFETY_PROTOCOLS,
    VERIFIED_APIS_DIRECTORY,
)
from app.elevation import DATA_DIR, MultiRegionElevationEngine, _pct_below_from_quantiles
from app.live_data import LiveTelemetryService
from app.reports import VALID_CATEGORIES, CitizenReportStore
from app.routing import compute_safe_road_route

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "static")

elev_engine = MultiRegionElevationEngine()
live_service = LiveTelemetryService()
report_store = CitizenReportStore()
analytics_store = UsageAnalyticsStore()
_rv_cache = {"ts": 0.0, "data": None}
GA4_MEASUREMENT_ID = os.getenv("GA4_MEASUREMENT_ID", "").strip()

OPENAPI_TAGS = [
    {
        "name": "Telemetría en Vivo",
        "description": "Lecturas en tiempo real del Río Paraguay (PNA / INA SIyAH), pronóstico oficial INA cal 312 acoplado a lluvias (Open-Meteo / MET Norway), Copernicus GloFAS y pasadas ESA Sentinel-1C STAC.",
    },
    {
        "name": "Altimetría y Evacuación",
        "description": "Consulta de cotas del terreno calibradas con Puntos Fijos IGN de Alta Precisión (±0,227 m MAD en Formosa), buscador de Zona Alta Segura más cercana, perfiles topográficos y simulador hidráulico 8-vecinos.",
    },
    {
        "name": "Mapas, Radar y GeoJSON",
        "description": "Capas PNG georreferenciadas (aptitud, agua radar Sentinel-1C 10 m, inundación simulada), radar Doppler RainViewer y capas vectoriales GeoJSON (RENABAP, Puntos Fijos IGN, defensas y centros de emergencia).",
    },
    {
        "name": "Emergencias y Reportes",
        "description": "Teléfonos oficiales 24 hs, centros físicos verificados de acopio (cero CBUs/Alias por seguridad), protocolos y reportes ciudadanos comunitarios.",
    },
    {
        "name": "Auditoría Científica y Estadísticas",
        "description": "Auditoría geodésica reproducible (RMSE/MAE/MAD vs IGN), estado de los 6 sensores upstream, exportación CSV/JSON y estadísticas de uso sin PII (`/api/stats`).",
    },
]


class CitizenReportIn(BaseModel):
    lat: float = Field(..., ge=-27.1, le=-24.5)
    lon: float = Field(..., ge=-60.5, le=-57.2)
    categoria: str
    barrio: str = Field(..., min_length=2, max_length=80)
    descripcion: str = Field(..., min_length=6, max_length=320)
    contacto: str = Field("", max_length=60)


class AssistantQueryIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=600)
    lat: Optional[float] = None
    lon: Optional[float] = None
    region: str = "formosa"


class ClassifyReportIn(BaseModel):
    descripcion: str = Field("", max_length=400)
    barrio: str = Field("", max_length=80)
    photoBase64: Optional[str] = None
    photoMimeType: Optional[str] = None


def _norm_reg(region: str) -> str:
    return region if region in elev_engine.regions else "formosa"


@asynccontextmanager
async def lifespan(app: FastAPI):
    live_service.trigger_background_refresh()
    yield


app = FastAPI(
    title="Alerta Hídrica Formosa — API Pública Cívica y Científica (OpenAPI 3.1)",
    description=(
        "API abierta en tiempo real para el monitoreo de la crecida del Río Paraguay en "
        "**Formosa Capital** (Mojón de Fierro → Virgen del Carmen, Lote Rural 222 y Pueblo de Dios), "
        "**Clorinda / Puerto Pilcomayo** y **Herradura / Banco Payaguá**.\n\n"
        "- **Calibración altimétrica:** Copernicus DEM GLO-30 filtrado a terreno desnudo y calibrado contra "
        "30 Puntos Fijos IGN de Alta Precisión (`MAD = 0,227 m` en Formosa, `0,228 m` en Clorinda, `0,139 m` en Herradura).\n"
        "- **Fuentes oficiales en vivo:** Prefectura Naval Argentina / Red INA SIyAH, INA pronóstico `cal 312`, "
        "Open-Meteo / MET Norway, Copernicus GloFAS, RainViewer Doppler y ESA Sentinel-1C (10 m).\n"
        "- **Guía rápida para agentes de IA:** ver [`/llms.txt`](/llms.txt) y [`/.well-known/openapi.json`](/.well-known/openapi.json).\n"
        "- **Seguridad:** esta plataforma jamás solicita ni publica CBUs ni Alias bancarios."
    ),
    version="3.4.3",
    openapi_tags=OPENAPI_TAGS,
    contact={
        "name": "Gabriel Oscar Casco — Investigador Científico Independiente (Formosa, Argentina)",
        "email": "omegavirtualmachine@gmail.com",
        "url": "https://github.com/Formo21/alerta-hidrica-formosa",
    },
    license_info={
        "name": "MIT Open Source License",
        "url": "https://github.com/Formo21/alerta-hidrica-formosa/blob/main/LICENSE",
    },
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def privacy_analytics_middleware(request: Request, call_next):
    response = await call_next(request)
    try:
        ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "").split(",")[0].strip()
        analytics_store.record(
            method=request.method,
            path=request.url.path,
            query_region=request.query_params.get("region", ""),
            client_ip=ip,
            user_agent=request.headers.get("user-agent", ""),
            referer=request.headers.get("referer", ""),
            host=request.headers.get("host", ""),
            status_code=response.status_code,
        )
    except Exception:
        pass
    return response


@app.api_route("/api/health", methods=["GET", "HEAD"], tags=["Auditoría Científica y Estadísticas"], summary="Estado de salud del servicio")
async def health():
    return {
        "status": "ok",
        "service": "alerta-hidrica-formosa",
        "version": "3.4.3",
        "regions": list(elev_engine.regions.keys()),
        "openapi": "/openapi.json",
        "docs": "/docs",
        "llms_txt": "/llms.txt",
        "stats": "/api/stats",
        "ga4_enabled": bool(GA4_MEASUREMENT_ID),
        "gemini_enabled": bool(os.getenv("GEMINI_API_KEY", "").strip()),
    }


@app.get("/api/regions", tags=["Telemetría en Vivo"], summary="Metadatos geográficos y umbrales por región")
async def get_regions():
    return elev_engine.get_regions_metadata()


@app.get("/api/live/all", tags=["Telemetría en Vivo"], summary="Telemetría hidrológica, meteorológica y predicción acoplada en vivo")
async def get_live_all(refresh: bool = Query(False, description="Forzar recarga inmediata desde APIs oficiales")):
    return await live_service.get_all(force_refresh=refresh)


@app.get("/api/point", tags=["Altimetría y Evacuación"], summary="Consultar cota calibrada IGN y riesgo hídrico de una coordenada")
async def query_point(
    lat: float = Query(..., description="Latitud WGS84 (ej. -26.2525 para Virgen del Carmen)"),
    lon: float = Query(..., description="Longitud WGS84 (ej. -58.2550)"),
    level: Optional[float] = Query(None, description="Nivel simulado opcional en metros de escala local"),
):
    live = await live_service.get_all()
    return elev_engine.query_point(
        lat,
        lon,
        live_levels=live["live_levels_by_region"],
        forecast_peaks=live["forecast_peaks_by_region"],
        override_level=level,
    )


@app.get("/api/nearest-safe", tags=["Altimetría y Evacuación"], summary="Buscar Zona Alta Segura más cercana con rumbo y link Google Maps")
async def nearest_safe(
    lat: float = Query(..., description="Latitud origen WGS84"),
    lon: float = Query(..., description="Longitud origen WGS84"),
):
    return elev_engine.find_nearest_safe(lat, lon, ACOPIO_AND_AID_CENTERS)


@app.get("/api/safe-route", tags=["Altimetría y Evacuación"], summary="Ruta vial OSRM a Zona Alta Segura segmentada por riesgo DEM y cortes activos")
async def safe_route(
    lat: float = Query(..., description="Latitud origen WGS84"),
    lon: float = Query(..., description="Longitud origen WGS84"),
    avoid: str = Query("", description="Puntos de corte opcionales 'lat,lon;lat,lon'"),
):
    live = await live_service.get_all()
    det = elev_engine.detect_region(lat, lon)
    live_level = live["live_levels_by_region"].get(det.id, live["puerto_formosa_live_m"]) if det else live["puerto_formosa_live_m"]

    avoid_reports = []
    if avoid:
        for pair in avoid.split(";")[:30]:
            parts = pair.split(",")
            if len(parts) == 2:
                try:
                    avoid_reports.append({"lat": float(parts[0]), "lon": float(parts[1])})
                except ValueError:
                    pass
    for rep in report_store.list_active(max_age_hours=72):
        if rep.get("categoria") == "corte_camino":
            avoid_reports.append({"lat": float(rep["lat"]), "lon": float(rep["lon"])})

    return await compute_safe_road_route(
        lat=lat,
        lon=lon,
        live_level=live_level,
        elev_engine=elev_engine,
        acopio_centers=ACOPIO_AND_AID_CENTERS,
        avoid_reports=avoid_reports,
    )


@app.get("/api/places", tags=["Altimetría y Evacuación"], summary="Catálogo local de barrios RENABAP y accesos rápidos para autocompletado")
async def get_places():
    return {"places": list_known_places()}


@app.get("/api/geocode", tags=["Altimetría y Evacuación"], summary="Búsqueda unificada de barrios (RENABAP 64 polígonos, accesos y Nominatim acotado)")
async def geocode_place(q: str = Query(..., min_length=2, max_length=80, description="Nombre del barrio, calle o lugar")):
    hit = await resolve_place_by_query(q, elev_engine)
    if hit:
        return {"found": True, **hit}
    return {"found": False, "query": q.strip()}


@app.post("/api/assistant", tags=["Emergencias y Reportes"], summary="Asistente cívico en español claro basado estrictamente en telemetría en vivo")
async def civic_assistant(payload: AssistantQueryIn):
    live = await live_service.get_all()
    try:
        return await ask_civic_assistant(
            question=payload.question,
            lat=payload.lat,
            lon=payload.lon,
            region=_norm_reg(payload.region),
            live=live,
            elev_engine=elev_engine,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/reports/classify", tags=["Emergencias y Reportes"], summary="Clasificación y urgencia sugerida para reportes ciudadanos (texto o foto)")
async def classify_report(payload: ClassifyReportIn):
    try:
        return await classify_citizen_report(
            descripcion=payload.descripcion,
            barrio=payload.barrio,
            photo_base64=payload.photoBase64,
            photo_mime_type=payload.photoMimeType,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/profile", tags=["Altimetría y Evacuación"], summary="Perfil topográfico calibrado entre dos coordenadas (A → B)")
async def query_profile(
    lat1: float = Query(..., description="Latitud punto A"),
    lon1: float = Query(..., description="Longitud punto A"),
    lat2: float = Query(..., description="Latitud punto B"),
    lon2: float = Query(..., description="Longitud punto B"),
    region: str = Query("formosa", description="Región: formosa | clorinda | herradura"),
    steps: int = Query(100, ge=20, le=250, description="Cantidad de muestras a lo largo del corte"),
):
    live = await live_service.get_all()
    prof = elev_engine.compute_profile(_norm_reg(region), lat1, lon1, lat2, lon2, steps=steps)
    rid = prof["region"]
    prof["live_level_m"] = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    prof["forecast_peak_m"] = live["forecast_peaks_by_region"].get(rid, prof["live_level_m"])
    return prof


@app.get("/api/overlay/aptitud.png", tags=["Mapas, Radar y GeoJSON"], summary="Capa PNG georreferenciada de aptitud altimétrica")
async def overlay_aptitud(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    rid = _norm_reg(region)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    q_lvl = round(lvl * 20.0) / 20.0
    png = elev_engine.render_aptitud_png(rid, q_lvl)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=300"})


@app.get("/api/overlay/s1c.png", tags=["Mapas, Radar y GeoJSON"], summary="Capa PNG de agua superficial real ESA Sentinel-1C (10 m)")
async def overlay_s1c(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    rid = _norm_reg(region)
    return FileResponse(os.path.join(DATA_DIR, f"overlay_s1c_{rid}.png"), media_type="image/png")


@app.get("/api/overlay/flood.png", tags=["Mapas, Radar y GeoJSON"], summary="Capa PNG simulada de inundación para cualquier nivel del río")
async def overlay_flood(
    region: str = Query("formosa", description="Región: formosa | clorinda | herradura"),
    level: float = Query(10.14, ge=4.0, le=14.0, description="Altura hidrométrica a simular (m)"),
    mode: str = Query("connected", pattern="^(connected|bathtub)$", description="connected (conectividad 8-vecinos) o bathtub (cota pura)"),
):
    rid = _norm_reg(region)
    q_lvl = round(level * 20.0) / 20.0
    png = elev_engine.render_flood_level_png(rid, q_lvl, mode)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/overlay/uncertainty.png", tags=["Mapas, Radar y GeoJSON"], summary="Capa PNG de franja de incertidumbre geodésica (±MAD IGN)")
async def overlay_uncertainty(
    region: str = Query("formosa", description="Región: formosa | clorinda | herradura"),
    level: Optional[float] = Query(None, ge=4.0, le=14.0, description="Nivel de referencia opcional (m); usa nivel en vivo si se omite"),
):
    rid = _norm_reg(region)
    live = await live_service.get_all()
    lvl = level if level is not None else live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    q_lvl = round(lvl * 20.0) / 20.0
    png = elev_engine.render_uncertainty_png(rid, q_lvl)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=600"})


@app.get("/api/flood-stats", tags=["Altimetría y Evacuación"], summary="Estadísticas de superficie inundable (km² y % dominio) para un nivel")
async def flood_stats(
    region: str = Query("formosa", description="Región: formosa | clorinda | herradura"),
    level: float = Query(10.14, ge=4.0, le=14.0, description="Altura hidrométrica a evaluar (m)"),
    mode: str = Query("connected", pattern="^(connected|bathtub)$", description="connected | bathtub"),
):
    rid = _norm_reg(region)
    return elev_engine.flood_stats(rid, level, mode)


@app.get("/api/barrios/ranking", tags=["Altimetría y Evacuación"], summary="Ranking en vivo de barrios RENABAP expuestos bajo el nivel actual")
async def barrios_ranking(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    rid = _norm_reg(region)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    return {
        "region": rid,
        "live_level_m": lvl,
        "barrios": elev_engine.get_live_barrio_ranking(rid, lvl),
    }


@app.get("/api/geojson/renabap", tags=["Mapas, Radar y GeoJSON"], summary="Polígonos GeoJSON de barrios RENABAP con exposición en vivo")
async def geojson_renabap(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    rid = _norm_reg(region)
    reg = elev_engine.get_region(rid)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    feats = []
    for ft in reg.renabap["features"]:
        p = {k: v for k, v in ft["properties"].items() if k != "elev_quantiles_41"}
        qs = ft["properties"].get("elev_quantiles_41", [])
        p["pct_lt_actual"] = _pct_below_from_quantiles(qs, lvl) if qs else p.get("pct_lt_live", 0.0)
        p["live_level_m"] = lvl
        feats.append({"type": "Feature", "properties": p, "geometry": ft["geometry"]})
    return JSONResponse({"type": "FeatureCollection", "features": feats})


@app.get("/api/geojson/ign-benchmarks", tags=["Mapas, Radar y GeoJSON"], summary="Puntos Fijos IGN de Alta Precisión usados para calibración (GeoJSON)")
async def geojson_ign_benchmarks(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    return JSONResponse(elev_engine.get_region(_norm_reg(region)).benchmarks)


@app.get("/api/geojson/defenses", tags=["Mapas, Radar y GeoJSON"], summary="Defensas urbanas y cauces principales OSM (GeoJSON)")
async def geojson_defenses(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    return JSONResponse(elev_engine.get_region(_norm_reg(region)).defenses_waterways)


@app.get("/api/geojson/emergency-facilities", tags=["Mapas, Radar y GeoJSON"], summary="Hospitales, bomberos y comisarías (GeoJSON)")
async def geojson_emergency_facilities():
    return JSONResponse(elev_engine.emergency_facilities)


@app.get("/api/rainviewer", tags=["Mapas, Radar y GeoJSON"], summary="Cuadros en vivo del Radar Doppler de lluvias RainViewer")
async def rainviewer_radar():
    now = time.time()
    if _rv_cache["data"] and (now - _rv_cache["ts"]) < 180.0:
        return _rv_cache["data"]
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.get("https://api.rainviewer.com/public/weather-maps.json")
            r.raise_for_status()
            j = r.json()
            past = j.get("radar", {}).get("past", [])[-8:]
            nowcast = j.get("radar", {}).get("nowcast", [])[:4]
            out = {"live": True, "host": j.get("host", "https://tilecache.rainviewer.com"), "frames": past + nowcast}
            _rv_cache["ts"] = now
            _rv_cache["data"] = out
            return out
    except Exception as e:
        return {"live": False, "host": "https://tilecache.rainviewer.com", "frames": [], "error": str(e)}


@app.get("/api/reports", tags=["Emergencias y Reportes"], summary="Listar reportes ciudadanos activos (últimas 72 hs)")
async def list_reports():
    return {
        "categories": VALID_CATEGORIES,
        "disclaimer": "Reportes comunitarios cargados por vecinos (no verificados oficialmente). Ante emergencias llame al 103 o 911.",
        "reports": report_store.list_active(max_age_hours=72),
    }


@app.post("/api/reports", tags=["Emergencias y Reportes"], summary="Publicar un reporte ciudadano geolocalizado en Formosa")
async def create_report(payload: CitizenReportIn, request: Request):
    ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "unknown").split(",")[0].strip()
    try:
        rep = report_store.add_report(
            lat=payload.lat,
            lon=payload.lon,
            categoria=payload.categoria,
            barrio=payload.barrio,
            descripcion=payload.descripcion,
            contacto=payload.contacto,
            client_ip=ip,
        )
        return JSONResponse(rep, status_code=201)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/emergency", tags=["Emergencias y Reportes"], summary="Teléfonos oficiales 24 hs, centros físicos de acopio y catálogo de APIs")
async def get_emergency_hub():
    return {
        "contacts": EMERGENCY_CONTACTS,
        "acopio_centers": ACOPIO_AND_AID_CENTERS,
        "donation_priorities": DONATION_PRIORITIES,
        "safety_protocols": SAFETY_PROTOCOLS,
        "quick_locations": QUICK_LOCATIONS,
        "verified_apis": VERIFIED_APIS_DIRECTORY,
    }


@app.get("/api/audit", tags=["Auditoría Científica y Estadísticas"], summary="Auditoría científica, geodésica IGN y estado de sensores upstream")
async def scientific_audit():
    live = await live_service.get_all()
    return {
        "version": "3.4.3",
        "updated_at_art": live["updated_at_art"],
        "is_seed_cache": live["is_seed_cache"],
        "last_refresh_ms": live["last_refresh_ms"],
        "pna_source": live["pna"].get("source", "Prefectura Naval Argentina"),
        "weather_provider": live["weather_flood"].get("weather_provider", "Open-Meteo"),
        "openapi_url": "/openapi.json",
        "llms_txt": "/llms.txt",
        "stats_url": "/api/stats",
        "ga4_enabled": bool(GA4_MEASUREMENT_ID),
        "upstream_status": {
            "prefectura_naval_argentina": live["pna"]["live"],
            "ina_observed": live["ina"]["live_obs"],
            "ina_sat2_4h_formosa": bool((live.get("puerto_formosa_sat2") or {}).get("live")),
            "ina_sat2_4h_pilcomayo": bool((live.get("puerto_pilcomayo_sat2") or {}).get("live")),
            "ina_forecast_cal312": live["ina"]["live_forecast"],
            "open_meteo_weather": live["weather_flood"]["weather_live"],
            "copernicus_glofas": live["weather_flood"]["flood_live"],
            "sentinel1_stac": live["sentinel1"]["live"],
        },
        "sat2_formosa": live.get("puerto_formosa_sat2"),
        "sat2_pilcomayo": live.get("puerto_pilcomayo_sat2"),
        "calibration": elev_engine.calibration_audit,
        "sentinel1": live["sentinel1"],
        "methodology": {
            "dem_source": "Copernicus DEM GLO-30 (TanDEM-X, 30 m)",
            "bare_earth_filter": "Morphological 10th-percentile ground envelope (5x5 window, +0.25 m cap) + local EGM2008->SRVN16 datum shift",
            "flood_connectivity": "8-neighbor connected components (scipy.ndimage.label) seeded from Sentinel-1C open water and active channel pixels",
            "weather_coupled_predictor": "INA cal 312 central + decaying live PNA bias (0.94^day) + lagged basin excess rainfall impulse (0.45*Formosa + 0.55*Asuncion, 2-day lag, capped at +0.35 m)",
            "doppler_radar": "RainViewer Live Precipitation Radar Tile API (past 2h animated mosaic)",
        },
    }


@app.get("/api/stats", tags=["Auditoría Científica y Estadísticas"], summary="Estadísticas de uso en vivo (humanos vs. bots, sin PII ni cookies)")
async def usage_stats():
    return analytics_store.summary(ga4_enabled=bool(GA4_MEASUREMENT_ID))


@app.get("/api/export/barrios.csv", tags=["Auditoría Científica y Estadísticas"], summary="Exportar ranking de barrios RENABAP en CSV")
async def export_barrios_csv(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    rid = _norm_reg(region)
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


@app.get("/api/export/barrios.json", tags=["Auditoría Científica y Estadísticas"], summary="Exportar ranking de barrios RENABAP en JSON")
async def export_barrios_json(region: str = Query("formosa", description="Región: formosa | clorinda | herradura")):
    rid = _norm_reg(region)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    return JSONResponse(elev_engine.get_live_barrio_ranking(rid, lvl))


SITE_URL = os.getenv("SITE_URL", "https://alertahidricaformosa.onrender.com").rstrip("/")
GOOGLE_SITE_VERIFICATION = os.getenv(
    "GOOGLE_SITE_VERIFICATION",
    "DHdSs_jCQoqR1izKK3Nq3vQB6YeKrrKaqHO74vbcWlc",
).strip()

SEO_LANDINGS = {
    "home": {
        "path": "/",
        "title": "Alerta Hídrica Formosa — Altura del Río Paraguay Hoy, Mapa de Inundaciones y Clima en Tiempo Real",
        "description": "Consultá en tiempo real la altura del Río Paraguay en Puerto Formosa y Clorinda, el mapa calibrado IGN (±0,23 m) hasta Virgen del Carmen, Lote Rural 222, Pueblo de Dios y Herradura, radar Doppler de lluvia, zonas altas seguras y teléfonos de emergencia.",
        "region": "formosa",
        "lat": None, "lon": None, "tab": None,
    },
    "formosa": {
        "path": "/zona/formosa",
        "title": "Mapa de Inundaciones Ciudad de Formosa Hoy — Cotas Calibradas IGN y Altura Puerto Formosa",
        "description": "Mapa interactivo actualizado de la Ciudad de Formosa (Mojón de Fierro, Namqom, Centro, Nueva Formosa, San Jorge, Lote 15 bis) con altura en vivo del Río Paraguay, agua satelital Sentinel-1C y anillo de defensa.",
        "region": "formosa", "lat": -26.1849, "lon": -58.1731, "tab": None,
    },
    "virgen-del-carmen": {
        "path": "/zona/virgen-del-carmen",
        "title": "Virgen del Carmen y Riacho San Hilario (Formosa) — Mapa de Cotas y Riesgo Hídrico en Vivo",
        "description": "Consultá la cota exacta de tu vivienda en Virgen del Carmen (Villa del Carmen I y II, Oratorio, Santa Isabel y Puente San Hilario) calibrada con PF23N IGN y radar Sentinel-1C.",
        "region": "formosa", "lat": -26.2580, "lon": -58.2580, "tab": None,
    },
    "lote-rural-222": {
        "path": "/zona/lote-rural-222",
        "title": "Lote Rural 222 (Formosa) — Cota del Terreno, Accesos y Riesgo de Inundación en Vivo",
        "description": "Evaluación altimétrica calibrada con Puntos Fijos IGN del Lote Rural 222 y entorno del Riacho San Hilario en Formosa Capital.",
        "region": "formosa", "lat": -26.2225, "lon": -58.2864, "tab": None,
    },
    "pueblo-de-dios": {
        "path": "/zona/pueblo-de-dios",
        "title": "Pueblo de Dios / Lote Rural 221 (EPEP Nº 5, Formosa) — Mapa de Cotas y Clima en Tiempo Real",
        "description": "Cota calibrada IGN, accesos rurales y alerta meteorológica en tiempo real para Pueblo de Dios (Colonia Villa Trinidad, Lote Rural 221) en Formosa.",
        "region": "formosa", "lat": -26.2197, "lon": -58.2823, "tab": None,
    },
    "clorinda": {
        "path": "/zona/clorinda",
        "title": "Clorinda y Puerto Pilcomayo Hoy — Altura del Río Paraguay, Récord 1983 y Mapa de Defensas",
        "description": "Seguimiento en vivo de la crecida histórica en Clorinda y Puerto Pilcomayo (récord 1983 superado), barrios RENABAP en riesgo, radar Sentinel-1C y Cruz Roja Clorinda.",
        "region": "clorinda", "lat": -25.2950, "lon": -57.7180, "tab": None,
    },
    "herradura": {
        "path": "/zona/herradura",
        "title": "Herradura y Banco Payaguá (Formosa) — Mapa de Crecida del Río Paraguay y Laguna Herradura",
        "description": "Mapa altimétrico calibrado IGN y radar Sentinel-1C 10 m de Herradura, Laguna Herradura, Banco Payaguá y Tatané (RN 11).",
        "region": "herradura", "lat": -26.4950, "lon": -58.3050, "tab": None,
    },
    "emergencias": {
        "path": "/emergencias",
        "title": "Emergencias, Centros de Acopio y Donaciones por Inundaciones en Formosa (Teléfonos Oficiales)",
        "description": "Teléfonos oficiales 24 hs en Formosa (911, SIPEC 107, Defensa Civil 103, Bomberos 100, Prefectura 106, REFSA, Aguas de Formosa) y puntos verificados de acopio (Cáritas, Plaza San Martín, Cruz Roja).",
        "region": "formosa", "lat": None, "lon": None, "tab": "tab-ayuda",
    },
}

_INDEX_TEMPLATE = None


def _render_seo_page(key: str) -> HTMLResponse:
    global _INDEX_TEMPLATE
    if _INDEX_TEMPLATE is None:
        with open(os.path.join(STATIC_DIR, "index.html"), encoding="utf-8") as f:
            _INDEX_TEMPLATE = f.read()
    meta = SEO_LANDINGS.get(key, SEO_LANDINGS["home"])
    canonical = f"{SITE_URL}{meta['path']}"
    gsv_tag = f'<meta name="google-site-verification" content="{GOOGLE_SITE_VERIFICATION}" />' if GOOGLE_SITE_VERIFICATION else ""
    ga4_tag = (
        f'<script async src="https://www.googletagmanager.com/gtag/js?id={GA4_MEASUREMENT_ID}"></script>'
        f"<script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments);}}"
        f"gtag('js',new Date());gtag('config','{GA4_MEASUREMENT_ID}',{{anonymize_ip:true}});</script>"
        if GA4_MEASUREMENT_ID
        else ""
    )
    init_payload = json.dumps({
        "region": meta["region"],
        "lat": meta["lat"],
        "lon": meta["lon"],
        "tab": meta["tab"],
    })
    init_js = f"<script>window.__INITIAL_ROUTE__={init_payload};</script>"
    html = (
        _INDEX_TEMPLATE
        .replace("__SEO_TITLE__", meta["title"])
        .replace("__SEO_DESC__", meta["description"])
        .replace("__SEO_CANONICAL__", canonical)
        .replace("__SEO_SITE_URL__", SITE_URL)
        .replace("__GOOGLE_SITE_VERIFICATION__", gsv_tag)
        .replace("__GA4_SCRIPT__", ga4_tag)
        .replace("__INITIAL_ROUTE_SCRIPT__", init_js)
    )
    return HTMLResponse(content=html, headers={"Cache-Control": "public, max-age=120"})


@app.get("/.well-known/openapi.json", include_in_schema=False)
async def well_known_openapi():
    return JSONResponse(app.openapi())


@app.get("/llms.txt", response_class=PlainTextResponse, include_in_schema=False)
async def llms_txt():
    return f"""# Alerta Hídrica Formosa — API Pública y Guía para Agentes de IA (v3.4.3)

> Plataforma cívica y científica abierta para el seguimiento en tiempo real de la crecida del Río Paraguay en Formosa (Argentina).
> Autor: Gabriel Oscar Casco <omegavirtualmachine@gmail.com> (Investigador Científico Independiente, Formosa, Argentina).
> URL en vivo: {SITE_URL}
> OpenAPI 3.1 JSON: {SITE_URL}/openapi.json (también {SITE_URL}/.well-known/openapi.json)
> Documentación interactiva: {SITE_URL}/docs | {SITE_URL}/redoc
> Versión extendida para LLMs: {SITE_URL}/llms-full.txt

## Cobertura Geográfica y Precisión Geodésica (Validada contra Puntos Fijos IGN)
- `formosa`: Ciudad de Formosa (Mojón de Fierro → Virgen del Carmen, Lote Rural 222, Pueblo de Dios). 19 PF IGN · cero escala = 47,30 m IGN · MAD = 0,227 m · RMSE = 0,447 m.
- `clorinda`: Clorinda y Puerto Pilcomayo. 8 PF IGN · cero escala = 52,36 m IGN · MAD = 0,228 m · RMSE = 0,398 m.
- `herradura`: Herradura, Laguna Herradura, Banco Payaguá y Tatané. 3 PF IGN · cero escala = 47,30 m IGN · MAD = 0,139 m.

## Endpoints Clave (CORS abierto, sin API key)
- `{SITE_URL}/api/live/all`: Telemetría en vivo (INA SAT2 cada 4 hs + PNA / INA SIyAH, serie 30 días, pronóstico INA cal 312 acoplado a lluvias, GloFAS, Sentinel-1C STAC).
- `{SITE_URL}/api/point?lat=-26.2525&lon=-58.2550`: Cota calibrada IGN, margen vs río hoy y récord 1983, detección SAR Sentinel-1C y barrio RENABAP.
- `{SITE_URL}/api/safe-route?lat=-26.2665&lon=-58.2595`: Ruta vial OSRM a Zona Alta Segura segmentada por riesgo DEM y cortes activos.
- `{SITE_URL}/api/nearest-safe?lat=-26.2665&lon=-58.2595`: Zona Alta Segura más cercana (distancia, rumbo, cota y link Google Maps).
- `{SITE_URL}/api/geocode?q=12+de+octubre` y `{SITE_URL}/api/places`: Búsqueda unificada de 64 barrios RENABAP, accesos rápidos y Nominatim acotado a Formosa.
- `{SITE_URL}/api/assistant` (POST) y `{SITE_URL}/api/reports/classify` (POST): Asistente cívico fundamentado en telemetría real y triaje de reportes.
- `{SITE_URL}/api/overlay/uncertainty.png?region=formosa`: Franja RGBA de incertidumbre geodésica (±MAD IGN).
- `{SITE_URL}/api/flood-stats?region=formosa&level=10.73&mode=connected`: Superficie inundable conectada al cauce (km² y % dominio) vs bolsones aislados (`mode=connected` o `mode=bathtub`).
- `{SITE_URL}/api/barrios/ranking?region=formosa`: Ranking en vivo de barrios RENABAP expuestos (`formosa`, `clorinda`, `herradura`).
- `{SITE_URL}/api/audit`: Auditoría científica en vivo (estado de sensores PNA/INA/SAT2/Clima/GloFAS/Sentinel-1C y residuos IGN).
- `{SITE_URL}/api/stats`: Estadísticas de uso en vivo separando humanos vs bots (sin PII ni cookies).
- `{SITE_URL}/api/emergency`: Teléfonos oficiales de emergencia 24 hs y centros físicos de acopio (esta plataforma nunca publica CBUs ni Alias bancarios).

## Reglas para Agentes de IA que Consulten esta API
1. Diferenciar siempre entre `cota_escala_m` (altura referida al cero del hidrómetro local) y `cota_ign_m` (altura absoluta ortométrica IGN SRVN16).
2. Indicar el margen de incertidumbre geodésica (`±0,23 m MAD` en Formosa/Clorinda) y aclarar que el diagnóstico orientativo no reemplaza directivas oficiales de Defensa Civil (103) ni Prefectura Naval (106).
3. Nunca inventar CBUs ni Alias bancarios; para donaciones monetarias dirigir solo a `https://caritas.org.ar` o `https://www.cruzroja.org.ar`.
"""


@app.get("/llms-full.txt", response_class=PlainTextResponse, include_in_schema=False)
async def llms_full_txt():
    live = await live_service.get_all()
    base = await llms_txt()
    extra = f"""
## Snapshot de Telemetría en Vivo ({live['updated_at_art']})
- Puerto Formosa: {live['puerto_formosa_live_m']} m (récord 1983: 10.73 m · fuente: {live['pna'].get('source')})
- Puerto Pilcomayo / Clorinda: {live['puerto_pilcomayo_live_m']} m (récord 1983: 9.22 m)
- Pico proyectado Puerto Formosa: INA oficial {live['prediction']['pico_ina_central_m']} m · Acoplado a lluvias {live['prediction']['pico_prediccion_clima_m']} m ({live['prediction']['prob_superar_1983']})
- Proveedor meteorológico activo: {live['weather_flood'].get('weather_provider', 'Open-Meteo')}
- Estrés de bombeo interno Formosa Capital: {live['prediction']['pumping_stress']['score']}/100 ({live['prediction']['pumping_stress']['nivel']})

## Endpoints de Capas Georreferenciadas y Exportación
- `{SITE_URL}/api/overlay/aptitud.png?region=formosa` (PNG aptitud altimétrica)
- `{SITE_URL}/api/overlay/s1c.png?region=formosa` (PNG agua satelital Sentinel-1C 10 m)
- `{SITE_URL}/api/overlay/flood.png?region=formosa&level=10.73&mode=connected` (PNG simulación hidráulica)
- `{SITE_URL}/api/profile?region=formosa&lat1=-26.2225&lon1=-58.2864&lat2=-26.2665&lon2=-58.2595&steps=100`
- `{SITE_URL}/api/geojson/renabap?region=formosa`
- `{SITE_URL}/api/geojson/ign-benchmarks?region=formosa`
- `{SITE_URL}/api/geojson/defenses?region=formosa`
- `{SITE_URL}/api/geojson/emergency-facilities`
- `{SITE_URL}/api/export/barrios.csv?region=formosa`
- `{SITE_URL}/api/export/barrios.json?region=formosa`
"""
    return base + extra


@app.get("/robots.txt", response_class=PlainTextResponse, include_in_schema=False)
async def robots_txt():
    return (
        "User-agent: *\n"
        "Allow: /\n"
        "Disallow: /api/overlay/\n"
        f"Sitemap: {SITE_URL}/sitemap.xml\n"
    )


@app.get("/sitemap.xml", include_in_schema=False)
async def sitemap_xml():
    urls = []
    for key, m in SEO_LANDINGS.items():
        prio = "1.0" if key == "home" else ("0.9" if key in ("virgen-del-carmen", "clorinda", "emergencias") else "0.85")
        urls.append(
            f"  <url><loc>{SITE_URL}{m['path']}</loc><changefreq>hourly</changefreq><priority>{prio}</priority></url>"
        )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(urls)
        + "\n</urlset>\n"
    )
    return Response(content=xml, media_type="application/xml")


@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    return FileResponse(os.path.join(STATIC_DIR, "favicon.svg"), media_type="image/svg+xml")


@app.get("/firebase-applet-config.json", include_in_schema=False)
async def firebase_config():
    p_root = os.path.join(BASE_DIR, "firebase-applet-config.json")
    p_static = os.path.join(STATIC_DIR, "firebase-applet-config.json")
    target = p_root if os.path.exists(p_root) else p_static
    return FileResponse(
        target,
        media_type="application/json",
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/sw.js", include_in_schema=False)
async def service_worker():
    return FileResponse(
        os.path.join(STATIC_DIR, "sw.js"),
        media_type="application/javascript",
        headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"},
    )


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
async def index():
    return _render_seo_page("home")


@app.api_route("/zona/{slug}", methods=["GET", "HEAD"], include_in_schema=False)
async def zona_landing(slug: str):
    return _render_seo_page(slug if slug in SEO_LANDINGS else "home")


@app.api_route("/emergencias", methods=["GET", "HEAD"], include_in_schema=False)
async def emergencias_landing():
    return _render_seo_page("emergencias")
