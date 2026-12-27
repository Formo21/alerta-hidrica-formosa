"""
Fast (<1 ms) Bare-Earth Calibrated Elevation Engine for Formosa Capital & SW Expansion.
Uses Copernicus DEM GLO-30 filtered to bare earth and geodetically anchored to
14 IGN High-Precision Leveling Benchmarks (RMSE = 0.436 m, MAD = 0.301 m,
Puerto Formosa gauge zero = 47.30 m IGN).
Zero heavy GIS dependencies (only numpy + Pillow) for instant Render deployment.
"""

import io
import json
import math
import os
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _point_in_ring(lon: float, lat: float, ring: List[List[float]]) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-15) + xi):
            inside = not inside
        j = i
    return inside


def _point_in_geom(lon: float, lat: float, geom: Dict[str, Any]) -> bool:
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    if gtype == "Polygon":
        return _point_in_ring(lon, lat, coords[0])
    if gtype == "MultiPolygon":
        return any(_point_in_ring(lon, lat, poly[0]) for poly in coords)
    return False


class ElevationEngine:
    def __init__(self) -> None:
        npz = np.load(os.path.join(DATA_DIR, "formosa_dem_cal_esc.npz"))
        self.esc: np.ndarray = npz["esc_f16"].astype(np.float32)
        self.w24: np.ndarray = npz["w24_u8"]
        self.w19: np.ndarray = npz["w19_u8"]
        b = npz["bounds"]
        self.minlon, self.minlat, self.maxlon, self.maxlat = float(b[0]), float(b[1]), float(b[2]), float(b[3])
        self.cero_ign: float = float(npz["cero_ign"][0])
        self.h, self.w = self.esc.shape
        self.dlon = (self.maxlon - self.minlon) / self.w
        self.dlat = (self.maxlat - self.minlat) / self.h

        with open(os.path.join(DATA_DIR, "ign_benchmarks_formosa.geojson"), encoding="utf-8") as f:
            self.benchmarks = json.load(f)
        with open(os.path.join(DATA_DIR, "renabap_formosa_enriched.geojson"), encoding="utf-8") as f:
            self.renabap = json.load(f)
        with open(os.path.join(DATA_DIR, "defenses_and_waterways.geojson"), encoding="utf-8") as f:
            self.defenses_waterways = json.load(f)

    def in_bounds(self, lat: float, lon: float) -> bool:
        return (self.minlat <= lat <= self.maxlat) and (self.minlon <= lon <= self.maxlon)

    def sample_esc(self, lat: float, lon: float) -> Optional[float]:
        if not self.in_bounds(lat, lon):
            return None
        r = (self.maxlat - lat) / self.dlat
        c = (lon - self.minlon) / self.dlon
        r0 = max(0, min(self.h - 2, int(math.floor(r))))
        c0 = max(0, min(self.w - 2, int(math.floor(c))))
        dr = max(0.0, min(1.0, r - r0))
        dc = max(0.0, min(1.0, c - c0))
        v = (
            self.esc[r0, c0] * (1 - dr) * (1 - dc)
            + self.esc[r0, c0 + 1] * (1 - dr) * dc
            + self.esc[r0 + 1, c0] * dr * (1 - dc)
            + self.esc[r0 + 1, c0 + 1] * dr * dc
        )
        return float(v)

    def classify_aptitud(self, esc_m: float, live_level: float) -> Dict[str, Any]:
        if esc_m < 9.69:
            return {
                "codigo": "EXTREMO",
                "etiqueta": "Alto riesgo extremo (< 9,69 m — bajo nivel 24/12)",
                "color": "#b02a37",
                "nivel_riesgo": 5,
            }
        if esc_m < live_level:
            return {
                "codigo": "CRITICO_HOY",
                "etiqueta": f"CRÍTICO: Bajo el nivel ACTUAL del río ({live_level:.2f} m)",
                "color": "#e05a47",
                "nivel_riesgo": 4,
            }
        if esc_m < 10.73:
            return {
                "codigo": "BAJO_1983",
                "etiqueta": "Bajo récord histórico 1983 (10,73 m) — Requiere defensa intacta",
                "color": "#f2a679",
                "nivel_riesgo": 3,
            }
        if esc_m < 11.70:
            return {
                "codigo": "APTA_SI_NO_1983",
                "etiqueta": "Apta si el río no supera récord 1983 (10,73–11,70 m)",
                "color": "#d4a017",
                "nivel_riesgo": 2,
            }
        if esc_m < 12.20:
            return {
                "codigo": "MEDIANAMENTE_APTA",
                "etiqueta": "Medianamente apta (sobre defensa original 11,70 m)",
                "color": "#689f38",
                "nivel_riesgo": 1,
            }
        return {
            "codigo": "MEJORES_APTITUDES",
            "etiqueta": "Mejores aptitudes (> 12,20 m — sobre cota de seguridad)",
            "color": "#2e7d32",
            "nivel_riesgo": 0,
        }

    def query_point(self, lat: float, lon: float, live_level: float = 10.14, forecast_peak: float = 10.75) -> Dict[str, Any]:
        if not self.in_bounds(lat, lon):
            return {
                "in_bounds": False,
                "lat": lat,
                "lon": lon,
                "error": f"Coordenada fuera del dominio calibrado (Lat {self.minlat:.3f} a {self.maxlat:.3f}, Lon {self.minlon:.3f} a {self.maxlon:.3f}).",
            }

        esc_m = self.sample_esc(lat, lon)
        ign_m = esc_m + self.cero_ign

        # Local 150m neighborhood stats (5x5 pixels ~ 135m)
        r = int(round((self.maxlat - lat) / self.dlat))
        c = int(round((lon - self.minlon) / self.dlon))
        r0, r1 = max(0, r - 2), min(self.h, r + 3)
        c0, c1 = max(0, c - 2), min(self.w, c + 3)
        patch = self.esc[r0:r1, c0:c1]
        sar24_here = bool(self.w24[min(self.h - 1, max(0, r)), min(self.w - 1, max(0, c))] > 0)
        sar24_near_pct = float(np.mean(self.w24[r0:r1, c0:c1] > 0) * 100.0)
        sar19_here = bool(self.w19[min(self.h - 1, max(0, r)), min(self.w - 1, max(0, c))] > 0)

        # Nearest IGN High-Precision Benchmark
        best_bm = None
        best_bm_d = 9999.0
        for ft in self.benchmarks["features"]:
            blon, blat = ft["geometry"]["coordinates"][:2]
            d = _haversine_km(lat, lon, blat, blon)
            if d < best_bm_d:
                best_bm_d = d
                best_bm = {
                    **ft["properties"],
                    "lat": blat,
                    "lon": blon,
                    "distancia_km": round(d, 2),
                }

        # Check RENABAP polygon containment or nearest
        inside_barrio = None
        nearest_barrio = None
        nearest_d = 9999.0
        for ft in self.renabap["features"]:
            p = ft["properties"]
            if _point_in_geom(lon, lat, ft["geometry"]):
                inside_barrio = p
                break
            d = _haversine_km(lat, lon, p["lat"], p["lon"])
            if d < nearest_d:
                nearest_d = d
                nearest_barrio = {**p, "distancia_km": round(d, 2)}

        # Check southern periurban / outside main urban defense ring advisory
        outside_ring = (lat < -26.222) or (lon < -58.268)
        zone_advisory = ""
        if lat < -26.235 and lon < -58.220:
            zone_advisory = "Sector sur / entorno Virgen del Carmen y Riacho San Hilario: FUERA del anillo de defensa urbano principal. Sujeto a remanso del Riacho San Hilario y lluvias locales."
        elif lat < -26.212 and lon < -58.270:
            zone_advisory = "Sector suroeste (Pueblo de Dios / Lote Rural 222): terraza alta (>12,20 m), pero vigilar anegamiento de accesos rurales hacia el Riacho San Hilario y RN 11."
        elif esc_m < 10.73:
            zone_advisory = "Zona urbana/periurbana con cota por debajo del récord 1983 (10,73 m): su seguridad depende de la integridad del anillo de defensa y del bombeo pluvial continuo."
        else:
            zone_advisory = "Terreno por encima del récord histórico de 1983 (10,73 m). En tormentas fuertes (>40 mm) vigilar escurrimiento pluvial local."

        apt = self.classify_aptitud(esc_m, live_level)
        return {
            "in_bounds": True,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "cota_escala_m": round(esc_m, 2),
            "cota_ign_m": round(ign_m, 2),
            "incertidumbre_mad_m": 0.30,
            "entorno_150m": {
                "min_m": round(float(np.min(patch)), 2),
                "med_m": round(float(np.median(patch)), 2),
                "max_m": round(float(np.max(patch)), 2),
            },
            "margenes_m": {
                "vs_actual_pna": round(esc_m - live_level, 2),
                "vs_pronostico_pico": round(esc_m - forecast_peak, 2),
                "vs_record_1983": round(esc_m - 10.73, 2),
                "vs_defensa_1170": round(esc_m - 11.70, 2),
                "vs_seguridad_1220": round(esc_m - 12.20, 2),
            },
            "clasificacion": apt,
            "sentinel1_sar": {
                "agua_24dic_en_punto": sar24_here,
                "agua_19dic_en_punto": sar19_here,
                "agua_24dic_entorno_150m_pct": round(sar24_near_pct, 1),
            },
            "fuera_anillo_defensa_urbano": outside_ring,
            "aviso_hidraulico": zone_advisory,
            "punto_fijo_ign_cercano": best_bm,
            "barrio_renabap_actual": inside_barrio,
            "barrio_renabap_cercano": nearest_barrio if inside_barrio is None else None,
        }

    def compute_profile(self, lat1: float, lon1: float, lat2: float, lon2: float, steps: int = 100) -> Dict[str, Any]:
        total_km = _haversine_km(lat1, lon1, lat2, lon2)
        pts = []
        for i in range(steps + 1):
            t = i / steps
            la = lat1 + t * (lat2 - lat1)
            lo = lon1 + t * (lon2 - lon1)
            e = self.sample_esc(la, lo)
            r = int(round((self.maxlat - la) / self.dlat))
            c = int(round((lo - self.minlon) / self.dlon))
            w = False
            if 0 <= r < self.h and 0 <= c < self.w:
                w = bool(self.w24[r, c] > 0)
            pts.append({
                "dist_km": round(t * total_km, 3),
                "lat": round(la, 5),
                "lon": round(lo, 5),
                "cota_escala_m": round(e, 2) if e is not None else None,
                "cota_ign_m": round(e + self.cero_ign, 2) if e is not None else None,
                "agua_s1c": w,
            })
        return {"total_km": round(total_km, 2), "points": pts}

    @lru_cache(maxsize=64)
    def render_flood_level_png(self, level_quantized: float) -> bytes:
        """
        Renders a fast transparent RGBA PNG showing all terrain below `level_quantized`
        colored by hydraulic depth (shallow yellow-orange -> deep crimson/indigo).
        Cached by 0.05m increments for instant interactive slider performance!
        """
        depth = level_quantized - self.esc
        rgba = np.zeros((self.h, self.w, 4), dtype=np.uint8)
        m1 = (depth > 0.0) & (depth <= 0.5)
        m2 = (depth > 0.5) & (depth <= 1.5)
        m3 = (depth > 1.5) & (depth <= 3.0)
        m4 = depth > 3.0

        rgba[m1] = [255, 193, 7, 175]     # 0 - 0.5 m: yellow-amber
        rgba[m2] = [255, 87, 34, 200]     # 0.5 - 1.5 m: deep orange-red
        rgba[m3] = [198, 40, 40, 218]     # 1.5 - 3.0 m: crimson
        rgba[m4] = [13, 71, 161, 228]     # > 3.0 m: deep water blue

        img = Image.fromarray(rgba, mode="RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG", compress_level=3)
        return buf.getvalue()

    def area_below_level_stats(self, level_m: float) -> Dict[str, Any]:
        px_km2 = (self.dlat * 111.0) * (self.dlon * 111.32 * math.cos(math.radians(-26.19)))
        below = self.esc < level_m
        area_km2 = float(np.sum(below) * px_km2)
        total_km2 = float(self.esc.size * px_km2)
        return {
            "level_m": round(level_m, 2),
            "area_below_km2": round(area_km2, 2),
            "pct_domain": round(area_km2 / total_km2 * 100.0, 1),
        }
