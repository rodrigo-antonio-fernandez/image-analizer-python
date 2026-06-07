import { ClasificadorEtiquetaDensidad, confianzaMediaOcr } from '../clasificadorEtiqueta.js';
import { mergeConfig } from '../config.js';
import {
  OCR_ETIQUETA_INGLES,
  OCR_FRENTE_YEYA,
  OCR_NO_ETIQUETA,
  OCR_PANEL_YEYA,
  OCR_SIN_TEXTO,
  ocr,
  region,
} from './fixtures.js';

const clasificador = new ClasificadorEtiquetaDensidad();
const cfg = mergeConfig();

describe('ClasificadorEtiquetaDensidad', () => {
  it('clasifica un panel regulatorio denso (con listas y vocabulario) como etiqueta', () => {
    const r = clasificador.clasificar(OCR_ETIQUETA_INGLES, cfg);
    expect(r.esEtiqueta).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(cfg.umbralEtiqueta);
    expect(r.factores.fuerzaTokens).toBeGreaterThan(0);
    expect(r.factores.nComas).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(1);
  });

  it('NO clasifica una imagen escasa sin comas ni vocabulario como etiqueta', () => {
    const r = clasificador.clasificar(OCR_NO_ETIQUETA, cfg);
    expect(r.esEtiqueta).toBe(false);
    expect(r.score).toBeLessThan(cfg.umbralEtiqueta);
    expect(r.factores.tieneEvidenciaRegulatoria).toBe(false);
  });

  it('devuelve score 0 y no-etiqueta cuando no hay texto', () => {
    const r = clasificador.clasificar(OCR_SIN_TEXTO, cfg);
    expect(r.esEtiqueta).toBe(false);
    expect(r.score).toBe(0);
    expect(r.factores.nPalabras).toBe(0);
  });

  it('reconoce vocabulario regulatorio (match fuzzy, case-insensitive)', () => {
    const conToken = ocr([region('INGREDIENTS: WATER, SUGAR, SALT', 0.9, 360, 40)]);
    const r = clasificador.clasificar(conToken, cfg);
    expect(r.factores.fuerzaTokens).toBeGreaterThan(0);
  });

  it('tolera OCR garbleado vía match fuzzy (citirc cid ~ citric acid... ingredientes)', () => {
    // "ingredientes" mal leído pero a distancia de edición corta debe matchear.
    const garble = ocr([region('ingredientess: agua azucar sal, acido citrico', 0.6, 460, 30)]);
    const r = clasificador.clasificar(garble, cfg);
    expect(r.factores.fuerzaTokens).toBeGreaterThan(0);
  });

  it('satura la cobertura en 1 aunque los bbox se superpongan', () => {
    const gigante = ocr([region('texto largo de prueba aqui', 0.9, 1000, 1000)]);
    const r = clasificador.clasificar(gigante, cfg);
    expect(r.factores.cobertura).toBeLessThanOrEqual(1);
    expect(r.factores.cobertura).toBeGreaterThan(0);
  });

  describe('caso real YEYA', () => {
    it('rechaza el FRENTE de marketing (sin comas, sin vocabulario, regiones cortas)', () => {
      const r = clasificador.clasificar(OCR_FRENTE_YEYA, cfg);
      expect(r.esEtiqueta).toBe(false);
      expect(r.factores.tieneEvidenciaRegulatoria).toBe(false);
      expect(r.factores.nComas).toBe(0);
      expect(r.factores.fuerzaTokens).toBe(0);
    });

    it('reconoce evidencia regulatoria en el PANEL aunque el OCR esté degradado', () => {
      const r = clasificador.clasificar(OCR_PANEL_YEYA, cfg);
      expect(r.factores.tieneEvidenciaRegulatoria).toBe(true);
      expect(r.factores.nComas).toBeGreaterThanOrEqual(1);
    });

    it('da más score al panel regulatorio que al frente de marketing', () => {
      const frente = clasificador.clasificar(OCR_FRENTE_YEYA, cfg).score;
      const panel = clasificador.clasificar(OCR_PANEL_YEYA, cfg).score;
      expect(panel).toBeGreaterThan(frente);
    });
  });
});

describe('confianzaMediaOcr', () => {
  it('promedia la confianza de las regiones', () => {
    const media = confianzaMediaOcr([region('a', 0.8), region('b', 1.0)]);
    expect(media).toBeCloseTo(0.9, 5);
  });

  it('devuelve 0 sin regiones', () => {
    expect(confianzaMediaOcr([])).toBe(0);
  });
});
