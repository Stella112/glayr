/**
 * Mini App API (CLAUDE.md P1-1). Every request carries the Mini App's raw initData in
 * `Authorization: tma <initData>`; it is validated server-side (initData.ts) before anything else.
 * Exchange keys are permission-checked against the exchange (no withdraw), then sealed with MASTER_KEY and
 * never returned. The Mini App is a thin client: no key, token or secret ever goes back to it.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, upsertUser, type DB } from './db.ts';
import { validateInitData } from './initData.ts';
import { hashCodeWord, seal } from './secretBox.ts';
import type { ReceiptStore } from './receipts.ts';

export interface OkxCreds {
  apiKey: string;
  secret: string;
  passphrase: string;
}

/** Trading safety policy set in the Mini App (applied live). */
export interface TradingPolicy {
  maxSessionMin: number; // 5–480
  maxOpenOrders: number; // 1–50
  bigOrderUsd: number; // 10–100000
  /** Event: pause entry orders before scheduled announcements and on heard market-moving news. */
  eventAutoPause: boolean;
}

export function validPolicy(v: Record<string, unknown>): TradingPolicy | string {
  const n = (k: string) => Number(v[k]);
  const p = {
    maxSessionMin: n('maxSessionMin'),
    maxOpenOrders: n('maxOpenOrders'),
    bigOrderUsd: n('bigOrderUsd'),
    // Older saved policies have no flag: protective pause stays on.
    eventAutoPause: v.eventAutoPause === undefined ? true : v.eventAutoPause === true,
  };
  if (!Number.isInteger(p.maxSessionMin) || p.maxSessionMin < 5 || p.maxSessionMin > 480)
    return 'Session length must be 5–480 minutes.';
  if (!Number.isInteger(p.maxOpenOrders) || p.maxOpenOrders < 1 || p.maxOpenOrders > 50)
    return 'Open-order limit must be 1–50.';
  if (!Number.isFinite(p.bigOrderUsd) || p.bigOrderUsd < 10 || p.bigOrderUsd > 100_000)
    return 'Large-order threshold must be $10–$100,000.';
  return p;
}

/** Preferences set in the Mini App (applied live; stored server-side). */
export interface UserPrefs {
  nameThreshold: number; // 0.80–0.95: payer/buyer name similarity needed for "name matches"
  payWindowMin: number; // 5–120: how long a P2P buyer has to pay
  holdSeconds: number; // 1.0–3.0: how long a confirming hold must last
  voiceSos: boolean; // listen for the spoken SOS word
  screeningPaused: boolean; // pause Chat Automation screening
}

export function validPrefs(v: Record<string, unknown>): UserPrefs | string {
  const p = {
    nameThreshold: Number(v.nameThreshold),
    payWindowMin: Number(v.payWindowMin),
    holdSeconds: Number(v.holdSeconds),
    voiceSos: v.voiceSos === true,
    screeningPaused: v.screeningPaused === true,
  };
  if (!(p.nameThreshold >= 0.8 && p.nameThreshold <= 0.95))
    return 'Name match must be between 0.80 and 0.95.';
  if (!Number.isInteger(p.payWindowMin) || p.payWindowMin < 5 || p.payWindowMin > 120)
    return 'Payment window must be 5–120 minutes.';
  if (!(p.holdSeconds >= 1 && p.holdSeconds <= 3)) return 'Hold length must be 1–3 seconds.';
  return p;
}

export interface MiniAppDeps {
  db: DB;
  botToken: string;
  masterKey: Uint8Array;
  now: () => number;
  pair: (tgUserId: number, code: string) => { ok: true } | { ok: false; reason: string };
  /** Asks OKX demo which permissions the key has; must refuse withdraw (assertNoWithdrawPermission). */
  /** P1-4: called after a new SOS code word is saved (switches the glasses mic). */
  onCodeWordSet?: () => void;
  /** Owner-only screens (receipts, warnings, policy, revoke): the paired Telegram user. */
  isOwner?: (tgUserId: number) => boolean;
  /** Called with the new OKX key after it is saved, or undefined after revoke (server falls back to .env). */
  onOkxKeyChanged?: (creds: OkxCreds | undefined) => void;
  policy?: { get(): TradingPolicy; set(p: TradingPolicy): void };
  unpair?: (tgUserId: number) => Promise<string>;
  prefs?: { get(): UserPrefs; set(p: UserPrefs): void };
  receipts?: Pick<ReceiptStore, 'verify'>;
  publicBaseUrl?: string;
  checkOkxKey: (
    c: OkxCreds,
  ) => Promise<{ ok: true; perms: string[] } | { ok: false; reason: string }>;
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max ? v.trim() : undefined;

function body(req: FastifyRequest): Record<string, unknown> {
  try {
    const raw = req.body instanceof Buffer ? req.body.toString('utf8') : '';
    const v: unknown = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function registerMiniAppApi(app: FastifyInstance, d: MiniAppDeps): void {
  /** Returns the Telegram user id, or sends 401 and returns undefined. */
  const auth = (req: FastifyRequest, reply: FastifyReply): number | undefined => {
    const h = req.headers.authorization ?? '';
    const r = validateInitData(h.startsWith('tma ') ? h.slice(4) : '', d.botToken, d.now());
    if (!r.ok) {
      audit(d.db, 'miniapp', 'AUTH_REJECTED', { reason: r.reason }, d.now());
      void reply.code(401).send({ error: 'unauthorized' });
      return undefined;
    }
    return r.user.id;
  };

  app.get('/api/me', async (req, reply) => {
    const tg = auth(req, reply);
    if (tg === undefined) return reply;
    const userId = upsertUser(d.db, tg, d.now());
    const u = d.db
      .prepare('SELECT trusted_contact_tg_id c, code_word_hash w FROM users WHERE id = ?')
      .get(userId) as { c: number | null; w: string | null };
    const paired = Boolean(d.db.prepare('SELECT 1 FROM sessions WHERE user_id = ?').get(userId));
    const key = d.db
      .prepare(
        "SELECT perms_checked p, created_at t FROM exchange_keys WHERE user_id = ? AND exchange = 'okx-demo' ORDER BY id DESC LIMIT 1",
      )
      .get(userId) as { p: string; t: number } | undefined;
    return {
      paired,
      hasTrustedContact: u.c !== null,
      hasCodeWord: u.w !== null,
      okxKey: key ? { perms: key.p.split(',').filter(Boolean), addedAt: key.t } : null,
    };
  });

  app.post('/api/pair', async (req, reply) => {
    const tg = auth(req, reply);
    if (tg === undefined) return reply;
    const code = String(body(req).code ?? '').replace(/\D/g, '');
    if (code.length !== 6)
      return reply.code(400).send({ error: 'Enter the 6-digit code from the glasses.' });
    const r = d.pair(tg, code);
    return r.ok ? { ok: true } : reply.code(400).send({ error: r.reason });
  });

  app.post('/api/keys/okx', async (req, reply) => {
    const tg = auth(req, reply);
    if (tg === undefined) return reply;
    const b = body(req);
    const creds = {
      apiKey: str(b.apiKey, 200),
      secret: str(b.secret, 200),
      passphrase: str(b.passphrase, 200),
    };
    if (!creds.apiKey || !creds.secret || !creds.passphrase) {
      return reply.code(400).send({ error: 'API key, secret and passphrase are all needed.' });
    }
    const check = await d.checkOkxKey(creds as OkxCreds);
    const userId = upsertUser(d.db, tg, d.now());
    if (!check.ok) {
      audit(d.db, `tg:${tg}`, 'OKX_KEY_REFUSED', { reason: check.reason }, d.now());
      return reply.code(400).send({ error: check.reason });
    }
    const blob = seal(d.masterKey, JSON.stringify(creds), `user:${userId}:okx-demo`);
    d.db.transaction(() => {
      d.db
        .prepare("DELETE FROM exchange_keys WHERE user_id = ? AND exchange = 'okx-demo'")
        .run(userId);
      d.db
        .prepare(
          "INSERT INTO exchange_keys (user_id, exchange, enc_blob, perms_checked, created_at) VALUES (?, 'okx-demo', ?, ?, ?)",
        )
        .run(userId, blob, check.perms.join(','), d.now());
    })();
    audit(d.db, `tg:${tg}`, 'OKX_KEY_SAVED', { perms: check.perms }, d.now());
    d.onOkxKeyChanged?.(creds as OkxCreds);
    return { ok: true, perms: check.perms };
  });

  app.post('/api/codeword', async (req, reply) => {
    const tg = auth(req, reply);
    if (tg === undefined) return reply;
    const word = str(body(req).word, 64);
    if (!word || word.length < 4)
      return reply.code(400).send({ error: 'Use at least 4 characters.' });
    const userId = upsertUser(d.db, tg, d.now());
    d.db
      .prepare('UPDATE users SET code_word_hash = ? WHERE id = ?')
      .run(hashCodeWord(word), userId);
    audit(d.db, `tg:${tg}`, 'CODE_WORD_SET', {}, d.now());
    d.onCodeWordSet?.();
    return { ok: true };
  });

  /** Owner-only guard for the control-centre screens. */
  const owner = (req: FastifyRequest, reply: FastifyReply): number | undefined => {
    const tg = auth(req, reply);
    if (tg === undefined) return undefined;
    if (d.isOwner && !d.isOwner(tg)) {
      void reply
        .code(403)
        .send({ error: 'Only the account paired with these glasses can do this.' });
      return undefined;
    }
    return tg;
  };

  app.get('/api/policy', async (req, reply) => {
    if (owner(req, reply) === undefined) return reply;
    if (!d.policy) return reply.code(404).send({ error: 'not available' });
    return d.policy.get();
  });

  app.post('/api/policy', async (req, reply) => {
    const tg = owner(req, reply);
    if (tg === undefined) return reply;
    if (!d.policy) return reply.code(404).send({ error: 'not available' });
    const p = validPolicy(body(req));
    if (typeof p === 'string') return reply.code(400).send({ error: p });
    d.policy.set(p);
    audit(d.db, `tg:${tg}`, 'POLICY_SET', p, d.now());
    return { ok: true, policy: p };
  });

  app.get('/api/receipts', async (req, reply) => {
    if (owner(req, reply) === undefined) return reply;
    const rows = d.db
      .prepare('SELECT id, kind, created_at t, signature s FROM receipts ORDER BY id DESC LIMIT 20')
      .all() as Array<{ id: number; kind: string; t: number; s: string }>;
    return rows.map((r) => {
      const v = d.receipts?.verify(r.id);
      return {
        id: r.id,
        kind: r.kind,
        createdAt: r.t,
        valid: v?.valid ?? false,
        sha256: v && v.valid ? v.sha256 : null,
        verifyUrl: d.publicBaseUrl ? `${d.publicBaseUrl}/verify/${r.id}?sig=${r.s}` : null,
      };
    });
  });

  app.get('/api/warnings', async (req, reply) => {
    if (owner(req, reply) === undefined) return reply;
    const rows = d.db
      .prepare(
        `SELECT v.result risk, v.reasons_json codes, v.created_at t, e.masked_text text
           FROM verdicts v LEFT JOIN evidence e ON e.message_id = v.subject_id
          WHERE v.kind = 'guard' AND v.result != 'LOW' ORDER BY v.id DESC LIMIT 20`,
      )
      .all() as Array<{ risk: string; codes: string; t: number; text: string | null }>;
    return rows.map((r) => ({
      risk: r.risk,
      codes: (() => {
        try {
          return JSON.parse(r.codes) as string[];
        } catch {
          return [];
        }
      })(),
      createdAt: r.t,
      evidence: r.text, // already masked when stored
    }));
  });

  app.post('/api/revoke', async (req, reply) => {
    const tg = owner(req, reply);
    if (tg === undefined) return reply;
    const what = body(req).what;
    const userId = upsertUser(d.db, tg, d.now());
    let msg: string;
    switch (what) {
      case 'okx':
        d.db
          .prepare("DELETE FROM exchange_keys WHERE user_id = ? AND exchange = 'okx-demo'")
          .run(userId);
        d.onOkxKeyChanged?.(undefined);
        msg = 'Exchange key deleted. Glayr no longer uses it.';
        break;
      case 'codeword':
        d.db.prepare('UPDATE users SET code_word_hash = NULL WHERE id = ?').run(userId);
        d.onCodeWordSet?.();
        msg = 'SOS word removed. The glasses microphone is off.';
        break;
      case 'contact':
        d.db.prepare('UPDATE users SET trusted_contact_tg_id = NULL WHERE id = ?').run(userId);
        msg = 'Trusted contact removed.';
        break;
      case 'pairing':
        if (!d.unpair) return reply.code(404).send({ error: 'not available' });
        msg = await d.unpair(tg);
        break;
      default:
        return reply.code(400).send({ error: 'Choose okx, codeword, contact or pairing.' });
    }
    audit(d.db, `tg:${tg}`, 'REVOKED', { what }, d.now());
    return { ok: true, message: msg };
  });

  app.get('/api/settings', async (req, reply) => {
    if (owner(req, reply) === undefined) return reply;
    if (!d.prefs) return reply.code(404).send({ error: 'not available' });
    const conn = (() => {
      try {
        return d.db
          .prepare(
            'SELECT is_enabled e, can_reply r, (SELECT COUNT(*) FROM business_chats c WHERE c.connection_id = b.id) n FROM business_connections b ORDER BY updated_at DESC LIMIT 1',
          )
          .get() as { e: number; r: number; n: number } | undefined;
      } catch {
        return undefined; // Chat Automation tables not created yet
      }
    })();
    return {
      prefs: d.prefs.get(),
      chatAutomation: conn
        ? { connected: Boolean(conn.e), canReply: Boolean(conn.r), chatsScreened: conn.n }
        : { connected: false, canReply: false, chatsScreened: 0 },
    };
  });

  app.post('/api/settings', async (req, reply) => {
    const tg = owner(req, reply);
    if (tg === undefined) return reply;
    if (!d.prefs) return reply.code(404).send({ error: 'not available' });
    const p = validPrefs(body(req));
    if (typeof p === 'string') return reply.code(400).send({ error: p });
    d.prefs.set(p);
    audit(d.db, `tg:${tg}`, 'PREFS_SET', p, d.now());
    return { ok: true, prefs: p };
  });
}
