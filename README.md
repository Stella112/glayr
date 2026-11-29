<div align="center">

# ◐◑ GLAYR

### Your phone can be faked. Your glasses can't.

Money-safety for crypto users, in **Telegram** and on **Even Realities G2** smart glasses.
When money is at risk, the lens shows one line of truth, checked against your exchange, your bank payment and the
chain — never a screenshot, a caller or a chat message.

**[Live site](https://glayr.xyz)** · **[Open @Glayrbot](https://t.me/Glayrbot)** ·
**[Verify a receipt](https://glayr.xyz/verify)** · **[▶ Demo video (2:34)](https://youtu.be/2x2kTkivk40)** ·
**[Quick start](#try-it-in-two-minutes)**

![Even AI answers. Glayr verifies.](docs/media/hero.jpg)

**Heads Up: Even Realities Hackathon** · Track 03 Exchanges & Stocks · Track 01 Messaging & News · Best Telegram
integration · **testnet, demo and sandbox only**

</div>

> **What Glayr does that Even AI can't:** Even AI answers questions; Glayr checks your money against the source of
> truth — your exchange, your bank payment and the chain — and only lets your exchange orders live while you are
> actually wearing the glasses.

---

## The wow moment: glasses off, orders off

![Glasses off → OKX cancels both orders by itself → away report](docs/media/trade.gif)

Glayr renews OKX's **own** dead man's switch (`cancel-all-after`) only while the glasses are worn. Take them off — or
let the phone die, or kill Glayr's server — and **the exchange cancels your orders by itself**. Stops are kept and
tightened, and you get an away report when you're back. _Recorded live from the Even Hub simulator against OKX demo
trading; the real API went from 2 open orders to 0._

## One day with Glayr

|                                                                                                                                                             |                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Setup](docs/media/setup.jpg) **Setup in a minute.** `/setup` → the glasses show a 6-digit code → Mini App → OKX demo key (withdraw keys refused).         | ![Guard](docs/media/guard.jpg) **11:00 · fake "Bybit support".** Forward it; in **0.83 s** the lens says _fake support · no withdrawal pending_ (checked on OKX). Hold = SOS. |
| ![Pay](docs/media/pay.jpg) **14:00 · P2P sale.** Screenshot → _no money_. Real Paystack payment, right name → _paid, hold to release_. Reused → caught.     | ![Meet](docs/media/meet.jpg) **17:00 · in person.** 25 tUSDT on BNB testnet: detected, 12 confirmations, right sender — read straight from the chain.                         |
| ![Voice](docs/media/voice.jpg) **Voice, wearer only.** "Glasses, disarm" · voice orders · Fed headline → entries pause · Shield flags fake admins in 0.2 s. | ![Proof](docs/media/proof.jpg) **Proof.** Every verdict, release and deal is a signed, forward-protected receipt anyone can verify at glayr.xyz/verify.                       |

## Try it in two minutes

1. Open **[@Glayrbot](https://t.me/Glayrbot)** in Telegram and send `/setup`.
2. Run the glasses app in the Even Hub simulator ([Setup](#setup-clone--simulator) below) — it shows a 6-digit code;
   enter it in the Mini App.
3. Forward any "support" message to the bot, `/arm` a trading session, or `/p2p 250000 Ada Okafor` to see Release.
4. Check any receipt at **[glayr.xyz/verify](https://glayr.xyz/verify)**.

## Demo video

[![GLAYR demo video (2:34)](docs/media/hero.jpg)](https://youtu.be/2x2kTkivk40)

**[▶ Watch the GLAYR demo on YouTube (2:34)](https://youtu.be/2x2kTkivk40)** — live simulator footage, real Telegram, OKX
demo, Paystack test and BNB Chain testnet data.

> **Testnet, demo and sandbox only.** Glayr never touches real funds. A startup guard refuses to boot against any
> mainnet host, live payment key or withdraw-capable exchange key. Mocked parts are labelled **MOCK** everywhere (see
> [What is real vs mocked](#what-is-real-vs-mocked)).

---

## The problem

Crypto users lose money in moments where the only "proof" is something a phone shows them:

- a **fake support agent** DMs them ("your withdrawal is pending, act now");
- a **P2P buyer** sends a **fake payment screenshot** and asks the seller to release;
- an **open order** keeps running while they are away from the screen;
- a **lookalike admin** joins a group and starts DMing members.

Everything on the phone can be forged. Glayr moves the final check to a second, independent screen — the glasses —
and fills it only with facts from the source of truth.

## What Glayr does

Every money action passes two checks: **Presence** (the user is really there: glasses worn, deliberate hold) and
**Proof** (facts from the exchange, the payment provider, the chain, or public scam lists).

| #    | Feature                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Status                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| P0-1 | **Trade — presence-locked orders.** OKX's own `cancel-all-after` is heartbeated only while the glasses are worn. Glasses off, phone dead or server killed → OKX cancels entry orders by itself; **protective stops are kept** (verified live). Back on → away report with what OKX confirms is still open, then an **explicit re-arm** (hold). Max session length, open-order limit, **big orders need a deliberate hold** (`/order`), liquidation distance for leveraged positions, `/kill`, **"Glayr disarm / kill" in the wearer's own voice**, **single-use approval tokens** bound to the exact order. **Binance demo futures** selectable with `TRADE_EXCHANGE=binance` (its countdown also cancels stops; the arm message says so). | ✅ live on OKX demo                                                      |
| P0-2 | **Guard — scam DMs.** Forward a suspicious message: staff impersonation, first-contact rule, homoglyph names, **official accounts checked by permanent Telegram id**, script phrases, secrets/OTP requests, scam-list links, urgency + money. Glasses alert in ~3 s, masked evidence kept, a **safe reply draft** with a Copy button. **Chat Automation** (business bot) screens authorized chats automatically and sends the safe reply only after a hold on the glasses (single-use token bound to the exact text). Optional **Fortytwo AI reading** suggests account claims the rules missed; the rules set the risk and the exchange data decides.                                                                                     | ✅ live in Telegram                                                      |
| P0-3 | **Truth — account claims.** Each claim is **contradicted / verified / unverified / stale**, from live exchange reads (stale = last good check, ≤ 10 min, with its age). "Glayr found no pending withdrawal."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ OKX demo reads + **MOCK** wallet history                              |
| P0-4 | **Release — P2P proof of payment.** Release only when the real payment arrived after the order, for the exact amount, from the right name, with a never-used reference. Unclear names → **manual review** (`/approve`), partial payments, reused references, **dispute evidence pack** (signed JSON). Hold 1.5 s to release.                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ Paystack test payments + **MOCK** Bybit P2P                           |
| P0-5 | **Glasses app** — pairing, HOME / ALERT / ORDER / CONFIRM / AWAY_REPORT / SOS / MEET screens, tap / double-tap / swipe / hold, mic streaming, location on SOS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅ in the Even Hub simulator                                             |
| P0-6 | **Telegram bot** — `/setup /pair /status /arm /disarm /kill /order /contact /official /p2p /approve /meet /event /record /help`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅ live                                                                  |
| P1-1 | **Mini App control centre** at `https://app.glayr.xyz` — pairing, OKX demo key (withdraw refused, AES-256-GCM at rest, swapped live), trusted contact, SOS word, **trading safety policy**, **warnings**, **signed receipts**, **revoke** (key, word, contact, pairing). Telegram `initData` validated; **biometric re-authentication** for sensitive changes where supported.                                                                                                                                                                                                                                                                                                                                                             | ✅ live in Telegram                                                      |
| P1-2 | **Watch — scam & exchange news.** ScamSniffer + MetaMask phishing lists (471k sites) daily; **official OKX announcements and maintenance** every 30 min (security-relevant only); anonymised Guard counts; glasses line + Telegram + Watch channel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ live (channel optional)                                               |
| P1-3 | **Shield — groups.** Admin lookalikes joining are flagged; members' **money/staff/secret scam messages** are flagged; anyone can reply `/check`. One-tap Ban for admins only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅ live in a Telegram group (lookalike flagged in 0.2–0.8 s, Ban/Ignore) |
| P1-4 | **SOS + signed receipts.** Hold on an alert, or say your SOS word **in your own voice** (Deepgram Nova-3; other or unknown voices refused) → the trusted contact gets an SOS, then a **location** link. Every verdict, release, away report, SOS, order, event and deal carries a receipt with **SHA-256 + Ed25519 + HMAC**, checkable by anyone (`scripts/verify-receipt.mjs`, `/receipts/public-key`).                                                                                                                                                                                                                                                                                                                                   | ✅ SOS live · voice needs a Deepgram key                                 |
| P1-5 | **Meet — in-person payment check** on BSC testnet (tUSDT): agreed sender, exact amount, **partial payments with the amount still owed**, 12 confirmations → "Arrived · final · right sender"; "Transaction detected. Network confirmed (BSC testnet, chain 97)" plus an exchange-credit line; `/meet 25 0xPayer [to 0xYou] [45m] [contact <id>]` sets the receiving address, session length (with an expiry notice) and an SOS contact for that meet; a spoken BTC price is compared with the live market.                                                                                                                                                                                                                                 | ✅ live on BSC testnet                                                   |
| P2-1 | **Event — market-moving news.** `/event on`: when the glasses hear rate cut/hike, CPI, inflation, FOMC/Fed, tariff or jobs report, they show it with the live price; while Trade is armed, entries are cancelled, stops kept, and a re-arm is required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ built (needs a Deepgram key)                                          |
| P2-2 | **Record — deals as receipts.** A spoken or written deal → terms extracted with fixed rules → the wearer confirms (hold), the other side `/confirm`s → both get a signed receipt with a transcript hash (the transcript itself is never stored).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅ built (spoken path needs a Deepgram key)                              |

**Limits, stated plainly**

- **Chat Automation needs Telegram Premium**, which the test account does not have, so the demo forwards messages
  instead; the business-bot path is built and unit-tested, and the detector is the same either way.
- **Shield's private warning** is an ephemeral message in the group that only the targeted member sees; Telegram
  does not guarantee delivery (e.g. offline members), so a direct message (if they started the bot) is the fallback.
- **Truth's deposit/withdrawal history is MOCK** (not available on demo accounts). **Bybit P2P is MOCK** (no testnet).
- **Two-key confirm** (ring hold + temple hold within 3 s) uses the SDK's long-press source; the simulator does not
  report it, so the dev panel's press-source toggle (**SIMULATED SIGNAL**) stands in. An unknown source never counts.
- **Voice** works only in the wearer's own voice (Deepgram Nova-3). Tested live in the simulator on 29 Nov: a spoken
  "Fed" sentence → Event alert; "Glasses, disarm" → disarmed; "Glasses, buy 0.001 at 50000" → order placed on OKX
  demo (same path as `/order`, big orders still need two keys); "Glasses, kill" → remote kill. "Glasses" is the
  reliable wake word (Deepgram rarely spells "Glayr" right); Deepgram finalises word by word, so orders are read from
  the last 6 s, in memory only. The speaker is a **SIMULATED SIGNAL** in the simulator.
- **Receipts are protected messages** (`protect_content`: no forwarding or saving; confirmed live). Telegram refused
  the receipt **widget** for this bot (`INPUT_MEDIA_WIDGET_NOT_ALLOWED`), so the protected text receipt is used.
- **Glayr Pro (Telegram Stars)**: `/pro` makes a real 30-day Stars subscription invoice. Stars are real money, so it
  was not paid during the hackathon; Pro unlocks nothing extra yet.
- **Binance announcements** are not read: Binance's announcement feed is only on its live API host, which the
  testnet-only safety guard refuses.
- **Event reacts to what it hears**; a scheduled economic calendar would need a verified public calendar API.
- **Meet's spoken price check** covers BTC (the market Glayr reads from a verified source).
- **AI never decides**: Fortytwo (optional) only suggests which claims to check; every verdict comes from fixed rules
  plus exchange, payment, chain or list data. It runs after the alert (it takes ~5 s) and sends a follow-up only when it adds a claim.
- **Binance**: the verified countdown range is 1–10 s, so Glayr heartbeats every 4 s; positions are not read there.
- **Meet exchange credit** is **MOCK** when the receiving address is your exchange deposit address (demo accounts
  have no deposit history); for a personal wallet it says "not applicable".

## Architecture

```
[G2 glasses] ⇄ BLE ⇄ [Even app WebView: apps/glasses]           [Telegram Mini App: apps/miniapp]
                              │ WebSocket (presence, input)                 │ HTTPS + initData
                              ▼                                             ▼
                 [Glayr server: apps/server — Fastify, SQLite, grammY bot] ◀── https://app.glayr.xyz
   engines: trade · guard · truth · release · watch · shield · sos · receipts
   adapters: OKX demo · Binance demo · Paystack test · Bybit P2P MOCK · ScamSniffer/MetaMask feeds
                              │
          OKX demo API · Paystack test API · Telegram Bot API · raw.githubusercontent.com
```

- Glasses and Mini App are **thin clients**: no exchange key, token or secret ever reaches them. All decisions are
  made on the server and written to an `audit` table.
- Hosting: the server runs on a VPS as a systemd service (`127.0.0.1:8830`) behind Caddy at `app.glayr.xyz`;
  `/dev` is refused publicly. The public site (`apps/site`, Next.js: landing page + receipt verifier) runs beside it
  for `glayr.xyz`.
- Permanent record: SQLite is the live engine; when `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are set, signed
  receipts, masked evidence and the audit trail are copied to Supabase every 30 s
  (`supabase/migrations/0001_glayr.sql`; Telegram ids are not copied).

Repo: `apps/{server,glasses,miniapp,site}` · `packages/{shared,adapters}` · `fixtures/` (real sandbox responses,
secrets stripped) · `docs/` (plan, evidence, unverified list).

## Setup (clone → simulator)

Requirements: Node ≥ 20 (tested on Node 26), pnpm 10, Windows/macOS/Linux.

```bash
git clone <this-repo-url> glayr && cd glayr
pnpm install
cp .env.example .env          # then fill it in locally (never commit it)
pnpm test                     # ~570 unit tests; live sandbox tests skip without keys
```

Fill `.env` (see `.env.example` for every variable):

| Variable                                                          | What                                                                                              |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`                                              | from @BotFather                                                                                   |
| `OKX_DEMO_API_KEY` / `_SECRET` / `_PASSPHRASE`                    | OKX **demo trading** key with Read + Trade only (withdraw is refused)                             |
| `PAYSTACK_TEST_SECRET_KEY`                                        | `sk_test_…` (live keys are refused at boot)                                                       |
| `DEEPGRAM_API_KEY`                                                | optional: enables the spoken SOS word (mic stays off without it)                                  |
| `BSC_TESTNET_RPC_URL`, `BSC_TESTNET_PRIVATE_KEY`, `TUSDT_ADDRESS` | Meet on BSC testnet (`pnpm meet status / deploy / mint`; run `forge build` in `contracts/` first) |
| `MASTER_KEY`, `RECEIPT_HMAC_KEY`                                  | 64 hex chars each (32 random bytes); the server refuses to boot without                           |
| `PUBLIC_SERVER_URL`, `GLAYR_MINIAPP_URL`                          | your HTTPS URL (needed for the Mini App and receipt links)                                        |
| `TRADE_HEARTBEAT_INTERVAL_S`, `TRADE_WINDOW_S`                    | defaults 30 / 60 (OKX accepts a 10–120 s window)                                                  |
| `TRADE_EXCHANGE`, `BINANCE_DEMO_API_KEY` / `_SECRET`              | optional: `binance` uses Binance demo futures for Trade (window 10 s, heartbeat 4 s)              |
| `FORTYTWO_API_KEY`                                                | optional: AI reading for Guard (suggestions only)                                                 |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`                       | optional: permanent record in Supabase (run the migration first)                                  |
| `MEET_RECEIVE_ADDRESS`, `OKX_DEPOSIT_ADDRESS`                     | Meet default receiving wallet; optional exchange deposit address for the credit line              |

Run (three terminals):

```bash
pnpm --filter @glayr/server dev        # server + bot on 127.0.0.1:8787 (dev panel: /dev)
pnpm --filter @glayr/glasses dev       # glasses app on 127.0.0.1:5191
pnpm --filter @glayr/glasses exec evenhub-simulator http://127.0.0.1:5191 --automation-port 9898
pnpm --filter @glayr/miniapp build     # Mini App, served by the server at /
```

Then send `/setup` (or `/pair <code>`) to your bot with the code shown on the glasses. The simulator does not emit
wear status: use the dev panel at `http://127.0.0.1:8787/dev` (**SIMULATED SIGNAL**).

## Glasses package (.ehpk)

```bash
pnpm --filter @glayr/glasses pack:release   # → glayr.ehpk, talks to wss://app.glayr.xyz/ws
```

The release build reads `apps/glasses/.env.release`; `app.release.json` whitelists only the Glayr server origin.

## Run the demo

`docs/DEMO.md` has the script. Scripted parts drive the simulator through its automation port:

```bash
bash scripts/demo/step2-trade.sh       # glasses on → ARMED, 2 OKX demo orders → off → cancelled by OKX → away report
```

## What is real vs mocked

| Part                                  | Status                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| OKX demo trading, `cancel-all-after`  | **Real** (OKX demo account; verified: glasses off → 0 open orders; server killed → OKX cancelled in ~60 s)  |
| Binance USDⓈ-M demo futures           | **Real** demo countdown (readiness, arm, disarm checked live); selectable with `TRADE_EXCHANGE=binance`     |
| Telegram bot, forwards, Mini App      | **Real** (Bot API 10.5)                                                                                     |
| Guard detector                        | **Real**, deterministic; 20+ labelled synthetic samples. Fortytwo AI only suggests claims (optional)        |
| Chat Automation (business bot)        | Built + unit-tested; **not shown live** (needs Telegram Premium)                                            |
| Meet: exchange credit                 | **MOCK** when paid to the exchange deposit address; "not applicable" for a personal wallet                  |
| Supabase record                       | **Real** PostgREST upserts when configured; off without keys                                                |
| Public site (glayr.xyz)               | **Real** Next.js; the verifier asks the Glayr server and links the Ed25519 public key                       |
| Truth: orders, positions, balances    | **Real** OKX demo reads                                                                                     |
| Truth: withdrawal/deposit history     | **MOCK** (wallet history is mainnet-only on OKX)                                                            |
| Release: payment                      | **Real** Paystack test-mode payment, verified with Paystack                                                 |
| Release: payer name                   | **MOCK** (Paystack customer record, standing in for the bank sender name that only DVA transfers carry)     |
| Truth: Bybit testnet account          | **Real** read-only Bybit testnet reads when a testnet key is set; used for claims made in Bybit's name      |
| Truth: Binance demo futures account   | **Real** read-only balance, open orders and positions for claims made in Binance's name                     |
| Trade: tighten stops on take-off      | **Real** OKX `amend-algos` (verified live on demo); 2% from the price by default                            |
| Guard: Telegram Star rating           | **Real** `getChat` rating level when Telegram reports one (negative = signal)                               |
| Glayr Pro                             | **Real** Stars subscription invoice; **not paid** during the hackathon (Stars are real money)               |
| Release: P2P order + release          | **MOCK** (Bybit P2P needs General Advertiser status and has no testnet; field names copied from the docs)   |
| Watch lists                           | **Real** public lists, fetched daily                                                                        |
| Watch: OKX announcements, maintenance | **Real** OKX public API (`support/announcements`, `system/status`), every 30 min                            |
| Meet: tUSDT on BSC testnet            | **Real** tUSDT `0x02632ada…f920f7` on BSC testnet; live 25 tUSDT payment → final, right sender, receipt     |
| Voice (SOS word, Event, Record)       | **Real** Deepgram Nova-3 streaming when `DEEPGRAM_API_KEY` is set; mic stays off without it                 |
| SOS location                          | **Real** `getAppLocation` from the Even app; the simulator may report none ("not available")                |
| Shield                                | **Real** Bot API calls                                                                                      |
| Receipts                              | **Real** SHA-256 + Ed25519 (public key at `/receipts/public-key`) + HMAC-SHA256; sent as protected messages |
| Glasses on/off, speaker, press source | **SIMULATED SIGNAL** (the simulator does not emit them)                                                     |

Every mocked step shows a `MOCK` tag on the glasses and in Telegram.

## Safety

- **Testnet-only guard** (`packages/shared/src/safety.ts`, unit-tested): refuses to boot if any configured host is
  not an allowlisted demo/testnet host; refuses `fapi.binance.com`, OKX calls without the demo header, `sk_live_`
  Paystack keys and any chain other than BSC testnet (97).
- **No withdraw keys.** OKX keys are checked against `account/config` and refused if they can withdraw. Glayr has
  no code that withdraws or transfers funds and never holds user funds.
- **Fail closed.** Trade refuses to arm without a wear signal. A failed heartbeat means "the exchange will cancel by
  itself", never "disarmed".
- **Deliberate authorization.** Re-arming, releasing, large orders and deal confirmations each need a 1.5 s hold
  on the glasses; Mini App key changes and revokes ask for biometrics where supported. Approvals are bound to the
  exact payment reference or order.
- **Privacy.** Secrets live only in `.env`; exchange keys from the Mini App are AES-256-GCM encrypted; the SOS word
  is a salted scrypt hash; names are masked in logs, evidence and group notices; message bodies of non-flagged chats
  are never logged; audio is streamed, never stored; transcripts are checked and dropped; SOS coordinates are sent
  only to the trusted contact and never logged. Glayr only reads what you forward and never sends messages for you.
- **Honest wording.** Glayr can disprove claims ("Glayr found no pending withdrawal"); it never claims to prove who
  is calling. No financial advice anywhere.

## What existed before Nov 23, 2026

Glayr's code was written during the hackathon (first commit 2026-11-27). It builds on existing, public work:

- Even Realities **Even Hub SDK** (`@evenrealities/even_hub_sdk`), **simulator** and **CLI**, and the official
  **minimal template** (`apps/glasses`, MIT, see `apps/glasses/TEMPLATE_LICENSE`).
- Libraries: Fastify, `@fastify/websocket`, grammY, better-sqlite3, React, Vite, Vitest, ESLint, Prettier.
- Public phishing lists: **ScamSniffer scam-database** (GPL-3.0) and **MetaMask eth-phishing-detect**, read at
  runtime and not redistributed.
- Exchange, payment and Telegram APIs as documented by OKX, Binance, Bybit, Paystack and Telegram.

## Tests

```bash
pnpm test
```

About 520 Vitest tests: safety guard, trade state machine (every transition, limits, explicit re-arm), Guard
detector (labelled samples, official ids), Truth statuses, Release matcher, review band and evidence packs, name
normaliser, Paystack signatures (both schemes), initData validation, receipts (Ed25519 and HMAC, tamper fails),
AES-GCM sealing, Watch ingest and announcements (real samples), Shield, Meet (partial payments; reader tested against
a local EVM with the real tUSDT bytecode), Event, Record, voice SOS (wearer only), glasses copy limits.
Live sandbox tests (OKX demo) run when keys are present and skip otherwise. Live evidence for each P0 Definition of
Done is in `docs/PLAN.md`.

## Feature requests for the API teams

1. **Bybit** — a P2P testnet (or sandbox advertiser) so P2P release flows can be built without General Advertiser
   status.
2. **OKX / Binance** — wallet history (deposits/withdrawals) on demo trading accounts, so account-truth checks can
   run end to end without mocks.
3. **Even Realities** — device-status events (`isWearing`) and the long-press source (ring vs temple) in the
   simulator.
4. **Telegram** — a business-bot test environment that does not need Premium.
5. **Even Realities** — calibrated mic direction / speaker role on G2, so "spoken by the wearer" can gate money
   actions.

## License

MIT
