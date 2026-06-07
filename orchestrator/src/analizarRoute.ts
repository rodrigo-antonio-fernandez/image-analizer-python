import type { Request, Response } from 'express';
import { z } from 'zod';
import { analizarProducto } from './analizarProducto.js';
import { configSchema } from './config.js';
import { type Config, ErrorOrquestador, type ResultadoProducto } from './types.js';

// Signature of the orchestrator the route delegates to. Injectable for tests.
export type FnAnalizar = (
  urls: string | string[],
  config?: Partial<Config>,
) => Promise<ResultadoProducto>;

export interface OpcionesRuta {
  analizar?: FnAnalizar;
  maxUrls?: number;
}

const bodySchema = z
  .object({
    urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
    config: configSchema.optional(),
  })
  .strict();

/**
 * Builds the POST /analizar handler. Thin wrapper over analizarProducto: it
 * validates the body with zod, calls the orchestrator, and maps errors to
 * status codes. No business logic.
 */
export function crearAnalizarHandler(opciones: OpcionesRuta = {}) {
  const analizar = opciones.analizar ?? analizarProducto;
  const maxUrls = opciones.maxUrls ?? 20;

  return async function analizarHandler(req: Request, res: Response): Promise<void> {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Body inválido',
        detalles: parsed.error.issues,
      });
      return;
    }

    const { urls, config } = parsed.data;
    const cantidad = Array.isArray(urls) ? urls.length : 1;
    if (cantidad > maxUrls) {
      res.status(400).json({
        error: `Demasiadas URLs: ${cantidad}. El máximo por request es ${maxUrls}.`,
      });
      return;
    }

    try {
      const resultado = await analizar(urls, config);
      res.status(200).json(resultado);
    } catch (err) {
      if (err instanceof ErrorOrquestador) {
        switch (err.tipo) {
          case 'ocr_inaccesible':
            res.status(503).json({
              error: 'El servicio de OCR (PaddleOCR) no está accesible.',
              detalle: err.message,
              accion:
                'Verifica que el microservicio esté levantado (docker run / uvicorn) y que PADDLE_OCR_URL apunte a él.',
            });
            return;
          case 'timeout_global':
            res.status(504).json({ error: 'Timeout global del análisis.', detalle: err.message });
            return;
          default:
            res.status(500).json({ error: 'Error inesperado.', detalle: err.message });
            return;
        }
      }
      res.status(500).json({ error: 'Error inesperado.', detalle: (err as Error).message });
    }
  };
}
