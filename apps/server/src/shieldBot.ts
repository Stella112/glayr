/**
 * Glayr Shield in groups (CLAUDE.md P1-3). The bot must be a group admin.
 * VERIFIED (Bot API 10.5, core.telegram.org/bots/api; grammy core/api.d.ts):
 *   - `chat_member` updates need the bot to be an admin AND "chat_member" in allowed_updates (main.ts);
 *     Message.new_chat_members is the fallback.
 *   - getChatAdministrators(chat_id) → ChatMemberOwner | ChatMemberAdministrator, each with `user`.
 *   - getChatMember(chat_id, user_id) → `status` "creator" | "administrator" | …
 *   - banChatMember(chat_id, user_id); callback_data 1–64 bytes; answerCallbackQuery(id, { text }).
 * Warning the targeted member privately is not possible unless they started the bot, so Shield posts an admin
 * notice in the group instead.
 */
import { InlineKeyboard, type Bot } from 'grammy';
import type { User } from 'grammy/types';
import { maskName } from '@glayr/shared';
import { audit, type DB } from './db.ts';
import {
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
  d: { db: DB; now: () => number; notifyOwner: (text: string) => void },
): void {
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
