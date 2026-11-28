// Copy is taken from docs/DESCRIPTION.md (the product description), not rewritten.
const FEATURES: Array<[string, string]> = [
  [
    'Guard Inbox',
    "Detects suspicious messages within authorized Telegram conversations through Telegram's official Chat Automation integration.",
  ],
  [
    'Truth',
    "Independently verifies financial claims against the user's connected exchange account.",
  ],
  [
    'Watch',
    'A dedicated Telegram financial security and news channel that delivers relevant, verified information.',
  ],
  [
    'Shield',
    'Protects members of Telegram cryptocurrency communities against administrator impersonation.',
  ],
  [
    'SOS and Proof Receipts',
    'Provides emergency communication and verifiable evidence across the application.',
  ],
  ['Mini App', 'A Telegram-based control center that simplifies security configuration.'],
  [
    'Trade',
    "Presence-controlled trading protection powered by the exchange's own automatic order cancellation mechanism.",
  ],
  ['Release', 'An independent payment verification system for P2P cryptocurrency merchants.'],
  ['Meet', 'Financial and personal safety protection for in-person cryptocurrency transactions.'],
  ['Event', 'Trading risk protection during major economic and market-moving events.'],
  [
    'Record',
    'Converts spoken or written financial agreements into mutually confirmed, signed Telegram receipts.',
  ],
];

export default function Home() {
  return (
    <>
      <h1>Your phone can be faked. Your glasses can&apos;t.</h1>
      <p className="lead">
        GLAYR is a wearable financial security and intelligence platform built for Telegram and Even
        G2 smart glasses. GLAYR helps users verify before trusting and confirm before acting,
        without constantly reaching for their phones.
      </p>
      <div className="glass" aria-label="Example glasses screen">
        ! Fake Bybit support
        <br />
        No withdrawal pending
        <br />
        Tap: block · Hold: SOS
      </div>
      <h2>Every sensitive financial interaction is evaluated through two principles</h2>
      <div className="grid">
        <div className="card">
          <h3>Presence</h3>
          <p>Is the user present and deliberately authorizing the action?</p>
        </div>
        <div className="card">
          <h3>Proof</h3>
          <p>Does independent financial evidence support the claim?</p>
        </div>
      </div>
      <h2>Complete features</h2>
      <div className="grid">
        {FEATURES.map(([name, text], i) => (
          <div className="card" key={name}>
            <span className="pill">{i + 1}</span>
            <h3>GLAYR {name}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>
      <h2>Proof receipts</h2>
      <p className="muted">
        Receipts are cryptographically signed and tamper-evident.{' '}
        <a href="/verify">Check one here</a>.
      </p>
    </>
  );
}
