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

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "static")

elev_engine = MultiRegionElevationEngine()
live_service = LiveTelemetryService()
report_store = CitizenReportStore()
_rv_cache = {"ts": 0.0, "data": None}


class CitizenReportIn(BaseModel):
    lat: float = Field(..., ge=-27.1, le=-24.5)
    lon: float = Field(..., ge=-60.5, le=-57.2)
    categoria: str
    barrio: str = Field(..., min_length=2, max_length=80)
    descripcion: str = Field(..., min_length=6, max_length=320)
    contacto: str = Field("", max_length=60)


def _norm_reg(region: str) -> str:
    return region if region in elev_engine.regions else "formosa"


@asynccontextmanager
async def lifespan(app: FastAPI):
    live_service.trigger_background_refresh()
    yield


app = FastAPI(
    title="Alerta Hídrica Formosa v3.2 — Plataforma Cívica y Científica en Tiempo Real",
    description=(
        "Monitor hidrológico, cartográfico, radar Doppler y satelital multi-región en tiempo real para "
        "Formosa Capital (Mojón de Fierro → Virgen del Carmen, Lote Rural 222 y Pueblo de Dios), "
        "Clorinda / Puerto Pilcomayo y Herradura / Banco Payaguá."
    ),
    version="3.2.0",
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
        "version": "3.2.0",
        "regions": list(elev_engine.regions.keys()),
    }


@app.get("/api/regions")
async def get_regions():
    return elev_engine.get_regions_metadata()


@app.get("/api/live/all")
async def get_live_all(refresh: bool = Query(False)):
    return await live_service.get_all(force_refresh=refresh)


@app.get("/api/point")
async def query_point(
    lat: float = Query(...),
    lon: float = Query(...),
    level: Optional[float] = Query(None),
):
    live = await live_service.get_all()
    return elev_engine.query_point(
        lat,
        lon,
        live_levels=live["live_levels_by_region"],
        forecast_peaks=live["forecast_peaks_by_region"],
        override_level=level,
    )


@app.get("/api/nearest-safe")
async def nearest_safe(
    lat: float = Query(..., description="Latitud origen"),
    lon: float = Query(..., description="Longitud origen"),
):
    return elev_engine.find_nearest_safe(lat, lon, ACOPIO_AND_AID_CENTERS)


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
    prof = elev_engine.compute_profile(_norm_reg(region), lat1, lon1, lat2, lon2, steps=steps)
    rid = prof["region"]
    prof["live_level_m"] = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    prof["forecast_peak_m"] = live["forecast_peaks_by_region"].get(rid, prof["live_level_m"])
    return prof


@app.get("/api/overlay/aptitud.png")
async def overlay_aptitud(region: str = Query("formosa")):
    rid = _norm_reg(region)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    q_lvl = round(lvl * 20.0) / 20.0
    png = elev_engine.render_aptitud_png(rid, q_lvl)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=300"})


@app.get("/api/overlay/s1c.png")
async def overlay_s1c(region: str = Query("formosa")):
    rid = _norm_reg(region)
    return FileResponse(os.path.join(DATA_DIR, f"overlay_s1c_{rid}.png"), media_type="image/png")


@app.get("/api/overlay/flood.png")
async def overlay_flood(
    region: str = Query("formosa"),
    level: float = Query(10.14, ge=4.0, le=14.0),
    mode: str = Query("connected", pattern="^(connected|bathtub)$"),
):
    rid = _norm_reg(region)
    q_lvl = round(level * 20.0) / 20.0
    png = elev_engine.render_flood_level_png(rid, q_lvl, mode)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/flood-stats")
async def flood_stats(
    region: str = Query("formosa"),
    level: float = Query(10.14, ge=4.0, le=14.0),
    mode: str = Query("connected", pattern="^(connected|bathtub)$"),
):
    rid = _norm_reg(region)
    return elev_engine.flood_stats(rid, level, mode)


@app.get("/api/barrios/ranking")
async def barrios_ranking(region: str = Query("formosa")):
    rid = _norm_reg(region)
    live = await live_service.get_all()
    lvl = live["live_levels_by_region"].get(rid, live["puerto_formosa_live_m"])
    return {
        "region": rid,
        "live_level_m": lvl,
        "barrios": elev_engine.get_live_barrio_ranking(rid, lvl),
    }


@app.get("/api/geojson/renabap")
async def geojson_renabap(region: str = Query("formosa")):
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


@app.get("/api/geojson/ign-benchmarks")
async def geojson_ign_benchmarks(region: str = Query("formosa")):
    return JSONResponse(elev_engine.get_region(_norm_reg(region)).benchmarks)


@app.get("/api/geojson/defenses")
async def geojson_defenses(region: str = Query("formosa")):
    return JSONResponse(elev_engine.get_region(_norm_reg(region)).defenses_waterways)


@app.get("/api/geojson/emergency-facilities")
async def geojson_emergency_facilities():
    return JSONResponse(elev_engine.emergency_facilities)


@app.get("/api/rainviewer")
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


@app.get("/api/reports")
async def list_reports():
    return {
        "categories": VALID_CATEGORIES,
        "disclaimer": "Reportes comunitarios cargados por vecinos (no verificados oficialmente). Ante emergencias llame al 103 o 911.",
        "reports": report_store.list_active(max_age_hours=72),
    }


@app.post("/api/reports")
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
        "version": "3.2.0",
        "updated_at_art": live["updated_at_art"],
        "is_seed_cache": live["is_seed_cache"],
        "last_refresh_ms": live["last_refresh_ms"],
        "pna_source": live["pna"].get("source", "Prefectura Naval Argentina"),
        "weather_provider": live["weather_flood"].get("weather_provider", "Open-Meteo"),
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
            "weather_coupled_predictor": "INA cal 312 central + decaying live PNA bias (0.94^day) + lagged basin excess rainfall impulse (0.45*Formosa + 0.55*Asuncion, 2-day lag, capped at +0.35 m)",
            "doppler_radar": "RainViewer Live Precipitation Radar Tile API (past 2h animated mosaic)",
        },
    }


@app.get("/api/export/barrios.csv")
async def export_barrios_csv(region: str = Query("formosa")):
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


@app.get("/api/export/barrios.json")
async def export_barrios_json(region: str = Query("formosa")):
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
        .replace("__INITIAL_ROUTE_SCRIPT__", init_js)
    )
    return HTMLResponse(content=html, headers={"Cache-Control": "public, max-age=120"})


@app.get("/robots.txt", response_class=PlainTextResponse)
async def robots_txt():
    return (
        "User-agent: *\n"
        "Allow: /\n"
        "Disallow: /api/overlay/\n"
        f"Sitemap: {SITE_URL}/sitemap.xml\n"
    )


@app.get("/sitemap.xml")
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


@app.get("/favicon.ico")
async def favicon():
    return FileResponse(os.path.join(STATIC_DIR, "favicon.svg"), media_type="image/svg+xml")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.api_route("/", methods=["GET", "HEAD"])
async def index():
    return _render_seo_page("home")


@app.api_route("/zona/{slug}", methods=["GET", "HEAD"])
async def zona_landing(slug: str):
    return _render_seo_page(slug if slug in SEO_LANDINGS else "home")


@app.api_route("/emergencias", methods=["GET", "HEAD"])
async def emergencias_landing():
    return _render_seo_page("emergencias")
