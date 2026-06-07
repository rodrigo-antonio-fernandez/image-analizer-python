import type { RegionOcr, RespuestaOcr } from '../types.js';

// Builds a rectangular region. w/h size the bbox (drives coverage in the heuristic).
export function region(texto: string, conf = 0.95, w = 200, h = 40): RegionOcr {
  return {
    texto,
    confianza: conf,
    bbox: [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
  };
}

export function ocr(regiones: RegionOcr[], anchoImagen = 1000, altoImagen = 1000): RespuestaOcr {
  return { regiones, anchoImagen, altoImagen };
}

// A dense English label: many regions, plenty of words, regulatory token present.
export const OCR_ETIQUETA_INGLES: RespuestaOcr = ocr([
  region('Nutrition Facts', 0.99, 300, 50),
  region('Serving size 1 cup (240 ml)', 0.97, 320, 40),
  region('Ingredients: water, sugar, natural flavors, citric acid', 0.96, 480, 40),
  region('Calories 120 per serving', 0.95, 280, 40),
  region('Distributed by Acme Foods Inc.', 0.94, 360, 40),
  region('Made in USA. Keep refrigerated after opening.', 0.93, 420, 40),
  region('Best before date printed on top', 0.92, 380, 40),
  region('Contains: milk, soy. Allergen information.', 0.95, 400, 40),
]);

// A dense Spanish label: equivalent structure, Spanish vocabulary.
export const OCR_ETIQUETA_ESPANOL: RespuestaOcr = ocr([
  region('Información Nutrimental', 0.99, 300, 50),
  region('Tamaño de porción 1 taza (240 ml)', 0.97, 340, 40),
  region('Ingredientes: agua, azúcar, sabores naturales, ácido cítrico', 0.96, 500, 40),
  region('Calorías 120 por porción', 0.95, 280, 40),
  region('Distribuido por Acme Alimentos S.A.', 0.94, 380, 40),
  region('Hecho en México. Conservar refrigerado.', 0.93, 400, 40),
  region('Consumir antes de la fecha de caducidad', 0.92, 420, 40),
  region('Lote y caducidad impresos en la tapa', 0.95, 400, 40),
]);

// Bilingual label: English regions + Spanish regions.
export const OCR_ETIQUETA_BILINGUE: RespuestaOcr = ocr([
  region('Nutrition Facts', 0.99, 300, 50),
  region('Ingredients: water, sugar, natural flavors, citric acid', 0.96, 480, 40),
  region('Distributed by Acme Foods Inc. Made in USA.', 0.94, 420, 40),
  region('Información Nutrimental', 0.99, 300, 50),
  region('Ingredientes: agua, azúcar, sabores naturales, ácido cítrico', 0.96, 500, 40),
  region('Distribuido por Acme Alimentos. Hecho en México.', 0.94, 440, 40),
]);

// Not a label: a sparse marketing/product shot with a word or two, no tokens.
export const OCR_NO_ETIQUETA: RespuestaOcr = ocr([region('SALE', 0.9, 120, 60)]);

// An image with no detectable text.
export const OCR_SIN_TEXTO: RespuestaOcr = ocr([]);

// ── Real OCR captured from the YEYA tomato-paste product (see investigation) ──

// IMG1 — marketing FRONT of the can. Real PaddleOCR output: many SHORT regions
// (brand + product name + claim), NO commas, NO regulatory vocabulary. This is
// the false positive we must now reject.
export const OCR_FRENTE_YEYA: RespuestaOcr = ocr([
  region('YEYA', 1.0, 300, 120),
  region('X', 0.56, 40, 40),
  region('CONCENTRATED', 0.96, 360, 60),
  region('TOMATO PASTE', 0.97, 340, 60),
  region('PASTA DE TOMATE CONCENTRABA', 0.98, 480, 40),
  region('100%', 0.87, 120, 50),
  region('NATURAL', 0.99, 220, 50),
]);

// IMG2 — regulatory INGREDIENTS panel. Real PaddleOCR output with the tuned
// low-contrast detection params: FEW but LONG regions, garbled recognition, but
// list commas survive. This is the false negative we must now accept (it reaches
// "label" through the regulatory-evidence fallback even though recognition is poor).
export const OCR_PANEL_YEYA: RespuestaOcr = ocr([
  region('nrdent:Concntrated tmat pasewater', 0.74, 480, 40),
  region('dnsrsrsaeas', 0.61, 300, 30),
  region('citric cid salt, mnas clor. amel', 0.63, 460, 30),
  region('hredees:asa  tmae cncentaa u', 0.61, 440, 30),
]);
