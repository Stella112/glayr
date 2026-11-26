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

| #   | Result                                                                                                                                   | Changed plan                                                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5   | **Works.** Template runs on SDK 0.0.16 / simulator 0.9.5. Audio arrives (100 ms frames, real mic signal). No device status, as expected. | Glasses dev server on `127.0.0.1:5191` (5173 is taken locally). Dev panel needs three `SIMULATED SIGNAL` toggles: wearing, speaker role, and long-press source (ring vs temple) — the simulator sends long press without a source. |
| 6   | **Done.** Paths and fields copied from official docs into `fixtures/bybit-p2p/schema.json`; status 20 = waiting for seller release.      | None. Adapter stays `MOCK`.                                                                                                                                                                                                        |
| 1–4 | Waiting on `.env` credentials.                                                                                                           | —                                                                                                                                                                                                                                  |

Gate 0: results table (works / doesn't / changed plan) → wait for Maris to confirm.
