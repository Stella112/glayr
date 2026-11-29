/**
 * Glayr Shield in groups (CLAUDE.md P1-3). The bot must be a group admin.
 * VERIFIED (Bot API 10.5, core.telegram.org/bots/api; grammy core/api.d.ts):
 *   - `chat_member` updates need the bot to be an admin AND "chat_member" in allowed_updates (main.ts);
 *     Message.new_chat_members is the fallback.
 *   - getChatAdministrators(chat_id) → ChatMemberOwner | ChatMemberAdministrator, each with `user`.
 *   - getChatMember(chat_id, user_id) → `status` "creator" | "administrator" | …
 *   - banChatMember(chat_id, user_id); callback_data 1–64 bytes; answerCallbackQuery(id, { text }).
 *   - Ephemeral messages (@grammyjs/types methods.d.ts sendMessage.ephemeral_message_parameters;
 *     message.d.ts EphemeralMessageParameters.receiver_user_id): shown in the group to that one member only; "not
 *     guaranteed that the user will receive the message, especially if they are offline".
 * The targeted member gets an ephemeral warning in the group; if Telegram refuses it, a private message (only works
 * if they started the bot). The admin notice in the group is always posted.
 */
import { InlineKeyboard, type Bot } from 'grammy';
import type { User } from 'grammy/types';
import { maskName } from '@glayr/shared';
import { audit, type DB } from './db.ts';
import { detectScam, type GuardContext } from './engines/guard.ts';
import {
  screenGroupMessage,
  findImpersonation,
  parseShieldCallback,
  shieldCallback,
  type Person,
} from './engines/shield.ts';

const person = (u: User): Person => ({
  id: u.id,
  firstName: u.first_name,
  ...(u.last_name ? { lastName: u.last_name } : {}),
  ...(u.username ? { username: u.username } : {}),
  isBot: u.is_bot,
});

const label = (p: Person) => {
  const name = maskName([p.firstName, p.lastName].filter(Boolean).join(' '));
  return p.username ? `${name} (@${p.username})` : name;
};

export function registerShield(
  bot: Bot,
  d: {
    db: DB;
    now: () => number;
    notifyOwner: (text: string) => void;
    /** Guard lists (scam domains, official ids) for screening group messages. */
    guardCtx?: () => GuardContext;
  },
): void {
  // Admin lists change rarely: cache per chat for 5 minutes.
  const adminCache = new Map<number, { at: number; admins: Person[] }>();
  async function adminsOf(chatId: number): Promise<Person[]> {
    const c = adminCache.get(chatId);
    if (c && d.now() - c.at < 5 * 60_000) return c.admins;
    const admins = (await bot.api.getChatAdministrators(chatId)).map((m) => person(m.user));
    adminCache.set(chatId, { at: d.now(), admins });
    return admins;
  }
  const lastNotice = new Map<string, number>();
  const guard = (input: Parameters<typeof detectScam>[0]) =>
    detectScam(
      input,
      d.guardCtx?.() ?? { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
    );

  /** P1-3: a member replies "/check" to a suspicious group message. */
  bot.command('check', async (ctx) => {
    if (ctx.chat.type !== 'group' && ctx.chat.type !== 'supergroup') {
      return void (await ctx.reply(
        'In groups: reply /check to a message. In this chat: just forward it to me.',
      ));
    }
    const target = ctx.message?.reply_to_message;
    const text = target?.text ?? target?.caption;
    if (!target?.from || !text)
      return void (await ctx.reply('Reply /check to the message you want checked.'));
    const r = screenGroupMessage(text, person(target.from), await adminsOf(ctx.chat.id), guard);
    audit(d.db, 'shield', 'CHECK', { chat: ctx.chat.id, risk: r.risk, flagged: r.flag }, d.now());
    await ctx.reply(
      r.flag || r.risk !== 'LOW'
        ? [
            `🛡 Glayr check: ${r.risk} risk`,
            ...r.reasons.map((x) => `• ${x}`),
            'Do not send funds or codes.',
          ].join('\n')
        : '🛡 Glayr check: nothing suspicious found. Stay careful: admins never DM first.',
      {
        reply_parameters: { message_id: target.message_id },
        ...(r.flag
          ? {
              reply_markup: new InlineKeyboard()
                .text('Ban', shieldCallback('ban', ctx.chat.id, target.from.id))
                .text('Ignore', shieldCallback('ignore', ctx.chat.id, target.from.id)),
            }
          : {}),
      },
    );
  });
  // The same join can arrive as chat_member and as a new_chat_members message: handle it once.
  const seen = new Map<string, number>();
  const firstTime = (chatId: number, userId: number): boolean => {
    const k = `${chatId}:${userId}`;
    const t = seen.get(k);
    const now = d.now();
    for (const [key, ts] of seen) if (now - ts > 60_000) seen.delete(key);
    if (t !== undefined && now - t < 60_000) return false;
    seen.set(k, now);
    return true;
  };

  async function check(
    chat: { id: number; title?: string | undefined },
    user: User,
    joinedAt: number,
  ): Promise<void> {
    if (!firstTime(chat.id, user.id)) return;
    const admins = (await bot.api.getChatAdministrators(chat.id)).map((m) => person(m.user));
    const hit = findImpersonation(person(user), admins);
    if (!hit) return;
    const member = person(user);
    const latencyMs = d.now() - joinedAt;
    audit(
      d.db,
      'shield',
      'LOOKALIKE_FLAGGED',
      {
        chat: chat.id,
        member: user.id,
        admin: hit.admin.id,
        match: hit.match,
        how: hit.how,
        latencyMs,
      },
      d.now(),
    );
    const text = [
      '🛡 Glayr Shield: possible impersonator',
      `New member ${label(member)} looks like admin ${label(hit.admin)} (${hit.how}, ${hit.match}).`,
      'Real admins never DM first. Admins: ban with one tap.',
    ].join('\n');
    await bot.api.sendMessage(chat.id, text, {
      reply_markup: new InlineKeyboard()
        .text('Ban', shieldCallback('ban', chat.id, user.id))
        .text('Ignore', shieldCallback('ignore', chat.id, user.id)),
    });
    d.notifyOwner(
      `🛡 Shield flagged a lookalike of an admin in ${chat.title ?? 'a group'} (${hit.how}).`,
    );
  }

  bot.on('chat_member', async (ctx) => {
    const u = ctx.chatMember;
    const wasOut = ['left', 'kicked'].includes(u.old_chat_member.status);
    const isIn = ['member', 'restricted'].includes(u.new_chat_member.status);
    if (wasOut && isIn) await check(u.chat, u.new_chat_member.user, u.date * 1000);
  });

  bot.on('message:new_chat_members', async (ctx) => {
    for (const user of ctx.message.new_chat_members)
      await check(ctx.chat, user, ctx.message.date * 1000);
  });

  /** P1-3: screen every member message in groups where the bot is admin (admins are skipped). */
  bot.on('message:text', async (ctx, next) => {
    if (
      (ctx.chat.type !== 'group' && ctx.chat.type !== 'supergroup') ||
      ctx.message.text.startsWith('/')
    ) {
      return next();
    }
    const from = ctx.message.from;
    const key = `${ctx.chat.id}:${from.id}`;
    if (d.now() - (lastNotice.get(key) ?? 0) < 10 * 60_000) return;
    const r = screenGroupMessage(
      ctx.message.text,
      person(from),
      await adminsOf(ctx.chat.id),
      guard,
    );
    if (!r.flag) return;
    lastNotice.set(key, d.now());
    audit(
      d.db,
      'shield',
      'MESSAGE_FLAGGED',
      { chat: ctx.chat.id, member: from.id, risk: r.risk },
      d.now(),
    );
    await ctx.reply(
      [
        `🛡 Glayr Shield: possible scam (${r.risk})`,
        ...r.reasons.map((x) => `• ${x}`),
        'Do not send funds or codes. Admins: ban with one tap.',
      ].join('\n'),
      {
        reply_parameters: { message_id: ctx.message.message_id },
        reply_markup: new InlineKeyboard()
          .text('Ban', shieldCallback('ban', ctx.chat.id, from.id))
          .text('Ignore', shieldCallback('ignore', ctx.chat.id, from.id)),
      },
    );
    // Private warning to the targeted member (the person replied to or text-mentioned): an ephemeral message in the
    // group that only they see; if that is refused, a direct message (works only if they started the bot).
    const targets = new Map<number, true>();
    const replyTo = ctx.message.reply_to_message?.from;
    if (replyTo && !replyTo.is_bot && replyTo.id !== from.id) targets.set(replyTo.id, true);
    for (const e of ctx.message.entities ?? []) {
      if (e.type === 'text_mention' && !e.user.is_bot && e.user.id !== from.id)
        targets.set(e.user.id, true);
    }
    const title = 'title' in ctx.chat ? ctx.chat.title : 'a group';
    for (const id of targets.keys()) {
      const warning = `🛡 Only you can see this: the message aimed at you in ${title} looks like a scam (${r.risk}). Do not send funds, codes or recovery phrases. Real admins never DM first.`;
      const how = await bot.api
        .sendMessage(ctx.chat.id, warning, {
          ephemeral_message_parameters: { receiver_user_id: id },
          reply_parameters: { message_id: ctx.message.message_id },
        })
        .then(() => 'ephemeral' as const)
        .catch(() =>
          bot.api
            .sendMessage(id, warning)
            .then(() => 'direct' as const)
            .catch(() => undefined),
        );
      if (how) audit(d.db, 'shield', 'TARGET_WARNED', { chat: ctx.chat.id, how }, d.now());
    }
  });

  bot.callbackQuery(/^sh:/, async (ctx) => {
    const p = parseShieldCallback(ctx.callbackQuery.data);
    if (!p) return void (await ctx.answerCallbackQuery());
    const me = await bot.api.getChatMember(p.chatId, ctx.from.id);
    if (me.status !== 'creator' && me.status !== 'administrator') {
      return void (await ctx.answerCallbackQuery({ text: 'Only group admins can do this.' }));
    }
    if (p.action === 'ban') {
      await bot.api.banChatMember(p.chatId, p.userId);
      audit(d.db, `tg:${ctx.from.id}`, 'SHIELD_BAN', { chat: p.chatId, member: p.userId }, d.now());
      await ctx.answerCallbackQuery({ text: 'Banned.' });
      await ctx.editMessageText('🛡 Glayr Shield: lookalike banned by an admin.');
    } else {
      audit(
        d.db,
        `tg:${ctx.from.id}`,
        'SHIELD_IGNORE',
        { chat: p.chatId, member: p.userId },
        d.now(),
      );
      await ctx.answerCallbackQuery({ text: 'Ignored.' });
      await ctx.editMessageText('🛡 Glayr Shield: flag dismissed by an admin.');
    }
  });
}
