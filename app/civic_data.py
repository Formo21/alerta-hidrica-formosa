"""
Verified civic emergency numbers, official & solidarity collection centers (acopio),
safety protocols, quick-jump locations, and verified open-data API directory for Formosa.
All contact numbers and locations were verified from official provincial/municipal sources
and news coverage (Dec 2026). Public attribution strictly omits personal IDs (DNI).
"""

EMERGENCY_CONTACTS = [
    {
        "organismo": "Policía de Formosa — Emergencias Generales",
        "telefono": "911",
        "tel_href": "tel:911",
        "horario": "24 hs (Gratuita)",
        "categoria": "seguridad",
        "notas": "Emergencias generales, rescate y coordinación de evacuación.",
        "fuente": "Municipalidad / Gobierno de Formosa",
    },
    {
        "organismo": "SIPEC — Emergencias Médicas y Catástrofes",
        "telefono": "107",
        "tel_href": "tel:107",
        "horario": "24 hs (Gratuita)",
        "categoria": "salud",
        "notas": "Ambulancias, emergencias médicas y asistencia en centros de evacuados.",
        "fuente": "Gobierno de Formosa (formosatuciudad.gob.ar)",
    },
    {
        "organismo": "Defensa Civil Formosa",
        "telefono": "103 / 0370-4434622",
        "tel_href": "tel:103",
        "horario": "24 hs",
        "categoria": "emergencia",
        "notas": "Emergencias hídricas, reportes de filtraciones en defensas y evacuación.",
        "fuente": "Gobierno de Formosa (formosa.gob.ar)",
    },
    {
        "organismo": "Bomberos (Policía de Formosa)",
        "telefono": "100 / 3704-428888",
        "tel_href": "tel:100",
        "horario": "24 hs",
        "categoria": "rescate",
        "notas": "Rescates, caída de árboles/postes y emergencias por tormentas.",
        "fuente": "Municipalidad de Formosa",
    },
    {
        "organismo": "Prefectura Naval Argentina — Formosa",
        "telefono": "106 / 0370-4430811 / 4433497",
        "tel_href": "tel:03704430811",
        "horario": "24 hs",
        "categoria": "fluvial",
        "notas": "Emergencias náuticas, rescates en islas/riachos y partes hidrométricos.",
        "fuente": "Prefectura Naval Argentina / Municipalidad",
    },
    {
        "organismo": "Municipalidad de Formosa — Atención al Vecino",
        "telefono": "0800-9999-147",
        "tel_href": "tel:08009999147",
        "horario": "Línea gratuita municipal",
        "categoria": "municipal",
        "notas": "Reclamos de desagües pluviales, anegamientos, árboles caídos y asistencia barrial.",
        "fuente": "formosatuciudad.gob.ar",
    },
    {
        "organismo": "REFSA — Guardia Eléctrica",
        "telefono": "3704-439800",
        "tel_href": "tel:03704439800",
        "horario": "24 hs",
        "categoria": "servicios",
        "notas": "CRÍTICO en inundaciones: reportar postes caídos, cables en agua o corte preventivo.",
        "fuente": "Municipalidad de Formosa",
    },
    {
        "organismo": "Aguas de Formosa — Guardia Técnica",
        "telefono": "0370-4420032 (SMS: 370-4853939)",
        "tel_href": "tel:03704420032",
        "horario": "Guardia técnica · Deán Funes 1255",
        "categoria": "servicios",
        "notas": "Emergencias de agua potable, presión y cloacas.",
        "fuente": "Aguas de Formosa / Prensa local",
    },
]

ACOPIO_AND_AID_CENTERS = [
    {
        "id": "caritas_formosa",
        "nombre": "Cáritas Diocesana Formosa (Sede Central)",
        "tipo": "acopio_oficial",
        "direccion": "España 965 (al lado del Obispado, frente a Plaza San Martín), Formosa Capital",
        "lat": -26.1852,
        "lon": -58.1753,
        "telefono": "3704-318546",
        "tel_href": "tel:03704318546",
        "horario": "Lunes a viernes 08:00–12:00 y 14:00–19:00 hs",
        "sitio_oficial": "https://caritas.org.ar",
        "reciben": "Agua mineral, alimentos no perecederos, artículos de limpieza, colchones, repelentes y calzado. Para aportes económicos, ingresar únicamente al sitio oficial de Cáritas Argentina.",
        "verificacion": "Sede física verificada en prensa provincial y Cáritas Argentina (Dic 2026).",
    },
    {
        "id": "plaza_san_martin",
        "nombre": "Plaza San Martín — Campaña «¡Formosa Te Necesita!»",
        "tipo": "agrupacion_solidaria",
        "direccion": "Plaza San Martín (Av. 25 de Mayo y Fontana), Formosa Capital",
        "lat": -26.1849,
        "lon": -58.1731,
        "telefono": "Coordinación presencial en plaza",
        "tel_href": "",
        "horario": "Jornadas solidarias de acopio y clasificación",
        "sitio_oficial": "",
        "reciben": "Agua potable, alimentos no perecederos, lavandina, creolina, pañales, repelentes y alimento para mascotas (solo donaciones en especie).",
        "verificacion": "Epicentro de autoconvocados y voluntarios reportado en prensa local (Dic 2026).",
    },
    {
        "id": "escuela_179",
        "nombre": "Escuela Provincial Nº 179 (Punto de Acopio)",
        "tipo": "acopio_comunitario",
        "direccion": "Salta 1150, Formosa Capital",
        "lat": -26.1887,
        "lon": -58.1765,
        "telefono": "Recepción en horario escolar",
        "tel_href": "",
        "horario": "Horarios escolares / jornadas de recepción",
        "sitio_oficial": "",
        "reciben": "Mercadería no perecedera, sábanas, frazadas, zapatillas y elementos de higiene.",
        "verificacion": "Reportado en prensa local de Formosa.",
    },
    {
        "id": "san_jose_obrero",
        "nombre": "Punto Solidario B° San José Obrero (Frente a la Plaza)",
        "tipo": "agrupacion_solidaria",
        "direccion": "Frente a la plaza del Barrio San José Obrero, Formosa Capital",
        "lat": -26.1988,
        "lon": -58.1671,
        "telefono": "Recepción comunitaria presencial",
        "tel_href": "",
        "horario": "Recepción diaria de mercadería para comedores",
        "sitio_oficial": "",
        "reciben": "Insumos para comidas y meriendas (arroz, fideos, leche, azúcar, aceite), agua, pañales y repelente. (Priorizar alimentos/higiene sobre ropa).",
        "verificacion": "Reportado en prensa local de Formosa (Dic 2026).",
    },
    {
        "id": "cruz_roja_clorinda",
        "nombre": "Cruz Roja Argentina — Filial Clorinda y Campaña Litoral",
        "tipo": "organizacion_humanitaria",
        "direccion": "Juan Bautista Alberdi 1271, Clorinda, Formosa",
        "lat": -25.2912,
        "lon": -57.7185,
        "telefono": "(03718) 42-4377",
        "tel_href": "tel:03718424377",
        "horario": "Operativo de emergencia activo · clorinda@cruzroja.org.ar",
        "sitio_oficial": "https://www.cruzroja.org.ar",
        "reciben": "Asistencia humanitaria directa a evacuados de Clorinda y Litoral. Para donaciones monetarias, utilizar exclusivamente el sitio web oficial de Cruz Roja Argentina.",
        "verificacion": "Cruz Roja Argentina oficial (cruzroja.org.ar).",
    },
]

DONATION_PRIORITIES = {
    "urgente": [
        "Agua mineral potable en bidones o botellas cerradas",
        "Alimentos no perecederos (arroz, fideos, aceite, puré de tomate, leche en polvo, azúcar, yerba)",
        "Artículos de limpieza y desinfección (lavandina, creolina, jabón blanco, alcohol)",
        "Repelentes de insectos (dengue/mosquitos) y espirales",
        "Pañales descartables (bebés y adultos) y elementos de higiene personal",
        "Alimento balanceado para perros y gatos (equipos de rescate animal)",
    ],
    "nota_ropa": "En varios puntos de acopio se solicita priorizar agua, alimentos y artículos de limpieza/desinfección por sobre ropa usada (stock saturado).",
}

SAFETY_PROTOCOLS = [
    {
        "titulo": "Seguridad Eléctrica (Prioridad Absoluta)",
        "texto": "Si ingresa agua a tu vivienda o patio, bajá inmediatamente la llave térmica y el disyuntor general. Nunca toques artefactos eléctricos ni camines descalzo cerca de postes o cables caídos. Llamá a REFSA (3704-439800).",
    },
    {
        "titulo": "Autoevacuación Preventiva y Mochila de Emergencia",
        "texto": "Prepará en bolsas herméticas DNI, recetas médicas, medicación crónica, linterna, powerbank y agua potable. Si estás en zona roja (< 10,14 m) o fuera del anillo de defensa (ej. márgenes del Riacho San Hilario / Villa del Carmen I y II), coordiná traslado preventivo de día con Defensa Civil (103).",
    },
    {
        "titulo": "Agua Segura y Salud",
        "texto": "No consumas agua de pozo o perforación si hubo ingreso de agua de crecida. Herví el agua 3 minutos o agregá 2 gotas de lavandina apta por litro y dejá reposar 30 minutos. Ante mordeduras de víboras o alacranes desplazados por la crecida, llamá de inmediato al SIPEC (107).",
    },
    {
        "titulo": "Tránsito y Caminos Rurales (Virgen del Carmen / Lote 222 / Pueblo de Dios)",
        "texto": "No cruces alcantarillas, puentes o caminos rurales anegados con corriente (ej. entorno del Riacho San Hilario): 30 cm de agua en movimiento pueden arrastrar un vehículo.",
    },
]

QUICK_LOCATIONS = [
    # Formosa Capital & Expansión
    {"id": "puerto_formosa", "region": "formosa", "nombre": "Puerto Formosa (Hidrómetro)", "lat": -26.1832, "lon": -58.1620, "zoom": 14, "tag": "hidrometro"},
    {"id": "virgen_carmen", "region": "formosa", "nombre": "Virgen del Carmen (Centro)", "lat": -26.2525, "lon": -58.2550, "zoom": 14, "tag": "expansion"},
    {"id": "villa_carmen_1", "region": "formosa", "nombre": "Villa del Carmen I (Riacho S.H.)", "lat": -26.2665, "lon": -58.2595, "zoom": 15, "tag": "critico"},
    {"id": "lote_222", "region": "formosa", "nombre": "Lote Rural 222", "lat": -26.2225, "lon": -58.2864, "zoom": 15, "tag": "expansion"},
    {"id": "pueblo_dios", "region": "formosa", "nombre": "Pueblo de Dios (Lote 221 · EPEP 5)", "lat": -26.2197, "lon": -58.2823, "zoom": 15, "tag": "expansion"},
    {"id": "mojon_fierro", "region": "formosa", "nombre": "Mojón de Fierro (Norte)", "lat": -26.0550, "lon": -58.1100, "zoom": 13, "tag": "expansion"},
    {"id": "san_jorge", "region": "formosa", "nombre": "B° San Jorge / La Palomita", "lat": -26.2139, "lon": -58.2070, "zoom": 15, "tag": "critico"},
    {"id": "san_jose_obrero", "region": "formosa", "nombre": "San José Obrero / Lote 15 bis", "lat": -26.2010, "lon": -58.1640, "zoom": 15, "tag": "critico"},
    {"id": "nueva_formosa", "region": "formosa", "nombre": "Nueva Formosa / Nueva Italia", "lat": -26.2075, "lon": -58.2490, "zoom": 14, "tag": "urbano"},
    {"id": "namqom", "region": "formosa", "nombre": "B° Namqom (Zona Alta)", "lat": -26.1196, "lon": -58.2280, "zoom": 14, "tag": "alto"},
    {"id": "centro", "region": "formosa", "nombre": "Centro / Plaza San Martín", "lat": -26.1849, "lon": -58.1731, "zoom": 15, "tag": "urbano"},
    # Clorinda & Puerto Pilcomayo
    {"id": "clorinda_centro", "region": "clorinda", "nombre": "Clorinda Centro (NODAL 214)", "lat": -25.2871, "lon": -57.7179, "zoom": 14, "tag": "urbano"},
    {"id": "puerto_pilcomayo", "region": "clorinda", "nombre": "Puerto Pilcomayo (Récord 1983)", "lat": -25.3667, "lon": -57.6500, "zoom": 14, "tag": "critico"},
    {"id": "porteno_norte", "region": "clorinda", "nombre": "Porteño Norte (858 fam)", "lat": -25.2760, "lon": -57.7210, "zoom": 15, "tag": "critico"},
    {"id": "el_portenito", "region": "clorinda", "nombre": "El Porteñito / Barrera", "lat": -25.2700, "lon": -57.7050, "zoom": 15, "tag": "critico"},
    {"id": "barrio_aca", "region": "clorinda", "nombre": "B° ACA / 25 de Mayo", "lat": -25.2980, "lon": -57.7280, "zoom": 15, "tag": "critico"},
    # Herradura & Banco Payaguá
    {"id": "herradura_centro", "region": "herradura", "nombre": "Herradura (Pueblo / Albardón)", "lat": -26.4875, "lon": -58.3115, "zoom": 14, "tag": "urbano"},
    {"id": "laguna_herradura", "region": "herradura", "nombre": "Laguna Herradura (Ribera)", "lat": -26.5050, "lon": -58.2900, "zoom": 14, "tag": "critico"},
    {"id": "banco_payagua", "region": "herradura", "nombre": "Banco Payaguá (Crítico)", "lat": -26.6450, "lon": -58.3150, "zoom": 13, "tag": "critico"},
    {"id": "tatane_rn11", "region": "herradura", "nombre": "Tatané / RN 11 (Zona Alta)", "lat": -26.4120, "lon": -58.3680, "zoom": 14, "tag": "alto"},
]

VERIFIED_APIS_DIRECTORY = [
    {
        "organismo": "INA — Sistema de Alerta Hidrológico (SIyAH)",
        "descripcion": "Series hidrométricas diarias observadas y pronósticos oficiales (cal 312 tabprono_paraguay).",
        "url": "https://alerta.ina.gob.ar/a5/obs/puntual/estaciones?rio=PARAGUAY",
        "formato": "JSON / REST API",
    },
    {
        "organismo": "INA — Pronóstico Puerto Formosa (site 57)",
        "descripcion": "Última corrida de pronóstico hidrológico con bandas inferior, lower, main, upper y superior.",
        "url": "https://alerta.ina.gob.ar/a5/sim/calibrados/312/corridas/last?estacion_id=57&includeProno=true",
        "formato": "JSON / REST API",
    },
    {
        "organismo": "Prefectura Naval Argentina — Alturas de Ríos",
        "descripcion": "Lecturas oficiales cada 3 horas en toda la cuenca del río Paraguay (Pilcomayo, Formosa, Bermejo, Cerrito).",
        "url": "https://contenidosweb.prefecturanaval.gob.ar/alturas/",
        "formato": "HTML / PDF en vivo",
    },
    {
        "organismo": "IGN — WFS Geoservicios (Puntos Fijos de Nivelación)",
        "descripcion": "192 capas oficiales OGC (WFS/WMS): Puntos Fijos de Alta Precisión, MDE, hidrografía, rutas y BAHRA.",
        "url": "https://wms.ign.gob.ar/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=ign:nivelacion_alta_precision&outputFormat=application/json",
        "formato": "OGC WFS / GeoJSON",
    },
    {
        "organismo": "RENABAP — Datos Abiertos Argentina",
        "descripcion": "Polígonos oficiales y familias aproximadas de los 50 barrios populares de Formosa Capital (incl. Lote Rural 222, Villa del Carmen I y II).",
        "url": "https://archivo.infraestructura.gob.ar/dataset/ssisu/20231205_info_publica.geojson",
        "formato": "GeoJSON / GPKG / CSV",
    },
    {
        "organismo": "ESA Copernicus — Sentinel-1C SAR RTC (10 m)",
        "descripcion": "Imágenes radar SAR todo-tiempo vía STAC Microsoft Planetary Computer para mapeo real de superficie inundada.",
        "url": "https://planetarycomputer.microsoft.com/api/stac/v1/search",
        "formato": "STAC JSON + COG GeoTIFF",
    },
    {
        "organismo": "ESA / AWS — Copernicus DEM GLO-30 (TanDEM-X)",
        "descripcion": "Modelo digital global de 30 m calibrado a terreno desnudo con 14 PF IGN (RMSE 0,44 m / MAD 0,30 m).",
        "url": "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S27_00_W059_00_DEM/Copernicus_DSM_COG_10_S27_00_W059_00_DEM.tif",
        "formato": "COG GeoTIFF",
    },
    {
        "organismo": "Open-Meteo Weather & Copernicus GloFAS Flood API",
        "descripcion": "Clima horario en tiempo real, lluvias acumuladas 30d, pronóstico 14d y caudales fluviales GloFAS 30d.",
        "url": "https://api.open-meteo.com/v1/forecast",
        "formato": "JSON / REST API",
    },
    {
        "organismo": "API Georef — Datos Abiertos de la República Argentina",
        "descripcion": "Normalización geográfica oficial de provincias, departamentos, localidades y calles.",
        "url": "https://apis.datos.gob.ar/georef/api/localidades?provincia=formosa",
        "formato": "JSON / CSV",
    },
]
