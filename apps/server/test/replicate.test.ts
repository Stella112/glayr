import { describe, expect, it } from 'vitest';
import { audit, openDb } from '../src/db.ts';
import { SupabaseReplicator } from '../src/replicate.ts';

const URL_OK = 'https://abcdefghijklmnopqrst.supabase.co';

function fake(status = 201) {
  const calls: Array<{ url: string; headers: Headers; body: unknown[] }> = [];
  const f = (async (url: URL | string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    });
    return new Response(null, { status });
  }) as typeof fetch;
  return { f, calls };
}

describe('SupabaseReplicator', () => {
  it('copies new audit rows once, with apikey and merge-duplicates', async () => {
    const db = openDb(':memory:');
    audit(db, 'tg:1', 'ARMED', { x: 1 }, 1000);
    audit(db, 'tg:1', 'DISARMED', {}, 2000);
    const { f, calls } = fake();
    const r = new SupabaseReplicator(db, { url: URL_OK, key: 'sb_secret_test', fetch: f });
    expect(await r.syncOnce()).toMatchObject({ audit: 2, receipts: 0, evidence: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${URL_OK}/rest/v1/glayr_audit`);
    expect(calls[0]!.headers.get('apikey')).toBe('sb_secret_test');
    expect(calls[0]!.headers.get('authorization')).toBeNull();
    expect(calls[0]!.headers.get('prefer')).toContain('resolution=merge-duplicates');
    expect(calls[0]!.body).toHaveLength(2);
    expect(JSON.stringify(calls[0]!.body)).not.toContain('tg:1');
    expect(await r.syncOnce()).toMatchObject({ audit: 0 });
    audit(db, 'tg:1', 'KILL', {}, 3000);
    await r.syncOnce();
    expect(calls.at(-1)!.body).toEqual([expect.objectContaining({ action: 'KILL', ts: 3000 })]);
  });

  it('a failed upload keeps the cursor, so the rows are sent again', async () => {
    const db = openDb(':memory:');
    audit(db, 'a', 'X', {}, 1);
    await expect(
      new SupabaseReplicator(db, { url: URL_OK, key: 'k', fetch: fake(500).f }).syncOnce(),
    ).rejects.toThrow(/500/);
    const ok = fake();
    await new SupabaseReplicator(db, { url: URL_OK, key: 'k', fetch: ok.f }).syncOnce();
    expect(ok.calls[0]!.body).toHaveLength(1);
  });

  it('refuses a host that is not a Supabase project', () => {
    expect(
      () =>
        new SupabaseReplicator(openDb(':memory:'), { url: 'https://evil.example.com', key: 'k' }),
    ).toThrow(/allowlist/);
  });
});
