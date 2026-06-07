import { z } from 'zod';
import type { Config, PesosEtiqueta } from './types.js';

// Regulatory vocabulary characteristic of a product LABEL/back panel (not the
// marketing front). Matched FUZZILY (Levenshtein) so it survives garbled OCR on
// low-res thumbnails. Deliberately excludes front-of-pack tokens like net weight
// or marketing claims. Lowercase; multi-word tokens allowed.
export const TOKENS_REGULATORIOS_DEFAULT: string[] = [
  // English
  'ingredients',
  'nutrition',
  'nutrition facts',
  'serving size',
  'servings per',
  'calories',
  'allergen',
  'contains',
  'distributed by',
  'manufactured by',
  'directions',
  'store in',
  'keep refrigerated',
  'refrigerate',
  'best before',
  'best by',
  'expiration',
  'expiry',
  'warning',
  // Spanish
  'ingredientes',
  'informacion nutrimental',
  'información nutrimental',
  'tamano de porcion',
  'tamaño de porción',
  'porciones por',
  'calorias',
  'calorías',
  'alergenos',
  'alérgenos',
  'contiene',
  'distribuido por',
  'fabricado por',
  'modo de uso',
  'conservar',
  'refrigerar',
  'consumir antes',
  'caducidad',
  'lote',
  'advertencia',
];

export const PESOS_ETIQUETA_DEFAULT: PesosEtiqueta = {
  textoCorrido: 0.3,
  comas: 0.3,
  tokens: 0.25,
  palabras: 0.1,
  cobertura: 0.05,
};

export const DEFAULT_CONFIG: Config = {
  modo: 'contiene',
  paddleOcrUrl: process.env.PADDLE_OCR_URL ?? 'http://localhost:8080/ocr',
  idiomasCandidatos: ['eng', 'spa'],
  pesosEtiqueta: PESOS_ETIQUETA_DEFAULT,
  objetivoPalabrasPorRegion: 4,
  objetivoComas: 3,
  tokensRegulatorios: TOKENS_REGULATORIOS_DEFAULT,
  umbralFuzzyToken: 0.7,
  umbralEtiqueta: 0.5,
  minRegiones: 6,
  minPalabras: 20,
  minCobertura: 0.08,
  minEvidenciaFallback: 0.15,
  concurrencia: 2,
  timeoutMs: 30000,
  maxLadoLargoPx: 1600,
  cortocircuito: false,
};

const pesosSchema = z.object({
  textoCorrido: z.number().min(0).max(1),
  comas: z.number().min(0).max(1),
  tokens: z.number().min(0).max(1),
  palabras: z.number().min(0).max(1),
  cobertura: z.number().min(0).max(1),
});

// zod schema for Partial<Config> — reused to validate the `config` field of the
// POST /analizar body. Every field optional; the endpoint merges over defaults.
export const configSchema = z
  .object({
    modo: z.enum(['contiene', 'predominante']),
    paddleOcrUrl: z.string().url(),
    idiomasCandidatos: z.array(z.string().min(2)).min(1),
    pesosEtiqueta: pesosSchema,
    objetivoPalabrasPorRegion: z.number().positive(),
    objetivoComas: z.number().positive(),
    tokensRegulatorios: z.array(z.string().min(1)),
    umbralFuzzyToken: z.number().min(0).max(1),
    umbralEtiqueta: z.number().min(0).max(1),
    minRegiones: z.number().int().nonnegative(),
    minPalabras: z.number().int().positive(),
    minCobertura: z.number().min(0).max(1),
    minEvidenciaFallback: z.number().min(0).max(1),
    concurrencia: z.number().int().positive(),
    timeoutMs: z.number().int().positive(),
    maxLadoLargoPx: z.number().int().min(64).max(8192),
    cortocircuito: z.boolean(),
  })
  .partial()
  .strict();

export function mergeConfig(parcial?: Partial<Config>): Config {
  return { ...DEFAULT_CONFIG, ...(parcial ?? {}) };
}
