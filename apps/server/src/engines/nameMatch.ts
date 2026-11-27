/**
 * Name normalization and similarity for P2P payer-name matching (Glayr Release, P0-4).
 * Pure functions, no I/O.
 */

export const NAME_MATCH_THRESHOLD_DEFAULT = 0.85;

/** Titles/honorifics dropped before comparison. */
const TITLES: ReadonlySet<string> = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'prof',
  'chief',
  'alhaji',
  'alhaja',
  'engr',
  'sir',
  'madam',
  'pastor',
  'rev',
  'hon',
  'barr',
]);

/** Letters that NFD does not decompose into base + combining mark. */
const LETTER_MAP: Readonly<Record<string, string>> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  þ: 'th',
  ı: 'i',
};

/** Upper bound on tokens considered when searching for a dropped middle name. */
const MAX_TOKENS = 8;

function tokens(s: string): string[] {
  if (typeof s !== 'string') return [];
  let out = s.toLowerCase();
  out = out.replace(/[ßæœøđðłþı]/g, (ch) => LETTER_MAP[ch] ?? ch);
  out = out.normalize('NFD').replace(/\p{M}/gu, '');
  // Apostrophes join (O'Brien -> obrien); every other non-alphanumeric splits.
  out = out.replace(/['’`]/g, '');
  out = out.replace(/[^a-z0-9]+/g, ' ');
  return out
    .split(' ')
    .filter((t) => t.length > 0 && !TITLES.has(t))
    .sort();
}

/** Lowercase, transliterate, strip punctuation and titles, collapse spaces, token-sort. */
export function normalizeName(s: string): string {
  return tokens(s).join(' ');
}

/** Jaro-Winkler similarity in [0, 1] (prefix scale 0.1, max prefix 4). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  const la = a.length;
  const lb = b.length;
  if (la === 0 || lb === 0) return 0;

  const window = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const aMatched = new Array<boolean>(la).fill(false);
  const bMatched = new Array<boolean>(lb).fill(false);

  let matches = 0;
  for (let i = 0; i < la; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(lb - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (bMatched[j] || a[i] !== b[j]) continue;
      aMatched[i] = true;
      bMatched[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;

  let halfTranspositions = 0;
  let k = 0;
  for (let i = 0; i < la; i++) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k++;
    if (a[i] !== b[k]) halfTranspositions++;
    k++;
  }
  const t = halfTranspositions / 2;
  const jaro = (matches / la + matches / lb + (matches - t) / matches) / 3;

  let prefix = 0;
  const maxPrefix = Math.min(4, la, lb);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix++;

  return jaro + prefix * 0.1 * (1 - jaro);
}

/** All k-element subsets of `items`, preserving order. */
function subsets<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick: T[] = [];
  const walk = (start: number): void => {
    if (pick.length === k) {
      out.push([...pick]);
      return;
    }
    for (let i = start; i <= items.length - (k - pick.length); i++) {
      pick.push(items[i] as T);
      walk(i + 1);
      pick.pop();
    }
  };
  walk(0);
  return out;
}

/**
 * Similarity of two personal names in [0, 1]: Jaro-Winkler of the normalized forms. When one name has
 * extra tokens (e.g. a middle name) and the shorter has at least two tokens, the best score over the
 * longer name's same-size token subsets is also considered. Empty names score 0.
 */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.length === 0 || tb.length === 0) return 0;

  let best = jaroWinkler(ta.join(' '), tb.join(' '));
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length >= 2 && long.length > short.length && long.length <= MAX_TOKENS) {
    const shortJoined = short.join(' ');
    for (const sub of subsets(long, short.length)) {
      const score = jaroWinkler(shortJoined, sub.join(' '));
      if (score > best) best = score;
      if (best === 1) break;
    }
  }
  return best;
}
