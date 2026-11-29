/**
 * Glayr Pro through Telegram Stars (30-day subscription).
 * VERIFIED: @grammyjs/types methods.d.ts createInvoiceLink — currency "XTR", provider_token "" for Stars,
 *   subscription_period "must always be 2592000 (30 days)"; answerPreCheckoutQuery(id, ok, error_message?);
 *   payment.d.ts SuccessfulPayment {currency, total_amount, invoice_payload, subscription_expiration_date?,
 *   is_recurring?, telegram_payment_charge_id}; update.d.ts pre_checkout_query.
 * Stars are real money: Glayr never pays or buys anything itself; the user decides in Telegram's own payment
 * sheet. During the hackathon Pro unlocks nothing that is otherwise locked; it is recorded and shown.
 */
import { InlineKeyboard, type Bot } from 'grammy';
import { audit, type DB } from './db.ts';

export const PRO_PERIOD_S = 2592000;

export function ensureStarsSchema(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS pro_subscriptions (
  tg_user_id INTEGER PRIMARY KEY,
  until INTEGER NOT NULL,
  charge_id TEXT NOT NULL,
  stars INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);`);
}

export function proUntil(db: DB, tgUserId: number): number | undefined {
  ensureStarsSchema(db);
  const r = db.prepare('SELECT until FROM pro_subscriptions WHERE tg_user_id = ?').get(tgUserId) as
    { until: number } | undefined;
  return r?.until;
}

export function proStatusLine(db: DB, tgUserId: number, now: number): string {
  const u = proUntil(db, tgUserId);
  return u && u > now
    ? `Glayr Pro active until ${new Date(u).toISOString().slice(0, 10)}.`
    : 'Glayr Free. /pro shows the Pro subscription (Telegram Stars).';
}

export const proPayload = (tgUserId: number) => `pro:${tgUserId}`;

/** Checks a pre-checkout query before Telegram charges: our payload, Stars, the current price. */
export function checkPreCheckout(
  q: { from: { id: number }; currency: string; total_amount: number; invoice_payload: string },
  priceStars: number,
): { ok: true } | { ok: false; error: string } {
  if (q.currency !== 'XTR')
    return { ok: false, error: 'Glayr Pro is paid in Telegram Stars only.' };
  if (q.invoice_payload !== proPayload(q.from.id))
    return { ok: false, error: 'This invoice belongs to another account.' };
  if (q.total_amount !== priceStars)
    return { ok: false, error: 'The price changed. Send /pro for a new invoice.' };
  return { ok: true };
}

/** Records a successful Stars payment; returns the new expiry (ms). */
export function recordProPayment(
  db: DB,
  tgUserId: number,
  p: {
    currency: string;
    total_amount: number;
    invoice_payload: string;
    subscription_expiration_date?: number;
    telegram_payment_charge_id: string;
  },
  now: number,
): number | undefined {
  if (p.currency !== 'XTR' || p.invoice_payload !== proPayload(tgUserId)) return undefined;
  ensureStarsSchema(db);
  const until = p.subscription_expiration_date
    ? p.subscription_expiration_date * 1000
    : now + PRO_PERIOD_S * 1000;
  db.prepare(
    `INSERT INTO pro_subscriptions (tg_user_id, until, charge_id, stars, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(tg_user_id) DO UPDATE SET until = excluded.until, charge_id = excluded.charge_id,
       stars = excluded.stars, updated_at = excluded.updated_at`,
  ).run(tgUserId, until, p.telegram_payment_charge_id, p.total_amount, now);
  audit(db, `tg:${tgUserId}`, 'PRO_PAID', { stars: p.total_amount, until }, now);
  return until;
}

export function registerStars(bot: Bot, db: DB, priceStars: number, now = Date.now): void {
  ensureStarsSchema(db);

  bot.command('pro', async (ctx) => {
    if (!ctx.from || ctx.chat.type !== 'private') return;
    const status = proStatusLine(db, ctx.from.id, now());
    const link = await bot.api.createInvoiceLink(
      'Glayr Pro · 30 days',
      'Guard Inbox, Truth and Trade for active traders and holders. Renews every 30 days; cancel any time in Telegram.',
      proPayload(ctx.from.id),
      '',
      'XTR',
      [{ label: 'Glayr Pro · 30 days', amount: priceStars }],
      { subscription_period: PRO_PERIOD_S },
    );
    await ctx.reply(
      [
        status,
        `Glayr Pro: ${priceStars} ⭐ every 30 days, paid in Telegram Stars.`,
        'Stars are real money: only subscribe if you mean to. Glayr never charges you by itself.',
      ].join('\n'),
      { reply_markup: new InlineKeyboard().url(`Subscribe · ${priceStars} ⭐`, link) },
    );
  });

  bot.on('pre_checkout_query', async (ctx) => {
    const q = ctx.preCheckoutQuery;
    const r = checkPreCheckout(q, priceStars);
    await ctx.answerPreCheckoutQuery(r.ok, r.ok ? undefined : r.error);
  });

  bot.on('message:successful_payment', async (ctx) => {
    const until = recordProPayment(db, ctx.from.id, ctx.message.successful_payment, now());
    if (until)
      await ctx.reply(
        `Thank you. Glayr Pro is active until ${new Date(until).toISOString().slice(0, 10)}.`,
      );
  });
}
