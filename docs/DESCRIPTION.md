# GLAYR

**Your phone can be faked. Your glasses can't.**

## Overview

GLAYR is a wearable financial security and intelligence platform built for Telegram and Even G2 smart glasses.

It combines scam detection, independent financial verification, presence-controlled trading, payment
authentication, security news and verifiable financial agreements into a single connected experience.

GLAYR helps users verify before trusting and confirm before acting, without constantly reaching for their phones.

## The problem

Crypto users face several interconnected financial risks:

- Fake exchange support agents manipulate users into transferring money.
- Fraudulent Telegram verification bots steal credentials and wallet access.
- Impersonators target members of legitimate cryptocurrency communities.
- P2P merchants release cryptocurrency based on fake or reused payment screenshots.
- Traders leave outstanding orders exposed while away from their screens.
- In-person cryptocurrency transactions expose users to financial fraud and physical threats.
- Major economic announcements create sudden market volatility.
- Financial agreements made verbally become difficult to prove during disputes.
- New scams spread faster than users receive reliable warnings.

Existing security products address these problems separately. GLAYR brings them together through independent
verification, physical presence and deliberate authorization.

## The solution

GLAYR operates through three connected components:

- **Even G2 glasses:** a private interface that displays concise verification results, financial warnings and
  protective actions. Users interact through voice and the glasses' touch controls (tap, double tap, swipe, hold).
- **Telegram:** the messaging, scam detection, financial intelligence, emergency communication, receipt delivery and
  configuration layer.
- **GLAYR server:** the security infrastructure connecting exchanges, bank-payment services, blockchain networks,
  speech recognition and cryptographic verification.

Every sensitive financial interaction is evaluated through two principles:

- **Presence:** is the user present and deliberately authorizing the action?
- **Proof:** does independent financial evidence support the claim?

## Complete features

### 1. GLAYR Guard Inbox

Checks suspicious messages the user forwards to the GLAYR bot. (Automatic screening through Telegram's Chat
Automation needs Telegram Premium; the same detector runs either way.)

Guard Inbox identifies:

- Fake exchange support agents.
- Fake Safeguard and verification bots.
- Lookalike usernames and homoglyph impersonation.
- Suspicious links and phishing domains (471,000+ known phishing sites).
- Requests for recovery phrases, passwords or verification codes.
- Manipulative financial instructions and artificial urgency.
- Accounts using an official username with a different Telegram account ID.

Official accounts are checked against their permanent Telegram user IDs, which the user verifies once, rather than
relying on display names or usernames.

GLAYR stores masked evidence the moment a message is forwarded, so it survives the sender deleting the original.

Users review warnings on the glasses, mark scams, trigger an SOS, and get a safe reply draft with a one-tap Copy
button. GLAYR never sends messages on the user's behalf.

Example: "Fake Bybit support · No withdrawal pending."

### 2. GLAYR Truth

Independently verifies financial claims against the user's connected exchange account.

When someone claims that a withdrawal is pending, an account is frozen, funds are at risk or a login was
unauthorized, GLAYR checks the available exchange data: balances, orders, positions and account access. Deposit and
withdrawal records come from the exchange where available; on demo accounts they are simulated and labelled MOCK.

Results are classified as verified, contradicted, unverified or stale.

Example: "Claim contradicted. No matching pending withdrawal found."

GLAYR verifies specific claims without falsely guaranteeing that an entire account is secure.

### 3. GLAYR Watch

Financial security news in Telegram and on the glasses.

GLAYR Watch monitors:

- Official exchange announcements (OKX), including delistings, migrations and security notices.
- Exchange maintenance and service disruptions.
- New phishing domains from ScamSniffer and the MetaMask phishing blocklist.
- Anonymized scam indicators detected by GLAYR (counts and patterns only).

Alerts go to the glasses, the user's chat and an optional GLAYR Watch channel.

Example: "Security notice: OKX to delist selected spot trading pairs."

### 4. GLAYR Shield

Protects members of Telegram cryptocurrency communities against administrator impersonation.

GLAYR compares new members against current administrators, detects lookalike names, and flags member messages that
ask for funds, codes or recovery phrases. Any member can reply /check to a suspicious message. Authorized
administrators remove impersonators with one tap. Targeted users are warned privately when they have started the
GLAYR bot (a Telegram rule); otherwise administrators are alerted.

Example: "Suspected fake administrator. Do not send funds."

### 5. GLAYR SOS and Proof Receipts

Provides emergency communication and verifiable evidence across the application.

Users configure a trusted Telegram contact and an emergency code word. A hold on any alert, or the code word spoken
in the wearer's own voice, sends an SOS with the time and relevant evidence, followed by the wearer's location when
the phone provides it.

GLAYR also delivers signed receipts for verdicts, releases, trading sessions, orders, events and agreements through
Telegram. Each receipt carries a SHA-256 evidence hash and an Ed25519 signature that anyone can verify with GLAYR's
public key.

SOS delivery depends on connectivity and successful message transmission.

### 6. GLAYR Mini App

A Telegram-based control center that simplifies security configuration.

Users can:

- Pair their G2 glasses through a secure pairing code.
- Connect their exchange account with a read-only or trading-only API key (withdrawal permissions are refused).
- Choose trusted emergency contacts and an SOS code word.
- Set trading safety policies (session length, open-order limit, large-order threshold).
- Review financial security warnings.
- Access proof receipts and trading-session reports.
- Revoke permissions and disconnect integrations.

Sensitive changes ask for biometric confirmation where the device supports it. Exchange credentials are encrypted on
the backend.

### 7. GLAYR Trade

Presence-controlled trading protection powered by the exchange's own automatic order cancellation mechanism.

GLAYR maintains a Presence Lease while the glasses are worn and the trading session is armed. The server keeps
renewing the exchange's cancellation countdown. When the glasses are removed, the app closes, the phone loses
connectivity or the server stops, the countdown is no longer renewed, and the exchange cancels open entry orders
while protective stop-loss orders remain active.

Safeguards include:

- Refusal to arm when wear detection is unavailable.
- Protective stop-loss orders kept through cancellation (verified on OKX).
- Open-order limits and a maximum session duration.
- Emergency manual disarm and remote cancellation from Telegram.
- Deliberate confirmation (a hold on the glasses) for larger orders.
- Liquidation-distance information for leveraged positions.
- Exchange-confirmed cancellation reports.
- Explicit re-arming after the user returns.
- A report showing what happened while the user was away.

OKX Demo Trading is the integration used in the demo; a Binance Demo Futures adapter is included.

Example: "Back · BTC −4% · 2 orders cancelled · Disarmed · Hold: re-arm."

Trade protects eligible outstanding orders. It cannot reverse executed trades or guarantee protection against
liquidation.

### 8. GLAYR Release

An independent payment verification system for P2P cryptocurrency merchants.

Instead of trusting screenshots or messages claiming payment has been made, GLAYR checks the payment provider and
verifies:

- A successful payment, received after the order was created.
- The correct amount and currency.
- Matching payer and buyer names.
- A payment reference never used for another order.

Name matching accounts for spelling variations, word order and transliteration. Ambiguous matches require manual
review. A one-payment-one-order ledger prevents the same genuine payment from being reused.

Release also includes order countdowns, partial-payment detection, third-party payment warnings and signed dispute
evidence packages.

Example: "NO MONEY · don't release." After verification: "PAID · name matches · Hold to release."

The hackathon implementation uses genuine Paystack test-mode payments and clearly labelled simulated Bybit P2P
orders based on its documented API format.

### 9. GLAYR Meet

Payment and personal safety protection for in-person cryptocurrency transactions.

Before a meeting, the user sets the expected amount and the payer's address. GLAYR verifies:

- The transaction amount, including partial payments and the balance still owed.
- The agreed sender address.
- Blockchain confirmation status.

It also compares a spoken BTC price against live market data to flag unusually unfavorable rates. A secret code
word or a hold on the glasses activates the Telegram SOS workflow.

Example: "Not final yet (2/12)" → "Arrived · final · right sender."

The hackathon demonstration uses mock USDT on BNB Smart Chain testnet.

### 10. GLAYR Event

Trading risk protection during market-moving announcements.

During an active listening session, speech recognition picks up market-moving topics (interest-rate decisions, Fed
and FOMC statements, inflation and CPI, tariffs, jobs reports) and shows them alongside the current market price.
While a trading session is armed, GLAYR suspends managed entry orders, preserves protective exits and requires
deliberate re-arming.

Example: "EVENT · rate cut · Paused · Stops kept · Hold: re-arm."

GLAYR does not predict market direction or guarantee prevention of financial losses.

### 11. GLAYR Record

Converts spoken or written financial agreements into mutually confirmed, signed Telegram receipts.

GLAYR extracts the proposed terms and presents them to both parties for confirmation. Records may contain amounts,
assets, agreed prices, due times, payment references, individual confirmations with timestamps, a SHA-256 hash of the
transcript (the transcript itself is not stored), speaker attribution and digital signatures. Both participants
receive the agreed receipt through Telegram.

Speaker attribution assists with identifying statements but does not independently prove a person's identity or
consent.

## Core technology

- **Truth Engine:** extracts claims, queries authoritative financial sources, compares evidence and evaluates data
  freshness. Deterministic rules and financial APIs establish every result; no AI makes decisions.
- **Presence Lease:** connects wearable status and deliberate authorization to expiring exchange-side order
  protection. The exchange's own cancellation keeps protecting the user if GLAYR stops renewing the lease.
- **Proof Receipts:** tamper-evident records using canonical JSON, SHA-256 evidence hashing, Ed25519 signatures and
  timestamps, verifiable by anyone with GLAYR's public key.

## Telegram integration

Telegram is a core component rather than an ordinary notification channel. GLAYR uses:

- The Telegram Bot API for forwarded-message verification, commands and receipts.
- Groups for administrator-impersonation detection and on-demand /check.
- Channels for GLAYR Watch.
- Mini Apps (with biometric confirmation) for configuration and management.
- Copy-text buttons for safe reply drafts.
- Trusted contacts for emergency communication.
- Telegram Stars for proposed future subscriptions.

All integrations operate within available permissions and platform restrictions.

## Even G2 integration

GLAYR is designed around the G2's monochrome 576 × 288 display, microphone and touch controls. The glasses show one
relevant financial decision at a time; users glance, approve with a hold, reject or dismiss, or speak a short code
word.

GLAYR accommodates hardware limitations through short, event-driven display updates, backend speech recognition,
secure pairing codes, server-side API communication, expiring trading authorization when the app becomes inactive,
Telegram notifications while the glasses app is unavailable, and clearly labelled simulator controls for wear status
and other events the simulator does not emit.

G2 does not have a camera or speaker, and GLAYR cannot display alerts over other active glasses applications.

## Technical stack

TypeScript · Even Hub SDK, simulator and CLI · Node.js (Fastify, WebSockets) · Vite + React (Mini App) · grammY
(Telegram Bot API) · Telegram Mini Apps · SQLite · OKX Demo Trading API · Binance Demo Futures adapter · simulated
Bybit P2P adapter · Paystack test mode · BNB Smart Chain testnet (viem, Foundry) · Deepgram speech recognition ·
ScamSniffer and MetaMask phishing lists · SHA-256, Ed25519 and AES-256-GCM.

## Testnet and sandbox deployment

GLAYR does not handle real funds during the hackathon.

- **OKX:** demo trading and exchange-native automatic cancellation.
- **Binance:** demo futures adapter (countdown cancellation verified in testing).
- **Bybit:** simulated P2P orders.
- **Paystack:** test-mode payments.
- **BNB Smart Chain:** testnet, using mock USDT.
- **Telegram:** genuine production integration with authorized accounts.
- **Even G2:** official simulator, with labelled hardware-event simulation.
- **News:** genuine public exchange announcements and phishing lists.
- **Receipts:** real cryptographic signatures.
- **Application:** served at app.glayr.xyz from the builder's machine through a VPS.

All mocked, sandbox and live components are clearly distinguished on the glasses, in Telegram and in the README.

## Security and privacy

GLAYR follows a non-custodial, least-privilege security model.

- Exchange keys never carry withdrawal permissions.
- Financial credentials are encrypted on the backend.
- GLAYR only reads messages the user forwards and never sends messages on their behalf.
- Suspicious messages are treated as untrusted data.
- Payment webhooks are authenticated and payments independently verified.
- Payment references cannot be reused.
- Evidence carries freshness information.
- Sensitive approvals require a deliberate hold and are bound to the exact order or payment.
- AI cannot execute financial actions; GLAYR uses no AI in decisions.
- Lost connectivity causes trading authorization to expire.
- Receipts are cryptographically signed.
- Users can revoke access to connected services.
- Audio is never stored; transcripts are checked and discarded.

Private information is minimized, protected and retained only as necessary.

## Target users

P2P cryptocurrency merchants · active cryptocurrency traders · Telegram cryptocurrency communities · crypto holders
exposed to impersonation scams · people conducting in-person cryptocurrency transactions · counterparties who need
verifiable agreements.

The initial commercial focus is P2P merchants and active traders who regularly use Telegram.

## Business model

- **GLAYR Free:** basic scam screening, financial verification and security news.
- **GLAYR Pro:** advanced account monitoring, presence-controlled trading and event-risk protection, with potential
  subscriptions through Telegram Stars.
- **GLAYR Merchant:** payment verification, duplicate-payment prevention and dispute evidence management.
- **GLAYR Infrastructure:** future verification and presence-controlled authorization services for exchanges and
  financial platforms.

## Competitive advantage

Traditional scam detectors identify suspicious activity; GLAYR independently checks the financial claim itself.
Traditional exchange kill switches rely on application connectivity; GLAYR connects exchange-native cancellation to
wearable presence. Traditional payment notifications announce incoming transfers; GLAYR checks whether the payment
satisfies a particular financial obligation. Traditional Telegram bots summarize conversations; GLAYR turns
suspicious messages into verified financial decisions.

Its differentiation is the combination of independent evidence, wearable authorization, Telegram-native financial
intelligence and tamper-evident records.

## Hackathon

- **Event:** Heads Up: Even Realities Hackathon (Even Realities, TVM Ventures, Daos Hub) on DoraHacks.
- **Primary track:** Track 03 — Exchanges & Stocks. **Secondary track:** Track 01 — Messaging & News.
  **Special prize:** Best Telegram Integration.
- **Build period:** November 23–29, 2026. **Deadline:** November 29, 2026, 23:59 Dubai time.
- **Demo Day:** December 3, 2026, Daos Hub, Dubai (remote participation available for finalists).
- **Development:** solo builder using the official Even Hub simulator.

## Three-minute demonstration

1. Introduce the financial risks caused by fake messages, fraudulent payments and unattended trading.
2. Arm an OKX demo trading session and simulate glasses removal, triggering exchange-side order cancellation.
3. Forward a suspicious Telegram support message and independently verify its financial claim.
4. Show a safe reply draft and a trusted-contact SOS.
5. Reject a fake P2P payment screenshot, then verify a genuine test payment and approve a simulated release.
6. Demonstrate GLAYR Watch and administrator impersonation protection.
7. Show testnet payment verification, event protection and the signed receipt trail.
8. Close with GLAYR's unified Telegram and smart-glasses experience.

## Vision

GLAYR aims to make independent financial verification a standard part of every sensitive financial interaction.
Starting with Telegram and Even G2, GLAYR can grow into a broader financial security infrastructure that helps
individuals, merchants and exchanges distinguish genuine financial events from deception.

**GLAYR — See beyond deception.**
