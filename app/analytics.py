"""
Privacy-First Real-Time Usage Analytics for Alerta Hídrica Formosa v3.3.
- Zero cookies, zero raw IP addresses stored, zero PII.
- Daily-salted SHA-256 visitor hash for unique human counts.
- Automatically separates real human users from search/AI bots and health checks.
"""

from __future__ import annotations

import hashlib
import os
import secrets
import sqlite3
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Dict
from urllib.parse import urlparse

ARG_TZ = timezone(timedelta(hours=-3))
DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "usage_stats.db")

BOT_PATTERNS = (
    "bot", "crawler", "spider", "slurp", "duckduck", "google-inspection",
    "googleother", "gptbot", "chatgpt", "claudebot", "anthropic", "perplexity",
    "bytespider", "facebookexternalhit", "whatsapp", "twitterbot", "telegrambot",
    "curl/", "python-requests", "python-httpx", "axios/", "go-http-client",
    "uptimerobot", "render/", "kube-probe", "headlesschrome", "lighthouse",
    "testclient",
)

PAGE_PATHS = {"/", "/emergencias"}
IGNORED_PREFIXES = ("/static/", "/api/overlay/", "/favicon.ico")


def _classify_ua(ua: str) -> str:
    low = (ua or "").lower()
    if not low:
        return "bot"
    for tok in BOT_PATTERNS:
        if tok in low:
            return "bot"
    return "human"


def _extract_ref_source(referer: str, host: str) -> str:
    if not referer:
        return "direct"
    try:
        u = urlparse(referer)
        dom = (u.netloc or "").lower().lstrip("www.")
        if not dom or (host and dom == host.lower().lstrip("www.")):
            return "internal"
        if "google." in dom:
            return "google"
        if "facebook." in dom or "fb." in dom or "l.facebook" in dom:
            return "facebook"
        if "instagram." in dom:
            return "instagram"
        if "t.co" in dom or "twitter." in dom or "x.com" in dom:
            return "x_twitter"
        if "github." in dom:
            return "github"
        if "bing." in dom:
            return "bing"
        if "wa.me" in dom or "whatsapp" in dom:
            return "whatsapp"
        return dom[:40]
    except Exception:
        return "other"


class UsageAnalyticsStore:
    def __init__(self, db_path: str = DB_PATH):
        self.db_path = db_path
        self.started_at_ts = time.time()
        self.started_at_art = datetime.now(ARG_TZ).strftime("%Y-%m-%d %H:%M:%S ART")
        self._daily_salt = secrets.token_hex(16)
        self._salt_day = datetime.now(ARG_TZ).strftime("%Y-%m-%d")
        self._lock = threading.Lock()
        self._init_db()

    def _init_db(self) -> None:
        os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts REAL NOT NULL,
                    day_art TEXT NOT NULL,
                    hour_art TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    visitor_hash TEXT NOT NULL,
                    path TEXT NOT NULL,
                    region TEXT DEFAULT '',
                    referrer TEXT DEFAULT ''
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_events_day ON events(day_art);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_events_path ON events(path);")

    def _visitor_hash(self, day_art: str, ip: str, ua: str) -> str:
        if day_art != self._salt_day:
            self._salt_day = day_art
            self._daily_salt = secrets.token_hex(16)
        raw = f"{self._daily_salt}|{day_art}|{ip}|{ua[:80]}".encode("utf-8", errors="ignore")
        return hashlib.sha256(raw).hexdigest()[:16]

    def record(
        self,
        *,
        method: str,
        path: str,
        query_region: str,
        client_ip: str,
        user_agent: str,
        referer: str,
        host: str,
        status_code: int,
    ) -> None:
        if method != "GET" and path != "/api/reports":
            return
        if status_code >= 500:
            return
        if path == "/api/health" or path == "/api/stats":
            return
        for pref in IGNORED_PREFIXES:
            if path.startswith(pref):
                return

        # Normalize landing paths and API actions of interest
        is_page = path in PAGE_PATHS or path.startswith("/zona/")
        is_api = path.startswith("/api/") or path in ("/docs", "/redoc", "/openapi.json", "/.well-known/openapi.json", "/llms.txt", "/llms-full.txt")
        if not (is_page or is_api):
            return

        now = datetime.now(ARG_TZ)
        day_art = now.strftime("%Y-%m-%d")
        hour_art = now.strftime("%Y-%m-%d %H:00")
        kind = _classify_ua(user_agent)
        vhash = self._visitor_hash(day_art, client_ip, user_agent)
        ref = _extract_ref_source(referer, host) if is_page else ""

        with self._lock:
            try:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        "INSERT INTO events (ts, day_art, hour_art, kind, visitor_hash, path, region, referrer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (time.time(), day_art, hour_art, kind, vhash, path, query_region or "", ref),
                    )
                    # Prune records older than 14 days to keep disk tiny
                    cutoff = time.time() - 14 * 86400
                    conn.execute("DELETE FROM events WHERE ts < ?", (cutoff,))
            except Exception:
                pass

    def summary(self, ga4_enabled: bool = False) -> Dict[str, Any]:
        now = datetime.now(ARG_TZ)
        today = now.strftime("%Y-%m-%d")
        since_24h = time.time() - 86400.0
        uptime_h = round((time.time() - self.started_at_ts) / 3600.0, 2)

        with self._lock:
            with sqlite3.connect(self.db_path) as conn:
                rows = conn.execute(
                    "SELECT ts, day_art, kind, visitor_hash, path, region, referrer FROM events"
                ).fetchall()

        human_pageviews = 0
        bot_pageviews = 0
        human_api_calls = 0
        bot_api_calls = 0
        uniq_humans_all = set()
        uniq_humans_today = set()
        uniq_humans_24h = set()
        pages_counter: Counter[str] = Counter()
        actions_counter: Counter[str] = Counter()
        regions_counter: Counter[str] = Counter()
        ref_counter: Counter[str] = Counter()
        ai_docs_hits = 0

        for ts, day_art, kind, vh, path, reg, ref in rows:
            is_page = path in PAGE_PATHS or path.startswith("/zona/")
            if path in ("/docs", "/redoc", "/openapi.json", "/.well-known/openapi.json", "/llms.txt", "/llms-full.txt"):
                ai_docs_hits += 1
            if kind == "human":
                uniq_humans_all.add(vh)
                if day_art == today:
                    uniq_humans_today.add(vh)
                if ts >= since_24h:
                    uniq_humans_24h.add(vh)
                if is_page:
                    human_pageviews += 1
                    pages_counter[path] += 1
                    if ref and ref != "internal":
                        ref_counter[ref] += 1
                else:
                    human_api_calls += 1
                    if path in ("/api/point", "/api/nearest-safe", "/api/flood-stats", "/api/profile", "/api/rainviewer", "/api/reports", "/api/audit"):
                        actions_counter[path] += 1
                if reg in ("formosa", "clorinda", "herradura"):
                    regions_counter[reg] += 1
            else:
                if is_page:
                    bot_pageviews += 1
                else:
                    bot_api_calls += 1

        return {
            "instance_started_at_art": self.started_at_art,
            "uptime_hours": uptime_h,
            "privacy_policy": "Zero cookies, zero raw IP storage; unique visitors computed via daily-rotated salted SHA-256 hash.",
            "note_persistence": (
                "Estadísticas en vivo de la instancia activa en Render (en plan gratuito el contador local se reinicia al dormir/redesplegar; "
                + ("GA4 permanente ACTIVO)." if ga4_enabled else "para historial permanente entre reinicios configurar GA4_MEASUREMENT_ID).")
            ),
            "ga4_permanent_analytics_enabled": ga4_enabled,
            "humans": {
                "unique_visitors_today": len(uniq_humans_today),
                "unique_visitors_24h": len(uniq_humans_24h),
                "unique_visitors_since_boot": len(uniq_humans_all),
                "pageviews": human_pageviews,
                "api_interactions": human_api_calls,
                "coordinate_checks": actions_counter.get("/api/point", 0),
                "safe_zone_searches": actions_counter.get("/api/nearest-safe", 0),
                "flood_simulations": actions_counter.get("/api/flood-stats", 0),
                "profile_cuts": actions_counter.get("/api/profile", 0),
                "doppler_radar_loads": actions_counter.get("/api/rainviewer", 0),
            },
            "bots_and_crawlers": {
                "pageviews": bot_pageviews,
                "api_calls": bot_api_calls,
                "openapi_and_llms_txt_hits": ai_docs_hits,
            },
            "top_pages": dict(pages_counter.most_common(10)),
            "regions_activity": dict(regions_counter.most_common(5)),
            "referrers": dict(ref_counter.most_common(10)),
        }
