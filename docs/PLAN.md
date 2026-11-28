# Glayr — Plan

Deadline: **Sun 29 Nov 2026, 23:59 Dubai (GMT+4) = 19:59 UTC.** Started scaffolding 27 Nov 2026.
That leaves roughly two days, so the cut order in CLAUDE.md §11 is expected to bite: P2 → Meet → Shield →
Watch get dropped first. Tests for P0 and the safety guard are never cut.

## Phase 0 — Feasibility (done; Gate 0 confirmed by Maris 2026-11-27)

Done:

- [x] Monorepo scaffold (pnpm workspaces, TS strict, Vitest, ESLint, Prettier)
- [x] `CLAUDE.md`, `.env.example`, `.gitignore`
- [x] Safety guard `packages/shared/src/safety.ts` + tests; `maskName` + tests

Probes (each one: script in `scripts/probe/`, real response saved to `fixtures/`, secrets stripped):

| #   | Probe                                                                                                  | Needs from Maris                                                              | Output fixture        |
| --- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | --------------------- |
| 1   | OKX demo: auth, place + cancel limit order, `cancel-all-after` range                                   | OKX demo key/secret/passphrase in `.env`                                      | `fixtures/okx/`       |
| 2   | Binance demo futures: auth, `countdownCancelAll`, regular + algo order, countdown fires                | Binance demo key/secret in `.env`                                             | `fixtures/binance/`   |
| 3   | Paystack test: customer + dedicated account (`test-bank`), test transfer, `charge.success` + signature | Paystack `sk_test_` in `.env`; a public webhook URL (tunnel)                  | `fixtures/paystack/`  |
| 4   | Telegram: bot, business connection, real `business_message` from 2nd account, Premium needed?          | Bot token in `.env`; Maris connects the bot in Telegram settings; 2nd account | `fixtures/telegram/`  |
| 5   | Simulator: run official template, audio frames arrive, no device status                                | none                                                                          | `fixtures/simulator/` |
| 6   | Bybit P2P: copy documented field schemas                                                               | none                                                                          | `fixtures/bybit-p2p/` |

Probes 5 and 6 need no credentials and run first.

### Results so far

| #   | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Changed plan                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5   | **Works.** Template runs on SDK 0.0.16 / simulator 0.9.5. Audio arrives (100 ms frames, real mic signal). No device status, as expected.                                                                                                                                                                                                                                                                                                                                                                                        | Glasses dev server on `127.0.0.1:5191` (5173 is taken locally). Dev panel needs three `SIMULATED SIGNAL` toggles: wearing, speaker role, and long-press source (ring vs temple) — the simulator sends long press without a source.                              |
| 6   | **Done.** Paths and fields copied from official docs into `fixtures/bybit-p2p/schema.json`; status 20 = waiting for seller release.                                                                                                                                                                                                                                                                                                                                                                                             | None. Adapter stays `MOCK`.                                                                                                                                                                                                                                     |
| 1   | **Works.** Auth + signing on `openapi.okx.com` with the demo header; key `perm: read_only,trade` (no withdraw ✔). Placed 2 spot limit orders, cancelled 1 by hand. `cancel-all-after` `{timeOut}` accepts **10–120 s** (5, 9, 121 → `51000 Parameter timeOut error`); `0` disarms (`triggerTime: "0"`). **Dead-man's switch fires in demo:** armed 10 s, no heartbeat → OKX cancelled the order between +6 s and +12 s (run 1: armed 120 s → gone between +120 s and +126 s). Back-to-back calls hit `50011 Too Many Requests`. | Heartbeat must be rate-limited (≥ ~1 s apart, retry on 50011). `TRADE_WINDOW_S` must stay within 10–120. Two network drops (ECONNRESET, DNS) during probing → the engine must treat a failed heartbeat as "exchange will fire on its own", never as "disarmed". |
| 2   | **Partly.** Host `demo-fapi.binance.com` works. `countdownCancelAll` accepts 1000/5000/10000 ms and 0. Conditional orders: `/fapi/v1/order` rejects them (`-4120`); `/fapi/v1/algoOrder` works. **Countdown cancels algo (stop) orders** — `NEW` → `CANCELED` 7–14 s after a 10 s arm. LIMIT orders fail `-2019 Margin is insufficient`.                                                                                                                                                                                        | Trade engine must re-place protective stops (reduce-only, via algo endpoint) after a Binance cancel, as CLAUDE.md §4 anticipates. Demo futures wallet needs funds to finish the limit-order half.                                                               |
| 3   | **Blocked.** `POST /customer` works. `POST /dedicated_account` (`test-bank`) → 403 "Dedicated NUBAN is not available for your business". Docs: DVA only for registered NG/GH businesses that have gone live. Webhook signing changed: new `Paystack-Signature` (`t=…,v1=whk_…:hex`, HMAC-SHA512 of `t.rawbody` with `whsec_`); legacy `x-paystack-signature` still sent while a secret key exists.                                                                                                                              | Release credit source needs a decision (see Gate 0). Verify both signature schemes in Phase 1.                                                                                                                                                                  |
| 4   | **Partly.** Bot works (getMe, no webhook, polling OK). `can_connect_to_business: false`. Business bots need Telegram Premium (telegram.org/blog/telegram-business); Maris has no Premium.                                                                                                                                                                                                                                                                                                                                       | Guard Inbox input path needs a decision (forward-to-bot vs Premium). Forward test still to run.                                                                                                                                                                 |

Gate 0: results table (works / doesn't / changed plan) → wait for Maris to confirm.

### Decisions (Maris, 2026-11-27)

- **Guard Inbox:** forward-to-bot input path (no Premium). Recorded in CLAUDE.md P0-2.
- **Release:** Paystack test-mode card payments as the credit source; payer name labelled `MOCK`. Recorded in
  CLAUDE.md P0-4.

### Still open before Phase 1

- [x] OKX demo key with Read + Trade in `.env` (perm `read_only,trade`, no withdraw — verified 2026-11-27).
- [x] OKX demo funds reset by Maris; probe passed end to end (2026-11-27).
- [x] Binance limit-order half skipped (Maris, 2026-11-27): Binance is the secondary adapter; the algo-cancel
      question is already answered.
- [ ] Forward test: Maris forwards one message to the bot → re-run `node scripts/probe/telegram.mjs` to capture
      a real `forward_origin`.

## Phase 1 — P0 features (current, started 2026-11-27)

Order is chosen so every step can be tested on its own, and the demo path (CLAUDE.md §10 steps 2–4) works as
early as possible. Binance stays an adapter interface with tests; its live wiring comes after the OKX path is done.

| #   | Step                                                                                                                    | Files                                                                  | Tests                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Server package: Fastify, `@fastify/websocket`, `better-sqlite3`, grammY, `zod`                                          | `apps/server/`                                                         | boot test (safety guard runs first)                   |
| 2   | Glasses copy (≤ 4 lines × 32 chars)                                                                                     | `packages/shared/src/copy.ts`                                          | every string checked against the limits               |
| 3   | Trade state machine (pure, injected clock + exchange)                                                                   | `apps/server/src/engines/trade.ts`                                     | every transition, heartbeat timing, fail-closed rules |
| 4   | OKX demo adapter: place/list/cancel orders, `cancel-all-after` 10–120 s, rate-limit retry on `50011`                    | `packages/adapters/src/okx.ts`                                         | signing unit test; live test skipped without keys     |
| 5   | Guard detector + ≥ 20 synthetic samples                                                                                 | `apps/server/src/engines/guard.ts`, `fixtures/guard/`                  | labelled samples                                      |
| 6   | Release matcher + name normalizer + Paystack signature checks (both schemes)                                            | `apps/server/src/engines/release.ts`, `nameMatch.ts`, `paystackSig.ts` | ≥ 15 matcher cases                                    |
| 7   | Truth engine: OKX reads + `MockWalletHistoryAdapter` (MOCK)                                                             | `apps/server/src/engines/truth.ts`                                     | verdict cases                                         |
| 8   | SQLite schema (CLAUDE.md §8) + audit log                                                                                | `apps/server/src/db.ts`                                                | migration + unique constraints                        |
| 9   | WS hub (presence, input), pairing codes, dev panel `/dev/state` (SIMULATED SIGNAL: wearing, speaker, long-press source) | `apps/server/src/`                                                     | pairing + presence-timeout tests                      |
| 10  | Bot: `/start /status /arm /disarm /kill /contact /help` + forward handler → Guard → Truth → glasses                     | `apps/server/src/bot/`                                                 | handler unit tests with captured update shapes        |
| 11  | Glasses shell: PAIR, HOME, ALERT, ORDER, AWAY_REPORT, SOS_SENT screens; input map; presence ping                        | `apps/glasses/src/`                                                    | screenshots via automation port into `docs/screens/`  |
| 12  | Paystack test-card flow: verify endpoints in docs, then `transaction/initialize` + test card + webhook                  | `packages/adapters/src/paystack.ts`                                    | webhook replay from captured fixture                  |

Gate 1: demo steps 2–4 (Trade, Guard + Truth, Release) run end to end in the simulator; `pnpm test` green.

### Phase 1 evidence (live, simulator + OKX demo)

**P0-1 Trade — DoD met (2026-11-27, `scripts/demo/step2-trade.sh`, screenshots in `docs/screens/trade-*.png`):**

| Time (UTC) | Action                                                                                  | OKX demo open orders (queried directly, `scripts/probe/okx-pending.mjs`) |
| ---------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 17:29:42   | 2 demo orders placed, armed                                                             | 2                                                                        |
| 17:29:52   | glasses OFF (SIMULATED SIGNAL) → glasses show `AWAY · 2 orders cancelled`               | **0**                                                                    |
| —          | glasses ON → away report `Back · BTC … / 2 orders cancelled / No open positions · safe` | —                                                                        |
| 17:31:05   | 2 new orders, armed (window 60 s); last heartbeat                                       | 2                                                                        |
| 17:31:12   | server process hard-killed                                                              | 2 (17:31:25 … 17:31:59)                                                  |
| 17:32:10   | —                                                                                       | **0** — OKX cancelled on its own ~60 s after the last heartbeat          |

Bug found on the way: Node's `--env-file` cut the OKX passphrase at a `#` (auth error 50105). Fixed with one shared
`.env` parser (`packages/shared/src/env.ts`).

**P0-4 Release — DoD met (2026-11-27, live Paystack TEST mode; orders from the Bybit P2P mock):**

| Case                                    | What happened (server audit log + `/dev/state`)                                                                                   | Verdict / glasses                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Fake screenshot, nobody paid            | Order opened, tap → Paystack shows no successful charge                                                                           | `NO_CREDIT` · `NO MONEY · don't release` (`release-no-money.png`)                                                        |
| Maris pays the exact amount (test card) | `GLAYR-MOCK-1795808737647-2` verified with Paystack, NGN 250,000.00; payer name from the Paystack customer record (**MOCK** name) | `PAID_MATCH` · `PAID · name matches` → hold 1.5 s → `RELEASED` (mock `order/finish`)                                     |
| Old reference on a new order            | `/dev/paystack/replay` of the consumed reference → `CREDIT_DUPLICATE`, ledger says it paid `MOCK-…647-2`                          | `REUSED_REF` · `REUSED REFERENCE` (`release-reused-ref.png`); hold → `NOT RELEASED · REUSED_REF` (`release-refused.png`) |
| Buyer `Chidi Eze`, paid by `Ada Okafor` | Maris paid order `MOCK-1795814123402-1` with the test card; exact amount; name score 0.59 < 0.85                                  | `PAID_NAME_MISMATCH` · `PAID · WRONG NAME`; hold → `RELEASE_REFUSED` (audit, twice)                                      |

Bugs found in the live run and fixed: a later tap turned `REUSED_REF` into `NO MONEY` (`50fc72d`); the 1 s countdown
redraw hid `NOT RELEASED` at once (`46bf4a8`); most order cards had no `MOCK` tag (`82a48e8`); `⚠` and `₦` are not in
the glasses font and were drawn blank (`9ee3efc`, see `docs/UNVERIFIED.md`).

**P0-2 Guard + P0-3 Truth (2026-11-27, live Telegram forward + live OKX demo reads + MOCK wallet history):** Maris's
second account sent a fake "Bybit Support" pending-withdrawal message; Maris forwarded it to the bot. Audit, same
millisecond the update was handled: `GUARD HIGH [FIRST_CONTACT_STAFF, STAFF_CLAIM, URGENCY_MONEY] brand Bybit` →
`truth CLAIM_FALSE (usesMock: true)`; evidence row 1 stored (masked, 120 chars); Telegram reply with reasons; glasses
`Fake Bybit support / No withdrawal pending / Tap: block · Hold: SOS / MOCK`. Not yet measured: forward-to-glasses
latency (needs the message's Telegram `date`); deletion of the original by the sender (the evidence is the bot's own
copy, stored at forward time, so it does not depend on the original).

**P0-2 Guard → SOS (P1-4 part), live 2026-11-27:** trusted contact set with `/contact` (Maris's second account, which
had started the bot). Second forward: `21:32:02.233 GUARD HIGH` + `truth CLAIM_FALSE (usesMock)` → glasses alert
(`guard-truth-alert.png`) → tap `21:32:07 MARKED_SCAM evidence 3` (`guard-marked-scam.png`) → 1.8 s hold
`21:32:11 sos SENT evidence 3` (`sos-sent.png`). `SENT` is written only after Telegram's `sendMessage` returned
without error (no catch in `bot.ts` notifier), so Telegram accepted the SOS for the contact.
Found on the way: a double tap on HOME closes the glasses app (by design, `shutDownPageContainer(1)`); reload the page
to bring it back.

**P0-6 `/kill` — DoD met (2026-11-27, live OKX demo):** 2 demo orders placed and armed at 21:35:00 (OKX direct query:
2 open). Maris sent `/kill` → `21:38:23 trade ARMED→DISARMED` → OKX direct query at 21:38:44: **0** open orders.
(The kill's own audit row, with the cancelled count, was added right after this run.)

**P0-2 Guard — "glasses alert within 5 s of the forward" met (2026-11-27):** `21:38:32.932 guard ALERT_SHOWN
{sinceForwardMs: 2932}`, measured from Telegram's `Message.date` (whole seconds, so the true time is 1.9–2.9 s); about
1.6 s of it is Truth's live OKX check.

## Phase 2 — P1 features (started 2026-11-27, after Gate 1 confirmed by Maris)

Verified before planning (official pages, 2026-11-27):

- **Mini App initData** (core.telegram.org/bots/webapps): data-check-string = all received fields sorted, `key=value`
  joined by `\n`; `secret_key = HMAC_SHA256(<bot_token>, "WebAppData")`; valid if
  `hex(HMAC_SHA256(data_check_string, secret_key)) == hash`; check `auth_date` freshness. The page does not say
  whether `signature` is in the HMAC string → implemented as "all fields except `hash`" and proven against a **real**
  initData captured from Maris's Mini App before it counts as verified. Script:
  `https://telegram.org/js/telegram-web-app.js?65`.
- **Bot API 10.5**: `chat_member` updates need the bot to be an admin **and** `"chat_member"` in `allowed_updates`;
  `getChatAdministrators` → `ChatMember[]` (`status` creator/administrator/…, `user`); `banChatMember(chat_id,
user_id, until_date?, revoke_messages?)`; `callback_data` 1–64 bytes; `sendMessage.protect_content` "Protects the
  contents of the sent message from forwarding and saving".
- **Blocklists** (HTTP 200): ScamSniffer
  `raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/domains.json` (JSON string array, ~358k, daily,
  public copy 7 days delayed, GPL-3.0); MetaMask
  `raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json` (`version`, `tolerance`, `fuzzylist`,
  `whitelist`, `blacklist`; DBAD licence). Glayr reads both at runtime and does not redistribute them.
- **BSC testnet** (docs.bnbchain.org): RPC `https://bsc-testnet-dataseed.bnbchain.org` (`eth_chainId` → `0x61`
  checked); 10K requests / 5 min; fast finality ≈ block n+2. **`eth_getLogs` returns `-32005 limit exceeded` even
  for a 1-block range (tested)** → Meet scans each new block (`eth_getBlockByNumber` with txs) and reads
  `eth_getTransactionReceipt` for txs to the tUSDT contract, decoding `Transfer` from the receipt logs.

Order (CLAUDE.md §4 order; cut from the bottom if time runs short: Meet → Shield → Watch):

| #   | Step                                                                                                                                                                                                                          | Files                                                                        | Tests                                                                | Needs from Maris                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | Secrets check at boot: `MASTER_KEY` / `RECEIPT_HMAC_KEY` must be 32-byte hex                                                                                                                                                  | `packages/shared/src/safety.ts`                                              | boot refuses empty/short keys                                        | generate both keys into `.env` (command given in chat)                                               |
| 2   | **P1-4 receipts**: HMAC-SHA256 signed receipts for away reports, verdicts, releases, SOS; `GET /verify/:id`; `protect_content` on receipt messages                                                                            | `apps/server/src/receipts.ts`                                                | sign/verify, tamper fails                                            | —                                                                                                    |
| 3   | **P1-1 Mini App**: Vite + React; pair code, exchange keys (OKX demo: server checks `perm` has no `withdraw`; AES-256-GCM at rest), trusted contact, code word (hash), Guard filters; "Glayr cannot move your Stars or gifts." | `apps/miniapp/`, `apps/server/src/miniappApi.ts`, `initData.ts`, `crypto.ts` | initData valid/invalid/stale, encrypt/decrypt, withdraw-perm refused | HTTPS tunnel choice (Mini Apps need a public HTTPS URL; `/dev` and dev endpoints stay loopback-only) |
| 4   | **P1-2 Watch**: daily ingest of both lists into SQLite; Guard link check uses them; channel post + glasses line on a new pattern                                                                                              | `packages/adapters/src/feeds.ts`, `apps/server/src/engines/watch.ts`         | parser tests on trimmed real fixtures                                | create a channel, add the bot as admin, put its id in `.env`                                         |
| 5   | **P1-3 Shield**: on `chat_member` join, compare name/username with `getChatAdministrators` (confusables + Levenshtein ≤ 2) → admin notice with one-tap ban                                                                    | `apps/server/src/engines/shield.ts`                                          | lookalike cases                                                      | a test group with the bot as admin; second account renamed as a lookalike                            |
| 6   | **P1-5 Meet**: Foundry tUSDT (6 decimals) on chainId 97; block-scan watcher; confirmations; sender check; `MEET` screen                                                                                                       | `contracts/`, `packages/adapters/src/bsc.ts`, `engines/meet.ts`              | decoder + state tests                                                | fresh testnet-only deployer key in `.env`; faucet tBNB                                               |

Gate 2: the full demo script (CLAUDE.md §10) runs end to end; `pnpm test` green.

**P1-1 Mini App — live 2026-11-28:** `https://app.glayr.xyz` (Namecheap A record → Beam VPS; Caddy block with Let's
Encrypt cert, `/dev` refused; SSH reverse tunnel `scripts/dev/tunnel.sh` to the server on the dev machine). Maris sent
`/setup`, opened the Mini App in Telegram, saw the four steps (pairing ✓) and saved an SOS word: real initData accepted,
`CODE_WORD_SET` in the audit log. Not built: Guard filter switches (all Guard checks stay on). Not yet timed: the
"< 2 minutes for a fresh user" DoD.
