# DoraHacks submission — draft

**Project:** Glayr · **Tagline:** Your phone can be faked. Your glasses can't.
**Tracks:** 03 Exchanges & Stocks (main) · 01 Messaging & News · Best Telegram integration

## Short description (paste into the form)

**Problem.** Crypto users lose money in moments where the only "proof" is on their phone: a fake support agent
says a withdrawal is pending, a P2P buyer sends a fake payment screenshot, an order keeps running while they are
away, a lookalike admin joins their group. Everything on a phone screen can be forged.

**Who it's for.** People who trade on exchanges and sell crypto P2P, and who use Telegram every day — the place
where most of these scams start.

**How it works.** Glayr lives in a Telegram bot and on Even Realities G2 glasses. When money is at risk, the
glasses show one line taken straight from the source of truth, not from the phone:

- **Trade:** orders stay live only while the glasses are worn. Glayr heartbeats the exchange's own dead-man's
  switch (OKX demo `cancel-all-after`); glasses off, phone dead or server killed → the exchange cancels the orders
  itself. Back on → an away report.
- **Guard + Truth:** forward a suspicious DM to the bot → the glasses say "Fake Bybit support · No withdrawal
  pending", checked against the real exchange account. Hold → SOS to a trusted contact.
- **Release:** a P2P seller may release only when the real payment arrived (Paystack test mode), for the exact
  amount, from the right name, with a never-used reference. A screenshot is not a payment.
- **Watch + Shield:** 471k known phishing sites checked on every forwarded link; lookalike admins flagged in groups.
- **Setup** in a Telegram Mini App; every verdict carries an HMAC-signed receipt.

**Safety.** Testnet, demo and sandbox only; a boot guard refuses mainnet hosts, live payment keys and
withdraw-capable exchange keys. Mocked parts (Bybit P2P, wallet history, payer name) are labelled `MOCK` on the
glasses and in Telegram.

**Built during the hackathon** (first commit Nov 27, 2026) on the Even Hub SDK, simulator and minimal template.
Demoed in the Even Hub simulator (no G2 hardware).

## Feature requests (≤ 5)

1. Bybit: a P2P testnet / sandbox advertiser account.
2. OKX and Binance: deposit/withdrawal history on demo trading accounts.
3. Even Realities: `isWearing` device status and long-press source (ring vs temple) in the simulator.
4. Telegram: a business-bot test environment without Premium.
5. Even Realities: calibrated mic direction / speaker role on G2 for "spoken by the wearer" checks.

## Still to fill in before submitting

- [ ] Public GitHub repo URL (README clone line says `<this-repo-url>`).
- [ ] Demo video link (≤ 3 min).
- [ ] Optional: attach `glayr.ehpk` (build with `pnpm --filter @glayr/glasses pack:release`).
- [ ] If the video hook uses a loss figure, cite its source (none is cited yet).
