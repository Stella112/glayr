/**
 * Glayr Telegram bot (grammY, long polling). Glayr only reads and drafts; it never acts on the user's Telegram
 * account (CLAUDE.md §1.4).
 * VERIFIED: node_modules/grammy (1.48.0) out/bot.d.ts — Bot, command(), on(), start(); out/core/api.d.ts sendMessage.
 * VERIFIED: node_modules/@grammyjs/types (5.2.0) message.d.ts — Message.forward_origin (MessageOrigin),
 *   MessageOriginHiddenUser.sender_user_name, Contact.user_id; Bot API 10.5 MessageOrigin types user/hidden_user/chat/channel.
 */
import { Bot, InlineKeyboard, InputFile } from 'grammy';
import type { MessageOrigin } from 'grammy/types';
import { setTrustedContact, upsertUser, type DB } from './db.ts';
import { registerShield } from './shieldBot.ts';
import { proStatusLine, registerStars } from './stars.ts';
import { registerBusiness } from './businessBot.ts';
import { officialCommand } from './officials.ts';
import { detectScam } from './engines/guard.ts';
import { addScamReport } from './engines/watchCampaigns.ts';
import type { GuardInput } from './engines/guard.ts';
import type { GlayrRuntime, Notifier } from './runtime.ts';

const HELP = [
  'Glayr — your phone can be faked, your glasses can’t.',
  '',
  'Control centre',
  '/setup — open the Glayr setup app (pair, OKX demo key, SOS word)',
  '/pair 123456 — pair the code shown on your glasses',
  '/status — what Glayr is doing now',
  '/pro — Glayr Pro subscription (Telegram Stars)',
  '',
  '1 · GLAYR Guard — scam messages, account claims, fake admins',
  'Got a suspicious DM? Forward it here. Glayr checks it and shows the result on your glasses.',
  '/official — verified official accounts (by Telegram id) Guard trusts',
  'In groups (bot as admin): lookalike admins and scam messages are flagged; reply /check to any message',
  '',
  '2 · GLAYR Trade — orders live only while your glasses are on',
  '/arm — start a protected trading session',
  '/disarm — turn the exchange timer off',
  '/kill — cancel all open demo orders now',
  '/order buy 0.001 45000 — demo limit order (large ones need a hold on the glasses)',
  '/event on|off — listen for market-moving news; pause entries while armed',
  '',
  '3 · GLAYR Pay — proof of payment before you hand anything over',
  '/p2p 250000 Ada Okafor — open a demo P2P order [Bybit P2P: MOCK]',
  '/approve — approve a name that needs review, then hold to release',
  '/meet 25 0xPayer [to 0xYou] [45m] [contact id] — wait for a tUSDT payment on BSC testnet',
  '',
  '4 · GLAYR Watch — verified scam and market news',
  '/report — report a scam anonymously (feeds Glayr Watch)',
  '',
  '5 · GLAYR Proof — SOS, signed receipts, agreements',
  '/contact — set your trusted contact for SOS',
  '/record — turn a spoken or written deal into a receipt both sides confirm (/confirm, /reject)',
  '',
  'Testnet / demo accounts only. Glayr never moves your funds, Stars or gifts.',
].join('\n');

/** Sender details from forward_origin (Bot API: MessageOrigin). */
export function senderFromOrigin(o: MessageOrigin | undefined): GuardInput['sender'] | undefined {
  if (!o) return undefined;
  switch (o.type) {
    case 'user': {
      const u = o.sender_user;
      const displayName = [u.first_name, u.last_name].filter(Boolean).join(' ');
      return {
        ...(u.username ? { username: u.username } : {}),
        displayName,
        userId: u.id,
        isBot: u.is_bot,
      };
    }
    case 'hidden_user':
      return { displayName: o.sender_user_name, hidden: true };
    case 'chat':
      return {
        ...(o.sender_chat.username ? { username: o.sender_chat.username } : {}),
        ...('title' in o.sender_chat && o.sender_chat.title
          ? { displayName: o.sender_chat.title }
          : {}),
      };
    case 'channel':
      return {
        ...(o.chat.username ? { username: o.chat.username } : {}),
        ...('title' in o.chat && o.chat.title ? { displayName: o.chat.title } : {}),
      };
    default:
      return undefined;
  }
}

export function createBot(
  token: string,
  runtime: GlayrRuntime,
  db: DB,
  /** HTTPS URL of the Mini App (P1-1). Without it /setup explains how to pair by command instead. */
  miniAppUrl?: string,
  /** Guard: the live official-account map (permanent Telegram id → username); starts empty. */
  officials?: Map<number, string>,
  /** P1-5: starts a Meet; returns the reply text. Absent when BSC testnet / tUSDT is not configured. */
  startMeet?: (amount: string, from: string, opts: MeetOptions) => Promise<string>,
): { bot: Bot; notifier: Notifier } {
  const bot = new Bot(token);
  let widgetsWork = true;
  const notifier: Notifier = {
    async send(tgUserId, text) {
      const receipt = parseReceiptLine(text);
      // VERIFIED: @grammyjs/types methods.d.ts sendMessage.protect_content — "Protects the contents of the sent
      // message from forwarding and saving". Every message carrying a signed receipt is protected.
      await bot.api.sendMessage(tgUserId, text, receipt ? { protect_content: true } : {});
      if (!receipt || !widgetsWork) return;
      // VERIFIED: @grammyjs/types methods.d.ts sendWidget(chat_id, html 1-32768 bytes, height 50-600, caption,
      // protect_content); sendSharedWidget doc: "in the production environment, widgets can be sent only to
      // private chats, and sent widgets automatically have protected content and therefore can't be forwarded".
      try {
        await bot.api.raw.sendWidget({
          chat_id: tgUserId,
          html: receiptWidgetHtml(receipt),
          height: 120,
          protect_content: true,
        });
      } catch (e) {
        widgetsWork = false; // the text receipt above already went out (protected)
        console.error('[glayr] receipt widget not sent:', (e as Error).message.slice(0, 120));
      }
    },
    // VERIFIED: grammy core/api.d.ts sendDocument(chat_id, InputFile, { caption }); types.node.d.ts InputFile(Uint8Array, filename)
    async sendDocument(tgUserId, filename, content, caption) {
      await bot.api.sendDocument(tgUserId, new InputFile(Buffer.from(content, 'utf8'), filename), {
        caption,
      });
    },
  };

  const ownerOnly = (id: number | undefined): string | null => {
    if (id === undefined) return 'No user.';
    if (runtime.owner() === undefined)
      return 'Pair your glasses first: /pair <code shown on the glasses>.';
    if (!runtime.isOwner(id)) return 'These glasses are paired to another account.';
    return null;
  };

  bot.command('start', async (ctx) => {
    if (ctx.from) upsertUser(db, ctx.from.id);
    await ctx.reply(HELP);
  });
  bot.command('help', (ctx) => ctx.reply(HELP));
  bot.command('setup', async (ctx) => {
    if (!miniAppUrl)
      return void (await ctx.reply('Setup app is not online yet. Use /pair <code> for now.'));
    // VERIFIED: node_modules grammy convenience/keyboard.d.ts — InlineKeyboard.webApp(text, url)
    await ctx.reply('Set up Glayr in four short steps:', {
      reply_markup: new InlineKeyboard().webApp('Open Glayr setup', miniAppUrl),
    });
  });

  bot.command('pair', async (ctx) => {
    if (!ctx.from) return;
    const code = ctx.match.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code))
      return void (await ctx.reply('Send /pair followed by the 6-digit code on your glasses.'));
    const r = runtime.pair(ctx.from.id, code);
    await ctx.reply(r.ok ? 'Paired. Your glasses now show Glayr HOME.' : r.reason);
  });

  bot.command('status', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const s = runtime.currentScreen();
    const sim =
      runtime.sim.wearing === null
        ? ''
        : `\nWear signal: SIMULATED (${runtime.sim.wearing ? 'on' : 'off'})`;
    await ctx.reply(
      `Glasses show [${s.screen}${s.mock ? ' · MOCK' : ''}]:\n${s.lines.join('\n')}${sim}\n${proStatusLine(db, ctx.from!.id, Date.now())}`,
    );
  });

  bot.command('arm', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    await ctx.reply(deny ?? (await runtime.arm()));
  });
  bot.command('disarm', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    await ctx.reply(deny ?? (await runtime.disarm()));
  });
  bot.command('kill', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    await ctx.reply(deny ?? (await runtime.kill()));
  });

  bot.command('contact', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    await ctx.reply(
      'Share your trusted contact with me: tap 📎 → Contact and pick them. They must have sent /start to this bot so Glayr can message them.',
    );
  });

  bot.on('message:contact', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const uid = ctx.message.contact.user_id;
    if (!uid)
      return void (await ctx.reply(
        'That contact is not a Telegram user. Pick someone who uses Telegram.',
      ));
    upsertUser(db, uid);
    setTrustedContact(db, ctx.from.id, uid);
    await ctx.reply('Trusted contact saved. A hold on any glasses alert sends them an SOS.');
  });

  // Watch: users voluntarily report a scam. Only brand, signal codes and domains are kept — never text or sender.
  bot.command('report', async (ctx) => {
    const target = ctx.message?.reply_to_message;
    const text = (target?.text ?? target?.caption ?? ctx.match).trim();
    if (!text) {
      return void (await ctx.reply(
        'Reply /report to the scam message (or write /report followed by it). Glayr keeps only the impersonated brand, the warning signs and any links — never the text or who sent it.',
      ));
    }
    const g = detectScam({ text, forwardedPrivateDm: true }, runtime.guardContext());
    addScamReport(
      db,
      { ...(g.brand ? { brand: g.brand } : {}), codes: g.codes, domains: g.blocklistedDomains },
      Date.now(),
    );
    await ctx.reply(
      `Thank you — reported anonymously${g.brand ? ` as a fake ${g.brand} attempt` : ''}. Reports feed Glayr Watch campaign warnings.`,
    );
  });

  bot.command('official', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    if (!officials) return void (await ctx.reply('Official accounts are not available.'));
    await ctx.reply(officialCommand(db, officials, ctx.from!.id, ctx.match, Date.now()));
  });

  bot.command('event', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const arg = ctx.match.trim().toLowerCase();
    if (arg !== 'on' && arg !== 'off')
      return void (await ctx.reply('Usage: /event on  or  /event off'));
    await ctx.reply(runtime.setEventListening(arg === 'on'));
  });

  bot.command('record', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const m = ctx.match.trim();
    const start = /^start(?:\s+(\d{3,15}))?$/i.exec(m);
    const text = /^text\s+(\d{3,15}|-)\s+(.{5,1000})$/is.exec(m);
    if (start)
      return void (await ctx.reply(
        runtime.startRecording(start[1] ? Number(start[1]) : undefined),
      ));
    if (/^stop$/i.test(m)) return void (await ctx.reply(runtime.stopRecording()));
    if (text) {
      return void (await ctx.reply(
        runtime.recordFromText(text[2]!, text[1] === '-' ? undefined : Number(text[1])),
      ));
    }
    await ctx.reply(
      [
        'Record a deal as a signed receipt both sides confirm:',
        '/record start [their Telegram id] — speak the terms, then double tap on the glasses',
        '/record text <their Telegram id or -> <terms> — written terms',
        'The other side must have started this bot; they answer /confirm <id> or /reject <id>.',
      ].join('\n'),
    );
  });

  // The counterparty of a recorded deal (not the owner) answers these.
  bot.command('confirm', async (ctx) => {
    const id = Number(ctx.match.trim());
    if (!ctx.from || !Number.isInteger(id))
      return void (await ctx.reply('Usage: /confirm <deal id>'));
    await ctx.reply(runtime.answerRecord(ctx.from.id, id, true));
  });
  bot.command('reject', async (ctx) => {
    const id = Number(ctx.match.trim());
    if (!ctx.from || !Number.isInteger(id))
      return void (await ctx.reply('Usage: /reject <deal id>'));
    await ctx.reply(runtime.answerRecord(ctx.from.id, id, false));
  });

  bot.command('approve', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const id = ctx.match.trim();
    if (!id) return void (await ctx.reply('Usage: /approve <order id from the Release message>'));
    await ctx.reply(runtime.approveNameReview(id));
  });

  bot.command('order', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const m = ctx.match.trim().match(/^(buy|sell)\s+(\d*\.?\d+)\s+(\d*\.?\d+)$/i);
    if (!m) return void (await ctx.reply('Usage: /order buy 0.001 45000'));
    await ctx.reply(
      await runtime.requestOrder(m[1]!.toLowerCase() as 'buy' | 'sell', m[2]!, m[3]!),
    );
  });

  bot.command('meet', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const m = parseMeetArgs(ctx.match);
    if (!m)
      return void (await ctx.reply(
        'Usage: /meet 25 0x<payer wallet> [to 0x<your wallet>] [45m] [contact <telegram id>]',
      ));
    if (!startMeet)
      return void (await ctx.reply('Meet is not set up (no tUSDT contract configured).'));
    await ctx.reply(await startMeet(m.amount, m.from, m.opts));
  });

  bot.command('p2p', async (ctx) => {
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const m = ctx.match.trim().match(/^(\d{1,9})\s+(.{3,60})$/);
    if (!m) return void (await ctx.reply('Usage: /p2p 250000 Ada Okafor'));
    const r = await runtime.openP2POrderWithPayment(Number(m[1]), m[2]!.trim());
    await ctx.reply(
      [
        `Demo P2P order ${r.order.externalId} opened [Bybit P2P: MOCK]. It is on your glasses now.`,
        r.checkoutUrl
          ? `Buyer's payment link (Paystack TEST mode — use a Paystack test card, never a real one):\n${r.checkoutUrl}`
          : `No payment link: ${r.error ?? 'Paystack not configured'}`,
        'Tap on the glasses checks the bank side. Hold releases only on PAID · name matches.',
      ].join('\n\n'),
    );
  });

  bot.on('message:forward_origin', async (ctx) => {
    if (ctx.chat.type !== 'private') return; // Guard reads forwards sent to the bot, never group traffic
    const deny = ownerOnly(ctx.from?.id);
    if (deny) return void (await ctx.reply(deny));
    const text = ctx.message.text ?? ctx.message.caption ?? '';
    if (!text) return void (await ctx.reply('Glayr can only check text messages for now.'));
    const sender = await withStarRating(ctx.api, senderFromOrigin(ctx.message.forward_origin));
    const reply = await runtime.handleForward(ctx.from.id, {
      text,
      chatId: String(ctx.chat.id),
      messageId: String(ctx.message.message_id),
      // VERIFIED: @grammyjs/types message.d.ts — Message.date "Date the message was sent in Unix time".
      sentAtMs: ctx.message.date * 1000,
      ...(sender ? { sender } : {}),
    });
    const draft = runtime.safeReplyDraft();
    // VERIFIED: grammy convenience/keyboard.d.ts InlineKeyboard.copyText(label, text). Glayr never sends it for
    // the user: they copy it and decide.
    await ctx.reply(
      draft ? `${reply}\n\nSafe reply you can send yourself:\n“${draft}”` : reply,
      draft
        ? { reply_markup: new InlineKeyboard().copyText('Copy safe reply', draft.slice(0, 256)) }
        : {},
    );
  });

  registerBusiness(bot, runtime, db);
  registerStars(bot, db, Number(process.env.PRO_PRICE_STARS) || 250);

  registerShield(bot, {
    db,
    now: Date.now,
    guardCtx: () => runtime.guardContext(),
    notifyOwner: (text) => {
      const owner = runtime.owner();
      if (owner !== undefined) void notifier.send(owner, text).catch(() => undefined);
    },
  });

  bot.catch((err) => {
    // Never log message bodies or tokens (CLAUDE.md §1.4).
    console.error(
      `[bot] ${err.error instanceof Error ? err.error.message : 'error'} (update ${err.ctx.update.update_id})`,
    );
  });

  return { bot, notifier };
}

export interface MeetOptions {
  to?: string;
  durationMin?: number;
  contact?: number;
}

/** "/meet 25 0xPayer [to 0xAddr] [45m] [contact 123]" → parts; undefined if malformed. */
export function parseMeetArgs(
  text: string,
): { amount: string; from: string; opts: MeetOptions } | undefined {
  const t = text.trim().split(/\s+/);
  const addr = /^0x[0-9a-fA-F]{40}$/;
  if (t.length < 2 || !addr.test(t[1]!)) return undefined;
  const opts: MeetOptions = {};
  for (let i = 2; i < t.length; i++) {
    const w = t[i]!.toLowerCase();
    if (w === 'to' && addr.test(t[i + 1] ?? '')) opts.to = t[++i]!;
    else if (w === 'contact' && /^\d{4,15}$/.test(t[i + 1] ?? '')) opts.contact = Number(t[++i]);
    else if (/^\d{1,3}m$/.test(w) && Number(w.slice(0, -1)) >= 5 && Number(w.slice(0, -1)) <= 240)
      opts.durationMin = Number(w.slice(0, -1));
    else return undefined;
  }
  return { amount: t[0]!, from: t[1]!, opts };
}

export interface ReceiptRef {
  id: number;
  sha: string;
  verifyUrl: string;
}

/** Finds the signed-receipt line ReceiptStore.telegramLine adds to a message, if any. */
export function parseReceiptLine(text: string): ReceiptRef | undefined {
  const m = text.match(
    /🧾 Receipt #(\d+) · SHA-256 ([0-9a-f]{6,64})… · Ed25519 signed · verify: (\S+)/,
  );
  return m ? { id: Number(m[1]), sha: m[2]!, verifyUrl: m[3]! } : undefined;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** Compact, self-contained receipt card (no scripts, no external resources). */
export function receiptWidgetHtml(r: ReceiptRef): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:14px/1.4 system-ui,sans-serif;background:#0d0f0e;color:#eef1ef}div{padding:12px 14px}b{color:#3ccf8e;letter-spacing:.12em}code{font:12px ui-monospace,monospace;color:#a0a9a3}</style><div><b>GLAYR RECEIPT #${r.id}</b><br>Ed25519 signed · tamper-evident<br><code>SHA-256 ${esc(r.sha)}…</code><br><code>${esc(r.verifyUrl.replace(/\?.*$/, ''))}</code></div>`;
}

/**
 * Adds the sender's Telegram Star rating level when Telegram reports one.
 * VERIFIED: @grammyjs/types manage.d.ts — ChatFullInfo (getChat) "For private chats, the rating of the user if
 * any": UserRating { level, rating, … }. getChat can fail for users the bot has never met; then no rating.
 * Capped at 1.5 s so it never delays the glasses alert much.
 */
export async function withStarRating(
  api: { getChat(chatId: number): Promise<unknown> },
  sender: GuardInput['sender'] | undefined,
): Promise<GuardInput['sender'] | undefined> {
  if (!sender?.userId) return sender;
  try {
    const chat = (await Promise.race([
      api.getChat(sender.userId),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
    ])) as { rating?: { level?: number } };
    const level = chat.rating?.level;
    return typeof level === 'number' ? { ...sender, ratingLevel: level } : sender;
  } catch {
    return sender;
  }
}
