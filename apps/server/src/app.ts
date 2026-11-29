/**
 * HTTP + WebSocket surface.
 * VERIFIED: node_modules/@fastify/websocket (11.3.7) README + types/index.d.ts — register plugin, route option
 *   `{ websocket: true }`, handler (socket: WebSocket, request), `injectWS` for tests.
 * VERIFIED: fastify addContentTypeParser with parseAs 'buffer' (node_modules/fastify/types/content-type-parser.d.ts).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { decodeAudioFrame, parseGlassesMessage, type ServerToGlasses } from '@glayr/shared';
import type { WebSocket } from 'ws';
import { verifyLegacySignature, verifyPaystackSignature } from './engines/paystackSig.ts';
import type { GlayrRuntime } from './runtime.ts';
import { parseChargeSuccess } from './paystackWebhook.ts';
import { devPanelHtml } from './devPanel.ts';
import type { ReceiptStore } from './receipts.ts';
import { registerMiniAppApi, type MiniAppDeps } from './miniappApi.ts';

export interface AppOptions {
  runtime: GlayrRuntime;
  sockets: Map<string, WebSocket>;
  paystackSecretKey?: string;
  paystackSigningSecret?: string;
  dev: boolean;
  devActions?: {
    placeDemoOrders?: () => Promise<string>;
    runWatch?: () => Promise<string>;
  };
  now?: () => number;
  /** P1-4: public receipt check. */
  receipts?: ReceiptStore;
  /** P1-1: Mini App API under /api (initData-authenticated). */
  miniApp?: MiniAppDeps;
  /** Built Mini App (apps/miniapp/dist), served at / so it shares an origin with /api. */
  miniAppDir?: string;
}

/** Sends a message to one glasses session if it is connected. */
export function makeGlassesSender(sockets: Map<string, WebSocket>) {
  return (sessionId: string, msg: ServerToGlasses): void => {
    const ws = sockets.get(sessionId);
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  };
}

export async function buildApp(o: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });
  const now = o.now ?? Date.now;
  await app.register(websocket);

  // Raw body for webhook signature checks (must hash the exact bytes Paystack sent).
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  );

  // Dev routes are for this machine only. Public traffic arrives through Caddy + an SSH tunnel, so it
  // reaches us from 127.0.0.1 but carries proxy headers: refuse those, and any non-loopback client.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.toLowerCase().startsWith('/dev')) return;
    const proxied =
      req.headers['x-forwarded-for'] !== undefined || req.headers.forwarded !== undefined;
    const ip = req.socket.remoteAddress ?? req.ip;
    const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    if (proxied || !loopback) return reply.code(404).send({ error: 'not found' });
  });

  app.get('/health', async () => ({ ok: true }));
  if (o.miniApp) registerMiniAppApi(app, o.miniApp);

  if (o.miniAppDir) {
    const dir = o.miniAppDir;
    const TYPES: Record<string, string> = {
      js: 'text/javascript; charset=utf-8',
      css: 'text/css; charset=utf-8',
      svg: 'image/svg+xml',
      png: 'image/png',
    };
    app.get('/', async (_req, reply) => {
      const p = join(dir, 'index.html');
      if (!existsSync(p)) return reply.code(404).send({ error: 'Mini App not built' });
      return reply
        .type('text/html; charset=utf-8')
        .header('cache-control', 'no-store')
        .send(readFileSync(p));
    });
    // Only plain file names inside dist/assets: no paths, no traversal.
    app.get('/assets/:file', async (req, reply) => {
      const file = (req.params as { file: string }).file;
      const ext = /^[\w.-]+\.(js|css|svg|png)$/.exec(file)?.[1];
      const p = join(dir, 'assets', file);
      if (!ext || file.includes('..') || !existsSync(p))
        return reply.code(404).send({ error: 'not found' });
      return reply
        .type(TYPES[ext] ?? 'application/octet-stream')
        .header('cache-control', 'public, max-age=31536000, immutable')
        .send(readFileSync(p));
    });
  }

  // Public half of the Ed25519 receipt key: lets anyone verify receipts without trusting this server.
  app.get('/receipts/public-key', async (_req, reply) => {
    if (!o.receipts) return reply.code(404).send({ error: 'receipts not enabled' });
    return reply.type('text/plain; charset=utf-8').send(o.receipts.publicKeyPem);
  });

  // P1-4: anyone holding a receipt message can check it. Payloads are masked when issued.
  app.get('/verify/:id', async (req, reply) => {
    if (!o.receipts) return reply.code(404).send({ valid: false, reason: 'receipts not enabled' });
    const id = Number((req.params as { id: string }).id);
    const sig = (req.query as { sig?: string }).sig;
    if (!Number.isInteger(id) || id <= 0)
      return reply.code(400).send({ valid: false, reason: 'bad id' });
    const r = o.receipts.verify(id, typeof sig === 'string' ? sig : undefined);
    return reply.code(r.valid ? 200 : 409).send(r);
  });

  app.register(async (scope) => {
    scope.get('/ws', { websocket: true }, (socket) => {
      let sessionId: string | undefined;
      socket.on('message', (raw: Buffer, isBinary: boolean) => {
        if (isBinary) {
          // P1-4: microphone audio, [0x47, speaker role, PCM]; only from a known session.
          const frame = decodeAudioFrame(
            new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
          );
          if (frame && sessionId) o.runtime.audio(sessionId, frame.role, frame.pcm);
          return;
        }
        const msg = parseGlassesMessage(raw.toString('utf8'));
        if (!msg) return;
        if (msg.type === 'hello') {
          if (sessionId) o.sockets.delete(sessionId);
          sessionId = o.runtime.hello(msg.sessionId, (id) => o.sockets.set(id, socket));
          return;
        }
        if (!sessionId) return;
        if (msg.type === 'presence') void o.runtime.presence(sessionId, msg.isWearing, msg.source);
        else if (msg.type === 'input') void o.runtime.input(sessionId, msg.action, msg.source);
        else if (msg.type === 'location') o.runtime.location(sessionId, msg);
      });
      socket.on('close', () => {
        if (sessionId) {
          o.sockets.delete(sessionId);
          o.runtime.disconnected(sessionId);
        }
      });
    });
  });

  app.post('/webhooks/paystack', async (req, reply) => {
    const raw = req.body as Buffer;
    if (!Buffer.isBuffer(raw)) return reply.code(400).send({ error: 'expected JSON body' });
    const newHeader = req.headers['paystack-signature'];
    const legacyHeader = req.headers['x-paystack-signature'];
    const okNew =
      o.paystackSigningSecret && typeof newHeader === 'string'
        ? verifyPaystackSignature(raw, newHeader, o.paystackSigningSecret, Math.floor(now() / 1000))
        : false;
    const okLegacy =
      o.paystackSecretKey && typeof legacyHeader === 'string'
        ? verifyLegacySignature(raw, legacyHeader, o.paystackSecretKey)
        : false;
    if (!okNew && !okLegacy) return reply.code(401).send({ error: 'bad signature' });
    const credit = parseChargeSuccess(raw);
    if (!credit) return reply.code(200).send({ ignored: true });
    const r = o.runtime.ingestCredit(credit);
    return reply.code(200).send({ stored: r.stored, verdict: r.result?.verdict ?? null });
  });

  if (o.dev) {
    app.get('/dev', async (_req, reply) => reply.type('text/html').send(devPanelHtml()));
    app.get('/dev/state', async () => ({
      sim: o.runtime.sim,
      screen: o.runtime.currentScreen(),
      owner: Boolean(o.runtime.owner()),
      // Voice diagnostics (counts only; transcripts are never stored or shown).
      voice: o.runtime.voiceStats(),
    }));
    app.post('/dev/state', async (req) => {
      const b = JSON.parse((req.body as Buffer).toString('utf8') || '{}') as Record<
        string,
        unknown
      >;
      if (b.wearing === null || typeof b.wearing === 'boolean') o.runtime.sim.wearing = b.wearing;
      if (b.speaker === 'self' || b.speaker === 'other' || b.speaker === 'unknown')
        o.runtime.sim.speaker = b.speaker;
      if (
        b.longPressSource === 'ring' ||
        b.longPressSource === 'temple' ||
        b.longPressSource === 'unknown'
      ) {
        o.runtime.sim.longPressSource = b.longPressSource;
      }
      return { sim: o.runtime.sim };
    });
    // Same actions as /arm and /disarm in Telegram, for scripted demo runs.
    app.post('/dev/trade/arm', async () => ({ result: await o.runtime.arm() }));
    app.post('/dev/trade/disarm', async () => ({ result: await o.runtime.disarm() }));
    app.post('/dev/okx/demo-orders', async () => ({
      result: (await o.devActions?.placeDemoOrders?.()) ?? 'not available',
    }));
    app.post('/dev/watch/run', async () => ({
      result: (await o.devActions?.runWatch?.()) ?? 'not available',
    }));
    app.post('/dev/p2p/order', async (req) => {
      const b = JSON.parse((req.body as Buffer).toString('utf8') || '{}') as {
        amount?: number;
        buyer?: string;
      };
      const r = await o.runtime.openP2POrderWithPayment(
        Number(b.amount) || 250_000,
        String(b.buyer || 'Ada Okafor'),
      );
      return {
        order: r.order.externalId,
        mock: true,
        checkoutUrl: r.checkoutUrl ?? null,
        error: r.error ?? null,
      };
    });
    app.post('/dev/paystack/replay', async (req) => {
      const b = JSON.parse((req.body as Buffer).toString('utf8') || '{}') as { reference?: string };
      const r = await o.runtime.replayPayment(String(b.reference ?? ''));
      return { verdict: r?.verdict ?? null, reasons: r?.reasons ?? [] };
    });
  }

  return app;
}
