# Demo script (≤ 3 min)

Source: CLAUDE.md §10. Every mocked step shows `MOCK` on screen.

| Time      | Segment                                                                                                  | Real / mock (fill in as built)                                      |
| --------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 0:00–0:20 | Hook                                                                                                     | —                                                                   |
| 0:20–0:50 | Trade: ARMED → 2 OKX demo orders → glasses off → cancelled → on → away report                            | wear toggle = SIMULATED SIGNAL                                      |
| 0:50–1:30 | Guard + Truth: fake "Bybit Support" DM → forwarded to bot → alert + `No withdrawal pending` → block, SOS | wallet history = MOCK                                               |
| 1:30–2:10 | Release: `NO MONEY` → Paystack test-card payment → `PAID · name matches` → hold → released               | Bybit P2P = MOCK; payer name = MOCK (from Paystack customer record) |
| 2:10–2:35 | Watch + Shield                                                                                           | —                                                                   |
| 2:35–3:00 | Close: signed receipts, tagline                                                                          | —                                                                   |

The hook's "$11.4B" figure needs a cited source before it goes in the video or README.

## Scripted run

`pnpm demo [trade] [guard] [release] [watch]` (default: all four) drives the simulator through its automation port
and saves screenshots to `docs/screens/demo-*.png`. Before running: server, glasses Vite app and simulator
(`--automation-port 9898`) are up and the glasses are paired. The `guard` step waits for you to forward the fake
support DM to the bot; the `release` step waits for you to pay the Paystack TEST link. Watch only shows a card
when the public lists grew since the last run (they update daily around 05:00 UTC).
