import { crearApp } from './crearApp.js';

// v1 is synchronous: each request waits for the full analysis. Because CPU OCR
// can be slow on large batches, a future async mode (job id + polling/webhook)
// is a natural extension — not implemented here.

const PORT = Number(process.env.PORT ?? 3000);
const MAX_URLS = Number(process.env.MAX_URLS ?? 20);
const API_KEY = process.env.API_KEY || undefined;

const app = crearApp({ maxUrls: MAX_URLS, apiKey: API_KEY });

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[orchestrator] POST /analizar escuchando en http://localhost:${PORT}`);
});
