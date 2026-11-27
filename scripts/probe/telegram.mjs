// Phase 0 probe: Telegram Bot API.
// VERIFIED: https://core.telegram.org/bots/api (Bot API 10.5, 2026-11-22) — "Making requests"
//   (https://api.telegram.org/bot<token>/METHOD, envelope {ok, result, description, error_code}),
//   getMe -> BotFullInfo (can_connect_to_business, can_read_all_group_messages),
//   getWebhookInfo, getUpdates (offset, limit, timeout, allowed_updates),
//   Update fields message / channel_post / business_* , Message.forward_origin (MessageOrigin*).
import { loadEnv, registerSecrets, safeFetch, saveFixture, show } from './lib.mjs';

const env = loadEnv();
const token = env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing in .env');
registerSecrets(token);

const call = (method, params) =>
  safeFetch(
    `https://api.telegram.org/bot${token}/${method}`,
    params
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
        }
      : undefined,
    'telegram',
  );

const me = await call('getMe');
show('getMe', {
  status: me.status,
  ok: me.body.ok,
  username: me.body.result?.username,
  can_connect_to_business: me.body.result?.can_connect_to_business,
  can_join_groups: me.body.result?.can_join_groups,
  can_read_all_group_messages: me.body.result?.can_read_all_group_messages,
});
await saveFixture('telegram/getMe.json', me.body);

const hook = await call('getWebhookInfo');
show('getWebhookInfo', { ok: hook.body.ok, url_set: Boolean(hook.body.result?.url) });

const updates = await call('getUpdates', {
  limit: 100,
  timeout: 0,
  allowed_updates: [
    'message',
    'channel_post',
    'business_connection',
    'business_message',
    'edited_business_message',
    'deleted_business_messages',
  ],
});
const list = updates.body.result ?? [];
const kinds = list.map((u) => Object.keys(u).find((k) => k !== 'update_id'));
show('getUpdates', { ok: updates.body.ok, count: list.length, kinds });
for (const u of list) {
  if (u.message?.forward_origin) show('forward_origin', u.message.forward_origin);
  if (u.channel_post)
    show('channel_post.chat', { id: u.channel_post.chat.id, type: u.channel_post.chat.type });
}
if (list.length) await saveFixture('telegram/getUpdates.json', updates.body);
console.log('saved fixtures/telegram/');
