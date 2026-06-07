import { analizarProducto } from '../analizarProducto.js';
import { ErrorDescarga } from '../descargarImagen.js';
import { ErrorOcr } from '../ocrClient.js';
import { type Deps, ErrorOrquestador, type RespuestaOcr } from '../types.js';
import {
  OCR_ETIQUETA_BILINGUE,
  OCR_ETIQUETA_ESPANOL,
  OCR_ETIQUETA_INGLES,
  OCR_FRENTE_YEYA,
  OCR_NO_ETIQUETA,
  OCR_PANEL_YEYA,
  OCR_SIN_TEXTO,
} from './fixtures.js';

// Deps that stub network: download always succeeds; OCR returns a canned
// response (or throws) per URL. Real classifier + detector run (integration).
function depsCon(mapa: Record<string, RespuestaOcr | Error>): Partial<Deps> {
  return {
    descargar: async (url) => ({ url, base64: 'x', contentType: 'image/jpeg' }),
    ocr: {
      reconocer: async (img) => {
        const v = mapa[img.url];
        if (v instanceof Error) throw v;
        if (!v) throw new Error(`URL no mapeada en el test: ${img.url}`);
        return v;
      },
    },
  };
}

const urlsEtiqueta = (r: { etiquetas: { url: string }[] }) => r.etiquetas.map((e) => e.url);

describe('analizarProducto', () => {
  it('detecta una etiqueta en inglés y reporta el idioma', async () => {
    const r = await analizarProducto('u-en', undefined, depsCon({ 'u-en': OCR_ETIQUETA_INGLES }));
    expect(r.etiquetas).toHaveLength(1);
    expect(r.etiquetas[0]!.url).toBe('u-en');
    expect(r.etiquetas[0]!.idiomas).toContain('en');
    expect(r.tieneEtiquetaEnIngles).toBe(true);
  });

  it('detecta una etiqueta en español (no en inglés)', async () => {
    const r = await analizarProducto(['u-es'], undefined, depsCon({ 'u-es': OCR_ETIQUETA_ESPANOL }));
    expect(r.etiquetas).toHaveLength(1);
    expect(r.etiquetas[0]!.idiomas[0]).toBe('es'); // predominante primero
    expect(r.etiquetas[0]!.idiomas).not.toContain('en');
    expect(r.tieneEtiquetaEnIngles).toBe(false);
  });

  it('excluye de etiquetas una imagen que no es etiqueta', async () => {
    const r = await analizarProducto(
      ['u-en', 'u-foto'],
      undefined,
      depsCon({ 'u-en': OCR_ETIQUETA_INGLES, 'u-foto': OCR_NO_ETIQUETA }),
    );
    expect(urlsEtiqueta(r)).toEqual(['u-en']);
  });

  it('maneja una etiqueta multilingüe EN/ES (devuelve ambos idiomas)', async () => {
    const r = await analizarProducto(['u-bi'], undefined, depsCon({ 'u-bi': OCR_ETIQUETA_BILINGUE }));
    expect(r.etiquetas[0]!.idiomas).toEqual(expect.arrayContaining(['en', 'es']));
    expect(r.tieneEtiquetaEnIngles).toBe(true); // modo 'contiene'
  });

  it('en modo "predominante" una etiqueta mayoritariamente en español no cuenta como inglés', async () => {
    const r = await analizarProducto(
      ['u-es'],
      { modo: 'predominante' },
      depsCon({ 'u-es': OCR_ETIQUETA_ESPANOL }),
    );
    expect(r.etiquetas[0]!.idiomas[0]).toBe('es');
    expect(r.tieneEtiquetaEnIngles).toBe(false);
  });

  it('una URL inválida no rompe el batch: el resto se analiza igual', async () => {
    const deps: Partial<Deps> = {
      descargar: async (url) => {
        if (url === 'u-mala') throw new ErrorDescarga('URL inválida: u-mala');
        return { url, base64: 'x', contentType: 'image/jpeg' };
      },
      ocr: { reconocer: async () => OCR_ETIQUETA_INGLES },
    };
    const r = await analizarProducto(['u-mala', 'u-en'], undefined, deps);
    // La imagen fallida no aparece; la buena sí se detecta como etiqueta.
    expect(urlsEtiqueta(r)).toEqual(['u-en']);
  });

  it('aborta el batch con ErrorOrquestador(ocr_inaccesible) si el servicio OCR está caído', async () => {
    const r = analizarProducto(
      ['u-en'],
      undefined,
      depsCon({ 'u-en': new ErrorOcr('connection refused', true) }),
    );
    await expect(r).rejects.toBeInstanceOf(ErrorOrquestador);
    await expect(r).rejects.toMatchObject({ tipo: 'ocr_inaccesible' });
  });

  it('un OCR que rechaza una imagen (422) no aborta: el resto continúa', async () => {
    const r = await analizarProducto(
      ['u-bad', 'u-en'],
      undefined,
      depsCon({
        'u-bad': new ErrorOcr('imagen no decodificable', false),
        'u-en': OCR_ETIQUETA_INGLES,
      }),
    );
    expect(urlsEtiqueta(r)).toEqual(['u-en']);
  });

  it('una respuesta sin texto no produce etiqueta', async () => {
    const r = await analizarProducto('u-vacia', undefined, depsCon({ 'u-vacia': OCR_SIN_TEXTO }));
    expect(r.etiquetas).toHaveLength(0);
    expect(r.tieneEtiquetaEnIngles).toBe(false);
  });

  it('NO promueve un frente de marketing por fallback (sin evidencia regulatoria)', async () => {
    const r = await analizarProducto(
      ['u-foto', 'u-frente'],
      undefined,
      depsCon({ 'u-foto': OCR_NO_ETIQUETA, 'u-frente': OCR_FRENTE_YEYA }),
    );
    expect(r.etiquetas).toHaveLength(0);
  });

  it('fallback: promueve un panel regulatorio que no supera el umbral pero tiene evidencia', async () => {
    const r = await analizarProducto('u-panel', undefined, depsCon({ 'u-panel': OCR_PANEL_YEYA }));
    expect(urlsEtiqueta(r)).toEqual(['u-panel']);
  });

  it('caso real YEYA: detecta el panel como etiqueta y descarta el frente', async () => {
    const r = await analizarProducto(
      ['u-frente', 'u-panel'],
      undefined,
      depsCon({ 'u-frente': OCR_FRENTE_YEYA, 'u-panel': OCR_PANEL_YEYA }),
    );
    expect(urlsEtiqueta(r)).toEqual(['u-panel']);
    expect(urlsEtiqueta(r)).not.toContain('u-frente');
  });

  it('cortocircuito: deja de procesar tras hallar una etiqueta en inglés', async () => {
    const r = await analizarProducto(
      ['u-en1', 'u-en2'],
      { concurrencia: 1, cortocircuito: true },
      depsCon({ 'u-en1': OCR_ETIQUETA_INGLES, 'u-en2': OCR_ETIQUETA_INGLES }),
    );
    // Solo se procesó la primera → una sola etiqueta.
    expect(urlsEtiqueta(r)).toEqual(['u-en1']);
    expect(r.tieneEtiquetaEnIngles).toBe(true);
  });
});
