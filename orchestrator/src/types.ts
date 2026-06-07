// Public contract types + internal seams for the orchestrator.
// No barrel files: import directly from this module.

// ── DTOs of the OCR microservice (Stage 1 contract) ──
export interface RegionOcr {
  texto: string;
  confianza: number; // 0..1
  bbox: [[number, number], [number, number], [number, number], [number, number]];
}

export interface RespuestaOcr {
  regiones: RegionOcr[];
  anchoImagen: number;
  altoImagen: number;
}

// ── Public result contract (simplified output) ──
// Only the images classified as labels, each with the languages present in the
// label (predominant first; both when bilingual). Plus a product-level flag.
export interface EtiquetaDetectada {
  url: string;
  idiomas: string[]; // ISO 639-1, e.g. ["en","es"] — predominant first
}

export interface ResultadoProducto {
  etiquetas: EtiquetaDetectada[];
  tieneEtiquetaEnIngles: boolean;
}

// Internal per-image analysis. Produced by the pipeline, consumed by the
// aggregation step; NOT part of the public output.
export interface ResultadoImagen {
  url: string;
  esEtiqueta: boolean;
  confianzaEtiqueta: number; // 0..1 — normalized heuristic score
  confianzaOcr: number; // 0..1 — mean confidence of OCR regions
  textoExtraido: string;
  idiomasDetectados: string[]; // ISO 639-1, e.g. ["en","es"]
  idiomaPredominante: string | null; // ISO 639-1 or null
  contieneIngles: boolean;
  enIngles: boolean; // whether this label counts as "in English" per config.modo
  error?: string;
}

// ── Config ──
export type Modo = 'contiene' | 'predominante';

// Weights of each factor in the normalized 0..1 label score. Must sum to 1.
// Structural signals (running text, comma/list density) dominate because they
// survive noisy OCR on low-res thumbnails; region count is intentionally NOT a
// scoring factor (it was the driver of marketing-front false positives).
export interface PesosEtiqueta {
  textoCorrido: number; // words-per-region (running text vs short branding)
  comas: number; // comma/list density (ingredient lists)
  tokens: number; // fuzzy regulatory vocabulary
  palabras: number; // total word count
  cobertura: number; // text area / image area
}

export interface Config {
  modo: Modo; // default 'contiene'
  paddleOcrUrl: string; // default 'http://localhost:8080/ocr'
  idiomasCandidatos: string[]; // franc `only` (ISO 639-3), default ['eng','spa']
  // label heuristic — scoring
  pesosEtiqueta: PesosEtiqueta;
  objetivoPalabrasPorRegion: number; // saturation target for running text, default 4
  objetivoComas: number; // saturation target for comma/list density, default 3
  tokensRegulatorios: string[]; // multilingual regulatory vocabulary (fuzzy-matched)
  umbralFuzzyToken: number; // min Levenshtein ratio for a token hit, default 0.7
  umbralEtiqueta: number; // default 0.5 (over normalized score)
  // label heuristic — informational thresholds (telemetry + word normalization)
  minRegiones: number; // default 6
  minPalabras: number; // default 20 (also normalizes the `palabras` factor)
  minCobertura: number; // default 0.08
  // within-product fallback: a candidate is promotable only if its score clears
  // this floor AND it shows minimal regulatory evidence (commas/tokens/running text).
  minEvidenciaFallback: number; // default 0.15
  // pipeline
  concurrencia: number; // default 2 (CPU OCR is expensive)
  timeoutMs: number; // default 30000
  maxLadoLargoPx: number; // default 1600
  cortocircuito: boolean; // default false
}

// ── Mockable seams ──
export interface ImagenDescargada {
  url: string;
  base64: string;
  contentType: string;
}

export interface FactoresEtiqueta {
  nRegiones: number; // reported for telemetry; NOT a scoring factor
  nPalabras: number;
  palabrasPorRegion: number; // running-text density
  nComas: number; // comma + semicolon count (list density)
  cobertura: number;
  fuerzaTokens: number; // 0..1 fuzzy regulatory token strength
  tieneEvidenciaRegulatoria: boolean; // gate for the within-product fallback
}

export interface ResultadoEtiqueta {
  score: number; // 0..1 → confianzaEtiqueta
  esEtiqueta: boolean;
  factores: FactoresEtiqueta;
}

export interface ResultadoIdioma {
  idiomasDetectados: string[]; // ISO 639-1
  idiomaPredominante: string | null; // ISO 639-1
  contieneIngles: boolean;
}

export interface OcrClient {
  reconocer(img: ImagenDescargada, cfg: Config): Promise<RespuestaOcr>;
}

export interface ClasificadorEtiqueta {
  clasificar(ocr: RespuestaOcr, cfg: Config): ResultadoEtiqueta;
}

export interface DetectorIdioma {
  detectar(regiones: RegionOcr[], cfg: Config): ResultadoIdioma;
}

export interface Deps {
  ocr: OcrClient;
  clasificador: ClasificadorEtiqueta;
  idioma: DetectorIdioma;
  // Injected so tests can stub network download without touching global fetch.
  descargar(url: string, cfg: Config): Promise<ImagenDescargada>;
}

// ── Error taxonomy (lets the HTTP layer map to status codes) ──
export type TipoErrorOrquestador = 'ocr_inaccesible' | 'timeout_global' | 'inesperado';

export class ErrorOrquestador extends Error {
  constructor(
    public readonly tipo: TipoErrorOrquestador,
    message: string,
  ) {
    super(message);
    this.name = 'ErrorOrquestador';
  }
}
