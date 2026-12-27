# Alerta Hídrica Formosa v3.0 — Plataforma Cívica y Científica en Tiempo Real

> **URL en producción (Render):** https://alertahidricaformosa.onrender.com  
> **Autor:** Gabriel Oscar Casco `<omegavirtualmachine@gmail.com>`  
> *Investigador Científico Independiente — Formosa, Argentina*

Plataforma web multi-región en tiempo real para monitorear la crecida del **Río Paraguay** en los **3 grandes polos hídricos de Formosa**:
1. **Formosa Capital + Expansión Norte/Sur:** Mojón de Fierro, Namqom, Circuito Cinco, Capital, Nueva Formosa, Nueva Italia, **Pueblo de Dios (Lote Rural 221)**, **Lote Rural 222**, **Virgen del Carmen (Villa del Carmen I y II)**, **Riacho San Hilario** y **Santa Isabel / Pompeya** (`19 PF IGN`: `RMSE 0,447 m / MAD 0,227 m`).
2. **Clorinda + Puerto Pilcomayo:** Zona de récord histórico 1983 superado (`9,48 m` vs `9,22 m`), anillo de defensa, Porteño Norte, El Porteñito, ACA y 25 de Mayo (`8 PF IGN`: `RMSE 0,398 m / MAD 0,228 m`).
3. **Herradura + Banco Payaguá + Tatané:** Laguna Herradura y cuenca sur del Río Paraguay (`+78,4 km²` inundados en 5 días según Sentinel-1C · `RMSE 0,139 m` vs PF IGN).

---

## Novedades v3.0

- **📡 Radar Doppler de Lluvia en Vivo (Animado):** Integración en tiempo real con **RainViewer** sobre el mapa (últimas 2 h animadas con Play/Pausa) + **Pronóstico Horario de Tormentas y Ráfagas 48 hs**.
- **🧭 Buscador de Zona Alta Segura + Ruta de Evacuación (`/api/nearest-safe`):** Calcula en `< 3 ms` el terreno alto seco más cercano (`≥ 12,20 m` / `≥ 10,79 m`), traza la línea de escape, ubica hospital y centro de acopio más cercanos y abre ruta en Google Maps.
- **🖨️ Ficha Técnica Altimétrica Imprimible / PDF:** Generá un certificado técnico de cualquier lote o coordenada con cotas IGN, márgenes de crecida, Sentinel-1C y PF IGN de referencia.
- **📢 Reportes Vecinales en Tiempo Real (`/api/reports`):** Tablero comunitario con validación geográfica provincial, sanitización HTML, límite anti-spam y expiración automática a 72 h.
- **🌊 Respaldo Inteligente PNA + INA:** Si Prefectura demora desde servidores externos, los niveles vivos se sincronizan automáticamente con las lecturas reales de INA SIyAH (Pilcomayo, Formosa y Bermejo).

- **Multi-Región Instantáneo (`Formosa` / `Clorinda`):** Selector superior que cambia DEM calibrado, radar Sentinel-1C 10 m, polígonos RENABAP, defensas, benchmarks IGN y KPIs en vivo.
- **Simulador Hidráulico con Conectividad Real (`scipy.ndimage.label`):** Alterná entre **Conectado al Río (Defensa Intacta)** — mostrando en violeta bolsones bajos protegidos con riesgo pluvial/bombeo — y **Falla de Defensa / Cota Pura (Bathtub)**.
- **Aptitud Dinámica en Vivo:** La capa de zonificación ajusta automáticamente su umbral rojo según la lectura en vivo de Prefectura Naval cada 3 h.
- **Arranque Instantáneo (`< 5 ms` Stale-While-Revalidate):** Respuesta inmediata al usuario mientras PNA, INA, Open-Meteo, GloFAS y Sentinel-1C se sincronizan en segundo plano.
- **Compartir por WhatsApp y Enlaces Directos (`?lat=...&lon=...`):** Diagnóstico de vivienda listo para enviar por WhatsApp en 1 toque.
- **Ranking Buscable de Barrios en Vivo + Auditoría Geodésica Integrada (`/api/audit`):**
  - Formosa Capital/Sur/Norte (**19 PF IGN Alta Precisión**): `RMSE = 0,447 m`, `MAE = 0,303 m`, `MAD = 0,227 m`.
  - Clorinda / Puerto Pilcomayo (**8 PF IGN Alta Precisión**): `RMSE = 0,398 m`, `MAE = 0,278 m`, `MAD = 0,228 m`.
- **Capa de Infraestructura de Emergencia:** 35 hospitales, centros de salud, bomberos y comisarías verificadas + PWA instalable (`manifest.json` + favicon SVG) + soporte `HEAD /`.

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
