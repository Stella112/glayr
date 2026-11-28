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

export interface OkxCreds {
  apiKey: string;
  secret: string;
  passphrase: string;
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
}
