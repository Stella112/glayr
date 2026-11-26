# Architecture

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

- Glasses and Mini App are thin clients; no exchange key or token ever reaches them.
- All decisions are made on the server and logged to the `audit` table.
- Every process calls `assertSafeBoot(process.env)` from `@glayr/shared` before doing anything else, and every
  adapter calls `assertAllowedUrl(url, service)` before each outbound request.
