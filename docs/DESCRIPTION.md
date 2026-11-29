GLAYR
Your phone can be faked. Your glasses can't.
Overview
GLAYR is a wearable financial security and intelligence platform built for Telegram and Even G2 smart glasses.
It combines scam detection, independent financial verification, presence-controlled trading, payment authentication, security news and verifiable financial agreements into a single connected experience.
GLAYR helps users verify before trusting and confirm before acting, without constantly reaching for their phones.
The problem
Crypto users face several interconnected financial risks:

* Fake exchange support agents manipulate users into transferring money.
* Fraudulent Telegram verification bots steal credentials and wallet access.
* Impersonators target members of legitimate cryptocurrency communities.
* P2P merchants release cryptocurrency based on fake or reused payment screenshots.
* Traders leave outstanding orders exposed while away from their screens.
* In-person cryptocurrency transactions expose users to financial fraud and physical threats.
* Major economic announcements create sudden market volatility.
* Financial agreements made verbally become difficult to prove during disputes.
* New scams spread faster than users receive reliable warnings.

Existing security products address these problems separately. GLAYR brings them together through independent verification, physical presence and deliberate authorization.
The solution
GLAYR operates through three connected components:
Even G2 glasses: A private interface that displays concise verification results, financial warnings and protective actions. Users interact through voice, temple controls and the R1 ring.
Telegram: The messaging, scam detection, financial intelligence, emergency communication, receipt delivery and configuration layer.
GLAYR server: The security infrastructure connecting exchanges, bank-payment services, blockchain networks, speech recognition and cryptographic verification.
Every sensitive financial interaction is evaluated through two principles:

* Presence: Is the user present and deliberately authorizing the action?
* Proof: Does independent financial evidence support the claim?

Control centre: GLAYR Mini App
A Telegram-based control center that simplifies security configuration.
Users can:

* Pair their G2 glasses through a secure pairing code.
* Connect supported exchange accounts.
* Configure read-only and trading-only API credentials.
* Select authorized Telegram conversations.
* Configure payment verification.
* Set trading safety policies.
* Choose trusted emergency contacts.
* Configure voice and confirmation preferences.
* Review financial security warnings.
* Access proof receipts and trading-session reports.
* Revoke permissions and disconnect integrations.

Sensitive settings require secure reauthentication, including biometrics where supported.
Exchange credentials are encrypted on the backend, and withdrawal permissions are prohibited.
Complete features
1. GLAYR Guard
Protects users from scam messages, false account claims and administrator impersonation on Telegram.
Guard Inbox
Detects suspicious messages within authorized Telegram conversations through Telegram's official Chat Automation integration.
Guard Inbox identifies:

* Fake exchange support agents.
* Fake Safeguard and verification bots.
* Lookalike usernames and homoglyph impersonation.
* Suspicious links and phishing domains.
* Requests for recovery phrases, passwords or verification codes.
* Manipulative financial instructions and artificial urgency.
* Suspicious account indicators where available.

Official accounts are checked against known identifiers rather than relying solely on display names.
GLAYR preserves authorized evidence already captured when suspicious messages are subsequently deleted.
Users can review warnings on the glasses, request further verification and approve safe replies. Blocking and reporting are supported where Telegram permissions permit.
Example: “Suspected fake Bybit support. Username does not match official records.”
Truth
Independently verifies financial claims against the user's connected exchange account.
When someone claims that a withdrawal is pending, a deposit has failed, an unauthorized position exists or an account has been compromised, GLAYR checks the available exchange data.
It examines balances, orders, positions, deposit records, withdrawal records and supported account information.
Results are classified as verified, contradicted, unverified or stale.
Example: “Claim contradicted. No matching pending withdrawal found.”
GLAYR verifies specific claims without falsely guaranteeing that an entire account is secure.
Shield
Protects members of Telegram cryptocurrency communities against administrator impersonation.
GLAYR compares accessible administrator identities against suspicious accounts, detects lookalike names and identifies potentially fraudulent financial requests.
Targeted users receive private warnings where supported, while authorized administrators can review suspicious accounts and take moderation actions.
Users can also request verification of suspicious messages within eligible Telegram conversations.
Example: “Suspected fake administrator. Do not send funds.”
2. GLAYR Trade
Presence-controlled trading protection, including protection during major market-moving events.
Presence-locked trading
Presence-controlled trading protection powered by the exchange's own automatic order cancellation mechanism.
GLAYR maintains a temporary Presence Lease while the glasses are being worn and the trading session is active.
The server continuously renews the exchange's cancellation countdown. When the glasses are removed, the application closes, the phone loses connectivity or the server stops functioning, the countdown is no longer renewed.
The exchange then cancels eligible GLAYR-managed orders.
Additional safeguards include:

* Refusal to arm when wear detection is unavailable.
* Separate management of protective stop-loss orders.
* User-configured exposure limits.
* Maximum session duration.
* Emergency manual disarm.
* Remote cancellation through authorized Telegram controls.
* Deliberate confirmation for larger orders.
* Speaker-role detection for voice interactions, where supported.
* Liquidation-distance information.
* Exchange-confirmed cancellation receipts.
* Explicit rearming after reconnection.
* A report showing what happened while the user was away.

OKX Demo Trading is the primary integration, with Binance Demo Futures as the secondary integration.
Example: “Desk disarmed. Two entry orders cancelled. Protective exits remain active.”
Trade protects eligible outstanding orders. It cannot reverse executed trades or guarantee protection against liquidation.
Event protection
Trading risk protection during major economic and market-moving events.
GLAYR monitors scheduled economic releases, Federal Reserve speeches, inflation announcements, interest-rate decisions and important exchange events.
During an active listening session, speech recognition identifies relevant market terms and displays them alongside current market information.
Users configure protective policies in advance, allowing GLAYR to suspend managed entry orders, preserve separately managed protective exits and require deliberate rearming after an event.
Event combines verified financial news, live market information and Presence Lease protection.
Example: “Inflation announcement approaching. Managed entry orders suspended.”
GLAYR does not predict market direction or guarantee prevention of financial losses.
3. GLAYR Pay
Independent proof of payment for P2P and in-person cryptocurrency transactions.
Release (P2P payments)
An independent payment verification system for P2P cryptocurrency merchants.
Instead of trusting screenshots or messages claiming payment has been made, GLAYR checks the actual payment provider.
Before release is approved within the GLAYR-controlled workflow, it verifies:

* Successful bank credit.
* Correct amount and currency.
* Matching payer and buyer identities.
* Unique payment reference.
* Payment freshness.
* Relevant order details.

Name matching accounts for spelling variations, word order and transliteration. Ambiguous matches require manual review.
A one-payment-one-order ledger prevents the same genuine payment from being reused for multiple orders.
Release also includes order countdowns, partial-payment detection, third-party payment warnings and dispute evidence packages.
Example: “NO MONEY. No matching bank payment received.”
After verification: “Payment received. Amount and sender match. Hold to approve release.”
The hackathon implementation uses genuine Paystack sandbox payment events and clearly labelled simulated Bybit P2P orders based on its documented API format.
Meet (in-person transactions)
Financial and personal safety protection for in-person cryptocurrency transactions.
Before a meeting, users configure the expected transaction amount, asset, network, receiving address, session duration and trusted emergency contact.
GLAYR verifies:

* Correct cryptocurrency and network.
* Expected receiving address.
* Transaction amount.
* Blockchain confirmation status.
* Exchange deposit credit status where available.
* Agreed sender address where verifiable.
* Outstanding unpaid balances.

It can also compare a spoken transaction price against live market data to identify unusually unfavorable exchange rates.
A secret code word or manual emergency control activates the Telegram SOS workflow.
Example: “Transaction detected. Network confirmed. Exchange credit pending.”
The hackathon demonstration uses mock USDT on BNB Smart Chain testnet.
4. GLAYR Watch
A dedicated Telegram financial security and news channel that delivers relevant, verified information.
GLAYR Watch monitors:

* Official exchange security announcements.
* New phishing campaigns and malicious domains.
* Fake support and verification-bot campaigns.
* Exchange maintenance and service disruptions.
* Deposit and withdrawal suspensions.
* Token delistings and migrations.
* Economic announcements.
* Relevant regulatory developments.
* Anonymized scam indicators voluntarily reported by GLAYR users.

Information comes from official exchange sources, security feeds, Scam Sniffer, MetaMask phishing blocklists and permitted community reports.
Alerts can be personalized according to connected exchanges and relevant assets.
Example: “New security warning: fake OKX support accounts targeting Telegram users.”
5. GLAYR Proof
Emergency communication, signed receipts and verifiable financial agreements.
SOS and Proof Receipts
Provides emergency communication and verifiable evidence across the application.
Users configure a trusted Telegram contact and an emergency code word.
During a threatening situation, a manual trigger or recognized code word attempts to send an SOS containing authorized location information, transaction details, timestamps and relevant evidence.
GLAYR also delivers signed financial receipts, trading-session reports, scam evidence and payment verification results through Telegram.
Receipts are cryptographically signed and tamper-evident. Sensitive information is shared only with authorized recipients.
SOS delivery depends on connectivity and successful message transmission.
Record
Converts spoken or written financial agreements into mutually confirmed, signed Telegram receipts.
GLAYR extracts proposed terms and presents them to both parties for confirmation.
Records may contain:

* Participant identities.
* Agreed prices.
* Assets and currencies.
* Transaction amounts.
* Payment terms.
* Payment references.
* Verification results.
* Individual confirmations.
* Timestamps.
* Evidence hashes.
* Digital signatures.

Both participants receive the agreed receipt through Telegram.
The resulting record can support financial dispute reviews and establish whether recorded terms have been altered.
Speaker attribution assists with identifying statements but does not independently prove a person's identity or consent.
Core technology
Truth Engine
The Truth Engine extracts claims, queries authoritative financial sources, compares evidence and evaluates data freshness.
AI interprets language, while deterministic rules and financial APIs establish verification results.
Presence Lease
Presence Lease connects wearable status and deliberate authorization to expiring exchange-side order protection.
The exchange's own cancellation mechanism continues to provide protection if GLAYR stops renewing the lease.
Proof Receipts
GLAYR creates tamper-evident records using canonical JSON, SHA-256 evidence hashing, Ed25519 signatures and timestamps.
Receipts can be independently verified without exposing unnecessary private financial information.
Telegram integration
Telegram is a core component rather than an ordinary notification channel.
GLAYR uses:

* Chat Automation for authorized personal message screening.
* Telegram Bot API for messages, verification and approved responses.
* Guest Mode for eligible on-demand message verification.
* Groups for administrator impersonation detection.
* Channels for GLAYR Watch.
* Mini Apps for configuration and management.
* Telegram messages and supported widgets for evidence receipts.
* Trusted contacts for emergency communication.
* Telegram Stars for proposed future subscriptions.

All integrations operate within available permissions and platform restrictions.
Even G2 integration
GLAYR is designed around the G2's monochrome 576 × 288 display, microphone, touch controls and R1 ring.
The glasses show one relevant financial decision at a time.
Users can glance at information, approve an action, reject a suspicious request or provide a short voice command.
GLAYR accommodates hardware limitations through:

* Short, event-driven display updates.
* Backend speech recognition.
* Secure pairing codes instead of Google sign-in inside the WebView.
* Server-side API communication.
* Expiring trading authorization when the app becomes inactive.
* Telegram notifications while the glasses application is unavailable.
* Clearly labelled simulator controls for wear status and unsupported hardware events.

G2 does not have a camera or speaker, and GLAYR cannot display alerts over other active glasses applications.
Technical stack

* TypeScript
* Even Hub SDK
* Even Hub simulator
* Node.js backend
* Vite
* Next.js
* Telegram Bot API
* Telegram Mini Apps
* PostgreSQL and Supabase
* WebSockets
* OKX Demo Trading API
* Binance Demo Futures API
* Bybit Testnet and simulated P2P adapter
* Paystack test mode
* BNB Smart Chain testnet
* Deepgram or AssemblyAI speech recognition
* Public economic and market-data APIs
* SHA-256 and Ed25519 cryptography

A persistent backend manages exchange heartbeats, financial verification, message processing and evidence generation.
Testnet and sandbox deployment
GLAYR does not handle real funds during the hackathon.

* OKX: Demo trading and exchange-native automatic cancellation.
* Binance: Demo futures and countdown cancellation.
* Bybit: Testnet account information and simulated P2P orders.
* Paystack: Sandbox bank-payment verification.
* BNB Smart Chain: Testnet, using mock USDT.
* Telegram: Genuine production integration with authorized accounts.
* Even G2: Official simulator, with labelled hardware-event simulation.
* News: Genuine public financial and security information.
* Receipts: Real cryptographic signatures.
* Application: Publicly deployed frontend and backend.

All mocked, recorded, sandbox and live read-only components must be clearly distinguished.
Security and privacy
GLAYR follows a non-custodial, least-privilege security model.

* Exchange keys never require withdrawal permissions.
* Financial credentials are encrypted on the backend.
* Telegram permissions are limited to necessary functions.
* Private-message processing requires authorization.
* Suspicious messages are treated as untrusted data.
* Bank webhooks are authenticated and independently verified.
* Payment references cannot be reused.
* Financial evidence has freshness requirements.
* Sensitive approvals are bound to exact actions and amounts.
* Authorization tokens are single-use.
* AI cannot directly execute financial actions.
* Lost connectivity causes trading authorization to expire.
* Receipts are cryptographically signed.
* Users can revoke access to connected services.

Private information is minimized, protected and retained only as necessary.
Target users
GLAYR serves:

* P2P cryptocurrency merchants.
* Active cryptocurrency traders.
* Telegram cryptocurrency communities.
* Crypto holders exposed to impersonation scams.
* Individuals conducting in-person cryptocurrency transactions.
* Financial counterparties requiring verifiable agreements.

The initial commercial focus is P2P merchants and active traders who regularly use Telegram.
Business model
GLAYR Free: Basic scam screening, financial verification and security news.
GLAYR Pro: Advanced account monitoring, presence-controlled trading and event-risk protection, with potential subscriptions through Telegram Stars.
GLAYR Merchant: Payment verification, duplicate-payment prevention and dispute evidence management.
GLAYR Infrastructure: Future verification and presence-controlled authorization services for exchanges and financial platforms.
Competitive advantage
Traditional scam detectors identify suspicious activity. GLAYR independently checks the financial claim itself.
Traditional exchange kill switches rely on application connectivity. GLAYR connects exchange-native cancellation to wearable presence.
Traditional payment notifications announce incoming transfers. GLAYR checks whether the payment satisfies a particular financial obligation.
Traditional Telegram bots summarize conversations. GLAYR transforms suspicious messages into verified financial decisions.
Its differentiation is the combination of independent evidence, wearable authorization, Telegram-native financial intelligence and tamper-evident records.
Hackathon
Event: Heads Up: Even Realities Hackathon.
Organizers: Even Realities, TVM Ventures and Daos Hub.
Platform: DoraHacks.
Primary track: Track 03 — Exchanges & Stocks.
Secondary track: Track 01 — Messaging & News.
Special prize: Best Telegram Integration.
Build period: November 23–29, 2026.
Deadline: November 29, 2026, at 23:59 Dubai time.
Demo Day: December 3, 2026, at Daos Hub, Dubai, with remote participation available for finalists.
Development: Solo builder using the official Even Hub simulator.
Three-minute demonstration

1. Introduce the financial risks caused by fake messages, fraudulent payments and unattended trading.
2. Arm an OKX demo trading session and simulate glasses removal, triggering exchange-side order cancellation.
3. Receive a suspicious Telegram support message and independently verify its financial claim.
4. Demonstrate a safe response and trusted-contact SOS.
5. Reject a fake P2P payment screenshot, then verify a genuine sandbox bank payment and approve simulated release.
6. Demonstrate GLAYR Watch and administrator impersonation protection.
7. Display testnet payment verification, event protection and the signed receipt trail.
8. Close with GLAYR's unified Telegram and smart-glasses experience.

Vision
GLAYR aims to make independent financial verification a standard part of every sensitive financial interaction.
Starting with Telegram and Even G2, GLAYR can grow into a broader financial security infrastructure that helps individuals, merchants and exchanges distinguish genuine financial events from deception.
GLAYR — See beyond deception.
