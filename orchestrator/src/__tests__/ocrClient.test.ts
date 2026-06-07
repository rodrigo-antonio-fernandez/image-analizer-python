import { jest } from '@jest/globals';
import { mergeConfig } from '../config.js';
import { ErrorOcr, HttpOcrClient } from '../ocrClient.js';
import type { ImagenDescargada } from '../types.js';

const cfg = mergeConfig({ paddleOcrUrl: 'http://ocr.test/ocr', timeoutMs: 1000 });
const imagen: ImagenDescargada = { url: 'http://x/a.jpg', base64: 'AAAA', contentType: 'image/jpeg' };
const client = new HttpOcrClient();

function respuestaOk(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers(),
  } as unknown as Response;
}

describe('HttpOcrClient', () => {
  afterEach(() => {
    // @ts-expect-error reset injected mock
    delete global.fetch;
  });

  it('valida y devuelve una respuesta OCR correcta', async () => {
    const body = {
      regiones: [{ texto: 'Ingredients', confianza: 0.98, bbox: [[0, 0], [1, 0], [1, 1], [0, 1]] }],
      anchoImagen: 1200,
      altoImagen: 1600,
    };
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue(respuestaOk(body));

    const r = await client.reconocer(imagen, cfg);
    expect(r.anchoImagen).toBe(1200);
    expect(r.regiones).toHaveLength(1);
    expect(r.regiones[0]!.texto).toBe('Ingredients');
    expect(global.fetch).toHaveBeenCalledWith('http://ocr.test/ocr', expect.objectContaining({ method: 'POST' }));
  });

  it('marca esInfra=true cuando el servicio es inalcanzable', async () => {
    global.fetch = jest.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    await expect(client.reconocer(imagen, cfg)).rejects.toMatchObject({
      name: 'ErrorOcr',
      esInfra: true,
    });
  });

  it('marca esInfra=true ante un 5xx del servicio', async () => {
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue(respuestaOk({ detail: 'boom' }, 500));
    await expect(client.reconocer(imagen, cfg)).rejects.toMatchObject({ esInfra: true });
  });

  it('marca esInfra=false ante un 422 (imagen no decodificable)', async () => {
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue(respuestaOk({ detail: 'bad image' }, 422));
    await expect(client.reconocer(imagen, cfg)).rejects.toMatchObject({
      name: 'ErrorOcr',
      esInfra: false,
    });
  });

  it('falla (esInfra=true) si la respuesta no cumple el contrato zod', async () => {
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue(respuestaOk({ regiones: 'no-array' }));
    const err = await client.reconocer(imagen, cfg).catch((e) => e);
    expect(err).toBeInstanceOf(ErrorOcr);
    expect(err.esInfra).toBe(true);
  });
});
