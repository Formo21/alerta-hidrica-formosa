"""
Lightweight SQLite Citizen Field Reports Store for Alerta Hidrica Formosa v3.0.
- Strictly zero mock/synthetic pre-seeded reports.
- Strict geographic bounding-box validation (Formosa Province), HTML escaping,
  category whitelist, and per-IP rate limiting (max 3 posts / 10 min).
- Auto-expires reports older than 72 hours so the map always reflects active events.
"""

import html
import os
import sqlite3
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

ARG_TZ = timezone(timedelta(hours=-3))
DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "citizen_reports.db")

VALID_CATEGORIES = {
    "agua_calle": "💧 Agua en calle / anegamiento",
    "corte_camino": "🚧 Camino o puente cortado",
    "filtracion_defensa": "🚨 Filtración o daño en defensa",
    "necesita_asistencia": "🆘 Solicitud de asistencia / insumos",
    "acopio_activo": "📦 Punto de acopio vecinal activo",
}


class CitizenReportStore:
    def __init__(self, db_path: str = DB_PATH) -> None:
        self.db_path = db_path
        self._rate_buckets: Dict[str, List[float]] = {}
        self._init_db()

    def _init_db(self) -> None:
        os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        with sqlite3.connect(self.db_path) as con:
            con.execute(
                """
                CREATE TABLE IF NOT EXISTS reports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_ts REAL NOT NULL,
                    created_art TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    categoria TEXT NOT NULL,
                    barrio TEXT NOT NULL,
                    descripcion TEXT NOT NULL,
                    contacto TEXT DEFAULT ''
                )
                """
            )
            con.commit()

    def check_rate_limit(self, client_ip: str) -> bool:
        now = time.time()
        bucket = [t for t in self._rate_buckets.get(client_ip, []) if now - t < 600.0]
        self._rate_buckets[client_ip] = bucket
        return len(bucket) < 3

    def add_report(
        self,
        lat: float,
        lon: float,
        categoria: str,
        barrio: str,
        descripcion: str,
        contacto: str = "",
        client_ip: str = "unknown",
    ) -> Dict[str, Any]:
        if not (-27.1 <= lat <= -24.5 and -60.5 <= lon <= -57.2):
            raise ValueError("Coordenadas fuera de la provincia de Formosa.")
        if categoria not in VALID_CATEGORIES:
            raise ValueError("Categoría de reporte inválida.")
        barrio_clean = html.escape(barrio.strip())[:80]
        desc_clean = html.escape(descripcion.strip())[:320]
        cont_clean = html.escape(contacto.strip())[:60]
        if len(barrio_clean) < 2 or len(desc_clean) < 6:
            raise ValueError("Ingresá al menos el barrio y una descripción breve (mín. 6 caracteres).")
        if not self.check_rate_limit(client_ip):
            raise ValueError("Límite de seguridad: máximo 3 reportes cada 10 minutos por conexión.")

        now_ts = time.time()
        now_art = datetime.now(ARG_TZ).strftime("%Y-%m-%d %H:%M ART")
        with sqlite3.connect(self.db_path) as con:
            cur = con.execute(
                "INSERT INTO reports (created_ts, created_art, lat, lon, categoria, barrio, descripcion, contacto) VALUES (?,?,?,?,?,?,?,?)",
                (now_ts, now_art, round(lat, 6), round(lon, 6), categoria, barrio_clean, desc_clean, cont_clean),
            )
            rid = cur.lastrowid
            con.commit()
        self._rate_buckets.setdefault(client_ip, []).append(now_ts)
        return {
            "id": rid,
            "created_art": now_art,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "categoria": categoria,
            "categoria_label": VALID_CATEGORIES[categoria],
            "barrio": barrio_clean,
            "descripcion": desc_clean,
            "contacto": cont_clean,
            "verificado_oficial": False,
        }

    def list_active(self, max_age_hours: int = 72, limit: int = 100) -> List[Dict[str, Any]]:
        cutoff = time.time() - max_age_hours * 3600.0
        with sqlite3.connect(self.db_path) as con:
            con.row_factory = sqlite3.Row
            rows = con.execute(
                "SELECT * FROM reports WHERE created_ts >= ? ORDER BY created_ts DESC LIMIT ?",
                (cutoff, limit),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "created_art": r["created_art"],
                "lat": r["lat"],
                "lon": r["lon"],
                "categoria": r["categoria"],
                "categoria_label": VALID_CATEGORIES.get(r["categoria"], r["categoria"]),
                "barrio": r["barrio"],
                "descripcion": r["descripcion"],
                "contacto": r["contacto"],
                "verificado_oficial": False,
            }
            for r in rows
        ]
