// Public receipt verifier. Asks the Glayr server (GET /verify/:id?sig=…) on the server side, and links the
// Ed25519 public key so anyone can check a receipt without trusting this page.
const API = process.env.GLAYR_API_URL ?? 'https://app.glayr.xyz';

interface VerifyResult {
  valid: boolean;
  reason?: string;
  kind?: string;
  sha256?: string;
  createdAt?: number;
  payload?: unknown;
}

async function check(id: string, sig: string): Promise<VerifyResult> {
  if (!/^\d{1,12}$/.test(id)) return { valid: false, reason: 'Receipt number must be digits.' };
  const url = `${API}/verify/${id}${sig ? `?sig=${encodeURIComponent(sig)}` : ''}`;
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return (await res.json()) as VerifyResult;
  } catch {
    return { valid: false, reason: 'The Glayr server could not be reached. Try again.' };
  }
}

export default async function Verify({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; sig?: string }>;
}) {
  const { id = '', sig = '' } = await searchParams;
  const result = id ? await check(id, sig.trim()) : undefined;
  return (
    <>
      <h1>Verify a receipt</h1>
      <p className="lead">
        Paste the receipt number and signature from a GLAYR Telegram receipt. A receipt that was
        changed after signing fails.
      </p>
      <form method="get">
        <input
          name="id"
          placeholder="Receipt number"
          defaultValue={id}
          inputMode="numeric"
          required
        />
        <input name="sig" placeholder="Signature (from the verify link)" defaultValue={sig} />
        <button type="submit">Verify</button>
      </form>
      {result && (
        <>
          <p className={result.valid ? 'ok' : 'err'}>
            <strong>
              {result.valid ? '✓ Valid: signed by GLAYR and unchanged.' : '✗ Not valid.'}
            </strong>{' '}
            {result.reason ?? ''}
          </p>
          {result.valid && <pre>{JSON.stringify(result, null, 2)}</pre>}
        </>
      )}
      <p className="muted">
        Check it yourself: the Ed25519 public key is at{' '}
        <a href={`${API}/receipts/public-key`}>{API}/receipts/public-key</a>. Receipts carry masked
        data only.
      </p>
    </>
  );
}
