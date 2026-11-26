# Unverified items

Anything here is **not yet checked** against official docs, installed package types, or a captured
sandbox response. Code touching these items must stay behind an adapter with a labelled mock until it moves
to "Verified".

## Open

| Item                                                                 | Where used                           | Source to check                                              | Planned probe       |
| -------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------ | ------------------- |
| Allowlist hosts in `safety.ts` (all of §6)                           | `packages/shared/src/safety.ts`      | each service's official docs                                 | Phase 0, probes 1–4 |
| OKX demo WS path on `wspap.okx.com:8443`                             | `DEFAULT_ENDPOINTS.okxWs`            | OKX v5 docs                                                  | probe 1             |
| OKX `cancel-all-after` works in demo + `timeOut` range               | Trade engine                         | OKX v5 docs + live call                                      | probe 1             |
| Binance countdown cancels algo/stop orders?                          | Trade engine                         | live call                                                    | probe 2             |
| BSC testnet RPC host `data-seed-prebsc-1-s1.bnbchain.org`            | `ALLOWED_HOSTS.bsc`                  | docs.bnbchain.org                                            | before Meet (P1-5)  |
| Mainnet hosts in `DENIED_HOSTS`                                      | `safety.ts`                          | — (deny list only; being wrong just means a redundant entry) | —                   |
| Exchange permission labels for withdraw rights                       | `assertNoWithdrawPermission` callers | OKX/Binance key-info endpoints                               | probes 1–2          |
| Paystack `charge.success` fields (`authorization.sender_name`, etc.) | Release engine                       | captured webhook                                             | probe 3             |
| Telegram business update names; Premium requirement                  | Guard                                | Bot API docs + live update                                   | probe 4             |
| Even Hub SDK event/method names                                      | glasses app                          | `node_modules/@evenrealities/even_hub_sdk` types             | probe 5             |

## Verified

(none yet)
