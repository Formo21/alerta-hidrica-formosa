/* Alerta Hídrica Formosa v2.0 — Multi-Region Hydro-Connected Civic & Scientific Client */

let map, baseLayers, currentBase, labelsOverlay;
let lyrAptitud = null, lyrS1C = null, lyrFloodSim = null;
let lyrRenabap = null, lyrDefenses = null, lyrIGN = null, lyrAcopio = null, lyrEmergFacs = null, lyrReports = null;
let queryMarker = null, lastPointData = null, safeRouteGroup = null;
let regionsMeta = null;
let currentRegion = "formosa";
let simMode = "connected"; // 'connected' | 'bathtub'
let liveState = null;
let emergencyState = null;
let barrioRankingRows = [];

// Live RainViewer Doppler Radar animation state
let radarEnabled = false, radarPlaying = true, radarTimer = null, radarFrames = [], radarIdx = 0, radarLayers = [];

// Profile A -> B state
let profileMode = false;
let profilePts = [];
let profileLayerGroup = null;
let chartHydro = null, chartRain = null, chartHourly = null, chartGlofas = null, chartProfile = null;

function initMap() {
  const isMobile = window.innerWidth <= 920;
  map = L.map("map", { zoomControl: !isMobile, preferCanvas: true }).setView([-26.200, -58.215], 12);
  if (isMobile) L.control.zoom({ position: "topleft" }).addTo(map);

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
  profileLayerGroup = L.layerGroup().addTo(map);
  safeRouteGroup = L.layerGroup().addTo(map);
  lyrReports = L.layerGroup().addTo(map);

  map.on("click", async (e) => {
    const { lat, lng } = e.latlng;
    if (profileMode) {
      handleProfileClick(lat, lng);
      return;
    }
    await inspectCoordinate(lat, lng, false);
  });

  document.querySelectorAll(".bm-btn[data-bm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".bm-btn[data-bm]").forEach((b) => b.classList.remove("active"));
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
  bindToggle("lyr-emerg", () => lyrEmergFacs);
  bindToggle("lyr-reports", () => lyrReports);
  document.getElementById("lyr-radar").addEventListener("change", (ev) => toggleDopplerRadar(ev.target.checked));
  document.getElementById("btn-radar-toggle").addEventListener("click", () => toggleDopplerRadar(!radarEnabled));
  document.getElementById("btn-radar-play").addEventListener("click", () => {
    radarPlaying = !radarPlaying;
    document.getElementById("btn-radar-play").textContent = radarPlaying ? "⏸️ Pausa" : "▶️ Play";
  });

  document.getElementById("opacity-slider").addEventListener("input", (ev) => {
    const op = parseFloat(ev.target.value);
    document.getElementById("opacity-val").textContent = `${Math.round(op * 100)}%`;
    if (lyrAptitud) lyrAptitud.setOpacity(op);
    if (lyrFloodSim) lyrFloodSim.setOpacity(Math.min(1, op + 0.08));
  });
}

async function switchRegion(regId, fly = true) {
  currentRegion = regId;
  document.querySelectorAll(".reg-btn").forEach((b) => b.classList.toggle("active", b.dataset.region === regId));
  const meta = regionsMeta[regId];
  const bounds = meta.bounds;
  const op = parseFloat(document.getElementById("opacity-slider").value);

  // Clear previous region layers
  [lyrAptitud, lyrS1C, lyrFloodSim, lyrRenabap, lyrDefenses, lyrIGN].forEach((l) => {
    if (l && map.hasLayer(l)) map.removeLayer(l);
  });

  const liveLvl = liveState?.live_levels_by_region?.[regId] ?? meta.ref_24dic_m;

  // Recreate raster overlays for active region
  lyrAptitud = L.imageOverlay(`/api/overlay/aptitud.png?region=${regId}&v=${liveLvl.toFixed(2)}`, bounds, { opacity: op, zIndex: 200 });
  lyrS1C = L.imageOverlay(`/api/overlay/s1c.png?region=${regId}`, bounds, { opacity: 0.90, zIndex: 250 });
  lyrFloodSim = L.imageOverlay(`/api/overlay/flood.png?region=${regId}&level=${liveLvl.toFixed(2)}&mode=${simMode}`, bounds, { opacity: Math.min(1, op + 0.08), zIndex: 300 });

  if (document.getElementById("lyr-aptitud").checked) lyrAptitud.addTo(map);
  if (document.getElementById("lyr-s1c").checked) lyrS1C.addTo(map);
  if (document.getElementById("chk-sim-layer").checked) lyrFloodSim.addTo(map);

  if (fly) map.flyTo(meta.center, meta.zoom, { duration: 0.9 });

  // Update export links
  document.getElementById("exp-csv").href = `/api/export/barrios.csv?region=${regId}`;
  document.getElementById("exp-json").href = `/api/export/barrios.json?region=${regId}`;
  document.getElementById("exp-rn").href = `/api/geojson/renabap?region=${regId}`;
  document.getElementById("exp-ign").href = `/api/geojson/ign-benchmarks?region=${regId}`;

  // Update slider range & presets for region
  const slider = document.getElementById("sim-slider");
  slider.min = meta.slider_min;
  slider.max = meta.slider_max;
  slider.value = liveLvl.toFixed(2);
  document.getElementById("sim-level-val").textContent = `${liveLvl.toFixed(2).replace(".", ",")} m`;

  const presets = regId === "clorinda"
    ? [
        { lbl: `Evac ${meta.evacuacion_m}`, v: meta.evacuacion_m },
        { lbl: `1983: ${meta.record_1983_m}`, v: meta.record_1983_m },
        { lbl: `HOY: ${liveLvl.toFixed(2)}`, v: liveLvl, red: true },
        { lbl: `Def ${meta.defensa_m}`, v: meta.defensa_m },
      ]
    : [
        { lbl: "Evac 8,30", v: 8.30 },
        { lbl: "24/12: 9,69", v: 9.69 },
        { lbl: `HOY: ${liveLvl.toFixed(2)}`, v: liveLvl, red: true },
        { lbl: "1983: 10,73", v: 10.73 },
        { lbl: "Def 11,70", v: 11.70 },
      ];
  document.getElementById("sim-presets").innerHTML = presets
    .map((p) => `<button class="btn-mini ${p.red ? "btn-mini-red" : ""}" data-sim="${p.v}">${p.lbl}</button>`)
    .join("");
  document.querySelectorAll("#sim-presets .btn-mini").forEach((b) => {
    b.addEventListener("click", () => {
      slider.value = b.dataset.sim;
      updateFloodSimulator(b.dataset.sim);
    });
  });

  // Update floating legend
  renderLegend(meta, liveLvl);
  renderQuickChips(regId);

  // Load vector layers + ranking for this region in parallel
  const [rn, ign, def, rank] = await Promise.all([
    fetch(`/api/geojson/renabap?region=${regId}`).then((r) => r.json()),
    fetch(`/api/geojson/ign-benchmarks?region=${regId}`).then((r) => r.json()),
    fetch(`/api/geojson/defenses?region=${regId}`).then((r) => r.json()),
    fetch(`/api/barrios/ranking?region=${regId}`).then((r) => r.json()),
  ]);

  lyrRenabap = L.geoJSON(rn, {
    style: (f) => ({
      color: f.properties.pct_lt_actual > 25 ? "#991b1b" : "#3b0764",
      weight: 1.8,
      fillColor: f.properties.pct_lt_actual > 25 ? "#ef4444" : "#7c3aed",
      fillOpacity: 0.13,
    }),
    onEachFeature: (f, layer) => {
      const p = f.properties;
      layer.bindPopup(`
        <b>${p.nombre}</b> (RENABAP #${p.id_renabap})<br/>
        Familias aprox.: <b>${p.familias ?? "N/D"}</b><br/>
        Cota mediana: <b>${p.cota_med} m</b> (p10–p90: ${p.cota_p10}–${p.cota_p90} m)<br/>
        Área &lt; HOY (${p.live_level_m} m): <b style="color:#b91c1c">${p.pct_lt_actual}%</b><br/>
        Área &lt; 1983: <b>${p.pct_lt_1983}%</b> · Segura: <b style="color:#15803d">${p.pct_ge_seg}%</b>
      `);
    },
  });
  if (document.getElementById("lyr-renabap").checked) lyrRenabap.addTo(map);

  lyrDefenses = L.geoJSON(def, {
    style: (f) =>
      f.properties.kind === "defensa"
        ? { color: "#111827", weight: 4, dashArray: "8,5", opacity: 0.92 }
        : { color: "#0369a1", weight: 2.2, opacity: 0.78 },
    onEachFeature: (f, l) => l.bindTooltip(`${f.properties.kind === "defensa" ? "🛡️ " : "🌊 "}${f.properties.name}`),
  });
  if (document.getElementById("lyr-defenses").checked) lyrDefenses.addTo(map);

  lyrIGN = L.geoJSON(ign, {
    pointToLayer: (f, latlng) =>
      L.circleMarker(latlng, { radius: 6, fillColor: "#ec4899", color: "#111827", weight: 1.4, fillOpacity: 0.95 }),
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(
        `<b>PF IGN Alta Precisión: ${p.nomenclatura}</b><br/>` +
        `Cota IGN oficial: <b>${p.cota_ign} m</b><br/>` +
        `Escala local: <b>${p.cota_escala} m</b> (error modelo: ${p.residual_m >= 0 ? "+" : ""}${p.residual_m} m)<br/>Estado: ${p.estado}`
      );
    },
  });
  if (document.getElementById("lyr-ign").checked) lyrIGN.addTo(map);

  barrioRankingRows = rank.barrios || [];
  renderBarrioRanking("");
  if (liveState) renderRegionKPIs();
  loadAuditPanel();
}

function renderLegend(meta, liveLvl) {
  const ref24 = Math.min(meta.ref_24dic_m, liveLvl);
  const escLbl = meta.id === "clorinda" ? "esc. Pto. Pilcomayo" : (meta.id === "herradura" ? "ref. Pto. Formosa / Herradura" : "esc. Pto. Formosa");
  document.getElementById("map-legend").innerHTML = `
    <div class="legend-title">Aptitud (${escLbl})</div>
    <div class="leg-row"><span class="sw" style="background:#4ea86d"></span> &gt; ${meta.seguridad_m.toFixed(2)} m · Mejores aptitudes</div>
    <div class="leg-row"><span class="sw" style="background:#b7df96"></span> ${meta.defensa_m.toFixed(2)}–${meta.seguridad_m.toFixed(2)} m · Sobre defensa</div>
    <div class="leg-row"><span class="sw" style="background:#f5e99f"></span> ${Math.max(meta.record_1983_m, liveLvl).toFixed(2)}–${meta.defensa_m.toFixed(2)} m · Apta si &lt; 1983</div>
    <div class="leg-row"><span class="sw" style="background:#f2a679"></span> ${liveLvl.toFixed(2)}–${Math.max(meta.record_1983_m, liveLvl).toFixed(2)} m · Requiere defensa</div>
    <div class="leg-row"><span class="sw" style="background:#e05a47"></span> ${ref24.toFixed(2)}–${liveLvl.toFixed(2)} m · Superada HOY</div>
    <div class="leg-row"><span class="sw" style="background:#b02a37"></span> &lt; ${ref24.toFixed(2)} m · Alto riesgo extremo</div>
    <div class="leg-row"><span class="sw" style="background:#1876d2"></span> Agua radar Sentinel-1C (24/12)</div>
    <div class="leg-row"><span class="sw" style="background:#00d4ff"></span> Expansión inundada 19→24/12</div>
    <div class="leg-row"><span class="sw" style="background:#8b5cf6"></span> Bolsón bajo protegido (bombeo)</div>
  `;
}

function renderQuickChips(regId) {
  if (!emergencyState) return;
  const chipBox = document.getElementById("quick-chips");
  const filtered = emergencyState.quick_locations.filter((x) => x.region === regId);
  document.getElementById("quick-title").textContent =
    regId === "clorinda"
      ? "🧭 Accesos Rápidos (Clorinda / Pilcomayo)"
      : regId === "herradura"
      ? "🧭 Accesos Rápidos (Herradura · Banco Payaguá · Tatané)"
      : "🧭 Accesos Rápidos (Capital · Sur · Norte)";
  chipBox.innerHTML = "";
  filtered.forEach((loc) => {
    const btn = document.createElement("button");
    btn.className = `chip chip-${loc.tag}`;
    btn.textContent = loc.nombre;
    btn.addEventListener("click", () => {
      map.flyTo([loc.lat, loc.lon], loc.zoom, { duration: 0.8 });
      inspectCoordinate(loc.lat, loc.lon, false);
    });
    chipBox.appendChild(btn);
  });
}

function renderBarrioRanking(filterText) {
  const q = filterText.trim().toLowerCase();
  const tbody = document.querySelector("#barrio-ranking-table tbody");
  const list = barrioRankingRows.filter((b) => !q || b.nombre.toLowerCase().includes(q));
  tbody.innerHTML = list
    .map(
      (b) => `
      <tr class="clickable-row" onclick="jumpToBarrio(${b.lat}, ${b.lon})">
        <td><b>${b.nombre}</b></td>
        <td>${b.familias ?? "-"}</td>
        <td>${b.cota_med} m</td>
        <td style="color:${b.pct_lt_actual > 25 ? "#b91c1c" : b.pct_lt_actual > 5 ? "#d97706" : "#15803d"};font-weight:700">${b.pct_lt_actual}%</td>
        <td>${b.pct_lt_1983}%</td>
      </tr>`
    )
    .join("");
}

window.jumpToBarrio = (lat, lon) => {
  map.flyTo([lat, lon], 15, { duration: 0.8 });
  inspectCoordinate(lat, lon, false);
  // Switch back to Mapa tab on mobile/desktop so user sees diagnostic
  document.querySelector('.tab[data-tab="tab-consulta"]').click();
};

async function loadEmergencyAndFacilities() {
  const [em, facs] = await Promise.all([
    fetch("/api/emergency").then((r) => r.json()),
    fetch("/api/geojson/emergency-facilities").then((r) => r.json()),
  ]);
  emergencyState = em;

  document.getElementById("emergency-list").innerHTML = em.contacts
    .map(
      (c) => `
      <a class="em-item" href="${c.tel_href}">
        <span class="em-num">📞 ${c.telefono}</span>
        <span class="em-org">${c.organismo}</span>
        <span class="em-note">${c.notas}</span>
      </a>`
    )
    .join("");

  document.getElementById("acopio-list").innerHTML = em.acopio_centers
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
          ${a.sitio_oficial ? `<a class="copy-pill" style="text-decoration:none;display:inline-block;" href="${a.sitio_oficial}" target="_blank" rel="noopener">🌐 Sitio Oficial (donaciones verificadas)</a>` : ""}
        </div>
      </div>`
    )
    .join("");

  const acMarkers = em.acopio_centers.map((a) =>
    L.marker([a.lat, a.lon], {
      icon: L.divIcon({
        className: "acopio-pin",
        html: `<div style="background:#16a34a;color:#fff;border:2px solid #fff;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:13px;box-shadow:0 2px 6px rgba(0,0,0,0.4);">📦</div>`,
        iconSize: [24, 24], iconAnchor: [12, 12],
      }),
    }).bindPopup(`<b>${a.nombre}</b><br/>${a.direccion}<br/><b>Reciben:</b> ${a.reciben}${a.sitio_oficial ? `<br/><a href="${a.sitio_oficial}" target="_blank" rel="noopener">🌐 Sitio Oficial</a>` : ""}`)
  );
  // Hydrometers (Puerto Formosa + Puerto Pilcomayo)
  [
    [-26.1832, -58.1620, "Hidrómetro Puerto Formosa (PNA)", "Cero = 47,30 m IGN · Alerta 7,80 m · Evac. 8,30 m · Récord 1983: 10,73 m"],
    [-25.3667, -57.6500, "Hidrómetro Puerto Pilcomayo (PNA)", "Cero = 52,36 m IGN · Alerta 5,35 m · Evac. 6,00 m · Récord 1983: 9,22 m (SUPERADO)"],
  ].forEach(([la, lo, title, desc]) => {
    acMarkers.push(
      L.marker([la, lo], {
        icon: L.divIcon({
          className: "gauge-pin",
          html: `<div style="background:#dc2626;color:#fff;border:2px solid #fff;border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.45);">🌊</div>`,
          iconSize: [26, 26], iconAnchor: [13, 13],
        }),
      }).bindPopup(`<b>${title}</b><br/>${desc}`)
    );
  });
  lyrAcopio = L.layerGroup(acMarkers).addTo(map);

  // Hospitals, Fire Stations, Police layer (toggleable)
  const iconMap = { hospital: ["🏥", "#0284c7"], fire_station: ["🚒", "#ea580c"], police: ["🚓", "#1d4ed8"] };
  lyrEmergFacs = L.geoJSON(facs, {
    pointToLayer: (f, latlng) => {
      const [emoji, col] = iconMap[f.properties.amenity] || ["📍", "#334155"];
      return L.marker(latlng, {
        icon: L.divIcon({
          className: "fac-pin",
          html: `<div style="background:${col};color:#fff;border:1.5px solid #fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 2px 5px rgba(0,0,0,0.35);">${emoji}</div>`,
          iconSize: [22, 22], iconAnchor: [11, 11],
        }),
      });
    },
    onEachFeature: (f, l) => l.bindPopup(`<b>${f.properties.name}</b><br/>Tipo: ${f.properties.amenity}`),
  });

  document.getElementById("priority-list").innerHTML = em.donation_priorities.urgente.map((x) => `<li>${x}</li>`).join("");
  document.getElementById("nota-ropa").textContent = em.donation_priorities.nota_ropa;
  document.getElementById("safety-list").innerHTML = em.safety_protocols.map((s) => `<div class="safety-item"><b>${s.titulo}:</b> ${s.texto}</div>`).join("");
  document.getElementById("api-directory").innerHTML = em.verified_apis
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

window.flyToAcopio = async (lat, lon, name) => {
  const targetReg = lat > -25.6 ? "clorinda" : (lat < -26.35 ? "herradura" : "formosa");
  if (currentRegion !== targetReg) await switchRegion(targetReg, false);
  map.flyTo([lat, lon], 15, { duration: 0.8 });
  L.popup().setLatLng([lat, lon]).setContent(`<b>📦 ${name}</b>`).openOn(map);
  closeMobileSheet();
};

window.copyText = (txt, el) => {
  const done = () => {
    const old = el.textContent;
    el.textContent = "✅ ¡Copiado!";
    setTimeout(() => (el.textContent = old), 1500);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(done).catch(() => fallbackCopy(txt, done));
  } else {
    fallbackCopy(txt, done);
  }
};

function fallbackCopy(txt, cb) {
  const ta = document.createElement("textarea");
  ta.value = txt;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); } catch {}
  document.body.removeChild(ta);
  cb();
}

function openMobileSheet(tabId) {
  const sb = document.getElementById("sidebar");
  sb.classList.add("open");
  if (tabId) {
    const t = document.querySelector(`.tab[data-tab="${tabId}"]`);
    if (t) t.click();
  }
  document.querySelectorAll(".mbn-btn").forEach((b) => b.classList.toggle("active", b.dataset.mob === tabId));
}

function closeMobileSheet() {
  document.getElementById("sidebar").classList.remove("open");
  document.querySelectorAll(".mbn-btn").forEach((b) => b.classList.toggle("active", b.dataset.mob === "map"));
}
window.openMobileDiagnostic = () => openMobileSheet("tab-consulta");

async function loadLiveTelemetry(forceRefresh = false) {
  const btn = document.getElementById("btn-refresh");
  btn.textContent = "⏳...";
  try {
    liveState = await fetch(`/api/live/all?refresh=${forceRefresh}`).then((r) => r.json());
    renderRegionKPIs();
    renderTablesAndCharts();
    // If booted on seed cache while background refresh runs, auto-poll once after 5s for fresh live data
    if (liveState.is_seed_cache && !forceRefresh) {
      setTimeout(() => loadLiveTelemetry(false), 5500);
    }
  } finally {
    btn.textContent = "🔄 Actualizar";
  }
}

function renderRegionKPIs() {
  if (!liveState || !regionsMeta) return;
  const meta = regionsMeta[currentRegion];
  const isClo = currentRegion === "clorinda";
  const isHer = currentRegion === "herradura";
  const lvl = liveState.live_levels_by_region[currentRegion];
  const pnaRow = isClo ? liveState.puerto_pilcomayo_pna : liveState.puerto_formosa_pna;
  const pred = liveState.prediction;
  const pump = pred.pumping_stress;
  const wIdx = isClo ? Math.min(3, liveState.weather_flood.locations.length - 1) : (isHer ? 1 : 0);
  const locW = liveState.weather_flood.locations[wIdx];

  document.getElementById("kpi-river-lbl").textContent = isClo
    ? "PTO. PILCOMAYO / CLORINDA"
    : isHer
    ? "REF. PTO. FORMOSA (HERRADURA)"
    : "PUERTO FORMOSA (PNA)";
  document.getElementById("kpi-river").textContent = `${lvl.toFixed(2).replace(".", ",")} m`;
  document.getElementById("kpi-river-state").textContent = pnaRow ? `${pnaRow.estado} · ${pnaRow.fecha_hora}` : "Lectura PNA";

  const diff83 = lvl - meta.record_1983_m;
  document.getElementById("kpi-1983-lbl").textContent = `VS RÉCORD 1983 (${meta.record_1983_m.toFixed(2).replace(".", ",")} m)`;
  document.getElementById("kpi-1983").textContent = `${diff83 >= 0 ? "+" : ""}${diff83.toFixed(2).replace(".", ",")} m`;
  document.getElementById("kpi-ina-peak").textContent = isClo
    ? (diff83 >= 0 ? "🔥 RÉCORD 1983 SUPERADO" : "Cercano a récord 1983")
    : `Pico Clima+INA: ${pred.pico_prediccion_clima_m.toFixed(2).replace(".", ",")} m`;

  if (locW) {
    document.getElementById("kpi-rain").textContent = `+${locW.lluvia_prox_7d_mm.toFixed(1).replace(".", ",")} mm`;
    document.getElementById("kpi-temp").textContent = `${locW.current.temperature_2m}°C (ST ${locW.current.apparent_temperature}°C) · HR ${locW.current.relative_humidity_2m}%`;
  }

  document.getElementById("kpi-pump").textContent = `${pump.score}/100 (${pump.nivel})`;
  document.getElementById("kpi-pump-box").style.borderLeftColor = pump.color;
  document.getElementById("kpi-pump-sub").textContent = `Pico lluvia ${pump.dia_pico_lluvia?.slice(5) || ""}: ${pump.pico_lluvia_mm} mm`;

  document.getElementById("live-badge").textContent =
    `${liveState.is_seed_cache ? "🔄 Sincronizando..." : "⚡ En vivo"} ${liveState.updated_at_art} · Formosa ${liveState.puerto_formosa_live_m.toFixed(2)} m · Pilcomayo ${liveState.puerto_pilcomayo_live_m.toFixed(2)} m`;
}

function renderTablesAndCharts() {
  const pred = liveState.prediction;
  const pump = pred.pumping_stress;
  const fsaW = liveState.weather_flood.locations[0];

  document.querySelector("#pna-table tbody").innerHTML = liveState.pna.ports
    .map((p) => {
      const varStr = p.variacion_m != null ? `${p.variacion_m >= 0 ? "+" : ""}${p.variacion_m.toFixed(2)}` : "-";
      const evacStr = p.evacuacion_m != null ? `${p.evacuacion_m.toFixed(2)} m` : "-";
      const badge = (p.estado || "").includes("EVAC") ? `<span class="badge-evac">${p.estado}</span>` : p.estado || "-";
      const recTag = p.vs_1983_m != null && p.vs_1983_m > 0 ? " 🔥RÉCORD" : "";
      return `<tr><td><b>${p.puerto}</b>${recTag}</td><td><b>${p.altura_str} m</b></td><td>${varStr}</td><td>${evacStr}</td><td>${badge}</td></tr>`;
    })
    .join("");
  document.getElementById("pna-source-note").textContent = `Fuente: ${liveState.pna.source}`;

  document.getElementById("pred-summary").innerHTML = `
    <b>Diagnóstico Predictivo Puerto Formosa (INA + Clima):</b><br/>
    • Sesgo actual PNA vs INA central: <b>${pred.sesgo_actual_pna_vs_ina_m >= 0 ? "+" : ""}${pred.sesgo_actual_pna_vs_ina_m} m</b><br/>
    • Pico proyectado INA oficial (cal 312): <b>${pred.pico_ina_central_m} m</b><br/>
    • Pico escenario acoplado a lluvias: <b style="color:#b91c1c">${pred.pico_prediccion_clima_m} m</b> · Prob. superar 1983: <b>${pred.prob_superar_1983}</b>
  `;

  document.getElementById("weather-cards").innerHTML = liveState.weather_flood.locations
    .map(
      (loc) => `
      <div class="w-card">
        <div>
          <div class="w-title">${loc.nombre}</div>
          <div class="w-meta">HR: ${loc.current.relative_humidity_2m}% · Viento: ${loc.current.wind_speed_10m} km/h · P: ${loc.current.pressure_msl} hPa</div>
          <div class="w-meta">Últ. 7d: <b>${loc.lluvia_7d_pasados_mm} mm</b> · <b>Próx. 7d: +${loc.lluvia_prox_7d_mm} mm</b></div>
        </div>
        <div class="w-temp">${loc.current.temperature_2m}°C<div class="w-meta">ST ${loc.current.apparent_temperature}°C</div></div>
      </div>`
    )
    .join("");

  document.getElementById("pumping-detail").innerHTML = `
    <div class="diag-adv ${pump.score >= 70 ? "danger" : ""}">
      <b>Índice de Estrés de Bombeo: ${pump.score}/100 (${pump.nivel})</b><br/>
      • Compuertas: <b>${pump.compuertas_gravedad}</b><br/>
      • Lluvia prevista 7d (Formosa): <b>+${pump.lluvia_7d_formosa_mm} mm</b> · Pico: <b>${pump.dia_pico_lluvia} (${pump.pico_lluvia_mm} mm)</b>
    </div>
  `;

  // Charts
  const obs = liveState.ina.observed_formosa.slice(-18);
  const obsPil = (liveState.ina.observed_pilcomayo || []).slice(-18);
  const obsBer = (liveState.ina.observed_bermejo || []).slice(-18);
  const predSeries = liveState.prediction.series;
  const dateSet = Array.from(new Set([...obs.map((x) => x.fecha), ...predSeries.map((x) => x.fecha)])).sort();
  const obsMap = Object.fromEntries(obs.map((x) => [x.fecha, x.altura_m]));
  const pilMap = Object.fromEntries(obsPil.map((x) => [x.fecha, x.altura_m]));
  const berMap = Object.fromEntries(obsBer.map((x) => [x.fecha, x.altura_m]));
  const inaMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.ina_main_m]));
  const cliMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.prediccion_clima_m]));

  if (chartHydro) chartHydro.destroy();
  chartHydro = new Chart(document.getElementById("chart-hydro"), {
    type: "line",
    data: {
      labels: dateSet.map((d) => d.slice(5)),
      datasets: [
        { label: "Formosa Obs.", data: dateSet.map((d) => obsMap[d] ?? null), borderColor: "#0d47a1", borderWidth: 2.4, pointRadius: 2.5, tension: 0.2 },
        { label: "Pilcomayo (Aguas Arriba)", data: dateSet.map((d) => pilMap[d] ?? null), borderColor: "#7c3aed", borderWidth: 1.7, pointRadius: 1.8, tension: 0.2 },
        { label: "Bermejo (Aguas Abajo)", data: dateSet.map((d) => berMap[d] ?? null), borderColor: "#0d9488", borderWidth: 1.5, pointRadius: 1.5, tension: 0.2 },
        { label: "INA Oficial (Fsa)", data: dateSet.map((d) => inaMap[d] ?? null), borderColor: "#f59e0b", borderDash: [5, 4], borderWidth: 2, pointRadius: 2 },
        { label: "Predicción Clima+INA", data: dateSet.map((d) => cliMap[d] ?? null), borderColor: "#dc2626", borderWidth: 2.5, pointRadius: 2.8 },
        { label: "Récord 1983 Fsa (10,73)", data: dateSet.map(() => 10.73), borderColor: "#7f1d1d", borderDash: [2, 2], borderWidth: 1.4, pointRadius: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 11, font: { size: 9.5 } } } },
      scales: { y: { min: 6.0, max: 11.4, title: { display: true, text: "metros", font: { size: 10 } } } },
    },
  });

  // 48h Hourly Storm & Wind Gusts chart
  const h48 = liveState.weather_flood.hourly_48h_formosa || [];
  if (h48.length > 0 && document.getElementById("chart-hourly")) {
    if (chartHourly) chartHourly.destroy();
    chartHourly = new Chart(document.getElementById("chart-hourly"), {
      type: "bar",
      data: {
        labels: h48.map((x) => x.hora.slice(8, 16).replace("T", " ")),
        datasets: [
          { type: "bar", label: "Lluvia (mm/h)", data: h48.map((x) => x.lluvia_mm), backgroundColor: "#0284c7", yAxisID: "y" },
          { type: "line", label: "Ráfagas (km/h)", data: h48.map((x) => x.rafagas_kmh), borderColor: "#ea580c", borderWidth: 1.8, pointRadius: 0, yAxisID: "y1" },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 9.5 } } } },
        scales: {
          x: { ticks: { maxTicksLimit: 8, font: { size: 9 } } },
          y: { beginAtZero: true, position: "left", title: { display: true, text: "mm/h", font: { size: 9 } } },
          y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "km/h", font: { size: 9 } } },
        },
      },
    });
  }

  const fsaD = fsaW?.daily.slice(-16) || [];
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
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 10 } } } }, scales: { y: { beginAtZero: true } } },
  });

  const gl = liveState.weather_flood.glofas || {};
  const gDates = (gl.time || []).slice(0, 32);
  if (chartGlofas) chartGlofas.destroy();
  chartGlofas = new Chart(document.getElementById("chart-glofas"), {
    type: "line",
    data: {
      labels: gDates.map((d) => d.slice(5)),
      datasets: [
        { label: "Caudal GloFAS (m³/s)", data: (gl.river_discharge || []).slice(0, 32), borderColor: "#0284c7", borderWidth: 2, pointRadius: 1.5 },
        { label: "Máx. Ensemble", data: (gl.river_discharge_max || []).slice(0, 32), borderColor: "#94a3b8", borderDash: [4, 4], borderWidth: 1.3, pointRadius: 0 },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 10 } } } } },
  });
}

async function loadAuditPanel() {
  const aud = await fetch("/api/audit").then((r) => r.json());
  const up = aud.upstream_status;
  const pnaLbl = (aud.pna_source || "").includes("INA") ? "PNA (vía INA)" : "PNA";
  const wProv = (aud.weather_provider || "Open-Meteo").includes("MET Norway") ? "Clima (MET Norway)" : "Clima (Open-Meteo)";
  const pill = (lbl, ok) => `<span class="${ok ? "pill-ok" : "pill-warn"}">${ok ? "✅" : "⚠️"} ${lbl}</span>`;
  document.getElementById("audit-pills").innerHTML = [
    pill(pnaLbl, up.prefectura_naval_argentina),
    pill("INA Obs", up.ina_observed),
    pill("INA Prono", up.ina_forecast_cal312),
    pill(wProv, up.open_meteo_weather),
    pill("GloFAS", up.copernicus_glofas),
    pill("Sentinel-1C", up.sentinel1_stac),
  ].join("");

  const cal = aud.calibration[currentRegion];
  if (cal) {
    document.getElementById("audit-cal-summary").innerHTML =
      `<b>Región ${currentRegion.toUpperCase()}</b> (${cal.n_benchmarks} PF IGN Alta Precisión · cero = ${cal.cero_escala_ign_m} m IGN): ` +
      `<b>RMSE = ${cal.rmse_m} m</b> · <b>MAE = ${cal.mae_m} m</b> · <b>MAD = ${cal.mad_m} m</b> · Agua SAR 24/12: <b>${cal.sar_water_24dic_km2} km²</b> (+${cal.sar_new_flood_km2} km² en 5d).`;
    document.querySelector("#audit-bm-table tbody").innerHTML = cal.benchmarks
      .map(
        (b) => `<tr>
          <td><b>${b.nomenclatura}</b></td>
          <td>${b.cota_ign_oficial} m</td>
          <td>${b.modelo_calibrado_ign} m</td>
          <td style="color:${Math.abs(b.residual_m) < 0.5 ? "#15803d" : "#d97706"};font-weight:700">${b.residual_m >= 0 ? "+" : ""}${b.residual_m} m</td>
        </tr>`
      )
      .join("");
  }

  if (liveState?.sentinel1) {
    const s1 = liveState.sentinel1;
    const scenesHtml = (s1.recent_scenes || []).slice(0, 3).map((x) => `<li><code>${x.datetime?.slice(0, 16)} UTC</code></li>`).join("");
    document.getElementById("s1-freshness").innerHTML =
      `<b>Sentinel-1C STAC (${s1.live ? "En vivo" : "Caché"}):</b> Capa radar activa <code>2026-12-24 09:20 UTC</code>. Pasadas recientes:<ul style="margin:3px 0 0 16px;padding:0;">${scenesHtml}</ul>`;
  }

  try {
    const st = await fetch("/api/stats").then((r) => r.json());
    const h = st.humans || {};
    const b = st.bots_and_crawlers || {};
    const statsEl = document.getElementById("usage-stats-box");
    if (statsEl) {
      statsEl.innerHTML =
        `<b>Visitantes humanos únicos (hoy / 24h):</b> ${h.unique_visitors_today ?? 0} / ${h.unique_visitors_24h ?? 0}<br/>` +
        `<b>Vistas humanas:</b> ${h.pageviews ?? 0} · <b>Consultas de casa:</b> ${h.coordinate_checks ?? 0} · <b>Zonas Seguras:</b> ${h.safe_zone_searches ?? 0} · <b>Simulaciones:</b> ${h.flood_simulations ?? 0}<br/>` +
        `<b>Bots / Buscadores / IAs:</b> ${b.pageviews ?? 0} págs · ${b.api_calls ?? 0} API · ${b.openapi_and_llms_txt_hits ?? 0} OpenAPI/llms.txt<br/>` +
        `<span style="color:#64748b">Instancia activa hace ${st.uptime_hours} h · GA4 permanente: <b>${st.ga4_permanent_analytics_enabled ? "ACTIVO" : "pendiente"}</b></span>`;
    }
  } catch {}
}

async function inspectCoordinate(lat, lon, pan = true) {
  if (pan) map.flyTo([lat, lon], Math.max(map.getZoom(), 14), { duration: 0.7 });
  if (queryMarker) map.removeLayer(queryMarker);
  queryMarker = L.marker([lat, lon]).addTo(map);

  const simActive = document.getElementById("chk-sim-layer").checked;
  const simLvl = parseFloat(document.getElementById("sim-slider").value);
  const url = simActive ? `/api/point?lat=${lat}&lon=${lon}&level=${simLvl}` : `/api/point?lat=${lat}&lon=${lon}`;
  const box = document.getElementById("point-result");
  let d;
  try {
    d = await fetch(url).then((r) => r.json());
  } catch {
    box.innerHTML = `<div class="diag-adv danger">⚠️ Error de conexión consultando la cota. Intentá nuevamente.</div>`;
    return;
  }

  if (!d.in_bounds) {
    box.innerHTML = `<div class="diag-adv danger">⚠️ ${d.error}</div>`;
    return;
  }

  // Auto-switch region if user searched a point in the other region!
  if (d.region && d.region !== currentRegion) {
    await switchRegion(d.region, false);
  }

  const mNow = d.margenes_m.vs_actual_pna;
  const m1983 = d.margenes_m.vs_record_1983;
  const mPeak = d.margenes_m.vs_pronostico_pico;
  const advClass = d.clasificacion.nivel_riesgo >= 4 ? "danger" : d.clasificacion.nivel_riesgo <= 1 ? "safe" : "";
  const barrioTxt = d.barrio_renabap_actual
    ? `<b>RENABAP:</b> ${d.barrio_renabap_actual.nombre} (${d.barrio_renabap_actual.familias} fam · ${d.barrio_renabap_actual.pct_lt_actual}% &lt; HOY)`
    : d.barrio_renabap_cercano
    ? `<b>Barrio más cercano:</b> ${d.barrio_renabap_cercano.nombre} (a ${d.barrio_renabap_cercano.distancia_km} km)`
    : "";

  const shareUrl = `${window.location.origin}/?lat=${d.lat}&lon=${d.lon}&region=${d.region}`;
  const waMsg = encodeURIComponent(
    `🌊 Alerta Hídrica Formosa — Diagnóstico en (${d.lat}, ${d.lon}):\n` +
    `• Cota terreno: ${d.cota_escala_m.toFixed(2)} m (${d.cota_ign_m.toFixed(2)} m IGN)\n` +
    `• Margen vs río hoy: ${mNow >= 0 ? "+" : ""}${mNow.toFixed(2)} m\n` +
    `• Estado: ${d.clasificacion.etiqueta}\n` +
    `Ver mapa en vivo: ${shareUrl}`
  );

  lastPointData = d;
  safeRouteGroup.clearLayers();
  if (typeof window.gtag === "function") {
    window.gtag("event", "check_coordinate", { region: d.region, risk_level: d.clasificacion.nivel_riesgo });
  }

  box.innerHTML = `
    <span class="diag-badge" style="background:${d.clasificacion.color}">${d.clasificacion.etiqueta}</span>
    <div class="hint" style="margin-bottom:4px;"><b>Coords:</b> <code>${d.lat}, ${d.lon}</code> · ±${d.incertidumbre_mad_m} m MAD vs IGN</div>
    <div class="diag-grid">
      <div class="diag-metric"><span>Cota Escala Local</span><strong>${d.cota_escala_m.toFixed(2)} m</strong></div>
      <div class="diag-metric"><span>Cota Absoluta IGN</span><strong>${d.cota_ign_m.toFixed(2)} msnm</strong></div>
      <div class="diag-metric"><span>Margen vs ${simActive ? "Simulado" : "HOY"}</span><strong class="${mNow >= 0 ? "margin-pos" : "margin-neg"}">${mNow >= 0 ? "+" : ""}${mNow.toFixed(2)} m</strong></div>
      <div class="diag-metric"><span>Margen vs Récord 1983</span><strong class="${m1983 >= 0 ? "margin-pos" : "margin-neg"}">${m1983 >= 0 ? "+" : ""}${m1983.toFixed(2)} m</strong></div>
    </div>
    <div class="hint">
      • <b>Margen vs Pico Clima+INA:</b> <b class="${mPeak >= 0 ? "margin-pos" : "margin-neg"}">${mPeak >= 0 ? "+" : ""}${mPeak.toFixed(2)} m</b><br/>
      • <b>Radar Sentinel-1C (24/12):</b> ${d.sentinel1_sar.agua_24dic_en_punto ? "🌊 <b>AGUA DETECTADA EN EL PUNTO</b>" : `Seco en punto (${d.sentinel1_sar.agua_24dic_entorno_150m_pct}% agua en 150 m)`}<br/>
      • <b>PF IGN más cercano:</b> ${d.punto_fijo_ign_cercano ? `${d.punto_fijo_ign_cercano.nomenclatura} (${d.punto_fijo_ign_cercano.cota_escala} m, a ${d.punto_fijo_ign_cercano.distancia_km} km)` : "N/D"}<br/>
      ${barrioTxt ? `• ${barrioTxt}` : ""}
    </div>
    <div class="diag-adv ${advClass}">${d.aviso_hidraulico}</div>
    <div class="share-row">
      <button class="btn-primary" style="flex:1;font-size:11px;padding:6px 7px;" onclick="findNearestSafe(${d.lat}, ${d.lon})">🧭 Zona Alta Segura</button>
      <button class="btn-secondary" style="flex:0.85;font-size:11px;padding:6px 7px;" onclick="printPointCertificate()">🖨️ Ficha PDF</button>
    </div>
    <div class="share-row">
      <a class="btn-wa" href="https://wa.me/?text=${waMsg}" target="_blank" rel="noopener">📲 WhatsApp</a>
      <button class="btn-secondary" style="flex:0.8" onclick="copyText('${shareUrl}', this)">🔗 Copiar Link</button>
    </div>
    <div id="safe-result-box"></div>
  `;

  queryMarker
    .bindPopup(
      `<b>Cota: ${d.cota_escala_m.toFixed(2)} m</b> (${d.cota_ign_m.toFixed(2)} m IGN)<br/>` +
      `Margen: <b style="color:${mNow >= 0 ? "#15803d" : "#b91c1c"}">${mNow >= 0 ? "+" : ""}${mNow.toFixed(2)} m</b><br/>${d.clasificacion.etiqueta}` +
      `<br/><button class="btn-mini" style="margin-top:6px;width:100%;background:#0284c7;color:#fff;border:none;padding:5px;" onclick="openMobileDiagnostic()">📊 Ver Diagnóstico y Zona Segura →</button>`
    )
    .openPopup();
}

window.findNearestSafe = async (lat, lon) => {
  if (typeof window.gtag === "function") {
    window.gtag("event", "find_nearest_safe", { region: currentRegion });
  }
  const s = await fetch(`/api/nearest-safe?lat=${lat}&lon=${lon}`).then((r) => r.json());
  const box = document.getElementById("safe-result-box");
  if (!s.found) {
    box.innerHTML = `<div class="diag-adv danger">${s.error}</div>`;
    return;
  }
  const sp = s.safe_point;
  safeRouteGroup.clearLayers();
  L.polyline([[lat, lon], [sp.lat, sp.lon]], { color: "#15803d", weight: 4, dashArray: "8,6" }).addTo(safeRouteGroup);
  L.circleMarker([sp.lat, sp.lon], { radius: 8, fillColor: "#22c55e", color: "#052e16", weight: 2, fillOpacity: 1 })
    .bindPopup(`<b>✅ Zona Alta Segura Más Cercana</b><br/>Cota: <b>${sp.cota_escala_m} m</b> (${sp.cota_ign_m} m IGN)<br/>Distancia: ${sp.distancia_km} km (${sp.rumbo})`)
    .addTo(safeRouteGroup)
    .openPopup();
  map.fitBounds([[lat, lon], [sp.lat, sp.lon]], { padding: [55, 55], maxZoom: 15 });

  box.innerHTML = `
    <div class="safe-box">
      <b>${s.already_safe ? "✅ Tu punto ya está sobre cota segura" : "🧭 Zona Alta Segura Más Cercana"} (&ge; ${sp.umbral_seguridad_m} m):</b><br/>
      • Destino: <code>${sp.lat}, ${sp.lon}</code> · Cota <b>${sp.cota_escala_m} m</b> (${sp.cota_ign_m} m IGN)<br/>
      • Distancia: <b>${sp.distancia_km} km hacia el ${sp.rumbo}</b> (~${sp.caminando_min} min a pie)<br/>
      ${s.nearest_hospital ? `• 🏥 Salud más cercano: <b>${s.nearest_hospital.nombre}</b> (${s.nearest_hospital.distancia_km} km)<br/>` : ""}
      ${s.nearest_acopio ? `• 📦 Acopio más cercano: <b>${s.nearest_acopio.nombre}</b> (${s.nearest_acopio.distancia_km} km)<br/>` : ""}
      <a class="btn-wa" style="display:block;margin-top:6px;background:#0284c7;" href="${sp.gmaps_url}" target="_blank" rel="noopener">🗺️ Abrir Ruta en Google Maps</a>
    </div>
  `;
};

window.printPointCertificate = () => {
  if (!lastPointData || !lastPointData.in_bounds) return;
  const d = lastPointData;
  const w = window.open("", "_blank", "width=760,height=860");
  if (!w) {
    alert("Tu navegador bloqueó la ventana emergente de impresión. Habilitá pop-ups para este sitio para guardar la Ficha Técnica en PDF.");
    return;
  }
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"/><title>Ficha Técnica Altimétrica — Alerta Hídrica Formosa</title>
    <style>body{font-family:Segoe UI,Arial,sans-serif;padding:28px;color:#0f172a;max-width:700px;margin:auto;}
    h1{font-size:19px;margin:0;color:#0b1324;border-bottom:3px solid #dc2626;padding-bottom:8px;}
    table{width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;}
    th,td{border:1px solid #cbd5e1;padding:7px 9px;text-align:left;} th{background:#f1f5f9;}
    .badge{display:inline-block;padding:5px 10px;border-radius:6px;color:#fff;font-weight:700;background:${d.clasificacion.color};margin:10px 0;}
    .foot{font-size:11px;color:#475569;margin-top:18px;border-top:1px solid #cbd5e1;padding-top:10px;}</style></head><body>
    <h1>FICHA TÉCNICA ALTIMÉTRICA Y DE RIESGO HÍDRICO — FORMOSA</h1>
    <p><b>Fecha de emisión:</b> ${liveState?.updated_at_art || new Date().toLocaleString()} · <b>Región:</b> ${d.region_nombre}</p>
    <div class="badge">${d.clasificacion.etiqueta}</div>
    <table>
      <tr><th>Coordenadas WGS84</th><td>${d.lat}, ${d.lon}</td></tr>
      <tr><th>Cota calibrada (escala hidrométrica local)</th><td><b>${d.cota_escala_m.toFixed(2)} m</b> (±${d.incertidumbre_mad_m} m MAD vs PF IGN)</td></tr>
      <tr><th>Cota absoluta ortométrica (IGN SRVN16)</th><td><b>${d.cota_ign_m.toFixed(2)} msnm</b></td></tr>
      <tr><th>Entorno inmediato (radio 150 m)</th><td>Mín: ${d.entorno_150m.min_m} m · Mediana: ${d.entorno_150m.med_m} m · Máx: ${d.entorno_150m.max_m} m</td></tr>
      <tr><th>Margen frente al nivel actual del río</th><td><b>${d.margenes_m.vs_actual_pna >= 0 ? "+" : ""}${d.margenes_m.vs_actual_pna.toFixed(2)} m</b></td></tr>
      <tr><th>Margen frente al récord histórico 1983</th><td>${d.margenes_m.vs_record_1983 >= 0 ? "+" : ""}${d.margenes_m.vs_record_1983.toFixed(2)} m</td></tr>
      <tr><th>Margen frente al pico pronosticado (INA + Clima)</th><td>${d.margenes_m.vs_pronostico_pico >= 0 ? "+" : ""}${d.margenes_m.vs_pronostico_pico.toFixed(2)} m</td></tr>
      <tr><th>Detección Radar ESA Sentinel-1C (24/12/2026)</th><td>${d.sentinel1_sar.agua_24dic_en_punto ? "Agua superficial detectada en el punto" : `Seco en punto (${d.sentinel1_sar.agua_24dic_entorno_150m_pct}% agua en 150 m)`}</td></tr>
      <tr><th>Punto Fijo IGN Alta Precisión de referencia</th><td>${d.punto_fijo_ign_cercano ? `${d.punto_fijo_ign_cercano.nomenclatura} (${d.punto_fijo_ign_cercano.cota_ign} m IGN, a ${d.punto_fijo_ign_cercano.distancia_km} km)` : "N/D"}</td></tr>
      <tr><th>Aviso hidráulico</th><td>${d.aviso_hidraulico}</td></tr>
    </table>
    <div class="foot"><b>Metodología:</b> Copernicus DEM GLO-30 filtrado a terreno desnudo y calibrado con Puntos Fijos IGN de Alta Precisión + ESA Sentinel-1C RTC 10 m + telemetría oficial PNA/INA.<br/>
    <b>Plataforma:</b> Alerta Hídrica Formosa v3.3 — Gabriel Oscar Casco (Investigador Independiente, Formosa, Argentina). Documento informativo orientativo; no reemplaza mensura profesional ni directivas de Defensa Civil (103).</div>
    <script>window.onload=()=>window.print();</script></body></html>`);
  w.document.close();
};

// Live RainViewer Doppler Precipitation Radar
async function toggleDopplerRadar(enable) {
  radarEnabled = enable;
  document.getElementById("lyr-radar").checked = enable;
  document.getElementById("btn-radar-toggle").classList.toggle("active", enable);
  document.getElementById("radar-bar").style.display = enable ? "flex" : "none";

  if (!enable) {
    if (radarTimer) clearInterval(radarTimer);
    radarLayers.forEach((l) => { if (map.hasLayer(l)) map.removeLayer(l); });
    radarLayers = [];
    return;
  }

  document.getElementById("radar-time").textContent = "Cargando radar Doppler...";
  const rv = await fetch("/api/rainviewer").then((r) => r.json());
  if (!rv.frames || rv.frames.length === 0) {
    document.getElementById("radar-time").textContent = "Sin cuadros de radar disponibles";
    return;
  }
  radarFrames = rv.frames;
  radarLayers = radarFrames.map((f) =>
    L.tileLayer(`${rv.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0.0, zIndex: 450, maxNativeZoom: 7, maxZoom: 18 })
  );
  radarLayers.forEach((l) => l.addTo(map));
  radarIdx = radarFrames.length - 1;
  showRadarFrame(radarIdx);
  if (radarTimer) clearInterval(radarTimer);
  radarTimer = setInterval(() => {
    if (!radarPlaying || !radarEnabled) return;
    radarIdx = (radarIdx + 1) % radarFrames.length;
    showRadarFrame(radarIdx);
  }, 950);
}

function showRadarFrame(idx) {
  radarLayers.forEach((l, i) => l.setOpacity(i === idx ? 0.65 : 0.0));
  const ts = new Date(radarFrames[idx].time * 1000);
  const hhmm = ts.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
  document.getElementById("radar-time").textContent = `📡 Radar Doppler ${hhmm} ART (${idx + 1}/${radarFrames.length})`;
}

// Citizen Field Reports
async function loadCitizenReports() {
  const data = await fetch("/api/reports").then((r) => r.json());
  lyrReports.clearLayers();
  const list = data.reports || [];
  const box = document.getElementById("reports-list");
  if (list.length === 0) {
    box.innerHTML = `<div class="hint" style="padding:6px 0;">Aún no hay reportes vecinales en las últimas 72 hs. Marcá un punto en el mapa y publicá si ves calles anegadas o necesidades.</div>`;
    return;
  }
  box.innerHTML = list
    .map(
      (r) => `
      <div class="rep-item clickable-row" onclick="map.flyTo([${r.lat},${r.lon}],15)">
        <b>${r.categoria_label}</b> — <b>${r.barrio}</b> <span style="color:#64748b">(${r.created_art})</span><br/>
        ${r.descripcion}${r.contacto ? `<br/><i>Contacto: ${r.contacto}</i>` : ""}
        <div style="font-size:10px;color:#92400e;">⚠️ Reporte vecinal no verificado oficialmente</div>
      </div>`
    )
    .join("");
  list.forEach((r) => {
    L.marker([r.lat, r.lon], {
      icon: L.divIcon({
        className: "rep-pin",
        html: `<div style="background:#f59e0b;color:#000;border:2px solid #fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.4);">📢</div>`,
        iconSize: [22, 22], iconAnchor: [11, 11],
      }),
    }).bindPopup(`<b>${r.categoria_label}</b><br/><b>${r.barrio}</b> (${r.created_art})<br/>${r.descripcion}<br/><small>⚠️ Reporte ciudadano no oficial</small>`).addTo(lyrReports);
  });
}

async function submitCitizenReport() {
  const statusEl = document.getElementById("rep-status");
  const pt = lastPointData?.in_bounds ? lastPointData : { lat: map.getCenter().lat, lon: map.getCenter().lng };
  const payload = {
    lat: pt.lat, lon: pt.lon,
    categoria: document.getElementById("rep-cat").value,
    barrio: document.getElementById("rep-barrio").value,
    descripcion: document.getElementById("rep-desc").value,
    contacto: document.getElementById("rep-contact").value,
  };
  statusEl.textContent = "Enviando reporte...";
  const r = await fetch("/api/reports", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const j = await r.json();
  if (!r.ok) {
    statusEl.textContent = `❌ ${j.detail || "Revisá los campos."}`;
    return;
  }
  statusEl.textContent = "✅ Reporte publicado en el mapa.";
  document.getElementById("rep-barrio").value = "";
  document.getElementById("rep-desc").value = "";
  document.getElementById("rep-contact").value = "";
  await loadCitizenReports();
}

async function handleSearch() {
  const raw = document.getElementById("coord-input").value.trim();
  if (!raw) return;
  const m = raw.match(/(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/);
  if (m) {
    await inspectCoordinate(parseFloat(m[1]), parseFloat(m[2]), true);
    return;
  }
  try {
    const q = encodeURIComponent(`${raw}, Formosa, Argentina`);
    const arr = await fetch(`https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=1&countrycodes=ar`).then((r) => r.json());
    if (arr && arr.length > 0) await inspectCoordinate(parseFloat(arr[0].lat), parseFloat(arr[0].lon), true);
    else document.getElementById("point-result").innerHTML = `<div class="diag-adv danger">No se encontró «${raw}». Probá con coordenadas decimales como <code>-26.2525, -58.2550</code>.</div>`;
  } catch {
    document.getElementById("point-result").innerHTML = `<div class="diag-adv danger">Error buscando dirección. Tocá el mapa o pegá latitud y longitud.</div>`;
  }
}

let simDebounce = null;
function updateFloodSimulator(val) {
  const lvl = parseFloat(val);
  document.getElementById("sim-level-val").textContent = `${lvl.toFixed(2).replace(".", ",")} m`;
  const chk = document.getElementById("chk-sim-layer");
  if (!chk.checked) {
    chk.checked = true;
    if (lyrFloodSim) lyrFloodSim.addTo(map);
  }
  clearTimeout(simDebounce);
  simDebounce = setTimeout(async () => {
    if (lyrFloodSim) lyrFloodSim.setUrl(`/api/overlay/flood.png?region=${currentRegion}&level=${lvl.toFixed(2)}&mode=${simMode}`);
    const st = await fetch(`/api/flood-stats?region=${currentRegion}&level=${lvl.toFixed(2)}&mode=${simMode}`).then((r) => r.json());
    document.getElementById("sim-stats").innerHTML =
      st.mode === "connected"
        ? `A <b>${st.level_m.toFixed(2).replace(".", ",")} m (Conectado al Río)</b>: <b>${st.area_below_km2} km²</b> (${st.pct_domain}%) conectados al cauce + <b style="color:#6d28d9">${st.area_isolated_km2} km²</b> (${st.pct_isolated}%) en bolsones bajos protegidos (violeta: riesgo pluvial/bombeo).`
        : `A <b>${st.level_m.toFixed(2).replace(".", ",")} m (Falla Defensa / Cota Pura)</b>: <b>${st.area_below_km2} km²</b> (${st.pct_domain}%) totales bajo esta cota.`;
  }, 110);
}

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
  const prof = await fetch(`/api/profile?region=${currentRegion}&lat1=${lat1}&lon1=${lon1}&lat2=${lat2}&lon2=${lon2}&steps=100`).then((r) => r.json());
  document.getElementById("profile-card").style.display = "block";
  document.getElementById("profile-meta").textContent =
    `Longitud: ${prof.total_km} km · Nivel hoy: ${prof.live_level_m} m · Récord 1983: ${prof.record_1983_m} m`;

  const pts = prof.points;
  if (chartProfile) chartProfile.destroy();
  chartProfile = new Chart(document.getElementById("chart-profile"), {
    type: "line",
    data: {
      labels: pts.map((p) => p.dist_km.toFixed(1)),
      datasets: [
        { label: "Terreno calibrado (m)", data: pts.map((p) => p.cota_escala_m), borderColor: "#451a03", backgroundColor: "rgba(180,140,90,0.35)", fill: "origin", borderWidth: 2, pointRadius: 0 },
        { label: `HOY (${prof.live_level_m} m)`, data: pts.map(() => prof.live_level_m), borderColor: "#dc2626", borderWidth: 1.8, pointRadius: 0 },
        { label: `Récord 1983 (${prof.record_1983_m} m)`, data: pts.map(() => prof.record_1983_m), borderColor: "#f59e0b", borderDash: [4, 3], borderWidth: 1.4, pointRadius: 0 },
        { label: `Seguridad (${prof.seguridad_m} m)`, data: pts.map(() => prof.seguridad_m), borderColor: "#15803d", borderDash: [3, 3], borderWidth: 1.2, pointRadius: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 9.5 } } } },
      scales: { x: { title: { display: true, text: "km", font: { size: 9.5 } }, ticks: { maxTicksLimit: 8 } }, y: { title: { display: true, text: "m esc.", font: { size: 9.5 } } } },
    },
  });
}

function wireUI() {
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      document.getElementById(t.dataset.tab).classList.add("active");
      // Force Chart.js resize after hidden tab becomes visible (prevents 0px canvas on mobile!)
      setTimeout(() => {
        [chartHydro, chartRain, chartHourly, chartGlofas, chartProfile].forEach((ch) => {
          if (ch) try { ch.resize(); } catch {}
        });
      }, 60);
    });
  });

  // Mobile Bottom Navigation & Sheet Controls
  document.querySelectorAll(".mbn-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const target = b.dataset.mob;
      if (target === "map") closeMobileSheet();
      else openMobileSheet(target);
    });
  });
  document.getElementById("btn-close-sheet").addEventListener("click", closeMobileSheet);
  document.getElementById("btn-fab-legend").addEventListener("click", () => {
    document.getElementById("map-legend").classList.toggle("mobile-visible");
  });
  document.getElementById("btn-fab-gps").addEventListener("click", () => {
    document.getElementById("btn-gps").click();
  });

  document.querySelectorAll(".reg-btn").forEach((b) => {
    b.addEventListener("click", () => switchRegion(b.dataset.region, true));
  });

  document.querySelectorAll(".mode-btn").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".mode-btn").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      simMode = b.dataset.simmode;
      updateFloodSimulator(document.getElementById("sim-slider").value);
    });
  });

  document.getElementById("barrio-filter").addEventListener("input", (e) => renderBarrioRanking(e.target.value));
  document.getElementById("btn-toggle-sidebar").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));
  document.getElementById("btn-refresh").addEventListener("click", () => loadLiveTelemetry(true));
  document.getElementById("btn-search").addEventListener("click", handleSearch);
  document.getElementById("coord-input").addEventListener("keydown", (e) => { if (e.key === "Enter") handleSearch(); });

  document.getElementById("btn-gps").addEventListener("click", () => {
    if (!navigator.geolocation) return alert("Tu navegador no soporta GPS.");
    navigator.geolocation.getCurrentPosition(
      (pos) => inspectCoordinate(pos.coords.latitude, pos.coords.longitude, true),
      () => alert("No se pudo obtener tu ubicación GPS.")
    );
  });

  document.getElementById("btn-profile-mode").addEventListener("click", () => toggleProfileMode(true));
  document.getElementById("btn-cancel-profile").addEventListener("click", () => toggleProfileMode(false));
  document.getElementById("btn-preset-profile").addEventListener("click", () => {
    profileLayerGroup.clearLayers();
    let a = [-26.2225, -58.2864], b = [-26.2665, -58.2595];
    if (currentRegion === "clorinda") { a = [-25.295, -57.742]; b = [-25.276, -57.705]; }
    else if (currentRegion === "herradura") { a = [-26.412, -58.368]; b = [-26.505, -58.290]; }
    L.polyline([a, b], { color: "#00ffff", weight: 3, dashArray: "6,4" }).addTo(profileLayerGroup);
    map.fitBounds([a, b], { padding: [40, 40] });
    runProfile(a[0], a[1], b[0], b[1]);
  });

  document.getElementById("btn-submit-report").addEventListener("click", submitCitizenReport);

  const simSlider = document.getElementById("sim-slider");
  simSlider.addEventListener("input", (e) => updateFloodSimulator(e.target.value));
  document.getElementById("chk-sim-layer").addEventListener("change", (e) => {
    if (e.target.checked) {
      if (lyrFloodSim) lyrFloodSim.addTo(map);
      updateFloodSimulator(simSlider.value);
    } else if (lyrFloodSim) {
      map.removeLayer(lyrFloodSim);
    }
  });
}

window.addEventListener("DOMContentLoaded", async () => {
  initMap();
  wireUI();
  regionsMeta = await fetch("/api/regions").then((r) => r.json());
  await Promise.all([loadEmergencyAndFacilities(), loadLiveTelemetry(false), loadCitizenReports()]);

  // Deep-link & SEO regional landing support (?lat=...&lon=...&region=... OR /zona/virgen-del-carmen)
  const params = new URLSearchParams(window.location.search);
  const initRoute = window.__INITIAL_ROUTE__ || {};
  const pLat = Number.isFinite(parseFloat(params.get("lat"))) ? parseFloat(params.get("lat")) : initRoute.lat;
  const pLon = Number.isFinite(parseFloat(params.get("lon"))) ? parseFloat(params.get("lon")) : initRoute.lon;
  const pReg = params.get("region") || initRoute.region;

  const startReg = (pReg && regionsMeta[pReg]) ? pReg : "formosa";
  await switchRegion(startReg, false);

  if (initRoute.tab) {
    if (window.innerWidth <= 920) openMobileSheet(initRoute.tab);
    else { const el = document.querySelector(`.tab[data-tab="${initRoute.tab}"]`); if (el) el.click(); }
  }

  if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
    await inspectCoordinate(pLat, pLon, true);
  } else {
    await inspectCoordinate(-26.2525, -58.2550, false);
  }
});
