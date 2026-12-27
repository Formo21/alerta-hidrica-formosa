import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient
from app.main import app


def run_tests():
    client = TestClient(app)
    tests = [
        ("/", "text/html"),
        ("/static/app.js", "javascript"),
        ("/static/styles.css", "text/css"),
        ("/api/health", "application/json"),
        ("/api/live/all", "application/json"),
        ("/api/point?lat=-26.2225&lon=-58.2864", "application/json"),
        ("/api/point?lat=-26.2665&lon=-58.2595", "application/json"),
        ("/api/point?lat=-26.2197&lon=-58.2823", "application/json"),
        ("/api/profile?lat1=-26.2225&lon1=-58.2864&lat2=-26.2665&lon2=-58.2595&steps=60", "application/json"),
        ("/api/overlay/aptitud.png", "image/png"),
        ("/api/overlay/s1c.png", "image/png"),
        ("/api/overlay/flood.png?level=10.73", "image/png"),
        ("/api/flood-stats?level=10.73", "application/json"),
        ("/api/geojson/renabap", "application/json"),
        ("/api/geojson/ign-benchmarks", "application/json"),
        ("/api/geojson/defenses", "application/json"),
        ("/api/emergency", "application/json"),
        ("/api/export/barrios.csv", "text/csv"),
        ("/api/export/barrios.json", "application/json"),
    ]
    for url, expect in tests:
        r = client.get(url)
        assert r.status_code == 200, f"{url} failed: {r.status_code} {r.text[:200]}"
        ct = r.headers.get("content-type", "")
        assert expect in ct, f"{url} bad ct: {ct}"
        ct_short = ct.split(";")[0]
        print(f"  PASS [200] {url:72s} ({len(r.content):>7d} bytes | {ct_short})")

    live = client.get("/api/live/all").json()
    print("\nLIVE TELEMETRY:")
    print(f"  updated_at={live['updated_at_art']} | Pto Formosa={live['puerto_formosa_live_m']} m")
    print(f"  live flags -> PNA={live['pna']['live']} | INA_obs={live['ina']['live_obs']} | INA_fc={live['ina']['live_forecast']} | Weather={live['weather_flood']['weather_live']} | GloFAS={live['weather_flood']['flood_live']} | S1C={live['sentinel1']['live']}")
    pred = live["prediction"]
    print(f"  prediction -> INA peak={pred['pico_ina_central_m']} m | Climate-Coupled peak={pred['pico_prediccion_clima_m']} m | prob_1983={pred['prob_superar_1983']}")
    print(f"  pumping_stress -> {pred['pumping_stress']}")

    for name, lat, lon in [
        ("Lote Rural 222", -26.2225, -58.2864),
        ("Pueblo de Dios (EPEP 5)", -26.2197, -58.2823),
        ("Virgen del Carmen Centro", -26.2525, -58.2550),
        ("Villa del Carmen I", -26.2665, -58.2595),
    ]:
        pt = client.get(f"/api/point?lat={lat}&lon={lon}").json()
        print(f"  POINT {name:26s}: cota={pt['cota_escala_m']} m ({pt['cota_ign_m']} m IGN) | vs_hoy={pt['margenes_m']['vs_actual_pna']:+.2f} m | {pt['clasificacion']['etiqueta']}")

    print("\nALL 19 ENDPOINT TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
