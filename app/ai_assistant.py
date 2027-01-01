"""
Civic Place Resolver (64 RENABAP Barrios + Quick Locations + Bounded Nominatim),
Grounded AI Civic Assistant (/api/assistant) and Report Triage (/api/reports/classify) for v3.4.3.
- Uses official Gemini REST API when GEMINI_API_KEY is configured in environment.
- Provides a grounded deterministic factual fallback when GEMINI_API_KEY is unset (never returns 502).
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.civic_data import ACOPIO_AND_AID_CENTERS, EMERGENCY_CONTACTS, QUICK_LOCATIONS
from app.elevation import DATA_DIR, MultiRegionElevationEngine

NUMBER_WORD_MAP: List[Tuple[str, str]] = [
    (r"\bveintinueve\b", "29"),
    (r"\bveinticinco\b", "25"),
    (r"\bquince\b", "15"),
    (r"\bcatorce\b", "14"),
    (r"\btrece\b", "13"),
    (r"\bdoce\b", "12"),
    (r"\bonce\b", "11"),
    (r"\bdiez\b", "10"),
    (r"\bnueve\b", "9"),
    (r"\bocho\b", "8"),
    (r"\bsiete\b", "7"),
    (r"\bseis\b", "6"),
    (r"\bcinco\b", "5"),
    (r"\bcuatro\b", "4"),
    (r"\btres\b", "3"),
    (r"\bdos\b", "2"),
    (r"\b(?:primero|uno|1ro|1°)\b", "1"),
    (r"\bii\b", "2"),
    (r"\bi\b", "1"),
]

_CACHED_RENABAP: Optional[List[Dict[str, Any]]] = None
_GEOCODE_CACHE: Dict[str, Optional[Dict[str, Any]]] = {}


def normalize_barrio_text(text: str) -> str:
    s = unicodedata.normalize("NFD", str(text or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-z0-9°\s]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    for pat, rep in NUMBER_WORD_MAP:
        s = re.sub(pat, rep, s)
    return re.sub(r"\s+", " ", s).strip()


def _compute_centroid(geom: Optional[Dict[str, Any]]) -> Optional[Tuple[float, float]]:
    if not geom or "coordinates" not in geom:
        return None
    sum_lat, sum_lon, count = 0.0, 0.0, 0

    def walk(node: Any) -> None:
        nonlocal sum_lat, sum_lon, count
        if not isinstance(node, list) or not node:
            return
        if isinstance(node[0], (int, float)) and len(node) >= 2 and isinstance(node[1], (int, float)):
            sum_lon += float(node[0])
            sum_lat += float(node[1])
            count += 1
            return
        for child in node:
            walk(child)

    walk(geom["coordinates"])
    if count == 0:
        return None
    return round(sum_lat / count, 5), round(sum_lon / count, 5)


def _load_renabap_entries() -> List[Dict[str, Any]]:
    global _CACHED_RENABAP
    if _CACHED_RENABAP is not None:
        return _CACHED_RENABAP
    entries: List[Dict[str, Any]] = []
    for fname, region in [
        ("renabap_formosa.geojson", "formosa"),
        ("renabap_clorinda.geojson", "clorinda"),
        ("renabap_herradura.geojson", "herradura"),
    ]:
        fp = os.path.join(DATA_DIR, fname)
        if not os.path.exists(fp):
            continue
        try:
            with open(fp, encoding="utf-8") as f:
                g = json.load(f)
            for ft in g.get("features", []):
                nombre = str((ft.get("properties") or {}).get("nombre") or "").strip()
                if not nombre:
                    continue
                c = _compute_centroid(ft.get("geometry"))
                if not c:
                    continue
                entries.append({
                    "nombre": nombre,
                    "norm": normalize_barrio_text(nombre),
                    "lat": c[0],
                    "lon": c[1],
                    "region": region,
                })
        except Exception:
            continue
    entries.sort(key=lambda x: len(x["norm"]), reverse=True)
    _CACHED_RENABAP = entries
    return entries


def list_known_places() -> List[Dict[str, Any]]:
    seen = set()
    out: List[Dict[str, Any]] = []
    for q in QUICK_LOCATIONS:
        key = normalize_barrio_text(q["nombre"])
        if key not in seen:
            seen.add(key)
            out.append({"nombre": q["nombre"], "region": q["region"], "source": "quick", "lat": q["lat"], "lon": q["lon"]})
    for r in _load_renabap_entries():
        key = normalize_barrio_text(r["nombre"])
        if key not in seen:
            seen.add(key)
            out.append({"nombre": r["nombre"], "region": r["region"], "source": "renabap", "lat": r["lat"], "lon": r["lon"]})
    if "12 de octubre" not in seen:
        doce = next((r for r in _load_renabap_entries() if r["norm"] == "12 de octubre"), None)
        if doce:
            out.append({"nombre": "12 de Octubre", "region": doce["region"], "source": "renabap", "lat": doce["lat"], "lon": doce["lon"]})
    out.sort(key=lambda x: normalize_barrio_text(x["nombre"]))
    return out


def match_mentioned_location(text: str) -> Optional[Dict[str, Any]]:
    low = normalize_barrio_text(text)
    aliases = [
        (["villa del carmen", "virgen del carmen", "san hilario"], "virgen_carmen"),
        (["lote 222", "lote rural 222"], "lote_222"),
        (["pueblo de dios", "lote 221"], "pueblo_dios"),
        (["mojon de fierro", "mojon"], "mojon_fierro"),
        (["san jorge", "la palomita"], "san_jorge"),
        (["san jose obrero", "lote 15"], "san_jose_obrero"),
        (["nueva formosa", "nueva italia"], "nueva_formosa"),
        (["namqom"], "namqom"),
        (["plaza san martin", "centro"], "centro"),
        (["puerto formosa"], "puerto_formosa"),
        (["porteno norte"], "porteno_norte"),
        (["portenito"], "el_portenito"),
        (["puerto pilcomayo", "pilcomayo"], "puerto_pilcomayo"),
        (["clorinda"], "clorinda_centro"),
        (["barrio aca"], "barrio_aca"),
        (["banco payagua", "payagua"], "banco_payagua"),
        (["laguna herradura"], "laguna_herradura"),
        (["herradura"], "herradura_centro"),
        (["tatane"], "tatane_rn11"),
    ]
    for keys, loc_id in aliases:
        if any(normalize_barrio_text(k) in low for k in keys):
            loc = next((q for q in QUICK_LOCATIONS if q["id"] == loc_id), None)
            if loc:
                return {"nombre": loc["nombre"], "lat": loc["lat"], "lon": loc["lon"], "region": loc["region"], "source": "quick"}

    for entry in _load_renabap_entries():
        if len(entry["norm"]) < 4:
            continue
        if re.search(rf"(?:^|\s){re.escape(entry['norm'])}(?:$|\s)", low):
            return {
                "nombre": entry["nombre"],
                "lat": entry["lat"],
                "lon": entry["lon"],
                "region": entry["region"],
                "source": "renabap",
            }
    return None


def extract_place_query(question: str) -> Optional[str]:
    cleaned = re.sub(r"[¿?¡!.,;:()]", " ", question)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    patterns = [
        r"(?:barrio|b°|b\.?|villa|lote|sector|plaza|calle|av\.?|avenida|zona)\s+([a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]{3,42}?)(?:\s+(?:hoy|ahora|mañana|para|con|por|en|el|la|y|o|como|cómo|esta|está|viene|llega|hay)\b|$)",
        r"(?:en|sobre|cerca de|por)\s+(?:el\s+|la\s+)?([A-ZÁÉÍÓÚÑ0-9][a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]{2,36})(?:\s+(?:hoy|ahora|mañana|viene|llega|hay)\b|$)",
    ]
    stop = {"formosa", "agua", "rio", "paraguay", "defensa", "mapa", "punto", "casa"}
    for idx, pat in enumerate(patterns):
        flags = re.IGNORECASE if idx == 0 else 0
        m = re.search(pat, cleaned, flags)
        if m and m.group(1):
            cand = re.sub(r"\s+", " ", m.group(1)).strip()
            norm = normalize_barrio_text(cand)
            if len(norm) >= 3 and norm not in stop:
                return cand
    return None


async def resolve_place_by_query(
    raw_query: str,
    elev_engine: MultiRegionElevationEngine,
    allow_quick_and_renabap: bool = True,
) -> Optional[Dict[str, Any]]:
    q = raw_query.strip()[:80]
    if len(q) < 2:
        return None
    if allow_quick_and_renabap:
        local_hit = match_mentioned_location(q)
        if local_hit:
            return local_hit

    cache_key = normalize_barrio_text(q)
    if cache_key in _GEOCODE_CACHE:
        return _GEOCODE_CACHE[cache_key]

    try:
        url = (
            "https://nominatim.openstreetmap.org/search"
            f"?q={httpx.QueryParams({'q': f'{q}, Formosa, Argentina'})['q']}"
            "&format=json&limit=5&countrycodes=ar&viewbox=-58.42,-25.20,-57.58,-26.55&bounded=1"
        )
        async with httpx.AsyncClient(
            timeout=4.0,
            headers={"User-Agent": "AlertaHidricaFormosa/3.4 (civic-flood-monitor)"},
        ) as client:
            r = await client.get(url)
            if r.status_code != 200:
                return None
            rows = r.json()
        if not isinstance(rows, list) or not rows:
            _GEOCODE_CACHE[cache_key] = None
            return None

        def type_rank(row: Dict[str, Any]) -> int:
            t = str(row.get("type") or row.get("addresstype") or "")
            if t in ("neighbourhood", "suburb", "quarter", "village", "town", "city_district"):
                return 0
            if t in ("residential", "amenity", "school", "hospital", "park"):
                return 1
            return 2

        rows.sort(key=type_rank)
        for row in rows:
            try:
                lat, lon = float(row["lat"]), float(row["lon"])
            except Exception:
                continue
            probe = elev_engine.query_point(
                lat, lon,
                {"formosa": 10.0, "clorinda": 9.0, "herradura": 10.0},
                {"formosa": 11.0, "clorinda": 9.5, "herradura": 11.0},
            )
            if not probe.get("in_bounds"):
                continue
            name = str(row.get("name") or str(row.get("display_name") or q).split(",")[0]).strip()
            hit = {
                "nombre": name,
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "region": probe.get("region", "formosa"),
                "source": "nominatim",
            }
            _GEOCODE_CACHE[cache_key] = hit
            return hit
        _GEOCODE_CACHE[cache_key] = None
        return None
    except Exception:
        return None


def _build_deterministic_answer(
    snapshot: Dict[str, Any],
    point_ctx: Optional[Dict[str, Any]],
    safe_ctx: Optional[Dict[str, Any]],
    unresolved_place: Optional[str],
) -> str:
    fsa = snapshot["puerto_formosa_hoy_m"]
    pil = snapshot["puerto_pilcomayo_clorinda_hoy_m"]
    pico = snapshot["pico_pronosticado_formosa_clima_m"]
    sat2 = snapshot.get("puerto_formosa_sat2_4h")
    sat_txt = f" (SAT2 4h: {sat2['ultima_lectura_m']:.2f} m · máx 24h {sat2['pico_ultimas_24h_m']:.2f} m)" if sat2 else ""

    if unresolved_place:
        return (
            f"No encontré coordenadas verificadas para «{unresolved_place}». Tocá tu cuadra directamente en el mapa o pegá una esquina/coordenadas para medir la cota exacta.\n\n"
            f"Estado en vivo: Puerto Formosa {fsa:.2f} m{sat_txt} (récord 1983: 10,73 m; pico proyectado {pico:.2f} m) y Puerto Pilcomayo/Clorinda {pil:.2f} m (récord 1983 superado). "
            f"Ante urgencias llamá al 103 (Defensa Civil) o 911."
        )

    if point_ctx and point_ctx.get("in_bounds"):
        loc_nm = snapshot.get("ubicacion_consultada") or f"{point_ctx['lat']}, {point_ctx['lon']}"
        cota = point_ctx["cota_escala_m"]
        mad = point_ctx.get("incertidumbre_mad_m", 0.23)
        m_now = point_ctx["margenes_m"]["vs_actual_pna"]
        m_83 = point_ctx["margenes_m"]["vs_record_1983"]
        rel_txt = f"{abs(m_now):.2f} m POR ENCIMA del río hoy" if m_now >= 0 else f"{abs(m_now):.2f} m POR DEBAJO del río hoy"
        safe_line = ""
        if safe_ctx and safe_ctx.get("found") and safe_ctx.get("safe_point"):
            sp = safe_ctx["safe_point"]
            safe_line = f" Zona alta segura más cercana: a {sp['distancia_km']} km hacia el {sp['rumbo']} (cota {sp['cota_escala_m']:.2f} m)."
        return (
            f"En {loc_nm}, la cota calibrada es {cota:.2f} m (±{mad:.2f} m MAD vs IGN): está {rel_txt} "
            f"y {m_83:+.2f} m frente al récord de 1983 ({point_ctx['clasificacion']['etiqueta']}).\n\n"
            f"{point_ctx['aviso_hidraulico']}{safe_line} "
            f"Puerto Formosa hoy: {fsa:.2f} m{sat_txt}; Clorinda/Pilcomayo: {pil:.2f} m. Emergencias: Defensa Civil 103 · Policía 911 · SIPEC 107."
        )

    return (
        f"Telemetría en vivo ({snapshot['actualizado']}): Puerto Formosa registra {fsa:.2f} m{sat_txt} "
        f"(récord 1983: 10,73 m · proyección Clima+INA: {pico:.2f} m) y Puerto Pilcomayo/Clorinda {pil:.2f} m (récord 1983: 9,22 m superado). "
        f"Estrés de bombeo interno: {snapshot['estres_bombeo_interno']}.\n\n"
        f"Tocá tu barrio en el mapa o nombralo acá para medir la cota exacta de tu casa. Emergencias 24 hs: 103 (Defensa Civil) · 911 · 107 (SIPEC)."
    )


async def _call_gemini_rest(
    *,
    system_instruction: str,
    parts: List[Dict[str, Any]],
    json_schema: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    gen_cfg: Dict[str, Any] = {"temperature": 0.25, "maxOutputTokens": 420}
    if json_schema:
        gen_cfg["responseMimeType"] = "application/json"
        gen_cfg["responseSchema"] = json_schema
    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": gen_cfg,
    }
    try:
        async with httpx.AsyncClient(timeout=18.0) as client:
            r = await client.post(url, json=payload)
            if r.status_code != 200:
                return None
            j = r.json()
            cands = j.get("candidates") or []
            if not cands:
                return None
            out_parts = (cands[0].get("content") or {}).get("parts") or []
            text = "".join(p.get("text", "") for p in out_parts).strip()
            return text or None
    except Exception:
        return None


async def ask_civic_assistant(
    *,
    question: str,
    lat: Optional[float],
    lon: Optional[float],
    region: str,
    live: Dict[str, Any],
    elev_engine: MultiRegionElevationEngine,
) -> Dict[str, Any]:
    q = (question or "").strip()[:600]
    if len(q) < 3:
        raise ValueError("Escribí una consulta de al menos 3 caracteres.")

    mentioned = match_mentioned_location(q)
    unresolved_place: Optional[str] = None
    if not mentioned:
        cand = extract_place_query(q)
        if cand:
            geo_hit = await resolve_place_by_query(cand, elev_engine, allow_quick_and_renabap=False)
            if geo_hit:
                mentioned = geo_hit
            else:
                unresolved_place = cand

    target_lat = mentioned["lat"] if mentioned else (None if unresolved_place else lat)
    target_lon = mentioned["lon"] if mentioned else (None if unresolved_place else lon)

    point_ctx: Optional[Dict[str, Any]] = None
    safe_ctx: Optional[Dict[str, Any]] = None
    if target_lat is not None and target_lon is not None:
        point_ctx = elev_engine.query_point(
            target_lat,
            target_lon,
            live["live_levels_by_region"],
            live["forecast_peaks_by_region"],
        )
        safe_ctx = elev_engine.find_nearest_safe(target_lat, target_lon, ACOPIO_AND_AID_CENTERS)

    pred = live.get("prediction") or {}
    stress = pred.get("pumping_stress") or {}
    locs = (live.get("weather_flood") or {}).get("locations") or []
    fsa_w = locs[0] if locs else {}
    sat_fsa = live.get("puerto_formosa_sat2")
    sat_pil = live.get("puerto_pilcomayo_sat2")

    factual_snapshot = {
        "actualizado": live.get("updated_at_art"),
        "puerto_formosa_hoy_m": live.get("puerto_formosa_live_m"),
        "puerto_formosa_fuente": live.get("puerto_formosa_source") or (live.get("pna") or {}).get("source"),
        "puerto_formosa_parte_diario_pna_m": live.get("pna_daily_formosa_m") or live.get("puerto_formosa_live_m"),
        "puerto_formosa_sat2_4h": {
            "ultima_lectura_m": sat_fsa["latest_m"],
            "hora_ultima_lectura": sat_fsa["latest_art"],
            "pico_ultimas_24h_m": sat_fsa["max_24h_m"],
            "hora_pico_24h": sat_fsa["max_24h_art"],
        } if sat_fsa else None,
        "puerto_formosa_record_1983_m": 10.73,
        "puerto_pilcomayo_clorinda_hoy_m": live.get("puerto_pilcomayo_live_m"),
        "puerto_pilcomayo_sat2_4h": {
            "ultima_lectura_m": sat_pil["latest_m"],
            "hora_ultima_lectura": sat_pil["latest_art"],
            "pico_ultimas_24h_m": sat_pil["max_24h_m"],
        } if sat_pil else None,
        "puerto_pilcomayo_record_1983_m": 9.22,
        "pico_pronosticado_formosa_ina_m": pred.get("pico_ina_central_m"),
        "pico_pronosticado_formosa_clima_m": pred.get("pico_prediccion_clima_m"),
        "probabilidad_superar_1983": pred.get("prob_superar_1983"),
        "lluvia_prox_7d_formosa_mm": fsa_w.get("lluvia_prox_7d_mm"),
        "estres_bombeo_interno": f"{stress.get('score', 0)}/100 ({stress.get('nivel', '-')}) — {stress.get('compuertas_gravedad', '')}",
        "ubicacion_consultada": mentioned["nombre"] if mentioned else (f"{point_ctx['lat']}, {point_ctx['lon']}" if point_ctx and point_ctx.get("in_bounds") else None),
        "ubicacion_no_encontrada": unresolved_place,
        "diagnostico_punto": point_ctx if (point_ctx and point_ctx.get("in_bounds")) else None,
        "zona_alta_segura": safe_ctx["safe_point"] if (safe_ctx and safe_ctx.get("found")) else None,
        "hospital_cercano": safe_ctx.get("nearest_hospital") if (safe_ctx and safe_ctx.get("found")) else None,
        "telefonos_emergencia": [f"{c['organismo']}: {c['telefono']}" for c in EMERGENCY_CONTACTS[:6]],
    }

    sys_instr = (
        "Sos el asistente cívico de Alerta Hídrica Formosa. Respondés en español rioplatense claro, sereno y directo, pensando en vecinos en situación de crecida. "
        "Reglas estrictas:\n"
        "- Basate ÚNICAMENTE en el JSON de telemetría real provisto. No inventes alturas, fechas, CBUs ni alias bancarios.\n"
        "- Si existe puerto_formosa_sat2_4h y difiere del parte diario PNA, podés mencionarlo brevemente para aclarar diferencias con noticias.\n"
        "- Si ubicacion_no_encontrada no es null, aclará con honestidad que no encontraste coordenadas verificadas de ese barrio y pedí marcarlo en el mapa o pasar una esquina/coordenadas.\n"
        "- Evitá jerga técnica innecesaria: explicá siempre en términos simples si el agua está por debajo o por encima del terreno y cuántos metros/centímetros de margen hay.\n"
        "- Mencioná brevemente el margen de error del modelo (~±0,23 m en Formosa/Clorinda, ±0,14 m en Herradura) cuando des una cota.\n"
        "- Terminá con 1 o 2 acciones concretas (ej. vigilar desagües, contactar Defensa Civil 103, ir hacia la zona alta segura si corresponde).\n"
        "- Extensión máxima: 155 palabras."
    )

    llm_answer = await _call_gemini_rest(
        system_instruction=sys_instr,
        parts=[{"text": f"DATOS REALES EN VIVO:\n{json.dumps(factual_snapshot, ensure_ascii=False)}\n\nPREGUNTA DEL VECINO:\n{q}"}],
    )
    answer = llm_answer or _build_deterministic_answer(factual_snapshot, point_ctx, safe_ctx, unresolved_place)

    return {
        "answer": answer,
        "location_used": factual_snapshot["ubicacion_consultada"],
        "location_source": mentioned["source"] if mentioned else None,
        "point": point_ctx if (point_ctx and point_ctx.get("in_bounds")) else None,
        "safe_point": safe_ctx["safe_point"] if (safe_ctx and safe_ctx.get("found")) else None,
        "updated_at_art": live.get("updated_at_art"),
        "ai_mode": "gemini" if llm_answer else "deterministic_grounded",
    }


def _deterministic_classify(desc: str, barrio: str) -> Dict[str, str]:
    low = normalize_barrio_text(f"{barrio} {desc}")
    if any(k in low for k in ["filtracion", "grieta", "defensa", "terraplen", "muro", "boquete", "rotura"]):
        return {
            "categoria": "filtracion_defensa",
            "urgency": "critica",
            "resumen": (desc[:115] or "Posible filtración o daño en defensa"),
            "recomendacion": "Avisá de inmediato a Defensa Civil (103) y alejate del pie del terraplén.",
        }
    if any(k in low for k in ["cortado", "corte", "puente", "intransitable", "camino", "ruta"]):
        return {
            "categoria": "corte_camino",
            "urgency": "alta",
            "resumen": (desc[:115] or "Camino o acceso cortado por agua"),
            "recomendacion": "No intentes cruzar agua en movimiento ni a pie ni en vehículo; buscá desvío por zona alta.",
        }
    if any(k in low for k in ["ayuda", "evacuar", "evacuacion", "medicamento", "aislado", "rescate", "bebe", "abuelo", "asistencia"]):
        return {
            "categoria": "necesita_asistencia",
            "urgency": "critica",
            "resumen": (desc[:115] or "Solicitud de asistencia o evacuación"),
            "recomendacion": "Llamá directamente al 103 (Defensa Civil), 911 o 107 (SIPEC) indicando ubicación exacta.",
        }
    if any(k in low for k in ["acopio", "donacion", "mercaderia", "recibimos", "juntando"]):
        return {
            "categoria": "acopio_activo",
            "urgency": "baja",
            "resumen": (desc[:115] or "Punto de acopio vecinal activo"),
            "recomendacion": "Confirmá horarios de recepción y priorizá agua potable, lavandina y repelente.",
        }
    return {
        "categoria": "agua_calle",
        "urgency": "media",
        "resumen": (desc[:115] or "Anegamiento o agua en calle reportado"),
        "recomendacion": "Desconectá la térmica si el agua se acerca a tomacorrientes y evitá caminar descalzo.",
    }


async def classify_citizen_report(
    *,
    descripcion: str,
    barrio: str = "",
    photo_base64: Optional[str] = None,
    photo_mime_type: Optional[str] = None,
) -> Dict[str, str]:
    desc = (descripcion or "").strip()[:400]
    bar = (barrio or "").strip()[:80]
    if len(desc) < 4 and not photo_base64:
        raise ValueError("Escribí una descripción o adjuntá una foto para analizar.")

    parts: List[Dict[str, Any]] = []
    if photo_base64 and photo_mime_type and re.match(r"^image/(jpeg|png|webp)$", photo_mime_type):
        parts.append({"inlineData": {"mimeType": photo_mime_type, "data": photo_base64[:200000]}})
    parts.append({"text": f"Analizá este reporte ciudadano de inundación en Formosa.\nBarrio: {bar or 'No especificado'}\nDescripción: {desc or 'Solo foto'}"})

    schema = {
        "type": "OBJECT",
        "properties": {
            "categoria": {"type": "STRING", "enum": ["agua_calle", "corte_camino", "filtracion_defensa", "necesita_asistencia", "acopio_activo"]},
            "urgency": {"type": "STRING", "enum": ["baja", "media", "alta", "critica"]},
            "resumen": {"type": "STRING"},
            "recomendacion": {"type": "STRING"},
        },
        "required": ["categoria", "urgency", "resumen", "recomendacion"],
    }
    raw = await _call_gemini_rest(
        system_instruction="Clasificá reportes ciudadanos de crecidas en Formosa Argentina. Elegí categoría exacta, urgencia y 1 recomendación breve en español rioplatense.",
        parts=parts,
        json_schema=schema,
    )
    if raw:
        try:
            parsed = json.loads(raw)
            if all(k in parsed for k in ("categoria", "urgency", "resumen", "recomendacion")):
                return parsed
        except Exception:
            pass
    return _deterministic_classify(desc, bar)
