/**
 * Glayr Event (CLAUDE.md P2-1): market-moving terms heard in the wearer's surroundings (speech-to-text) trigger a
 * glasses line next to the live price and, while Trade is armed, a protective pause: entry orders cancelled,
 * protective stops kept (OKX keeps algo stops; fixtures/okx/algo-vs-countdown.json), re-arm required.
 * Glayr does not predict direction; it only reacts to the fact that a market-moving topic is being announced.
 */

/** Plain phrases matched on whole words in a normalised transcript. */
export const EVENT_TERMS: ReadonlyArray<{ term: string; re: RegExp }> = [
  { term: 'rate cut', re: /\brate cuts?\b|\bcut(?:s|ting)? (?:interest )?rates?\b/ },
  { term: 'rate hike', re: /\brate hikes?\b|\bhik(?:e|es|ing) (?:interest )?rates?\b/ },
  { term: 'interest rate', re: /\binterest rates?\b/ },
  { term: 'CPI', re: /\bcpi\b|\bconsumer price index\b/ },
  { term: 'inflation', re: /\binflation\b/ },
  { term: 'FOMC', re: /\bfomc\b|\bfederal open market committee\b/ },
  { term: 'Fed', re: /\bthe fed\b|\bfederal reserve\b|\bpowell\b/ },
  { term: 'tariff', re: /\btariffs?\b/ },
  { term: 'jobs report', re: /\bjobs report\b|\bnon ?farm payrolls?\b|\bnfp\b/ },
];

/** Market-moving terms found in a transcript (lowercased, punctuation ignored), in list order. */
export function detectEventTerms(transcript: string): string[] {
  const t = transcript
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return EVENT_TERMS.filter((e) => e.re.test(t)).map((e) => e.term);
}

/** One event per cooldown, so a long speech does not cancel and re-alert every sentence. */
export const EVENT_COOLDOWN_MS = 10 * 60_000;
