/**
 * Glayr runtime: sessions + pairing, presence, the three P0 flows (Trade, Guard→Truth, Release), what the glasses
 * show, and what goes to Telegram. All decisions happen here and are written to the audit log (CLAUDE.md §5).
 *
 * Hackathon scope: one exchange account (keys from .env) bound to the first Telegram user who pairs ("owner").
 * Multi-user key storage comes with the Mini App (P1-1).
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  clip,
  copy,
  formatNaira,
  maskName,
  type InputAction,
  type InputSource,
  type Lines,
  type ScreenName,
  type ServerToGlasses,
  type SpeakerRole,
  type WearSource,
} from '@glayr/shared';
import { BybitP2PMockAdapter, fiatToMinor, type SttStream } from '@glayr/adapters';
import { codeWordSpoken } from './secretBox.ts';
import { Approvals, orderBinding, replyBinding } from './approvals.ts';
import { detectEventTerms, EVENT_COOLDOWN_MS } from './engines/event.ts';
import {
  extractTerms,
  hasTerms,
  termsSummary,
  transcriptHash,
  type DealTerms,
} from './engines/record.ts';
import {
  audit,
  consumeCredit,
  dbLedger,
  insertCredit,
  listCredits,
  saveVerdict,
  storeEvidence,
  upsertUser,
  type DB,
  type StoredCredit,
} from './db.ts';
import {
  detectScam,
  type AccountClaim,
  type GuardContext,
  type GuardInput,
  type GuardResult,
} from './engines/guard.ts';
import { matchCredit, type ReleaseResult } from './engines/release.ts';
import { TradeEngine, type TradeEvent, type WearSignalSource } from './engines/trade.ts';
import { parseChargeSuccess } from './paystackWebhook.ts';
import type { ReceiptStore } from './receipts.ts';
import type { WatchReport } from './engines/watch.ts';
import {
  formatTokenAmount,
  observeMeet,
  shortAddr,
  startMeet,
  type MeetSession,
  type SeenTransfer,
} from './engines/meet.ts';
import {
  checkClaims,
  type TruthReport,
  type TruthSource,
  type WalletHistoryAdapter,
} from './engines/truth.ts';

export const PAIR_CODE_TTL_MS = 10 * 60_000;
export const HOLD_TO_CONFIRM_MS = 1_500;
/** How long "NOT RELEASED" stays up before the order countdown redraws (longer than a 2 s glance). */
export const REFUSED_SHOW_MS = 4_000;
/** Two-key confirm: both keys (ring, temple) must be held within this window. */
export const TWO_KEY_WINDOW_MS = 3_000;

export interface Notifier {
  send(tgUserId: number, text: string): Promise<void>;
  /** Optional: send a file (dispute evidence packs). */
  sendDocument?(
    tgUserId: number,
    filename: string,
    content: string,
    caption: string,
  ): Promise<void>;
}

/** SIMULATED SIGNAL overrides from the dev panel (the simulator emits no device status / speaker role / source). */
export interface SimSignal {
  wearing: boolean | null; // null = no override
  speaker: 'self' | 'other' | 'unknown';
  longPressSource: InputSource;
}

interface Session {
  id: string;
  tgUserId?: number;
  pairCode?: string;
  pairCodeExpiresAt?: number;
}

interface ActiveOrder {
  externalId: string;
  amountMinor: number;
  currency: string;
  buyerRealName: string;
  createdAt: number;
  expiresAt: number;
  last?: ReleaseResult;
  released: boolean;
  /** NAME_REVIEW: the owner looked at the names and approved this exact payment reference. */
  reviewApprovedRef?: string;
}

interface Screen {
  screen: ScreenName;
  lines: Lines;
  mock: boolean;
}

export interface RuntimeDeps {
  db: DB;
  now: () => number;
  notifier: Notifier;
  sendToGlasses: (sessionId: string, msg: ServerToGlasses) => void;
  trade: TradeEngine;
  truthSource: TruthSource;
  /** Extra Truth sources by the brand a message claims (e.g. Bybit testnet). Default: truthSource. */
  truthByBrand?: Readonly<Record<string, TruthSource>>;
  wallet: WalletHistoryAdapter;
  guardCtx: GuardContext;
  p2p?: BybitP2PMockAdapter;
  /** Paystack TEST mode: start a payment for the order and ask Paystack whether it arrived. */
  payments?: {
    initialize(o: {
      amountMinor: number;
      email: string;
      reference: string;
      currency?: string;
    }): Promise<{
      authorizationUrl: string;
      reference: string;
    }>;
    verify(reference: string): Promise<Record<string, unknown>>;
  };
  /** Event: live price for the glasses line (OKX demo ticker). */
  lastPrice?: () => Promise<number | undefined>;
  /** Trade: place a limit order on the exchange (OKX demo). Returns the exchange order id. */
  placeOrder?: (side: 'buy' | 'sell', px: string, sz: string) => Promise<string>;
  /** Orders at or above this notional (USD) need a deliberate hold on the glasses. */
  bigOrderUsd?: number;
  /** Chat Automation: send a reply in an authorized chat, on the user's behalf (only after a glasses hold). */
  sendBusinessReply?: (connectionId: string, chatId: number, text: string) => Promise<void>;
  /** Paystack customer used as the demo buyer (its name is the MOCK payer name). */
  demoPayerEmail?: string;
  /** P1-4: signs away reports, verdicts, releases and SOS messages. */
  receipts?: ReceiptStore;
  /** Base URL printed in receipt verify links. */
  publicBaseUrl?: string;
  /** P1-4 voice: opens a speech-to-text stream that reports final transcripts. */
  stt?: (onFinal: (text: string) => void) => SttStream;
  /** TEMPORARY test aid: keep the last 5 transcripts in memory for the private dev panel (VOICE_DEBUG=1). */
  voiceDebug?: boolean;
  /** Optional AI reader (Fortytwo): suggests account claims in a flagged message. Never decides anything. */
  ai?: { readClaims(maskedText: string): Promise<string[]> };
}

const SHORT_FINDING: Record<string, string> = {
  WITHDRAWAL_PENDING: 'No withdrawal pending',
  DEPOSIT_FAILED: 'No failed deposit',
  UNAUTHORISED_POSITION: 'No open positions',
  ACCOUNT_FROZEN: 'Account is not frozen',
  FUNDS_AT_RISK: 'Balances look normal',
};

/** Evidence masking: names masked, long digit runs (accounts, codes) masked. */
export function maskEvidence(text: string, senderName?: string): string {
  let out = text.replace(/\d{6,}/g, (d) => d.slice(0, 2) + '*'.repeat(d.length - 2));
  if (senderName) out = out.split(senderName).join(maskName(senderName));
  return out;
}

export class GlayrRuntime {
  readonly sim: SimSignal = { wearing: null, speaker: 'unknown', longPressSource: 'unknown' };
  private readonly sessions = new Map<string, Session>();
  private readonly connected = new Set<string>();
  private ownerTgId: number | undefined;
  private screen: Screen = { screen: 'HOME', lines: copy.home(false, 'OKX demo'), mock: false };
  private lastAlert:
    | {
        evidenceId: number;
        brand?: string;
        guard: GuardResult;
        truth?: TruthReport;
        business?: { connectionId: string; chatId: number; messageId: number };
      }
    | undefined;
  /** Risk of the last screened message (lets Chat Automation stay silent on harmless chats). */
  lastRisk: 'LOW' | 'MEDIUM' | 'HIGH' | undefined;
  /** A safe reply waiting for the wearer's hold (Chat Automation). */
  private pendingReply:
    | {
        connectionId: string;
        chatId: number;
        text: string;
        evidenceId: number;
        expiresAt: number;
        token: string;
      }
    | undefined;
  /** Single-use tokens bound to the exact action and amount (orders) or text (replies). */
  private readonly approvals: Approvals;
  private order: ActiveOrder | undefined;
  private pressStartedAt: number | undefined;
  private pendingRefs: string[] = [];
  private lastPollAt = 0;
  private refusedShownUntil = 0;
  /** What the ALERT screen is showing: a Guard/Truth card (tap = mark scam) or Watch news (tap = back). */
  private alertKind: 'guard' | 'watch' | 'event' = 'guard';
  /** Event (P2-1): a listening session the user started with /event on. */
  private eventListening = false;
  /**
   * Mini App preferences (applied live): payment verification (name-match threshold, order payment window),
   * confirmation hold length, spoken SOS on/off, and whether Chat Automation screening is paused.
   */
  readonly prefs = {
    nameThreshold: 0.85,
    payWindowS: 900,
    holdMs: HOLD_TO_CONFIRM_MS,
    voiceSos: true,
    screeningPaused: false,
  };
  setPrefs(p: Partial<typeof this.prefs>): void {
    Object.assign(this.prefs, p);
    this.refreshMic();
  }
  /** Trading policy: pause entries on market events (Mini App, default on). */
  private eventAutoPause = true;
  setEventAutoPause(on: boolean): void {
    this.eventAutoPause = on;
  }
  private lastEventAt = 0;
  /** Last Truth report: reused as STALE (with its age) when the exchange cannot be read. */
  private lastTruth: TruthReport | undefined;
  private readonly d: RuntimeDeps;
  private readonly p2p: BybitP2PMockAdapter;

  constructor(deps: RuntimeDeps) {
    this.d = deps;
    this.p2p = deps.p2p ?? new BybitP2PMockAdapter();
    this.approvals = new Approvals(deps.db);
    deps.trade.onEvent((e) => this.onTradeEvent(e));
    this.screen = this.homeScreen();
  }

  // ── sessions and pairing ───────────────────────────────────────────────────────────────────────────────

  /** Glasses connected. Returns the session id (new or restored) and pushes the right screen. */
  hello(requested?: string, bind?: (sessionId: string) => void): string {
    const now = this.d.now();
    let s = requested ? this.sessions.get(requested) : undefined;
    if (!s && requested) {
      const row = this.d.db
        .prepare(
          'SELECT s.glasses_session_id id, u.tg_user_id tg FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE glasses_session_id = ?',
        )
        .get(requested) as { id: string; tg: number | null } | undefined;
      if (row) {
        s = { id: row.id, ...(row.tg ? { tgUserId: row.tg } : {}) };
        this.sessions.set(s.id, s);
        if (row.tg && this.ownerTgId === undefined) this.ownerTgId = row.tg;
      }
    }
    if (!s) {
      s = { id: randomBytes(12).toString('hex') };
      this.sessions.set(s.id, s);
      this.d.db.prepare('INSERT INTO sessions (glasses_session_id) VALUES (?)').run(s.id);
    }
    bind?.(s.id); // let the transport register the socket before anything is sent
    this.connected.add(s.id);
    this.d.sendToGlasses(s.id, { type: 'session', sessionId: s.id, paired: Boolean(s.tgUserId) });
    if (!s.tgUserId) {
      this.showPairCode(s, now);
    } else {
      this.d.sendToGlasses(s.id, { type: 'screen', ...this.screen });
      this.sendMic(s.id);
    }
    return s.id;
  }

  // ── Record (P2-2): a spoken or written deal → both parties confirm → signed receipt ────────────────────

  private recording:
    | {
        counterparty?: number;
        texts: string[];
        startedAt: number;
        speakers: { self: number; other: number; unknown: number };
      }
    | undefined;
  private pendingRecord:
    | {
        terms: DealTerms;
        summary: string[];
        evidence: string;
        counterparty?: number;
        speakers?: { self: number; other: number; unknown: number };
      }
    | undefined;

  private ensureRecordsSchema(): void {
    this.d.db.exec(`CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY,
  owner_tg INTEGER NOT NULL,
  counterparty_tg INTEGER,
  terms_json TEXT NOT NULL,
  evidence_sha256 TEXT NOT NULL,
  speakers_json TEXT,
  owner_confirmed_at INTEGER NOT NULL,
  counterparty_answered_at INTEGER,
  status TEXT NOT NULL
);`);
  }

  /** /record start [counterparty id]: listen for deal terms (speech-to-text). */
  startRecording(counterparty?: number): string {
    if (!this.d.stt)
      return 'Recording needs speech-to-text (DEEPGRAM_API_KEY). Use /record text … instead.';
    this.recording = {
      texts: [],
      startedAt: this.d.now(),
      speakers: { self: 0, other: 0, unknown: 0 },
      ...(counterparty !== undefined ? { counterparty } : {}),
    };
    audit(this.d.db, 'record', 'STARTED', { counterparty: counterparty ?? null }, this.d.now());
    this.refreshMic();
    this.show({ screen: 'CONFIRM', lines: copy.recording(), mock: false });
    return 'Recording. Say the amount, asset, price and due time. Double tap on the glasses (or /record stop) to finish.';
  }

  /** Transcripts during a recording are kept in memory only, never stored or logged. */
  private recordHeard(text: string, roles: { self: number; other: number; unknown: number }): void {
    const r = this.recording;
    if (!r) return;
    r.texts.push(text);
    // Speaker attribution per statement (majority of its audio frames); it helps, it does not prove identity.
    const who =
      roles.self > roles.other && roles.self >= roles.unknown
        ? 'self'
        : roles.other > roles.self && roles.other >= roles.unknown
          ? 'other'
          : 'unknown';
    r.speakers[who]++;
  }

  /** /record stop (or double tap): extract the terms and ask the wearer to confirm with a hold. */
  stopRecording(): string {
    const r = this.recording;
    if (!r) return 'Not recording.';
    this.recording = undefined;
    this.refreshMic();
    return this.proposeRecord(r.texts.join(' '), r.counterparty, r.speakers);
  }

  /** /record text <counterparty id> <terms>: the written path. */
  recordFromText(text: string, counterparty?: number): string {
    return this.proposeRecord(text, counterparty);
  }

  private proposeRecord(
    text: string,
    counterparty?: number,
    speakers?: { self: number; other: number; unknown: number },
  ): string {
    const terms = extractTerms(text);
    if (!hasTerms(terms)) {
      this.show(this.homeScreen());
      return 'No deal terms found (amount with an asset, or a price). Nothing recorded.';
    }
    const summary = termsSummary(terms);
    this.pendingRecord = {
      terms,
      summary,
      evidence: transcriptHash(text),
      ...(counterparty !== undefined ? { counterparty } : {}),
      ...(speakers ? { speakers } : {}),
    };
    this.show({ screen: 'CONFIRM', lines: copy.recordConfirm(summary), mock: false });
    return [
      'Terms found:',
      ...summary.map((s) => `• ${s}`),
      'Hold on the glasses to confirm (double tap to drop).',
    ].join('\n');
  }

  /** Hold on the record confirmation: the wearer agrees; the counterparty is asked next. */
  private async confirmRecordByOwner(): Promise<void> {
    const p = this.pendingRecord;
    if (!p || this.ownerTgId === undefined) return;
    this.pendingRecord = undefined;
    this.ensureRecordsSchema();
    const now = this.d.now();
    const id = Number(
      this.d.db
        .prepare(
          'INSERT INTO records (owner_tg, counterparty_tg, terms_json, evidence_sha256, speakers_json, owner_confirmed_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          this.ownerTgId,
          p.counterparty ?? null,
          JSON.stringify(p.terms),
          p.evidence,
          p.speakers ? JSON.stringify(p.speakers) : null,
          now,
          p.counterparty !== undefined ? 'AWAITING_COUNTERPARTY' : 'CONFIRMED',
        ).lastInsertRowid,
    );
    audit(this.d.db, 'record', 'OWNER_CONFIRMED', { id }, now);
    this.show({
      screen: 'CONFIRM',
      lines: [
        'RECORD CONFIRMED',
        `Deal #${id}`,
        p.counterparty ? 'Waiting for the other side' : 'Receipt sent',
      ],
      mock: false,
    });
    if (p.counterparty === undefined) {
      this.notifyOwner(this.recordReceiptText(id, p.terms, p.evidence, now, undefined, p.speakers));
      return;
    }
    await this.d.notifier
      .send(
        p.counterparty,
        [
          `🤝 Glayr Record: deal #${id} needs your confirmation`,
          ...p.summary.map((s) => `• ${s}`),
          `Reply /confirm ${id} if these are the terms you agreed, or /reject ${id}.`,
        ].join('\n'),
      )
      .catch(() =>
        this.notifyOwner(
          'The other side has not started the Glayr bot, so they could not be asked.',
        ),
      );
    this.notifyOwner(`Deal #${id} confirmed by you. Waiting for the other side to /confirm ${id}.`);
  }

  /** The counterparty's /confirm or /reject. */
  answerRecord(fromTgId: number, id: number, yes: boolean): string {
    this.ensureRecordsSchema();
    const row = this.d.db
      .prepare(
        'SELECT owner_tg o, counterparty_tg c, terms_json t, evidence_sha256 e, speakers_json sp, owner_confirmed_at oc, status s FROM records WHERE id = ?',
      )
      .get(id) as
      | {
          o: number;
          c: number | null;
          t: string;
          e: string;
          sp: string | null;
          oc: number;
          s: string;
        }
      | undefined;
    if (!row || row.c !== fromTgId) return 'No such deal waiting for you.';
    if (row.s !== 'AWAITING_COUNTERPARTY') return 'This deal was already answered.';
    const now = this.d.now();
    this.d.db
      .prepare('UPDATE records SET status = ?, counterparty_answered_at = ? WHERE id = ?')
      .run(yes ? 'CONFIRMED' : 'REJECTED', now, id);
    audit(
      this.d.db,
      'record',
      yes ? 'COUNTERPARTY_CONFIRMED' : 'COUNTERPARTY_REJECTED',
      { id },
      now,
    );
    if (!yes) {
      void this.d.notifier
        .send(row.o, `Deal #${id} was rejected by the other side. No receipt issued.`)
        .catch(() => undefined);
      return `You rejected deal #${id}.`;
    }
    const terms = JSON.parse(row.t) as DealTerms;
    const speakers = row.sp
      ? (JSON.parse(row.sp) as { self: number; other: number; unknown: number })
      : undefined;
    const text = this.recordReceiptText(id, terms, row.e, row.oc, now, speakers);
    void this.d.notifier.send(row.o, text).catch(() => undefined);
    return text;
  }

  private recordReceiptText(
    id: number,
    terms: DealTerms,
    evidence: string,
    ownerAt: number,
    otherAt: number | undefined,
    speakers?: { self: number; other: number; unknown: number },
  ): string {
    return this.signed(
      [
        `🤝 Glayr Record · deal #${id}`,
        ...termsSummary(terms).map((s) => `• ${s}`),
        `• confirmed by the wearer at ${new Date(ownerAt).toISOString()}`,
        ...(otherAt !== undefined
          ? [`• confirmed by the other side at ${new Date(otherAt).toISOString()}`]
          : []),
        `• transcript SHA-256 ${evidence.slice(0, 16)}… (the transcript itself is not stored)`,
        ...(speakers
          ? [
              `• statements: ${speakers.self} by the wearer, ${speakers.other} by another voice, ${speakers.unknown} unattributed`,
            ]
          : []),
        'Speaker attribution helps identify statements; it does not prove identity or consent.',
      ].join('\n'),
      'record',
      {
        id,
        terms,
        evidenceSha256: evidence,
        ownerConfirmedAt: ownerAt,
        counterpartyConfirmedAt: otherAt ?? null,
        speakers: speakers ?? null,
      },
    );
  }

  /**
   * Meet: a BTC price spoken in USD/USDT is compared with the live OKX ticker (the one market Glayr reads from a
   * verified source). More than 3 % away → a glasses warning. Glayr does not say what to do; it shows the gap.
   */
  private async checkSpokenPrice(text: string): Promise<void> {
    const p = extractTerms(text).price;
    if (!p || p.per !== 'BTC' || !/^\d+(\.\d+)?( (USD|USDT))?$/.test(p.value)) return;
    const spoken = Number(p.value.split(' ')[0]);
    const market = await this.d.lastPrice?.().catch(() => undefined);
    if (!(spoken > 0) || market === undefined || !(market > 0)) return;
    const diffPct = ((spoken - market) / market) * 100;
    audit(this.d.db, 'meet', 'SPOKEN_PRICE', { diffPct: Number(diffPct.toFixed(2)) }, this.d.now());
    if (Math.abs(diffPct) < 3) return;
    const lines: Lines = [
      'MEET · price check',
      clip(`Said ${spoken.toLocaleString('en-US')} per BTC`, 32),
      clip(
        `Market ${market.toLocaleString('en-US')} (${diffPct > 0 ? '+' : ''}${diffPct.toFixed(1)}%)`,
        32,
      ),
      'Double tap: back',
    ];
    this.show({ screen: 'MEET', lines, mock: false });
    this.notifyOwner(
      `Price check: ${spoken.toLocaleString('en-US')} per BTC was said; OKX shows ${market.toLocaleString('en-US')} (${diffPct.toFixed(1)}% difference).`,
    );
  }

  // ── Event (P2-1): market-moving terms heard during a listening session ───────────────────────────────

  /** /event on|off. Listening needs speech-to-text; the mic follows. */
  setEventListening(on: boolean): string {
    if (on && !this.d.stt) return 'Event needs speech-to-text (DEEPGRAM_API_KEY) to listen.';
    this.eventListening = on;
    audit(
      this.d.db,
      `tg:${this.ownerTgId ?? 'unknown'}`,
      on ? 'EVENT_ON' : 'EVENT_OFF',
      {},
      this.d.now(),
    );
    this.refreshMic();
    return on
      ? 'Event listening on. If a market-moving topic is announced while Trade is armed, Glayr pauses entry orders, keeps your stops and asks you to re-arm.'
      : 'Event listening off.';
  }

  /** Heard a market-moving term: show it with the live price; while ARMED, pause entries and require a re-arm. */
  async onMarketEvent(terms: string[]): Promise<void> {
    const now = this.d.now();
    const price = await this.d.lastPrice?.().catch(() => undefined);
    const asset = this.d.trade.status().asset.split('-')[0] ?? 'BTC';
    const isArmed = this.d.trade.status().state === 'ARMED';
    const armed = isArmed && this.eventAutoPause; // "armed" here means: pause now
    let cancelled = 0;
    if (armed) {
      const r = await this.d.trade.kill(); // cancels entry orders only; protective stops stay; timer off
      cancelled = r.cancelled;
    }
    audit(this.d.db, 'event', 'MARKET_EVENT', { terms, armed, cancelled }, now);
    this.alertKind = 'event';
    this.show({
      screen: 'ALERT',
      lines: copy.marketEvent(terms[0]!, asset, price, armed ? cancelled : undefined),
      mock: false,
    });
    this.notifyOwner(
      this.signed(
        [
          `📢 Glayr Event: "${terms.join('", "')}" heard${price !== undefined ? ` · ${asset} ${price.toLocaleString('en-US')}` : ''}`,
          armed
            ? `Trade paused: ${cancelled} entry order(s) cancelled, protective stops kept. Hold on the glasses or /arm to re-arm.`
            : isArmed
              ? 'Trade stays armed: your policy is set to notify only (change it in /setup).'
              : 'Trade was not armed: nothing changed.',
          'Glayr does not predict direction.',
        ].join('\n'),
        'market_event',
        { terms, armed, cancelled, price: price ?? null },
      ),
    );
  }

  // ── Voice: spoken SOS code word (P1-4) ───────────────────────────────────────────────────────────────

  private stt: { stream: SttStream; lastAudioAt: number } | undefined;
  private roles = { self: 0, other: 0, unknown: 0 };

  /** The mic is on only when speech-to-text is configured and the owner has a code word. */
  micWanted(): boolean {
    if (!this.d.stt || this.ownerTgId === undefined) return false;
    if (this.eventListening || this.recording) return true;
    // While armed, listen for "Glayr disarm / kill" (wearer voice only).
    if (['ARMED', 'AWAY', 'RETURNING'].includes(this.d.trade.status().state)) return true;
    if (!this.prefs.voiceSos) return false;
    const row = this.d.db
      .prepare('SELECT code_word_hash h FROM users WHERE tg_user_id = ?')
      .get(this.ownerTgId) as { h: string | null } | undefined;
    return Boolean(row?.h);
  }

  private sendMic(sessionId: string): void {
    this.d.sendToGlasses(sessionId, { type: 'mic', on: this.micWanted() });
  }

  /** Call after the code word changes (Mini App) so the glasses switch the mic. */
  refreshMic(): void {
    for (const id of this.connected) if (this.sessions.get(id)?.tgUserId) this.sendMic(id);
  }

  /**
   * One PCM frame from paired glasses. The SDK's speaker role is used when known; in the simulator it is always
   * "unknown", so the dev panel's SIMULATED speaker signal stands in. Audio is streamed, never stored.
   */
  /** Voice diagnostics for the dev panel: counts only, never transcript text. */
  private wakeHeardAt = 0;
  /** VOICE_DEBUG only: last transcripts, memory only, never logged or stored. */
  private debugTranscripts: string[] = [];
  /** What was said in the last few seconds, for voice orders split into pieces (memory only). */
  private voiceWindow: Array<{ text: string; at: number }> = [];
  private voiceCounts = {
    frames: 0,
    framesDropped: 0,
    transcripts: 0,
    lastFrameAt: 0,
    last: undefined as { wake: boolean; command: boolean } | undefined,
  };
  voiceStats(): {
    micWanted: boolean;
    sttConfigured: boolean;
    frames: number;
    framesDropped: number;
    transcripts: number;
    lastFrameAgoS: number | null;
    lastHeard: { wake: boolean; command: boolean } | null;
    debugTranscripts?: string[];
  } {
    const c = this.voiceCounts;
    return {
      micWanted: this.micWanted(),
      sttConfigured: Boolean(this.d.stt),
      frames: c.frames,
      framesDropped: c.framesDropped,
      transcripts: c.transcripts,
      lastFrameAgoS: c.lastFrameAt ? Math.round((this.d.now() - c.lastFrameAt) / 1000) : null,
      lastHeard: c.last ?? null,
      ...(this.d.voiceDebug ? { debugTranscripts: [...this.debugTranscripts] } : {}),
    };
  }

  audio(sessionId: string, role: SpeakerRole, pcm: Uint8Array): void {
    this.voiceCounts.lastFrameAt = this.d.now();
    if (!this.d.stt || !this.sessions.get(sessionId)?.tgUserId) {
      this.voiceCounts.framesDropped++;
      return;
    }
    this.voiceCounts.frames++;
    const effective = role !== 'unknown' ? role : this.sim.speaker;
    this.roles[effective]++;
    if (!this.stt) {
      this.stt = {
        stream: this.d.stt((t) => void this.onTranscript(t)),
        lastAudioAt: this.d.now(),
      };
    }
    this.stt.lastAudioAt = this.d.now();
    this.stt.stream.send(pcm);
  }

  /** A final transcript. It is checked for the code word and then dropped: never logged or stored. */
  async onTranscript(text: string): Promise<void> {
    this.voiceCounts.transcripts++;
    this.voiceCounts.last = voiceShape(text);
    if (this.d.voiceDebug) this.debugTranscripts = [...this.debugTranscripts, text].slice(-5);
    const roles = this.roles;
    this.roles = { self: 0, other: 0, unknown: 0 };
    if (this.ownerTgId === undefined) return;
    if (this.recording) this.recordHeard(text, roles);
    if (this.activeMeet()) await this.checkSpokenPrice(text);
    if (this.eventListening) {
      const terms = detectEventTerms(text);
      if (terms.length > 0 && this.d.now() - this.lastEventAt >= EVENT_COOLDOWN_MS) {
        this.lastEventAt = this.d.now();
        await this.onMarketEvent(terms);
      }
    }
    const wearer = roles.self > 0 && roles.self >= roles.other + roles.unknown;
    const simulated = this.sim.speaker !== 'unknown';
    // Voice Trade commands ("Glayr disarm", "Glayr kill", voice orders): only in the wearer's own voice
    // (speakerRole Self). A lone wake word ("Glayr…") keeps the next command valid for a few seconds.
    const shape = voiceShape(text);
    if (shape.wake && !shape.command) this.wakeHeardAt = this.d.now();
    const woken = this.d.now() - this.wakeHeardAt <= WAKE_HOLD_MS;
    const cmd = voiceTradeCommand(text, woken);
    if (cmd) {
      if (!wearer) {
        audit(this.d.db, 'voice', 'TRADE_CMD_NOT_WEARER', { cmd, roles, simulated }, this.d.now());
        this.notifyOwner(`"Glayr ${cmd}" was heard, but not in your own voice. Nothing done.`);
        return;
      }
      audit(this.d.db, 'voice', 'TRADE_CMD', { cmd, simulated }, this.d.now());
      this.notifyOwner(`Voice: ${cmd === 'kill' ? await this.kill() : await this.disarm()}`);
      return;
    }
    // Voice orders: only in the wearer's own voice, and through the same path as /order (armed only; big
    // orders still need the two-key confirm on the glasses).
    // Speech-to-text finalises tiny pieces ("Glasses" | "buy" | "0.001" | "at" | "50" | "thousand."), so voice
    // orders are matched against a short rolling window of what was just said (memory only, never stored).
    const now2 = this.d.now();
    this.voiceWindow = [
      ...this.voiceWindow.filter((w) => now2 - w.at <= VOICE_WINDOW_MS),
      {
        text,
        at: now2,
      },
    ];
    const order = voiceOrderCommand(this.voiceWindow.map((w) => w.text).join(' '));
    if (order) this.voiceWindow = []; // one order per sentence
    if (order) {
      if (!wearer) {
        audit(this.d.db, 'voice', 'ORDER_NOT_WEARER', { roles, simulated }, this.d.now());
        this.notifyOwner('A voice order was heard, but not in your own voice. Nothing placed.');
        return;
      }
      audit(this.d.db, 'voice', 'ORDER', { side: order.side, simulated }, this.d.now());
      this.notifyOwner(`Voice order: ${await this.requestOrder(order.side, order.sz, order.px)}`);
      return;
    }
    const row = this.d.db
      .prepare('SELECT code_word_hash h FROM users WHERE tg_user_id = ?')
      .get(this.ownerTgId) as { h: string | null } | undefined;
    if (!(await codeWordSpoken(text, row?.h))) return;
    if (!wearer) {
      audit(this.d.db, 'voice', 'CODE_WORD_NOT_WEARER', { roles, simulated }, this.d.now());
      this.notifyOwner('Your SOS word was heard, but not in your own voice. SOS NOT sent.');
      return;
    }
    audit(this.d.db, 'voice', 'CODE_WORD_SPOKEN', { simulated }, this.d.now());
    await this.sos();
  }

  /** Close an idle speech stream (no audio for 15 s). */
  private sttIdle(now: number): void {
    if (this.stt && now - this.stt.lastAudioAt > 15_000) {
      this.stt.stream.close();
      this.stt = undefined;
    }
  }

  /** Show the pairing code, issuing a fresh one if there is none or it expired. */
  private showPairCode(s: Session, now: number): void {
    if (!s.pairCode || (s.pairCodeExpiresAt ?? 0) < now) {
      s.pairCode = String(randomInt(0, 1_000_000)).padStart(6, '0');
      s.pairCodeExpiresAt = now + PAIR_CODE_TTL_MS;
      this.d.db
        .prepare(
          'UPDATE sessions SET pair_code = ?, pair_code_expires_at = ? WHERE glasses_session_id = ?',
        )
        .run(s.pairCode, s.pairCodeExpiresAt, s.id);
    }
    this.d.sendToGlasses(s.id, {
      type: 'screen',
      screen: 'PAIR',
      lines: copy.pair(s.pairCode),
      mock: false,
    });
  }

  disconnected(sessionId: string): void {
    this.connected.delete(sessionId);
  }

  /** /pair <code> from Telegram. */
  private bigOrderLimit: number | undefined;
  bigOrderUsd(): number {
    return this.bigOrderLimit ?? this.d.bigOrderUsd ?? 500;
  }
  setBigOrderUsd(v: number): void {
    this.bigOrderLimit = v;
  }

  /** Mini App "revoke": unbind the glasses from the owner. The glasses go back to the pairing screen. */
  async unpair(tgUserId: number): Promise<string> {
    if (this.ownerTgId !== tgUserId) return 'These glasses are not paired to you.';
    await this.d.trade.kill(); // never leave orders protected by a session nobody can see
    this.d.db
      .prepare(
        'UPDATE sessions SET user_id = NULL WHERE user_id = (SELECT id FROM users WHERE tg_user_id = ?)',
      )
      .run(tgUserId);
    audit(this.d.db, `tg:${tgUserId}`, 'UNPAIRED', {}, this.d.now());
    this.ownerTgId = undefined;
    for (const id of this.connected) {
      const s = this.sessions.get(id);
      if (!s) continue;
      delete s.tgUserId;
      this.d.sendToGlasses(id, { type: 'mic', on: false });
      this.d.sendToGlasses(id, { type: 'session', sessionId: id, paired: false });
      this.showPairCode(s, this.d.now());
    }
    return 'Glasses unpaired. Trading was stopped and the microphone switched off.';
  }

  pair(tgUserId: number, code: string): { ok: true } | { ok: false; reason: string } {
    const now = this.d.now();
    const s = [...this.sessions.values()].find(
      (x) => x.pairCode === code && (x.pairCodeExpiresAt ?? 0) >= now,
    );
    if (!s)
      return {
        ok: false,
        reason: 'Code not found or expired. Look at the glasses for the current code.',
      };
    if (this.ownerTgId !== undefined && this.ownerTgId !== tgUserId) {
      return { ok: false, reason: 'These glasses belong to another Telegram account.' };
    }
    const userId = upsertUser(this.d.db, tgUserId, now);
    this.d.db
      .prepare(
        'UPDATE sessions SET user_id = ?, paired_at = ?, pair_code = NULL WHERE glasses_session_id = ?',
      )
      .run(userId, now, s.id);
    s.tgUserId = tgUserId;
    delete s.pairCode;
    this.ownerTgId = tgUserId;
    audit(this.d.db, `tg:${tgUserId}`, 'PAIRED', { session: s.id.slice(0, 6) }, now);
    this.d.sendToGlasses(s.id, { type: 'session', sessionId: s.id, paired: true });
    this.show(this.homeScreen());
    return { ok: true };
  }

  owner(): number | undefined {
    return this.ownerTgId;
  }

  /** Guard lists for other screeners (Shield in groups). */
  guardContext(): GuardContext {
    return this.d.guardCtx;
  }

  isOwner(tgUserId: number): boolean {
    return this.ownerTgId === tgUserId;
  }

  // ── screens ──────────────────────────────────────────────────────────────────────────────────────────

  private homeScreen(lastEvent?: string): Screen {
    const st = this.d.trade.status();
    const armed = st.state === 'ARMED';
    if (st.state === 'BLOCKED')
      return {
        screen: 'HOME',
        lines: copy.tradeBlocked(st.blockDetail ?? st.blockReason ?? ''),
        mock: false,
      };
    if (st.state === 'AWAY')
      return {
        screen: 'HOME',
        lines: copy.tradeAway(st.lastAwayReport?.cancelled ?? 0),
        mock: false,
      };
    if (armed && !lastEvent)
      return { screen: 'HOME', lines: copy.tradeArmed(st.exchange), mock: false };
    return { screen: 'HOME', lines: copy.home(armed, st.exchange, lastEvent), mock: false };
  }

  private show(s: Screen): void {
    this.screen = s;
    for (const id of this.connected) {
      const sess = this.sessions.get(id);
      if (sess?.tgUserId) this.d.sendToGlasses(id, { type: 'screen', ...s });
    }
  }

  currentScreen(): Screen {
    return this.screen;
  }

  private notifyOwner(text: string): void {
    if (this.ownerTgId === undefined) return;
    this.d.notifier.send(this.ownerTgId, text).catch(() => undefined);
  }

  /** Appends a signed receipt line (P1-4) when receipts are configured. The payload must be masked. */
  private signed(text: string, kind: string, payload: unknown): string {
    if (!this.d.receipts) return text;
    const r = this.d.receipts.issue(kind, payload, this.d.now());
    const base = this.d.publicBaseUrl ?? 'http://127.0.0.1:8787';
    return `${text}\n\n${this.d.receipts.telegramLine(r, base)}`;
  }

  // ── presence and Trade ───────────────────────────────────────────────────────────────────────────────

  /** Presence ping from the glasses. Freshness always comes from the glasses; the value may be SIMULATED. */
  async presence(sessionId: string, isWearing: boolean | null, source: WearSource): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (!s?.tgUserId) return;
    const now = this.d.now();
    let wear: boolean;
    let src: WearSignalSource;
    if (source === 'device' && isWearing !== null) {
      wear = isWearing;
      src = 'device';
    } else if (this.sim.wearing !== null) {
      wear = this.sim.wearing;
      src = 'simulated';
    } else {
      wear = false;
      src = 'none';
    }
    this.d.db
      .prepare(
        'UPDATE sessions SET last_presence_at = ?, is_wearing = ? WHERE glasses_session_id = ?',
      )
      .run(now, wear ? 1 : 0, sessionId);
    await this.d.trade.presence(wear, src, now);
  }

  tick(): Promise<void> {
    const now = this.d.now();
    this.sttIdle(now);
    // Unpaired glasses sitting on the PAIR screen get a fresh code when theirs expires.
    for (const id of this.connected) {
      const s = this.sessions.get(id);
      if (s && !s.tgUserId && (s.pairCodeExpiresAt ?? 0) < now) this.showPairCode(s, now);
    }
    if (
      this.order &&
      !this.order.released &&
      this.screen.screen === 'ORDER' &&
      now >= this.refusedShownUntil
    ) {
      this.showOrder();
    }
    // Ask Paystack about started payments every 5 s while an order is open (no public webhook URL needed).
    if (this.pendingRefs.length > 0 && now - this.lastPollAt >= 5_000) {
      this.lastPollAt = now;
      void this.pollPayments();
    }
    return this.d.trade.tick(this.d.now());
  }

  async arm(): Promise<string> {
    const st = await this.d.trade.arm(this.d.now());
    this.refreshMic();
    return st.state === 'ARMED'
      ? `ARMED · ${st.exchange}. Orders stay live only while your glasses are on.${st.exchange.startsWith('Binance') ? ' Note: on Binance the timer also cancels stop orders.' : ''}`
      : `Not armed: ${st.blockDetail ?? st.blockReason ?? st.state}`;
  }

  async disarm(): Promise<string> {
    await this.d.trade.disarm();
    this.refreshMic();
    this.show(this.homeScreen());
    return 'Disarmed. The exchange timer is off.';
  }

  async kill(): Promise<string> {
    const r = await this.d.trade.kill();
    // Only the paired owner can reach /kill (bot.ts checks), so the owner is the actor.
    audit(
      this.d.db,
      `tg:${this.ownerTgId ?? 'unknown'}`,
      'KILL',
      { cancelled: r.cancelled, cancelFailed: r.cancelFailed },
      this.d.now(),
    );
    this.show(this.homeScreen('Remote kill'));
    return r.cancelFailed
      ? 'Kill sent. Cancel failed on the exchange; check open orders in the exchange app.'
      : `Kill done: ${r.cancelled} order(s) cancelled, timer off.`;
  }

  private onTradeEvent(e: TradeEvent): void {
    const now = this.d.now();
    switch (e.type) {
      case 'STATE':
        audit(
          this.d.db,
          'trade',
          `STATE ${e.from}→${e.to}`,
          { reason: e.status.blockReason, wear: e.status.wearSource },
          now,
        );
        if (e.to === 'ARMED' || e.to === 'BLOCKED' || e.to === 'DISARMED') {
          if (this.screen.screen === 'HOME' || this.screen.screen === 'PAIR' || e.to === 'BLOCKED')
            this.show(this.homeScreen());
        }
        if (e.to === 'BLOCKED')
          this.notifyOwner(`Glayr Trade blocked: ${e.status.blockDetail ?? e.status.blockReason}`);
        break;
      case 'AWAY':
        audit(this.d.db, 'trade', 'AWAY', e, now);
        this.show({ screen: 'HOME', lines: copy.tradeAway(e.cancelled), mock: false });
        this.notifyOwner(
          e.cancelFailed
            ? 'Glasses off. Cancel failed — the exchange timer will cancel your orders within the window.'
            : `Glasses off: ${e.cancelled} order(s) cancelled on ${this.d.trade.status().exchange}.`,
        );
        break;
      case 'AWAY_REPORT': {
        const r = e.report;
        audit(this.d.db, 'trade', 'AWAY_REPORT', r, now);
        const lines = copy.awayReport({
          asset: this.d.trade.status().asset.split('-')[0] ?? 'BTC',
          ...(r.pricePct !== undefined ? { pricePct: r.pricePct } : {}),
          cancelled: r.cancelled,
          positionsOpen: r.positionsOpen,
          ...(r.liquidationDistancePct !== undefined
            ? { liquidationDistancePct: r.liquidationDistancePct }
            : {}),
          needsRearm: r.needsRearm,
        });
        this.show({ screen: 'AWAY_REPORT', lines, mock: false });
        this.notifyOwner(
          this.signed(
            [
              'Back. Away report:',
              `• away ${Math.round(r.awayMs / 1000)} s`,
              `• ${r.cancelled} order(s) cancelled${r.cancelFailed ? ' (exchange timer)' : ''}`,
              r.pricePct !== undefined
                ? `• price ${r.pricePct >= 0 ? '+' : ''}${r.pricePct.toFixed(2)}%`
                : '• price unavailable',
              `• open positions: ${r.positionsOpen}`,
              ...(r.openOrdersAfterCancel !== undefined
                ? [
                    `• ${this.d.trade.status().exchange} confirms ${r.openOrdersAfterCancel} entry order(s) open after the cancel`,
                  ]
                : []),
              ...(r.protectiveStops !== undefined
                ? [`• protective stops kept: ${r.protectiveStops}`]
                : []),
              ...(r.stopsTightened !== undefined
                ? [`• stops tightened when the glasses came off: ${r.stopsTightened}`]
                : []),
              ...(r.liquidationDistancePct !== undefined
                ? [`• nearest liquidation ${r.liquidationDistancePct.toFixed(1)}% from mark price`]
                : []),
              ...(r.needsRearm
                ? ['', 'Trade is now DISARMED. Hold on the glasses (or /arm) to re-arm.']
                : []),
            ].join('\n'),
            'away_report',
            r,
          ),
        );
        break;
      }
      case 'SESSION_EXPIRED':
        audit(this.d.db, 'trade', 'SESSION_EXPIRED', e, now);
        this.show(this.homeScreen('Session ended'));
        this.notifyOwner(
          this.signed(
            `Trading session reached its time limit (${Math.round(e.sessionMs / 60000)} min): ${e.cancelled} entry order(s) cancelled${e.cancelFailed ? ' (exchange timer)' : ''}, timer off. Re-arm with /arm.`,
            'session_expired',
            e,
          ),
        );
        break;
      case 'HEARTBEAT_FAILED':
        audit(
          this.d.db,
          'trade',
          'HEARTBEAT_FAILED',
          { failures: e.failures, detail: e.detail },
          now,
        );
        if (e.failures === 1)
          this.notifyOwner(
            'Heartbeat to the exchange failed. Still armed: if it keeps failing, the exchange cancels your orders by itself.',
          );
        break;
    }
  }

  // ── Guard → Truth ────────────────────────────────────────────────────────────────────────────────────

  /**
   * Chat Automation: the user tapped "Send safe reply" in Telegram. The reply is NOT sent yet: the glasses ask for a
   * deliberate hold first (Glayr never sends on the user's behalf without it). Valid for 60 s.
   */
  requestSafeReply(): string {
    const a = this.lastAlert;
    const draft = this.safeReplyDraft();
    if (!a?.business || !draft) return 'There is no message from an authorized chat to reply to.';
    if (!this.d.sendBusinessReply) return 'Replies are not available.';
    const binding = replyBinding(a.business.connectionId, a.business.chatId, draft);
    this.pendingReply = {
      connectionId: a.business.connectionId,
      chatId: a.business.chatId,
      text: draft,
      evidenceId: a.evidenceId,
      expiresAt: this.d.now() + 60_000,
      token: this.approvals.issue('reply', binding, this.d.now(), 60_000),
    };
    this.show({
      screen: 'CONFIRM',
      lines: ['SEND SAFE REPLY?', clip(`“${draft}”`, 32), 'Hold: send · 2x tap: cancel'],
      mock: false,
    });
    return 'Hold on the glasses within 60 s to send this reply from your account, or double tap to cancel.';
  }

  /** "Check again": re-run Truth for the last alert's claims against fresh exchange data. */
  async recheckLastAlert(): Promise<string> {
    const a = this.lastAlert;
    if (!a || a.guard.accountClaims.length === 0) return 'Nothing to check again.';
    const truth = await checkClaims(
      a.guard.accountClaims,
      this.truthSourceFor(a.guard.brand),
      this.d.wallet,
      this.d.now(),
      this.lastTruth,
    );
    this.lastTruth = truth;
    a.truth = truth;
    audit(this.d.db, 'truth', 'RECHECK', { verdict: truth.verdict }, this.d.now());
    return [
      `Checked again on ${truth.exchange}:`,
      ...truth.claims.map(
        (c) => `• [${c.status}] ${c.finding}${c.mock ? ' [MOCK: wallet history]' : ''}`,
      ),
    ].join('\n');
  }

  /** Chat Automation: the sender deleted messages. Evidence captured earlier is kept and marked. */
  businessMessagesDeleted(chatId: number, messageIds: readonly number[]): number {
    if (messageIds.length === 0) return 0;
    const ph = messageIds.map(() => '?').join(',');
    const r = this.d.db
      .prepare(
        `UPDATE evidence SET deleted_by_sender = 1 WHERE chat_id = ? AND message_id IN (${ph}) AND deleted_by_sender = 0`,
      )
      .run(String(chatId), ...messageIds.map(String));
    if (r.changes > 0) {
      audit(this.d.db, 'guard', 'SENDER_DELETED', { count: r.changes }, this.d.now());
      this.notifyOwner(
        `The sender deleted ${r.changes} flagged message(s). Glayr kept the evidence (masked) — see Recent warnings in /setup.`,
      );
    }
    return r.changes;
  }

  /**
   * A safe reply the user can send the scammer themself (Glayr never sends for the user). Built from the signals
   * Guard found; never quotes the scam text. Undefined when the last forward looked fine.
   */
  safeReplyDraft(): string | undefined {
    const a = this.lastAlert;
    if (!a || a.guard.risk === 'LOW') return undefined;
    const codes = new Set(a.guard.codes);
    const parts: string[] = [];
    if (
      codes.has('STAFF_CLAIM') ||
      codes.has('FIRST_CONTACT_STAFF') ||
      codes.has('OFFICIAL_ID_MISMATCH')
    ) {
      parts.push(
        `I don't handle account issues over DMs. I'll check my account myself in the official ${a.brand ?? 'exchange'} app.`,
      );
    }
    if (codes.has('SECRET_REQUEST'))
      parts.push('I never share codes, passwords or recovery phrases.');
    if (codes.has('REMOTE_ACCESS'))
      parts.push("I won't install anything or give anyone access to my device.");
    if (codes.has('BLOCKLISTED_LINK')) parts.push("I won't open that link.");
    if (parts.length === 0)
      parts.push(
        "I'll verify this myself through official channels. Please don't contact me again.",
      );
    return parts.join(' ');
  }

  /** A message the owner forwarded to the bot. Returns the Telegram reply text. */
  async handleForward(
    tgUserId: number,
    msg: {
      text: string;
      chatId: string;
      messageId: string;
      sender?: GuardInput['sender'];
      /** When the forward reached Telegram (Message.date × 1000). */
      sentAtMs?: number;
      /** Chat Automation (business bot): the message arrived in a chat the user authorized. */
      business?: { connectionId: string; chatId: number; messageId: number; firstContact: boolean };
    },
  ): Promise<string> {
    const now = this.d.now();
    const guard = detectScam(
      {
        text: msg.text,
        // A forward is a DM the user chose to check; in Chat Automation only a first message counts as first contact.
        forwardedPrivateDm: msg.business ? msg.business.firstContact : true,
        ...(msg.sender ? { sender: msg.sender } : {}),
      },
      this.d.guardCtx,
    );
    const userId = upsertUser(this.d.db, tgUserId, now);
    saveVerdict(this.d.db, 'guard', msg.messageId, guard.risk, guard.codes, now);
    this.lastRisk = guard.risk;
    audit(
      this.d.db,
      `tg:${tgUserId}`,
      'GUARD',
      { risk: guard.risk, codes: guard.codes, brand: guard.brand },
      now,
    );

    if (guard.risk === 'LOW') {
      return 'Glayr found nothing suspicious in this message. Stay careful: real exchange staff never DM you first.';
    }

    const senderName = msg.sender?.displayName ?? msg.sender?.username;
    const evidenceId = storeEvidence(
      this.d.db,
      {
        userId,
        chatId: msg.chatId,
        messageId: msg.messageId,
        maskedText: maskEvidence(msg.text, senderName),
      },
      now,
    );

    let truth: TruthReport | undefined;
    if (guard.accountClaims.length > 0) {
      truth = await checkClaims(
        guard.accountClaims,
        this.truthSourceFor(guard.brand),
        this.d.wallet,
        now,
        this.lastTruth,
      );
      this.lastTruth = truth;
      saveVerdict(this.d.db, 'truth', msg.messageId, truth.verdict, truth.claims, now);
      audit(
        this.d.db,
        'truth',
        'VERDICT',
        { verdict: truth.verdict, usesMock: truth.usesMock },
        now,
      );
    }
    this.alertKind = 'guard';
    this.lastAlert = {
      evidenceId,
      guard,
      ...(guard.brand ? { brand: guard.brand } : {}),
      ...(truth ? { truth } : {}),
      ...(msg.business
        ? {
            business: {
              connectionId: msg.business.connectionId,
              chatId: msg.business.chatId,
              messageId: msg.business.messageId,
            },
          }
        : {}),
    };

    // Glasses: one card with the claim and Glayr's finding.
    const disproved = truth?.claims.find((c) => c.result === 'DISPROVED');
    const verified = truth?.claims.find((c) => c.status === 'VERIFIED');
    const finding = disproved
      ? disproved.status === 'STALE'
        ? `${SHORT_FINDING[disproved.claim] ?? 'Claim not found'} (old)`
        : (SHORT_FINDING[disproved.claim] ?? 'Claim not found')
      : verified
        ? 'Claim matches account'
        : truth
          ? 'Glayr could not check'
          : (guard.reasons[0] ?? 'Looks like a scam');
    const mock = Boolean(disproved?.mock);
    this.show({ screen: 'ALERT', lines: copy.guardWithTruth(guard.brand, finding, mock), mock });
    // DoD "glasses alert within 5 s of the forward". Telegram's `date` has 1 s resolution.
    audit(
      this.d.db,
      'guard',
      'ALERT_SHOWN',
      {
        evidence: evidenceId,
        ...(msg.sentAtMs !== undefined ? { sinceForwardMs: this.d.now() - msg.sentAtMs } : {}),
      },
      this.d.now(),
    );

    const lines = [
      `⚠️ ${guard.risk} risk${guard.brand ? ` · claims to be ${guard.brand}` : ''}`,
      ...guard.reasons.map((r) => `• ${r}`),
    ];
    if (truth) {
      lines.push('', `Glayr checked ${truth.exchange}:`);
      for (const c of truth.claims)
        lines.push(`• [${c.status}] ${c.finding}${c.mock ? ' [MOCK: wallet history]' : ''}`);
      lines.push('Glayr can disprove claims; it cannot prove who is messaging you.');
    }
    lines.push(
      '',
      `Evidence #${evidenceId} saved (masked). On the glasses: tap = mark scam, hold = SOS.`,
    );
    // AI reading runs after the alert (it takes seconds), so it never delays the glasses.
    if (this.d.ai)
      this.aiFollowUp = this.aiReadAfterAlert(
        maskEvidence(msg.text, senderName),
        guard.accountClaims,
        msg.messageId,
        evidenceId,
        guard.brand,
      );
    return this.signed(lines.join('\n'), 'verdict', {
      evidence: evidenceId,
      risk: guard.risk,
      codes: guard.codes,
      brand: guard.brand ?? null,
      truth: truth
        ? {
            verdict: truth.verdict,
            usesMock: truth.usesMock,
            claims: truth.claims.map((c) => ({
              claim: c.claim,
              result: c.result,
              status: c.status,
              evidenceAt: c.evidenceAt,
              mock: c.mock,
            })),
          }
        : null,
    });
  }

  /** The exchange a claim is checked against: the claimed brand's account if connected, else the default. */
  private truthSourceFor(brand: string | undefined): TruthSource {
    return (brand && this.d.truthByBrand?.[brand]) || this.d.truthSource;
  }

  /** The latest AI follow-up (tests await it). */
  aiFollowUp: Promise<void> | undefined;

  /**
   * Optional AI reading (Fortytwo): suggests account claims the rules missed. It only widens which read-only
   * exchange checks run; the risk stays rule-based and the exchange data decides each claim. Sent as a
   * follow-up message only when it adds something.
   */
  private async aiReadAfterAlert(
    maskedText: string,
    ruleClaims: readonly AccountClaim[],
    messageId: string,
    evidenceId: number,
    brand?: string,
  ): Promise<void> {
    let added: AccountClaim[];
    try {
      const known = new Set<string>(ruleClaims);
      const valid = new Set<string>(ACCOUNT_CLAIMS);
      added = (await this.d.ai!.readClaims(maskedText)).filter(
        (c): c is AccountClaim => valid.has(c) && !known.has(c),
      );
      audit(this.d.db, 'ai', 'CLAIMS_SUGGESTED', { added }, this.d.now());
    } catch (e) {
      audit(
        this.d.db,
        'ai',
        'UNAVAILABLE',
        { error: (e as Error).message.slice(0, 80) },
        this.d.now(),
      );
      return;
    }
    if (added.length === 0) return;
    const now = this.d.now();
    const truth = await checkClaims(
      added,
      this.truthSourceFor(brand),
      this.d.wallet,
      now,
      this.lastTruth,
    );
    saveVerdict(this.d.db, 'truth', messageId, truth.verdict, truth.claims, now);
    const lines = [
      `🤖 AI reading (suggestion only) for evidence #${evidenceId}: the message also claims ${added.map((c) => c.toLowerCase().replace(/_/g, ' ')).join(', ')}.`,
      `Glayr checked ${truth.exchange}:`,
      ...truth.claims.map(
        (c) => `• [${c.status}] ${c.finding}${c.mock ? ' [MOCK: wallet history]' : ''}`,
      ),
      'The AI only chose what to check; the result comes from your exchange data.',
    ];
    this.notifyOwner(
      this.signed(lines.join('\n'), 'verdict', {
        evidence: evidenceId,
        ai: true,
        claims: truth.claims.map((c) => ({ claim: c.claim, status: c.status, mock: c.mock })),
      }),
    );
  }

  // ── Release ──────────────────────────────────────────────────────────────────────────────────────────

  /** Demo: a P2P buyer opens an order on the MOCK Bybit adapter. */
  openP2POrder(
    fiatAmount: number,
    buyerRealName: string,
    payWindowS = this.prefs.payWindowS,
  ): ActiveOrder {
    const now = this.d.now();
    const item = this.p2p.createSellOrder({
      fiatAmount,
      currencyId: 'NGN',
      tokenId: 'USDT',
      buyerRealName,
      now,
      payWindowS,
    });
    const order: ActiveOrder = {
      externalId: item.id,
      amountMinor: fiatToMinor(item.amount),
      currency: item.currencyId,
      buyerRealName: item.buyerRealName,
      createdAt: Number(item.createDate),
      expiresAt: now + payWindowS * 1000,
      released: false,
    };
    this.d.db
      .prepare(
        'INSERT OR IGNORE INTO p2p_orders (external_id, amount_minor, currency, buyer_real_name, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        order.externalId,
        order.amountMinor,
        order.currency,
        order.buyerRealName,
        item.status,
        order.createdAt,
      );
    audit(
      this.d.db,
      'release',
      'ORDER_OPENED',
      { id: order.externalId, amountMinor: order.amountMinor, mock: true },
      now,
    );
    this.order = order;
    this.pendingRefs = [];
    this.showOrder();
    return order;
  }

  /**
   * Open an order and start a real Paystack TEST-mode payment for its exact amount.
   * Returns the checkout link for the (demo) buyer; Glayr never sees card details.
   */
  async openP2POrderWithPayment(
    fiatAmount: number,
    buyerRealName: string,
    payerEmail?: string,
  ): Promise<{ order: ActiveOrder; checkoutUrl?: string; error?: string }> {
    const order = this.openP2POrder(fiatAmount, buyerRealName);
    if (!this.d.payments) return { order, error: 'Paystack not configured' };
    const reference = `GLAYR-${order.externalId}`.replace(/[^A-Za-z0-9.=-]/g, '-');
    try {
      const init = await this.d.payments.initialize({
        amountMinor: order.amountMinor,
        email: payerEmail ?? this.d.demoPayerEmail ?? 'glayr-probe-buyer@example.com',
        reference,
        currency: order.currency,
      });
      this.pendingRefs.push(init.reference);
      audit(
        this.d.db,
        'release',
        'PAYMENT_STARTED',
        { order: order.externalId, ref: init.reference },
        this.d.now(),
      );
      return { order, checkoutUrl: init.authorizationUrl };
    } catch (e) {
      return { order, error: (e as Error).message };
    }
  }

  /** Ask Paystack about payments started for the open order; ingest any that succeeded. */
  async pollPayments(): Promise<void> {
    if (!this.d.payments || !this.order || this.order.released) return;
    for (const ref of [...this.pendingRefs]) {
      try {
        const data = await this.d.payments.verify(ref);
        const credit = parseChargeSuccess(JSON.stringify({ event: 'charge.success', data }));
        if (credit) {
          this.pendingRefs = this.pendingRefs.filter((r) => r !== ref);
          this.ingestCredit(credit);
        }
      } catch {
        // Not paid yet (or Paystack unreachable): keep it pending; the order stays unreleased.
      }
    }
  }

  /**
   * Demo of a reused proof of payment: a buyer presents an OLD Paystack reference for a new order.
   * The data comes from Paystack (real), then goes through the same ledger checks.
   */
  async replayPayment(reference: string): Promise<ReleaseResult | undefined> {
    if (!this.d.payments) return undefined;
    const data = await this.d.payments.verify(reference);
    const credit = parseChargeSuccess(JSON.stringify({ event: 'charge.success', data }));
    if (!credit) return undefined;
    return this.ingestCredit(credit).result;
  }

  /** Paystack webhook delivered a verified charge.success. */
  ingestCredit(c: StoredCredit): { stored: boolean; result?: ReleaseResult } {
    const stored = insertCredit(this.d.db, c);
    audit(
      this.d.db,
      'release',
      stored ? 'CREDIT' : 'CREDIT_DUPLICATE',
      { ref: c.reference, amountMinor: c.amountMinor, nameMock: c.senderNameIsMock },
      this.d.now(),
    );
    const o = this.order;
    if (!o || o.released) return { stored };
    // A payment notification for a reference that already paid ANOTHER order is a replayed proof of payment.
    const usedBy = stored ? undefined : dbLedger(this.d.db).consumedBy(c.reference);
    if (usedBy !== undefined && usedBy !== o.externalId) {
      const result: ReleaseResult = {
        verdict: 'REUSED_REF',
        credit: c,
        reasons: [`reference already paid order ${usedBy}`, 'payment proof reused, do not release'],
        senderNameIsMock: c.senderNameIsMock,
      };
      o.last = result;
      saveVerdict(this.d.db, 'release', o.externalId, result.verdict, result.reasons, this.d.now());
      this.sendEvidencePack(o, result);
      audit(
        this.d.db,
        'release',
        'VERDICT',
        { order: o.externalId, verdict: 'REUSED_REF', ref: c.reference },
        this.d.now(),
      );
      this.showOrder();
      this.notifyOwner(
        this.signed(
          [
            `Order ${o.externalId} [Bybit P2P: MOCK]`,
            'This payment reference was already used for another order. Do not release.',
            ...result.reasons.map((r) => `• ${r}`),
          ].join('\n'),
          'release_verdict',
          { order: o.externalId, verdict: 'REUSED_REF', ref: c.reference, mock: true },
        ),
      );
      return { stored, result };
    }
    const result = this.checkPayment();
    return { stored, ...(result ? { result } : {}) };
  }

  /**
   * Dispute evidence pack for any non-match (CLAUDE.md P0-4): one JSON file with the order, the payment evidence,
   * the verdict history and the signed receipt, sent to the seller. Names are masked; no keys or tokens.
   */
  private sendEvidencePack(o: ActiveOrder, result: ReleaseResult): void {
    if (this.ownerTgId === undefined || !this.d.notifier.sendDocument) return;
    const now = this.d.now();
    const verdicts = this.d.db
      .prepare(
        "SELECT result, reasons_json r, created_at t FROM verdicts WHERE kind = 'release' AND subject_id = ? ORDER BY id",
      )
      .all(o.externalId) as Array<{ result: string; r: string; t: number }>;
    const pack = {
      kind: 'glayr-dispute-evidence-v1',
      createdAt: new Date(now).toISOString(),
      order: {
        id: o.externalId,
        source: 'Bybit P2P [MOCK]',
        amountMinor: o.amountMinor,
        currency: o.currency,
        buyer: maskName(o.buyerRealName),
        createdAt: new Date(o.createdAt).toISOString(),
      },
      verdict: result.verdict,
      reasons: result.reasons,
      nameScore: result.nameScore ?? null,
      payment: result.credit
        ? {
            provider: result.credit.provider,
            reference: result.credit.reference,
            amountMinor: result.credit.amountMinor,
            currency: result.credit.currency,
            payer: maskName(result.credit.senderName),
            payerNameIsMock: result.credit.senderNameIsMock,
            receivedAt: new Date(result.credit.receivedAt).toISOString(),
          }
        : null,
      history: verdicts.map((v) => ({ at: new Date(v.t).toISOString(), verdict: v.result })),
    };
    const receipt = this.d.receipts?.issue('dispute_pack', pack, now);
    const doc = {
      ...pack,
      receipt: receipt
        ? { id: receipt.id, sha256: receipt.sha256, ed25519: receipt.ed25519 }
        : null,
    };
    void this.d.notifier
      .sendDocument(
        this.ownerTgId,
        `glayr-evidence-${o.externalId}.json`,
        JSON.stringify(doc, null, 2),
        `Dispute evidence for order ${o.externalId} (${result.verdict}). Signed receipt #${receipt?.id ?? '-'}.`,
      )
      .catch(() => undefined);
    audit(
      this.d.db,
      'release',
      'EVIDENCE_PACK_SENT',
      { order: o.externalId, verdict: result.verdict },
      now,
    );
  }

  /** Tap on the ORDER card: look at the credits the bank actually sent. */
  checkPayment(): ReleaseResult | undefined {
    const o = this.order;
    if (!o) return undefined;
    let result = matchCredit(
      o,
      listCredits(this.d.db),
      dbLedger(this.d.db),
      this.prefs.nameThreshold,
    );
    // A reused proof of payment was already presented for this order. The matcher skips that old credit
    // (it predates the order), so "no credit" must not erase the reason; a real new payment still can.
    if (result.verdict === 'NO_CREDIT' && o.last?.verdict === 'REUSED_REF') result = o.last;
    const changed = o.last?.verdict !== result.verdict;
    o.last = result;
    saveVerdict(this.d.db, 'release', o.externalId, result.verdict, result.reasons, this.d.now());
    // Evidence pack once per new non-match outcome (a payment exists but must not be released).
    if (changed && result.credit && result.verdict !== 'PAID_MATCH')
      this.sendEvidencePack(o, result);
    audit(
      this.d.db,
      'release',
      'VERDICT',
      { order: o.externalId, verdict: result.verdict },
      this.d.now(),
    );
    this.showOrder();
    const text: Record<string, string> = {
      PAID_MATCH: 'PAID · name matches. Hold on the glasses to release.',
      PAID_NAME_MISMATCH: 'Paid by someone else (third-party payer). Do not release.',
      NAME_REVIEW:
        'Exact amount received, but the payer name is not a clear match. Look before you release.',
      PARTIAL: 'Amount does not match the order. Do not release.',
      NO_CREDIT: 'NO MONEY has arrived. A screenshot is not a payment. Do not release.',
      REUSED_REF: 'This payment reference was already used for another order. Do not release.',
    };
    this.notifyOwner(
      this.signed(
        [
          `Order ${o.externalId} [Bybit P2P: MOCK]`,
          text[result.verdict] ?? result.verdict,
          ...result.reasons.map((r) => `• ${r}`),
          ...(result.verdict === 'NAME_REVIEW' && result.credit
            ? [
                `• buyer: ${maskName(o.buyerRealName)} · payer: ${maskName(result.credit.senderName)}`,
                `If you are sure it is the same person, send /approve ${o.externalId}`,
              ]
            : []),
        ].join('\n'),
        'release_verdict',
        {
          order: o.externalId,
          verdict: result.verdict,
          ref: result.credit?.reference ?? null,
          payerNameMock: result.senderNameIsMock ?? null,
          mock: true,
        },
      ),
    );
    return result;
  }

  private showOrder(): void {
    const o = this.order;
    if (!o) return;
    const left = Math.max(0, Math.round((o.expiresAt - this.d.now()) / 1000));
    let state: Lines;
    let mock = true; // Bybit P2P is always MOCK
    switch (o.last?.verdict) {
      case undefined:
        state = copy.releaseWaiting();
        break;
      case 'PAID_MATCH':
        state = copy.releasePaid(o.last.senderNameIsMock);
        mock = true;
        break;
      case 'PAID_NAME_MISMATCH':
        state = copy.releaseNameMismatch();
        break;
      case 'NAME_REVIEW':
        state = copy.releaseNameReview(
          o.reviewApprovedRef !== undefined && o.reviewApprovedRef === o.last.credit?.reference,
        );
        break;
      case 'PARTIAL':
        state = copy.releasePartial();
        break;
      case 'NO_CREDIT':
        state = copy.releaseNoMoney();
        break;
      case 'REUSED_REF':
        state = copy.releaseReusedRef();
        break;
    }
    this.show({ screen: 'ORDER', lines: copy.releaseCard(o.amountMinor, left, state), mock });
  }

  /**
   * NAME_REVIEW: the owner checked the names (Telegram /approve) and accepts this exact payment. Release still
   * needs the deliberate hold on the glasses.
   */
  approveNameReview(externalId: string): string {
    const o = this.order;
    if (!o || o.released || o.externalId !== externalId) return 'No such open order.';
    const r = o.last;
    if (r?.verdict !== 'NAME_REVIEW' || !r.credit)
      return 'This order is not waiting for a name review.';
    o.reviewApprovedRef = r.credit.reference;
    audit(
      this.d.db,
      `tg:${this.ownerTgId ?? 'unknown'}`,
      'NAME_REVIEW_APPROVED',
      {
        order: o.externalId,
        ref: r.credit.reference,
        score: r.nameScore ?? null,
      },
      this.d.now(),
    );
    this.showOrder();
    return 'Names approved for this payment. Hold on the glasses to release.';
  }

  /** Hold-to-release: only PAID_MATCH (or an approved NAME_REVIEW), only once, consumes the credit, MOCK finish. */
  release(): { ok: boolean; message: string } {
    const o = this.order;
    const now = this.d.now();
    if (!o || o.released) return { ok: false, message: 'No open order.' };
    const result = this.checkPayment();
    const reviewed =
      result?.verdict === 'NAME_REVIEW' &&
      result.credit !== undefined &&
      o.reviewApprovedRef === result.credit.reference;
    if (!result || (result.verdict !== 'PAID_MATCH' && !reviewed) || !result.credit) {
      const v = result?.verdict ?? 'NO_ORDER';
      this.show({ screen: 'ORDER', lines: copy.releaseRefused(v), mock: true });
      this.refusedShownUntil = now + REFUSED_SHOW_MS;
      audit(this.d.db, 'release', 'RELEASE_REFUSED', { order: o.externalId, verdict: v }, now);
      return { ok: false, message: `Not released: ${v}` };
    }
    if (!consumeCredit(this.d.db, result.credit.reference, o.externalId)) {
      audit(
        this.d.db,
        'release',
        'RELEASE_REFUSED',
        { order: o.externalId, verdict: 'LEDGER_CONFLICT' },
        now,
      );
      return { ok: false, message: 'Not released: payment already consumed.' };
    }
    const fin = this.p2p.finish({ orderId: o.externalId }, now);
    o.released = fin.ret_code === 0;
    audit(
      this.d.db,
      'release',
      'RELEASED',
      { order: o.externalId, ref: result.credit.reference, mock: true },
      now,
    );
    this.show({ screen: 'ORDER', lines: copy.releaseDone(true), mock: true });
    this.notifyOwner(
      this.signed(
        `Released order ${o.externalId} [Bybit P2P: MOCK]. Payment ${result.credit.reference} is now consumed and cannot be reused.`,
        'release',
        { order: o.externalId, ref: result.credit.reference, mock: true },
      ),
    );
    return { ok: true, message: 'Released (MOCK order/finish).' };
  }

  // ── Orders with deliberate confirmation (Trade) ──────────────────────────────────────────────────────

  private pendingOrder:
    | {
        side: 'buy' | 'sell';
        px: string;
        sz: string;
        usd: number;
        expiresAt: number;
        token: string;
        /** Two-key confirm: when each key (ring, temple) was last held. */
        keys: Partial<Record<'ring' | 'temple', number>>;
      }
    | undefined;

  /**
   * /order buy|sell <size> <price>. Only while ARMED (orders live only while the glasses are worn). At or above
   * bigOrderUsd the order waits for a 1.5 s hold on the glasses (30 s), otherwise it is placed at once.
   */
  async requestOrder(side: 'buy' | 'sell', sz: string, px: string): Promise<string> {
    if (!this.d.placeOrder) return 'Orders are not available.';
    const st = this.d.trade.status();
    if (st.state !== 'ARMED')
      return 'Arm first (/arm): Glayr only places orders while your glasses are on.';
    const size = Number(sz);
    const price = Number(px);
    if (!(size > 0) || !(price > 0)) return 'Usage: /order buy 0.001 45000';
    const usd = size * price;
    const asset = st.asset.split('-')[0] ?? 'BTC';
    const now = this.d.now();
    if (usd >= this.bigOrderUsd()) {
      this.pendingOrder = {
        side,
        px,
        sz,
        usd,
        expiresAt: now + 30_000,
        token: this.approvals.issue('order', orderBinding(side, sz, px, usd), now, 30_000),
        keys: {},
      };
      audit(this.d.db, 'trade', 'ORDER_CONFIRM_REQUESTED', { side, sz, px, usd }, now);
      this.show({
        screen: 'CONFIRM',
        lines: copy.orderConfirm(
          side,
          sz,
          asset,
          Number(px).toLocaleString('en-US'),
          usd.toFixed(0),
        ),
        mock: false,
      });
      return `Large order ($${usd.toFixed(0)}): two-key confirm. Within 30 s, hold the ring and the temple on the glasses (within 3 s of each other), or double tap to cancel.`;
    }
    return this.placeNow(side, sz, px, usd);
  }

  private async placeNow(
    side: 'buy' | 'sell',
    sz: string,
    px: string,
    usd: number,
  ): Promise<string> {
    const now = this.d.now();
    try {
      const id = await this.d.placeOrder!(side, px, sz);
      audit(this.d.db, 'trade', 'ORDER_PLACED', { side, sz, px, usd, ordId: id }, now);
      this.show({
        screen: 'CONFIRM',
        lines: copy.orderDone(true, `${side} ${sz} @ ${px}`),
        mock: false,
      });
      return this.signed(
        `Order placed on ${this.d.trade.status().exchange}: ${side} ${sz} @ ${px} (≈ $${usd.toFixed(2)}). Order id ${id}. It is cancelled automatically if your glasses come off.`,
        'order',
        { side, sz, px, ordId: id },
      );
    } catch (e) {
      audit(this.d.db, 'trade', 'ORDER_FAILED', { side, sz, px, error: (e as Error).message }, now);
      this.show({
        screen: 'CONFIRM',
        lines: copy.orderDone(false, (e as Error).message),
        mock: false,
      });
      return `Order not placed: ${(e as Error).message}`;
    }
  }

  // ── Meet (P1-5) ──────────────────────────────────────────────────────────────────────────────────────

  private meetSession: MeetSession | undefined;

  /** Start waiting for `amount` tUSDT from `from` to `to`, counting from block `head`. */
  /** Per-meet settings beyond the payment itself (description: session length, emergency contact, credit). */
  private meetExtras:
    { endsAt: number; contact?: number; exchangeDeposit: boolean; creditMock: boolean } | undefined;

  startMeet(
    amount: bigint,
    from: string,
    to: string,
    head: bigint,
    required: number,
    extras?: { durationMin?: number; contact?: number; exchangeDeposit?: boolean },
  ): MeetSession {
    this.meetSession = startMeet(amount, from, to, head, required);
    this.meetExtras = {
      endsAt: this.d.now() + (extras?.durationMin ?? 30) * 60_000,
      ...(extras?.contact !== undefined ? { contact: extras.contact } : {}),
      exchangeDeposit: extras?.exchangeDeposit === true,
      creditMock: true, // demo exchange accounts have no deposit history (Truth uses the same MOCK adapter)
    };
    audit(
      this.d.db,
      'meet',
      'STARTED',
      { amount: amount.toString(), from, to, startBlock: head.toString(), required },
      this.d.now(),
    );
    this.showMeet();
    return this.meetSession;
  }

  activeMeet(): MeetSession | undefined {
    const s = this.meetSession;
    if (s && s.state !== 'FINAL' && this.meetExtras && this.d.now() > this.meetExtras.endsAt) {
      audit(this.d.db, 'meet', 'EXPIRED', { state: s.state }, this.d.now());
      this.notifyOwner(
        `Meet ended: the session time ran out (status ${s.state}). Do not hand anything over unless the payment is final.`,
      );
      this.meetExtras = undefined;
      return undefined;
    }
    return s && s.state !== 'FINAL' && this.meetExtras ? s : undefined;
  }

  /** "Exchange credit" line for Meet: only when the receiving address is the user's exchange deposit address. */
  private meetCreditLine(): string {
    const x = this.meetExtras;
    if (!x?.exchangeDeposit) return 'Exchange credit: not applicable (personal wallet).';
    return `Exchange credit: pending${x.creditMock ? ' [MOCK: exchange deposit history]' : ''}.`;
  }

  /** The emergency contact for SOS: the one set for this meet, else the trusted contact. */
  meetContact(): number | undefined {
    return this.activeMeet() ? this.meetExtras?.contact : undefined;
  }

  /** Feed every transfer to the meet address seen since the start, plus the chain head. */
  meetObserve(transfers: readonly SeenTransfer[], head: bigint): MeetSession | undefined {
    const prev = this.meetSession;
    if (!prev) return undefined;
    const next = observeMeet(prev, transfers, head);
    this.meetSession = next;
    const changed = next.state !== prev.state || next.confirmations !== prev.confirmations;
    if (!changed) return next;
    this.showMeet();
    if (next.state !== prev.state) {
      const t = next.match ?? next.other;
      audit(
        this.d.db,
        'meet',
        next.state,
        { tx: t?.txHash ?? null, block: t?.blockNumber.toString() ?? null, from: t?.from ?? null },
        this.d.now(),
      );
      const text: Record<string, string> = {
        NOT_FINAL: `Transaction detected. Network confirmed (BSC testnet, chain 97). ${this.meetCreditLine()} Not final yet: wait before handing anything over.`,
        FINAL: `Payment final on BSC testnet: ${formatTokenAmount(next.amount)} tUSDT from the agreed address.`,
        WRONG_SENDER: 'A payment arrived from a DIFFERENT address than agreed. Do not hand over.',
        PARTIAL: `Part of the payment arrived from the agreed address: ${formatTokenAmount(next.outstanding ?? 0n)} tUSDT still owed. Do not hand over yet.`,
        WRONG_AMOUNT:
          'A payment arrived from the agreed address but for the WRONG amount. Do not hand over.',
      };
      const msg = text[next.state];
      if (msg) {
        const line = t ? `\nTx ${t.txHash}` : '';
        this.notifyOwner(
          next.state === 'NOT_FINAL'
            ? msg + line
            : this.signed(msg + line, 'meet', {
                state: next.state,
                amount: next.amount.toString(),
                expectedFrom: next.expectedFrom,
                tx: t?.txHash ?? null,
              }),
        );
      }
    }
    return next;
  }

  private showMeet(): void {
    const s = this.meetSession;
    if (!s) return;
    const amount = formatTokenAmount(s.amount);
    const from = shortAddr(s.expectedFrom);
    const lines =
      s.state === 'NOT_FINAL'
        ? copy.meet(amount, from, {
            state: 'NOT_FINAL',
            confirmations: s.confirmations ?? 0,
            required: s.required,
          })
        : s.state === 'PARTIAL'
          ? copy.meet(amount, from, {
              state: 'PARTIAL',
              owed: formatTokenAmount(s.outstanding ?? 0n),
            })
          : s.state === 'WRONG_AMOUNT'
            ? copy.meet(amount, from, {
                state: 'WRONG_AMOUNT',
                got: formatTokenAmount(s.other?.value ?? 0n),
              })
            : copy.meet(amount, from, { state: s.state });
    this.show({ screen: 'MEET', lines, mock: false });
  }

  // ── Watch (P1-2) ─────────────────────────────────────────────────────────────────────────────────────

  /**
   * After a Watch run: audit it; when the lists grew (and this is not the first, baseline run), show one line on
   * the glasses and send the owner the update text (the same text goes to the Watch channel from main.ts).
   */
  /** Official exchange announcements / maintenance that matter for money safety (Watch). */
  watchNews(source: string, items: ReadonlyArray<{ title: string; url?: string }>): void {
    if (items.length === 0) return;
    audit(this.d.db, 'watch', 'NEWS', { source, count: items.length }, this.d.now());
    this.alertKind = 'watch';
    this.show({ screen: 'ALERT', lines: copy.watchNews(source, items[0]!.title), mock: false });
    this.notifyOwner(
      [
        `🛰 Glayr Watch · ${source} official notice${items.length > 1 ? `s (${items.length})` : ''}`,
        ...items.map((i) => (i.url ? `• ${i.title}\n  ${i.url}` : `• ${i.title}`)),
      ].join('\n'),
    );
  }

  watchUpdate(r: WatchReport, postText: string): boolean {
    audit(
      this.d.db,
      'watch',
      'RUN',
      { baseline: r.baseline, total: r.total, added: r.added, removed: r.removed },
      this.d.now(),
    );
    if (r.baseline || r.added === 0) return false;
    this.alertKind = 'watch';
    this.show({ screen: 'ALERT', lines: copy.watchAlert(r.added, r.examples[0]), mock: false });
    this.notifyOwner(postText);
    return true;
  }

  // ── SOS ──────────────────────────────────────────────────────────────────────────────────────────────

  /** What money action is in progress, for the SOS (no keys, no full names). */
  private sosTransactionDetails(): string[] {
    const out: string[] = [];
    const o = this.order;
    if (o && !o.released) {
      out.push(
        `Open P2P order ${o.externalId}: ${formatNaira(o.amountMinor)}, payment check: ${o.last?.verdict ?? 'waiting'} [Bybit P2P: MOCK].`,
      );
    }
    const m = this.meetSession;
    if (m && m.state !== 'FINAL') {
      out.push(
        `In-person deal: expecting ${formatTokenAmount(m.amount)} tUSDT from ${shortAddr(m.expectedFrom)} on BSC testnet, status ${m.state}${m.confirmations !== undefined ? ` (${m.confirmations}/${m.required})` : ''}.`,
      );
    }
    const t = this.d.trade.status();
    if (t.state === 'ARMED' || t.state === 'AWAY')
      out.push(`Trading session ${t.state} on ${t.exchange}.`);
    return out;
  }

  async sos(): Promise<boolean> {
    const now = this.d.now();
    if (this.ownerTgId === undefined) return false;
    let row = this.d.db
      .prepare('SELECT trusted_contact_tg_id c FROM users WHERE tg_user_id = ?')
      .get(this.ownerTgId) as { c: number | null } | undefined;
    const meetContact = this.meetContact();
    if (meetContact !== undefined) row = { c: meetContact }; // the contact chosen for this meet
    if (!row?.c) {
      this.show({ screen: 'SOS_SENT', lines: copy.sosNoContact(), mock: false });
      this.notifyOwner('SOS not sent: no trusted contact. Use /contact to set one.');
      return false;
    }
    const a = this.lastAlert;
    const text = [
      '🆘 Glayr SOS',
      `Your contact pressed SOS on their glasses at ${new Date(now).toISOString()}.`,
      a
        ? `They were being targeted: ${a.guard.risk} risk${a.brand ? `, fake ${a.brand} support` : ''}. Evidence #${a.evidenceId} saved.`
        : '',
      ...this.sosTransactionDetails(),
      'Please call them now. Do not send money to anyone on their behalf.',
    ]
      .filter(Boolean)
      .join('\n');
    await this.d.notifier.send(
      row.c,
      this.signed(text, 'sos', {
        evidence: a?.evidenceId ?? null,
        risk: a?.guard.risk ?? null,
        brand: a?.brand ?? null,
      }),
    );
    audit(this.d.db, 'sos', 'SENT', { evidence: a?.evidenceId }, now);
    this.show({ screen: 'SOS_SENT', lines: copy.sosSent(), mock: false });
    this.notifyOwner('SOS sent to your trusted contact.');
    this.requestSosLocation(row.c);
    return true;
  }

  // ── SOS location: read once, only during an SOS; coordinates are never logged ──────────────────────

  private sosLocation:
    { requestId: string; contact: number; timer: ReturnType<typeof setTimeout> } | undefined;

  private requestSosLocation(contact: number): void {
    const target = [...this.connected].find((id) => this.sessions.get(id)?.tgUserId);
    if (!target) {
      void this.d.notifier
        .send(contact, '📍 Location: not available (glasses not connected).')
        .catch(() => undefined);
      return;
    }
    if (this.sosLocation) clearTimeout(this.sosLocation.timer);
    const requestId = randomBytes(8).toString('hex');
    const timer = setTimeout(() => {
      if (this.sosLocation?.requestId !== requestId) return;
      this.sosLocation = undefined;
      audit(this.d.db, 'sos', 'LOCATION_UNAVAILABLE', { reason: 'timeout' }, this.d.now());
      void this.d.notifier
        .send(contact, '📍 Location: not available (no answer from the phone).')
        .catch(() => undefined);
    }, 10_000);
    this.sosLocation = { requestId, contact, timer };
    this.d.sendToGlasses(target, { type: 'locate', requestId });
  }

  /** The glasses' answer to a locate request. */
  location(
    sessionId: string,
    m: { requestId: string; available: boolean; lat?: number; lon?: number; accuracyM?: number },
  ): void {
    const p = this.sosLocation;
    if (!p || p.requestId !== m.requestId || !this.sessions.get(sessionId)?.tgUserId) return;
    clearTimeout(p.timer);
    this.sosLocation = undefined;
    if (!m.available || m.lat === undefined || m.lon === undefined) {
      audit(this.d.db, 'sos', 'LOCATION_UNAVAILABLE', { reason: 'host' }, this.d.now());
      void this.d.notifier
        .send(p.contact, '📍 Location: not available on this device.')
        .catch(() => undefined);
      return;
    }
    const lat = m.lat.toFixed(5);
    const lon = m.lon.toFixed(5);
    audit(this.d.db, 'sos', 'LOCATION_SHARED', { accuracyM: m.accuracyM ?? null }, this.d.now());
    void this.d.notifier
      .send(
        p.contact,
        `📍 Location of your contact: ${lat}, ${lon}${m.accuracyM !== undefined ? ` (±${Math.round(m.accuracyM)} m)` : ''}\nhttps://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`,
      )
      .catch(() => undefined);
  }

  // ── input from the glasses ───────────────────────────────────────────────────────────────────────────

  async input(
    sessionId: string,
    action: InputAction,
    source: InputSource = 'unknown',
  ): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (!s?.tgUserId) return;
    const now = this.d.now();
    if (action === 'long_press') {
      this.pressStartedAt = now;
      return;
    }
    const held =
      action === 'long_press_release' && this.pressStartedAt !== undefined
        ? now - this.pressStartedAt
        : 0;
    if (action === 'long_press_release') this.pressStartedAt = undefined;
    const isHold = held >= this.prefs.holdMs;

    switch (this.screen.screen) {
      case 'ALERT':
        if (this.alertKind === 'watch') {
          if (action === 'tap' || action === 'double_tap') this.show(this.homeScreen());
          break;
        }
        if (this.alertKind === 'event') {
          if (isHold && this.d.trade.status().state === 'DISARMED')
            this.notifyOwner(await this.arm());
          else if (action === 'tap' || action === 'double_tap') this.show(this.homeScreen());
          break;
        }
        if (action === 'tap' && this.lastAlert) {
          audit(
            this.d.db,
            `tg:${s.tgUserId}`,
            'MARKED_SCAM',
            { evidence: this.lastAlert.evidenceId },
            now,
          );
          this.show({ screen: 'ALERT', lines: copy.markedScam(), mock: false });
          this.notifyOwner(
            'Marked as scam. To block the sender: open their chat → ⋮ → Block user. Glayr never acts on your account for you.',
          );
        } else if (isHold) {
          await this.sos();
        } else if (action === 'double_tap') {
          this.show(this.homeScreen());
        }
        break;
      case 'ORDER':
        if (action === 'tap') {
          await this.pollPayments();
          this.checkPayment();
        } else if (isHold) this.release();
        else if (action === 'double_tap') this.show(this.homeScreen());
        break;
      case 'AWAY_REPORT':
        // Explicit re-arm: a deliberate hold on the away report arms the session again.
        if (isHold && this.d.trade.status().state === 'DISARMED') {
          audit(this.d.db, `tg:${s.tgUserId}`, 'REARM_HOLD', {}, now);
          this.notifyOwner(await this.arm());
        } else if (action === 'tap' || action === 'double_tap') this.show(this.homeScreen());
        break;
      case 'CONFIRM': {
        // Chat Automation: a safe reply goes out only on a deliberate hold, within 60 s.
        if (this.pendingReply) {
          const r = this.pendingReply;
          if (isHold) {
            this.pendingReply = undefined;
            const ok = this.approvals.consume(
              r.token,
              'reply',
              replyBinding(r.connectionId, r.chatId, r.text),
              now,
            ).ok;
            if (!ok || now > r.expiresAt) {
              this.show({
                screen: 'CONFIRM',
                lines: ['NOT SENT', 'Confirmation expired'],
                mock: false,
              });
            } else {
              try {
                await this.d.sendBusinessReply!(r.connectionId, r.chatId, r.text);
                audit(
                  this.d.db,
                  `tg:${s.tgUserId}`,
                  'SAFE_REPLY_SENT',
                  { evidence: r.evidenceId },
                  now,
                );
                this.show({
                  screen: 'CONFIRM',
                  lines: ['SAFE REPLY SENT', 'From your account'],
                  mock: false,
                });
              } catch (e) {
                this.show({
                  screen: 'CONFIRM',
                  lines: ['NOT SENT', clip((e as Error).message, 32)],
                  mock: false,
                });
              }
            }
          } else if (action === 'double_tap' || action === 'tap') {
            this.pendingReply = undefined;
            this.show(this.homeScreen());
          }
          break;
        }
        // Record: double tap stops a recording; on the terms card a hold confirms, a double tap drops them.
        if (this.recording && action === 'double_tap') {
          this.notifyOwner(this.stopRecording());
          break;
        }
        if (this.pendingRecord) {
          if (isHold) await this.confirmRecordByOwner();
          else if (action === 'double_tap') {
            this.pendingRecord = undefined;
            audit(this.d.db, 'record', 'DROPPED', {}, now);
            this.show(this.homeScreen());
          }
          break;
        }
        const p = this.pendingOrder;
        if (p && isHold) {
          // Two-key confirm: a ring hold and a temple hold within 3 s. The press source comes from the SDK
          // (long-press source, SDK 0.0.15+); the simulator does not report it, so the dev panel's
          // SIMULATED SIGNAL stands in. An unknown source never counts (fail closed).
          const key = source !== 'unknown' ? source : this.sim.longPressSource;
          if (key === 'unknown') {
            this.show({ screen: 'CONFIRM', lines: copy.orderWhichKey(), mock: false });
            break;
          }
          p.keys[key] = now;
          const other = key === 'ring' ? p.keys.temple : p.keys.ring;
          if (other === undefined || now - other > TWO_KEY_WINDOW_MS) {
            this.show({ screen: 'CONFIRM', lines: copy.orderSecondKey(key), mock: false });
            break;
          }
          this.pendingOrder = undefined;
          const auth = this.approvals.consume(
            p.token,
            'order',
            orderBinding(p.side, p.sz, p.px, p.usd),
            now,
          );
          if (!auth.ok || now > p.expiresAt || this.d.trade.status().state !== 'ARMED') {
            this.show({
              screen: 'CONFIRM',
              lines: copy.orderDone(
                false,
                !auth.ok || now > p.expiresAt ? 'Confirmation expired' : 'Not armed',
              ),
              mock: false,
            });
          } else {
            audit(this.d.db, `tg:${s.tgUserId}`, 'ORDER_CONFIRMED_HOLD', { usd: p.usd }, now);
            this.notifyOwner(await this.placeNow(p.side, p.sz, p.px, p.usd));
          }
        } else if (action === 'double_tap' || action === 'tap') {
          if (p) audit(this.d.db, `tg:${s.tgUserId}`, 'ORDER_CANCELLED', { usd: p.usd }, now);
          this.pendingOrder = undefined;
          this.show(this.homeScreen());
        }
        break;
      }
      case 'SOS_SENT':
      case 'MEET':
        if (action === 'tap' || action === 'double_tap') this.show(this.homeScreen());
        break;
      case 'HOME':
        if (action === 'down' && this.order && !this.order.released) this.showOrder();
        break;
      default:
        break;
    }
  }
}

/**
 * The wake word "Glayr" is not a dictionary word, so speech-to-text spells it several ways even with keyterm
 * boosting. These sound-alikes are accepted; a command word must follow directly, and only the wearer's voice
 * counts, so ordinary speech does not trigger anything.
 */
const WAKE = String.raw`(?:glayr|glare|glares|glair|glaire|gleir|glyr|glyer|gler|clair|claire|clare|glay|glayer|glasses|hey glasses)`;

/**
 * "Glayr buy 0.001 at 45000" / "Glayr sell 0.002 at 61,500" → an order request, else undefined.
 * Numbers must arrive as digits (Deepgram numerals=true); anything else is ignored.
 */
export function voiceOrderCommand(
  text: string,
  /** The wake word was heard on its own just before (speech-to-text split the sentence). */
  wokenRecently = false,
): { side: 'buy' | 'sell'; sz: string; px: string } | undefined {
  const t = spokenNumbers(
    text
      .toLowerCase()
      .replace(/,(?=\d{3}\b)/g, '') // 45,000 → 45000
      .replace(/[.,!?](?!\d)/g, ' ') // sentence punctuation, but keep decimal points (0.001)
      .replace(/\s+/g, ' '),
  );
  const wake = wokenRecently ? String.raw`(?:${WAKE}\s+)?` : String.raw`\b${WAKE}\s+`;
  // "buy" is often heard as "by"/"bye"; accepted only right after the wake word (or a split wake word).
  const m = t.match(
    new RegExp(
      String.raw`${wake}(buy|by|bye|sell)\s+(\d+(?:\.\d+)?)\s*(?:btc|bitcoin)?\s+(?:at|@|for)\s+\$?(\d+(?:\.\d+)?)\b`,
    ),
  );
  if (!m) return undefined;
  return { side: m[1] === 'sell' ? 'sell' : 'buy', sz: m[2]!, px: m[3]! };
}

/**
 * Numbers as speech-to-text writes them: "50 thousand" → 50000, "1.5 thousand" → 1500, "0 point 001" → 0.001.
 * (Deepgram numerals=true turns words into digits but may keep "thousand" as a word.)
 */
export function spokenNumbers(t: string): string {
  return t
    .replace(/\b(\d+)\s+point\s+(\d+)\b/g, '$1.$2')
    .replace(/\b(\d+(?:\.\d+)?)\s+(thousand|k)\b/g, (_, n: string) =>
      String(Math.round(Number(n) * 1000 * 1e8) / 1e8),
    );
}

/** True when a transcript looks like the start of a voice order (to join it with the next piece). */
export function startsVoiceOrder(text: string): boolean {
  const t = text.toLowerCase().replace(/[^a-z0-9. ]+/g, ' ');
  return new RegExp(String.raw`\b${WAKE}\b`).test(t) && /\b(buy|by|bye|sell)\b/.test(t);
}

/**
 * "Glayr disarm" / "Glasses, kill" / "Glayr cancel all" → a protective command, else undefined.
 * Disarm and kill only make things safer, so an utterance that is ONLY the command word also counts
 * (still wearer's voice only); so does the command right after the wake word was heard on its own.
 */
export function voiceTradeCommand(
  text: string,
  wokenRecently = false,
): 'disarm' | 'kill' | undefined {
  const t = text
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Real Deepgram mishearings (seen in testing): "disarm" → "dis arm" / "this arm"; "kill" → "killed";
  // "glasses kill" → "glasses skill". They count only right after a wake word or as the whole utterance,
  // never inside a longer sentence.
  const cmd = String.raw`(disarm|dis arm|this arm|kill|killed|kill all|cancel all)`;
  const m =
    t.match(new RegExp(String.raw`\b${WAKE}\s+${cmd}\b`)) ??
    t.match(/\bglasses\s+(skill)$/) ??
    t.match(new RegExp(String.raw`^${cmd}$`)) ??
    (wokenRecently ? t.match(new RegExp(String.raw`^${cmd}\b`)) : null);
  if (!m) return undefined;
  return ['disarm', 'dis arm', 'this arm'].includes(m[1]!) ? 'disarm' : 'kill';
}

/** Voice orders: pieces spoken within this window are read together. */
export const VOICE_WINDOW_MS = 6_000;

/** How long a lone wake word keeps the next command valid (speech-to-text may split the sentence). */
export const WAKE_HOLD_MS = 5_000;

/** Dev diagnostics: what kind of thing was heard, as flags only (no words are kept). */
export function voiceShape(text: string): { wake: boolean; command: boolean } {
  const t = text.toLowerCase().replace(/[^a-z ]+/g, ' ');
  return {
    wake: new RegExp(String.raw`\b${WAKE}\b`).test(t),
    command: /\b(disarm|dis arm|this arm|kill|killed|skill|cancel all|buy|sell)\b/.test(t),
  };
}

const ACCOUNT_CLAIMS: readonly AccountClaim[] = [
  'WITHDRAWAL_PENDING',
  'ACCOUNT_FROZEN',
  'UNAUTHORISED_LOGIN',
  'FUNDS_AT_RISK',
  'DEPOSIT_FAILED',
  'UNAUTHORISED_POSITION',
];
