/* Alerta Hídrica Formosa — Interactive Civic & Scientific Client */

const BOUNDS = [[-26.290, -58.310], [-26.090, -58.120]];
let map, baseLayers, currentBase, labelsOverlay;
let lyrAptitud, lyrS1C, lyrFloodSim, lyrRenabap, lyrDefenses, lyrIGN, lyrAcopio;
let queryMarker = null;
let liveState = null;
let emergencyState = null;

// Profile A -> B state
let profileMode = false;
let profilePts = [];
let profileLayerGroup = null;
let chartHydro = null, chartRain = null, chartGlofas = null, chartProfile = null;

function initMap() {
  map = L.map("map", { zoomControl: true, preferCanvas: true }).setView([-26.208, -58.222], 12);

  baseLayers = {
    streets: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© OpenStreetMap contributors"
    }),
    satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19, attribution: "© Esri World Imagery"
    }),
    relief: L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
      maxZoom: 17, attribution: "© OpenTopoMap (SRTM / OSM)"
    }),
    dark: L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      maxZoom: 19, attribution: "© CartoDB Dark Matter"
    }),
  };
  labelsOverlay = L.tileLayer("https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png", {
    maxZoom: 19, pane: "overlayPane"
  });

  currentBase = baseLayers.streets.addTo(map);

  // Raster scientific overlays
  lyrAptitud = L.imageOverlay("/api/overlay/aptitud.png", BOUNDS, { opacity: 0.78, zIndex: 200 }).addTo(map);
  lyrS1C = L.imageOverlay("/api/overlay/s1c.png", BOUNDS, { opacity: 0.90, zIndex: 250 }).addTo(map);
  lyrFloodSim = L.imageOverlay("/api/overlay/flood.png?level=10.14", BOUNDS, { opacity: 0.85, zIndex: 300 });

  profileLayerGroup = L.layerGroup().addTo(map);

  // Map click -> query point or pick profile A/B
  map.on("click", async (e) => {
    const { lat, lng } = e.latlng;
    if (profileMode) {
      handleProfileClick(lat, lng);
      return;
    }
    await inspectCoordinate(lat, lng, false);
  });

  // Base map switcher buttons
  document.querySelectorAll(".bm-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".bm-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const mode = btn.dataset.bm;
      if (currentBase) map.removeLayer(currentBase);
      if (map.hasLayer(labelsOverlay)) map.removeLayer(labelsOverlay);
      if (mode === "hybrid") {
        currentBase = baseLayers.satellite.addTo(map);
        labelsOverlay.addTo(map);
      } else {
        currentBase = baseLayers[mode].addTo(map);
      }
    });
  });

  // Layer checkboxes & opacity
  const bindToggle = (id, getLayer) => {
    document.getElementById(id).addEventListener("change", (ev) => {
      const lyr = getLayer();
      if (!lyr) return;
      if (ev.target.checked) lyr.addTo(map);
      else map.removeLayer(lyr);
    });
  };
  bindToggle("lyr-aptitud", () => lyrAptitud);
  bindToggle("lyr-s1c", () => lyrS1C);
  bindToggle("lyr-renabap", () => lyrRenabap);
  bindToggle("lyr-defenses", () => lyrDefenses);
  bindToggle("lyr-ign", () => lyrIGN);
  bindToggle("lyr-acopio", () => lyrAcopio);

  document.getElementById("opacity-slider").addEventListener("input", (ev) => {
    const op = parseFloat(ev.target.value);
    document.getElementById("opacity-val").textContent = `${Math.round(op * 100)}%`;
    lyrAptitud.setOpacity(op);
    lyrFloodSim.setOpacity(Math.min(1, op + 0.08));
  });
}

async function loadVectorLayers() {
  const [rn, ign, def] = await Promise.all([
    fetch("/api/geojson/renabap").then((r) => r.json()),
    fetch("/api/geojson/ign-benchmarks").then((r) => r.json()),
    fetch("/api/geojson/defenses").then((r) => r.json()),
  ]);

  lyrRenabap = L.geoJSON(rn, {
    style: (f) => ({
      color: f.properties.pct_lt_1014 > 25 ? "#991b1b" : "#3b0764",
      weight: 1.8,
      fillColor: f.properties.pct_lt_1014 > 25 ? "#ef4444" : "#7c3aed",
      fillOpacity: 0.12,
    }),
    onEachFeature: (f, layer) => {
      const p = f.properties;
      layer.bindPopup(`
        <b>${p.nombre}</b> (RENABAP #${p.id_renabap})<br/>
        Familias aprox.: <b>${p.familias ?? "N/D"}</b><br/>
        Cota mediana: <b>${p.cota_med} m</b> (p10–p90: ${p.cota_p10}–${p.cota_p90} m)<br/>
        Área &lt; 10,14 m (HOY): <b style="color:#b91c1c">${p.pct_lt_1014}%</b><br/>
        Área &lt; 10,73 m (1983): <b>${p.pct_lt_1073}%</b><br/>
        Área &ge; 12,20 m (Segura): <b style="color:#15803d">${p.pct_ge_1220}%</b>
      `);
    },
  }).addTo(map);

  lyrDefenses = L.geoJSON(def, {
    style: (f) =>
      f.properties.kind === "defensa"
        ? { color: "#111827", weight: 4, dashArray: "8,5", opacity: 0.92 }
        : { color: "#0369a1", weight: 2.2, opacity: 0.78 },
    onEachFeature: (f, l) => {
      l.bindTooltip(`${f.properties.kind === "defensa" ? "🛡️ " : "🌊 "}${f.properties.name}`);
    },
  }).addTo(map);

  lyrIGN = L.geoJSON(ign, {
    pointToLayer: (f, latlng) =>
      L.circleMarker(latlng, {
        radius: 6, fillColor: "#ec4899", color: "#111827", weight: 1.4, fillOpacity: 0.95,
      }),
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(
        `<b>Punto Fijo IGN Alta Precisión: ${p.nomenclatura}</b><br/>` +
        `Cota IGN oficial: <b>${p.cota_ign} m</b><br/>` +
        `Equiv. Escala Pto. Formosa: <b>${p.cota_escala} m</b><br/>Estado: ${p.estado}`
      );
    },
  }).addTo(map);
}

async function loadEmergencyHub() {
  emergencyState = await fetch("/api/emergency").then((r) => r.json());

  // Quick Jump Chips
  const chipBox = document.getElementById("quick-chips");
  chipBox.innerHTML = "";
  emergencyState.quick_locations.forEach((loc) => {
    const btn = document.createElement("button");
    btn.className = `chip chip-${loc.tag}`;
    btn.textContent = loc.nombre;
    btn.addEventListener("click", () => {
      map.flyTo([loc.lat, loc.lon], loc.zoom, { duration: 0.8 });
      inspectCoordinate(loc.lat, loc.lon, false);
    });
    chipBox.appendChild(btn);
  });

  // Emergency Contacts
  const emBox = document.getElementById("emergency-list");
  emBox.innerHTML = emergencyState.contacts
    .map(
      (c) => `
      <a class="em-item" href="${c.tel_href}">
        <span class="em-num">📞 ${c.telefono}</span>
        <span class="em-org">${c.organismo}</span>
        <span class="em-note">${c.notas}</span>
      </a>`
    )
    .join("");

  // Acopio Centers + Map Layer
  const acBox = document.getElementById("acopio-list");
  acBox.innerHTML = emergencyState.acopio_centers
    .map(
      (a) => `
      <div class="acopio-item">
        <div class="acopio-head">
          <span class="acopio-title">📦 ${a.nombre}</span>
          <button class="btn-mini" onclick="flyToAcopio(${a.lat}, ${a.lon}, '${a.nombre.replace(/'/g, "")}')">Ver mapa</button>
        </div>
        <div class="acopio-body">
          <div><b>Dirección:</b> ${a.direccion}</div>
          <div><b>Horario / Tel:</b> ${a.horario}${a.telefono ? " · " + a.telefono : ""}</div>
          <div><b>Reciben:</b> ${a.reciben}</div>
          ${
            a.alias
              ? `<span class="copy-pill" onclick="copyText('${a.alias}', this)">📋 Alias: ${a.alias}</span>`
              : ""
          }
          ${
            a.cbu
              ? `<span class="copy-pill" onclick="copyText('${a.cbu}', this)">📋 CBU: ${a.cbu}</span>`
              : ""
          }
        </div>
      </div>`
    )
    .join("");

  // Plot Acopio centers + Puerto Formosa Hydrometer on map
  const acMarkers = emergencyState.acopio_centers
    .filter((a) => a.lat < -26.0) // Formosa Capital points inside main view (Clorinda still clickable via button)
    .map((a) =>
      L.marker([a.lat, a.lon], {
        icon: L.divIcon({
          className: "acopio-pin",
          html: `<div style="background:#16a34a;color:#fff;border:2px solid #fff;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:13px;box-shadow:0 2px 6px rgba(0,0,0,0.4);">📦</div>`,
          iconSize: [24, 24], iconAnchor: [12, 12],
        }),
      }).bindPopup(`<b>${a.nombre}</b><br/>${a.direccion}<br/><b>Reciben:</b> ${a.reciben}${a.alias ? `<br/><b>Alias:</b> ${a.alias}` : ""}`)
    );
  // Add Puerto Formosa live gauge star
  acMarkers.push(
    L.marker([-26.1832, -58.1620], {
      icon: L.divIcon({
        className: "gauge-pin",
        html: `<div style="background:#dc2626;color:#fff;border:2px solid #fff;border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.45);">🌊</div>`,
        iconSize: [26, 26], iconAnchor: [13, 13],
      }),
    }).bindPopup("<b>Hidrómetro Puerto Formosa (PNA)</b><br/>Cero escala = 47,30 m IGN · Alerta 7,80 m · Evac. 8,30 m · Récord 1983: 10,73 m")
  );
  lyrAcopio = L.layerGroup(acMarkers).addTo(map);

  // Priorities & Safety
  document.getElementById("priority-list").innerHTML = emergencyState.donation_priorities.urgente
    .map((x) => `<li>${x}</li>`).join("");
  document.getElementById("nota-ropa").textContent = emergencyState.donation_priorities.nota_ropa;
  document.getElementById("safety-list").innerHTML = emergencyState.safety_protocols
    .map((s) => `<div class="safety-item"><b>${s.titulo}:</b> ${s.texto}</div>`).join("");

  // Verified APIs Directory
  document.getElementById("api-directory").innerHTML = emergencyState.verified_apis
    .map(
      (a) => `
      <div class="api-item">
        <b>${a.organismo}</b> <span class="badge-evac" style="background:#e0f2fe;color:#0369a1;">${a.formato}</span><br/>
        <span>${a.descripcion}</span><br/>
        <a href="${a.url}" target="_blank" rel="noopener">${a.url}</a>
      </div>`
    )
    .join("");
}

window.flyToAcopio = (lat, lon, name) => {
  map.flyTo([lat, lon], 15, { duration: 0.8 });
  L.popup().setLatLng([lat, lon]).setContent(`<b>📦 ${name}</b>`).openOn(map);
  document.getElementById("sidebar").classList.remove("open");
};

window.copyText = (txt, el) => {
  navigator.clipboard.writeText(txt).then(() => {
    const old = el.textContent;
    el.textContent = "✅ Copiado!";
    setTimeout(() => (el.textContent = old), 1500);
  });
};

async function loadLiveTelemetry(forceRefresh = false) {
  const btn = document.getElementById("btn-refresh");
  btn.textContent = "⏳...";
  try {
    liveState = await fetch(`/api/live/all?refresh=${forceRefresh}`).then((r) => r.json());
    renderTelemetry();
  } catch (err) {
    document.getElementById("live-badge").textContent = "Error al cargar telemetría";
  } finally {
    btn.textContent = "🔄 Actualizar";
  }
}

function renderTelemetry() {
  const lvl = liveState.puerto_formosa_live_m;
  const pnaFsa = liveState.puerto_formosa_pna;
  const pred = liveState.prediction;
  const pump = pred.pumping_stress;
  const fsaW = liveState.weather_flood.locations[0];

  // Top KPIs
  document.getElementById("kpi-river").textContent = `${lvl.toFixed(2).replace(".", ",")} m`;
  document.getElementById("kpi-river-state").textContent = pnaFsa
    ? `${pnaFsa.estado} · ${pnaFsa.fecha_hora}`
    : "Lectura oficial INA/PNA";

  const diff1983 = lvl - 10.73;
  document.getElementById("kpi-1983").textContent = `${diff1983 >= 0 ? "+" : ""}${diff1983.toFixed(2).replace(".", ",")} m`;
  document.getElementById("kpi-ina-peak").textContent = `Pico Clima+INA: ${pred.pico_prediccion_clima_m.toFixed(2).replace(".", ",")} m`;

  if (fsaW) {
    document.getElementById("kpi-rain").textContent = `+${fsaW.lluvia_prox_7d_mm.toFixed(1).replace(".", ",")} mm`;
    document.getElementById("kpi-temp").textContent = `${fsaW.current.temperature_2m}°C (ST ${fsaW.current.apparent_temperature}°C) · HR ${fsaW.current.relative_humidity_2m}%`;
  }

  document.getElementById("kpi-pump").textContent = `${pump.score}/100 (${pump.nivel})`;
  document.getElementById("kpi-pump-box").style.borderLeftColor = pump.color;
  document.getElementById("kpi-pump-sub").textContent = `Pico lluvia ${pump.dia_pico_lluvia?.slice(5) || ""}: ${pump.pico_lluvia_mm} mm`;

  // Sync simulator live preset button
  const btnSimLive = document.getElementById("btn-sim-live");
  btnSimLive.dataset.sim = lvl.toFixed(2);
  btnSimLive.textContent = `HOY: ${lvl.toFixed(2).replace(".", ",")}`;
  document.getElementById("sim-slider").value = lvl.toFixed(2);
  document.getElementById("sim-level-val").textContent = `${lvl.toFixed(2).replace(".", ",")} m`;

  document.getElementById("live-badge").textContent = `⚡ En vivo: ${liveState.updated_at_art} · Pto. Formosa ${lvl.toFixed(2)} m`;

  // PNA Basin Table
  const tbody = document.querySelector("#pna-table tbody");
  tbody.innerHTML = liveState.pna.ports
    .map((p) => {
      const varStr = p.variacion_m != null ? `${p.variacion_m >= 0 ? "+" : ""}${p.variacion_m.toFixed(2)}` : "-";
      const evacStr = p.evacuacion_m != null ? `${p.evacuacion_m.toFixed(2)} m` : "-";
      const badge = (p.estado || "").includes("EVAC")
        ? `<span class="badge-evac">${p.estado}</span>`
        : p.estado || "-";
      const recTag = p.vs_1983_m != null && p.vs_1983_m > 0 ? " 🔥RÉCORD" : "";
      return `<tr>
        <td><b>${p.puerto}</b>${recTag}</td>
        <td><b>${p.altura_str} m</b></td>
        <td>${varStr}</td>
        <td>${evacStr}</td>
        <td>${badge}</td>
      </tr>`;
    })
    .join("");
  document.getElementById("pna-source-note").textContent = `Fuente: ${liveState.pna.source}`;

  // Prediction Summary Box
  document.getElementById("pred-summary").innerHTML = `
    <b>Diagnóstico Predictivo (INA + Clima):</b><br/>
    • Sesgo actual PNA vs INA central: <b>${pred.sesgo_actual_pna_vs_ina_m >= 0 ? "+" : ""}${pred.sesgo_actual_pna_vs_ina_m} m</b><br/>
    • Pico proyectado INA oficial (cal 312): <b>${pred.pico_ina_central_m} m</b><br/>
    • Pico escenario acoplado a lluvias (+${fsaW?.lluvia_prox_7d_mm || 0} mm Fsa / +${liveState.weather_flood.locations[2]?.lluvia_prox_7d_mm || 0} mm Asu): <b style="color:#b91c1c">${pred.pico_prediccion_clima_m} m</b><br/>
    • Probabilidad de alcanzar/superar récord 1983 (10,73 m): <b>${pred.prob_superar_1983}</b>
  `;

  // Weather Cards
  document.getElementById("weather-cards").innerHTML = liveState.weather_flood.locations
    .map(
      (loc) => `
      <div class="w-card">
        <div>
          <div class="w-title">${loc.nombre}</div>
          <div class="w-meta">HR: ${loc.current.relative_humidity_2m}% · Viento: ${loc.current.wind_speed_10m} km/h · Presión: ${loc.current.pressure_msl} hPa</div>
          <div class="w-meta">Últ. 7d: <b>${loc.lluvia_7d_pasados_mm} mm</b> · <b>Próx. 7d: +${loc.lluvia_prox_7d_mm} mm</b></div>
        </div>
        <div class="w-temp">${loc.current.temperature_2m}°C<div class="w-meta">ST ${loc.current.apparent_temperature}°C</div></div>
      </div>`
    )
    .join("");

  // Pumping Stress Detail
  document.getElementById("pumping-detail").innerHTML = `
    <div class="diag-adv ${pump.score >= 70 ? "danger" : ""}">
      <b>Índice de Estrés de Bombeo: ${pump.score}/100 (${pump.nivel})</b><br/>
      • Estado de compuertas: <b>${pump.compuertas_gravedad}</b><br/>
      • Lluvia prevista 7 días (Formosa Capital): <b>+${pump.lluvia_7d_formosa_mm} mm</b><br/>
      • Día más crítico de tormenta: <b>${pump.dia_pico_lluvia} (${pump.pico_lluvia_mm} mm)</b><br/>
      • Cuando las compuertas están cerradas por altura del río Paraguay, toda la lluvia urbana debe bombearse mecánicamente: vigilar anegamientos temporales en barrios bajos.
    </div>
  `;

  // Sentinel-1C freshness
  const s1 = liveState.sentinel1;
  const scenesHtml = (s1.recent_scenes || [])
    .slice(0, 3)
    .map((x) => `<li><code>${x.datetime?.slice(0, 16)} UTC</code> — ${x.id.slice(0, 36)}...</li>`)
    .join("");
  document.getElementById("s1-freshness").innerHTML = `
    <b>Estado Sentinel-1C STAC (${s1.live ? "En vivo" : "Caché"}):</b><br/>
    Capa radar activa en mapa: <code>2026-12-24 09:20 UTC</code>. Últimas pasadas detectadas sobre Formosa:
    <ul style="margin:4px 0 0 16px;padding:0;">${scenesHtml}</ul>
  `;

  renderCharts();
}

function renderCharts() {
  // 1. Hydrograph + Weather-Coupled Prediction
  const obs = liveState.ina.observed_formosa.slice(-18);
  const predSeries = liveState.prediction.series;
  const dateSet = Array.from(new Set([...obs.map((x) => x.fecha), ...predSeries.map((x) => x.fecha)])).sort();
  const obsMap = Object.fromEntries(obs.map((x) => [x.fecha, x.altura_m]));
  const inaMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.ina_main_m]));
  const adjMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.ajustado_pna_m]));
  const cliMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.prediccion_clima_m]));

  if (chartHydro) chartHydro.destroy();
  chartHydro = new Chart(document.getElementById("chart-hydro"), {
    type: "line",
    data: {
      labels: dateSet.map((d) => d.slice(5)),
      datasets: [
        { label: "Observado PNA/INA", data: dateSet.map((d) => obsMap[d] ?? null), borderColor: "#0d47a1", backgroundColor: "#0d47a1", borderWidth: 2.5, pointRadius: 2.8, tension: 0.2 },
        { label: "INA Oficial (cal 312)", data: dateSet.map((d) => inaMap[d] ?? null), borderColor: "#f59e0b", borderDash: [5, 4], borderWidth: 2, pointRadius: 2, tension: 0.2 },
        { label: "Predicción Acoplada al Clima", data: dateSet.map((d) => cliMap[d] ?? null), borderColor: "#dc2626", backgroundColor: "rgba(220,38,38,0.12)", borderWidth: 2.6, pointRadius: 3, fill: false, tension: 0.2 },
        { label: "Récord 1983 (10,73 m)", data: dateSet.map(() => 10.73), borderColor: "#7f1d1d", borderDash: [2, 2], borderWidth: 1.5, pointRadius: 0 },
        { label: "Evacuación (8,30 m)", data: dateSet.map(() => 8.30), borderColor: "#ea580c", borderDash: [3, 3], borderWidth: 1.2, pointRadius: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 10 } } } },
      scales: { y: { min: 6.5, max: 11.5, title: { display: true, text: "metros", font: { size: 10 } } } },
    },
  });

  // 2. Daily Rain Chart
  const fsaD = liveState.weather_flood.locations[0]?.daily.slice(-16) || [];
  const asuMap = Object.fromEntries((liveState.weather_flood.locations[2]?.daily || []).map((x) => [x.fecha, x.lluvia_mm]));
  if (chartRain) chartRain.destroy();
  chartRain = new Chart(document.getElementById("chart-rain"), {
    type: "bar",
    data: {
      labels: fsaD.map((d) => d.fecha.slice(5) + (d.es_pronostico ? "*" : "")),
      datasets: [
        { label: "Formosa Capital (mm)", data: fsaD.map((d) => d.lluvia_mm), backgroundColor: fsaD.map((d) => (d.es_pronostico ? "#ef4444" : "#0284c7")) },
        { label: "Asunción / Cuenca Alta (mm)", data: fsaD.map((d) => asuMap[d.fecha] ?? 0), backgroundColor: "rgba(20, 184, 166, 0.75)" },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 10 } } } },
      scales: { y: { beginAtZero: true, title: { display: true, text: "mm/día", font: { size: 10 } } } },
    },
  });

  // 3. GloFAS River Discharge
  const gl = liveState.weather_flood.glofas || {};
  const gDates = (gl.time || []).slice(0, 32);
  if (chartGlofas) chartGlofas.destroy();
  chartGlofas = new Chart(document.getElementById("chart-glofas"), {
    type: "line",
    data: {
      labels: gDates.map((d) => d.slice(5)),
      datasets: [
        { label: "Caudal GloFAS (m³/s)", data: (gl.river_discharge || []).slice(0, 32), borderColor: "#0284c7", borderWidth: 2, pointRadius: 1.5 },
        { label: "Máx. Ensemble (m³/s)", data: (gl.river_discharge_max || []).slice(0, 32), borderColor: "#94a3b8", borderDash: [4, 4], borderWidth: 1.3, pointRadius: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 10 } } } },
    },
  });
}

async function inspectCoordinate(lat, lon, pan = true) {
  if (pan) map.flyTo([lat, lon], Math.max(map.getZoom(), 14), { duration: 0.7 });
  if (queryMarker) map.removeLayer(queryMarker);
  queryMarker = L.marker([lat, lon]).addTo(map);

  const simActive = document.getElementById("chk-sim-layer").checked;
  const simLvl = parseFloat(document.getElementById("sim-slider").value);
  const url = simActive
    ? `/api/point?lat=${lat}&lon=${lon}&level=${simLvl}`
    : `/api/point?lat=${lat}&lon=${lon}`;

  const d = await fetch(url).then((r) => r.json());
  const box = document.getElementById("point-result");

  if (!d.in_bounds) {
    box.innerHTML = `<div class="diag-adv danger">⚠️ ${d.error}</div>`;
    return;
  }

  const mNow = d.margenes_m.vs_actual_pna;
  const m1983 = d.margenes_m.vs_record_1983;
  const mPeak = d.margenes_m.vs_pronostico_pico;
  const advClass = d.clasificacion.nivel_riesgo >= 4 ? "danger" : d.clasificacion.nivel_riesgo <= 1 ? "safe" : "";
  const barrioTxt = d.barrio_renabap_actual
    ? `<b>Dentro de RENABAP:</b> ${d.barrio_renabap_actual.nombre} (${d.barrio_renabap_actual.familias} fam · ${d.barrio_renabap_actual.pct_lt_1014}% &lt; 10,14 m)`
    : d.barrio_renabap_cercano
    ? `<b>Barrio RENABAP más cercano:</b> ${d.barrio_renabap_cercano.nombre} (a ${d.barrio_renabap_cercano.distancia_km} km)`
    : "";

  box.innerHTML = `
    <span class="diag-badge" style="background:${d.clasificacion.color}">${d.clasificacion.etiqueta}</span>
    <div class="hint" style="margin-bottom:4px;"><b>Coords:</b> <code>${d.lat}, ${d.lon}</code> · ±${d.incertidumbre_mad_m} m MAD vs IGN</div>
    <div class="diag-grid">
      <div class="diag-metric">
        <span>Cota Escala Pto. Formosa</span>
        <strong>${d.cota_escala_m.toFixed(2)} m</strong>
      </div>
      <div class="diag-metric">
        <span>Cota Absoluta IGN</span>
        <strong>${d.cota_ign_m.toFixed(2)} msnm</strong>
      </div>
      <div class="diag-metric">
        <span>Margen vs Nivel ${simActive ? "Simulado" : "HOY"}</span>
        <strong class="${mNow >= 0 ? "margin-pos" : "margin-neg"}">${mNow >= 0 ? "+" : ""}${mNow.toFixed(2)} m</strong>
      </div>
      <div class="diag-metric">
        <span>Margen vs Récord 1983</span>
        <strong class="${m1983 >= 0 ? "margin-pos" : "margin-neg"}">${m1983 >= 0 ? "+" : ""}${m1983.toFixed(2)} m</strong>
      </div>
    </div>
    <div class="hint">
      • <b>Margen vs Pico Clima+INA:</b> <b class="${mPeak >= 0 ? "margin-pos" : "margin-neg"}">${mPeak >= 0 ? "+" : ""}${mPeak.toFixed(2)} m</b><br/>
      • <b>Radar Sentinel-1C (24/12):</b> ${d.sentinel1_sar.agua_24dic_en_punto ? "🌊 <b>AGUA DETECTADA EN EL PUNTO</b>" : `Seco en punto (${d.sentinel1_sar.agua_24dic_entorno_150m_pct}% agua en radio 150 m)`}<br/>
      • <b>PF IGN más cercano:</b> ${d.punto_fijo_ign_cercano.nomenclatura} (${d.punto_fijo_ign_cercano.cota_escala} m esc., a ${d.punto_fijo_ign_cercano.distancia_km} km)<br/>
      ${barrioTxt ? `• ${barrioTxt}` : ""}
    </div>
    <div class="diag-adv ${advClass}">${d.aviso_hidraulico}</div>
  `;

  queryMarker
    .bindPopup(
      `<b>Cota: ${d.cota_escala_m.toFixed(2)} m</b> (${d.cota_ign_m.toFixed(2)} m IGN)<br/>` +
      `Margen hoy: <b>${mNow >= 0 ? "+" : ""}${mNow.toFixed(2)} m</b><br/>${d.clasificacion.etiqueta}`
    )
    .openPopup();
}

// Parse pasted coordinates, Google Maps URL, or geocode address via Nominatim
async function handleSearch() {
  const raw = document.getElementById("coord-input").value.trim();
  if (!raw) return;

  // Match decimal lat, lon or Google Maps @lat,lon
  const m = raw.match(/(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/);
  if (m) {
    const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
    await inspectCoordinate(lat, lon, true);
    return;
  }

  // Fallback: Nominatim search restricted to Formosa Argentina
  try {
    const q = encodeURIComponent(`${raw}, Formosa, Argentina`);
    const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=1&countrycodes=ar`);
    const arr = await res.json();
    if (arr && arr.length > 0) {
      await inspectCoordinate(parseFloat(arr[0].lat), parseFloat(arr[0].lon), true);
    } else {
      document.getElementById("point-result").innerHTML = `<div class="diag-adv danger">No se encontró «${raw}» en Formosa. Probá pegando coordenadas decimales como <code>-26.2525, -58.2550</code>.</div>`;
    }
  } catch (e) {
    document.getElementById("point-result").innerHTML = `<div class="diag-adv danger">Error buscando dirección. Podés tocar directamente el mapa o pegar latitud y longitud.</div>`;
  }
}

// Dynamic Flood Simulator
let simDebounce = null;
function updateFloodSimulator(val) {
  const lvl = parseFloat(val);
  document.getElementById("sim-level-val").textContent = `${lvl.toFixed(2).replace(".", ",")} m`;
  const chk = document.getElementById("chk-sim-layer");
  if (!chk.checked) {
    chk.checked = true;
    lyrFloodSim.addTo(map);
  }
  clearTimeout(simDebounce);
  simDebounce = setTimeout(async () => {
    lyrFloodSim.setUrl(`/api/overlay/flood.png?level=${lvl.toFixed(2)}`);
    const st = await fetch(`/api/flood-stats?level=${lvl.toFixed(2)}`).then((r) => r.json());
    document.getElementById("sim-stats").innerHTML =
      `A <b>${st.level_m.toFixed(2).replace(".", ",")} m</b>: <b>${st.area_below_km2} km²</b> (${st.pct_domain}% del área mapeada) quedan bajo esa cota (amarillo 0–0,5 m · naranja 0,5–1,5 m · rojo 1,5–3 m · azul &gt;3 m).`;
  }, 120);
}

// Interactive Cross-Section Profile A -> B
function toggleProfileMode(on) {
  profileMode = on;
  profilePts = [];
  document.getElementById("profile-banner").style.display = on ? "flex" : "none";
  if (on) {
    profileLayerGroup.clearLayers();
    document.getElementById("sidebar").classList.remove("open");
  }
}

async function handleProfileClick(lat, lon) {
  profilePts.push([lat, lon]);
  L.circleMarker([lat, lon], { radius: 7, fillColor: "#00ffff", color: "#000", weight: 2, fillOpacity: 1 })
    .bindTooltip(profilePts.length === 1 ? "Punto A" : "Punto B", { permanent: true })
    .addTo(profileLayerGroup);

  if (profilePts.length === 2) {
    L.polyline(profilePts, { color: "#000", weight: 4 }).addTo(profileLayerGroup);
    L.polyline(profilePts, { color: "#00ffff", weight: 2, dashArray: "6,4" }).addTo(profileLayerGroup);
    profileMode = false;
    document.getElementById("profile-banner").style.display = "none";
    await runProfile(profilePts[0][0], profilePts[0][1], profilePts[1][0], profilePts[1][1]);
  }
}

async function runProfile(lat1, lon1, lat2, lon2) {
  const prof = await fetch(`/api/profile?lat1=${lat1}&lon1=${lon1}&lat2=${lat2}&lon2=${lon2}&steps=100`).then((r) => r.json());
  document.getElementById("profile-card").style.display = "block";
  document.getElementById("profile-meta").textContent =
    `Longitud total: ${prof.total_km} km · Nivel hoy: ${prof.live_level_m} m · Pico Clima+INA: ${prof.forecast_peak_m} m`;

  const pts = prof.points;
  if (chartProfile) chartProfile.destroy();
  chartProfile = new Chart(document.getElementById("chart-profile"), {
    type: "line",
    data: {
      labels: pts.map((p) => p.dist_km.toFixed(1)),
      datasets: [
        { label: "Terreno calibrado (m)", data: pts.map((p) => p.cota_escala_m), borderColor: "#451a03", backgroundColor: "rgba(180,140,90,0.35)", fill: "origin", borderWidth: 2, pointRadius: 0 },
        { label: `HOY (${prof.live_level_m} m)`, data: pts.map(() => prof.live_level_m), borderColor: "#dc2626", borderWidth: 1.8, pointRadius: 0 },
        { label: "Récord 1983 (10,73 m)", data: pts.map(() => 10.73), borderColor: "#f59e0b", borderDash: [4, 3], borderWidth: 1.4, pointRadius: 0 },
        { label: "Seguridad (12,20 m)", data: pts.map(() => 12.20), borderColor: "#15803d", borderDash: [3, 3], borderWidth: 1.2, pointRadius: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 9.5 } } } },
      scales: {
        x: { title: { display: true, text: "Distancia (km)", font: { size: 9.5 } }, ticks: { maxTicksLimit: 8 } },
        y: { min: 6, max: 15, title: { display: true, text: "m esc.", font: { size: 9.5 } } },
      },
    },
  });
}

// Tabs & UI Event Wiring
function wireUI() {
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      document.getElementById(t.dataset.tab).classList.add("active");
    });
  });

  document.getElementById("btn-toggle-sidebar").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });
  document.getElementById("btn-refresh").addEventListener("click", () => loadLiveTelemetry(true));
  document.getElementById("btn-search").addEventListener("click", handleSearch);
  document.getElementById("coord-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") handleSearch();
  });

  document.getElementById("btn-gps").addEventListener("click", () => {
    if (!navigator.geolocation) {
      alert("Tu navegador no soporta geolocalización GPS.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => inspectCoordinate(pos.coords.latitude, pos.coords.longitude, true),
      () => alert("No se pudo obtener tu ubicación GPS. Verificá los permisos del navegador.")
    );
  });

  document.getElementById("btn-profile-mode").addEventListener("click", () => toggleProfileMode(true));
  document.getElementById("btn-cancel-profile").addEventListener("click", () => toggleProfileMode(false));
  document.getElementById("btn-preset-profile").addEventListener("click", () => {
    profileLayerGroup.clearLayers();
    const a = [-26.2225, -58.2864], b = [-26.2665, -58.2595];
    L.polyline([a, b], { color: "#00ffff", weight: 3, dashArray: "6,4" }).addTo(profileLayerGroup);
    map.fitBounds([a, b], { padding: [40, 40] });
    runProfile(a[0], a[1], b[0], b[1]);
  });

  const simSlider = document.getElementById("sim-slider");
  simSlider.addEventListener("input", (e) => updateFloodSimulator(e.target.value));
  document.getElementById("chk-sim-layer").addEventListener("change", (e) => {
    if (e.target.checked) {
      lyrFloodSim.addTo(map);
      updateFloodSimulator(simSlider.value);
    } else {
      map.removeLayer(lyrFloodSim);
    }
  });
  document.querySelectorAll(".preset-row .btn-mini").forEach((b) => {
    b.addEventListener("click", () => {
      simSlider.value = b.dataset.sim;
      updateFloodSimulator(b.dataset.sim);
    });
  });
}

// Bootstrap
window.addEventListener("DOMContentLoaded", async () => {
  initMap();
  wireUI();
  await Promise.all([loadVectorLayers(), loadEmergencyHub(), loadLiveTelemetry(false)]);
  // Pre-load Virgen del Carmen / Riacho San Hilario preset profile subtly ready, and inspect Virgen del Carmen or let user click
  await inspectCoordinate(-26.2525, -58.2550, false);
});
