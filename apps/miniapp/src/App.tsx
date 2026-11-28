/**
 * Glayr Mini App (CLAUDE.md P1-1): a thin client. It sends Telegram's raw initData with every request; the
 * server validates it, checks key permissions and stores secrets encrypted. Nothing secret comes back here.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';

interface TelegramWebApp {
  initData: string;
  ready?: () => void;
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
    (k) => api('/api/keys/okx', k),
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
        {me?.okxKey && <p className="ok">Saved · permissions: {me.okxKey.perms.join(', ')}</p>}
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
