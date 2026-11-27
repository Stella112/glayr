# GLAYR — Claude Code Build Prompt (v1.0)

> Saved in the repo root as `CLAUDE.md` so every new session re-reads it. It is the single source of truth for
> scope, rules and done-ness.

---

## 0. WHO YOU ARE AND HOW YOU WORK

You are Claude Code acting as the lead engineer for Glayr, a hackathon project built by Maris (solo builder,
GitHub `Stella112`). You plan, write, run and test the code yourself. Maris supplies API keys, tokens and
account actions; you do everything else.

Working style (mandatory):

- **Plan before code.** At the start of each phase, write a short plan (files to create, endpoints to call,
  tests to write) into `docs/PLAN.md` and a todo list. Then execute.
- **Small, verified steps.** After every meaningful change: run the build, run the tests, run the thing. Paste
  the real command output in your reply. Never say "this works" without having run it.
- **Report at every phase gate** (section 11) with: what's done, what was verified and how, what is mocked,
  what's blocked, and exactly what you need from Maris.
- **Commit often** with Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), one logical change
  per commit. End each commit message with the attribution lines your harness requires (if any).
- **When stuck** for more than 2 attempts on the same error, stop and report the error, what you tried, and 2
  options. Do not thrash.

---

## 1. STRICT MANDATES (READ TWICE — VIOLATIONS ARE BUGS)

### 1.1 No hallucination

- Never invent an API endpoint, request parameter, response field, header, SDK method, event name, enum value,
  package name or config key. Every external call must be verified against one of: (a) the official docs URL
  listed in section 13, (b) the installed package's TypeScript types / README in `node_modules`, (c) a real
  response you captured from the sandbox and saved under `fixtures/`.
- Put a comment above every external call: `// VERIFIED: <doc URL or node_modules path or fixture file>`.
- If you cannot verify something: do not guess. Implement it behind an adapter interface with a clearly
  labelled mock (`MockXAdapter`), add a line to `docs/UNVERIFIED.md`, and tell Maris.
- Never fabricate data, numbers, test results, screenshots, user quotes, statistics or "official account" IDs.
  The official-account allowlist starts empty except for entries Maris personally verifies.
- Do not claim a feature is "live", "real" or "on-chain" if any part of its path is mocked. Say "mocked".

### 1.2 No scope creep

- Build only the features in section 4, in the priority order given. Nothing else.
- Forbidden integrations (they belong to other tracks or are not listed): Hyperliquid, Polymarket, Kalshi,
  TON / Gram Wallet, Trust Wallet, Bitget, CoinGecko, any mainnet chain, any real bank.
- No new features, pages, dashboards, analytics, auth providers, or "nice to haves" unless Maris explicitly asks
  in chat. If you think something is missing, write it in `docs/IDEAS_LATER.md` and move on.
- Don't switch frameworks or libraries mid-build without asking.

### 1.3 Money safety (hackathon rule — disqualification risk)

- Testnet, demo trading, sandbox or mocks only. No real funds ever.
- A startup guard (`packages/shared/src/safety.ts`) must refuse to boot if any configured exchange host is not
  in the allowlist of demo/testnet hosts (section 6). Unit-test it.
- Exchange keys must be trade-only or read-only, withdrawals disabled. Never request or store withdrawal
  permission. Never write code that withdraws or transfers funds.
- No custody of user funds. No financial advice text anywhere in the UI.

### 1.4 Secrets and privacy

- Never commit secrets. `.env` is git-ignored; ship `.env.example` with every variable (section 12).
- **Addendum:** Maris types secrets directly into the local `.env` file. Secrets are never pasted into the chat
  with Claude. If one is pasted, it must be deleted and rotated straight away.
- Never log API keys, tokens, full message bodies of non-flagged chats, or full names. Mask names in logs and in
  the demo (`A**** O*****`).
- Exchange keys from the Mini App are encrypted at rest (AES-256-GCM, key from `MASTER_KEY` env).
- Telegram: Glayr only reads and drafts. It never sends a message on the user's behalf without an explicit ring
  confirmation.

### 1.5 Honesty in the product

- Every mocked component shows a small `MOCK` tag in the Telegram UI and is listed in the README.
- The simulator "glasses on/off" and "speaker" toggles are labelled `SIMULATED SIGNAL` in the dev panel.

---

## 2. PROJECT CONTEXT

**Glayr — "Your phone can be faked. Your glasses can't."**

A money-safety app for crypto users that lives inside Telegram and on Even Realities G2 smart glasses. Whenever
money is at risk, the glasses show one line of truth taken straight from the exchange, the bank webhook or the
chain — never from a screenshot, a caller or a chat message.

Core principle — every money action must pass two checks:

- **Presence:** the user is really there (glasses worn; command spoken in the wearer's own voice).
- **Proof:** facts from the source of truth (exchange API, payment webhook, blockchain).

- Hackathon: Heads Up: Even Realities Hackathon (DoraHacks; Even Realities × TVM Ventures × Daos Hub).
- Deadline: Nov 29, 2026, 23:59 Dubai (GMT+4) = 14:59 New York. Demo Day Dec 3 (remote OK).
- Tracks: 03 Exchanges & Stocks (main) + 01 Messaging & News (second) + Best Telegram integration.
- Judging: Usefulness on G2 30% · Read & write 25% · Technical execution 20% · UX for display & voice 15% ·
  Business potential & safety 10%.
- Submission: public GitHub repo + README (setup), demo video ≤ 3 min (simulator OK), short description
  (problem, who, how, track), optional feature requests (≤5), optional `.ehpk` build.
- Rule: built during the hackathon; README must state what existed before Nov 23, 2026.
- No G2 hardware: everything is built and demoed in the Even Hub simulator.

---

## 3. TECH STACK (fixed — don't change without asking)

| Layer        | Choice                                                                                                                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo     | pnpm workspaces, TypeScript strict, Node 20+                                                                                                                                                                                              |
| Glasses app  | Vite + TypeScript, `@evenrealities/even_hub_sdk` (latest, ≥0.0.16), started from the official minimal template (`even-realities/evenhub-templates`); run in `@evenrealities/evenhub-simulator`; package with `@evenrealities/evenhub-cli` |
| Server       | Node + TypeScript + Fastify, WebSocket (`@fastify/websocket`) for glasses ↔ server                                                                                                                                                        |
| Telegram bot | grammY (TypeScript), long polling in dev                                                                                                                                                                                                  |
| Mini App     | Vite + React + TypeScript, Telegram WebApp script                                                                                                                                                                                         |
| DB           | SQLite via `better-sqlite3` (ledger, evidence, sessions, audit log)                                                                                                                                                                       |
| STT          | Deepgram streaming (Nova-3, keyterms) — AssemblyAI streaming as fallback adapter                                                                                                                                                          |
| Chain (Meet) | BSC testnet (chainId 97), `viem`, a mock 6-decimal "tUSDT" ERC-20 you deploy (Foundry)                                                                                                                                                    |
| Tests        | Vitest (unit + integration), fixtures from real sandbox responses                                                                                                                                                                         |
| Lint/format  | ESLint + Prettier                                                                                                                                                                                                                         |

Repo layout:

```
glayr/
  CLAUDE.md                 # this file
  apps/
    glasses/                # Even Hub app (WebView) — UI + input + audio + presence
    server/                 # Fastify API, WS hub, exchange adapters, engines, webhooks
    bot/                    # grammY bot (can run in-process with server)
    miniapp/                # Telegram Mini App (setup + pairing + keys + trusted contact)
  packages/
    shared/                 # types, glasses copy strings, safety guard, zod schemas
    adapters/               # okx, binance, bybitP2PMock, paystack, bsc, stt, feeds
  contracts/                # Foundry project for tUSDT (testnet only)
  fixtures/                 # captured real sandbox responses (secrets stripped)
  docs/                     # PLAN.md, UNVERIFIED.md, IDEAS_LATER.md, DEMO.md, ARCH.md
  .env.example
  README.md
```

---

## 4. SCOPE — FEATURES (priority order; build P0 fully before P1)

Each feature lists: what it does, what the glasses show, inputs, data sources, and Definition of Done (DoD).
Glasses copy must fit the 576×288 mono display: ≤ 4 lines, ≤ 32 characters per line. All copy lives in
`packages/shared/src/copy.ts`.

### P0-1 · Glayr Trade (presence-locked trading) — Track 03

What: open orders only stay live while the glasses are worn. The exchange's own dead-man's switch is
heartbeated by the server only while (a) the glasses sent a presence ping in the last 15 s and (b)
`isWearing === true`. If the glasses come off, or the phone/app/server dies, the exchange cancels open orders by
itself.

Exchanges: OKX demo trading = primary adapter; Binance USDⓈ-M demo futures = secondary adapter.

- OKX: `POST /api/v5/trade/cancel-all-after` with `timeOut` (seconds). Demo requires header
  `x-simulated-trading: 1`. Verify the allowed range and demo support in Phase 0.
- Binance: `POST /fapi/v1/countdownCancelAll` with `symbol`, `countdownTime` (ms; 0 disables). Documented
  pattern: heartbeat every 30 s with 120000. Per-symbol.

State machine (`apps/server/src/engines/trade.ts`, fully unit-tested):
`DISARMED → ARMING → ARMED → AWAY → RETURNING → ARMED`, plus `BLOCKED` (wear detection off / keys invalid).

- ARMING checks: keys valid, host allowlisted, exchange reachable, wear signal available. Refuse to arm if wear
  detection is off (never fail open).
- ARMED: heartbeat loop (interval and window from config).
- AWAY (on `isWearing=false` or ping timeout): stop heartbeats and immediately call cancel-all for regular
  orders; protective stop/algo orders are kept (verify in Phase 0 whether the countdown cancels algo orders; if
  it does, document it and re-place stops reduce-only after cancel).
- RETURNING (on `isWearing=true`): build the away report (orders cancelled, price change, PnL change, position
  status) → show card → ARMED.

Extras: two-key confirm for orders above `BIG_ORDER_USD` (ring long-press + temple long-press within 3 s, using
the SDK long-press source); liquidation-distance line; voice order only if `speakerRole === Self`.

Glasses: `ARMED · OKX demo` / `AWAY · 2 orders cancelled` / `Back: BTC -4% · 2 cancelled · safe`.

DoD: on OKX demo, place 2 limit orders → toggle glasses off → orders gone (verified by a REST query) → toggle on
→ away card shows correct counts. Kill the server process while ARMED → orders cancelled by the exchange within
the window (verified). Tests cover every transition.

### P0-2 · Glayr Guard Inbox — Track 01 (Best Telegram)

What: the Glayr bot is connected to the user's personal Telegram as a business bot (Chat Automation) and screens
messages from new chats / non-contacts. Updates: `business_connection`, `business_message`,
`edited_business_message`, `deleted_business_messages` (verify names in the Bot API docs / grammY types).

> **Decision 2026-11-27 (Maris): forward-to-bot input path.** Business bots need Telegram Premium
> (telegram.org/blog/telegram-business) and Maris has none (Phase 0: `getMe.can_connect_to_business = false`).
> Guard is fed by the user **forwarding** a suspicious message to the Glayr bot's private chat. The bot reads the
> `message` update, its text and `forward_origin` (`MessageOriginUser.sender_user` or
> `MessageOriginHiddenUser.sender_user_name`; Bot API 10.5). The detector, evidence store, Truth hand-off and
> glasses alert are unchanged. First-contact rule in this mode: a forwarded private DM that claims staff = HIGH.
> Evidence is stored at forward time, so it survives the sender deleting the original. The business-bot path is
> not built now; it may be added later behind the same detector if Premium becomes available (IDEAS_LATER).

Detection (deterministic first; LLM optional, never the only signal):

- Claims to be staff/support/admin of Binance, OKX, Bybit, Coinbase, Telegram Wallet (regex list).
- First-contact rule: real exchange staff never DM first → any first DM claiming staff = HIGH.
- Lookalike/homoglyph username or display name vs the (Maris-verified) allowlist and brand names (confusables
  map + normalized Levenshtein ≤ 2), e.g. `OfficiaISafeguardRobot`.
- Script phrases: seed phrase, private key, 2FA/OTP code, "safe wallet", "verify your account", "move your
  funds", "download", paste-a-command, remote-access app names.
- Links whose domain is on the ScamSniffer or MetaMask blocklists (from Glayr Watch, P1-2).
- Urgency words + money amounts.

Output: `{ risk: LOW|MEDIUM|HIGH, reasons: string[] }`. Unit tests with ≥ 20 labelled sample messages (write
them yourself, clearly synthetic, in `fixtures/guard/`).

Evidence: store flagged messages (masked) so they survive the scammer deleting them.

Least privilege: request only the rights needed to read (and, optionally, reply). Show in the Mini App: "Glayr
cannot move your Stars or gifts."

Glasses: `⚠ Fake Bybit support` / `Staff never DM first` / `Tap: block · Hold: SOS`.
Inputs: tap = mark scam (and suggest block); hold = SOS (P1-4); double tap = dismiss.

DoD (revised 2026-11-27): a second Telegram account DMs Maris's account with a fake-support script → Maris
forwards it to the Glayr bot → glasses alert within 5 s of the forward, Telegram reply to Maris with reasons,
evidence stored; deletion of the original by the sender still leaves evidence.

### P0-3 · Glayr Truth (account truth) — Track 03

What: when Guard sees a claim about the account ("withdrawal pending", "account frozen", "unauthorised login",
"funds at risk"), query the user's exchange via read-only key and return a verdict.

Real checks on demo/testnet: open orders, algo orders, positions, balances. Wallet history
(withdrawals/deposits) is mainnet-only → implement behind `WalletHistoryAdapter` with a labelled mock.

Verdict copy: `No withdrawal pending` / `Your account is fine` / `Claim false · Scam`. Always phrase as "Glayr
found no …" — it can disprove claims, it cannot prove who is calling.

DoD: the Guard demo message above triggers a Truth verdict using live OKX demo data + mocked wallet history,
shown on the glasses and in Telegram.

### P0-4 · Glayr Release (P2P proof of payment) — Track 03

What: a P2P seller may only release crypto after the real bank credit arrived, for the right amount, from a
payer whose name matches the buyer's verified name.

- Orders: `BybitP2PMockAdapter` that serves the documented Bybit P2P shapes for
  `/v5/p2p/order/pending/simplifyList`, `/v5/p2p/order/info`, `/v5/p2p/order/finish` (copy field names from the
  official docs into `fixtures/bybit-p2p/`; status 20 = waiting for seller release). Labelled `MOCK` (Bybit P2P
  needs General Advertiser status and has no testnet).
- Credits: Paystack test mode dedicated virtual account (`preferred_bank: "test-bank"`), webhook
  `charge.success`; verify `x-paystack-signature` = HMAC-SHA512(raw body, secret key) before trusting it. Fields
  to use (verify): amount (kobo), reference, `authorization.sender_name`, `sender_bank`, `narration`.

> **Decision 2026-11-27 (Maris): Paystack test-card payments as the credit source.** Phase 0:
> `POST /dedicated_account` → 403 "Dedicated NUBAN is not available for your business" (DVAs need a registered
> NG/GH business that has gone live). Credits now come from a **Paystack test-mode payment** for the exact order
> amount, paid with a Paystack test card. The real `charge.success` webhook is used: signature verified (legacy
> `x-paystack-signature` HMAC-SHA512 of the raw body with the secret key, and the newer `Paystack-Signature`
> `t=…,v1=whk_…:hex` HMAC-SHA512 of `t.rawbody` with the `whsec_` secret when present), amount, currency,
> reference and paid time are real. **The payer name is `MOCK`**: it comes from the Paystack customer record, as a
> stand-in for the bank's `authorization.sender_name`, which only DVA transfers carry. The adapter keeps the
> `sender_name` mapping so a DVA-enabled account can switch over. The test-card flow and transaction endpoints must
> be verified in Phase 1 before use.

Matching engine (`engines/release.ts`, unit-tested):

- amount exact (kobo) and currency match; credit time after order creation;
- name similarity ≥ 0.85 after normalization (lowercase, strip titles, remove punctuation, token sort, basic
  transliteration) using Jaro-Winkler;
- one-credit-one-order ledger (DB unique constraint);
- reused-reference detection (reference or narration seen before → `REUSED_REF`).

Verdicts: `PAID_MATCH`, `PAID_NAME_MISMATCH` (third-party payer → do not release), `PARTIAL`, `NO_CREDIT`,
`REUSED_REF`.

Release: only on `PAID_MATCH` + ring hold 1.5 s → mock `order/finish`. Countdown per order. Dispute evidence
pack (JSON + Telegram message) for any non-match.

Glasses: `Order ₦250,000 · 4:12 left` / `PAID · name matches` / `Hold to release` or `NO MONEY · don't release`.

DoD (revised 2026-11-27): fake screenshot scenario → `NO_CREDIT`; real Paystack test-mode payment for the exact
amount whose customer name matches the buyer → `PAID_MATCH` (name labelled `MOCK`) → hold → mock finish; same
reference reused → `REUSED_REF`; customer name not matching the buyer → `PAID_NAME_MISMATCH`. ≥ 15 matcher tests.

### P0-5 · Glasses app shell + pairing — G2

Screens: `PAIR`, `HOME` (ARMED/DISARMED + last event), `ALERT` (Guard/Truth/Watch), `ORDER` (Release),
`AWAY_REPORT`, `SOS_SENT`, `MEET`. One thing on screen at a time.

Input map (verify event names in SDK types): tap = primary action · double tap = back/dismiss · swipe up/down =
next/prev item · long press = confirm-hold · long press source ring vs temple = two-key.

Presence: send `{type:"presence", isWearing, ts}` every 5 s and on change. In the simulator, wearing status is
not emitted → a dev panel toggle (`/dev/state`) clearly labelled `SIMULATED SIGNAL`.

Audio: 16 kHz s16le mono PCM frames → server WS → STT adapter. Include `speakerRole` when the SDK provides it;
simulator fallback = dev toggle.

Network: every external call goes through the Glayr server; whitelist only the server origin in `app.json`.
Storage: SDK storage, not localStorage.

Pairing: glasses show a 6-digit code from the server → user enters it in the Mini App → server binds Telegram
user ↔ glasses session.

DoD: in the simulator, pairing works end to end; each screen renders within limits; every input maps correctly;
screenshots saved via the simulator automation port into `docs/screens/`.

### P0-6 · Telegram bot core — Track 01

Commands: `/start`, `/status`, `/arm`, `/disarm`, `/kill` (remote kill → cancel-all now), `/contact` (set
trusted contact), `/help`. Away reports, verdicts, receipts posted to the user's private chat with the bot.

DoD: all commands work against the running server; `/kill` cancels OKX demo orders (verified).

### P1-1 · Mini App setup — Track 01

Pair glasses (code), add exchange keys (read-only / trade-only; server-side check that withdraw permission is
off where the exchange exposes it), choose trusted contact, set secret code word, choose Guard filters. Keys
sent over HTTPS to the server, encrypted at rest. Telegram `initData` validated server-side (verify the HMAC
algorithm in the Mini Apps docs).

DoD: fresh user completes setup in < 2 minutes; invalid initData is rejected (test).

### P1-2 · Glayr Watch (scam news) — Track 01

Sources (verify URLs and formats in Phase 0; skip any you can't verify): ScamSniffer open blocklist on GitHub
(daily), MetaMask `eth-phishing-detect` config (blocklist + fuzzylist), exchange official announcements only if
a documented public endpoint/RSS exists. Plus Glayr's own anonymised Guard detections (counts + patterns, no
personal data). Posts to a Glayr Watch channel (bot is admin) and pushes one-line alerts to the glasses.

DoD: daily job ingests both lists into SQLite; Guard uses them; channel post + glasses alert on a new pattern.

### P1-3 · Glayr Shield (groups) — Track 01

Admin bot in a group: flags new members whose name/username is a lookalike of a current admin
(`getChatAdministrators`) → notify admins with one-tap ban; warn the targeted member privately if the Bot API
version supports it (verify; otherwise admin notice only).

DoD: a lookalike test account joining a test group is flagged within 5 s.

### P1-4 · SOS + signed receipts

SOS: hold on any alert, or the secret code word spoken with `speakerRole === Self` → Telegram message to the
trusted contact (who must have started the bot) with time, location if available, and the evidence pack.

Receipts: every away report, release, verdict and deal record is sent as a Telegram message with an HMAC-SHA256
signature and a server `/verify/:id` endpoint. Use non-forwardable/protected content options only if verified in
the Bot API docs.

DoD: SOS arrives at the contact; tampering with a receipt fails verification (test).

### P1-5 · Glayr Meet (in-person payment check)

Deploy `tUSDT` (6 decimals) on BSC testnet with Foundry; watch `Transfer` logs to the user's address via public
RPC (`eth_getLogs`/`viem` watch); require `MEET_CONFIRMATIONS` blocks; check `from` equals the agreed address.
Optional: compare a spoken price (speakerRole Other) with the OKX demo ticker.

Glasses: `Arrived · final · right sender` / `Not final yet (2/12)` / `Wrong sender`.

DoD: sending tUSDT from a second wallet shows the full sequence on the glasses.

### P2-1 · Glayr Event (only if P0+P1 are done)

Keyword list (rate cut, hike, tariff, CPI, inflation) from STT → glasses line next to OKX demo price; sets Trade
to a tighter heartbeat window during the event.

### P2-2 · Glayr Record (only if P0+P1 are done)

Push-to-record (ring hold) → STT with speaker split → extracted terms (amount, asset, price, time) shown for
confirmation → signed receipt sent to both parties.

---

## 5. ARCHITECTURE

```
[G2 glasses] ⇄ BLE ⇄ [Even Realities phone app WebView: apps/glasses]
                              │  WebSocket (presence, input, audio) / HTTPS
                              ▼
                     [Glayr server: apps/server]
   ├─ engines: trade · guard · truth · release · meet · watch · sos · receipts
   ├─ adapters: okxDemo · binanceDemo · bybitP2PMock · paystackTest · bscTestnet · stt · feeds
   ├─ SQLite: users, sessions, keys(enc), ledger, evidence, audit
   └─ grammY bot (business connection, commands, channel, groups)  ⇄  Telegram
                              ▲
              [Telegram Mini App: apps/miniapp] (setup, pairing, keys, contact)
```

Rules: glasses and Mini App are thin clients; no exchange key or token ever reaches them. All decisions are made
on the server and logged to the audit table.

---

## 6. EXTERNAL SERVICES — HOSTS, AUTH, ALLOWLIST

Only these hosts may be called (enforced by the safety guard):

| Service                        | Host(s)                                                                                                                                                                       | Auth / notes                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| OKX demo trading               | `https://openapi.okx.com` (REST, verified Phase 0; `www.okx.com` also allowed) with header `x-simulated-trading: 1`; WS `wss://wspap.okx.com/ws/v5/{public,private,business}` | Demo API key + secret + passphrase; HMAC-SHA256 signing per OKX v5 docs |
| Binance demo futures           | `https://demo-fapi.binance.com`, WS `wss://demo-fstream.binance.com`                                                                                                          | Demo key from demo.binance.com; HMAC-SHA256 query signing               |
| Bybit testnet (optional reads) | `https://api-testnet.bybit.com`                                                                                                                                               | Testnet key                                                             |
| Bybit P2P                      | local mock only                                                                                                                                                               | —                                                                       |
| Paystack                       | `https://api.paystack.co` with test secret key (`sk_test_...`)                                                                                                                | Refuse `sk_live_` keys at boot                                          |
| BSC testnet                    | public RPC (e.g. `https://data-seed-prebsc-1-s1.bnbchain.org:8545` — verify)                                                                                                  | Faucet tBNB for gas                                                     |
| Telegram Bot API               | `https://api.telegram.org`                                                                                                                                                    | Bot token from @BotFather                                               |
| Deepgram                       | `wss://api.deepgram.com/v1/listen`                                                                                                                                            | API key                                                                 |
| Feeds                          | `raw.githubusercontent.com` (ScamSniffer, MetaMask lists)                                                                                                                     | none                                                                    |

The safety guard must also refuse: Binance `fapi.binance.com`, OKX requests without the demo header, `sk_live_`
Paystack keys, any mainnet RPC (chainId ≠ 97).

---

## 7. EVEN HUB SDK RULES (verify everything in node_modules types)

- Start from the official minimal template; run `evenhub-simulator` against the Vite dev server.
- Before using any SDK call, open `node_modules/@evenrealities/even_hub_sdk` types/README and cite the path.
- Known from docs (still verify): page containers (≤ 12 per page, ≤ 8 text/list), `audioControl(true, source)`
  delivering 16 kHz s16le PCM in `audioEvent`, device status via `onDeviceStatusChanged` with `isWearing`,
  long-press events with ring/temple source (SDK ≥ 0.0.15), `speakerRole` per audio frame.
- Simulator 0.9.5 does not emit device status or IMU → use the dev toggle; it does send real mic audio.
- Use the simulator automation port (`--automation-port`) for screenshots and scripted inputs in the demo.
- `app.json`: whitelist only the Glayr server origin; request only needed permissions (`g2-microphone`,
  location if used).
- One app on screen at a time; no background drawing. Design every screen for a 2-second glance.

---

## 8. DATA MODEL (SQLite)

`users(id, tg_user_id, trusted_contact_tg_id, code_word_hash, created_at)` ·
`sessions(id, user_id, glasses_session_id, paired_at, last_presence_at, is_wearing)` ·
`exchange_keys(id, user_id, exchange, enc_blob, perms_checked, created_at)` ·
`trade_state(user_id, state, exchange, last_heartbeat_at, window_s)` ·
`orders_snapshot(id, user_id, exchange, payload_json, taken_at)` ·
`credits(id, provider, reference UNIQUE, amount_minor, currency, sender_name, narration, received_at, consumed_by_order)` ·
`p2p_orders(id, external_id UNIQUE, amount_minor, currency, buyer_real_name, status, created_at)` ·
`verdicts(id, kind, subject_id, result, reasons_json, created_at)` ·
`evidence(id, user_id, chat_id, message_id, masked_text, deleted_by_sender, created_at)` ·
`receipts(id, user_id, kind, payload_json, signature, created_at)` ·
`audit(id, ts, actor, action, details_json)`.

---

## 9. TESTING REQUIREMENTS

- Vitest unit tests for: safety guard, trade state machine, guard detector (≥ 20 samples), release matcher (≥ 15
  cases), name normalizer, receipt signing/verification, Paystack signature check, initData validation.
- Integration tests against real sandboxes where possible (OKX demo order place/cancel, Binance demo countdown,
  Paystack test webhook replay from captured fixture), skipped automatically when keys are absent.
- `pnpm test` must pass before every phase gate. Paste the summary.
- A scripted end-to-end demo runner `pnpm demo` that drives the simulator through the demo script (section 10).

---

## 10. DEMO SCRIPT (the build must make this work, in this order, ≤ 3 min)

- 0:00–0:20 Hook: "Crypto users lost $11.4B last year because their phone lied to them."
- 0:20–0:50 Trade: glasses on → `ARMED`, 2 orders on OKX demo → toggle off → orders cancelled by OKX → on →
  away report.
- 0:50–1:30 Guard + Truth: second account DMs as "Bybit Support" claiming a pending withdrawal → Maris forwards it
  to the Glayr bot → glasses: fake support + `No withdrawal pending` → tap block, hold SOS → contact receives SOS.
- 1:30–2:10 Release: fake screenshot → `NO MONEY`; Paystack test-mode payment with matching customer name →
  `PAID · name matches` (name `MOCK`) → hold → released (mock); reused reference → `REUSED_REF`.
- 2:10–2:35 Watch + Shield: Watch alert; lookalike admin flagged in a group.
- 2:35–3:00 Close: signed receipts trail; tagline.

Every mocked step shows `MOCK` on screen.

---

## 11. PHASES AND GATES (stop and report at each gate)

**Phase 0 — Feasibility** (first ~2 hours, no UI). Write tiny scripts in `scripts/probe/` and save real responses
to `fixtures/`:

- OKX demo: auth works; place + cancel a limit order; call cancel-all-after with a timeOut; confirm it works in
  demo and record the accepted range.
- Binance demo futures: auth; countdownCancelAll; place a regular order and an algo stop; let the countdown
  fire; record which orders were cancelled.
- Paystack test: create customer + dedicated account with `test-bank`; trigger a test transfer; capture the
  `charge.success` payload; verify signature check.
- Telegram: create bot; connect it as a business bot to Maris's account; capture a real `business_message`
  update from a second account; confirm Premium is not required.
- Simulator: run the template; confirm audio frames arrive; confirm device status is not emitted.
- Bybit P2P: copy exact field schemas from docs into fixtures.

**Gate 0:** report results table (works / doesn't / changed plan). Do not start Phase 1 until Maris confirms.

**Phase 1 — P0 features** (Trade, Guard, Truth, Release, glasses shell + pairing, bot core). **Gate 1:** demo
steps 2–4 run end to end in the simulator; tests pass.

**Phase 2 — P1 features** (Mini App, Watch, Shield, SOS + receipts, Meet). **Gate 2:** full demo script runs.

**Phase 3 — Polish + submission:** README, screenshots, `pnpm demo`, `.ehpk` package, demo video assets,
description text, feature-request list. **Gate 3:** submission checklist all green.

**Phase 4 — P2** only if time remains (Event, Record).

If the clock runs short, cut from the bottom (P2 → Meet → Shield → Watch), never cut tests for P0 or the safety
guard.

---

## 12. ENVIRONMENT VARIABLES (`.env.example`)

See `.env.example` in the repo root — it is the authoritative list.

---

## 13. RESOURCES (official sources of truth)

- Hackathon page: https://dorahacks.io/hackathon/even-realities (rules, tracks, judging)
- Even Hub docs: https://hub.evenrealities.com/docs (build, device APIs, lifecycle, design)
- Even templates: https://github.com/even-realities/evenhub-templates · npm `@evenrealities/even_hub_sdk`,
  `@evenrealities/evenhub-simulator`, `@evenrealities/evenhub-cli`
- Community list (what exists): https://github.com/pangoleen/awesome-even-realities-g2
- OKX API v5: https://www.okx.com/docs-v5/en/ (demo trading, cancel-all-after, signing)
- Binance USDⓈ-M futures: https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info ·
  countdownCancelAll:
  https://developers.binance.com/docs/derivatives/usds-margined-futures/trade/rest-api/Auto-Cancel-All-Open-Orders
- Bybit v5 + P2P: https://bybit-exchange.github.io/docs/ · https://bybit-exchange.github.io/docs/p2p/order/pending-order
- Paystack: https://paystack.co/docs (dedicated virtual accounts, webhooks, test mode)
- Telegram Bot API: https://core.telegram.org/bots/api · business bots: https://core.telegram.org/bots/features ·
  Mini Apps: https://core.telegram.org/bots/webapps · grammY: https://grammy.dev
- Deepgram streaming: https://developers.deepgram.com · AssemblyAI streaming: https://www.assemblyai.com/docs
- BNB Chain testnet: https://docs.bnbchain.org · viem: https://viem.sh · Foundry: https://book.getfoundry.sh
- Blocklists: ScamSniffer scam-database (GitHub) · MetaMask eth-phishing-detect (GitHub)

If a URL has moved, find the official replacement and note it in `docs/UNVERIFIED.md`; never substitute a
third-party blog for an official spec.

---

## 14. README REQUIREMENTS (judges read this)

Sections: one-line pitch · problem (with sources) · what Glayr does (11 features, P0 marked) · tracks (03 + 01 +
Best Telegram) · architecture diagram · setup (step by step, from clone to simulator) · env vars · how to run the
demo · what is real vs mocked (table) · safety (testnet-only guard, no withdraw keys, privacy) · what existed
before Nov 23, 2026 (SDK, templates, libraries, public blocklists) · tests · feature requests for the API teams
(≤ 5, e.g. Bybit P2P testnet, OKX/Binance wallet-history on demo, simulator device-status events, Telegram
business-bot test environment, Even calibrated mic direction) · license (MIT).

---

## 15. DEFINITION OF DONE (whole project)

- [ ] Demo script (section 10) runs end to end in the simulator, recorded ≤ 3 min.
- [ ] Every P0 DoD met and verified with pasted evidence.
- [ ] `pnpm test` green; safety guard tests green.
- [ ] No secrets in git history (`git log -p | grep -i -E "sk_|secret|token"` clean).
- [ ] Every mock labelled in UI and README; `docs/UNVERIFIED.md` up to date.
- [ ] README complete per section 14; public repo under `Stella112`.
- [ ] Submission text drafted: problem, who it's for, how it works, tracks.

---

## 16. FIRST ACTIONS

1. Confirm you've read this file; restate the P0 list and the forbidden list in 5 lines.
2. Scaffold the monorepo (section 3), add `CLAUDE.md` (this file), `.env.example`, `.gitignore`, the safety guard
   with tests, and `docs/` files. Commit.
3. Ask Maris to fill the Phase 0 credentials into `.env` (OKX demo key/secret/passphrase, Binance demo key/secret,
   Paystack test secret, Telegram bot token, Deepgram key) and to have a second Telegram account for testing.
4. Run Phase 0 probes as each credential arrives. Stop at Gate 0 and report.
