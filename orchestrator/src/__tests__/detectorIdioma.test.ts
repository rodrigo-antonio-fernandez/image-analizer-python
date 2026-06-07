import { mergeConfig } from '../config.js';
import { DetectorIdiomaFranc } from '../detectorIdioma.js';
import {
  OCR_ETIQUETA_BILINGUE,
  OCR_ETIQUETA_ESPANOL,
  OCR_ETIQUETA_INGLES,
  OCR_SIN_TEXTO,
  ocr,
  region,
} from './fixtures.js';

const detector = new DetectorIdiomaFranc();
const cfg = mergeConfig(); // modo 'contiene', idiomasCandidatos ['eng','spa']

describe('DetectorIdiomaFranc', () => {
  it('detecta inglés en una etiqueta en inglés', () => {
    const r = detector.detectar(OCR_ETIQUETA_INGLES.regiones, cfg);
    expect(r.contieneIngles).toBe(true);
    expect(r.idiomasDetectados).toContain('en');
    expect(r.idiomaPredominante).toBe('en');
  });

  it('detecta español (no inglés) en una etiqueta en español', () => {
    const r = detector.detectar(OCR_ETIQUETA_ESPANOL.regiones, cfg);
    expect(r.contieneIngles).toBe(false);
    expect(r.idiomasDetectados).toContain('es');
    expect(r.idiomaPredominante).toBe('es');
  });

  it('detecta ambos idiomas en una etiqueta bilingüe EN/ES', () => {
    const r = detector.detectar(OCR_ETIQUETA_BILINGUE.regiones, cfg);
    expect(r.contieneIngles).toBe(true);
    expect(r.idiomasDetectados).toEqual(expect.arrayContaining(['en', 'es']));
  });

  it('devuelve vacío y sin idioma predominante cuando no hay texto', () => {
    const r = detector.detectar(OCR_SIN_TEXTO.regiones, cfg);
    expect(r.idiomasDetectados).toEqual([]);
    expect(r.idiomaPredominante).toBeNull();
    expect(r.contieneIngles).toBe(false);
  });

  it('ignora regiones cortas salvo que coincidan con un marcador claramente en inglés', () => {
    // "Net Wt 12 oz" es corta (<15) pero marcador inglés → cuenta como inglés.
    const r = detector.detectar([region('Net Wt 12 oz', 0.9)], cfg);
    expect(r.contieneIngles).toBe(true);
    expect(r.idiomasDetectados).toContain('en');
  });

  it('ignora regiones cortas ambiguas (sin marcador) para no introducir ruido', () => {
    const r = detector.detectar([region('abc', 0.9)], cfg);
    expect(r.idiomasDetectados).toEqual([]);
    expect(r.contieneIngles).toBe(false);
  });

  it('respeta idiomasCandidatos restringidos (only)', () => {
    // Restringido solo a español: un texto inglés no debe reportarse como 'en'
    // vía franc (aunque un marcador explícito sí lo forzaría; aquí no hay).
    const soloEs = mergeConfig({ idiomasCandidatos: ['spa'] });
    const r = detector.detectar(
      [region('una frase larga completamente en idioma español aquí', 0.9, 500, 40)],
      soloEs,
    );
    expect(r.contieneIngles).toBe(false);
    expect(r.idiomasDetectados).toContain('es');
  });
});
