import {
  ClasificadorEtiquetaDensidad,
  confianzaMediaOcr,
  textoConcatenado,
} from './clasificadorEtiqueta.js';
import { mergeConfig } from './config.js';
import { descargarImagen, ErrorDescarga } from './descargarImagen.js';
import { DetectorIdiomaFranc } from './detectorIdioma.js';
import { ErrorOcr, HttpOcrClient } from './ocrClient.js';
import {
  type Config,
  type Deps,
  type EtiquetaDetectada,
  ErrorOrquestador,
  type ResultadoImagen,
  type ResultadoProducto,
} from './types.js';

function defaultDeps(): Deps {
  return {
    ocr: new HttpOcrClient(),
    clasificador: new ClasificadorEtiquetaDensidad(),
    idioma: new DetectorIdiomaFranc(),
    descargar: descargarImagen,
  };
}

function normalizarUrls(urls: string | string[]): string[] {
  return Array.isArray(urls) ? urls : [urls];
}

function chunk<T>(items: T[], tam: number): T[][] {
  const grupos: T[][] = [];
  for (let i = 0; i < items.length; i += tam) {
    grupos.push(items.slice(i, i + tam));
  }
  return grupos;
}

// Pairs the public result with the (internal) regulatory-evidence flag, which
// the within-product fallback needs but which does not belong in the public
// contract.
interface ParImagen {
  resultado: ResultadoImagen;
  evidencia: boolean;
}

function parConError(url: string, error: string): ParImagen {
  return {
    resultado: {
      url,
      esEtiqueta: false,
      confianzaEtiqueta: 0,
      confianzaOcr: 0,
      textoExtraido: '',
      idiomasDetectados: [],
      idiomaPredominante: null,
      contieneIngles: false,
      enIngles: false,
      error,
    },
    evidencia: false,
  };
}

async function procesarImagen(
  url: string,
  cfg: Config,
  deps: Deps,
): Promise<ParImagen> {
  // ── Download (per-image failures do not abort the batch) ──
  let imagen;
  try {
    imagen = await deps.descargar(url, cfg);
  } catch (err) {
    if (err instanceof ErrorDescarga) return parConError(url, err.message);
    return parConError(url, `Error al descargar: ${(err as Error).message}`);
  }

  // ── OCR (infra failure aborts the batch; per-image OCR failure does not) ──
  let ocr;
  try {
    ocr = await deps.ocr.reconocer(imagen, cfg);
  } catch (err) {
    if (err instanceof ErrorOcr) {
      if (err.esInfra) {
        // Service down / unreachable / timeout / bad contract → whole batch fails.
        throw new ErrorOrquestador('ocr_inaccesible', err.message);
      }
      // e.g. 422: this specific image was not decodable by the service.
      return parConError(url, err.message);
    }
    throw new ErrorOrquestador('inesperado', `Error inesperado en OCR: ${(err as Error).message}`);
  }

  // ── Stage 2: label heuristic ──
  const etiqueta = deps.clasificador.clasificar(ocr, cfg);
  // ── Stage 3: language detection ──
  const idioma = deps.idioma.detectar(ocr.regiones, cfg);

  const enIngles =
    cfg.modo === 'contiene' ? idioma.contieneIngles : idioma.idiomaPredominante === 'en';

  return {
    resultado: {
      url,
      esEtiqueta: etiqueta.esEtiqueta,
      confianzaEtiqueta: etiqueta.score,
      confianzaOcr: confianzaMediaOcr(ocr.regiones),
      textoExtraido: textoConcatenado(ocr.regiones),
      idiomasDetectados: idioma.idiomasDetectados,
      idiomaPredominante: idioma.idiomaPredominante,
      contieneIngles: idioma.contieneIngles,
      enIngles,
    },
    evidencia: etiqueta.factores.tieneEvidenciaRegulatoria,
  };
}

// Within-product fallback: if no image cleared umbralEtiqueta, the densest
// candidate(s) are still likely the label. Promote the top scorer(s) (ties
// within 5%) — but ONLY among candidates that show minimal regulatory evidence
// and clear the evidence floor, so a marketing front is never promoted. Mutates
// esEtiqueta in place.
function aplicarFallbackRanking(pares: ParImagen[], cfg: Config): void {
  if (pares.some((p) => p.resultado.esEtiqueta)) return;

  const candidatas = pares.filter(
    (p) =>
      !p.resultado.error &&
      p.evidencia &&
      p.resultado.confianzaEtiqueta >= cfg.minEvidenciaFallback,
  );
  if (candidatas.length === 0) return;

  const maxScore = Math.max(...candidatas.map((p) => p.resultado.confianzaEtiqueta));
  for (const p of candidatas) {
    if (p.resultado.confianzaEtiqueta >= maxScore * 0.95) {
      p.resultado.esEtiqueta = true;
    }
  }
}

/**
 * Analyzes a product (one or more image URLs): determines which images are
 * labels and which of those labels are in English.
 *
 * - Per-image failures are recorded in ResultadoImagen.error; the batch continues.
 * - OCR-service infra failures abort the batch with ErrorOrquestador('ocr_inaccesible').
 * - `deps` lets callers/tests inject mock OCR client, classifier, detector, downloader.
 */
export async function analizarProducto(
  urls: string | string[],
  config?: Partial<Config>,
  deps?: Partial<Deps>,
): Promise<ResultadoProducto> {
  const cfg = mergeConfig(config);
  const d: Deps = { ...defaultDeps(), ...(deps ?? {}) };

  const lista = normalizarUrls(urls);
  const pares: ParImagen[] = [];

  // Process in batches of `concurrencia` (CPU OCR is the bottleneck). With
  // cortocircuito, stop launching batches once an English label is found.
  for (const grupo of chunk(lista, Math.max(1, cfg.concurrencia))) {
    const resultados = await Promise.all(grupo.map((url) => procesarImagen(url, cfg, d)));
    pares.push(...resultados);
    if (cfg.cortocircuito && resultados.some((p) => p.resultado.esEtiqueta && p.resultado.enIngles)) {
      break;
    }
  }

  aplicarFallbackRanking(pares, cfg);

  const etiquetasImg = pares.map((p) => p.resultado).filter((r) => r.esEtiqueta);
  const etiquetas: EtiquetaDetectada[] = etiquetasImg.map((r) => ({
    url: r.url,
    idiomas: idiomasOrdenados(r),
  }));

  return {
    etiquetas,
    // Uses the per-image enIngles, which honors config.modo ('contiene' vs
    // 'predominante'), so the flag stays consistent with the configured criterion.
    tieneEtiquetaEnIngles: etiquetasImg.some((r) => r.enIngles),
  };
}

// Languages present in a label, predominant first, without duplicates.
function idiomasOrdenados(r: ResultadoImagen): string[] {
  const pred = r.idiomaPredominante;
  if (!pred) return [...r.idiomasDetectados];
  return [pred, ...r.idiomasDetectados.filter((i) => i !== pred)];
}
