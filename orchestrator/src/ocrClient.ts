import { z } from 'zod';
import type { Config, ImagenDescargada, OcrClient, RespuestaOcr } from './types.js';

// Raised when an /ocr call fails. `esInfra` distinguishes:
//  - true  → service unreachable, timeout, 5xx, or invalid payload. This is an
//            INFRA failure affecting the whole batch; the orchestrator surfaces
//            it as ErrorOrquestador('ocr_inaccesible') → HTTP 502/503.
//  - false → the service rejected THIS image (e.g. 422 undecodable). Per-image
//            error; the batch continues.
export class ErrorOcr extends Error {
  constructor(
    message: string,
    public readonly esInfra: boolean = true,
  ) {
    super(message);
    this.name = 'ErrorOcr';
  }
}

// zod schema mirroring the FastAPI RespuestaOcr (ocr-service/schemas.py).
const puntoSchema = z.tuple([z.number(), z.number()]);
const regionSchema = z.object({
  texto: z.string(),
  confianza: z.number().min(0).max(1),
  bbox: z.tuple([puntoSchema, puntoSchema, puntoSchema, puntoSchema]),
});
const respuestaOcrSchema = z.object({
  regiones: z.array(regionSchema),
  anchoImagen: z.number().int().nonnegative(),
  altoImagen: z.number().int().nonnegative(),
});

/**
 * HTTP client for the PaddleOCR microservice. Sends the image as base64 JSON to
 * POST {paddleOcrUrl} and validates the response with zod.
 */
export class HttpOcrClient implements OcrClient {
  async reconocer(img: ImagenDescargada, cfg: Config): Promise<RespuestaOcr> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

    let resp: Response;
    try {
      resp = await fetch(cfg.paddleOcrUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          imagen_base64: img.base64,
          max_lado_largo_px: cfg.maxLadoLargoPx,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ErrorOcr(
          `Timeout (${cfg.timeoutMs}ms) contactando el servicio OCR en ${cfg.paddleOcrUrl}.`,
        );
      }
      throw new ErrorOcr(
        `No se pudo contactar el servicio PaddleOCR en ${cfg.paddleOcrUrl}. ` +
          `¿Está levantado? Arráncalo con docker (ver README) o uvicorn. ` +
          `Detalle: ${(err as Error).message}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      const cuerpo = await resp.text().catch(() => '');
      // 4xx (except 429) = this image was rejected → per-image error. 5xx/429 = infra.
      const esInfra = resp.status >= 500 || resp.status === 429;
      throw new ErrorOcr(
        `El servicio OCR respondió ${resp.status} en ${cfg.paddleOcrUrl}. ${cuerpo}`.trim(),
        esInfra,
      );
    }

    let json: unknown;
    try {
      json = await resp.json();
    } catch {
      throw new ErrorOcr(`El servicio OCR devolvió un cuerpo no-JSON desde ${cfg.paddleOcrUrl}.`);
    }

    const parsed = respuestaOcrSchema.safeParse(json);
    if (!parsed.success) {
      throw new ErrorOcr(
        `La respuesta del servicio OCR no cumple el contrato: ${parsed.error.message}`,
      );
    }
    return parsed.data;
  }
}
