import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient
from app.main import app


def run_tests():
    client = TestClient(app)

    # 1. Check HEAD / and HEAD /api/health (Render load balancer probes!)
    for h_url in ["/", "/api/health"]:
        r = client.head(h_url)
        assert r.status_code == 200, f"HEAD {h_url} failed: {r.status_code}"
        print(f"  PASS [HEAD 200] {h_url}")

    # 2. Check cold SWR latency (returns immediately without blocking 15s on PNA/INA!)
    t0 = time.perf_counter()
    r_swr = client.get("/api/live/all")
    swr_ms = (time.perf_counter() - t0) * 1000.0
    assert r_swr.status_code == 200 and swr_ms < 2000.0, f"SWR too slow: {swr_ms:.1f} ms"
    print(f"  PASS [SWR COLD] /api/live/all returned in {swr_ms:.1f} ms (non-blocking!)")

    # 3. Full endpoint suite across BOTH regions (Formosa + Clorinda)
    tests = [
        ("/", "text/html"),
        ("/favicon.ico", "image/svg+xml"),
        ("/static/manifest.json", "application/json"),
        ("/static/app.js", "javascript"),
        ("/static/styles.css", "text/css"),
        ("/api/health", "application/json"),
        ("/api/regions", "application/json"),
        ("/api/audit", "application/json"),
        ("/api/live/all?refresh=true", "application/json"),
        ("/api/point?lat=-26.2225&lon=-58.2864", "application/json"),
        ("/api/point?lat=-26.2665&lon=-58.2595", "application/json"),
        ("/api/point?lat=-26.0550&lon=-58.1100", "application/json"),
        ("/api/point?lat=-25.2871&lon=-57.7179", "application/json"),
        ("/api/point?lat=-25.2760&lon=-57.7210", "application/json"),
        ("/api/profile?region=formosa&lat1=-26.2225&lon1=-58.2864&lat2=-26.2665&lon2=-58.2595&steps=60", "application/json"),
        ("/api/profile?region=clorinda&lat1=-25.295&lon1=-57.742&lat2=-25.276&lon2=-57.705&steps=60", "application/json"),
        ("/api/overlay/aptitud.png?region=formosa", "image/png"),
        ("/api/overlay/aptitud.png?region=clorinda", "image/png"),
        ("/api/overlay/s1c.png?region=formosa", "image/png"),
        ("/api/overlay/s1c.png?region=clorinda", "image/png"),
        ("/api/overlay/flood.png?region=formosa&level=10.73&mode=connected", "image/png"),
        ("/api/overlay/flood.png?region=formosa&level=10.73&mode=bathtub", "image/png"),
        ("/api/overlay/flood.png?region=clorinda&level=9.44&mode=connected", "image/png"),
        ("/api/flood-stats?region=formosa&level=10.73&mode=connected", "application/json"),
        ("/api/flood-stats?region=clorinda&level=9.44&mode=connected", "application/json"),
        ("/api/barrios/ranking?region=formosa", "application/json"),
        ("/api/barrios/ranking?region=clorinda", "application/json"),
        ("/api/geojson/renabap?region=formosa", "application/json"),
        ("/api/geojson/renabap?region=clorinda", "application/json"),
        ("/api/geojson/ign-benchmarks?region=formosa", "application/json"),
        ("/api/geojson/ign-benchmarks?region=clorinda", "application/json"),
        ("/api/geojson/defenses?region=formosa", "application/json"),
        ("/api/geojson/defenses?region=clorinda", "application/json"),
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
        print(f"  PASS [200] {url:78s} ({len(r.content):>7d} B)")

    aud = client.get("/api/audit").json()
    print("\nAUDIT SUMMARY:")
    print("  Upstream live:", aud["upstream_status"])
    for rid in ("formosa", "clorinda"):
        c = aud["calibration"][rid]
        print(f"  {rid.upper():8s}: n={c['n_benchmarks']} IGN BMs | RMSE={c['rmse_m']}m | MAE={c['mae_m']}m | MAD={c['mad_m']}m | SAR24={c['sar_water_24dic_km2']} km2 (+{c['sar_new_flood_km2']} km2)")

    fs_conn = client.get("/api/flood-stats?region=formosa&level=10.73&mode=connected").json()
    fs_bath = client.get("/api/flood-stats?region=formosa&level=10.73&mode=bathtub").json()
    print(f"  Hydro Connectivity Check (Formosa @ 10.73m): connected={fs_conn['area_below_km2']} km2 + isolated_protected={fs_conn['area_isolated_km2']} km2 vs bathtub={fs_bath['area_below_km2']} km2")

    rk_clo = client.get("/api/barrios/ranking?region=clorinda").json()
    print(f"  Top 3 Clorinda barrios at risk ({rk_clo['live_level_m']}m):", [(b["nombre"], b["pct_lt_actual"]) for b in rk_clo["barrios"][:3]])

    print("\nALL 40+ V2.0 ENDPOINT TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
