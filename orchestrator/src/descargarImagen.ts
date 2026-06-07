import type { Config, ImagenDescargada } from './types.js';

// Thrown when a single image cannot be fetched/validated. The orchestrator
// catches this per-image and records it in ResultadoImagen.error — it does NOT
// abort the batch.
export class ErrorDescarga extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErrorDescarga';
  }
}

function esContentTypeImagen(contentType: string | null): contentType is string {
  return !!contentType && contentType.toLowerCase().startsWith('image/');
}

/**
 * Downloads an image URL and returns it base64-encoded plus its content-type.
 * Validates that the response is OK and looks like an image. Uses native fetch
 * (Node 18+). Per-image timeout is governed by config.timeoutMs.
 */
export async function descargarImagen(url: string, cfg: Config): Promise<ImagenDescargada> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ErrorDescarga(`URL inválida: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ErrorDescarga(`Protocolo no soportado (${parsed.protocol}) en ${url}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  let resp: Response;
  try {
    resp = await fetch(url, { signal: controller.signal, redirect: 'follow' });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ErrorDescarga(`Timeout al descargar la imagen (${cfg.timeoutMs}ms): ${url}`);
    }
    throw new ErrorDescarga(`No se pudo descargar la imagen: ${url} (${(err as Error).message})`);
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    throw new ErrorDescarga(`HTTP ${resp.status} al descargar ${url}`);
  }

  const contentType = resp.headers.get('content-type');
  if (!esContentTypeImagen(contentType)) {
    throw new ErrorDescarga(
      `El recurso no es una imagen (content-type: ${contentType ?? 'desconocido'}): ${url}`,
    );
  }

  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength === 0) {
    throw new ErrorDescarga(`La imagen está vacía: ${url}`);
  }

  return {
    url,
    base64: buf.toString('base64'),
    contentType: contentType.split(';')[0]!.trim(),
  };
}
