import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { crearAnalizarHandler, type OpcionesRuta } from './analizarRoute.js';

export interface OpcionesApp extends OpcionesRuta {
  // If set, POST /analizar requires header `x-api-key: <apiKey>`. Extension point
  // for exposing the endpoint outside the internal network.
  apiKey?: string;
}

/**
 * Express app factory. Returns the configured app WITHOUT calling .listen(), so
 * it can be driven directly by supertest in tests.
 */
export function crearApp(opciones: OpcionesApp = {}): Express {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  if (opciones.apiKey) {
    const clave = opciones.apiKey;
    app.use('/analizar', (req: Request, res: Response, next: NextFunction) => {
      if (req.header('x-api-key') !== clave) {
        res.status(401).json({ error: 'API key inválida o ausente.' });
        return;
      }
      next();
    });
  }

  app.post('/analizar', crearAnalizarHandler(opciones));

  // Catches malformed JSON (express.json throws a SyntaxError with status 400)
  // and any error bubbling out of middleware → 400 / 500.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'JSON malformado en el body.' });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'JSON malformado en el body.' });
      return;
    }
    res.status(500).json({ error: 'Error inesperado.', detalle: (err as Error)?.message });
  });

  return app;
}
