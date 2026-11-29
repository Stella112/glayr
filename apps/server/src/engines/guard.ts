/**
 * Glayr Guard — deterministic scam detector (P0-2).
 *
 * Input path (Decision 2026-11-27): the user forwards a suspicious message to the Glayr bot.
 * The bot passes the text, the sender taken from `forward_origin`, and whether it was a
 * private DM. No LLM, no network, no I/O: the result depends only on the input and context.
 *
 * SCORING
 *  1. Any of these makes the result HIGH on its own:
 *     - SECRET_REQUEST      asks for seed/recovery phrase, private key, 2FA/OTP/verification code
 *     - REMOTE_ACCESS       names a remote-access tool (AnyDesk, TeamViewer, ...) or screen sharing
 *     - BLOCKLISTED_LINK    a URL / bare domain whose host or parent domain is in the blocklist
 *     - FIRST_CONTACT_STAFF a forwarded private DM that claims to be exchange staff
 *                           (real exchange staff never DM first)
 *     - SCRIPT_PHRASE that asks to paste/run a command (PowerShell, curl | bash, Win+R ...)
 *  2. Otherwise points are added up:
 *       STAFF_CLAIM 2 · LOOKALIKE_NAME 2 · SCRIPT_PHRASE 2 · URGENCY_MONEY 2
 *       + 1 if the message makes an account claim (withdrawal pending, frozen, ...)
 *     >= 4 → HIGH, >= 2 → MEDIUM, else LOW.
 *  So ordinary chat that merely mentions an exchange ("I bought BTC on OKX today") is LOW.
 *
 * Secret and remote-access phrases preceded by a negation ("never share your seed phrase")
 * are ignored, so safety advice is not flagged.
 */
import {
  maxEditsFor,
  minWindowDistance,
  normalizeText,
  plainName,
  skeleton,
} from './confusables.ts';

export type Risk = 'LOW' | 'MEDIUM' | 'HIGH';
export type ReasonCode =
  | 'STAFF_CLAIM'
  | 'FIRST_CONTACT_STAFF'
  | 'LOOKALIKE_NAME'
  | 'SECRET_REQUEST'
  | 'SCRIPT_PHRASE'
  | 'REMOTE_ACCESS'
  | 'BLOCKLISTED_LINK'
  | 'URGENCY_MONEY'
  /** Uses an official account's username, but the Telegram user ID is a different account. */
  | 'OFFICIAL_ID_MISMATCH'
  /** Account-level signals Telegram exposes (bot account, no username) on a sender that also claims staff. */
  | 'ACCOUNT_INDICATOR'
  /** The sender's Telegram Star rating level is negative ("likely reason for concern", Bot API UserRating). */
  | 'NEGATIVE_RATING';
export type AccountClaim =
  | 'WITHDRAWAL_PENDING'
  | 'ACCOUNT_FROZEN'
  | 'UNAUTHORISED_LOGIN'
  | 'FUNDS_AT_RISK'
  | 'DEPOSIT_FAILED'
  | 'UNAUTHORISED_POSITION';

export interface GuardInput {
  text: string;
  /** From Telegram forward_origin; userId is the permanent Telegram user id (absent for hidden senders). */
  sender?: {
    username?: string;
    displayName?: string;
    hidden?: boolean;
    userId?: number;
    isBot?: boolean;
    /** Telegram Star rating level (getChat → ChatFullInfo.rating.level), when Telegram reports one. */
    ratingLevel?: number;
  };
  forwardedPrivateDm: boolean; // true when the user forwarded a private DM to the bot
}
export interface GuardContext {
  /** Lowercase hostnames: a Set in tests, the SQLite-backed Watch blocklist in the server. */
  blocklistDomains: DomainSet;
  verifiedOfficialUsernames: ReadonlySet<string>; // starts EMPTY in prod; only Maris-verified entries
  /**
   * Official accounts by permanent Telegram user id → their username (lowercase, no @). Starts EMPTY; only entries
   * the owner verified (/official add). Ids win over usernames, which can be released and re-registered.
   */
  verifiedOfficialIds?: ReadonlyMap<number, string>;
}
export interface GuardResult {
  risk: Risk;
  codes: ReasonCode[];
  reasons: string[]; // short human-readable English, one per code, no full message text
  brand?: string; // brand the message claims to represent, e.g. 'Bybit'
  accountClaims: AccountClaim[]; // claims Truth should check against the exchange
  /** Blocklisted hostnames found in the message (for the evidence pack). */
  blocklistedDomains: string[];
}

const CODE_ORDER: readonly ReasonCode[] = [
  'OFFICIAL_ID_MISMATCH',
  'FIRST_CONTACT_STAFF',
  'STAFF_CLAIM',
  'LOOKALIKE_NAME',
  'SECRET_REQUEST',
  'REMOTE_ACCESS',
  'BLOCKLISTED_LINK',
  'SCRIPT_PHRASE',
  'URGENCY_MONEY',
  'ACCOUNT_INDICATOR',
  'NEGATIVE_RATING',
];
const CLAIM_ORDER: readonly AccountClaim[] = [
  'WITHDRAWAL_PENDING',
  'DEPOSIT_FAILED',
  'UNAUTHORISED_POSITION',
  'ACCOUNT_FROZEN',
  'UNAUTHORISED_LOGIN',
  'FUNDS_AT_RISK',
];

// ---------------------------------------------------------------------------------------------
// Brands and staff claims
// ---------------------------------------------------------------------------------------------

interface Brand {
  name: string;
  /** Regex source matched against normalised text. */
  text: string;
  /** Name skeleton used for username / display-name checks. */
  skel: string;
}

const BRANDS: readonly Brand[] = [
  { name: 'Binance', text: 'binance', skel: skeleton('binance') },
  { name: 'OKX', text: 'okx', skel: skeleton('okx') },
  { name: 'Bybit', text: 'bybit', skel: skeleton('bybit') },
  { name: 'Coinbase', text: 'coinbase', skel: skeleton('coinbase') },
  { name: 'Telegram Wallet', text: 'telegram wallet', skel: skeleton('telegramwallet') },
];

const STAFF_WORDS =
  '(?:official\\s+)?(?:customer\\s+)?(?:support|care|service|help\\s*desk|helpdesk|team|admin|administrator|staff|security|agent|moderator|mod|compliance|risk\\s+(?:team|department)|representative|rep)';

function staffClaimPatterns(b: Brand): RegExp[] {
  return [
    // "Bybit Support", "Binance customer service", "OKX admin"
    new RegExp(`\\b${b.text}\\s+${STAFF_WORDS}\\b`),
    // "official Coinbase"
    new RegExp(`\\bofficial\\s+${b.text}\\b`),
    // "I'm with Bybit", "this is Binance", "we are the OKX ..."
    new RegExp(
      `\\b(?:i am|i'm|im|this is|we are|we're|calling from|writing from|reaching out from)\\s+(?:with\\s+|from\\s+|at\\s+)?(?:the\\s+)?${b.text}\\b`,
    ),
    // "support team of Binance", "security department at OKX"
    new RegExp(
      `\\b(?:support|security|compliance|risk|help)\\s+(?:team|department|desk|agent|officer|specialist|center|centre)\\s+(?:of|from|at)\\s+(?:the\\s+)?${b.text}\\b`,
    ),
  ];
}
const STAFF_PATTERNS = BRANDS.map((b) => ({ brand: b, patterns: staffClaimPatterns(b) }));

/** Staff words checked inside name skeletons (e.g. `BybitSupport`, `Coinbase_Adrnin`). */
const NAME_STAFF_SKELETONS = [
  'support',
  'admin',
  'helpdesk',
  'help',
  'service',
  'care',
  'official',
  'team',
  'security',
  'staff',
  'mod',
].map(skeleton);

/** Generic words scammers dress up with homoglyphs (`OfficiaI`, `Supp0rt`, `Wa11et`). */
const PROTECTED_WORDS = [
  'official',
  'support',
  'admin',
  'safeguard',
  'wallet',
  'telegram',
  'security',
  'helpdesk',
];

// ---------------------------------------------------------------------------------------------
// Phrase lists
// ---------------------------------------------------------------------------------------------

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:seed|recovery|secret|backup|mnemonic)\s+(?:phrase|words?|key)s?\b/,
  /\bmnemonic\b/,
  /\b(?:12|24|twelve|twenty[- ]four)[- ]?words?\b/,
  /\bprivate\s+keys?\b/,
  /\b2fa\b/,
  /\botp\b/,
  /\bone[- ]time\s+(?:pass(?:word|code)?|code|pin)\b/,
  /\b(?:verification|sms|authenticator|google auth(?:enticator)?|security|login|confirmation)\s+codes?\b/,
  /\b\d[- ]digit\s+codes?\b/,
];

const REMOTE_PATTERNS: readonly RegExp[] = [
  /\banydesk\b/,
  /\bteam\s?viewer\b/,
  /\brustdesk\b/,
  /\bultraviewer\b/,
  /\bquick\s?assist\b/,
  /\bsplashtop\b/,
  /\bscreenconnect\b/,
  /\bconnectwise\b/,
  /\bairdroid\b/,
  /\bremote\s+(?:desktop|access|control|support\s+app)\b/,
  /\bshare\s+(?:your|the)\s+screen\b/,
  /\bscreen\s?shar(?:e|ing)\b/,
];

const SCRIPT_PATTERNS: readonly RegExp[] = [
  /\b(?:safe|secure|safety|protected|backup|new secure)\s+(?:wallet|address|account|vault)\b/,
  /\bverify\s+(?:your|the)\s+(?:account|wallet|identity|kyc|assets|funds)\b/,
  /\b(?:move|transfer|send|migrate)\s+(?:all\s+)?(?:of\s+)?(?:your\s+)?(?:funds|assets|coins|crypto|balance|holdings)\b/,
  /\bdownload\s+(?:the\s+|this\s+|our\s+|a\s+|new\s+)*(?:app|apk|file|extension|software|update|tool|client|program|wallet)\b/,
  /\binstall\s+(?:the\s+|this\s+|our\s+|a\s+|new\s+)*(?:app|apk|extension|software|update|tool|client|program)\b/,
  /\b(?:validate|synchroni[sz]e|sync|rectify|unlock|whitelist)\s+(?:your\s+)?wallet\b/,
  /\bconnect\s+your\s+wallet\b/,
];

/** Asking the user to paste/run a command: always HIGH (classic "fix" / "airdrop" lure). */
const COMMAND_PATTERNS: readonly RegExp[] = [
  /\bpowershell\b/,
  /\bcurl\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/,
  /\bwget\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/,
  /\biwr\b[^\n]*\|\s*iex\b/,
  /\bmshta\b/,
  /\bcmd(?:\.exe)?\b/,
  /\bwin\s*\+\s*r\b/,
  /\b(?:run|execute)\s+(?:this|the|following)\s+(?:command|script|code)\b/,
  /\bpaste\s+(?:this|the|it|following)\b[^.\n]{0,30}\b(?:terminal|console|powershell|command|run box|address bar)\b/,
];

const URGENCY_PATTERNS: readonly RegExp[] = [
  /\burgent(?:ly)?\b/,
  /\bimmediately\b/,
  /\bright (?:now|away)\b/,
  /\bat once\b/,
  /\basap\b/,
  /\bas soon as possible\b/,
  /\bwithin\s+\d+\s*(?:min(?:ute)?s?|h(?:ou)?rs?|hours?|seconds?|secs?)\b/,
  /\b(?:last|final)\s+(?:chance|warning|notice|reminder)\b/,
  /\bact now\b/,
  /\btoday only\b/,
  /\b(?:expires?|deadline)\b/,
  /\bbefore it'?s too late\b/,
];

const MONEY_PATTERNS: readonly RegExp[] = [
  /[$€£₦₹]\s?\d/,
  /\b\d[\d,]*(?:\.\d+)?\s?(?:k|m)?\s?(?:usdt|usdc|usd|btc|eth|bnb|sol|ton|ngn|naira|dollars?|euros?|eur|gbp)\b/,
];

const CLAIM_PATTERNS: Readonly<Record<AccountClaim, readonly RegExp[]>> = {
  WITHDRAWAL_PENDING: [
    /\b(?:pending|unconfirmed|suspicious|unauthori[sz]ed|unknown)\s+withdrawals?\b/,
    /\bwithdrawals?\b[^.!?\n]{0,60}\b(?:pending|initiated|requested|in progress|processing|being processed|on hold|queued|scheduled)\b/,
  ],
  ACCOUNT_FROZEN: [
    /\baccount\b[^.!?\n]{0,30}\b(?:frozen|suspended|locked|restricted|blocked|disabled|banned|on hold)\b/,
    /\b(?:freeze|suspend|lock|restrict|block|disable)\s+your\s+account\b/,
  ],
  UNAUTHORISED_LOGIN: [
    /\b(?:unauthori[sz]ed|suspicious|unusual|unknown|unrecognised|unrecognized)\s+(?:login|log-in|log in|sign-in|sign in|access|device)\b/,
    /\b(?:login|log-in|sign-in)\s+(?:attempt\s+)?from\s+(?:a\s+)?(?:new|unknown)\b/,
  ],
  DEPOSIT_FAILED: [
    /\bdeposits?\b[^.!?\n]{0,40}\b(?:failed|rejected|stuck|not (?:credited|received|arrived)|on hold|frozen|reversed)\b/,
    /\b(?:failed|rejected|stuck|missing)\s+deposits?\b/,
  ],
  UNAUTHORISED_POSITION: [
    /\b(?:unauthori[sz]ed|suspicious|unknown|strange)\s+(?:positions?|trades?|orders?|transactions?)\b/,
    /\b(?:positions?|trades?)\b[^.!?\n]{0,40}\b(?:you did not|you didn'?t)\s+(?:open|make|place)\b/,
    /\baccount\b[^.!?\n]{0,30}\b(?:compromised|hacked|breached)\b/,
  ],
  FUNDS_AT_RISK: [
    /\b(?:funds|assets|balance|money|coins|crypto|wallet|savings)\b[^.!?\n]{0,25}\b(?:at risk|in danger|compromised|will be lost|being stolen|exposed|hacked)\b/,
    /\b(?:risk|danger) of losing\b/,
  ],
};

const NEGATION = /\b(?:never|don'?t|do not|nobody|no one|won'?t|will not|should not|shouldn'?t)\b/;

/** True when `re` matches and at least one match is not preceded by a negation. */
function matchesAffirmative(text: string, re: RegExp): boolean {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(g)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    const clause = before.split(/[.!?\n]/).pop() ?? '';
    if (!NEGATION.test(clause)) return true;
  }
  return false;
}

const anyMatch = (text: string, list: readonly RegExp[]) => list.some((re) => re.test(text));
const anyAffirmative = (text: string, list: readonly RegExp[]) =>
  list.some((re) => matchesAffirmative(text, re));

// ---------------------------------------------------------------------------------------------
// URL / domain extraction
// ---------------------------------------------------------------------------------------------

const DOMAIN_RE =
  /(?:[a-z][a-z0-9+.-]*:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9])(?![a-z0-9-])/g;

/**
 * Extract lower-case hostnames from free text: full URLs, bare domains and e-mail domains.
 * Common defanging (`hxxp`, `[.]`, `(.)`, `{.}`, `[dot]`) is undone first.
 */
export function extractDomains(text: string): string[] {
  const refanged = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/hxxp/g, 'http')
    .replace(/\[\.\]|\(\.\)|\{\.\}|\[dot\]|\(dot\)/g, '.');
  const out = new Set<string>();
  for (const m of refanged.matchAll(DOMAIN_RE)) {
    const host = (m[1] ?? '').replace(/\.$/, '');
    if (host.includes('.')) out.add(host);
  }
  return [...out];
}

/** Anything that can answer "is this hostname listed?" (a Set, or a database lookup). */
export interface DomainSet {
  has(domain: string): boolean;
}

/** True when `host` or any parent domain (down to two labels) is in the blocklist. */
export function isBlocklistedHost(host: string, blocklist: DomainSet): boolean {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i + 2 <= labels.length; i++) {
    if (blocklist.has(labels.slice(i).join('.'))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Name checks
// ---------------------------------------------------------------------------------------------

export interface NameFinding {
  /** Name poses as staff of a brand (brand + staff word, exact or fuzzy). */
  staffBrand?: string;
  /** Name imitates a brand, a verified username or a protected word using look-alike tricks. */
  lookalike?: { target: string; kind: 'brand' | 'verified' | 'word' };
}

/** Does the name skeleton contain `targetSkel` exactly or within the edit budget? */
function fuzzyContains(nameSkel: string, targetSkel: string): number {
  if (nameSkel.includes(targetSkel)) return 0;
  return minWindowDistance(nameSkel, targetSkel, maxEditsFor(targetSkel));
}

/**
 * Check one username or display name. `verified` holds lower-cased verified usernames.
 * A lookalike is a name that (a) contains a protected term in its skeleton but not in plain
 * text (homoglyph trick), or (b) is within the edit budget of a brand / verified username
 * without containing it literally.
 */
export function checkName(name: string, verified: ReadonlySet<string>): NameFinding {
  const finding: NameFinding = {};
  const plain = plainName(name);
  const skel = skeleton(name);
  if (!skel) return finding;

  const hasStaffWord = NAME_STAFF_SKELETONS.some((w) => skel.includes(w));
  for (const b of BRANDS) {
    const d = fuzzyContains(skel, b.skel);
    if (d === Infinity) continue;
    const brandPlain = plainName(b.text);
    if (hasStaffWord && !finding.staffBrand) finding.staffBrand = b.name;
    if (!finding.lookalike && (d > 0 || !plain.includes(brandPlain))) {
      finding.lookalike = { target: b.name, kind: 'brand' };
    }
  }

  if (!finding.lookalike) {
    for (const v of verified) {
      const vPlain = plainName(v);
      if (plain === vPlain) continue; // exact verified account is not a lookalike
      const d = fuzzyContains(skel, skeleton(v));
      if (d !== Infinity && (d > 0 || !plain.includes(vPlain))) {
        finding.lookalike = { target: `@${v.replace(/^@/, '')}`, kind: 'verified' };
        break;
      }
    }
  }

  if (!finding.lookalike) {
    for (const w of PROTECTED_WORDS) {
      if (skel.includes(skeleton(w)) && !plain.includes(w)) {
        finding.lookalike = { target: w, kind: 'word' };
        break;
      }
    }
  }
  return finding;
}

// ---------------------------------------------------------------------------------------------
// Detector
// ---------------------------------------------------------------------------------------------

const POINTS: Partial<Record<ReasonCode, number>> = {
  STAFF_CLAIM: 2,
  LOOKALIKE_NAME: 2,
  SCRIPT_PHRASE: 2,
  URGENCY_MONEY: 2,
  ACCOUNT_INDICATOR: 1,
  NEGATIVE_RATING: 2,
};
const ALWAYS_HIGH: ReadonlySet<ReasonCode> = new Set([
  'SECRET_REQUEST',
  'REMOTE_ACCESS',
  'BLOCKLISTED_LINK',
  'OFFICIAL_ID_MISMATCH',
  'FIRST_CONTACT_STAFF',
]);

export function detectScam(input: GuardInput, ctx: GuardContext): GuardResult {
  const text = normalizeText(input.text);
  const codes = new Set<ReasonCode>();
  const reasonFor = new Map<ReasonCode, string>();
  const add = (code: ReasonCode, reason: string) => {
    if (!codes.has(code)) {
      codes.add(code);
      reasonFor.set(code, reason);
    }
  };
  let brand: string | undefined;
  let commandRequest = false;

  // Staff claim in the text.
  for (const { brand: b, patterns } of STAFF_PATTERNS) {
    if (patterns.some((re) => re.test(text))) {
      brand ??= b.name;
      add('STAFF_CLAIM', `Claims to be ${b.name} staff`);
      break;
    }
  }

  // Sender names (from forward_origin).
  const verified = new Set(
    [...ctx.verifiedOfficialUsernames].map((u) => u.toLowerCase().replace(/^@/, '')),
  );
  const username = input.sender?.username?.replace(/^@/, '');
  const ids = ctx.verifiedOfficialIds ?? new Map<number, string>();
  const senderId = input.sender?.userId;
  const idVerified = senderId !== undefined && ids.has(senderId);
  // Username of a verified official account, but a different (or unknown) account id: name was taken over.
  const officialByName =
    username !== undefined
      ? [...ids.entries()].find(([, u]) => u === username.toLowerCase())
      : undefined;
  if (officialByName && senderId !== undefined && senderId !== officialByName[0]) {
    add('OFFICIAL_ID_MISMATCH', 'Uses an official username, but it is a different account');
  }
  const isVerified =
    idVerified ||
    (senderId === undefined && username !== undefined && verified.has(username.toLowerCase()));
  if (!isVerified) {
    const names = [username, input.sender?.displayName].filter(
      (n): n is string => typeof n === 'string' && n.trim().length > 0,
    );
    for (const n of names) {
      const f = checkName(n, verified);
      if (f.staffBrand) {
        brand ??= f.staffBrand;
        add('STAFF_CLAIM', `Claims to be ${f.staffBrand} staff`);
      }
      if (f.lookalike) {
        if (f.lookalike.kind === 'brand') brand ??= f.lookalike.target;
        add(
          'LOOKALIKE_NAME',
          f.lookalike.kind === 'word'
            ? 'Name uses look-alike letters'
            : `Name imitates ${f.lookalike.target}`,
        );
      }
    }
  }

  if (codes.has('STAFF_CLAIM') && input.forwardedPrivateDm) {
    add('FIRST_CONTACT_STAFF', 'Staff never DM first');
  }

  // Account indicators, where Telegram exposes them, on a sender that claims to be staff.
  if (codes.has('STAFF_CLAIM') && input.sender && !isVerified && !input.sender.hidden) {
    if (input.sender.isBot) add('ACCOUNT_INDICATOR', 'Sender is a bot account, not a person');
    else if (!input.sender.username) add('ACCOUNT_INDICATOR', 'Sender has no username');
  }

  // VERIFIED: @grammyjs/types manage.d.ts UserRating.level — "a negative level is likely reason for concern".
  if (input.sender?.ratingLevel !== undefined && input.sender.ratingLevel < 0 && !isVerified) {
    add(
      'NEGATIVE_RATING',
      `Sender has a negative Telegram Star rating (level ${input.sender.ratingLevel})`,
    );
  }

  if (anyAffirmative(text, SECRET_PATTERNS)) {
    add('SECRET_REQUEST', 'Asks for a seed phrase, key or code');
  }
  if (anyAffirmative(text, REMOTE_PATTERNS)) {
    add('REMOTE_ACCESS', 'Asks for remote access to your device');
  }

  const bad = extractDomains(input.text).filter((h) => isBlocklistedHost(h, ctx.blocklistDomains));
  if (bad.length > 0) add('BLOCKLISTED_LINK', `Link on scam blocklist: ${bad[0]}`);

  if (anyMatch(text, COMMAND_PATTERNS)) {
    commandRequest = true;
    add('SCRIPT_PHRASE', 'Asks you to paste or run a command');
  } else if (anyMatch(text, SCRIPT_PATTERNS)) {
    add('SCRIPT_PHRASE', 'Uses a known scam script');
  }

  if (anyMatch(text, URGENCY_PATTERNS) && anyMatch(text, MONEY_PATTERNS)) {
    add('URGENCY_MONEY', 'Pressure to act plus a money amount');
  }

  const accountClaims = CLAIM_ORDER.filter((c) => anyMatch(text, CLAIM_PATTERNS[c]));

  // Score.
  let risk: Risk;
  if (commandRequest || [...codes].some((c) => ALWAYS_HIGH.has(c))) {
    risk = 'HIGH';
  } else {
    let points = 0;
    for (const c of codes) points += POINTS[c] ?? 0;
    if (accountClaims.length > 0) points += 1;
    risk = points >= 4 ? 'HIGH' : points >= 2 ? 'MEDIUM' : 'LOW';
  }

  const ordered = CODE_ORDER.filter((c) => codes.has(c));
  const result: GuardResult = {
    risk,
    codes: ordered,
    reasons: ordered.map((c) => reasonFor.get(c) ?? c),
    accountClaims,
    blocklistedDomains: bad,
  };
  if (brand !== undefined) result.brand = brand;
  return result;
}
