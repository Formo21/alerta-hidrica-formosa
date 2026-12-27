# Alerta Hídrica Formosa — Plataforma Cívica y Científica en Tiempo Real

> **Autor:** Gabriel Oscar Casco `<omegavirtualmachine@gmail.com>`  
> *Investigador Científico Independiente — Formosa, Argentina*

Plataforma web abierta y en tiempo real para monitorear la crecida del **Río Paraguay** en la **Ciudad de Formosa** y su expansión suroeste (**Virgen del Carmen / Villa del Carmen I y II, Lote Rural 222, Pueblo de Dios / Lote Rural 221, Riacho San Hilario, Santa Isabel y Pompeya**).

Diseñada tanto para **vecinos y equipos de emergencia** (consulta de cotas por GPS/coordenadas, teléfonos oficiales 24 h, centros de acopio verificados y protocolos) como para **científicos, geógrafos y planificadores** (calibración geodésica IGN, agua radar Sentinel-1C 10 m, perfiles topográficos A→B, simulador de niveles, pronóstico acoplado al clima y API REST/OpenAPI).

---

## Características Principales

- **Mapa Interactivo Multi-Capa (Leaflet.js):**
  - 5 mapas base intercambiables: **Calles (OSM)**, **Satelital (Esri)**, **Híbrido (Satélite + Calles)**, **Relieve (OpenTopoMap)** y **Modo Científico Oscuro (CartoDB)**.
  - Zonificación de aptitud del terreno (6 clases calibradas al cero del hidrómetro de Puerto Formosa = `47,30 m IGN`).
  - Capa real de agua superficial **ESA Sentinel-1C SAR (10 m)** (`24/12/2026` + expansión `19/12 → 24/12`).
  - **Simulador Dinámico de Nivel del Río (`7,50 m → 12,50 m`)** con cálculo en vivo de área inundable y profundidad.
  - Polígonos oficiales **RENABAP** (50 barrios), **Puntos Fijos IGN de Alta Precisión**, **Anillo de Defensa / Riacho San Hilario** y **Centros de Acopio**.
- **Consulta Instantánea de Coordenadas, Dirección o GPS (`< 1 ms`):**
  - Ingresá latitud/longitud, buscá una calle/barrio o usá tu GPS para obtener cota calibrada (`m` escala Puerto Formosa y `msnm` IGN), márgenes frente al nivel actual, récord 1983 (`10,73 m`), pico pronosticado y alerta hidráulica.
- **Perfil Topográfico Interactivo A → B:** Trazá cualquier corte sobre el mapa para visualizar el relieve vs. el nivel del río.
- **Telemetría Oficial en Vivo + Predicción Acoplada al Clima:**
  - **Prefectura Naval Argentina (PNA)** — lecturas cada 3 h en toda la cuenca (Pilcomayo, Formosa, Bermejo, Las Palmas, Cerrito).
  - **INA SIyAH** — hidrograma diario observado (`siteCode=57`) + pronóstico oficial (`cal 312`, `tabprono_paraguay`).
  - **Open-Meteo + Copernicus GloFAS** — clima en vivo, lluvias 7/14 días en Formosa, Virgen del Carmen y Asunción (cuenca alta), caudal fluvial e **Índice de Estrés de Bombeo Pluvial Interno** (compuertas cerradas + 15 estaciones de bombeo).
- **Centro Cívico de Emergencias y Acopio:** Teléfonos verificados click-to-call (`911`, `107` SIPEC, `103` Defensa Civil, `100` Bomberos, `106` PNA, `0800-9999-147` Municipalidad, REFSA, Aguas de Formosa) y centros de acopio/ayuda verificados (Cáritas Formosa, Plaza San Martín, Esc. 179, San José Obrero, Cruz Roja Clorinda).
- **Datos Abiertos y API REST:** Documentación interactiva en `/docs` + exportación directa CSV, JSON y GeoJSON.

---

## Calibración Geodésica

- **Modelo base:** Copernicus DEM GLO-30 (TanDEM-X) filtrado a terreno desnudo (percentil 10%, ventana 5×5) y anclado al datum oficial argentino IGN SRVN16 (`-0,175 m`).
- **Validación contra 14 Puntos Fijos IGN de Alta Precisión:** `RMSE = 0,436 m`, `MAE = 0,328 m`, `MAD = 0,301 m`.
- **Cero del hidrómetro Puerto Formosa:** `47,30 m IGN`.

---

## Ejecución Local

```bash
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Abrir en el navegador: `http://localhost:8000` (API Swagger en `http://localhost:8000/docs`).

## Despliegue en Render (1 Click Blueprint)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Formo21/alerta-hidrica-formosa)

1. Hacé clic en el botón **Deploy to Render** de arriba (o en [Render](https://render.com) elegí **New → Blueprint** y conectá `Formo21/alerta-hidrica-formosa`).
2. Render leerá automáticamente `render.yaml` (`pip install --no-cache-dir -r requirements.txt` + `uvicorn app.main:app --host 0.0.0.0 --port $PORT`). Peso total del paquete de datos: `~1,2 MB`, consumo en ejecución `< 65 MB RAM`.

## Aviso Importante

Esta plataforma es una herramienta cívica y científica de información abierta. Ante emergencias reales siga siempre las indicaciones oficiales de **Defensa Civil (103)**, **Prefectura Naval Argentina (106)**, **SIPEC (107)** y autoridades locales.
