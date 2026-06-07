import request from 'supertest';
import { crearApp } from '../crearApp.js';
import { ErrorOrquestador, type ResultadoProducto } from '../types.js';

const RESULTADO_OK: ResultadoProducto = {
  etiquetas: [{ url: 'http://x/a.jpg', idiomas: ['en', 'es'] }],
  tieneEtiquetaEnIngles: true,
};

describe('POST /analizar', () => {
  it('200: body válido devuelve el ResultadoProducto', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK });
    const res = await request(app)
      .post('/analizar')
      .send({ urls: ['http://x/a.jpg'], config: { modo: 'contiene' } });

    expect(res.status).toBe(200);
    expect(res.body.tieneEtiquetaEnIngles).toBe(true);
    expect(res.body.etiquetas).toHaveLength(1);
    expect(res.body.etiquetas[0].idiomas).toEqual(['en', 'es']);
  });

  it('200: acepta urls como string simple', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK });
    const res = await request(app).post('/analizar').send({ urls: 'http://x/a.jpg' });
    expect(res.status).toBe(200);
  });

  it('400: falta urls', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK });
    const res = await request(app).post('/analizar').send({ config: { modo: 'contiene' } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Body inválido');
    expect(res.body.detalles).toBeDefined();
  });

  it('400: config inválida (modo desconocido)', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK });
    const res = await request(app)
      .post('/analizar')
      .send({ urls: 'http://x/a.jpg', config: { modo: 'otro' } });
    expect(res.status).toBe(400);
  });

  it('400: JSON malformado', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK });
    const res = await request(app)
      .post('/analizar')
      .set('content-type', 'application/json')
      .send('{ esto no es json');
    expect(res.status).toBe(400);
  });

  it('400: excede el máximo de URLs por request', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK, maxUrls: 2 });
    const res = await request(app)
      .post('/analizar')
      .send({ urls: ['a', 'b', 'c'].map((s) => `http://x/${s}.jpg`) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Demasiadas URLs/);
  });

  it('503: el servicio OCR está caído', async () => {
    const app = crearApp({
      analizar: async () => {
        throw new ErrorOrquestador('ocr_inaccesible', 'connection refused');
      },
    });
    const res = await request(app).post('/analizar').send({ urls: 'http://x/a.jpg' });
    expect(res.status).toBe(503);
    expect(res.body.accion).toBeDefined();
  });

  it('500: error inesperado del orquestador', async () => {
    const app = crearApp({
      analizar: async () => {
        throw new Error('boom');
      },
    });
    const res = await request(app).post('/analizar').send({ urls: 'http://x/a.jpg' });
    expect(res.status).toBe(500);
  });

  it('401: con apiKey configurada, rechaza requests sin header', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK, apiKey: 'secreto' });
    const res = await request(app).post('/analizar').send({ urls: 'http://x/a.jpg' });
    expect(res.status).toBe(401);
  });

  it('200: con apiKey configurada, acepta el header correcto', async () => {
    const app = crearApp({ analizar: async () => RESULTADO_OK, apiKey: 'secreto' });
    const res = await request(app)
      .post('/analizar')
      .set('x-api-key', 'secreto')
      .send({ urls: 'http://x/a.jpg' });
    expect(res.status).toBe(200);
  });
});
