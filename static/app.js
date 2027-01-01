/* Alerta Hídrica Formosa v3.4.3 — Multi-Region Hydro-Connected Civic & Scientific Client */

let map, baseLayers, currentBase, labelsOverlay;
let lyrAptitud = null, lyrS1C = null, lyrUncertainty = null, lyrFloodSim = null;
let lyrRenabap = null, lyrDefenses = null, lyrIGN = null, lyrAcopio = null, lyrEmergFacs = null, lyrReports = null;
let queryMarker = null, lastPointData = null, lastSafeRouteSummary = null, safeRouteGroup = null;
let regionsMeta = null;
let currentRegion = "formosa";
let simMode = "connected"; // 'connected' | 'bathtub'
let liveState = null;
let emergencyState = null;
let barrioRankingRows = [];

// v3.4.3 feature states
let currentReports = [];
let reportFilter = "all";
let pendingPhotoDataUrl = "";
let pendingPhotoMime = "";
let savedLocationsList = [];
let sheltersList = [];
let shelterDeleteArmed = false;
let timelineTimer = null, timelinePlaying = false, timelineIdx = 0, timelineSteps = [];
let deferredInstallPrompt = null;
let lastNotifiedAlertKey = "";
let aiAbortController = null;

function fmtAr(val, dec = 2) {
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(dec).replace(".", ",") : String(val ?? "-");
}

function fmtSignedAr(val, dec = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val ?? "-");
  return `${n >= 0 ? "+" : ""}${n.toFixed(dec).replace(".", ",")}`;
}

const CHECKLIST_STORAGE_KEY = "ahf_evac_checklist_v1";
const DEFAULT_EVAC_CHECKLIST = [
  { id: "dni", label: "DNI, partidas, escrituras y recetas en bolsa hermética" },
  { id: "meds", label: "Medicación crónica (mínimo 7 días) e insumos médicos" },
  { id: "water", label: "Agua potable (2 L por persona/día) y alimentos no perecederos" },
  { id: "light", label: "Linterna, pilas, radio y batería portátil cargada" },
  { id: "clothes", label: "Ropa seca, abrigo, botas/calzado cerrado y capas de lluvia" },
  { id: "firstaid", label: "Botiquín básico, alcohol, gasas y repelente de mosquitos" },
  { id: "pets", label: "Correa, identificación y alimento para mascotas" },
  { id: "power", label: "Plan para cortar llave térmica y gas antes de salir" },
];

// Live RainViewer Doppler Radar animation state
let radarEnabled = false, radarPlaying = true, radarTimer = null, radarFrames = [], radarIdx = 0, radarLayers = [];

// Profile A -> B state
let profileMode = false;
let profilePts = [];
let profileLayerGroup = null;
let chartHydro = null, chartRain = null, chartHourly = null, chartGlofas = null, chartProfile = null;

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getSafePhotoSrc(url) {
  const s = String(url || "");
  return s.startsWith("data:image/") ? s : "";
}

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
  bindToggle("lyr-uncertainty", () => lyrUncertainty);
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
    if (lyrUncertainty) lyrUncertainty.setOpacity(Math.min(0.95, op));
  });
}

async function switchRegion(regId, fly = true) {
  currentRegion = regId;
  document.querySelectorAll(".reg-btn").forEach((b) => b.classList.toggle("active", b.dataset.region === regId));
  const meta = regionsMeta[regId];
  const bounds = meta.bounds;
  const op = parseFloat(document.getElementById("opacity-slider").value);

  // Clear previous region layers
  [lyrAptitud, lyrS1C, lyrUncertainty, lyrFloodSim, lyrRenabap, lyrDefenses, lyrIGN].forEach((l) => {
    if (l && map.hasLayer(l)) map.removeLayer(l);
  });

  const liveLvl = liveState?.live_levels_by_region?.[regId] ?? meta.ref_24dic_m;

  // Recreate raster overlays for active region
  lyrAptitud = L.imageOverlay(`/api/overlay/aptitud.png?region=${regId}&v=${liveLvl.toFixed(2)}`, bounds, { opacity: op, zIndex: 200 });
  lyrS1C = L.imageOverlay(`/api/overlay/s1c.png?region=${regId}`, bounds, { opacity: 0.90, zIndex: 250 });
  lyrUncertainty = L.imageOverlay(`/api/overlay/uncertainty.png?region=${regId}&level=${liveLvl.toFixed(2)}`, bounds, { opacity: Math.min(0.9, op), zIndex: 270 });
  lyrFloodSim = L.imageOverlay(`/api/overlay/flood.png?region=${regId}&level=${liveLvl.toFixed(2)}&mode=${simMode}`, bounds, { opacity: Math.min(1, op + 0.08), zIndex: 300 });

  if (document.getElementById("lyr-aptitud").checked) lyrAptitud.addTo(map);
  if (document.getElementById("lyr-s1c").checked) lyrS1C.addTo(map);
  if (document.getElementById("lyr-uncertainty").checked) lyrUncertainty.addTo(map);
  if (document.getElementById("chk-sim-layer").checked) lyrFloodSim.addTo(map);

  if (fly) map.flyTo(meta.center, meta.zoom, { duration: 0.9 });

  // Update export links
  document.getElementById("exp-csv").href = `/api/export/barrios.csv?region=${regId}`;
  document.getElementById("exp-json").href = `/api/export/barrios.json?region=${regId}`;
  document.getElementById("exp-rn").href = `/api/geojson/renabap?region=${regId}`;
  document.getElementById("exp-ign").href = `/api/geojson/ign-benchmarks?region=${regId}`;

  // Update slider range & presets for region
  syncRegionSliderAndPresets(meta, liveLvl);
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
  if (liveState) {
    renderRegionKPIs();
    renderTablesAndCharts();
  }
  loadAuditPanel();
}

function syncRegionSliderAndPresets(meta, liveLvl) {
  const slider = document.getElementById("sim-slider");
  slider.min = meta.slider_min;
  slider.max = meta.slider_max;
  if (!timelinePlaying) {
    slider.value = liveLvl.toFixed(2);
    document.getElementById("sim-level-val").textContent = `${liveLvl.toFixed(2).replace(".", ",")} m`;
  }

  const presets = meta.id === "clorinda"
    ? [
        { lbl: `Evac ${fmtAr(meta.evacuacion_m)}`, v: meta.evacuacion_m },
        { lbl: `1983: ${fmtAr(meta.record_1983_m)}`, v: meta.record_1983_m },
        { lbl: `HOY: ${fmtAr(liveLvl)}`, v: liveLvl, red: true },
        { lbl: `Def ${fmtAr(meta.defensa_m)}`, v: meta.defensa_m },
      ]
    : [
        { lbl: "Evac 8,30", v: 8.30 },
        { lbl: "24/12: 9,69", v: 9.69 },
        { lbl: `HOY: ${fmtAr(liveLvl)}`, v: liveLvl, red: true },
        { lbl: "1983: 10,73", v: 10.73 },
        { lbl: "Def 11,70", v: 11.70 },
      ];
  document.getElementById("sim-presets").innerHTML = presets
    .map((p) => `<button class="btn-mini ${p.red ? "btn-mini-red" : ""}" data-sim="${p.v}">${p.lbl}</button>`)
    .join("");
  document.querySelectorAll("#sim-presets .btn-mini").forEach((b) => {
    b.addEventListener("click", () => {
      stopTimeline();
      slider.value = b.dataset.sim;
      updateFloodSimulator(b.dataset.sim);
    });
  });
}

function renderLegend(meta, liveLvl) {
  const ref24 = Math.min(meta.ref_24dic_m, liveLvl);
  const escLbl = meta.id === "clorinda" ? "esc. Pto. Pilcomayo" : (meta.id === "herradura" ? "ref. Pto. Formosa / Herradura" : "esc. Pto. Formosa");
  document.getElementById("map-legend").innerHTML = `
    <div class="legend-title">Aptitud (${escLbl})</div>
    <div class="leg-row"><span class="sw" style="background:#4ea86d"></span> &gt; ${fmtAr(meta.seguridad_m)} m · Mejores aptitudes</div>
    <div class="leg-row"><span class="sw" style="background:#b7df96"></span> ${fmtAr(meta.defensa_m)}–${fmtAr(meta.seguridad_m)} m · Sobre defensa</div>
    <div class="leg-row"><span class="sw" style="background:#f5e99f"></span> ${fmtAr(Math.max(meta.record_1983_m, liveLvl))}–${fmtAr(meta.defensa_m)} m · Apta si &lt; 1983</div>
    <div class="leg-row"><span class="sw" style="background:#f2a679"></span> ${fmtAr(liveLvl)}–${fmtAr(Math.max(meta.record_1983_m, liveLvl))} m · Requiere defensa</div>
    <div class="leg-row"><span class="sw" style="background:#e05a47"></span> ${fmtAr(ref24)}–${fmtAr(liveLvl)} m · Superada HOY</div>
    <div class="leg-row"><span class="sw" style="background:#b02a37"></span> &lt; ${fmtAr(ref24)} m · Alto riesgo extremo</div>
    <div class="leg-row"><span class="sw" style="background:#1876d2"></span> Agua radar Sentinel-1C (24/12)</div>
    <div class="leg-row"><span class="sw" style="background:#00d4ff"></span> Expansión inundada 19→24/12</div>
    <div class="leg-row"><span class="sw" style="background:#8b5cf6"></span> Bolsón bajo protegido (bombeo)</div>
    <div class="leg-row"><span class="sw" style="background:#f59e0b;opacity:0.7"></span> Franja incertidumbre (±MAD IGN)</div>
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
  updateAiPromptChips(regId);
}

function updateAiPromptChips(regId) {
  const box = document.getElementById("ai-prompt-chips");
  if (!box) return;
  const presets =
    regId === "clorinda"
      ? [
          { lbl: "Clorinda / Pilcomayo hoy", q: "¿Cómo está Clorinda y Puerto Pilcomayo ahora?" },
          { lbl: "Porteño Norte", q: "¿Cómo viene el barrio Porteño Norte frente al río?" },
          { lbl: "El Porteñito", q: "¿Cuál es la situación de El Porteñito hoy?" },
          { lbl: "Lluvias próximas", q: "¿Qué lluvias se esperan en Clorinda y cuenca alta?" },
          { lbl: "Qué hacer si entra agua", q: "¿Qué debo hacer primero si el agua entra a mi casa?" },
        ]
      : regId === "herradura"
      ? [
          { lbl: "Herradura centro", q: "¿Cómo está Herradura hoy frente a la crecida?" },
          { lbl: "Banco Payaguá", q: "¿Cuál es la situación de Banco Payaguá ahora?" },
          { lbl: "Laguna Herradura", q: "¿Cómo afecta la crecida a Laguna Herradura?" },
          { lbl: "Lluvias y bombeo", q: "¿Qué lluvias y riesgo se esperan en los próximos días?" },
          { lbl: "Qué hacer si entra agua", q: "¿Qué debo hacer primero si el agua entra a mi casa?" },
        ]
      : [
          { lbl: "12 de Octubre hoy", q: "¿Cómo está hoy el barrio 12 de octubre y qué me recomendás?" },
          { lbl: "Virgen del Carmen", q: "¿Cómo está hoy Virgen del Carmen y qué me recomendás?" },
          { lbl: "Lote Rural 222", q: "¿Cuál es la situación de Lote Rural 222 frente al río?" },
          { lbl: "Lluvias y bombeo", q: "¿Qué lluvias y riesgo de bombeo se esperan en los próximos días?" },
          { lbl: "Qué hacer si entra agua", q: "¿Qué debo hacer primero si el agua entra a mi casa?" },
        ];
  box.innerHTML = "";
  presets.forEach((p) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = p.lbl;
    b.addEventListener("click", () => askAssistant(p.q));
    box.appendChild(b);
  });
}

function renderBarrioRanking(filterText) {
  const q = filterText.trim().toLowerCase();
  const tbody = document.querySelector("#barrio-ranking-table tbody");
  const list = barrioRankingRows.filter((b) => !q || b.nombre.toLowerCase().includes(q));
  tbody.innerHTML = list
    .map((b) => {
      const defTag = b.fuera_defensa
        ? `<span class="def-badge def-out" title="Sin anillo de defensa urbano">⚠️ Sin def.</span>`
        : `<span class="def-badge def-in" title="Dentro del anillo de defensa (bombeo)">🛡️ Def.</span>`;
      const pctCol = b.pct_lt_actual > 25 ? "#b91c1c" : b.pct_lt_actual > 5 ? "#d97706" : "#15803d";
      return `
      <tr class="clickable-row" onclick="jumpToBarrio(${b.lat}, ${b.lon})">
        <td><b>${escapeHtml(b.nombre)}</b> ${defTag}</td>
        <td>${b.familias ?? "-"}</td>
        <td>${fmtAr(b.cota_med)} m</td>
        <td style="color:${pctCol};font-weight:700">${fmtAr(b.pct_lt_actual, 1)}%</td>
        <td>${fmtAr(b.pct_lt_1983, 1)}%</td>
      </tr>`;
    })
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
    .map((c) => {
      const rawTel = String(c.telefono || "");
      const parenMatch = rawTel.match(/^([^()]+)\(([^)]+)\)\s*$/);
      const mainPart = parenMatch ? parenMatch[1].trim() : rawTel;
      const extraParen = parenMatch ? parenMatch[2].trim() : "";
      const parts = mainPart.split("/").map((s) => s.trim()).filter(Boolean);
      const primary = parts[0] || mainPart;
      const alt = [...parts.slice(1), ...(extraParen ? [extraParen] : [])].join(" · ");
      return `
      <a class="em-item" href="${escapeHtml(c.tel_href)}">
        <span class="em-main">
          <span class="em-org">${escapeHtml(c.organismo)}</span>
          <span class="em-note">${escapeHtml(c.notas)}</span>
          ${alt ? `<span class="em-alt">Alt: ${escapeHtml(alt)}</span>` : ""}
        </span>
        <span class="em-call-pill">📞 ${escapeHtml(primary)}</span>
      </a>`;
    })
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
  const prevLvl = liveState?.live_levels_by_region?.[currentRegion] ?? null;
  const wasSeed = Boolean(liveState?.is_seed_cache);
  btn.textContent = "⏳...";
  try {
    liveState = await fetch(`/api/live/all?refresh=${forceRefresh}`).then((r) => r.json());
    renderRegionKPIs();
    renderTablesAndCharts();
    rebuildTimelineSteps();

    const newLvl = liveState?.live_levels_by_region?.[currentRegion] ?? null;
    const meta = regionsMeta?.[currentRegion];
    const levelChanged = prevLvl !== null && newLvl !== null && Math.abs(newLvl - prevLvl) >= 0.005;
    const promotedFromSeed = wasSeed && !liveState.is_seed_cache;

    if (meta && newLvl !== null && (levelChanged || promotedFromSeed || forceRefresh)) {
      if (lyrAptitud) lyrAptitud.setUrl(`/api/overlay/aptitud.png?region=${currentRegion}&v=${newLvl.toFixed(2)}`);
      if (lyrUncertainty) lyrUncertainty.setUrl(`/api/overlay/uncertainty.png?region=${currentRegion}&level=${newLvl.toFixed(2)}`);
      renderLegend(meta, newLvl);
      syncRegionSliderAndPresets(meta, newLvl);
      // Silently re-query active diagnostic card so river level & margins match KPIs
      if (lastPointData?.in_bounds) {
        await inspectCoordinate(lastPointData.lat, lastPointData.lon, false, true);
      }
      // Refresh ranking and audit panel to match fresh telemetry
      fetch(`/api/barrios/ranking?region=${currentRegion}`)
        .then((r) => r.json())
        .then((rank) => {
          barrioRankingRows = rank.barrios || [];
          renderBarrioRanking(document.getElementById("barrio-filter")?.value || "");
        })
        .catch(() => {});
      loadAuditPanel();
    }

    evaluateSavedLocationAlerts();

    // If booted on seed cache while background refresh runs, auto-poll quickly until fresh data lands
    if (liveState.is_seed_cache && !forceRefresh) {
      setTimeout(() => loadLiveTelemetry(false), 3200);
    }
  } catch {
    if (!navigator.onLine) updateOfflineBanner();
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

  const sat = isClo ? liveState.puerto_pilcomayo_sat2 : liveState.puerto_formosa_sat2;
  const pnaDaily = isClo ? liveState.pna_daily_pilcomayo_m : liveState.pna_daily_formosa_m;
  const satTime = sat?.latest_art ? sat.latest_art.slice(11, 16) : "";
  const fmtM = (n) => Number(n).toFixed(2).replace(".", ",");

  document.getElementById("kpi-river-lbl").textContent = isClo
    ? (sat?.live ? "PTO. PILCOMAYO (SAT2/PNA)" : "PTO. PILCOMAYO / CLORINDA")
    : isHer
    ? "REF. PTO. FORMOSA (HERRADURA)"
    : (sat?.live ? "PUERTO FORMOSA (SAT2/PNA)" : "PUERTO FORMOSA (PNA)");
  document.getElementById("kpi-river").textContent = `${fmtM(lvl)} m`;
  document.getElementById("kpi-river-state").textContent = sat?.live
    ? `SAT2 ${satTime} · Máx 24h ${fmtM(sat.max_24h_m)} m${pnaDaily != null ? ` · PNA ${fmtM(pnaDaily)} m` : ""}`
    : (pnaRow ? `${pnaRow.estado} · ${pnaRow.fecha_hora}` : "Lectura PNA");

  const diff83 = lvl - meta.record_1983_m;
  document.getElementById("kpi-1983-lbl").textContent = `VS RÉCORD 1983 (${fmtM(meta.record_1983_m)} m)`;
  document.getElementById("kpi-1983").textContent = `${diff83 >= 0 ? "+" : ""}${fmtM(diff83)} m`;
  document.getElementById("kpi-ina-peak").textContent = isClo
    ? (diff83 >= 0 ? "🔥 RÉCORD 1983 SUPERADO" : "Cercano a récord 1983")
    : `Pico Clima+INA: ${fmtM(pred.pico_prediccion_clima_m)} m`;

  if (locW) {
    document.getElementById("kpi-rain").textContent = `+${fmtAr(locW.lluvia_prox_7d_mm, 1)} mm`;
    document.getElementById("kpi-temp").textContent = `${fmtAr(locW.current.temperature_2m, 1)}°C (ST ${fmtAr(locW.current.apparent_temperature, 1)}°C) · HR ${locW.current.relative_humidity_2m}%`;
  }

  document.getElementById("kpi-pump").textContent = `${pump.score}/100 (${pump.nivel})`;
  document.getElementById("kpi-pump-box").style.borderLeftColor = pump.color;
  document.getElementById("kpi-pump-sub").textContent = `Pico lluvia ${pump.dia_pico_lluvia?.slice(5) || ""}: ${fmtAr(pump.pico_lluvia_mm, 1)} mm`;

  const fsaSat = liveState.puerto_formosa_sat2;
  const fsaFull = fsaSat?.live
    ? `Formosa ${fmtAr(liveState.puerto_formosa_live_m)} m (SAT2 ${fsaSat.latest_art.slice(11, 16)}, Máx ${fmtAr(fsaSat.max_24h_m)} m)`
    : `Formosa ${fmtAr(liveState.puerto_formosa_live_m)} m`;
  const shortTxt = fsaSat?.live
    ? `⚡ Fsa ${fmtAr(liveState.puerto_formosa_live_m)} m (máx ${fmtAr(fsaSat.max_24h_m)}) · Pilc ${fmtAr(liveState.puerto_pilcomayo_live_m)} m`
    : `⚡ Fsa ${fmtAr(liveState.puerto_formosa_live_m)} m · Pilc ${fmtAr(liveState.puerto_pilcomayo_live_m)} m`;
  const fullTxt = `${liveState.is_seed_cache ? "🔄 Sincronizando..." : "⚡ En vivo"} ${liveState.updated_at_art} · ${fsaFull} · Pilcomayo ${fmtAr(liveState.puerto_pilcomayo_live_m)} m`;
  document.getElementById("live-badge").innerHTML = `<span class="lb-full">${escapeHtml(fullTxt)}</span><span class="lb-short">${escapeHtml(shortTxt)}</span>`;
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
    • Sesgo actual PNA vs INA central: <b>${fmtSignedAr(pred.sesgo_actual_pna_vs_ina_m)} m</b><br/>
    • Pico proyectado INA oficial (cal 312): <b>${fmtAr(pred.pico_ina_central_m)} m</b><br/>
    • Pico escenario acoplado a lluvias: <b style="color:#b91c1c">${fmtAr(pred.pico_prediccion_clima_m)} m</b> · Prob. superar 1983: <b>${escapeHtml(pred.prob_superar_1983)}</b>
  `;

  document.getElementById("weather-cards").innerHTML = liveState.weather_flood.locations
    .map(
      (loc) => {
        const sharedNote = loc.nombre.includes("Clorinda")
          ? `<div class="w-meta" style="font-style:italic;color:#64748b;">Misma celda meteorológica regional que Asunción.</div>`
          : "";
        return `
      <div class="w-card">
        <div>
          <div class="w-title">${escapeHtml(loc.nombre)}</div>
          <div class="w-meta">HR: ${loc.current.relative_humidity_2m}% · Viento: ${fmtAr(loc.current.wind_speed_10m, 1)} km/h · P: ${fmtAr(loc.current.pressure_msl, 1)} hPa</div>
          <div class="w-meta">Últ. 7d: <b>${fmtAr(loc.lluvia_7d_pasados_mm, 1)} mm</b> · <b>Próx. 7d: +${fmtAr(loc.lluvia_prox_7d_mm, 1)} mm</b></div>
          ${sharedNote}
        </div>
        <div class="w-temp">${fmtAr(loc.current.temperature_2m, 1)}°C<div class="w-meta">ST ${fmtAr(loc.current.apparent_temperature, 1)}°C</div></div>
      </div>`;
      }
    )
    .join("");

  document.getElementById("pumping-detail").innerHTML = `
    <div class="diag-adv ${pump.score >= 70 ? "danger" : ""}">
      <b>Índice de Estrés de Bombeo: ${pump.score}/100 (${pump.nivel})</b><br/>
      • Compuertas: <b>${pump.compuertas_gravedad}</b><br/>
      • Lluvia prevista 7d (Formosa): <b>+${fmtAr(pump.lluvia_7d_formosa_mm, 1)} mm</b> · Pico: <b>${pump.dia_pico_lluvia} (${fmtAr(pump.pico_lluvia_mm, 1)} mm)</b>
    </div>
  `;

  // Region-aware Hydrograph with official INA uncertainty cone
  const isCloReg = currentRegion === "clorinda";
  const hydroTitle = document.getElementById("hydro-title");
  const hydroSub = document.getElementById("hydro-subtitle");
  if (hydroTitle) {
    hydroTitle.textContent = isCloReg
      ? "📈 Hidrograma Puerto Pilcomayo / Clorinda y Cuenca"
      : "📈 Hidrograma y Predicción Acoplada al Clima (INA)";
  }
  if (hydroSub) {
    hydroSub.innerHTML = isCloReg
      ? "Seguimiento en vivo de <b>Puerto Pilcomayo</b> frente a su récord de 1983 (<b>9,22 m</b>) junto con Formosa y Bermejo."
      : "Combina lecturas observadas de <b>PNA/INA</b>, banda de incertidumbre oficial <b>INA (inferior–superior)</b> y escenario acoplado a las <b>lluvias pronosticadas</b> en cuenca.";
  }

  const obs = liveState.ina.observed_formosa.slice(-18);
  const obsPil = (liveState.ina.observed_pilcomayo || []).slice(-18);
  const obsBer = (liveState.ina.observed_bermejo || []).slice(-18);
  const predSeries = liveState.prediction.series || [];
  const dateSet = Array.from(new Set([...obs.map((x) => x.fecha), ...obsPil.map((x) => x.fecha), ...predSeries.map((x) => x.fecha)])).sort();
  const obsMap = Object.fromEntries(obs.map((x) => [x.fecha, x.altura_m]));
  const pilMap = Object.fromEntries(obsPil.map((x) => [x.fecha, x.altura_m]));
  const berMap = Object.fromEntries(obsBer.map((x) => [x.fecha, x.altura_m]));
  const inaInfMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.ina_inferior_m]));
  const inaMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.ina_main_m]));
  const inaSupMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.ina_superior_m]));
  const cliMap = Object.fromEntries(predSeries.map((x) => [x.fecha, x.prediccion_clima_m]));

  const datasets = isCloReg
    ? [
        { label: "Pilcomayo Obs. (Clorinda)", data: dateSet.map((d) => pilMap[d] ?? null), borderColor: "#7c3aed", backgroundColor: "rgba(124,58,237,0.12)", fill: false, borderWidth: 2.8, pointRadius: 3, tension: 0.2 },
        { label: "Formosa Obs.", data: dateSet.map((d) => obsMap[d] ?? null), borderColor: "#0d47a1", borderWidth: 1.8, pointRadius: 2, tension: 0.2 },
        { label: "Bermejo (Aguas Abajo)", data: dateSet.map((d) => berMap[d] ?? null), borderColor: "#0d9488", borderWidth: 1.4, pointRadius: 1.5, tension: 0.2 },
        { label: "Récord 1983 Pilcomayo (9,22)", data: dateSet.map(() => 9.22), borderColor: "#991b1b", borderDash: [3, 2], borderWidth: 1.8, pointRadius: 0 },
      ]
    : [
        { label: "INA Banda Inf.", data: dateSet.map((d) => inaInfMap[d] ?? null), borderColor: "rgba(245,158,11,0.35)", borderWidth: 1, pointRadius: 0, fill: false, tension: 0.2 },
        { label: "INA Banda Inf.–Sup.", data: dateSet.map((d) => inaSupMap[d] ?? null), borderColor: "rgba(245,158,11,0.35)", backgroundColor: "rgba(245,158,11,0.16)", borderWidth: 1, pointRadius: 0, fill: "-1", tension: 0.2 },
        { label: "Formosa Obs.", data: dateSet.map((d) => obsMap[d] ?? null), borderColor: "#0d47a1", borderWidth: 2.4, pointRadius: 2.5, tension: 0.2 },
        { label: "Pilcomayo (Aguas Arriba)", data: dateSet.map((d) => pilMap[d] ?? null), borderColor: "#7c3aed", borderWidth: 1.7, pointRadius: 1.8, tension: 0.2 },
        { label: "Bermejo (Aguas Abajo)", data: dateSet.map((d) => berMap[d] ?? null), borderColor: "#0d9488", borderWidth: 1.5, pointRadius: 1.5, tension: 0.2 },
        { label: "INA Oficial (Fsa)", data: dateSet.map((d) => inaMap[d] ?? null), borderColor: "#f59e0b", borderDash: [5, 4], borderWidth: 2, pointRadius: 2 },
        { label: "Predicción Clima+INA", data: dateSet.map((d) => cliMap[d] ?? null), borderColor: "#dc2626", borderWidth: 2.5, pointRadius: 2.8 },
        { label: "Récord 1983 Fsa (10,73)", data: dateSet.map(() => 10.73), borderColor: "#7f1d1d", borderDash: [2, 2], borderWidth: 1.4, pointRadius: 0 },
      ];

  const allVals = datasets.flatMap((ds) => ds.data).filter((v) => Number.isFinite(v));
  const yMin = allVals.length ? Math.max(2.0, Math.floor((Math.min(...allVals) - 0.5) * 2) / 2) : 6.0;
  const yMax = allVals.length ? Math.ceil((Math.max(...allVals) + 0.5) * 2) / 2 : 11.5;

  if (chartHydro) chartHydro.destroy();
  chartHydro = new Chart(document.getElementById("chart-hydro"), {
    type: "line",
    data: {
      labels: dateSet.map((d) => d.slice(5)),
      datasets,
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            boxWidth: 11,
            font: { size: 9.5 },
            filter: (item) => item.text !== "INA Banda Inf.",
          },
        },
      },
      scales: { y: { min: yMin, max: yMax, title: { display: true, text: "metros", font: { size: 10 } } } },
    },
  });

  // 48h Hourly Storm & Wind Gusts chart + quick summary
  const h48 = liveState.weather_flood.hourly_48h_formosa || [];
  const stormSumEl = document.getElementById("hourly-storm-summary");
  if (stormSumEl && h48.length > 0) {
    const maxRain = h48.reduce((best, cur) => (cur.lluvia_mm > best.lluvia_mm ? cur : best), h48[0]);
    const maxWind = h48.reduce((best, cur) => (cur.rafagas_kmh > best.rafagas_kmh ? cur : best), h48[0]);
    stormSumEl.style.display = "block";
    stormSumEl.innerHTML =
      `<b>Pico lluvia:</b> ${fmtAr(maxRain.lluvia_mm, 1)} mm/h (${maxRain.hora.slice(8, 16).replace("T", " ")}) · ` +
      `<b>Ráfaga máx.:</b> ${fmtAr(maxWind.rafagas_kmh, 1)} km/h (${maxWind.hora.slice(8, 16).replace("T", " ")})`;
  }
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
    pill("INA SAT2 (4h)", up.ina_sat2_4h_formosa && up.ina_sat2_4h_pilcomayo),
    pill("INA Obs", up.ina_observed),
    pill("INA Prono", up.ina_forecast_cal312),
    pill(wProv, up.open_meteo_weather),
    pill("GloFAS", up.copernicus_glofas),
    pill("Sentinel-1C", up.sentinel1_stac),
  ].join("");

  const cal = aud.calibration[currentRegion];
  if (cal) {
    document.getElementById("audit-cal-summary").innerHTML =
      `<b>Región ${currentRegion.toUpperCase()}</b> (${cal.n_benchmarks} PF IGN Alta Precisión · cero = ${fmtAr(cal.cero_escala_ign_m, 1)} m IGN): ` +
      `<b>RMSE = ${fmtAr(cal.rmse_m, 3)} m</b> · <b>MAE = ${fmtAr(cal.mae_m, 3)} m</b> · <b>MAD = ${fmtAr(cal.mad_m, 3)} m</b> · Agua SAR 24/12: <b>${fmtAr(cal.sar_water_24dic_km2)} km²</b> (+${fmtAr(cal.sar_new_flood_km2)} km² en 5d).`;
    document.querySelector("#audit-bm-table tbody").innerHTML = cal.benchmarks
      .map(
        (b) => `<tr>
          <td><b>${b.nomenclatura}</b></td>
          <td>${fmtAr(b.cota_ign_oficial, 3)} m</td>
          <td>${fmtAr(b.modelo_calibrado_ign)} m</td>
          <td style="color:${Math.abs(b.residual_m) < 0.5 ? "#15803d" : "#d97706"};font-weight:700">${fmtSignedAr(b.residual_m, 3)} m</td>
        </tr>`
      )
      .join("");
  }

  const s1 = aud.sentinel1 || liveState?.sentinel1;
  if (s1) {
    const seenDates = new Set();
    const dedupScenes = (s1.recent_scenes || []).filter((x) => {
      const k = (x.datetime || "").slice(0, 16);
      if (!k || seenDates.has(k)) return false;
      seenDates.add(k);
      return true;
    });
    const scenesHtml = dedupScenes
      .slice(0, 4)
      .map((x) => `<li><code>${escapeHtml((x.datetime || "").slice(0, 16).replace("T", " "))} UTC</code></li>`)
      .join("");
    const freshBadge = s1.new_scene_available
      ? `<span class="pill-warn" style="margin-left:6px;">🆕 Nueva pasada STAC: ${escapeHtml((s1.latest_stac_date || "").slice(0, 10))}</span>`
      : `<span class="pill-ok" style="margin-left:6px;">✅ Capa al día</span>`;
    document.getElementById("s1-freshness").innerHTML =
      `<b>Sentinel-1C STAC (${s1.live ? "En vivo" : "Caché"}):</b> Capa radar activa <code>${escapeHtml((s1.overlay_date || "2026-12-24T09:20:00Z").slice(0, 16).replace("T", " "))} UTC</code>${freshBadge}` +
      `<br/><span style="font-size:11px;color:#475569;">Pasadas únicas detectadas (${dedupScenes.length}):</span>` +
      `<ul style="margin:3px 0 0 16px;padding:0;">${scenesHtml}</ul>`;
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

async function inspectCoordinate(lat, lon, pan = true, silent = false) {
  if (pan) map.flyTo([lat, lon], Math.max(map.getZoom(), 14), { duration: 0.7 });
  if (!silent) {
    if (queryMarker) map.removeLayer(queryMarker);
    queryMarker = L.marker([lat, lon]).addTo(map);
  }

  const simActive = document.getElementById("chk-sim-layer").checked;
  const simLvl = parseFloat(document.getElementById("sim-slider").value);
  const url = simActive ? `/api/point?lat=${lat}&lon=${lon}&level=${simLvl}` : `/api/point?lat=${lat}&lon=${lon}`;
  const box = document.getElementById("point-result");
  let d;
  try {
    d = await fetch(url).then((r) => r.json());
  } catch {
    if (!silent) box.innerHTML = `<div class="diag-adv danger">⚠️ Error de conexión consultando la cota. Intentá nuevamente.</div>`;
    return;
  }

  if (!d.in_bounds) {
    if (!silent) box.innerHTML = `<div class="diag-adv danger">⚠️ ${escapeHtml(d.error)}</div>`;
    return;
  }

  // Auto-switch region if user searched a point in the other region!
  if (!silent && d.region && d.region !== currentRegion) {
    await switchRegion(d.region, false);
  }

  const mNow = d.margenes_m.vs_actual_pna;
  const m1983 = d.margenes_m.vs_record_1983;
  const mPeak = d.margenes_m.vs_pronostico_pico;
  const advClass = d.clasificacion.nivel_riesgo >= 4 ? "danger" : d.clasificacion.nivel_riesgo <= 1 ? "safe" : "";
  const barrioTxt = d.barrio_renabap_actual
    ? `<b>RENABAP:</b> ${escapeHtml(d.barrio_renabap_actual.nombre)} (${d.barrio_renabap_actual.familias} fam · ${d.barrio_renabap_actual.pct_lt_actual}% &lt; HOY)`
    : d.barrio_renabap_cercano
    ? `<b>Barrio más cercano:</b> ${escapeHtml(d.barrio_renabap_cercano.nombre)} (a ${d.barrio_renabap_cercano.distancia_km} km)`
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
  if (!silent) {
    lastSafeRouteSummary = null;
    safeRouteGroup.clearLayers();
  }
  if (!silent && typeof window.gtag === "function") {
    window.gtag("event", "check_coordinate", { region: d.region, risk_level: d.clasificacion.nivel_riesgo });
  }

  const metaReg = regionsMeta?.[d.region] || regionsMeta?.[currentRegion];
  const defenseM = Number(metaReg?.defensa_m ?? 11.7);
  const scenarioRows = [
    { lbl: "HOY", margin: mNow },
    { lbl: "Pico Clima", margin: mPeak },
    { lbl: "Récord 1983", margin: m1983 },
    { lbl: `Def. ${fmtAr(defenseM, 1)}`, margin: d.cota_escala_m - defenseM },
  ];
  const scenarioBarsHtml = scenarioRows
    .map((sc) => {
      const mVal = Number(sc.margin);
      const pct = Math.max(8, Math.min(100, Math.round(50 + mVal * 18)));
      const col = mVal < 0 ? "#dc2626" : mVal < 0.35 ? "#d97706" : "#16a34a";
      return `<div class="sc-row">
        <span class="sc-lbl">${escapeHtml(sc.lbl)}</span>
        <div class="sc-track"><div class="sc-fill" style="width:${pct}%;background:${col};"></div></div>
        <span class="sc-val" style="color:${col};">${fmtSignedAr(mVal)} m</span>
      </div>`;
    })
    .join("");

  box.innerHTML = `
    <span class="diag-badge" style="background:${escapeHtml(d.clasificacion.color)}">${escapeHtml(d.clasificacion.etiqueta)}</span>
    <div class="hint" style="margin-bottom:4px;"><b>Coords:</b> <code>${d.lat}, ${d.lon}</code> · ±${fmtAr(d.incertidumbre_mad_m, 3)} m MAD vs IGN</div>
    <div class="diag-grid">
      <div class="diag-metric"><span>Cota Escala Local</span><strong>${fmtAr(d.cota_escala_m)} m</strong></div>
      <div class="diag-metric"><span>Cota Absoluta IGN</span><strong>${fmtAr(d.cota_ign_m)} msnm</strong></div>
      <div class="diag-metric"><span>Margen vs ${simActive ? "Simulado" : "HOY"}</span><strong class="${mNow >= 0 ? "margin-pos" : "margin-neg"}">${fmtSignedAr(mNow)} m</strong></div>
      <div class="diag-metric"><span>Margen vs Récord 1983</span><strong class="${m1983 >= 0 ? "margin-pos" : "margin-neg"}">${fmtSignedAr(m1983)} m</strong></div>
    </div>
    <div class="scenario-bars" aria-label="Comparativa de escenarios vs cota del punto">${scenarioBarsHtml}</div>
    <div class="hint">
      • <b>Margen vs Pico Clima+INA:</b> <b class="${mPeak >= 0 ? "margin-pos" : "margin-neg"}">${fmtSignedAr(mPeak)} m</b><br/>
      • <b>Radar Sentinel-1C (24/12):</b> ${d.sentinel1_sar.agua_24dic_en_punto ? "🌊 <b>AGUA DETECTADA EN EL PUNTO</b>" : `Seco en punto (${fmtAr(d.sentinel1_sar.agua_24dic_entorno_150m_pct, 1)}% agua en 150 m)`}<br/>
      • <b>PF IGN más cercano:</b> ${d.punto_fijo_ign_cercano ? `${escapeHtml(d.punto_fijo_ign_cercano.nomenclatura)} (${fmtAr(d.punto_fijo_ign_cercano.cota_escala)} m, a ${fmtAr(d.punto_fijo_ign_cercano.distancia_km)} km)` : "N/D"}<br/>
      ${barrioTxt ? `• ${barrioTxt}` : ""}
    </div>
    <div class="diag-adv ${advClass}">${escapeHtml(d.aviso_hidraulico)}</div>
    <div class="share-row">
      <button class="btn-primary" style="flex:1;font-size:11.5px;padding:7px 8px;" onclick="findNearestSafe(${d.lat}, ${d.lon})">🧭 Ruta Segura Vial</button>
      <button class="btn-secondary" style="flex:0.85;font-size:11.5px;padding:7px 8px;" onclick="printPointCertificate()">🖨️ Ficha PDF</button>
    </div>
    <div class="share-row">
      <a class="btn-wa" href="https://wa.me/?text=${waMsg}" target="_blank" rel="noopener"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2c-5.5 0-9.96 4.46-9.96 9.96 0 1.76.46 3.47 1.33 4.98L2 22l5.2-1.36a9.92 9.92 0 0 0 4.84 1.24c5.5 0 9.96-4.46 9.96-9.96S17.54 2 12.04 2zm5.8 14.12c-.24.68-1.42 1.3-1.95 1.37-.5.07-1.13.1-1.83-.12-.43-.14-.98-.32-1.69-.63-2.98-1.29-4.92-4.3-5.07-4.5-.15-.2-1.2-1.6-1.2-3.05 0-1.45.76-2.16 1.03-2.46.27-.3.59-.37.78-.37h.56c.18 0 .42-.07.66.5.24.58.82 2 .89 2.15.07.15.12.33.02.53-.1.2-.15.32-.3.5-.15.17-.31.39-.44.52-.15.15-.3.31-.13.6.17.3.76 1.26 1.64 2.04 1.13 1.01 2.08 1.32 2.38 1.47.3.15.47.13.65-.08.17-.2.74-.86.94-1.15.2-.3.4-.25.67-.15.27.1 1.73.82 2.03.97.3.15.5.22.57.34.07.13.07.72-.17 1.4z"/></svg>WhatsApp</a>
      <button class="btn-secondary" style="flex:0.8" onclick="copyText('${shareUrl}', this)">🔗 Copiar Link</button>
    </div>
    <div id="safe-result-box"></div>
  `;

  // Clean anchored mobile bar (avoids clipped Leaflet popup on narrow screens)
  const mpb = document.getElementById("mobile-point-bar");
  if (mpb) {
    mpb.style.display = "";
    mpb.style.borderLeftColor = d.clasificacion.color;
    mpb.innerHTML = `
      <div class="mpb-info">
        <div class="mpb-title">${fmtAr(d.cota_escala_m)} m <span style="color:${mNow >= 0 ? "#15803d" : "#b91c1c"}">(${fmtSignedAr(mNow)} m)</span></div>
        <div class="mpb-sub">${escapeHtml(d.barrio_renabap_actual?.nombre || d.clasificacion.etiqueta)}</div>
      </div>
      <button class="mpb-btn" onclick="openMobileDiagnostic()">Ver diagnóstico →</button>
    `;
  }

  if (queryMarker) {
    queryMarker.bindPopup(
      `<b>Cota: ${fmtAr(d.cota_escala_m)} m</b> (${fmtAr(d.cota_ign_m)} m IGN)<br/>` +
      `Margen: <b style="color:${mNow >= 0 ? "#15803d" : "#b91c1c"}">${fmtSignedAr(mNow)} m</b><br/>${escapeHtml(d.clasificacion.etiqueta)}` +
      `<br/><button class="btn-mini" style="margin-top:6px;width:100%;background:#0284c7;color:#fff;border:none;padding:6px;" onclick="openMobileDiagnostic()">📊 Ver Diagnóstico y Ruta Segura →</button>`,
      { className: "ahf-query-popup", maxWidth: 270, autoPanPaddingTopLeft: [20, 68], autoPanPaddingBottomRight: [20, 60] }
    );
    if (!silent) queryMarker.openPopup();
  }
}

window.findNearestSafe = async (lat, lon) => {
  if (typeof window.gtag === "function") {
    window.gtag("event", "find_nearest_safe", { region: currentRegion });
  }
  const box = document.getElementById("safe-result-box");
  if (box) box.innerHTML = `<div class="hint" style="margin-top:6px;">Calculando ruta vial más segura (evitando calles anegadas y cortes)...</div>`;

  // Pass active road-cut reports so the router flags segments passing near them
  const avoidPts = currentReports
    .filter((r) => r.status !== "resolved" && (r.categoria === "corte_camino" || r.categoria === "filtracion_defensa"))
    .slice(0, 12)
    .map((r) => `${r.lat.toFixed(5)},${r.lon.toFixed(5)}`)
    .join(";");

  const qs = `lat=${lat}&lon=${lon}${avoidPts ? `&avoid=${encodeURIComponent(avoidPts)}` : ""}`;
  let s;
  try {
    s = await fetch(`/api/safe-route?${qs}`).then((r) => r.json());
  } catch {
    if (box) box.innerHTML = `<div class="diag-adv danger">No se pudo calcular la ruta vial en este momento.</div>`;
    return;
  }

  if (!s.found) {
    box.innerHTML = `<div class="diag-adv danger">${escapeHtml(s.error)}</div>`;
    return;
  }

  const sp = s.safe_point;
  const rr = s.road_route || { available: false, segments: [] };
  safeRouteGroup.clearLayers();

  const boundsPts = [[lat, lon], [sp.lat, sp.lon]];
  if (rr.available && Array.isArray(rr.segments) && rr.segments.length > 0) {
    const colorMap = { safe: "#16a34a", flooded: "#dc2626", cut_warning: "#ea580c" };
    rr.segments.forEach((seg) => {
      if (!Array.isArray(seg.coords) || seg.coords.length < 2) return;
      const col = colorMap[seg.status] || "#16a34a";
      L.polyline(seg.coords, {
        color: col,
        weight: seg.status === "safe" ? 5 : 6,
        opacity: 0.92,
        dashArray: seg.status === "flooded" ? "7,5" : seg.status === "cut_warning" ? "4,6" : null,
      }).addTo(safeRouteGroup);
      seg.coords.forEach((c) => boundsPts.push(c));
    });
  } else {
    L.polyline([[lat, lon], [sp.lat, sp.lon]], { color: "#15803d", weight: 4, dashArray: "8,6" }).addTo(safeRouteGroup);
  }

  L.circleMarker([sp.lat, sp.lon], { radius: 8, fillColor: "#22c55e", color: "#052e16", weight: 2, fillOpacity: 1 })
    .bindPopup(`<b>✅ Zona Alta Segura Más Cercana</b><br/>Cota: <b>${sp.cota_escala_m} m</b> (${sp.cota_ign_m} m IGN)<br/>${rr.available ? `Ruta vial: ${rr.distance_km} km (~${rr.driving_min} min en auto)` : `Distancia lineal: ${sp.distancia_km} km (${sp.rumbo})`}`)
    .addTo(safeRouteGroup)
    .openPopup();
  map.fitBounds(boundsPts, { padding: [50, 50], maxZoom: 15 });

  const roadInfo = rr.available
    ? `• <b>Ruta vial (OSRM):</b> ${rr.distance_km} km (~${rr.driving_min} min auto) · ${rr.flooded_pct}% bajo cota actual${rr.near_cut_reports ? ` · <b>${rr.near_cut_reports} corte(s) cercano(s)</b>` : ""}<br/>` +
      `<div class="route-legend"><span><i class="route-dot" style="background:#16a34a"></i>Tramo alto/seco</span><span><i class="route-dot" style="background:#dc2626"></i>Bajo nivel río</span><span><i class="route-dot" style="background:#ea580c"></i>Cerca de corte</span></div>` +
      (rr.warning ? `<div style="color:#9a3412;font-weight:700;margin:3px 0;">${escapeHtml(rr.warning)}</div>` : "")
    : `• <b>Distancia lineal:</b> ${sp.distancia_km} km hacia el ${escapeHtml(sp.rumbo)} (~${sp.caminando_min} min a pie)<br/>`;

  lastSafeRouteSummary = {
    originLat: lat,
    originLon: lon,
    destText: `${sp.lat}, ${sp.lon} (cota ${sp.cota_escala_m} m)`,
    routeText: rr.available
      ? `Ruta vial OSRM: ${rr.distance_km} km (~${rr.driving_min} min) · ${rr.flooded_pct}% bajo cota${rr.near_cut_reports ? ` · ${rr.near_cut_reports} corte(s) cercano(s)` : ""}`
      : `Distancia lineal: ${sp.distancia_km} km (${sp.rumbo}, ~${sp.caminando_min} min a pie)`,
  };

  box.innerHTML = `
    <div class="safe-box">
      <b>${s.already_safe ? "✅ Tu punto ya está sobre cota segura" : "🧭 Zona Alta Segura Más Cercana"} (&ge; ${sp.umbral_seguridad_m} m):</b><br/>
      • Destino: <code>${sp.lat}, ${sp.lon}</code> · Cota <b>${sp.cota_escala_m} m</b> (${sp.cota_ign_m} m IGN)<br/>
      ${roadInfo}
      ${s.nearest_hospital ? `• 🏥 Salud más cercano: <b>${escapeHtml(s.nearest_hospital.nombre)}</b> (${s.nearest_hospital.distancia_km} km)<br/>` : ""}
      ${s.nearest_acopio ? `• 📦 Acopio más cercano: <b>${escapeHtml(s.nearest_acopio.nombre)}</b> (${s.nearest_acopio.distancia_km} km)<br/>` : ""}
      <a class="btn-wa" style="display:block;margin-top:6px;background:#0284c7;" href="${sp.gmaps_url}" target="_blank" rel="noopener">🗺️ Abrir Ruta en Google Maps</a>
    </div>
  `;
};

window.printPointCertificate = () => {
  if (!lastPointData || !lastPointData.in_bounds) return;
  const d = lastPointData;
  const safeRow =
    lastSafeRouteSummary && lastSafeRouteSummary.originLat === d.lat && lastSafeRouteSummary.originLon === d.lon
      ? `<tr><th>Zona alta segura calculada</th><td>${escapeHtml(lastSafeRouteSummary.destText)} · ${escapeHtml(lastSafeRouteSummary.routeText)}</td></tr>`
      : "";
  const w = window.open("", "_blank", "width=760,height=860");
  if (!w) {
    const status = document.getElementById("safe-result-box");
    if (status) {
      status.innerHTML = `<div class="diag-adv danger" style="margin-top:6px;">Tu navegador bloqueó la ventana de impresión. Habilitá ventanas emergentes para generar la Ficha PDF.</div>`;
    }
    return;
  }
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"/><title>Ficha Técnica Altimétrica — Alerta Hídrica Formosa</title>
    <style>body{font-family:Segoe UI,Arial,sans-serif;padding:28px;color:#0f172a;max-width:700px;margin:auto;}
    h1{font-size:19px;margin:0;color:#0b1324;border-bottom:3px solid #dc2626;padding-bottom:8px;}
    table{width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;}
    th,td{border:1px solid #cbd5e1;padding:7px 9px;text-align:left;} th{background:#f1f5f9;}
    .badge{display:inline-block;padding:5px 10px;border-radius:6px;color:#fff;font-weight:700;background:${escapeHtml(d.clasificacion.color)};margin:10px 0;}
    .foot{font-size:11px;color:#475569;margin-top:18px;border-top:1px solid #cbd5e1;padding-top:10px;}</style></head><body>
    <h1>FICHA TÉCNICA ALTIMÉTRICA Y DE RIESGO HÍDRICO — FORMOSA</h1>
    <p><b>Fecha de emisión:</b> ${escapeHtml(liveState?.updated_at_art || new Date().toLocaleString("es-AR"))} · <b>Región:</b> ${escapeHtml(d.region_nombre)}</p>
    <div class="badge">${escapeHtml(d.clasificacion.etiqueta)}</div>
    <table>
      <tr><th>Coordenadas WGS84</th><td>${escapeHtml(d.lat)}, ${escapeHtml(d.lon)}</td></tr>
      <tr><th>Cota calibrada (escala hidrométrica local)</th><td><b>${Number(d.cota_escala_m).toFixed(2)} m</b> (±${escapeHtml(d.incertidumbre_mad_m)} m MAD vs PF IGN)</td></tr>
      <tr><th>Cota absoluta ortométrica (IGN SRVN16)</th><td><b>${Number(d.cota_ign_m).toFixed(2)} msnm</b></td></tr>
      <tr><th>Entorno inmediato (radio 150 m)</th><td>Mín: ${escapeHtml(d.entorno_150m.min_m)} m · Mediana: ${escapeHtml(d.entorno_150m.med_m)} m · Máx: ${escapeHtml(d.entorno_150m.max_m)} m</td></tr>
      <tr><th>Margen frente al nivel actual del río</th><td><b>${d.margenes_m.vs_actual_pna >= 0 ? "+" : ""}${Number(d.margenes_m.vs_actual_pna).toFixed(2)} m</b></td></tr>
      <tr><th>Margen frente al récord histórico 1983</th><td>${d.margenes_m.vs_record_1983 >= 0 ? "+" : ""}${Number(d.margenes_m.vs_record_1983).toFixed(2)} m</td></tr>
      <tr><th>Margen frente al pico pronosticado (INA + Clima)</th><td>${d.margenes_m.vs_pronostico_pico >= 0 ? "+" : ""}${Number(d.margenes_m.vs_pronostico_pico).toFixed(2)} m</td></tr>
      <tr><th>Detección Radar ESA Sentinel-1C (24/12/2026)</th><td>${d.sentinel1_sar.agua_24dic_en_punto ? "Agua superficial detectada en el punto" : `Seco en punto (${escapeHtml(d.sentinel1_sar.agua_24dic_entorno_150m_pct)}% agua en 150 m)`}</td></tr>
      <tr><th>Punto Fijo IGN Alta Precisión de referencia</th><td>${d.punto_fijo_ign_cercano ? `${escapeHtml(d.punto_fijo_ign_cercano.nomenclatura)} (${escapeHtml(d.punto_fijo_ign_cercano.cota_ign)} m IGN, a ${escapeHtml(d.punto_fijo_ign_cercano.distancia_km)} km)` : "N/D"}</td></tr>
      ${safeRow}
      <tr><th>Aviso hidráulico</th><td>${escapeHtml(d.aviso_hidraulico)}</td></tr>
    </table>
    <div class="foot"><b>Metodología:</b> Copernicus DEM GLO-30 filtrado a terreno desnudo y calibrado con Puntos Fijos IGN de Alta Precisión + ESA Sentinel-1C RTC 10 m + telemetría oficial PNA/INA.<br/>
    <b>Plataforma:</b> Alerta Hídrica Formosa v3.4 — Gabriel Oscar Casco (Investigador Independiente, Formosa, Argentina). Documento informativo orientativo; no reemplaza mensura profesional ni directivas de Defensa Civil (103).</div>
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

// Citizen Field Reports (Firestore persistent + server fallback)
function matchesReportFilter(r) {
  if (reportFilter === "active") return r.status !== "resolved";
  if (reportFilter === "cuts") return r.status !== "resolved" && (r.categoria === "corte_camino" || r.categoria === "filtracion_defensa");
  if (reportFilter === "verified") return Boolean(r.verificadoOficial);
  if (reportFilter === "resolved") return r.status === "resolved";
  return true;
}

function renderCitizenReports(list) {
  currentReports = list || [];
  lyrReports.clearLayers();
  const box = document.getElementById("reports-list");
  const fb = window.firebaseBridge;
  const user = fb?.getUser?.() || null;
  const isAdmin = Boolean(fb?.isAdmin?.());

  if (currentReports.length === 0) {
    box.innerHTML = `<div class="hint" style="padding:6px 0;">Aún no hay reportes vecinales. Marcá un punto en el mapa y publicá si ves calles anegadas o necesidades.</div>`;
    return;
  }

  const filtered = currentReports.filter(matchesReportFilter);
  if (filtered.length === 0) {
    box.innerHTML = `<div class="hint" style="padding:6px 0;">No hay reportes para el filtro seleccionado.</div>`;
  } else {
    box.innerHTML = filtered
      .map((r) => {
        const photoSrc = getSafePhotoSrc(r.photoDataUrl);
        const isResolved = r.status === "resolved";
        const urg = r.urgency || "media";
        const isOwner = Boolean(user && r.authorId && user.uid === r.authorId);
        const isFirestore = r.source === "firestore";
        const canVote = isFirestore && !isResolved && Boolean(user);
        const confirmVoted = r.userVote === "confirm";
        const clearVoted = r.userVote === "clear";
        const safeId = escapeHtml(r.id || "");
        return `
        <div class="rep-item ${isResolved ? "rep-resolved" : ""}">
          <div class="rep-head clickable-row" onclick="map.flyTo([${Number(r.lat)},${Number(r.lon)}],15)">
            <b>${escapeHtml(r.categoria_label || r.categoria)}</b>
            <span class="urg-badge urg-${escapeHtml(urg)}">${isResolved ? "✅ Resuelto" : escapeHtml(urg)}</span>
          </div>
          <div class="clickable-row" onclick="map.flyTo([${Number(r.lat)},${Number(r.lon)}],15)">
            <b>${escapeHtml(r.barrio)}</b> <span style="color:#64748b">(${escapeHtml(r.created_art || "")}${r.authorName ? ` · ${escapeHtml(r.authorName)}` : ""})</span><br/>
            ${escapeHtml(r.descripcion)}${r.contacto ? `<br/><i>Contacto: ${escapeHtml(r.contacto)}</i>` : ""}
          </div>
          ${photoSrc ? `<img class="rep-thumb" src="${photoSrc}" alt="Foto del reporte" loading="lazy" />` : ""}
          ${isFirestore ? `
          <div class="rep-actions">
            <button class="vote-btn ${confirmVoted ? "voted" : ""}" ${!canVote || Boolean(r.userVote) ? "disabled" : ""} onclick="voteReport('${safeId}','confirm')">👍 Sigue así (${Number(r.confirmCount || 0)})</button>
            <button class="vote-btn ${clearVoted ? "voted" : ""}" ${!canVote || Boolean(r.userVote) ? "disabled" : ""} onclick="voteReport('${safeId}','clear')">🧹 Despejado (${Number(r.clearCount || 0)})</button>
            ${isAdmin ? `<button class="vote-btn" onclick="verifyCitizenReport('${safeId}', ${r.verificadoOficial ? "false" : "true"})">${r.verificadoOficial ? "Quitar verif." : "🛡️ Verificar"}</button>` : ""}
            ${(isOwner || isAdmin) && !isResolved ? `<button class="vote-btn" onclick="markReportResolved('${safeId}')">✅ Resolver</button>` : ""}
            ${isOwner || isAdmin ? `<button class="vote-btn" style="color:#b91c1c;" onclick="deleteCitizenReport('${safeId}')">🗑️</button>` : ""}
          </div>` : `<div style="font-size:10px;color:#92400e;">⚠️ Reporte vecinal (respaldo local no verificado)</div>`}
          ${r.verificadoOficial ? `<div style="font-size:10px;color:#15803d;font-weight:700;margin-top:3px;">🛡️ Verificado por administración</div>` : isFirestore ? `<div style="font-size:9.8px;color:#92400e;margin-top:3px;">⚠️ Reporte ciudadano pendiente de verificación oficial</div>` : ""}
        </div>`;
      })
      .join("");
  }

  filtered.forEach((r) => {
    if (r.status === "resolved" && reportFilter !== "resolved") return;
    const bg = r.status === "resolved" ? "#16a34a" : r.urgency === "critica" ? "#dc2626" : r.urgency === "alta" ? "#ea580c" : "#f59e0b";
    L.marker([Number(r.lat), Number(r.lon)], {
      icon: L.divIcon({
        className: "rep-pin",
        html: `<div style="background:${bg};color:#fff;border:2px solid #fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.4);">${r.verificadoOficial ? "🛡️" : "📢"}</div>`,
        iconSize: [22, 22], iconAnchor: [11, 11],
      }),
    }).bindPopup(`<b>${escapeHtml(r.categoria_label || r.categoria)}</b><br/><b>${escapeHtml(r.barrio)}</b> (${escapeHtml(r.created_art || "")})<br/>${escapeHtml(r.descripcion)}<br/><small>Urgencia: ${escapeHtml(r.urgency || "media")}${r.verificadoOficial ? " · Verificado" : ""}</small>`).addTo(lyrReports);
  });
}

async function loadCitizenReports() {
  const fb = window.firebaseBridge;
  if (fb?.isReady?.()) {
    const fsReports = await fb.listReports();
    if (Array.isArray(fsReports)) {
      renderCitizenReports(fsReports);
      return;
    }
  }
  try {
    const data = await fetch("/api/reports").then((r) => r.json());
    renderCitizenReports((data.reports || []).map((r) => ({ ...r, source: "local" })));
  } catch {
    renderCitizenReports([]);
  }
}

window.voteReport = async (id, vote) => {
  const fb = window.firebaseBridge;
  if (!fb?.getUser?.()) return;
  try {
    await fb.voteOnReport(id, vote);
    await loadCitizenReports();
  } catch (err) {
    document.getElementById("rep-status").textContent = `❌ ${err.message || "No se pudo registrar el voto."}`;
  }
};

window.markReportResolved = async (id) => {
  try {
    await window.firebaseBridge.resolveReport(id);
    await loadCitizenReports();
  } catch (err) {
    document.getElementById("rep-status").textContent = `❌ ${err.message || "No se pudo resolver el reporte."}`;
  }
};

window.verifyCitizenReport = async (id, verified) => {
  try {
    await window.firebaseBridge.verifyReport(id, Boolean(verified));
    await loadCitizenReports();
  } catch (err) {
    document.getElementById("rep-status").textContent = `❌ ${err.message || "No se pudo actualizar la verificación."}`;
  }
};

window.deleteCitizenReport = async (id) => {
  try {
    await window.firebaseBridge.removeReport(id);
    await loadCitizenReports();
  } catch (err) {
    document.getElementById("rep-status").textContent = `❌ ${err.message || "No se pudo eliminar el reporte."}`;
  }
};

async function handleReportPhotoChange(ev) {
  const file = ev.target.files?.[0];
  const nameEl = document.getElementById("rep-photo-name");
  const prevEl = document.getElementById("rep-photo-preview");
  pendingPhotoDataUrl = "";
  pendingPhotoMime = "";
  if (!file) {
    nameEl.textContent = "Sin foto";
    prevEl.style.display = "none";
    return;
  }
  nameEl.textContent = "Comprimiendo...";
  try {
    const dataUrl = await window.firebaseBridge.compressImageToDataUrl(file);
    pendingPhotoDataUrl = dataUrl;
    pendingPhotoMime = "image/jpeg";
    nameEl.textContent = `${Math.round((dataUrl.length * 0.75) / 1024)} KB lista`;
    prevEl.src = dataUrl;
    prevEl.style.display = "block";
  } catch (err) {
    nameEl.textContent = err.message || "Error con foto";
    prevEl.style.display = "none";
  }
}

async function classifyReportWithAI() {
  const desc = document.getElementById("rep-desc").value.trim();
  const barrio = document.getElementById("rep-barrio").value.trim();
  const statusEl = document.getElementById("rep-status");
  if (desc.length < 6) {
    statusEl.textContent = "Escribí primero una breve descripción (mín. 6 caracteres).";
    return;
  }
  const btn = document.getElementById("btn-ai-classify");
  btn.textContent = "⏳...";
  try {
    const body = { descripcion: desc, barrio };
    if (pendingPhotoDataUrl.startsWith("data:image/")) {
      body.photoBase64 = pendingPhotoDataUrl.split(",")[1];
      body.photoMimeType = pendingPhotoMime || "image/jpeg";
    }
    const res = await fetch("/api/reports/classify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || "Error clasificando reporte");
    document.getElementById("rep-cat").value = j.categoria;
    document.getElementById("rep-urgency").value = j.urgency;
    statusEl.textContent = `✨ Sugerencia IA: ${j.resumen} · ${j.recomendacion}`;
  } catch (err) {
    statusEl.textContent = `⚠️ ${err.message || "No se pudo sugerir categoría ahora."}`;
  } finally {
    btn.textContent = "✨ Sugerir con IA";
  }
}

async function submitCitizenReport() {
  const statusEl = document.getElementById("rep-status");
  const pt = lastPointData?.in_bounds ? lastPointData : { lat: map.getCenter().lat, lon: map.getCenter().lng, region: currentRegion };
  const payload = {
    lat: pt.lat,
    lon: pt.lon,
    region: pt.region || currentRegion,
    categoria: document.getElementById("rep-cat").value,
    barrio: document.getElementById("rep-barrio").value,
    descripcion: document.getElementById("rep-desc").value,
    contacto: document.getElementById("rep-contact").value,
    urgency: document.getElementById("rep-urgency").value,
    photoDataUrl: pendingPhotoDataUrl,
  };

  const fb = window.firebaseBridge;
  if (fb?.isReady?.() && fb.getUser?.()) {
    statusEl.textContent = "Publicando reporte en la nube...";
    try {
      await fb.createReport(payload);
      statusEl.textContent = "✅ Reporte publicado y visible para toda la comunidad.";
      document.getElementById("rep-barrio").value = "";
      document.getElementById("rep-desc").value = "";
      document.getElementById("rep-contact").value = "";
      document.getElementById("rep-photo").value = "";
      document.getElementById("rep-photo-name").textContent = "Sin foto";
      document.getElementById("rep-photo-preview").style.display = "none";
      pendingPhotoDataUrl = "";
      pendingPhotoMime = "";
      await loadCitizenReports();
    } catch (err) {
      statusEl.textContent = `❌ ${err.message || "No se pudo publicar el reporte."}`;
    }
    return;
  }

  statusEl.textContent = "Enviando reporte local...";
  const r = await fetch("/api/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const j = await r.json();
  if (!r.ok) {
    statusEl.textContent = `❌ ${j.detail || "Revisá los campos."}`;
    return;
  }
  statusEl.textContent = "✅ Reporte enviado (iniciá sesión con Google para adjuntar fotos y guardar en la nube).";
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
    const g = await fetch(`/api/geocode?q=${encodeURIComponent(raw)}`).then((r) => r.json());
    if (g && g.found) {
      await inspectCoordinate(g.lat, g.lon, true);
      return;
    }
    const q = encodeURIComponent(`${raw}, Formosa, Argentina`);
    const arr = await fetch(`https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=1&countrycodes=ar`).then((r) => r.json());
    if (arr && arr.length > 0) await inspectCoordinate(parseFloat(arr[0].lat), parseFloat(arr[0].lon), true);
    else document.getElementById("point-result").innerHTML = `<div class="diag-adv danger">No se encontró «${escapeHtml(raw)}». Probá con coordenadas decimales como <code>-26.2525, -58.2550</code>.</div>`;
  } catch {
    document.getElementById("point-result").innerHTML = `<div class="diag-adv danger">Error buscando dirección. Tocá el mapa o pegá latitud y longitud.</div>`;
  }
}

let simDebounce = null;
function updateFloodSimulator(val, labelOverride = "") {
  const lvl = parseFloat(val);
  document.getElementById("sim-level-val").textContent = `${lvl.toFixed(2).replace(".", ",")} m`;
  if (labelOverride) {
    document.getElementById("sim-timeline-label").textContent = labelOverride;
  }
  const chk = document.getElementById("chk-sim-layer");
  if (!chk.checked) {
    chk.checked = true;
    if (lyrFloodSim) lyrFloodSim.addTo(map);
  }
  clearTimeout(simDebounce);
  simDebounce = setTimeout(async () => {
    if (lyrFloodSim) lyrFloodSim.setUrl(`/api/overlay/flood.png?region=${currentRegion}&level=${lvl.toFixed(2)}&mode=${simMode}`);
    if (lyrUncertainty) lyrUncertainty.setUrl(`/api/overlay/uncertainty.png?region=${currentRegion}&level=${lvl.toFixed(2)}`);
    try {
      const st = await fetch(`/api/flood-stats?region=${currentRegion}&level=${lvl.toFixed(2)}&mode=${simMode}`).then((r) => r.json());
      document.getElementById("sim-stats").innerHTML =
        st.mode === "connected"
          ? `A <b>${st.level_m.toFixed(2).replace(".", ",")} m (Conectado al Río)</b>: <b>${st.area_below_km2} km²</b> (${st.pct_domain}%) conectados al cauce + <b style="color:#6d28d9">${st.area_isolated_km2} km²</b> (${st.pct_isolated}%) en bolsones bajos protegidos (violeta: riesgo pluvial/bombeo).`
          : `A <b>${st.level_m.toFixed(2).replace(".", ",")} m (Falla Defensa / Cota Pura)</b>: <b>${st.area_below_km2} km²</b> (${st.pct_domain}%) totales bajo esta cota.`;
    } catch {}
  }, 110);
}

// Flood Evolution Timeline Animator (observed -> HOY -> forecast -> 1983)
function rebuildTimelineSteps() {
  if (!liveState || !regionsMeta) return;
  const meta = regionsMeta[currentRegion];
  const isClo = currentRegion === "clorinda";
  const obsRaw = isClo ? liveState.ina?.observed_pilcomayo || [] : liveState.ina?.observed_formosa || [];
  const steps = [];
  obsRaw.slice(-6).forEach((o) => {
    steps.push({ label: `Obs ${o.fecha.slice(5)}`, level: Number(o.altura_m) });
  });
  const liveLvl = liveState.live_levels_by_region[currentRegion];
  steps.push({ label: `HOY ${liveLvl.toFixed(2)} m`, level: liveLvl });

  if (!isClo) {
    (liveState.prediction?.series || []).slice(0, 6).forEach((p) => {
      steps.push({ label: `Prono ${p.fecha.slice(5)}`, level: Number(p.prediccion_clima_m) });
    });
  } else {
    const peak = liveState.forecast_peaks_by_region?.clorinda ?? liveLvl + 0.15;
    steps.push({ label: `Pico est. ${peak.toFixed(2)} m`, level: peak });
  }
  steps.push({ label: `Récord 1983`, level: meta.record_1983_m });
  timelineSteps = steps;
}

function stopTimeline() {
  timelinePlaying = false;
  if (timelineTimer) clearInterval(timelineTimer);
  timelineTimer = null;
  const btn = document.getElementById("btn-sim-play");
  if (btn) {
    btn.textContent = "▶️ Animar evolución";
    btn.classList.remove("playing");
  }
}

function toggleTimelinePlay() {
  if (timelinePlaying) {
    stopTimeline();
    return;
  }
  if (!timelineSteps.length) rebuildTimelineSteps();
  if (!timelineSteps.length) return;
  timelinePlaying = true;
  timelineIdx = 0;
  const btn = document.getElementById("btn-sim-play");
  btn.textContent = "⏸️ Detener";
  btn.classList.add("playing");

  const applyStep = () => {
    const st = timelineSteps[timelineIdx];
    const slider = document.getElementById("sim-slider");
    slider.value = st.level.toFixed(2);
    updateFloodSimulator(st.level, `${st.label} (${timelineIdx + 1}/${timelineSteps.length})`);
    timelineIdx = (timelineIdx + 1) % timelineSteps.length;
  };
  applyStep();
  timelineTimer = setInterval(applyStep, 1700);
}

// Civic AI Assistant + Web Speech (es-AR)
function speakSpanish(text) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const clean = String(text || "").replace(/[*#_`]/g, "").slice(0, 900);
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = "es-AR";
  u.rate = 1.02;
  window.speechSynthesis.speak(u);
}

function formatSafeChatHtml(text) {
  return escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function appendChatMsg(role, text, meta = "", isPlaceholder = false, pointData = null) {
  const log = document.getElementById("ai-chat-log");
  const div = document.createElement("div");
  div.className = `chat-msg ${role === "user" ? "chat-user" : "chat-bot"}`;
  div.innerHTML = `<div>${role === "user" ? escapeHtml(text) : formatSafeChatHtml(text)}</div>`;
  if (role !== "user" && !isPlaceholder) {
    const actions = document.createElement("div");
    actions.className = "chat-actions";
    const speakBtn = document.createElement("button");
    speakBtn.className = "btn-mini";
    speakBtn.textContent = "🔊 Escuchar";
    speakBtn.addEventListener("click", () => speakSpanish(text));
    actions.appendChild(speakBtn);
    if (pointData?.in_bounds) {
      const mapBtn = document.createElement("button");
      mapBtn.className = "btn-mini";
      mapBtn.textContent = "📍 Ver en mapa";
      mapBtn.addEventListener("click", async () => {
        document.querySelector('.tab[data-tab="tab-consulta"]')?.click();
        await inspectCoordinate(pointData.lat, pointData.lon, true);
      });
      actions.appendChild(mapBtn);
    }
    if (meta) {
      const mSpan = document.createElement("span");
      mSpan.className = "chat-meta";
      mSpan.textContent = meta;
      actions.appendChild(mSpan);
    }
    div.appendChild(actions);
  }
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

async function askAssistant(questionOverride = "") {
  const input = document.getElementById("ai-input");
  const q = (questionOverride || input.value).trim();
  if (!q) return;
  if (!questionOverride) input.value = "";
  if (aiAbortController) {
    try { aiAbortController.abort(); } catch {}
  }
  aiAbortController = new AbortController();
  const signal = aiAbortController.signal;

  appendChatMsg("user", q);
  const log = document.getElementById("ai-chat-log");
  const thinkingEl = document.createElement("div");
  thinkingEl.className = "chat-msg chat-bot";
  thinkingEl.innerHTML = `<div class="typing-row"><span><span class="typing-dots"><i></i><i></i><i></i></span>Consultando río, clima y cota IGN...</span><button type="button" class="btn-cancel-ai">Cancelar</button></div>`;
  thinkingEl.querySelector(".btn-cancel-ai")?.addEventListener("click", () => {
    try { aiAbortController?.abort(); } catch {}
  });
  log.appendChild(thinkingEl);
  log.scrollTop = log.scrollHeight;

  const btn = document.getElementById("btn-ai-send");
  btn.disabled = true;
  try {
    const body = { question: q, region: currentRegion };
    if (lastPointData?.in_bounds) {
      body.lat = lastPointData.lat;
      body.lon = lastPointData.lon;
    }
    const res = await fetch("/api/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const j = await res.json();
    thinkingEl.remove();
    if (!res.ok) {
      appendChatMsg("bot", j.error || "No pude responder ahora. Ante una emergencia llamá al 911, 107 o 103.");
      return;
    }
    const meta = [j.location_used ? `📍 ${j.location_used}` : "", j.updated_at_art ? `· ${j.updated_at_art}` : ""].filter(Boolean).join(" ");
    appendChatMsg("bot", j.answer, meta, false, j.point || null);
  } catch (err) {
    thinkingEl.remove();
    if (err?.name === "AbortError") {
      appendChatMsg("bot", "Consulta cancelada. Podés reformular tu pregunta cuando quieras.");
    } else {
      appendChatMsg("bot", "Sin conexión al asistente en este momento. Emergencias: Policía 911 · SIPEC 107 · Defensa Civil 103 · Prefectura 106.");
    }
  } finally {
    aiAbortController = null;
    btn.disabled = false;
  }
}

// Auth UI, Saved Homes ("Mis Casas y Alertas") & Evacuation Shelters
function renderAuthUI(user, isAdmin) {
  const btnAuth = document.getElementById("btn-auth");
  const chip = document.getElementById("auth-chip");
  const repHint = document.getElementById("rep-auth-hint");
  const btnNewShelter = document.getElementById("btn-new-shelter");
  if (user) {
    btnAuth.style.display = "none";
    chip.style.display = "flex";
    const av = document.getElementById("auth-avatar");
    av.src = user.photoURL || "/static/pwa-192x192.png";
    document.getElementById("auth-name").textContent = (user.displayName || user.email || "Usuario").split(" ")[0] + (isAdmin ? " ★" : "");
    if (repHint) repHint.style.display = "none";
  } else {
    btnAuth.style.display = "inline-block";
    chip.style.display = "none";
    if (repHint) repHint.style.display = "block";
  }
  if (btnNewShelter) btnNewShelter.style.display = isAdmin ? "inline-block" : "none";
  renderSavedLocations();
  loadCitizenReports();
  loadShelters();
}

async function handleGoogleLogin() {
  try {
    await window.firebaseBridge.signInWithGoogle();
  } catch (err) {
    if (err?.code !== "auth/popup-closed-by-user") {
      document.getElementById("rep-status").textContent = `❌ ${err.message || "No se pudo iniciar sesión."}`;
    }
  }
}

async function loadSavedLocations() {
  const fb = window.firebaseBridge;
  if (!fb?.isReady?.() || !fb.getUser?.()) {
    savedLocationsList = [];
    renderSavedLocations();
    return;
  }
  savedLocationsList = await fb.listSavedLocations();
  const pref = await fb.getAlertPreference();
  document.getElementById("chk-browser-notify").checked = pref;
  renderSavedLocations();
  evaluateSavedLocationAlerts();
}

function renderSavedLocations() {
  const body = document.getElementById("saved-locations-body");
  const user = window.firebaseBridge?.getUser?.();
  if (!user) {
    body.innerHTML = `<p class="hint">Iniciá sesión con Google para guardar tu casa o barrio y recibir alertas cuando el río o la lluvia superen tu umbral.</p><button class="btn-secondary" style="width:100%;" id="btn-saved-login-dyn">Iniciar sesión con Google</button>`;
    document.getElementById("btn-saved-login-dyn")?.addEventListener("click", handleGoogleLogin);
    document.getElementById("saved-alert-banner").style.display = "none";
    return;
  }

  const listHtml = savedLocationsList.length === 0
    ? `<p class="hint">Aún no guardaste ubicaciones. Marcá tu casa en el mapa y guardala abajo.</p>`
    : savedLocationsList.map((loc) => {
        const liveLvl = liveState?.live_levels_by_region?.[loc.region] ?? 0;
        const rain7 = liveState?.weather_flood?.locations?.[loc.region === "clorinda" ? 3 : loc.region === "herradura" ? 1 : 0]?.lluvia_prox_7d_mm ?? 0;
        const hitRiver = liveLvl >= Number(loc.alertThresholdM);
        const hitRain = Number(loc.notifyRainMm) > 0 && rain7 >= Number(loc.notifyRainMm);
        const alertOn = hitRiver || hitRain;
        return `
        <div class="saved-item ${alertOn ? "alert-active" : ""}">
          <div class="saved-item-main" onclick="jumpToSaved(${Number(loc.lat)}, ${Number(loc.lon)})">
            <div class="saved-item-title">${alertOn ? "🚨 " : "🏠 "}${escapeHtml(loc.name)}</div>
            <div class="saved-item-sub">Umbral río: ${Number(loc.alertThresholdM).toFixed(2)} m · Lluvia: ${Number(loc.notifyRainMm)} mm · Cota: ${Number(loc.cotaEscalaM).toFixed(2)} m</div>
          </div>
          <button class="btn-mini" style="color:#b91c1c;" onclick="removeSavedLocation('${escapeHtml(loc.id)}')">🗑️</button>
        </div>`;
      }).join("");

  const ptLbl = lastPointData?.in_bounds
    ? `Guardar punto actual (${lastPointData.lat}, ${lastPointData.lon})`
    : "Primero marcá un punto en el mapa o usá tu GPS";

  body.innerHTML = `${listHtml}
    <div class="saved-save-form">
      <div class="hint" style="margin:0;"><b>${ptLbl}</b></div>
      <input type="text" id="save-loc-name" placeholder="Nombre (ej. Mi casa, Casa abuela)" maxlength="80" />
      <div class="row-between">
        <input type="number" id="save-loc-thresh" step="0.1" min="4" max="14" value="${(liveState?.live_levels_by_region?.[currentRegion] ? Math.max(8, liveState.live_levels_by_region[currentRegion] + 0.1) : 10.5).toFixed(1)}" title="Avisar si el río alcanza (m)" />
        <input type="number" id="save-loc-rain" step="5" min="0" max="300" value="40" title="Avisar si lluvia 7d alcanza (mm)" />
      </div>
      <div class="hint" style="margin:0;font-size:10px;">Izq.: umbral río (m) · Der.: umbral lluvia 7 días (mm)</div>
      <button class="btn-primary" style="padding:6px 10px;font-size:11.5px;" id="btn-save-current-loc">💾 Guardar Ubicación</button>
      <div class="hint" id="save-loc-status" style="margin:0;"></div>
    </div>`;

  document.getElementById("btn-save-current-loc")?.addEventListener("click", async () => {
    const status = document.getElementById("save-loc-status");
    if (!lastPointData?.in_bounds) {
      status.textContent = "Marcá primero un punto dentro del mapa.";
      return;
    }
    try {
      await window.firebaseBridge.saveUserLocation({
        name: document.getElementById("save-loc-name").value,
        region: lastPointData.region,
        lat: lastPointData.lat,
        lon: lastPointData.lon,
        cotaEscalaM: lastPointData.cota_escala_m,
        alertThresholdM: parseFloat(document.getElementById("save-loc-thresh").value) || 10.5,
        notifyRainMm: parseFloat(document.getElementById("save-loc-rain").value) || 0,
      });
      status.textContent = "✅ Ubicación guardada.";
      await loadSavedLocations();
    } catch (err) {
      status.textContent = `❌ ${err.message}`;
    }
  });
}

window.jumpToSaved = (lat, lon) => {
  inspectCoordinate(lat, lon, true);
};

window.removeSavedLocation = async (id) => {
  try {
    await window.firebaseBridge.deleteSavedLocation(id);
    await loadSavedLocations();
  } catch {}
};

function evaluateSavedLocationAlerts() {
  const banner = document.getElementById("saved-alert-banner");
  if (!banner || !liveState || !savedLocationsList.length) {
    if (banner) banner.style.display = "none";
    return;
  }
  const triggered = [];
  savedLocationsList.forEach((loc) => {
    const lvl = liveState.live_levels_by_region?.[loc.region] ?? 0;
    const wIdx = loc.region === "clorinda" ? 3 : loc.region === "herradura" ? 1 : 0;
    const rain7 = liveState.weather_flood?.locations?.[wIdx]?.lluvia_prox_7d_mm ?? 0;
    const reasons = [];
    if (lvl >= Number(loc.alertThresholdM)) reasons.push(`río ${lvl.toFixed(2)} m (≥ ${Number(loc.alertThresholdM).toFixed(2)} m)`);
    if (Number(loc.notifyRainMm) > 0 && rain7 >= Number(loc.notifyRainMm)) reasons.push(`lluvia 7d ${rain7} mm (≥ ${loc.notifyRainMm} mm)`);
    if (reasons.length) triggered.push(`${loc.name}: ${reasons.join(" · ")}`);
  });
  if (triggered.length) {
    const msg = `⚠️ Alerta activa en tus lugares: ${triggered.join(" | ")}`;
    banner.textContent = msg;
    banner.style.display = "block";
    const key = triggered.join("|");
    if (
      key !== lastNotifiedAlertKey &&
      document.getElementById("chk-browser-notify")?.checked &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      lastNotifiedAlertKey = key;
      try {
        new Notification("Alerta Hídrica Formosa", { body: triggered.join("\n"), icon: "/static/pwa-192x192.png" });
      } catch {}
    }
  } else {
    banner.style.display = "none";
  }
}

async function loadShelters() {
  const box = document.getElementById("shelters-list");
  if (!box) return;
  const fb = window.firebaseBridge;
  let list = [];
  if (fb?.isReady?.()) {
    list = await fb.listShelters();
  }
  if ((!list || list.length === 0) && emergencyState?.acopio_centers) {
    list = emergencyState.acopio_centers.map((a, idx) => ({
      id: `centro_${idx + 1}`,
      nombre: a.nombre,
      direccion: a.direccion,
      region: a.lat > -25.6 ? "clorinda" : a.lat < -26.35 ? "herradura" : "formosa",
      status: "open",
      occupancyPct: 0,
      ambulanceAccess: true,
      notes: "Sin reporte operativo reciente — confirmar por teléfono antes de trasladarse.",
      isDefaultSeed: true,
    }));
  }
  sheltersList = list;
  const isAdmin = Boolean(fb?.isAdmin?.());
  const stLabels = { open: "Abierto", near_full: "Casi lleno", full: "Completo", closed: "Cerrado" };
  const barCol = { open: "#16a34a", near_full: "#d97706", full: "#dc2626", closed: "#64748b" };

  box.innerHTML = sheltersList.map((s) => {
    const pct = Math.max(0, Math.min(100, Number(s.occupancyPct || 0)));
    const st = s.status || "open";
    return `
    <div class="shelter-item">
      <div class="row-between">
        <b>${escapeHtml(s.nombre)}</b>
        <span class="sh-badge sh-${escapeHtml(st)}">${stLabels[st] || st}</span>
      </div>
      <div class="hint" style="margin:2px 0;">${escapeHtml(s.direccion)} · ${s.ambulanceAccess ? "🚑 Acceso ambulancia" : "⚠️ Sin acceso ambulancia"}</div>
      <div class="occ-bar"><div class="occ-fill" style="width:${pct}%;background:${barCol[st] || "#0284c7"};"></div></div>
      <div class="row-between" style="font-size:10.4px;color:#475569;">
        <span>${s.isDefaultSeed ? "Estado base (sin ocupación cargada)" : `Ocupación est.: ${pct}%`}</span>
        ${isAdmin ? `<button class="btn-mini" onclick="openShelterEditor('${escapeHtml(s.id)}')">✏️ Editar</button>` : ""}
      </div>
      ${s.notes ? `<div class="hint" style="margin:3px 0 0 0;">${escapeHtml(s.notes)}</div>` : ""}
    </div>`;
  }).join("");
}

window.openShelterEditor = (id) => {
  const s = sheltersList.find((x) => x.id === id);
  if (!s) return;
  shelterDeleteArmed = false;
  const delBtn = document.getElementById("btn-delete-shelter");
  if (delBtn) {
    delBtn.style.display = s.isDefaultSeed ? "none" : "inline-block";
    delBtn.textContent = "🗑️ Eliminar";
  }
  const titleEl = document.querySelector("#shelter-modal h3");
  if (titleEl) titleEl.textContent = "🏕️ Actualizar Refugio";
  document.getElementById("sh-id").value = s.id;
  document.getElementById("sh-nombre").value = s.nombre || "";
  document.getElementById("sh-direccion").value = s.direccion || "";
  document.getElementById("sh-region").value = s.region || "formosa";
  document.getElementById("sh-status").value = s.status || "open";
  document.getElementById("sh-occ").value = Number(s.occupancyPct || 0);
  document.getElementById("sh-occ-val").textContent = `${Number(s.occupancyPct || 0)}%`;
  document.getElementById("sh-amb").checked = Boolean(s.ambulanceAccess);
  document.getElementById("sh-notes").value = s.notes || "";
  document.getElementById("sh-status-msg").textContent = "";
  document.getElementById("shelter-modal").style.display = "flex";
};

function openNewShelterEditor() {
  shelterDeleteArmed = false;
  const delBtn = document.getElementById("btn-delete-shelter");
  if (delBtn) delBtn.style.display = "none";
  const titleEl = document.querySelector("#shelter-modal h3");
  if (titleEl) titleEl.textContent = "➕ Nuevo Refugio";
  document.getElementById("sh-id").value = `sh_${Date.now()}`;
  document.getElementById("sh-nombre").value = "";
  document.getElementById("sh-direccion").value = "";
  document.getElementById("sh-region").value = currentRegion || "formosa";
  document.getElementById("sh-status").value = "open";
  document.getElementById("sh-occ").value = 0;
  document.getElementById("sh-occ-val").textContent = "0%";
  document.getElementById("sh-amb").checked = true;
  document.getElementById("sh-notes").value = "";
  document.getElementById("sh-status-msg").textContent = "";
  document.getElementById("shelter-modal").style.display = "flex";
}

function buildDailyBulletinText() {
  const art = liveState?.updated_at_art || new Date().toLocaleString("es-AR");
  const fsa = liveState?.puerto_formosa_live_m?.toFixed(2).replace(".", ",") || "--";
  const pil = liveState?.puerto_pilcomayo_live_m?.toFixed(2).replace(".", ",") || "--";
  const peak = liveState?.prediction?.pico_prediccion_clima_m?.toFixed(2).replace(".", ",") || "--";
  const rain7 = liveState?.weather_flood?.locations?.[0]?.lluvia_prox_7d_mm?.toFixed(1).replace(".", ",") || "--";
  const pump = liveState?.prediction?.pumping_stress;
  const pumpTxt = pump ? `${pump.score}/100 (${pump.nivel})` : "N/D";
  return (
    `🌊 *BOLETÍN HÍDRICO FORMOSA* (${art} ART)\n` +
    `• Puerto Formosa (PNA): *${fsa} m* (récord 1983: 10,73 m)\n` +
    `• Puerto Pilcomayo / Clorinda: *${pil} m* (récord 1983: 9,22 m)\n` +
    `• Pico proyectado Clima+INA (Fsa): *${peak} m*\n` +
    `• Lluvia prevista próx. 7d (Capital): *+${rain7} mm*\n` +
    `• Estrés de bombeo interno: *${pumpTxt}*\n` +
    `🚨 Emergencias: Policía 911 · SIPEC 107 · Defensa Civil 103 · Prefectura 106\n` +
    `🗺️ Mapa en vivo: ${window.location.origin}/`
  );
}

function loadEvacChecklistState() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHECKLIST_STORAGE_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveEvacChecklistState(state) {
  try {
    localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function renderEvacChecklist() {
  const box = document.getElementById("evac-checklist");
  const bar = document.getElementById("checklist-progress-bar");
  const lbl = document.getElementById("checklist-progress-label");
  if (!box) return;
  const state = loadEvacChecklistState();
  const checkedCount = DEFAULT_EVAC_CHECKLIST.filter((it) => Boolean(state[it.id])).length;
  const total = DEFAULT_EVAC_CHECKLIST.length;
  const pct = total ? Math.round((checkedCount / total) * 100) : 0;
  if (bar) bar.style.width = `${pct}%`;
  if (lbl) lbl.textContent = `${checkedCount} de ${total} items preparados (${pct}%)`;

  box.innerHTML = DEFAULT_EVAC_CHECKLIST.map((it) => {
    const checked = Boolean(state[it.id]);
    return `<label class="evac-item ${checked ? "done" : ""}">
      <input type="checkbox" data-check-id="${escapeHtml(it.id)}" ${checked ? "checked" : ""} />
      <span>${escapeHtml(it.label)}</span>
    </label>`;
  }).join("");

  box.querySelectorAll("input[data-check-id]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const next = loadEvacChecklistState();
      next[inp.dataset.checkId] = inp.checked;
      saveEvacChecklistState(next);
      renderEvacChecklist();
    });
  });
}

// PWA Service Worker, Install Prompt & Offline Banner
function updateOfflineBanner() {
  const banner = document.getElementById("offline-banner");
  if (banner) banner.style.display = navigator.onLine ? "none" : "block";
}

function setupPWA() {
  updateOfflineBanner();
  window.addEventListener("online", updateOfflineBanner);
  window.addEventListener("offline", updateOfflineBanner);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  const installBtn = document.getElementById("btn-install-app");
  const isStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  if (!isStandalone && isIOS) {
    installBtn.style.display = "inline-block";
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (!isStandalone) installBtn.style.display = "inline-block";
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installBtn.style.display = "none";
  });

  installBtn.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch {}
      deferredInstallPrompt = null;
      installBtn.style.display = "none";
    } else if (isIOS) {
      document.getElementById("ios-install-modal").style.display = "flex";
    }
  });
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
  document.getElementById("rep-photo").addEventListener("change", handleReportPhotoChange);
  document.getElementById("btn-ai-classify").addEventListener("click", classifyReportWithAI);
  document.getElementById("btn-sim-play").addEventListener("click", toggleTimelinePlay);

  // Assistant controls
  document.getElementById("btn-ai-send").addEventListener("click", () => askAssistant());
  document.getElementById("ai-input").addEventListener("keydown", (e) => { if (e.key === "Enter") askAssistant(); });
  document.querySelectorAll("#ai-prompt-chips .chip").forEach((ch) => {
    ch.addEventListener("click", () => askAssistant(ch.dataset.q));
  });

  // Auth & Notification controls
  document.getElementById("btn-auth").addEventListener("click", handleGoogleLogin);
  document.getElementById("btn-saved-login")?.addEventListener("click", handleGoogleLogin);
  document.getElementById("btn-rep-login")?.addEventListener("click", handleGoogleLogin);
  document.getElementById("btn-signout").addEventListener("click", () => window.firebaseBridge?.logOut?.());
  document.getElementById("chk-browser-notify").addEventListener("change", async (e) => {
    if (e.target.checked && "Notification" in window && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch {}
    }
    if (window.firebaseBridge?.getUser?.()) {
      try { await window.firebaseBridge.setAlertPreference(e.target.checked); } catch {}
    }
  });

  // Report filters, daily bulletin & offline checklist
  document.querySelectorAll("#report-filter-bar .chip-filter").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#report-filter-bar .chip-filter").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      reportFilter = btn.dataset.rf || "all";
      renderCitizenReports(currentReports);
    });
  });
  document.getElementById("btn-copy-bulletin")?.addEventListener("click", () => {
    const status = document.getElementById("bulletin-status");
    const txt = buildDailyBulletinText();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(txt).then(
        () => { if (status) status.textContent = "✅ Boletín copiado. Pegalo en tu grupo de WhatsApp."; },
        () => { if (status) status.textContent = "⚠️ No se pudo copiar automáticamente."; }
      );
    } else if (status) {
      status.textContent = "⚠️ Portapapeles no disponible en este navegador.";
    }
  });
  document.getElementById("btn-open-bulletin-wa")?.addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = `https://wa.me/?text=${encodeURIComponent(buildDailyBulletinText())}`;
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  document.getElementById("btn-reset-checklist")?.addEventListener("click", () => {
    saveEvacChecklistState({});
    renderEvacChecklist();
  });
  document.getElementById("btn-new-shelter")?.addEventListener("click", openNewShelterEditor);

  // Modals
  document.getElementById("btn-close-ios-modal").addEventListener("click", () => { document.getElementById("ios-install-modal").style.display = "none"; });
  document.getElementById("btn-ios-ok").addEventListener("click", () => { document.getElementById("ios-install-modal").style.display = "none"; });
  document.getElementById("btn-close-shelter-modal").addEventListener("click", () => { document.getElementById("shelter-modal").style.display = "none"; });
  document.getElementById("sh-occ").addEventListener("input", (e) => { document.getElementById("sh-occ-val").textContent = `${e.target.value}%`; });
  document.getElementById("btn-save-shelter").addEventListener("click", async () => {
    const msg = document.getElementById("sh-status-msg");
    try {
      await window.firebaseBridge.upsertShelter(document.getElementById("sh-id").value, {
        nombre: document.getElementById("sh-nombre").value,
        direccion: document.getElementById("sh-direccion").value,
        region: document.getElementById("sh-region").value,
        status: document.getElementById("sh-status").value,
        occupancyPct: parseInt(document.getElementById("sh-occ").value, 10) || 0,
        ambulanceAccess: document.getElementById("sh-amb").checked,
        notes: document.getElementById("sh-notes").value,
      });
      document.getElementById("shelter-modal").style.display = "none";
      await loadShelters();
    } catch (err) {
      msg.textContent = `❌ ${err.message}`;
    }
  });
  document.getElementById("btn-delete-shelter")?.addEventListener("click", async () => {
    const delBtn = document.getElementById("btn-delete-shelter");
    const msg = document.getElementById("sh-status-msg");
    if (!shelterDeleteArmed) {
      shelterDeleteArmed = true;
      delBtn.textContent = "Confirmar borrado";
      msg.textContent = "Tocá nuevamente para eliminar este refugio.";
      return;
    }
    try {
      await window.firebaseBridge.deleteShelter(document.getElementById("sh-id").value);
      shelterDeleteArmed = false;
      document.getElementById("shelter-modal").style.display = "none";
      await loadShelters();
    } catch (err) {
      msg.textContent = `❌ ${err.message}`;
    }
  });

  const simSlider = document.getElementById("sim-slider");
  simSlider.addEventListener("input", (e) => {
    stopTimeline();
    updateFloodSimulator(e.target.value);
  });
  document.getElementById("chk-sim-layer").addEventListener("change", (e) => {
    if (e.target.checked) {
      if (lyrFloodSim) lyrFloodSim.addTo(map);
      updateFloodSimulator(simSlider.value);
    } else {
      stopTimeline();
      if (lyrFloodSim) map.removeLayer(lyrFloodSim);
    }
  });
}

function attachFirebaseListeners() {
  if (!window.firebaseBridge) return;
  window.firebaseBridge.onAuthChange(({ user, isAdmin }) => {
    renderAuthUI(user, isAdmin);
    if (user) loadSavedLocations();
  });
}

window.addEventListener("ahf-firebase-ready", attachFirebaseListeners);

async function loadPlacesAutocomplete() {
  try {
    const j = await fetch("/api/places").then((r) => r.json());
    const dl = document.getElementById("places-datalist");
    if (!dl || !Array.isArray(j.places)) return;
    dl.innerHTML = j.places.map((p) => `<option value="${escapeHtml(p.nombre)}"></option>`).join("");
  } catch {}
}

window.addEventListener("DOMContentLoaded", async () => {
  initMap();
  wireUI();
  setupPWA();
  renderEvacChecklist();
  if (window.firebaseBridge?.isReady?.()) attachFirebaseListeners();

  regionsMeta = await fetch("/api/regions").then((r) => r.json());
  await Promise.all([loadEmergencyAndFacilities(), loadLiveTelemetry(false), loadCitizenReports(), loadPlacesAutocomplete()]);
  await loadShelters();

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
