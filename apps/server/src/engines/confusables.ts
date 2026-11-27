/**
 * Homoglyph / confusable helpers for Glayr Guard.
 *
 * Pure functions, no I/O. The map is a small hand-picked subset of look-alike characters
 * (Cyrillic, Greek, a few Latin variants and digits) — enough to catch common Telegram
 * impersonation tricks such as `OfficiaISafeguardRobot` (capital I for l), `Вуbit` (Cyrillic)
 * or `Adrnin` (rn for m). It is not the full Unicode confusables table.
 */

/** Letters from other scripts (already lower-cased) that render like a Latin letter. */
const LETTER_MAP: Readonly<Record<string, string>> = {
  // Cyrillic
  а: 'a',
  в: 'b',
  с: 'c',
  ԁ: 'd',
  е: 'e',
  ё: 'e',
  һ: 'h',
  н: 'h',
  і: 'i',
  ї: 'i',
  ј: 'j',
  к: 'k',
  ӏ: 'l',
  м: 'm',
  п: 'n',
  о: 'o',
  р: 'p',
  ԛ: 'q',
  г: 'r',
  ѕ: 's',
  т: 't',
  у: 'y',
  ү: 'y',
  х: 'x',
  ԝ: 'w',
  // Greek
  α: 'a',
  β: 'b',
  ε: 'e',
  η: 'n',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  // Latin variants
  ı: 'i',
  ℓ: 'l',
  ɡ: 'g',
  ɑ: 'a',
};

/** Digits and symbols that stand in for letters in names (only used for name skeletons). */
const DIGIT_MAP: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  $: 's',
  '@': 'a',
  '|': 'l',
  '!': 'l',
};

const ZERO_WIDTH = new RegExp('[\\u200B-\\u200D\\u2060\\uFEFF\\u00AD]', 'g');
const COMBINING_MARKS = new RegExp('[\\u0300-\\u036f]', 'g');

function mapChars(s: string, map: Readonly<Record<string, string>>): string {
  let out = '';
  for (const ch of s) out += map[ch] ?? ch;
  return out;
}

/** NFKC, strip zero-width chars and accents, lower-case. */
function baseFold(s: string): string {
  return s
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .normalize('NFC')
    .toLowerCase();
}

/**
 * Normalise free text for regex matching: folds case/accents and maps look-alike letters from
 * other scripts to Latin. Digits, punctuation and spacing are kept (amounts and URLs survive).
 */
export function normalizeText(s: string): string {
  return mapChars(baseFold(s), LETTER_MAP).replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim();
}

/** Lower-cased name with separators removed but NO homoglyph folding. */
export function plainName(s: string): string {
  return baseFold(s)
    .replace(/^@/, '')
    .replace(/[\s._\-·]+/g, '');
}

/**
 * Visual skeleton of a name: two names with the same skeleton look alike on screen.
 * Steps: fold, map other-script letters, map digits/symbols, drop separators, `rn`→`m`,
 * `vv`→`w`, then collapse `i`/`l` (capital I and lower-case l look identical) to `l`.
 */
export function skeleton(s: string): string {
  let out = mapChars(mapChars(baseFold(s).replace(/^@/, ''), LETTER_MAP), DIGIT_MAP);
  out = out.replace(/[^a-z0-9]+/g, '');
  out = out.replace(/rn/g, 'm').replace(/vv/g, 'w');
  return out.replace(/i/g, 'l');
}

/** Classic Levenshtein edit distance (insert / delete / substitute, each cost 1). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  return prev[b.length] ?? Math.max(a.length, b.length);
}

/**
 * Smallest edit distance between `needle` and any substring of `hay` whose length is within
 * `maxDist` of the needle's length. Returns `Infinity` when nothing is within `maxDist`.
 */
export function minWindowDistance(hay: string, needle: string, maxDist: number): number {
  let best = Infinity;
  const n = needle.length;
  for (let len = Math.max(1, n - maxDist); len <= n + maxDist; len++) {
    for (let start = 0; start + len <= hay.length; start++) {
      const d = levenshtein(hay.slice(start, start + len), needle);
      if (d < best) best = d;
      if (best === 0) return 0;
    }
  }
  return best <= maxDist ? best : Infinity;
}

/** Edit budget by target length: short brands (e.g. `okx`) must match exactly. */
export function maxEditsFor(target: string): number {
  if (target.length <= 4) return 0;
  if (target.length <= 6) return 1;
  return 2;
}
