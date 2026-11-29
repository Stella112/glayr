/**
 * Guard Inbox via Telegram Chat Automation (business bots) and Guest Mode.
 * VERIFIED (core.telegram.org/bots/api + installed @grammyjs/types 5.2 / grammy 1.48):
 *   updates business_connection, business_message, edited_business_message, deleted_business_messages,
 *   guest_message; BusinessConnection { id, user, user_chat_id, rights?: BusinessBotRights { can_reply? … },
 *   is_enabled }; BusinessMessagesDeleted { business_connection_id, chat, message_ids }; sendMessage(…, {
 *   business_connection_id }); answerGuestQuery(guest_query_id, InlineQueryResult) with an "article" result.
 * Connecting a business bot needs Telegram Premium on the user's account. Without it this code is idle and Guard
 * still works on forwarded messages.
 * Glayr never sends from the user's account unless the wearer holds on the glasses (runtime.requestSafeReply).
 */
import { InlineKeyboard, type Bot } from 'grammy';
import type { Message } from 'grammy/types';
import { withStarRating } from './bot.ts';
import { audit, type DB } from './db.ts';
import { detectScam } from './engines/guard.ts';
import type { GlayrRuntime } from './runtime.ts';

export function ensureBusinessSchema(db: DB): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS business_connections (
  id TEXT PRIMARY KEY,
  user_tg INTEGER NOT NULL,
  can_reply INTEGER NOT NULL,
  is_enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS business_chats (
  connection_id TEXT NOT NULL,
  chat_id INTEGER NOT NULL,
  first_seen INTEGER NOT NULL,
  PRIMARY KEY (connection_id, chat_id)
);`);
}

function senderOf(m: Message) {
  const u = m.from;
  if (!u) return undefined;
  return {
    ...(u.username ? { username: u.username } : {}),
    displayName: [u.first_name, u.last_name].filter(Boolean).join(' '),
    userId: u.id,
    isBot: u.is_bot,
  };
}

export function registerBusiness(bot: Bot, runtime: GlayrRuntime, db: DB): void {
  ensureBusinessSchema(db);

  bot.on('business_connection', async (ctx) => {
    const c = ctx.businessConnection;
    db.prepare(
      `INSERT INTO business_connections (id, user_tg, can_reply, is_enabled, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET can_reply = excluded.can_reply, is_enabled = excluded.is_enabled, updated_at = excluded.updated_at`,
    ).run(c.id, c.user.id, c.rights?.can_reply ? 1 : 0, c.is_enabled ? 1 : 0, Date.now());
    audit(db, `tg:${c.user.id}`, c.is_enabled ? 'CHAT_AUTOMATION_ON' : 'CHAT_AUTOMATION_OFF', {
      canReply: Boolean(c.rights?.can_reply),
    });
    await ctx.api
      .sendMessage(
        c.user_chat_id,
        c.is_enabled
          ? `Glayr is connected to your chats (Chat Automation). It screens incoming messages in the chats you chose${c.rights?.can_reply ? ' and can send a safe reply only after you hold on the glasses' : ''}. It cannot move your Stars or gifts.`
          : 'Glayr was disconnected from your chats.',
      )
      .catch(() => undefined);
  });

  async function screen(m: Message, connectionId: string | undefined): Promise<void> {
    if (!connectionId) return;
    const conn = db
      .prepare('SELECT user_tg u, is_enabled e FROM business_connections WHERE id = ?')
      .get(connectionId) as { u: number; e: number } | undefined;
    if (!conn || !conn.e || !runtime.isOwner(conn.u) || runtime.prefs.screeningPaused) return;
    if (m.from?.id === conn.u) return; // the user's own outgoing messages are never screened
    const text = m.text ?? m.caption;
    if (!text) return;
    const first =
      db
        .prepare(
          'INSERT OR IGNORE INTO business_chats (connection_id, chat_id, first_seen) VALUES (?, ?, ?)',
        )
        .run(connectionId, m.chat.id, Date.now()).changes > 0;
    const sender = await withStarRating(bot.api, senderOf(m));
    const reply = await runtime.handleForward(conn.u, {
      text,
      chatId: String(m.chat.id),
      messageId: String(m.message_id),
      sentAtMs: m.date * 1000,
      ...(sender ? { sender } : {}),
      business: { connectionId, chatId: m.chat.id, messageId: m.message_id, firstContact: first },
    });
    if (runtime.lastRisk === 'LOW') return; // harmless chats stay silent
    const canReply = Boolean(
      (
        db
          .prepare('SELECT can_reply r FROM business_connections WHERE id = ?')
          .get(connectionId) as { r: number }
      )?.r,
    );
    const kb = new InlineKeyboard().text('Check again', 'gb:check');
    if (canReply && runtime.safeReplyDraft())
      kb.text('Send safe reply (hold on glasses)', 'gb:reply');
    await bot.api.sendMessage(conn.u, `🔎 From one of your chats:\n\n${reply}`, {
      reply_markup: kb,
    });
  }

  bot.on('business_message', (ctx) =>
    screen(ctx.businessMessage, ctx.businessMessage.business_connection_id),
  );
  bot.on('edited_business_message', (ctx) =>
    screen(ctx.editedBusinessMessage, ctx.editedBusinessMessage.business_connection_id),
  );
  bot.on('deleted_business_messages', (ctx) => {
    const d = ctx.deletedBusinessMessages;
    runtime.businessMessagesDeleted(d.chat.id, d.message_ids);
  });

  bot.callbackQuery('gb:reply', async (ctx) => {
    if (!runtime.isOwner(ctx.from.id)) return void (await ctx.answerCallbackQuery());
    await ctx.answerCallbackQuery({ text: 'Confirm on the glasses' });
    await ctx.reply(runtime.requestSafeReply());
  });
  bot.callbackQuery('gb:check', async (ctx) => {
    if (!runtime.isOwner(ctx.from.id)) return void (await ctx.answerCallbackQuery());
    await ctx.answerCallbackQuery({ text: 'Checking…' });
    await ctx.reply(await runtime.recheckLastAlert());
  });

  /** Guest Mode: someone summons @Glayr in any chat on a suspicious message; Glayr answers with a verdict. */
  bot.on('guest_message', async (ctx) => {
    const m = ctx.update.guest_message!;
    const target = m.reply_to_message ?? m;
    const text = target.text ?? target.caption ?? '';
    const queryId = m.guest_query_id;
    if (!queryId || !text) return;
    const g = detectScam(
      { text, forwardedPrivateDm: false, ...(target.from ? { sender: senderOf(target)! } : {}) },
      runtime.guardContext(),
    );
    audit(db, 'guard', 'GUEST_CHECK', { risk: g.risk });
    const body =
      g.risk === 'LOW'
        ? 'Glayr check: nothing suspicious found. Real exchange staff never DM first.'
        : [
            `🛡 Glayr check: ${g.risk} risk`,
            ...g.reasons.map((r) => `• ${r}`),
            'Do not send funds or codes.',
          ].join('\n');
    await ctx.api.answerGuestQuery(queryId, {
      type: 'article',
      id: `g${m.message_id}`,
      title: `Glayr: ${g.risk} risk`,
      input_message_content: { message_text: body },
    });
  });
}

/** Chat Automation reply sender, used only after the wearer's hold. */
export function businessReplySender(bot: Bot, db: DB) {
  return async (connectionId: string, chatId: number, text: string): Promise<void> => {
    const row = db
      .prepare('SELECT can_reply r, is_enabled e FROM business_connections WHERE id = ?')
      .get(connectionId) as { r: number; e: number } | undefined;
    if (!row?.e) throw new Error('Chat Automation is not connected');
    if (!row.r) throw new Error('No reply permission for this chat');
    await bot.api.sendMessage(chatId, text, { business_connection_id: connectionId });
  };
}
