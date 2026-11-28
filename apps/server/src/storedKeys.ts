/**
 * The newest OKX demo key added in the Mini App (P1-1), decrypted with MASTER_KEY. Single-user demo: the server
 * trades with one account, so it takes the newest key whoever added it. Returns undefined when
 * there is none or it cannot be opened (wrong master key, edited row): the caller then uses .env.
 */
import type { DB } from './db.ts';
import { open } from './secretBox.ts';

export interface OkxCreds {
  apiKey: string;
  secret: string;
  passphrase: string;
}

export function latestStoredOkxKey(db: DB, masterKey: Uint8Array): OkxCreds | undefined {
  const row = db
    .prepare(
      "SELECT user_id u, enc_blob b FROM exchange_keys WHERE exchange = 'okx-demo' ORDER BY id DESC LIMIT 1",
    )
    .get() as { u: number; b: string } | undefined;
  if (!row) return undefined;
  try {
    const c = JSON.parse(open(masterKey, row.b, `user:${row.u}:okx-demo`)) as Partial<OkxCreds>;
    return c.apiKey && c.secret && c.passphrase
      ? { apiKey: c.apiKey, secret: c.secret, passphrase: c.passphrase }
      : undefined;
  } catch {
    return undefined;
  }
}
