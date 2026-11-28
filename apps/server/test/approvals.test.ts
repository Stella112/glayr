import { describe, expect, it } from 'vitest';
import { Approvals, orderBinding } from '../src/approvals.ts';
import { openDb } from '../src/db.ts';

describe('single-use approval tokens', () => {
  const b = orderBinding('buy', '0.01', '60000', 600);
  it('works once, for the exact action and amount', () => {
    const a = new Approvals(openDb(':memory:'));
    const t = a.issue('order', b, 1000, 30_000);
    expect(a.consume(t, 'order', orderBinding('buy', '0.02', '60000', 1200), 2000)).toEqual({
      ok: false,
      reason: 'MISMATCH',
    });
    expect(a.consume(t, 'reply', b, 2000)).toMatchObject({ reason: 'MISMATCH' });
    expect(a.consume(t, 'order', b, 2000)).toEqual({ ok: true });
    expect(a.consume(t, 'order', b, 2000)).toEqual({ ok: false, reason: 'USED' });
  });
  it('expires, and unknown tokens fail', () => {
    const a = new Approvals(openDb(':memory:'));
    const t = a.issue('order', b, 1000, 30_000);
    expect(a.consume(t, 'order', b, 40_000)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(a.consume('deadbeef', 'order', b, 2000)).toEqual({ ok: false, reason: 'UNKNOWN' });
  });
  it('stores only the token hash', () => {
    const db = openDb(':memory:');
    const t = new Approvals(db).issue('order', b, 1000, 30_000);
    expect(JSON.stringify(db.prepare('SELECT * FROM approvals').all())).not.toContain(t);
  });
});
