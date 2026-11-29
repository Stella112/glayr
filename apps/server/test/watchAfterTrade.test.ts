import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { TradeEngine } from '../src/engines/trade.ts';
import { MockWalletHistoryAdapter } from '../src/engines/truth.ts';
import { GlayrRuntime } from '../src/runtime.ts';

describe('Watch alert right after a Trade away report', () => {
  it('keeps the Watch alert on screen', async () => {
    let clock = 1_800_000_000_000;
    const ex = {
      label: 'OKX demo',
      asset: 'BTC-USDT',
      minWindowS: 10,
      maxWindowS: 120,
      open: 2,
      async checkReady() {
        return { ok: true as const };
      },
      async heartbeat() {},
      async disarm() {},
      async cancelAllNow() {
        const n = this.open;
        this.open = 0;
        return { cancelled: n };
      },
      async snapshot() {
        return { openOrders: this.open, positionsOpen: 0, price: 60000 };
      },
      async balances() {
        return [];
      },
      async listPending() {
        return [];
      },
    };
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
      explicitRearm: true,
    });
    const shown: string[] = [];
    let pairLine = '';
    const rt = new GlayrRuntime({
      db: openDb(':memory:'),
      now: () => clock,
      notifier: { send: async () => {} },
      sendToGlasses: (_id, m) => {
        if (m.type === 'screen') {
          shown.push(`${m.screen}:${m.lines[0]}`);
          if (m.screen === 'PAIR') pairLine = m.lines[1] ?? '';
        }
      },
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
    });
    const id = rt.hello();
    const code = pairLine.replace(/\D/g, '');
    rt.pair(1001, code);
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    await rt.arm();
    rt.sim.wearing = false;
    clock += 5000;
    await rt.presence(id, null, 'none');
    rt.sim.wearing = true;
    clock += 5000;
    await rt.presence(id, null, 'none');
    await rt.tick();
    await rt.input(id, 'tap');
    await rt.disarm();
    rt.watchUpdate(
      {
        ts: clock,
        baseline: false,
        total: 10,
        added: 252,
        removed: 0,
        examples: ['x.com'],
        bySource: { scamsniffer: 252, metamask: 0 },
      },
      'post',
    );
    for (let i = 0; i < 3; i++) {
      clock += 5000;
      await rt.presence(id, null, 'none');
      await rt.tick();
    }
    console.log(shown.slice(-6).join('  →  '));
    expect(rt.currentScreen().screen).toBe('ALERT');
  });
});
