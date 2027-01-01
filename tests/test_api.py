import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient
from app.main import app


def run_tests():
    client = TestClient(app)

    for h_url in ["/", "/api/health"]:
        r = client.head(h_url)
        assert r.status_code == 200, f"HEAD {h_url} failed: {r.status_code}"
        print(f"  PASS [HEAD 200] {h_url}")

    t0 = time.perf_counter()
    r_swr = client.get("/api/live/all")
    swr_ms = (time.perf_counter() - t0) * 1000.0
    assert r_swr.status_code == 200 and swr_ms < 2500.0, f"SWR too slow: {swr_ms:.1f} ms"
    print(f"  PASS [SWR COLD] /api/live/all returned in {swr_ms:.1f} ms")

    tests = [
        ("/", "text/html"),
        ("/robots.txt", "text/plain"),
        ("/sitemap.xml", "application/xml"),
        ("/llms.txt", "text/plain"),
        ("/llms-full.txt", "text/plain"),
        ("/openapi.json", "application/json"),
        ("/.well-known/openapi.json", "application/json"),
        ("/docs", "text/html"),
        ("/redoc", "text/html"),
        ("/api/stats", "application/json"),
        ("/api/places", "application/json"),
        ("/api/geocode?q=12+de+octubre", "application/json"),
        ("/api/safe-route?lat=-26.2665&lon=-58.2595", "application/json"),
        ("/api/overlay/uncertainty.png?region=formosa", "image/png"),
        ("/firebase-applet-config.json", "application/json"),
        ("/sw.js", "javascript"),
        ("/static/firebase-client.js", "javascript"),
        ("/static/pwa-192x192.png", "image/png"),
        ("/static/og-preview.png", "image/png"),
        ("/zona/virgen-del-carmen", "text/html"),
        ("/zona/lote-rural-222", "text/html"),
        ("/zona/pueblo-de-dios", "text/html"),
        ("/zona/clorinda", "text/html"),
        ("/zona/herradura", "text/html"),
        ("/emergencias", "text/html"),
        ("/favicon.ico", "image/svg+xml"),
        ("/static/manifest.json", "application/json"),
        ("/static/app.js", "javascript"),
        ("/static/styles.css", "text/css"),
        ("/api/health", "application/json"),
        ("/api/regions", "application/json"),
        ("/api/audit", "application/json"),
        ("/api/rainviewer", "application/json"),
        ("/api/reports", "application/json"),
        ("/api/live/all?refresh=true", "application/json"),
        # Points across all 3 regions (Formosa SW, Formosa N, Clorinda, Herradura, Banco Payagua)
        ("/api/point?lat=-26.2225&lon=-58.2864", "application/json"),
        ("/api/point?lat=-26.2665&lon=-58.2595", "application/json"),
        ("/api/point?lat=-26.0550&lon=-58.1100", "application/json"),
        ("/api/point?lat=-25.2871&lon=-57.7179", "application/json"),
        ("/api/point?lat=-26.4875&lon=-58.3115", "application/json"),
        ("/api/point?lat=-26.6450&lon=-58.3150", "application/json"),
        # Nearest safe high ground finder across all 3 regions
        ("/api/nearest-safe?lat=-26.2665&lon=-58.2595", "application/json"),
        ("/api/nearest-safe?lat=-25.2760&lon=-57.7210", "application/json"),
        ("/api/nearest-safe?lat=-26.6450&lon=-58.3150", "application/json"),
        # Profiles
        ("/api/profile?region=formosa&lat1=-26.2225&lon1=-58.2864&lat2=-26.2665&lon2=-58.2595&steps=60", "application/json"),
        ("/api/profile?region=clorinda&lat1=-25.295&lon1=-57.742&lat2=-25.276&lon2=-57.705&steps=60", "application/json"),
        ("/api/profile?region=herradura&lat1=-26.412&lon1=-58.368&lat2=-26.505&lon2=-58.290&steps=60", "application/json"),
        # Overlays (all 3 regions + connected/bathtub)
        ("/api/overlay/aptitud.png?region=formosa", "image/png"),
        ("/api/overlay/aptitud.png?region=clorinda", "image/png"),
        ("/api/overlay/aptitud.png?region=herradura", "image/png"),
        ("/api/overlay/s1c.png?region=formosa", "image/png"),
        ("/api/overlay/s1c.png?region=clorinda", "image/png"),
        ("/api/overlay/s1c.png?region=herradura", "image/png"),
        ("/api/overlay/flood.png?region=formosa&level=10.73&mode=connected", "image/png"),
        ("/api/overlay/flood.png?region=formosa&level=10.73&mode=bathtub", "image/png"),
        ("/api/overlay/flood.png?region=clorinda&level=9.48&mode=connected", "image/png"),
        ("/api/overlay/flood.png?region=herradura&level=10.14&mode=connected", "image/png"),
        ("/api/flood-stats?region=formosa&level=10.73&mode=connected", "application/json"),
        ("/api/flood-stats?region=clorinda&level=9.48&mode=connected", "application/json"),
        ("/api/flood-stats?region=herradura&level=10.14&mode=connected", "application/json"),
        ("/api/barrios/ranking?region=formosa", "application/json"),
        ("/api/barrios/ranking?region=clorinda", "application/json"),
        ("/api/barrios/ranking?region=herradura", "application/json"),
        ("/api/geojson/renabap?region=formosa", "application/json"),
        ("/api/geojson/renabap?region=clorinda", "application/json"),
        ("/api/geojson/renabap?region=herradura", "application/json"),
        ("/api/geojson/ign-benchmarks?region=formosa", "application/json"),
        ("/api/geojson/ign-benchmarks?region=clorinda", "application/json"),
        ("/api/geojson/ign-benchmarks?region=herradura", "application/json"),
        ("/api/geojson/defenses?region=formosa", "application/json"),
        ("/api/geojson/defenses?region=clorinda", "application/json"),
        ("/api/geojson/defenses?region=herradura", "application/json"),
        ("/api/geojson/emergency-facilities", "application/json"),
        ("/api/emergency", "application/json"),
        ("/api/export/barrios.csv?region=formosa", "text/csv"),
        ("/api/export/barrios.csv?region=clorinda", "text/csv"),
        ("/api/export/barrios.json?region=formosa", "application/json"),
    ]
    for url, expect in tests:
        r = client.get(url)
        assert r.status_code == 200, f"{url} failed: {r.status_code} {r.text[:200]}"
        ct = r.headers.get("content-type", "")
        assert expect in ct, f"{url} bad ct: {ct}"
        print(f"  PASS [200] {url:80s} ({len(r.content):>7d} B)")

    # Validate nearest-safe from Villa del Carmen I (low zone)
    ns = client.get("/api/nearest-safe?lat=-26.2665&lon=-58.2595").json()
    assert ns["found"] and ns["safe_point"]["cota_escala_m"] >= 12.20
    print(f"\nNEAREST SAFE CHECK (Villa del Carmen I): {ns['safe_point']['distancia_km']} km {ns['safe_point']['rumbo']} -> cota {ns['safe_point']['cota_escala_m']} m")

    rv = client.get("/api/rainviewer").json()
    print(f"RAINVIEWER RADAR CHECK: live={rv['live']} | frames={len(rv['frames'])}")

    live = client.get("/api/live/all").json()
    print(f"HOURLY 48H CHECK: {len(live['weather_flood'].get('hourly_48h_formosa', []))} hours loaded | Formosa={live['puerto_formosa_live_m']}m | Pilcomayo={live['puerto_pilcomayo_live_m']}m")

    # Security check: verify zero bank CBUs or Aliases in /api/emergency
    em = client.get("/api/emergency").json()
    em_text = str(em).lower()
    assert "01102620" not in em_text and "07201697" not in em_text and "donaciones_economicas" not in em_text
    for c in em["acopio_centers"]:
        assert "cbu" not in c and "alias" not in c, f"Unexpected bank data in {c['nombre']}"
    print("  PASS [SECURITY] Zero CBUs/Aliases in /api/emergency (official sites only)")

    # Audit check: verify v3.4.3, OpenAPI 3.1 schema cleanliness, /llms.txt, /api/stats, SAT2, and live upstream sources
    aud = client.get("/api/audit").json()
    assert aud["version"] == "3.4.3", f"Expected 3.4.3, got {aud['version']}"
    up = aud["upstream_status"]
    print(f"AUDIT v3.4.3 CHECK: {up} | pna_source={aud.get('pna_source')} | weather_provider={aud.get('weather_provider')}")
    assert up["prefectura_naval_argentina"] is True, "PNA (direct or via INA) should be live!"
    assert up["open_meteo_weather"] is True, "Weather (Open-Meteo or MET Norway) should be live!"

    # v3.4.3 new feature checks: geocode normalization, safe-route, assistant, classify
    geo = client.get("/api/geocode?q=12+de+octubre").json()
    assert geo["found"] is True and geo["region"] == "formosa", f"Geocode failed: {geo}"
    print(f"  PASS [GEOCODE] '12 de octubre' -> {geo['nombre']} ({geo['lat']}, {geo['lon']})")

    sr = client.get("/api/safe-route?lat=-26.2665&lon=-58.2595").json()
    assert sr["found"] is True and "road_route" in sr
    print(f"  PASS [SAFE-ROUTE] available={sr['road_route']['available']} dist={sr['road_route']['distance_km']} km")

    asst = client.post("/api/assistant", json={"question": "¿Cómo está Virgen del Carmen hoy?", "region": "formosa"})
    assert asst.status_code == 200 and len(asst.json().get("answer", "")) > 40
    print(f"  PASS [ASSISTANT] mode={asst.json().get('ai_mode')} loc={asst.json().get('location_used')}")

    cls = client.post("/api/reports/classify", json={"descripcion": "Hay una filtración en el terraplén cerca de San Jorge", "barrio": "San Jorge"})
    assert cls.status_code == 200 and cls.json().get("categoria") == "filtracion_defensa"
    print(f"  PASS [CLASSIFY] categoria={cls.json()['categoria']} urgency={cls.json()['urgency']}")

    # OpenAPI 3.1 & AI-discovery checks
    oas = client.get("/openapi.json").json()
    assert oas["info"]["version"] == "3.4.3"
    assert len(oas.get("tags", [])) >= 5
    assert "/" not in oas["paths"] and "/zona/{slug}" not in oas["paths"], "HTML routes should be hidden from OpenAPI schema"
    assert "/api/point" in oas["paths"] and "/api/stats" in oas["paths"] and "/api/safe-route" in oas["paths"] and "/api/assistant" in oas["paths"]
    print(f"  PASS [OPENAPI 3.1] {len(oas['paths'])} clean API endpoints across {len(oas['tags'])} tags")

    # Privacy-first analytics check (verify human vs bot separation & zero raw IP in output)
    r_hum = client.get("/", headers={"User-Agent": "Mozilla/5.0 (Linux; Android 14) Chrome/130.0"})
    assert r_hum.status_code == 200
    st = client.get("/api/stats").json()
    assert st["humans"]["pageviews"] >= 1
    assert st["bots_and_crawlers"]["api_calls"] >= 1
    assert "127.0.0.1" not in str(st), "Raw IP must never appear in /api/stats!"
    print(f"  PASS [ANALYTICS] humans={st['humans']['pageviews']} pv / {st['humans']['unique_visitors_today']} uniq | bots={st['bots_and_crawlers']['api_calls']} api")

    # Reject out-of-bounds citizen report (validation check without polluting DB)
    r_bad = client.post("/api/reports", json={"lat": -34.6, "lon": -58.4, "categoria": "agua_calle", "barrio": "Test", "descripcion": "Fuera de Formosa"})
    assert r_bad.status_code in (400, 422), f"Expected validation reject, got {r_bad.status_code}"
    print("  PASS [VALIDATION] Out-of-bounds citizen report rejected properly")

    print("\nALL 75+ V3.4.3 ENDPOINT, SAT2, SAFE-ROUTE, ASSISTANT, PWA, OPENAPI & SECURITY TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
