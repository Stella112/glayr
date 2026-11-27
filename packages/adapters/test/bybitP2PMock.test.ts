import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BybitP2PMockAdapter,
  P2P_STATUS_WAITING_FOR_SELLER_RELEASE,
  fiatToMinor,
} from '../src/bybitP2PMock.ts';

const schema = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../fixtures/bybit-p2p/schema.json'), 'utf8'),
) as {
  endpoints: { pendingOrders: { result: { items: Record<string, unknown> } } };
  envelope: { fields: string[] };
};

describe('BybitP2PMockAdapter (MOCK)', () => {
  const now = 1_800_000_000_000;

  it('only emits documented item fields', () => {
    const p2p = new BybitP2PMockAdapter();
    const item = p2p.createSellOrder({
      fiatAmount: 250_000,
      currencyId: 'NGN',
      tokenId: 'USDT',
      buyerRealName: 'Ada Okafor',
      now,
    });
    const documented = Object.keys(schema.endpoints.pendingOrders.result.items);
    for (const k of Object.keys(item)) expect(documented).toContain(k);
    expect(item.status).toBe(P2P_STATUS_WAITING_FOR_SELLER_RELEASE);
  });

  it('envelope has the documented top-level fields', () => {
    const p2p = new BybitP2PMockAdapter();
    const r = p2p.pendingSimplifyList({ page: 1, size: 10 }, now);
    expect(Object.keys(r).sort()).toEqual([...schema.envelope.fields].sort());
  });

  it('lists, finishes once, then refuses', () => {
    const p2p = new BybitP2PMockAdapter();
    const { id } = p2p.createSellOrder({
      fiatAmount: 1000,
      currencyId: 'NGN',
      tokenId: 'USDT',
      buyerRealName: 'X Y',
      now,
    });
    expect(p2p.pendingSimplifyList({ page: 1, size: 30 }, now).result.count).toBe(1);
    expect(p2p.finish({ orderId: id }, now)).toMatchObject({ ret_code: 0, result: null });
    expect(p2p.finish({ orderId: id }, now).ret_code).toBe(1);
    expect(p2p.orderInfo({ orderId: id }, now).result).toBeNull();
  });

  it('caps page size at 30 (documented max)', () => {
    const p2p = new BybitP2PMockAdapter();
    for (let i = 0; i < 35; i++)
      p2p.createSellOrder({
        fiatAmount: 1,
        currencyId: 'NGN',
        tokenId: 'USDT',
        buyerRealName: 'A B',
        now: now + i,
      });
    expect(p2p.pendingSimplifyList({ page: 1, size: 100 }, now).result.items).toHaveLength(30);
  });

  it('fiatToMinor', () => {
    expect(fiatToMinor('250000.00')).toBe(25_000_000);
    expect(fiatToMinor('12.5')).toBe(1250);
    expect(fiatToMinor('7')).toBe(700);
  });
});
