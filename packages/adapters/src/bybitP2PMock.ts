/**
 * MOCK Bybit P2P adapter (CLAUDE.md §4 P0-4). Bybit P2P needs General Advertiser status and has no testnet, so
 * Glayr serves the documented shapes locally. Field names only from fixtures/bybit-p2p/schema.json, copied from:
 * VERIFIED: https://bybit-exchange.github.io/docs/p2p/order/pending-order (POST /v5/p2p/order/pending/simplifyList)
 * VERIFIED: https://bybit-exchange.github.io/docs/p2p/order/order-detail (POST /v5/p2p/order/info)
 * VERIFIED: https://bybit-exchange.github.io/docs/p2p/order/release-digital-asset (POST /v5/p2p/order/finish)
 * Status 20 = "waiting for seller release". The docs list no "completed" status code, so a released order is
 * removed from the pending list instead of being given an invented status.
 */

export const P2P_STATUS_WAITING_FOR_SELLER_RELEASE = 20;
export const BYBIT_P2P_IS_MOCK = true;

export interface BybitP2POrderItem {
  id: string;
  side: number; // 0 Buy, 1 Sell
  tokenId: string;
  orderType: string;
  amount: string; // fiat amount, e.g. "250000.00"
  currencyId: string;
  price: string;
  fee: string;
  targetNickName: string;
  targetUserId: string;
  targetUserMaskId: string;
  status: number;
  createDate: string; // ms as string
  transferLastSeconds: string;
  userId: string;
  sellerRealName: string;
  buyerRealName: string;
  extension: { isDelayWithdraw: boolean; delayTime: string; startTime: string };
}

interface Envelope<T> {
  ret_code: number;
  ret_msg: string;
  result: T;
  ext_code: string;
  ext_info: Record<string, never>;
  time_now: string;
}

const envelope = <T>(result: T, now: number): Envelope<T> => ({
  ret_code: 0,
  ret_msg: 'SUCCESS',
  result,
  ext_code: '',
  ext_info: {},
  time_now: String(now / 1000),
});

export class BybitP2PMockAdapter {
  readonly isMock = true;
  private readonly orders = new Map<string, BybitP2POrderItem>();
  private seq = 1;

  /** Demo helper: a buyer opens an order; the seller (Glayr user) must release crypto after payment. */
  createSellOrder(o: {
    fiatAmount: number;
    currencyId: string;
    tokenId: string;
    buyerRealName: string;
    now: number;
    payWindowS?: number;
  }): BybitP2POrderItem {
    const id = `MOCK-${o.now}-${this.seq++}`;
    const item: BybitP2POrderItem = {
      id,
      side: 1,
      tokenId: o.tokenId,
      orderType: 'ORIGIN',
      amount: o.fiatAmount.toFixed(2),
      currencyId: o.currencyId,
      price: '0',
      fee: '0',
      targetNickName: 'mock-buyer',
      targetUserId: 'mock-buyer-uid',
      targetUserMaskId: 'mock-mask',
      status: P2P_STATUS_WAITING_FOR_SELLER_RELEASE,
      createDate: String(o.now),
      transferLastSeconds: String(o.payWindowS ?? 900),
      userId: 'mock-seller-uid',
      sellerRealName: 'MOCK SELLER',
      buyerRealName: o.buyerRealName,
      extension: { isDelayWithdraw: false, delayTime: '0', startTime: '0' },
    };
    this.orders.set(id, item);
    return item;
  }

  /** POST /v5/p2p/order/pending/simplifyList */
  pendingSimplifyList(
    req: { page: number; size: number },
    now: number,
  ): Envelope<{ count: number; items: BybitP2POrderItem[] }> {
    const items = [...this.orders.values()];
    const size = Math.min(Math.max(1, req.size), 30);
    const start = (Math.max(1, req.page) - 1) * size;
    return envelope({ count: items.length, items: items.slice(start, start + size) }, now);
  }

  /** POST /v5/p2p/order/info (subset: fields shared with the pending list) */
  orderInfo(req: { orderId: string }, now: number): Envelope<BybitP2POrderItem | null> {
    return envelope(this.orders.get(req.orderId) ?? null, now);
  }

  /** POST /v5/p2p/order/finish — documented response: result null. */
  finish(req: { orderId: string }, now: number): Envelope<null> {
    const o = this.orders.get(req.orderId);
    if (!o) return { ...envelope(null, now), ret_code: 1, ret_msg: 'MOCK: order not found' };
    if (o.status !== P2P_STATUS_WAITING_FOR_SELLER_RELEASE) {
      return {
        ...envelope(null, now),
        ret_code: 1,
        ret_msg: 'MOCK: order not waiting for release',
      };
    }
    this.orders.delete(req.orderId);
    return envelope(null, now);
  }
}

/** Bybit amounts are fiat strings with 2 decimals; convert to minor units (kobo). */
export function fiatToMinor(amount: string): number {
  const [whole = '0', frac = ''] = amount.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}
