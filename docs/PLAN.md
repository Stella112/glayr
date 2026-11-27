# Glayr — Plan

Deadline: **Sun 29 Nov 2026, 23:59 Dubai (GMT+4) = 19:59 UTC.** Started scaffolding 27 Nov 2026.
That leaves roughly two days, so the cut order in CLAUDE.md §11 is expected to bite: P2 → Meet → Shield →
Watch get dropped first. Tests for P0 and the safety guard are never cut.

## Phase 0 — Feasibility (current)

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

| #   | Result                                                                                                                                                                                                                                                                                                                                                                                             | Changed plan                                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5   | **Works.** Template runs on SDK 0.0.16 / simulator 0.9.5. Audio arrives (100 ms frames, real mic signal). No device status, as expected.                                                                                                                                                                                                                                                           | Glasses dev server on `127.0.0.1:5191` (5173 is taken locally). Dev panel needs three `SIMULATED SIGNAL` toggles: wearing, speaker role, and long-press source (ring vs temple) — the simulator sends long press without a source. |
| 6   | **Done.** Paths and fields copied from official docs into `fixtures/bybit-p2p/schema.json`; status 20 = waiting for seller release.                                                                                                                                                                                                                                                                | None. Adapter stays `MOCK`.                                                                                                                                                                                                        |
| 1   | **Partly.** Auth + signing work on `openapi.okx.com` with the demo header; `account/config` returns `perm: read_only` (no withdraw ✔). Placing orders fails `50120` — key has no Trade right. `cancel-all-after` not yet tested.                                                                                                                                                                   | Need a demo key with Read + Trade. Default OKX REST host changed to `openapi.okx.com` (documented since 2026-05-20); demo WS is `wss://wspap.okx.com/ws/v5/...` (no `:8443`).                                                      |
| 2   | **Partly.** Host `demo-fapi.binance.com` works. `countdownCancelAll` accepts 1000/5000/10000 ms and 0. Conditional orders: `/fapi/v1/order` rejects them (`-4120`); `/fapi/v1/algoOrder` works. **Countdown cancels algo (stop) orders** — `NEW` → `CANCELED` 7–14 s after a 10 s arm. LIMIT orders fail `-2019 Margin is insufficient`.                                                           | Trade engine must re-place protective stops (reduce-only, via algo endpoint) after a Binance cancel, as CLAUDE.md §4 anticipates. Demo futures wallet needs funds to finish the limit-order half.                                  |
| 3   | **Blocked.** `POST /customer` works. `POST /dedicated_account` (`test-bank`) → 403 "Dedicated NUBAN is not available for your business". Docs: DVA only for registered NG/GH businesses that have gone live. Webhook signing changed: new `Paystack-Signature` (`t=…,v1=whk_…:hex`, HMAC-SHA512 of `t.rawbody` with `whsec_`); legacy `x-paystack-signature` still sent while a secret key exists. | Release credit source needs a decision (see Gate 0). Verify both signature schemes in Phase 1.                                                                                                                                     |
| 4   | **Partly.** Bot works (getMe, no webhook, polling OK). `can_connect_to_business: false`. Business bots need Telegram Premium (telegram.org/blog/telegram-business); Maris has no Premium.                                                                                                                                                                                                          | Guard Inbox input path needs a decision (forward-to-bot vs Premium). Forward test still to run.                                                                                                                                    |

Gate 0: results table (works / doesn't / changed plan) → wait for Maris to confirm.

### Decisions (Maris, 2026-11-27)

- **Guard Inbox:** forward-to-bot input path (no Premium). Recorded in CLAUDE.md P0-2.
- **Release:** Paystack test-mode card payments as the credit source; payer name labelled `MOCK`. Recorded in
  CLAUDE.md P0-4.

### Still open before Phase 1

- [x] OKX demo key with Read + Trade in `.env` (perm `read_only,trade`, no withdraw — verified 2026-11-27).
- [ ] OKX demo account has no funds (`totalEq: 0`; orders fail `51008` insufficient USDT) → Maris adds demo
      funds in OKX Demo Trading → re-run `node scripts/probe/okx.mjs` (cancel-all-after range and
      the dead-man's-switch test).
- [x] Binance limit-order half skipped (Maris, 2026-11-27): Binance is the secondary adapter; the algo-cancel
      question is already answered.
- [ ] Forward test: Maris forwards one message to the bot → re-run `node scripts/probe/telegram.mjs` to capture
      a real `forward_origin`.
