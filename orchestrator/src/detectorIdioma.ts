import { franc } from 'franc';
import type { Config, DetectorIdioma, RegionOcr, ResultadoIdioma } from './types.js';
import { textoConcatenado } from './clasificadorEtiqueta.js';

// Below this length franc is unreliable on noisy OCR text, so short regions are
// skipped — unless they match a clearly-English regulatory marker.
const MIN_CARACTERES_REGION = 15;

// Short, unambiguous English markers. A short region matching one of these is
// treated as English even if franc abstains (the spec's exception to the
// length filter). Lowercase; matched as substrings.
const TOKENS_INGLES_CLARO = [
  'ingredients',
  'nutrition facts',
  'net wt',
  'net weight',
  'distributed by',
  'manufactured by',
  'made in',
  'best before',
  'best by',
  'serving size',
  'servings per',
  'keep refrigerated',
  'allergen',
];

// ISO 639-3 (franc) → ISO 639-1 (public contract). Covers the common candidates
// plus a few neighbours franc may return; unknown codes map to null.
const MAPA_639_3_A_1: Record<string, string> = {
  eng: 'en',
  spa: 'es',
  por: 'pt',
  fra: 'fr',
  deu: 'de',
  ita: 'it',
  cat: 'ca',
  nld: 'nl',
};

function a639_1(codigo639_3: string): string | null {
  if (codigo639_3 === 'und') return null;
  return MAPA_639_3_A_1[codigo639_3] ?? null;
}

function pareceIngles(textoLower: string): boolean {
  return TOKENS_INGLES_CLARO.some((tok) => textoLower.includes(tok));
}

/** Language detector backed by franc, restricted to config.idiomasCandidatos. */
export class DetectorIdiomaFranc implements DetectorIdioma {
  detectar(regiones: RegionOcr[], cfg: Config): ResultadoIdioma {
    const opcionesFranc = { only: cfg.idiomasCandidatos, minLength: 1 } as const;

    // ── Per-region pass: builds idiomasDetectados + contieneIngles ──
    const idiomas = new Set<string>();
    let contieneIngles = false;

    for (const region of regiones) {
      const texto = region.texto.trim();
      if (!texto) continue;
      const textoLower = texto.toLowerCase();
      const esCorta = texto.length < MIN_CARACTERES_REGION;
      const marcadorIngles = pareceIngles(textoLower);

      if (esCorta && !marcadorIngles) continue;

      if (marcadorIngles) {
        idiomas.add('en');
        contieneIngles = true;
        // Still let franc run below to capture any non-English content too.
      }

      const codigo = a639_1(franc(texto, opcionesFranc));
      if (codigo) {
        idiomas.add(codigo);
        if (codigo === 'en') contieneIngles = true;
      }
    }

    // ── Concatenated pass: predominant language over the whole text ──
    const completo = textoConcatenado(regiones);
    const idiomaPredominante = completo ? a639_1(franc(completo, opcionesFranc)) : null;

    return {
      idiomasDetectados: [...idiomas].sort(),
      idiomaPredominante,
      contieneIngles,
    };
  }
}
