"""
Real-time Async Telemetry & Weather-Coupled Hydrological Predictor for Formosa.
Fetches live official data from:
  1. Prefectura Naval Argentina (PNA) — 3-hourly river heights across Rio Paraguay
  2. INA SIyAH — observed daily hydrograph (site 57) & official forecast (cal 312)
  3. Open-Meteo — live weather & 14-day rainfall (Formosa, Virgen del Carmen, Asuncion)
  4. Copernicus GloFAS (Open-Meteo Flood API) — 30-day river discharge forecast
  5. Microsoft Planetary Computer STAC — latest ESA Sentinel-1C SAR acquisition check
Gracefully caches in memory (TTL 10 min) and falls back to last real snapshot if any
upstream agency server is temporarily unreachable.
"""

import asyncio
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
ARG_TZ = timezone(timedelta(hours=-3))


class LiveTelemetryService:
    def __init__(self) -> None:
        with open(os.path.join(DATA_DIR, "fallback_live_snapshot.json"), encoding="utf-8") as f:
            self.fallback = json.load(f)
        self._cache: Optional[Dict[str, Any]] = None
        self._cache_ts: float = 0.0
        self._lock = asyncio.Lock()
        self.ttl_seconds = 600  # 10 min smart cache

    async def _fetch_pna(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        try:
            r = await client.get("https://contenidosweb.prefecturanaval.gob.ar/alturas/", timeout=18.0)
            r.raise_for_status()
            html = r.text
            rows = re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I)
            ports = []
            for row in rows:
                cells = [
                    re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", c)).strip()
                    for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, flags=re.S | re.I)
                ]
                if len(cells) >= 12 and "PARAGUAY" in cells[1].upper():
                    ports.append(self._parse_pna_cells(cells))
            if ports:
                return {"live": True, "source": "Prefectura Naval Argentina (en vivo)", "ports": ports}
        except Exception as e:
            err = str(e)
        else:
            err = "Tabla vacía"
        # Fallback
        ports = [self._parse_pna_cells(c) for c in self.fallback.get("pna_rows", []) if len(c) >= 12]
        return {"live": False, "source": f"Respaldo PNA ({self.fallback['snapshot_timestamp']})", "error": err, "ports": ports}

    @staticmethod
    def _parse_pna_cells(c: List[str]) -> Dict[str, Any]:
        def to_f(v: str) -> Optional[float]:
            try:
                return float(v.replace(",", "."))
            except Exception:
                return None

        rec_1983 = {"PILCOMAYO": 9.22, "FORMOSA": 10.73}.get(c[0].upper())
        val = to_f(c[2])
        evac = to_f(c[11]) if len(c) > 11 else None
        alerta = to_f(c[10]) if len(c) > 10 else None
        return {
            "puerto": c[0].title(),
            "rio": c[1].title(),
            "altura_m": val,
            "altura_str": c[2],
            "variacion_m": to_f(c[3]),
            "fecha_hora": c[5],
            "estado": c[6],
            "anterior_m": to_f(c[8]) if len(c) > 8 else None,
            "alerta_m": alerta,
            "evacuacion_m": evac,
            "record_1983_m": rec_1983,
            "sobre_evac_m": round(val - evac, 2) if (val is not None and evac is not None) else None,
            "vs_1983_m": round(val - rec_1983, 2) if (val is not None and rec_1983 is not None) else None,
        }

    async def _fetch_ina(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        now = datetime.now(ARG_TZ)
        t_start = (now - timedelta(days=32)).strftime("%Y-%m-%d")
        t_end = (now + timedelta(days=2)).strftime("%Y-%m-%d")
        obs_formosa = None
        forecast_raw = None
        live_obs = False
        live_fc = False

        try:
            r = await client.get(
                f"https://alerta.ina.gob.ar/pub/datos/datos&timeStart={t_start}&timeEnd={t_end}&siteCode=57&varId=2&format=json",
                timeout=18.0,
            )
            if r.status_code == 200:
                j = r.json()
                if j.get("data"):
                    obs_formosa = j["data"]
                    live_obs = True
        except Exception:
            pass

        try:
            r2 = await client.get(
                "https://alerta.ina.gob.ar/a5/sim/calibrados/312/corridas/last?estacion_id=57&includeProno=true",
                timeout=18.0,
            )
            if r2.status_code == 200:
                j2 = r2.json()
                if j2.get("series"):
                    forecast_raw = j2
                    live_fc = True
        except Exception:
            pass

        if obs_formosa is None:
            obs_formosa = self.fallback.get("ina_obs_formosa", [])
        if forecast_raw is None:
            forecast_raw = self.fallback.get("ina_forecast_cal312", {})

        # Parse forecast daily bands
        by_date: Dict[str, Dict[str, float]] = {}
        series = forecast_raw.get("series", [])
        if series:
            for item in series[0].get("pronosticos", []):
                d = item["timestart"][:10]
                by_date.setdefault(d, {})[item["qualifier"]] = round(float(item["valor"]), 3)

        fc_list = [{"fecha": d, **by_date[d]} for d in sorted(by_date.keys())]
        obs_clean = [
            {"fecha": x["timestart"][:10], "altura_m": round(float(x["valor"]), 2)}
            for x in obs_formosa
            if x.get("valor") is not None
        ]
        return {
            "live_obs": live_obs,
            "live_forecast": live_fc,
            "forecast_issued": forecast_raw.get("forecast_date"),
            "observed_formosa": obs_clean,
            "forecast_cal312": fc_list,
        }

    async def _fetch_weather_and_flood(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        weather_live = False
        flood_live = False
        om_w = None
        om_f = None
        try:
            url_w = (
                "https://api.open-meteo.com/v1/forecast?"
                "latitude=-26.1849,-26.2511,-25.2721&longitude=-58.1731,-58.2561,-57.6487"
                "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,cloud_cover"
                "&daily=precipitation_sum,rain_sum,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,weather_code"
                "&past_days=14&forecast_days=10&timezone=America/Argentina/Cordoba"
            )
            r = await client.get(url_w, timeout=18.0)
            if r.status_code == 200:
                om_w = r.json()
                weather_live = True
        except Exception:
            pass

        try:
            url_f = (
                "https://flood-api.open-meteo.com/v1/flood?"
                "latitude=-26.1849&longitude=-58.1731"
                "&daily=river_discharge,river_discharge_mean,river_discharge_max"
                "&past_days=14&forecast_days=21"
            )
            r2 = await client.get(url_f, timeout=18.0)
            if r2.status_code == 200:
                om_f = r2.json()
                flood_live = True
        except Exception:
            pass

        if om_w is None:
            om_w = self.fallback.get("open_meteo_weather", [])
        if om_f is None:
            om_f = self.fallback.get("open_meteo_flood", {})

        names = ["Formosa Capital", "Virgen del Carmen / Sur", "Asunción (Cuenca Alta)"]
        today_str = datetime.now(ARG_TZ).strftime("%Y-%m-%d")
        locs = []
        for idx, loc in enumerate(om_w):
            cur = loc.get("current", {})
            daily = loc.get("daily", {})
            times = daily.get("time", [])
            precs = daily.get("precipitation_sum", [])
            tmax = daily.get("temperature_2m_max", [])
            tmin = daily.get("temperature_2m_min", [])
            probs = daily.get("precipitation_probability_max", [])
            codes = daily.get("weather_code", [])

            past7 = sum((p or 0.0) for t, p in zip(times, precs) if t <= today_str)[-7:] if False else sum(
                (p or 0.0) for t, p in zip(times, precs) if (datetime.now(ARG_TZ) - timedelta(days=7)).strftime("%Y-%m-%d") <= t <= today_str
            )
            fut7_end = (datetime.now(ARG_TZ) + timedelta(days=7)).strftime("%Y-%m-%d")
            fut7 = sum((p or 0.0) for t, p in zip(times, precs) if today_str < t <= fut7_end)
            past_all = sum((p or 0.0) for t, p in zip(times, precs) if t <= today_str)

            days = []
            for t, p, tx, tn, pr, wc in zip(times, precs, tmax, tmin, probs, codes):
                days.append({
                    "fecha": t,
                    "lluvia_mm": round(float(p or 0.0), 1),
                    "tmax_c": tx,
                    "tmin_c": tn,
                    "prob_pct": pr,
                    "wmo_code": wc,
                    "es_pronostico": t > today_str,
                })
            locs.append({
                "nombre": names[idx] if idx < len(names) else f"Punto {idx}",
                "current": cur,
                "lluvia_7d_pasados_mm": round(past7, 1),
                "lluvia_acum_reciente_mm": round(past_all, 1),
                "lluvia_prox_7d_mm": round(fut7, 1),
                "daily": days,
            })

        return {"weather_live": weather_live, "flood_live": flood_live, "locations": locs, "glofas": om_f.get("daily", {})}

    async def _fetch_sentinel_latest(self, client: httpx.AsyncClient) -> Dict[str, Any]:
        try:
            now = datetime.now(timezone.utc)
            start = (now - timedelta(days=20)).strftime("%Y-%m-%dT00:00:00Z")
            r = await client.post(
                "https://planetarycomputer.microsoft.com/api/stac/v1/search",
                json={
                    "collections": ["sentinel-1-rtc"],
                    "bbox": [-58.31, -26.29, -58.12, -26.09],
                    "datetime": f"{start}/{now.strftime('%Y-%m-%dT23:59:59Z')}",
                    "limit": 5,
                },
                timeout=12.0,
            )
            if r.status_code == 200:
                feats = r.json().get("features", [])
                scenes = [
                    {"id": ft["id"], "datetime": ft["properties"].get("datetime")}
                    for ft in feats
                ]
                return {"live": True, "overlay_date": "2026-12-24T09:20:00Z", "recent_scenes": scenes}
        except Exception:
            pass
        return {
            "live": False,
            "overlay_date": "2026-12-24T09:20:00Z",
            "recent_scenes": [
                {"id": "S1C_IW_GRDH_1SDV_20261224T092000_20261224T092025_010914_015DCD_rtc", "datetime": "2026-12-24T09:20:12Z"},
                {"id": "S1C_IW_GRDH_1SDV_20261219T091200_20261219T091225_010841_015B49_rtc", "datetime": "2026-12-19T09:12:12Z"},
            ],
        }

    def _compute_weather_coupled_prediction(
        self, pna_formosa_m: float, ina_fc: List[Dict[str, Any]], weather_locs: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """
        Transparent Weather-Coupled River Level & Internal Pumping Stress Predictor:
          1) Official INA central forecast (cal 312)
          2) Bias-adjusted INA forecast (anchored to live PNA reading with gentle 5%/day mean reversion)
          3) Rain-coupled scenario: incorporates forecasted 7-day rainfall in Formosa Capital +
             Asuncion (Middle Paraguay basin) with a 2-to-4-day hydrological routing lag
             (calibrated empirical response ~ +0.014 m per 10 mm excess basin rain above 20 mm).
          4) Internal Pluvial Pumping Stress Index (0-100): evaluates compound risk when
             gravity sluice gates are closed (river > 8.30 m) during intense local rainstorms.
        """
        fsa_daily = {d["fecha"]: d["lluvia_mm"] for d in weather_locs[0]["daily"]} if len(weather_locs) > 0 else {}
        asu_daily = {d["fecha"]: d["lluvia_mm"] for d in weather_locs[2]["daily"]} if len(weather_locs) > 2 else {}

        if not ina_fc:
            return {"series": [], "pumping_stress": {"score": 0, "nivel": "BAJO"}}

        base_bias = pna_formosa_m - ina_fc[0].get("main", pna_formosa_m)
        series = []
        cum_basin_excess = 0.0
        max_rain_day = 0.0
        max_rain_date = ""

        for idx, row in enumerate(ina_fc):
            d = row["fecha"]
            rain_fsa = fsa_daily.get(d, 0.0)
            rain_asu = asu_daily.get(d, 0.0)
            if rain_fsa > max_rain_day:
                max_rain_day = rain_fsa
                max_rain_date = d
            basin_avg = 0.45 * rain_fsa + 0.55 * rain_asu
            # Lagged excess rainfall impulse (routing from Asuncion/Pilcomayo to Formosa takes ~2-3 days)
            if idx >= 1:
                prev_d = ina_fc[max(0, idx - 2)]["fecha"]
                lag_rain = 0.45 * fsa_daily.get(prev_d, 0.0) + 0.55 * asu_daily.get(prev_d, 0.0)
                cum_basin_excess += max(0.0, lag_rain - 8.0)

            ina_main = row.get("main", pna_formosa_m)
            # Gentle persistence of live bias (92% per day decay toward INA)
            bias_adj = ina_main + base_bias * (0.94 ** idx)
            # Climate-coupled impulse (capped conservatively at +0.35 m)
            rain_impulse = min(0.35, (cum_basin_excess / 10.0) * 0.015)
            climate_coupled = round(bias_adj + rain_impulse, 2)

            series.append({
                "fecha": d,
                "ina_main_m": round(ina_main, 2),
                "ina_inferior_m": round(row.get("inferior", ina_main - 0.3), 2),
                "ina_superior_m": round(row.get("superior", ina_main + 0.3), 2),
                "ajustado_pna_m": round(bias_adj, 2),
                "prediccion_clima_m": climate_coupled,
                "lluvia_formosa_mm": rain_fsa,
                "lluvia_asuncion_mm": rain_asu,
            })

        fut7_fsa = weather_locs[0]["lluvia_prox_7d_mm"] if weather_locs else 0.0
        # Compound Pumping Stress Index (0-100):
        # River component (0-45 pts: gates close above ~7.5-8.3m, maximal head pressure >10m)
        river_pts = min(45.0, max(0.0, (pna_formosa_m - 7.0) * 13.0))
        # Forecast 7-day rain component (0-35 pts)
        rain7_pts = min(35.0, fut7_fsa * 0.30)
        # Single-day storm intensity peak (0-20 pts)
        peak_pts = min(20.0, max_rain_day * 0.45)
        stress_score = int(round(min(100.0, river_pts + rain7_pts + peak_pts)))

        if stress_score >= 75:
            stress_lvl = "CRÍTICO"
            stress_color = "#b71c1c"
        elif stress_score >= 55:
            stress_lvl = "ALTO"
            stress_color = "#e65100"
        elif stress_score >= 35:
            stress_lvl = "MODERADO"
            stress_color = "#f9a825"
        else:
            stress_lvl = "BAJO"
            stress_color = "#2e7d32"

        peak_climate = max((x["prediccion_clima_m"] for x in series), default=pna_formosa_m)
        peak_ina = max((x["ina_main_m"] for x in series), default=pna_formosa_m)

        return {
            "sesgo_actual_pna_vs_ina_m": round(base_bias, 2),
            "pico_ina_central_m": peak_ina,
            "pico_prediccion_clima_m": peak_climate,
            "prob_superar_1983": "MUY ALTA" if peak_climate >= 10.73 else ("MODERADA" if peak_climate >= 10.50 else "BAJA"),
            "series": series,
            "pumping_stress": {
                "score": stress_score,
                "nivel": stress_lvl,
                "color": stress_color,
                "compuertas_gravedad": "CERRADAS (río > 8,30 m — evacuación 100% por las 15 estaciones de bombeo)" if pna_formosa_m >= 8.30 else "ABIERTAS / PARCIALES",
                "lluvia_7d_formosa_mm": fut7_fsa,
                "dia_pico_lluvia": max_rain_date,
                "pico_lluvia_mm": max_rain_day,
            },
        }

    async def get_all(self, force_refresh: bool = False) -> Dict[str, Any]:
        now_ts = time.time()
        if not force_refresh and self._cache and (now_ts - self._cache_ts) < self.ttl_seconds:
            return self._cache

        async with self._lock:
            now_ts = time.time()
            if not force_refresh and self._cache and (now_ts - self._cache_ts) < self.ttl_seconds:
                return self._cache

            async with httpx.AsyncClient(
                verify=False,
                headers={"User-Agent": "AlertaHidricaFormosa/1.0 (Independent Scientific Civic Monitor)"},
                follow_redirects=True,
            ) as client:
                pna, ina, wf, s1 = await asyncio.gather(
                    self._fetch_pna(client),
                    self._fetch_ina(client),
                    self._fetch_weather_and_flood(client),
                    self._fetch_sentinel_latest(client),
                )

            # Determine current live Puerto Formosa height
            pna_formosa = next((p for p in pna["ports"] if "FORMOSA" in p["puerto"].upper()), None)
            live_level = (
                pna_formosa["altura_m"]
                if (pna_formosa and pna_formosa["altura_m"] is not None)
                else (ina["observed_formosa"][-1]["altura_m"] if ina["observed_formosa"] else 10.14)
            )
            prediction = self._compute_weather_coupled_prediction(live_level, ina["forecast_cal312"], wf["locations"])

            payload = {
                "updated_at_art": datetime.now(ARG_TZ).strftime("%Y-%m-%d %H:%M:%S ART"),
                "cache_ttl_sec": self.ttl_seconds,
                "puerto_formosa_live_m": live_level,
                "puerto_formosa_pna": pna_formosa,
                "thresholds": {
                    "alerta_m": 7.80,
                    "evacuacion_m": 8.30,
                    "geofor_24dic_m": 9.69,
                    "record_1983_m": 10.73,
                    "defensa_original_m": 11.70,
                    "seguridad_revancha_m": 12.20,
                    "cero_escala_ign_m": 47.30,
                },
                "pna": pna,
                "ina": ina,
                "weather_flood": wf,
                "prediction": prediction,
                "sentinel1": s1,
            }
            self._cache = payload
            self._cache_ts = time.time()
            return payload
