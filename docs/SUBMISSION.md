# GLAYR — DoraHacks submission (ready to paste)

**Name:** GLAYR
**Tagline:** Your phone can be faked. Your glasses can't.
**Tracks:** Track 03 — Exchanges & Stocks (primary) · Track 01 — Messaging & News · Best Telegram Integration
**Links:** site https://glayr.xyz · bot https://t.me/Glayrbot · receipt checker https://glayr.xyz/verify · repo (GitHub, Stella112) · demo video (≤ 3 min)

## What it does that Even AI can't (one sentence)

Even AI answers questions; GLAYR checks your money against the source of truth — your exchange, your bank payment and
the chain — and only lets your exchange orders live while you are actually wearing the glasses.

## Problem

In 2025 Americans reported $11.4 billion in crypto fraud losses to the FBI (IC3 Internet Crime Report 2025). Most of it
starts with a screen people trust: fake exchange support DMs, fake payment screenshots in P2P trades, orders left
running while nobody is watching, in-person deals, and impersonators in Telegram groups.

## Who it's for

P2P crypto merchants, active traders, Telegram crypto communities, and anyone who meets buyers in person.

## How it works

Every money moment passes two checks: **Presence** (glasses worn, a deliberate hold, the wearer's own voice) and
**Proof** (the exchange API, the payment provider, the blockchain). The result is one line on the G2 lens.

- **Guard + Truth** — forward a suspicious Telegram message; in under 2 s the lens says "Fake Bybit support · No
  withdrawal pending", checked against your own OKX account. Tap = mark scam, hold = SOS to your trusted contact.
- **Trade** — OKX's own `cancel-all-after` dead man's switch is renewed only while the glasses are worn. Glasses off,
  app closed or server dead → the exchange cancels your orders by itself; stops are kept and tightened; an away report
  when you return. Binance demo futures as the second exchange. Two-key confirm and voice orders in the wearer's voice.
- **Pay** — P2P release only when the real payment arrived: exact amount, matching name, never reused (Paystack test
  mode). In-person sales are checked on BNB Chain testnet: right sender, 12 confirmations, final.
- **Watch + Shield** — 471k phishing sites and official exchange notices; fake admins flagged in groups in 0.2 s.
- **Proof** — every verdict, release and deal is a signed (SHA-256 + Ed25519), forward-protected Telegram receipt that
  anyone can verify at glayr.xyz/verify.

Setup: `/setup` → the glasses show a 6-digit code → enter it in the Telegram Mini App → add an OKX demo key (read +
trade; keys that can withdraw are refused) → trusted contact + SOS word.

## What is real vs mocked

Real: OKX demo trading, Binance demo futures, Paystack test payments, BNB Chain testnet (tUSDT
`0x02632ada0f804316e9a599ba8514f48888f920f7`), Telegram bot + Mini App, Deepgram voice, signed receipts, public
phishing lists. Mocked (labelled MOCK everywhere): Bybit P2P orders (no testnet), exchange wallet history (not on demo
accounts), the payer name on Paystack card payments. Wear status and speaker are a labelled SIMULATED SIGNAL in the
simulator (no G2 hardware). Testnet / demo / sandbox only — no real funds.

## Built during the hackathon

All GLAYR code was written Nov 23–29, 2026. It builds on the Even Hub SDK, simulator, CLI and minimal template, open
libraries (Fastify, grammY, React, Vite, Next.js, viem, better-sqlite3), the public ScamSniffer and MetaMask lists, and
the documented OKX, Binance, Bybit, Paystack, Telegram and Deepgram APIs.

## Feature requests (≤ 5)

1. Bybit — a P2P testnet / sandbox advertiser.
2. OKX / Binance — deposit and withdrawal history on demo accounts.
3. Even Realities — `isWearing` and the ring-vs-temple long-press source in the simulator.
4. Telegram — a business-bot (Chat Automation) test environment without Premium.
5. Even Realities — speaker role / mic direction on G2 so "spoken by the wearer" can gate money actions.
