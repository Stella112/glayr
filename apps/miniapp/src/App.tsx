/**
 * Glayr Mini App (CLAUDE.md P1-1): a thin client. It sends Telegram's raw initData with every request; the
 * server validates it, checks key permissions and stores secrets encrypted. Nothing secret comes back here.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';

/** VERIFIED: core.telegram.org/bots/webapps — BiometricManager (Bot API 7.2+), isVersionAtLeast. */
interface BiometricManager {
  isInited: boolean;
  isBiometricAvailable: boolean;
  isAccessGranted: boolean;
  init(cb?: () => void): BiometricManager;
  requestAccess(p: { reason?: string }, cb?: (granted: boolean) => void): BiometricManager;
  authenticate(
    p: { reason?: string },
    cb?: (ok: boolean, token?: string) => void,
  ): BiometricManager;
}
interface TelegramWebApp {
  initData: string;
  ready?: () => void;
  isVersionAtLeast?: (v: string) => boolean;
  BiometricManager?: BiometricManager;
}
declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

interface Me {
  paired: boolean;
  hasTrustedContact: boolean;
  hasCodeWord: boolean;
  okxKey: { perms: string[]; addedAt: number } | null;
}

const tg = () => window.Telegram?.WebApp;

/**
 * Re-authenticate before a sensitive action with the device's biometrics, where Telegram and the device support it.
 * Resolves true when confirmed, or when biometrics are not available (then the server-side checks still apply).
 */
function confirmWithBiometrics(reason: string): Promise<boolean> {
  const w = tg();
  const bm = w?.BiometricManager;
  if (!bm || !w?.isVersionAtLeast?.('7.2')) return Promise.resolve(true);
  return new Promise((resolve) => {
    const go = () => {
      if (!bm.isBiometricAvailable) return resolve(true);
      const auth = () => bm.authenticate({ reason }, (ok) => resolve(ok));
      if (bm.isAccessGranted) auth();
      else
        bm.requestAccess(
          { reason: 'Glayr asks for your fingerprint or face before sensitive changes.' },
          (g) => (g ? auth() : resolve(false)),
        );
    };
    if (bm.isInited) go();
    else bm.init(go);
  });
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `tma ${tg()?.initData ?? ''}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error ?? `Request failed (${r.status})`);
  return data;
}

function Step(props: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className={`step ${props.done ? 'done' : ''}`}>
      <header>
        <span className="badge" aria-hidden>
          {props.done ? '✓' : props.n}
        </span>
        <h2>{props.title}</h2>
        {props.done && <span className="state">Done</span>}
      </header>
      {props.children}
    </section>
  );
}

function useForm<T>(send: (v: T) => Promise<unknown>, onOk: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (v: T, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await send(v);
      setMsg({ ok: true, text: okText });
      onOk();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, submit };
}

const Note = ({ m }: { m: { ok: boolean; text: string } | null }) =>
  m ? (
    <p className={m.ok ? 'ok' : 'err'} role="status">
      {m.text}
    </p>
  ) : null;

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const inTelegram = Boolean(tg()?.initData);

  const refresh = useCallback(() => {
    api<Me>('/api/me')
      .then((m) => {
        setMe(m);
        setLoadErr(null);
      })
      .catch((e: Error) => setLoadErr(e.message));
  }, []);

  useEffect(() => {
    tg()?.ready?.();
    if (inTelegram) refresh();
  }, [inTelegram, refresh]);

  const [code, setCode] = useState('');
  const pair = useForm<string>((c) => api('/api/pair', { code: c }), refresh);
  const [key, setKey] = useState({ apiKey: '', secret: '', passphrase: '' });
  const keys = useForm<typeof key>(
    async (k) => {
      if (!(await confirmWithBiometrics('Confirm adding an exchange key to Glayr')))
        throw new Error('Not confirmed.');
      return api('/api/keys/okx', k);
    },
    () => {
      setKey({ apiKey: '', secret: '', passphrase: '' });
      refresh();
    },
  );
  const [word, setWord] = useState('');
  const codeWord = useForm<string>(
    (w) => api('/api/codeword', { word: w }),
    () => {
      setWord('');
      refresh();
    },
  );

  if (!inTelegram) {
    return (
      <main>
        <h1>Glayr</h1>
        <p className="lead">
          Open this page from the Glayr bot in Telegram to set up your glasses.
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>Set up Glayr</h1>
      <p className="lead">
        Four short steps. Your glasses then check every money moment against the source of truth.
      </p>
      {loadErr && <p className="err">{loadErr}</p>}

      <Step n={1} title="Pair your glasses" done={Boolean(me?.paired)}>
        <p>Enter the 6-digit code shown on the glasses.</p>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void pair.submit(code, 'Paired. Your glasses now show Glayr HOME.');
          }}
        >
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            placeholder="123 456"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-label="Pairing code"
          />
          <button disabled={pair.busy || code.replace(/\D/g, '').length !== 6}>Pair</button>
        </form>
        <Note m={pair.msg} />
      </Step>

      <Step n={2} title="Add your OKX demo key" done={Boolean(me?.okxKey)}>
        <p>
          Use a <b>demo trading</b> key with <b>Read</b> and <b>Trade</b> only. Glayr checks the key
          with OKX and refuses any key that can withdraw.
        </p>
        {me?.okxKey && (
          <p className="ok">
            Saved · permissions: {me.okxKey.perms.join(', ')} · withdrawals disabled
          </p>
        )}
        <form
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void keys.submit(key, 'Key checked with OKX and saved encrypted.');
          }}
        >
          <input
            placeholder="API key"
            autoComplete="off"
            value={key.apiKey}
            onChange={(e) => setKey({ ...key, apiKey: e.target.value })}
          />
          <input
            placeholder="Secret key"
            type="password"
            autoComplete="off"
            value={key.secret}
            onChange={(e) => setKey({ ...key, secret: e.target.value })}
          />
          <input
            placeholder="Passphrase"
            type="password"
            autoComplete="off"
            value={key.passphrase}
            onChange={(e) => setKey({ ...key, passphrase: e.target.value })}
          />
          <button disabled={keys.busy || !key.apiKey || !key.secret || !key.passphrase}>
            {keys.busy ? 'Checking with OKX…' : 'Check and save'}
          </button>
        </form>
        <Note m={keys.msg} />
      </Step>

      <Step n={3} title="Choose a trusted contact" done={Boolean(me?.hasTrustedContact)}>
        <p>
          Your SOS goes to this person. They must start the Glayr bot once. Then send{' '}
          <code>/contact</code> in the Glayr chat and share their contact.
        </p>
        <button className="secondary" onClick={refresh}>
          I've done it, check again
        </button>
      </Step>

      <Step n={4} title="Set a secret SOS word" done={Boolean(me?.hasCodeWord)}>
        <p>Say it in your own voice to send SOS hands-free. Glayr stores only a hash of it.</p>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void codeWord.submit(word, 'Code word saved.');
          }}
        >
          <input
            type="password"
            placeholder="e.g. blue mango"
            autoComplete="off"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            aria-label="SOS code word"
          />
          <button disabled={codeWord.busy || word.trim().length < 4}>Save</button>
        </form>
        <Note m={codeWord.msg} />
      </Step>

      {me?.paired && <ControlCentre onChange={refresh} />}

      <footer>
        <p>
          <b>Glayr cannot move your Stars or gifts.</b> It reads what you forward, checks your
          exchange with a read/trade key, and never sends messages for you without a confirm on the
          glasses.
        </p>
        <p className="muted">Testnet and demo accounts only. Not financial advice.</p>
      </footer>
    </main>
  );
}

interface Policy {
  maxSessionMin: number;
  maxOpenOrders: number;
  bigOrderUsd: number;
  eventAutoPause: boolean;
}
interface ReceiptRow {
  id: number;
  kind: string;
  createdAt: number;
  valid: boolean;
  sha256: string | null;
  verifyUrl: string | null;
}
interface WarningRow {
  risk: string;
  codes: string[];
  createdAt: number;
  evidence: string | null;
}

const when = (t: number) => new Date(t).toLocaleString();

/** Owner-only: trading policy, warnings, receipts, revoke. */
function ControlCentre({ onChange }: { onChange: () => void }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [warnings, setWarnings] = useState<WarningRow[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    api<Policy>('/api/policy')
      .then(setPolicy)
      .catch(() => setPolicy(null));
    api<ReceiptRow[]>('/api/receipts')
      .then(setReceipts)
      .catch(() => setReceipts([]));
    api<WarningRow[]>('/api/warnings')
      .then(setWarnings)
      .catch(() => setWarnings([]));
  }, []);
  useEffect(load, [load]);

  const savePolicy = async (e: FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    try {
      await api('/api/policy', policy);
      setMsg({ ok: true, text: 'Trading policy saved and applied.' });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };

  const revoke = async (what: string, label: string) => {
    if (!(await confirmWithBiometrics(`Confirm: ${label}`))) {
      setMsg({ ok: false, text: 'Not confirmed.' });
      return;
    }
    try {
      const r = await api<{ message: string }>('/api/revoke', { what });
      setMsg({ ok: true, text: r.message });
      onChange();
      load();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };

  return (
    <>
      <section className="step">
        <header>
          <h2>Trading safety policy</h2>
        </header>
        {policy ? (
          <form className="stack" onSubmit={savePolicy}>
            <label>
              End a trading session after (minutes)
              <input
                type="number"
                min={5}
                max={480}
                value={policy.maxSessionMin}
                onChange={(e) => setPolicy({ ...policy, maxSessionMin: Number(e.target.value) })}
              />
            </label>
            <label>
              Refuse to arm with more open orders than
              <input
                type="number"
                min={1}
                max={50}
                value={policy.maxOpenOrders}
                onChange={(e) => setPolicy({ ...policy, maxOpenOrders: Number(e.target.value) })}
              />
            </label>
            <label>
              Orders from this size (USD) need a hold on the glasses
              <input
                type="number"
                min={10}
                max={100000}
                value={policy.bigOrderUsd}
                onChange={(e) => setPolicy({ ...policy, bigOrderUsd: Number(e.target.value) })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={policy.eventAutoPause}
                onChange={(e) => setPolicy({ ...policy, eventAutoPause: e.target.checked })}
              />
              Pause entry orders around market-moving events (keeps stops; you re-arm)
            </label>
            <button>Save policy</button>
          </form>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </section>

      <Preferences />

      <section className="step">
        <header>
          <h2>Recent warnings</h2>
        </header>
        {warnings.length === 0 ? (
          <p className="muted">No scam warnings yet.</p>
        ) : (
          <ul className="list">
            {warnings.map((w, i) => (
              <li key={i}>
                <b>{w.risk}</b> · {w.codes.join(', ')}
                <br />
                <span className="muted">{when(w.createdAt)}</span>
                {w.evidence && <p className="evidence">{w.evidence}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="step">
        <header>
          <h2>Signed receipts</h2>
        </header>
        {receipts.length === 0 ? (
          <p className="muted">No receipts yet.</p>
        ) : (
          <ul className="list">
            {receipts.map((r) => (
              <li key={r.id}>
                <b>#{r.id}</b> {r.kind.replace(/_/g, ' ')} ·{' '}
                {r.valid ? '✓ signature valid' : '✗ invalid'}
                <br />
                <span className="muted">
                  {when(r.createdAt)} · SHA-256 {r.sha256?.slice(0, 12)}…
                </span>
                {r.verifyUrl && (
                  <>
                    {' '}
                    ·{' '}
                    <a href={r.verifyUrl} target="_blank" rel="noreferrer">
                      verify
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="step">
        <header>
          <h2>Revoke access</h2>
        </header>
        <p>
          Each change is immediate. Glayr asks for your fingerprint or face first where your phone
          supports it.
        </p>
        <div className="buttons">
          <button
            className="secondary"
            onClick={() => void revoke('okx', 'delete the exchange key')}
          >
            Delete exchange key
          </button>
          <button
            className="secondary"
            onClick={() => void revoke('codeword', 'remove the SOS word')}
          >
            Remove SOS word
          </button>
          <button
            className="secondary"
            onClick={() => void revoke('contact', 'remove the trusted contact')}
          >
            Remove trusted contact
          </button>
          <button className="danger" onClick={() => void revoke('pairing', 'unpair the glasses')}>
            Unpair glasses
          </button>
        </div>
      </section>
      {msg && (
        <p className={msg.ok ? 'ok' : 'err'} role="status">
          {msg.text}
        </p>
      )}
    </>
  );
}

interface Prefs {
  nameThreshold: number;
  payWindowMin: number;
  holdSeconds: number;
  voiceSos: boolean;
  screeningPaused: boolean;
}
interface SettingsResponse {
  prefs: Prefs;
  chatAutomation: { connected: boolean; canReply: boolean; chatsScreened: number };
}

/** Payment verification, confirmations and voice, and the chats Glayr screens (Chat Automation). */
function Preferences() {
  const [s, setS] = useState<SettingsResponse | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    api<SettingsResponse>('/api/settings')
      .then(setS)
      .catch(() => setS(null));
  }, []);
  if (!s) return null;
  const p = s.prefs;
  const set = (patch: Partial<Prefs>) => setS({ ...s, prefs: { ...p, ...patch } });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!(await confirmWithBiometrics('Confirm changing Glayr settings'))) {
      setMsg({ ok: false, text: 'Not confirmed.' });
      return;
    }
    try {
      await api('/api/settings', p);
      setMsg({ ok: true, text: 'Settings saved and applied.' });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };
  const c = s.chatAutomation;
  return (
    <>
      <section className="step">
        <header>
          <h2>Your chats (Chat Automation)</h2>
        </header>
        <p>
          {c.connected
            ? `Connected · ${c.chatsScreened} chat(s) screened · ${c.canReply ? 'can send replies you approve on the glasses' : 'read only'}`
            : 'Not connected.'}
        </p>
        <p className="muted">
          Choose which chats Glayr may screen in Telegram: Settings → Telegram Business → Chatbots →
          add this bot. Telegram requires Premium for this. Glayr cannot move your Stars or gifts.
        </p>
      </section>

      <section className="step">
        <header>
          <h2>Payment verification and confirmations</h2>
        </header>
        <form className="stack" onSubmit={save}>
          <label>
            Payer name must match the buyer at least ({p.nameThreshold.toFixed(2)})
            <input
              type="range"
              min={0.8}
              max={0.95}
              step={0.01}
              value={p.nameThreshold}
              onChange={(e) => set({ nameThreshold: Number(e.target.value) })}
            />
          </label>
          <label>
            Time a P2P buyer has to pay (minutes)
            <input
              type="number"
              min={5}
              max={120}
              value={p.payWindowMin}
              onChange={(e) => set({ payWindowMin: Number(e.target.value) })}
            />
          </label>
          <label>
            Confirming hold on the glasses (seconds)
            <input
              type="number"
              min={1}
              max={3}
              step={0.5}
              value={p.holdSeconds}
              onChange={(e) => set({ holdSeconds: Number(e.target.value) })}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={p.voiceSos}
              onChange={(e) => set({ voiceSos: e.target.checked })}
            />
            Listen for my spoken SOS word (my own voice only)
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={p.screeningPaused}
              onChange={(e) => set({ screeningPaused: e.target.checked })}
            />
            Pause screening my chats
          </label>
          <button>Save settings</button>
        </form>
        {msg && (
          <p className={msg.ok ? 'ok' : 'err'} role="status">
            {msg.text}
          </p>
        )}
      </section>
    </>
  );
}
