import type {
  ClasificadorEtiqueta,
  Config,
  FactoresEtiqueta,
  RegionOcr,
  RespuestaOcr,
  ResultadoEtiqueta,
} from './types.js';

function contarPalabras(texto: string): number {
  const t = texto.trim();
  if (!t) return 0;
  return t.split(/\s+/).length;
}

function areaBbox(bbox: RegionOcr['bbox']): number {
  // Shoelace formula over the four polygon corners — robust to rotated boxes.
  let suma = 0;
  for (let i = 0; i < bbox.length; i++) {
    const [x1, y1] = bbox[i]!;
    const [x2, y2] = bbox[(i + 1) % bbox.length]!;
    suma += x1 * y2 - x2 * y1;
  }
  return Math.abs(suma) / 2;
}

export function textoConcatenado(regiones: RegionOcr[]): string {
  return regiones
    .map((r) => r.texto.trim())
    .filter(Boolean)
    .join('\n');
}

export function confianzaMediaOcr(regiones: RegionOcr[]): number {
  if (regiones.length === 0) return 0;
  const suma = regiones.reduce((acc, r) => acc + r.confianza, 0);
  return suma / regiones.length;
}

// ── Fuzzy regulatory-token matching ──
// Levenshtein distance (iterative DP). Small inputs (single words), no dependency.
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + costo);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length]!;
}

// Normalized similarity 0..1 (1 = identical).
function ratioSimilitud(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  return 1 - levenshtein(a, b) / max;
}

// Splits into lowercase alphanumeric words (keeps accented letters).
function palabrasNormalizadas(texto: string): string[] {
  return texto
    .toLowerCase()
    .split(/[^0-9a-záéíóúüñ]+/i)
    .filter(Boolean);
}

// True if `tokenWords` appears (fuzzily) as a consecutive window in `words`.
function contieneTokenFuzzy(words: string[], tokenWords: string[], umbral: number): boolean {
  const k = tokenWords.length;
  if (k === 0 || words.length < k) return false;
  for (let i = 0; i + k <= words.length; i++) {
    let suma = 0;
    for (let j = 0; j < k; j++) {
      suma += ratioSimilitud(words[i + j]!, tokenWords[j]!);
    }
    if (suma / k >= umbral) return true;
  }
  return false;
}

// Counts how many regulatory tokens fuzzily appear in the text.
function contarTokensRegulatorios(texto: string, cfg: Config): number {
  const words = palabrasNormalizadas(texto);
  if (words.length === 0) return 0;
  let hits = 0;
  for (const token of cfg.tokensRegulatorios) {
    const tokenWords = palabrasNormalizadas(token);
    if (contieneTokenFuzzy(words, tokenWords, cfg.umbralFuzzyToken)) hits++;
  }
  return hits;
}

function contarComas(texto: string): number {
  // Commas + semicolons: the separators of ingredient/regulatory lists.
  const m = texto.match(/[,;]/g);
  return m ? m.length : 0;
}

function saturar(valor: number, objetivo: number): number {
  if (objetivo <= 0) return valor > 0 ? 1 : 0;
  return Math.min(1, valor / objetivo);
}

/**
 * Density-based label heuristic, redesigned to detect REGULATORY panels (not
 * marketing fronts) and to survive noisy OCR on low-res thumbnails.
 *
 * Dominant signals — running-text density (words/region) and comma/list density —
 * separate a dense ingredient panel from a brand front made of short isolated
 * words. Fuzzy regulatory tokens add evidence when recognition is decent. Region
 * count is reported but deliberately excluded from the score.
 */
export class ClasificadorEtiquetaDensidad implements ClasificadorEtiqueta {
  clasificar(ocr: RespuestaOcr, cfg: Config): ResultadoEtiqueta {
    const nRegiones = ocr.regiones.length;
    const nPalabras = ocr.regiones.reduce((acc, r) => acc + contarPalabras(r.texto), 0);
    const palabrasPorRegion = nRegiones > 0 ? nPalabras / nRegiones : 0;

    const texto = textoConcatenado(ocr.regiones);
    const nComas = contarComas(texto);
    const nTokens = contarTokensRegulatorios(texto, cfg);
    // 1 hit → 0.5, 2+ hits → 1.0.
    const fuerzaTokens = Math.min(1, nTokens / 2);

    const areaImagen = ocr.anchoImagen * ocr.altoImagen;
    const areaTexto = ocr.regiones.reduce((acc, r) => acc + areaBbox(r.bbox), 0);
    const cobertura = areaImagen > 0 ? Math.min(1, areaTexto / areaImagen) : 0;

    const p = cfg.pesosEtiqueta;
    const score =
      p.textoCorrido * saturar(palabrasPorRegion, cfg.objetivoPalabrasPorRegion) +
      p.comas * saturar(nComas, cfg.objetivoComas) +
      p.tokens * fuerzaTokens +
      p.palabras * saturar(nPalabras, cfg.minPalabras) +
      p.cobertura * cobertura;

    // Minimal regulatory evidence: a list (commas), regulatory vocabulary, or
    // genuine running text. Gates the within-product fallback so a marketing
    // front (short words, no commas, no tokens) is never promoted to a label.
    const pisoTextoCorrido = cfg.objetivoPalabrasPorRegion * 0.75;
    const tieneEvidenciaRegulatoria =
      nComas > 0 || fuerzaTokens > 0 || palabrasPorRegion >= pisoTextoCorrido;

    const factores: FactoresEtiqueta = {
      nRegiones,
      nPalabras,
      palabrasPorRegion,
      nComas,
      cobertura,
      fuerzaTokens,
      tieneEvidenciaRegulatoria,
    };

    return {
      score,
      esEtiqueta: score >= cfg.umbralEtiqueta,
      factores,
    };
  }
}
