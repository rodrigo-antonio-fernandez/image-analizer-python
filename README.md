# image-analizer — detector de etiquetas de producto en inglés

Dado un producto representado por una o varias imágenes (URLs), determina **qué
imágenes son etiquetas** y **cuáles de esas etiquetas están en inglés**. Pensado
para enriquecimiento/validación en un sistema PIM, en proceso batch (no UI).

Pipeline de tres etapas explícitas:

1. **OCR** con PaddleOCR (microservicio Python en CPU, detección en dos pasadas) → texto + regiones + bounding boxes.
2. **Clasificación de etiqueta** con una heurística regulatoria (estructura de texto + vocabulario, Node/TS).
3. **Detección de idioma** con `franc` sobre el texto extraído (Node/TS).

```
                         ┌─────────────────────────────────────┐
URL(s) ──> [Node/TS]     │  Microservicio Python (FastAPI)      │
           descarga +    │  PaddleOCR en CPU                    │
           normaliza ───────────────────> /ocr ──> regiones    │
                         │  (texto, bbox, confianza)            │
                         └─────────────────────────────────────┘
                                          │
           ┌──────────────────────────────┘
           ▼
  [heurística regulatoria] ──> esEtiqueta
           │
           ▼ (texto extraído)
  [franc] ──> idioma ──> [combinar según `modo`] ──> agregación por producto
```

El microservicio Python solo hace OCR (la única parte que necesita PaddleOCR).
**Toda la lógica de negocio** —clasificación de etiqueta, idioma, agregación—
vive en el orquestador Node/TS. El servicio Python es tonto y reemplazable.

```
image-analizer-python/
├── ocr-service/        # Microservicio Python (FastAPI + PaddleOCR CPU) — Etapa 1
└── orchestrator/       # Orquestador Node/TS + endpoint POST /analizar — Etapas 2-3
```

---

## 1. Microservicio Python (OCR)

### Opción A — Docker (recomendado)

```bash
cd ocr-service
docker build -t image-analizer-ocr .
docker run --rm -p 8080:8080 image-analizer-ocr
```

La primera ejecución descarga los modelos PaddleOCR (latín + clasificador de
ángulo); se cachean en la imagen/volumen. Verifica:

```bash
curl http://localhost:8080/health     # {"status":"ok"}
```

### Opción B — venv local (CPU)

```bash
cd ocr-service
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# Linux/macOS:
# source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8080 --workers 1
```

### Modelo

No hay que instalar el modelo a mano: **PaddleOCR lo descarga automáticamente**
la primera vez que se inicializa (al arrancar el servicio, en el `lifespan`).
Se usa el modelo de reconocimiento **latino** (`lang='latin'`), que lee texto en
inglés y español; el idioma lo decide `franc` después, no PaddleOCR.

### Contrato `POST /ocr`

Request (`application/json`):

```json
{ "imagen_base64": "<base64>", "max_lado_largo_px": 1600 }
```

También existe `POST /ocr/upload` (multipart `file`).

Response `200`:

```json
{
  "regiones": [
    { "texto": "Ingredients", "confianza": 0.98, "bbox": [[x1,y1],[x2,y2],[x3,y3],[x4,y4]] }
  ],
  "anchoImagen": 1200,
  "altoImagen": 1600
}
```

> **Versión de PaddleOCR**: `requirements.txt` fija `paddleocr==2.7.3` +
> `paddlepaddle==2.6.2` (build **CPU**), que usan la API 2.x (`use_angle_cls=True`,
> `.ocr(img, cls=True)`). PaddleOCR 3.x es un cambio incompatible
> (`use_textline_orientation`, `.predict`). Si subes de versión, ajusta
> `ocr_engine.py`.

#### Detección en dos pasadas (texto de bajo contraste)

El detector de PaddleOCR con parámetros por defecto **ignora por completo** el texto
claro sobre fondo oscuro (un panel de ingredientes puede devolver 0 regiones). Para
recuperarlo, `ocr_engine.py` carga **dos motores** al arranque:

- **default** — parámetros estándar (rápido, sin ruido en imágenes normales).
- **agresivo** — `det_db_box_thresh` bajo + `unclip` alto.

Se corre la pasada default; si devuelve `≤ OCR_ESCALATION_MIN_REGIONES` regiones, se
reintenta con la agresiva y se conserva la que más leyó. Así solo se paga el costo
extra en imágenes casi vacías. La decisión de escalado vive en `escalation.py` (función
pura, con tests en `test_escalation.py`: `python -m unittest test_escalation`).

Parámetros tunables por variable de entorno:

| Env | Default | Descripción |
|---|---|---|
| `OCR_DET_DB_BOX_THRESH` | `0.3` | Umbral de caja del detector (más bajo = más sensible). |
| `OCR_DET_DB_THRESH` | `0.2` | Umbral del mapa de probabilidad. |
| `OCR_DET_DB_UNCLIP_RATIO` | `2.0` | Expansión de las cajas detectadas. |
| `OCR_ESCALATION_MIN_REGIONES` | `1` | Escala si la pasada default devuelve ≤ este nº de regiones. |

> **Nota sobre resolución de origen**: recuperar la *detección* no garantiza buen
> *reconocimiento*. Sobre thumbnails de baja resolución y bajo contraste, el texto se
> lee degradado (caracteres erróneos). La heurística está diseñada para clasificar por
> **estructura** (ver más abajo) y tolerar ese ruido, pero la fiabilidad sube mucho con
> imágenes de mayor resolución.

---

## 2. Orquestador Node/TS

Requisitos: **Node 20+**.

```bash
cd orchestrator
npm install
cp .env.example .env     # ajusta PADDLE_OCR_URL si hace falta
```

Scripts:

```bash
npm run dev        # servidor con recarga (tsx)
npm run build      # compila a dist/
npm start          # node dist/server.js
npm test           # jest 29
npm run typecheck  # tsc --noEmit
```

### Uso programático — `analizarProducto`

```ts
import { analizarProducto } from './src/analizarProducto.js';

const resultado = await analizarProducto(
  [
    'https://cdn.example.com/producto/frente.jpg',
    'https://cdn.example.com/producto/etiqueta-trasera.jpg',
  ],
  { modo: 'contiene', paddleOcrUrl: 'http://localhost:8080/ocr' },
);

// resultado = {
//   etiquetas: [ { url: 'https://.../etiqueta-trasera.jpg', idiomas: ['en','es'] } ],
//   tieneEtiquetaEnIngles: true,
// }
console.log(resultado.tieneEtiquetaEnIngles);
for (const etiqueta of resultado.etiquetas) {
  console.log(etiqueta.url, etiqueta.idiomas);
}
```

**Salida (`ResultadoProducto`)** — solo las imágenes que son etiqueta:

```ts
interface EtiquetaDetectada {
  url: string;
  idiomas: string[]; // ISO 639-1, idioma(s) presentes en la etiqueta — predominante primero, ambos si es bilingüe
}
interface ResultadoProducto {
  etiquetas: EtiquetaDetectada[];
  tieneEtiquetaEnIngles: boolean; // según config.modo
}
```

> Las imágenes que no son etiqueta —y las que fallaron al descargar/leer— no
> aparecen en `etiquetas`. El flag `tieneEtiquetaEnIngles` respeta `modo`
> (`'contiene'`: alguna región en inglés; `'predominante'`: idioma mayoritario).

Las tres piezas (cliente OCR, heurística de etiqueta, detector de idioma) están
detrás de interfaces y se pueden inyectar como tercer argumento (`deps`) para
testear sin red.

### Endpoint `POST /analizar`

Wrapper delgado sobre `analizarProducto`. Valida el body con `zod`.

Request:

```json
{
  "urls": ["https://.../img1.jpg", "https://.../img2.jpg"],
  "config": { "modo": "contiene" }
}
```

- `urls`: `string | string[]`.
- `config`: `Partial<Config>` opcional.
- Tope de URLs por request: `MAX_URLS` (default 20).

Response `200` (`ResultadoProducto`):

```json
{
  "etiquetas": [
    { "url": "https://.../etiqueta-trasera.jpg", "idiomas": ["en", "es"] }
  ],
  "tieneEtiquetaEnIngles": true
}
```

Códigos de estado:

| Código | Significado |
|---|---|
| `200` | Análisis completado (las imágenes que fallaron simplemente no aparecen en `etiquetas`). |
| `400` | Body inválido (falta `urls`, tipo incorrecto, JSON malformado, config inválida). |
| `401` | Falta/incorrecta la `x-api-key` (solo si `API_KEY` está configurada). |
| `503` | El microservicio PaddleOCR está caído o inaccesible. |
| `504` | Timeout global (punto de extensión reservado). |
| `500` | Error inesperado. |

Ejemplo:

```bash
curl -X POST http://localhost:3000/analizar \
  -H 'content-type: application/json' \
  -d '{"urls":["https://.../etiqueta.jpg"],"config":{"modo":"contiene"}}'
```

### Configuración (`Config`)

| Campo | Default | Descripción |
|---|---|---|
| `modo` | `'contiene'` | `'contiene'` (alguna región en inglés) o `'predominante'` (idioma mayoritario). |
| `paddleOcrUrl` | `http://localhost:8080/ocr` | Endpoint del microservicio OCR. |
| `idiomasCandidatos` | `['eng','spa']` | `franc.only` en ISO 639-3. |
| `pesosEtiqueta` | `{textoCorrido:.30, comas:.30, tokens:.25, palabras:.10, cobertura:.05}` | Pesos del score (suman 1). |
| `objetivoPalabrasPorRegion` | `4` | Saturación del factor texto-corrido (palabras/región). |
| `objetivoComas` | `3` | Saturación del factor densidad de comas/listas. |
| `tokensRegulatorios` | (lista multilingüe) | Vocabulario regulatorio (match **fuzzy**). Sin tokens de frente de pack. |
| `umbralFuzzyToken` | `0.7` | Ratio de Levenshtein mínimo para contar un token. |
| `umbralEtiqueta` | `0.5` | Score normalizado mínimo para `esEtiqueta`. |
| `minEvidenciaFallback` | `0.15` | Piso de score para promover por fallback (además exige evidencia regulatoria). |
| `minRegiones` | `6` | Informativo (telemetría). |
| `minPalabras` | `20` | Normaliza el factor `palabras`; también informativo. |
| `minCobertura` | `0.08` | Informativo (telemetría). |
| `concurrencia` | `2` | Imágenes procesadas en paralelo (OCR en CPU es costoso). |
| `timeoutMs` | `30000` | Timeout por operación (descarga / OCR). |
| `maxLadoLargoPx` | `1600` | Redimensiona solo si el lado largo lo supera. |
| `cortocircuito` | `false` | Si hay una etiqueta en inglés, no procesa el resto. |

### Discriminador de etiqueta (heurística regulatoria)

Una **etiqueta** aquí es un **panel regulatorio** (lista de ingredientes, información
nutrimental, instrucciones de conservación/uso, alérgenos, lote/caducidad,
fabricante/distribuidor), **no** el frente de marketing (marca, nombre, peso neto,
claims). El score normalizado `0..1` pondera señales que **distinguen ambos casos y
sobreviven al OCR degradado**:

| Factor | Peso | Por qué |
|---|---|---|
| **Texto corrido** (palabras/región) | 0.30 | Un panel son regiones largas; un frente, palabras sueltas cortas. |
| **Densidad de comas/listas** (`, ;`) | 0.30 | Las listas de ingredientes tienen muchas comas; la posición de las comas aguanta aunque el reconocimiento falle. |
| **Tokens regulatorios (fuzzy)** | 0.25 | Vocabulario de panel, con match por distancia de edición para tolerar OCR sucio. |
| **Total de palabras** | 0.10 | Señal secundaria de densidad. |
| **Cobertura** (área de texto) | 0.05 | Señal débil. |
| ~~nº de regiones~~ | — | **Excluido a propósito**: era el que disparaba el falso positivo del frente. |

`esEtiqueta = score ≥ umbralEtiqueta`. Los pesos, objetivos y vocabulario son
configurables (ver tabla de `Config`).

> Este diseño surgió de un caso real (lata de pasta de tomate): el **frente** daba
> falso positivo (bajaba de ~0.52 a **0.18** con la nueva fórmula) y el **panel** daba
> falso negativo por OCR de bajo contraste (resuelto con la detección en dos pasadas).

### Notas de diseño

- **Idiomas**: `franc` trabaja en ISO 639-3; el campo público `idiomas` se devuelve
  en ISO 639-1 (predominante primero). Sobre texto OCR degradado la detección de
  idioma es best-effort.
- **Fallos por imagen** (URL inválida, 404, no-imagen): la imagen se descarta y no
  aparece en `etiquetas`; el batch continúa. **Fallo de infra** (OCR caído) → aborta
  el batch (`503`).
- **Fallback de etiqueta**: si ninguna imagen supera `umbralEtiqueta`, se promueve
  la(s) candidata(s) de mayor score **que tengan evidencia regulatoria** (comas,
  vocabulario o texto corrido) y superen `minEvidenciaFallback`. Así un producto de
  puro marketing no fuerza una etiqueta inexistente.
- **v1 es síncrono**. Un modo asíncrono (job + polling/webhook) queda como
  extensión futura, sin implementar.
- **Auth**: define `API_KEY` para exigir header `x-api-key`. Opcional en v1.
```
