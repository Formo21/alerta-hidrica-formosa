"""
Multi-Region (<1 ms) Bare-Earth Calibrated Elevation & Hydro-Connected Flood Engine.
Regions:
  1. `formosa`  — Formosa Capital + Mojon de Fierro + Virgen del Carmen + Lote Rural 222 + Pueblo de Dios
                  (19 IGN High-Precision BMs: RMSE = 0.447 m, MAD = 0.227 m, zero = 47.30 m IGN)
  2. `clorinda` — Clorinda + Puerto Pilcomayo (1983 record broken: 9.44 m vs 9.22 m)
                  (8 IGN High-Precision BMs: RMSE = 0.398 m, MAD = 0.228 m, zero = 52.36 m IGN)
Includes real hydraulic connectivity (connected-component flood-fill from Sentinel-1C river seeds)
vs bathtub breach mode, plus live dynamic barrio risk recalculation.
"""

import io
import json
import math
import os
from functools import lru_cache
from typing import Any, Dict, List, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import label as cc_label

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")

REGION_CONFIGS: Dict[str, Dict[str, Any]] = {
    "formosa": {
        "id": "formosa",
        "nombre": "Formosa Capital + Expansión Sur/Norte",
        "subtitulo": "Mojón de Fierro · Capital · Virgen del Carmen · Lote 222 · Pueblo de Dios",
        "puerto_pna": "FORMOSA",
        "center": [-26.200, -58.215],
        "zoom": 12,
        "cero_ign_m": 47.30,
        "alerta_m": 7.80,
        "evacuacion_m": 8.30,
        "ref_24dic_m": 9.69,
        "record_1983_m": 10.73,
        "defensa_m": 11.70,
        "seguridad_m": 12.20,
        "slider_min": 7.50,
        "slider_max": 12.60,
        "defenses_file": "defenses_and_waterways.geojson",
    },
    "clorinda": {
        "id": "clorinda",
        "nombre": "Clorinda + Puerto Pilcomayo",
        "subtitulo": "Récord histórico 1983 (9,22 m) superado · Anillo de defensa Pilcomayo",
        "puerto_pna": "PILCOMAYO",
        "center": [-25.302, -57.715],
        "zoom": 13,
        "cero_ign_m": 52.36,
        "alerta_m": 5.35,
        "evacuacion_m": 6.00,
        "ref_24dic_m": 9.22,
        "record_1983_m": 9.22,
        "defensa_m": 10.24,
        "seguridad_m": 10.79,
        "slider_min": 5.50,
        "slider_max": 11.50,
        "defenses_file": "defenses_clorinda.geojson",
    },
    "herradura": {
        "id": "herradura",
        "nombre": "Herradura + Banco Payaguá + Tatané",
        "subtitulo": "Laguna Herradura · Banco Payaguá (+78,4 km² SAR 19→24/12) · Ref. Pto. Formosa",
        "puerto_pna": "FORMOSA",
        "center": [-26.525, -58.295],
        "zoom": 12,
        "cero_ign_m": 45.80,
        "alerta_m": 7.80,
        "evacuacion_m": 8.30,
        "ref_24dic_m": 9.69,
        "record_1983_m": 10.73,
        "defensa_m": 11.70,
        "seguridad_m": 12.20,
        "slider_min": 7.00,
        "slider_max": 12.60,
        "defenses_file": "defenses_herradura.geojson",
    },
}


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


def _pct_below_from_quantiles(qs: List[float], level_m: float) -> float:
    if not qs:
        return 0.0
    # 41 quantiles from 0% to 100% (step 2.5%)
    arr = np.asarray(qs, dtype=np.float32)
    pcts = np.linspace(0.0, 100.0, len(arr))
    if level_m <= arr[0]:
        return 0.0
    if level_m >= arr[-1]:
        return 100.0
    return round(float(np.interp(level_m, arr, pcts)), 1)


class RegionGrid:
    def __init__(self, reg_id: str) -> None:
        self.id = reg_id
        self.cfg = REGION_CONFIGS[reg_id]
        npz = np.load(os.path.join(DATA_DIR, f"{reg_id}_dem_cal_esc.npz"))
        self.esc: np.ndarray = npz["esc_f16"].astype(np.float32)
        self.w24: np.ndarray = npz["w24_u8"]
        self.w19: np.ndarray = npz["w19_u8"]
        b = npz["bounds"]
        self.minlon, self.minlat, self.maxlon, self.maxlat = float(b[0]), float(b[1]), float(b[2]), float(b[3])
        self.cero_ign: float = float(npz["cero_ign"][0])
        self.h, self.w = self.esc.shape
        self.dlon = (self.maxlon - self.minlon) / self.w
        self.dlat = (self.maxlat - self.minlat) / self.h
        self.px_km2 = (self.dlat * 111.0) * (self.dlon * 111.32 * math.cos(math.radians((self.minlat + self.maxlat) / 2.0)))

        # River / active floodplain seed mask (Sentinel-1C water OR ultra-low river channel)
        self.river_seeds: np.ndarray = (self.w24 > 0) | (self.esc < (self.cfg["alerta_m"] - 1.5))

        with open(os.path.join(DATA_DIR, f"ign_benchmarks_{reg_id}.geojson"), encoding="utf-8") as f:
            self.benchmarks = json.load(f)
        with open(os.path.join(DATA_DIR, f"renabap_{reg_id}.geojson"), encoding="utf-8") as f:
            self.renabap = json.load(f)
        with open(os.path.join(DATA_DIR, self.cfg["defenses_file"]), encoding="utf-8") as f:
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
        c = self.cfg
        ref24 = min(c["ref_24dic_m"], live_level)
        if esc_m < ref24:
            return {
                "codigo": "EXTREMO",
                "etiqueta": f"Alto riesgo extremo (< {ref24:.2f} m)",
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
        if esc_m < c["record_1983_m"]:
            return {
                "codigo": "BAJO_1983",
                "etiqueta": f"Bajo récord histórico 1983 ({c['record_1983_m']:.2f} m) — Requiere defensa intacta",
                "color": "#f2a679",
                "nivel_riesgo": 3,
            }
        if esc_m < c["defensa_m"]:
            return {
                "codigo": "APTA_SI_NO_1983",
                "etiqueta": f"Entre récord 1983 y cota defensa ({c['record_1983_m']:.2f}–{c['defensa_m']:.2f} m)",
                "color": "#d4a017",
                "nivel_riesgo": 2,
            }
        if esc_m < c["seguridad_m"]:
            return {
                "codigo": "MEDIANAMENTE_APTA",
                "etiqueta": f"Medianamente apta (sobre defensa {c['defensa_m']:.2f} m)",
                "color": "#689f38",
                "nivel_riesgo": 1,
            }
        return {
            "codigo": "MEJORES_APTITUDES",
            "etiqueta": f"Mejores aptitudes (> {c['seguridad_m']:.2f} m — sobre cota de seguridad)",
            "color": "#2e7d32",
            "nivel_riesgo": 0,
        }


class MultiRegionElevationEngine:
    def __init__(self) -> None:
        self.regions: Dict[str, RegionGrid] = {
            "formosa": RegionGrid("formosa"),
            "clorinda": RegionGrid("clorinda"),
            "herradura": RegionGrid("herradura"),
        }
        with open(os.path.join(DATA_DIR, "calibration_audit.json"), encoding="utf-8") as f:
            self.calibration_audit = json.load(f)
        with open(os.path.join(DATA_DIR, "emergency_facilities.geojson"), encoding="utf-8") as f:
            self.emergency_facilities = json.load(f)

    def get_region(self, reg_id: str) -> RegionGrid:
        return self.regions.get(reg_id, self.regions["formosa"])

    def detect_region(self, lat: float, lon: float) -> Optional[RegionGrid]:
        for r in self.regions.values():
            if r.in_bounds(lat, lon):
                return r
        return None

    def get_regions_metadata(self) -> Dict[str, Any]:
        out = {}
        for rid, r in self.regions.items():
            aud = self.calibration_audit.get(rid, {})
            out[rid] = {
                **r.cfg,
                "bounds": [[r.minlat, r.minlon], [r.maxlat, r.maxlon]],
                "shape": [r.h, r.w],
                "n_barrios_renabap": len(r.renabap["features"]),
                "n_benchmarks_ign": len(r.benchmarks["features"]),
                "rmse_m": aud.get("rmse_m"),
                "mad_m": aud.get("mad_m"),
                "sar_water_24dic_km2": aud.get("sar_water_24dic_km2"),
                "sar_new_flood_km2": aud.get("sar_new_flood_km2"),
            }
        return out

    def query_point(self, lat: float, lon: float, live_levels: Dict[str, float], forecast_peaks: Dict[str, float], override_level: Optional[float] = None) -> Dict[str, Any]:
        reg = self.detect_region(lat, lon)
        if reg is None:
            return {
                "in_bounds": False,
                "lat": lat,
                "lon": lon,
                "error": "Coordenada fuera de los dominios calibrados (Formosa Capital/Sur/Norte y Clorinda/Pilcomayo).",
            }

        live_level = override_level if override_level is not None else live_levels.get(reg.id, reg.cfg["ref_24dic_m"])
        fc_peak = forecast_peaks.get(reg.id, live_level)
        esc_m = reg.sample_esc(lat, lon)
        ign_m = esc_m + reg.cero_ign
        aud = self.calibration_audit.get(reg.id, {})

        r = int(round((reg.maxlat - lat) / reg.dlat))
        c = int(round((lon - reg.minlon) / reg.dlon))
        r0, r1 = max(0, r - 2), min(reg.h, r + 3)
        c0, c1 = max(0, c - 2), min(reg.w, c + 3)
        patch = reg.esc[r0:r1, c0:c1]
        sar24_here = bool(reg.w24[min(reg.h - 1, max(0, r)), min(reg.w - 1, max(0, c))] > 0)
        sar24_near_pct = float(np.mean(reg.w24[r0:r1, c0:c1] > 0) * 100.0)
        sar19_here = bool(reg.w19[min(reg.h - 1, max(0, r)), min(reg.w - 1, max(0, c))] > 0)

        # Nearest IGN High-Precision Benchmark
        best_bm = None
        best_bm_d = 9999.0
        for ft in reg.benchmarks["features"]:
            blon, blat = ft["geometry"]["coordinates"][:2]
            d = _haversine_km(lat, lon, blat, blon)
            if d < best_bm_d:
                best_bm_d = d
                best_bm = {**ft["properties"], "lat": blat, "lon": blon, "distancia_km": round(d, 2)}

        # RENABAP containment or nearest
        inside_barrio = None
        nearest_barrio = None
        nearest_d = 9999.0
        for ft in reg.renabap["features"]:
            p = ft["properties"]
            if _point_in_geom(lon, lat, ft["geometry"]):
                pct_now = _pct_below_from_quantiles(p.get("elev_quantiles_41", []), live_level)
                inside_barrio = {k: v for k, v in p.items() if k != "elev_quantiles_41"}
                inside_barrio["pct_lt_actual"] = pct_now
                break
            d = _haversine_km(lat, lon, p["lat"], p["lon"])
            if d < nearest_d:
                nearest_d = d
                nearest_barrio = {
                    "nombre": p["nombre"],
                    "familias": p.get("familias"),
                    "cota_med": p.get("cota_med"),
                    "distancia_km": round(d, 2),
                }

        # Hydraulic advisory tailored per region & sector
        if reg.id == "clorinda":
            outside_ring = (lat < -25.335) or (lon > -57.690)
            if esc_m < live_level:
                zone_advisory = (
                    f"Clorinda / Pilcomayo: terreno {live_level - esc_m:.2f} m POR DEBAJO del nivel actual ({live_level:.2f} m, récord histórico superado). "
                    "Dependencia crítica del anillo de defensa de Clorinda y estaciones de bombeo."
                )
            else:
                zone_advisory = "Sector elevado en Clorinda por encima del nivel actual del río Pilcomayo/Paraguay. Vigilar drenajes pluviales y estado de terraplenes."
        elif reg.id == "herradura":
            outside_ring = True
            if lat < -26.58:
                zone_advisory = "Sector Banco Payaguá / Río Paraguay Sur: zona ribereña baja sin anillo de defensa urbano, con anegamiento directo por crecida."
            elif esc_m < live_level:
                zone_advisory = "Entorno Laguna Herradura / riachos: terreno por debajo del nivel actual equivalente de crecida. Vigilar accesos y desbordes."
            else:
                zone_advisory = "Albardón alto de Herradura / corredor RN 11 (Tatané): terreno por encima del nivel actual de crecida."
        else:
            outside_ring = (lat < -26.222) or (lon < -58.268) or (lat > -26.105)
            if lat > -26.090:
                zone_advisory = "Sector Norte (Mojón de Fierro / Boca Riacho Pilagá): zona periurbana ribereña FUERA del anillo de defensa principal."
            elif lat < -26.235 and lon < -58.220:
                zone_advisory = "Sector Sur (Virgen del Carmen / Riacho San Hilario): FUERA del anillo de defensa urbano principal. Sujeto a remanso del Riacho San Hilario y lluvias locales."
            elif lat < -26.212 and lon < -58.270:
                zone_advisory = "Sector Suroeste (Pueblo de Dios / Lote Rural 222): terraza alta (>12,20 m), pero vigilar anegamiento de caminos vecinales hacia el Riacho San Hilario y RN 11."
            elif esc_m < reg.cfg["record_1983_m"]:
                zone_advisory = "Zona urbana/periurbana bajo el récord histórico de 1983 (10,73 m): su resguardo depende del anillo de defensa y bombeo pluvial continuo."
            else:
                zone_advisory = "Terreno por encima del récord histórico de 1983 (10,73 m). En tormentas fuertes vigilar escurrimiento pluvial local."

        apt = reg.classify_aptitud(esc_m, live_level)
        return {
            "in_bounds": True,
            "region": reg.id,
            "region_nombre": reg.cfg["nombre"],
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "cota_escala_m": round(esc_m, 2),
            "cota_ign_m": round(ign_m, 2),
            "incertidumbre_mad_m": aud.get("mad_m", 0.23),
            "entorno_150m": {
                "min_m": round(float(np.min(patch)), 2),
                "med_m": round(float(np.median(patch)), 2),
                "max_m": round(float(np.max(patch)), 2),
            },
            "margenes_m": {
                "vs_actual_pna": round(esc_m - live_level, 2),
                "vs_pronostico_pico": round(esc_m - fc_peak, 2),
                "vs_record_1983": round(esc_m - reg.cfg["record_1983_m"], 2),
                "vs_defensa": round(esc_m - reg.cfg["defensa_m"], 2),
                "vs_seguridad": round(esc_m - reg.cfg["seguridad_m"], 2),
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

    def compute_profile(self, reg_id: str, lat1: float, lon1: float, lat2: float, lon2: float, steps: int = 100) -> Dict[str, Any]:
        reg = self.detect_region(lat1, lon1) or self.get_region(reg_id)
        total_km = _haversine_km(lat1, lon1, lat2, lon2)
        pts = []
        for i in range(steps + 1):
            t = i / steps
            la = lat1 + t * (lat2 - lat1)
            lo = lon1 + t * (lon2 - lon1)
            e = reg.sample_esc(la, lo)
            r = int(round((reg.maxlat - la) / reg.dlat))
            c = int(round((lo - reg.minlon) / reg.dlon))
            w = False
            if 0 <= r < reg.h and 0 <= c < reg.w:
                w = bool(reg.w24[r, c] > 0)
            pts.append({
                "dist_km": round(t * total_km, 3),
                "lat": round(la, 5),
                "lon": round(lo, 5),
                "cota_escala_m": round(e, 2) if e is not None else None,
                "cota_ign_m": round(e + reg.cero_ign, 2) if e is not None else None,
                "agua_s1c": w,
            })
        return {
            "region": reg.id,
            "record_1983_m": reg.cfg["record_1983_m"],
            "seguridad_m": reg.cfg["seguridad_m"],
            "total_km": round(total_km, 2),
            "points": pts,
        }

    @lru_cache(maxsize=32)
    def render_aptitud_png(self, reg_id: str, live_level_q: float) -> bytes:
        """Dynamically renders 6-class GEOFOR-style terrain aptitude anchored to LIVE PNA height."""
        reg = self.get_region(reg_id)
        c = reg.cfg
        ref24 = min(c["ref_24dic_m"], live_level_q)
        rec83 = max(c["record_1983_m"], live_level_q)
        esc = reg.esc

        rgba = np.zeros((reg.h, reg.w, 4), dtype=np.uint8)
        # 6 classes from high to low
        rgba[esc >= c["seguridad_m"]] = [78, 168, 109, 196]                                  # Dark green
        rgba[(esc >= c["defensa_m"]) & (esc < c["seguridad_m"])] = [183, 223, 150, 196]      # Light green
        rgba[(esc >= rec83) & (esc < c["defensa_m"])] = [245, 233, 159, 196]                 # Yellow
        rgba[(esc >= live_level_q) & (esc < rec83)] = [242, 166, 121, 200]                   # Orange
        rgba[(esc >= ref24) & (esc < live_level_q)] = [224, 90, 71, 212]                     # Bright red (exceeded recently!)
        rgba[esc < ref24] = [176, 42, 55, 215]                                               # Deep crimson

        img = Image.fromarray(rgba, mode="RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG", compress_level=4)
        return buf.getvalue()

    def _compute_connected_mask(self, reg: RegionGrid, level_m: float):
        below = reg.esc < level_m
        # Connected components (8-connectivity via 3x3 structure)
        lbl, n_comp = cc_label(below, structure=np.ones((3, 3), dtype=np.int8))
        if n_comp == 0:
            return below, np.zeros_like(below)
        seed_labels = np.unique(lbl[reg.river_seeds & below])
        seed_labels = seed_labels[seed_labels > 0]
        if seed_labels.size == 0:
            return np.zeros_like(below), below
        connected = np.isin(lbl, seed_labels)
        isolated = below & (~connected)
        return connected, isolated

    @lru_cache(maxsize=96)
    def render_flood_level_png(self, reg_id: str, level_q: float, mode: str = "connected") -> bytes:
        """
        Renders dynamic flood simulation overlay:
          - mode='connected': hydrologically connected to river/SAR seeds (yellow->orange->crimson->blue)
            PLUS isolated low pockets behind levees/ridges in translucent violet (pluvial/pumping zone).
          - mode='bathtub': pure elevation threshold (levee breach / worst-case scenario).
        """
        reg = self.get_region(reg_id)
        depth = level_q - reg.esc
        rgba = np.zeros((reg.h, reg.w, 4), dtype=np.uint8)

        if mode == "connected":
            flooded, isolated = self._compute_connected_mask(reg, level_q)
            rgba[isolated] = [139, 92, 246, 155]  # Violet: protected/isolated low pocket (pumping/pluvial risk)
        else:
            flooded = depth > 0.0

        m1 = flooded & (depth > 0.0) & (depth <= 0.5)
        m2 = flooded & (depth > 0.5) & (depth <= 1.5)
        m3 = flooded & (depth > 1.5) & (depth <= 3.0)
        m4 = flooded & (depth > 3.0)

        rgba[m1] = [255, 193, 7, 185]     # 0 - 0.5 m
        rgba[m2] = [255, 87, 34, 208]     # 0.5 - 1.5 m
        rgba[m3] = [198, 40, 40, 224]     # 1.5 - 3.0 m
        rgba[m4] = [13, 71, 161, 232]     # > 3.0 m

        img = Image.fromarray(rgba, mode="RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG", compress_level=3)
        return buf.getvalue()

    @lru_cache(maxsize=48)
    def render_uncertainty_png(self, reg_id: str, level_q: float) -> bytes:
        """Renders diagonal amber stripe geodesic uncertainty band (|esc - level| <= MAD IGN)."""
        reg = self.get_region(reg_id)
        mad = float(self.calibration_audit.get(reg_id, {}).get("mad_m", 0.23))
        band = np.abs(reg.esc - level_q) <= mad
        rgba = np.zeros((reg.h, reg.w, 4), dtype=np.uint8)
        if np.any(band):
            yy, xx = np.indices((reg.h, reg.w))
            stripe = ((xx + yy) & 7) < 3
            rgba[band & stripe] = [245, 158, 11, 185]
            rgba[band & (~stripe)] = [245, 158, 11, 70]
        img = Image.fromarray(rgba, mode="RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG", compress_level=4)
        return buf.getvalue()

    def flood_stats(self, reg_id: str, level_m: float, mode: str = "connected") -> Dict[str, Any]:
        reg = self.get_region(reg_id)
        total_km2 = float(reg.esc.size * reg.px_km2)
        if mode == "connected":
            conn, iso = self._compute_connected_mask(reg, level_m)
            conn_km2 = float(np.sum(conn) * reg.px_km2)
            iso_km2 = float(np.sum(iso) * reg.px_km2)
            return {
                "region": reg_id,
                "mode": "connected",
                "level_m": round(level_m, 2),
                "area_below_km2": round(conn_km2, 2),
                "area_isolated_km2": round(iso_km2, 2),
                "pct_domain": round(conn_km2 / total_km2 * 100.0, 1),
                "pct_isolated": round(iso_km2 / total_km2 * 100.0, 1),
            }
        below_km2 = float(np.sum(reg.esc < level_m) * reg.px_km2)
        return {
            "region": reg_id,
            "mode": "bathtub",
            "level_m": round(level_m, 2),
            "area_below_km2": round(below_km2, 2),
            "area_isolated_km2": 0.0,
            "pct_domain": round(below_km2 / total_km2 * 100.0, 1),
            "pct_isolated": 0.0,
        }

    def get_live_barrio_ranking(self, reg_id: str, live_level: float) -> List[Dict[str, Any]]:
        reg = self.get_region(reg_id)
        rows = []
        for ft in reg.renabap["features"]:
            p = ft["properties"]
            qs = p.get("elev_quantiles_41", [])
            pct_now = _pct_below_from_quantiles(qs, live_level) if qs else p.get("pct_lt_live", 0.0)
            pct_83 = _pct_below_from_quantiles(qs, reg.cfg["record_1983_m"]) if qs else p.get("pct_lt_1983", 0.0)
            rows.append({
                "id_renabap": p.get("id_renabap"),
                "region": reg_id,
                "nombre": p.get("nombre"),
                "localidad": p.get("localidad"),
                "familias": p.get("familias"),
                "viviendas": p.get("viviendas"),
                "cota_p10": p.get("cota_p10"),
                "cota_med": p.get("cota_med"),
                "cota_p90": p.get("cota_p90"),
                "pct_lt_actual": pct_now,
                "pct_lt_1983": pct_83,
                "pct_ge_seg": p.get("pct_ge_seg"),
                "sar_water_24_pct": p.get("sar_water_24_pct"),
                "lat": p.get("lat"),
                "lon": p.get("lon"),
            })
        rows.sort(key=lambda x: (x["pct_lt_actual"], x.get("familias") or 0), reverse=True)
        return rows

    def find_nearest_safe(self, lat: float, lon: float, acopio_centers: List[Dict[str, Any]]) -> Dict[str, Any]:
        """
        Finds in < 3 ms the nearest dry high-ground safe point (>= seguridad_m and outside S1C water),
        plus nearest verified Hospital/Health Center and nearest Centro de Acopio.
        """
        reg = self.detect_region(lat, lon)
        if reg is None:
            return {"found": False, "error": "Punto fuera de las regiones calibradas."}

        target_cota = reg.cfg["seguridad_m"]
        safe_mask = (reg.esc >= target_cota) & (reg.w24 == 0)
        # Fallback to >= defensa_m if seguridad_m is sparse
        if not np.any(safe_mask):
            target_cota = reg.cfg["defensa_m"]
            safe_mask = (reg.esc >= target_cota) & (reg.w24 == 0)

        r_cur = (reg.maxlat - lat) / reg.dlat
        c_cur = (lon - reg.minlon) / reg.dlon
        cur_esc = reg.sample_esc(lat, lon)

        # Subsample safe pixels by 2 for < 2 ms exact Euclidean search
        ys, xs = np.where(safe_mask[::2, ::2])
        ys = ys * 2
        xs = xs * 2
        cos_lat = math.cos(math.radians(lat))
        d_km_sq = (((ys - r_cur) * reg.dlat * 111.0) ** 2) + (((xs - c_cur) * reg.dlon * 111.32 * cos_lat) ** 2)
        idx = int(np.argmin(d_km_sq))
        ry, cx = int(ys[idx]), int(xs[idx])
        safe_lat = reg.maxlat - ry * reg.dlat
        safe_lon = reg.minlon + cx * reg.dlon
        safe_esc = float(reg.esc[ry, cx])
        dist_km = float(math.sqrt(d_km_sq[idx]))

        # Cardinal bearing
        dy = safe_lat - lat
        dx = (safe_lon - lon) * cos_lat
        ang = (math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0
        dirs = ["Norte", "Noreste", "Este", "Sureste", "Sur", "Suroeste", "Oeste", "Noroeste"]
        rumbo = dirs[int((ang + 22.5) // 45) % 8]

        # Nearest Hospital / Health Center
        best_hosp, best_hd = None, 9999.0
        for ft in self.emergency_facilities.get("features", []):
            if ft["properties"].get("amenity") == "hospital":
                hlon, hlat = ft["geometry"]["coordinates"][:2]
                hd = _haversine_km(lat, lon, hlat, hlon)
                if hd < best_hd:
                    best_hd = hd
                    best_hosp = {"nombre": ft["properties"]["name"], "lat": hlat, "lon": hlon, "distancia_km": round(hd, 2)}

        # Nearest Acopio Center
        best_ac, best_ad = None, 9999.0
        for a in acopio_centers:
            ad = _haversine_km(lat, lon, a["lat"], a["lon"])
            if ad < best_ad:
                best_ad = ad
                best_ac = {"nombre": a["nombre"], "direccion": a["direccion"], "lat": a["lat"], "lon": a["lon"], "distancia_km": round(ad, 2)}

        return {
            "found": True,
            "region": reg.id,
            "already_safe": bool(cur_esc is not None and cur_esc >= target_cota),
            "origin": {"lat": round(lat, 6), "lon": round(lon, 6), "cota_escala_m": round(cur_esc, 2) if cur_esc else None},
            "safe_point": {
                "lat": round(safe_lat, 6),
                "lon": round(safe_lon, 6),
                "cota_escala_m": round(safe_esc, 2),
                "cota_ign_m": round(safe_esc + reg.cero_ign, 2),
                "umbral_seguridad_m": target_cota,
                "distancia_km": round(dist_km, 2),
                "rumbo": rumbo,
                "caminando_min": max(1, int(round(dist_km / 4.5 * 60))),
                "gmaps_url": f"https://www.google.com/maps/dir/?api=1&origin={lat:.6f},{lon:.6f}&destination={safe_lat:.6f},{safe_lon:.6f}&travelmode=driving",
            },
            "nearest_hospital": best_hosp,
            "nearest_acopio": best_ac,
        }
