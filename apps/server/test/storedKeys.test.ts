import { describe, expect, it } from 'vitest';
import { openDb, upsertUser } from '../src/db.ts';
import { seal } from '../src/secretBox.ts';
import { latestStoredOkxKey } from '../src/storedKeys.ts';

const K = new Uint8Array(32).fill(3);
const creds = { apiKey: 'k', secret: 's', passphrase: 'p#1' };

describe('latestStoredOkxKey', () => {
  it('returns the newest key, decrypted', () => {
    const db = openDb(':memory:');
    const u = upsertUser(db, 1001, 1);
    const ins = db.prepare(
      "INSERT INTO exchange_keys (user_id, exchange, enc_blob, perms_checked, created_at) VALUES (?, 'okx-demo', ?, 'read_only,trade', 1)",
    );
    ins.run(u, seal(K, JSON.stringify({ ...creds, apiKey: 'old' }), `user:${u}:okx-demo`));
    ins.run(u, seal(K, JSON.stringify(creds), `user:${u}:okx-demo`));
    expect(latestStoredOkxKey(db, K)).toEqual(creds);
  });
  it('none stored, wrong master key or wrong owner → undefined (caller falls back to .env)', () => {
    const db = openDb(':memory:');
    expect(latestStoredOkxKey(db, K)).toBeUndefined();
    const u = upsertUser(db, 1001, 1);
    db.prepare(
      "INSERT INTO exchange_keys (user_id, exchange, enc_blob, perms_checked, created_at) VALUES (?, 'okx-demo', ?, '', 1)",
    ).run(u, seal(K, JSON.stringify(creds), 'user:999:okx-demo'));
    expect(latestStoredOkxKey(db, K)).toBeUndefined();
    expect(latestStoredOkxKey(db, new Uint8Array(32).fill(4))).toBeUndefined();
  });
});
