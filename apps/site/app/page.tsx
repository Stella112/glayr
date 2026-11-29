// Copy comes from docs/DESCRIPTION.md; the glasses lines are the real HUD copy (packages/shared/src/copy.ts).
import AsciiField from './components/AsciiField';
import Glasses from './components/Glasses';
import type { ReactNode } from 'react';
import Reveal from './components/Reveal';

const BUILT_ON: Array<[string, string]> = [
  ['OKX', 'demo trading'],
  ['Binance', 'demo futures'],
  ['Bybit', 'testnet'],
  ['Paystack', 'test mode'],
  ['BNB Chain', 'testnet'],
  ['Telegram', 'bots · mini apps'],
  ['Even Realities', 'G2'],
  ['Deepgram', 'speech'],
  ['Supabase', 'records'],
];

function Feature({
  id,
  n,
  title,
  intro,
  scene,
  children,
}: {
  id: string;
  n: string;
  title: string;
  intro: string;
  scene: string;
  children: ReactNode;
}) {
  return (
    <section className="feature" id={id}>
      <div className="wrap">
        <Reveal className="feature-head reveal">
          <div>
            <span className="kicker">{n}</span>
            <h2>{title}</h2>
          </div>
          <p>{intro}</p>
        </Reveal>
        <Reveal className={`scene ${scene}`} threshold={0.3}>
          <div className="scene-grid">{children}</div>
        </Reveal>
      </div>
    </section>
  );
}

function Window({ title, live, children }: { title: string; live?: string; children: ReactNode }) {
  return (
    <div className="window">
      <div className="window-bar">
        <i />
        <i />
        <i />
        <span>{title}</span>
        {live && (
          <span className="live">
            <span className="dot" /> {live}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

export default function Home() {
  return (
    <main>
      {/* ── hero ── */}
      <section className="hero">
        <div className="wrap hero-grid">
          <Reveal className="reveal">
            <span className="pill">
              <span className="dot" /> Telegram × Even G2
            </span>
            <h1>
              Your phone can be faked. Your <em>glasses</em> can&apos;t.
            </h1>
            <p className="lead">
              GLAYR is a wearable financial security and intelligence platform built for Telegram
              and Even G2 smart glasses. It helps users verify before trusting and confirm before
              acting, without constantly reaching for their phones.
            </p>
            <div className="cta-row">
              <a className="btn btn-dark" href="https://t.me/Glayrbot">
                Open @Glayrbot
              </a>
              <a className="btn btn-ghost" href="/verify">
                Verify a receipt
              </a>
            </div>
          </Reveal>
          <div className="hero-art">
            <AsciiField />
            <div className="hero-glasses">
              <Glasses
                label="Glayr on Even G2 glasses, showing a verified warning"
                screens={[
                  ['! Fake Bybit support', 'No withdrawal pending', 'Tap: block · Hold: SOS'],
                  ['ARMED · OKX demo', 'Orders live while worn'],
                  ['PAID · name matches', 'Hold to release'],
                  ['MEET · 25 tUSDT', 'Arrived · final · right sender', 'OK to hand over'],
                ]}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── built on ── */}
      <section className="built">
        <span className="kicker">Built on, testnet and sandbox only</span>
        <div className="marquee" aria-label="Integrations">
          <div className="marquee-track">
            {[...BUILT_ON, ...BUILT_ON].map(([name, what], i) => (
              <span key={i} aria-hidden={i >= BUILT_ON.length ? true : undefined}>
                {name}
                <small>{what}</small>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── two principles ── */}
      <section className="wrap">
        <Reveal className="principles reveal">
          <div className="principle">
            <span className="kicker">Presence</span>
            <h3>Is the user really there?</h3>
            <p>Present, wearing the glasses, and deliberately authorizing the action.</p>
          </div>
          <div className="principle">
            <span className="kicker">Proof</span>
            <h3>Does the evidence agree?</h3>
            <p>
              Independent financial evidence from the exchange, the payment provider or the chain.
            </p>
          </div>
        </Reveal>
      </section>

      <div id="features" />

      {/* ── 1 Guard ── */}
      <Feature
        id="guard"
        n="01 · Guard"
        title="Scam messages, checked against your account"
        intro="Protects users from scam messages, false account claims and administrator impersonation on Telegram. GLAYR independently checks the claim itself."
        scene="scene-guard"
      >
        <Window title="Telegram · @Glayrbot" live="screening">
          <div className="window-body chat stage">
            <div className="msg me">
              <span className="fwd">Forwarded from Bybit Support</span>
              Hello, this is Bybit Support. A withdrawal of 2,450 USDT is pending. Reply within 10
              minutes so we can cancel it.
            </div>
            <div className="msg">
              <span className="who">Glayr</span>
              ⚠️ HIGH risk · claims to be Bybit
              <div className="tags">
                <span className="tag red">first contact</span>
                <span className="tag red">staff claim</span>
                <span className="tag amber">urgency + money</span>
              </div>
            </div>
            <div className="msg">
              <span className="who">Glayr</span>
              Glayr checked the exchange: no pending withdrawal.
              <div className="tags">
                <span className="tag green">CONTRADICTED</span>
                <span className="tag">wallet history: MOCK</span>
              </div>
            </div>
          </div>
        </Window>
        <div className="scene-glasses">
          <Glasses
            startWhenVisible
            loop={false}
            screens={[['! Fake Bybit support', 'No withdrawal pending', 'Tap: block · Hold: SOS']]}
          />
          <span className="caption">On the lens in under 2 s</span>
        </div>
      </Feature>

      {/* ── 2 Trade ── */}
      <Feature
        id="trade"
        n="02 · Trade"
        title="Orders that only live while you wear them"
        intro="Presence-controlled trading protection, powered by the exchange's own automatic order cancellation. Take the glasses off, and the exchange cancels eligible orders by itself."
        scene="scene-trade"
      >
        <Window title="OKX demo · BTC-USDT" live="lease renewing">
          <div className="window-body stage">
            <div className="row">
              <span>
                <b>Limit buy</b> 0.0002 @ 47,939
              </span>
              <span className="tag strike">live</span>
            </div>
            <div className="row">
              <span>
                <b>Limit buy</b> 0.0002 @ 47,939
              </span>
              <span className="tag strike">live</span>
            </div>
            <div className="row">
              <span>Glasses removed → exchange cancels</span>
              <span className="tag red">2 cancelled</span>
            </div>
            <div className="row">
              <span>
                <b>Stop-loss sell</b> protective exit
              </span>
              <span className="tag green">kept · tightened</span>
            </div>
          </div>
        </Window>
        <div className="scene-glasses">
          <Glasses
            startWhenVisible
            loop={false}
            holdMs={1800}
            screens={[
              ['ARMED · OKX demo', 'Orders live while worn'],
              ['AWAY · 2 orders cancelled'],
              [
                'Back · BTC ±0.0%',
                '2 orders cancelled',
                'No open positions · safe',
                'Hold: re-arm',
              ],
            ]}
          />
          <span className="caption">Glasses off = orders off</span>
        </div>
      </Feature>

      {/* ── 3 Pay ── */}
      <Feature
        id="pay"
        n="03 · Pay"
        title="Release only when the real money arrived"
        intro="Independent proof of payment for P2P and in-person cryptocurrency transactions: the right amount, from the right person, never reused, and final on-chain."
        scene="scene-pay"
      >
        <Window title="P2P order · NGN 250,000" live="checking Paystack">
          <div className="window-body stage">
            <div className="row">
              <span>
                <b>Buyer screenshot</b> “I have paid”
              </span>
              <span className="tag red">no credit</span>
            </div>
            <div className="row">
              <span>
                <b>Bank credit</b> NGN 250,000 · fresh
              </span>
              <span className="tag green">verified</span>
            </div>
            <div className="row">
              <span>
                <b>Payer name</b> matches buyer
              </span>
              <span className="tag green">match</span>
            </div>
            <div className="row">
              <span>
                <b>Same reference</b> on a new order
              </span>
              <span className="tag red">reused</span>
            </div>
          </div>
        </Window>
        <div className="scene-glasses">
          <Glasses
            startWhenVisible
            loop={false}
            holdMs={1800}
            screens={[
              ['Order NGN 250,000 · 14:55 left', "NO MONEY · don't release"],
              ['PAID · name matches', 'Hold to release'],
              ['RELEASED', 'Receipt sent to Telegram'],
            ]}
          />
          <span className="caption">P2P orders: MOCK · payments: Paystack test</span>
        </div>
      </Feature>

      {/* ── 4 Watch ── */}
      <Feature
        id="watch"
        n="04 · Watch"
        title="Verified news, before the scam reaches you"
        intro="A dedicated Telegram financial security and news channel that delivers relevant, verified information: phishing campaigns, exchange notices and market-moving events."
        scene="scene-watch"
      >
        <Window title="Glayr Watch" live="live">
          <div className="window-body stage">
            <div className="row">
              <span>
                <b>+252</b> phishing sites today
              </span>
              <span className="tag">ScamSniffer · MetaMask</span>
            </div>
            <div className="row">
              <span>
                <b>Campaign</b> fake OKX support
              </span>
              <span className="tag red">3 reports</span>
            </div>
            <div className="row">
              <span>
                <b>OKX</b> system maintenance notice
              </span>
              <span className="tag">official</span>
            </div>
            <div className="row">
              <span>
                <b>FOMC</b> statement in 1 h
              </span>
              <span className="tag amber">entries pause</span>
            </div>
          </div>
        </Window>
        <div className="scene-glasses">
          <Glasses
            startWhenVisible
            loop={false}
            screens={[['WATCH · fake OKX support', '3 reports today', 'Real staff never DM first']]}
          />
          <span className="caption">One line, when it matters</span>
        </div>
      </Feature>

      {/* ── 5 Proof ── */}
      <Feature
        id="proof"
        n="05 · Proof"
        title="Receipts nobody can quietly change"
        intro="Emergency communication, signed receipts and verifiable financial agreements. Every verdict, release, away report and deal is signed, and anyone can check it."
        scene="scene-proof"
      >
        <Window title="Telegram · receipt" live="Ed25519">
          <div className="window-body stage">
            <div className="row">
              <span>
                <b>Meet</b> 25 tUSDT · BSC testnet
              </span>
              <span className="tag green">final</span>
            </div>
            <div className="row">
              <span>
                <b>🧾 Receipt #1</b> SHA-256 · Ed25519
              </span>
              <span className="tag">protected</span>
            </div>
            <div className="row">
              <span>
                <b>SOS</b> trusted contact alerted
              </span>
              <span className="tag amber">location if allowed</span>
            </div>
            <div className="row">
              <span>
                <b>glayr.xyz/verify</b>
              </span>
              <span className="tag green">valid · unchanged</span>
            </div>
          </div>
        </Window>
        <div className="scene-glasses">
          <Glasses
            startWhenVisible
            loop={false}
            screens={[['MEET · 25 tUSDT', 'Arrived · final · right sender', 'OK to hand over']]}
          />
          <span className="caption">Verified, then handed over</span>
        </div>
      </Feature>

      {/* ── footer ── */}
      <section className="aurora">
        <div className="stars" />
        <Reveal className="reveal">
          <h2>
            See beyond
            <br />
            deception.
          </h2>
          <div className="cta-row">
            <a className="btn btn-light" href="https://t.me/Glayrbot">
              Open @Glayrbot
            </a>
            <a className="btn btn-outline-light" href="/verify">
              Verify a receipt
            </a>
          </div>
          <p className="fine">
            Heads Up: Even Realities hackathon · testnet, demo trading and sandbox only · no real
            funds
          </p>
        </Reveal>
      </section>
      <footer className="site-foot">
        <span>GLAYR · {new Date().getFullYear()}</span>
        <span>
          <a href="/verify">Verify a receipt</a> · <a href="https://t.me/Glayrbot">Telegram</a>
        </span>
      </footer>
    </main>
  );
}
