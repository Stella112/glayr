/**
 * BscTestnetReader against a real EVM: a local Anvil chain started with --chain-id 97, the compiled tUSDT
 * (contracts/out) deployed to it, then mint + transfers. Skips when anvil or the build output is missing.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BscTestnetReader, type ChainClient } from '../src/bsc.ts';

const ART = resolve(import.meta.dirname, '../../../contracts/out/TUSDT.sol/TUSDT.json');
const ANVIL = [
  join(homedir(), '.foundry/bin/anvil.exe'),
  join(homedir(), '.foundry/bin/anvil'),
  'anvil',
].find((p) => (p === 'anvil' ? spawnSync('anvil', ['--version']).status === 0 : existsSync(p)));
const PORT = 18545;
// Throwaway keys made for this run; funded only on the local Anvil chain (anvil_setBalance).
const DEPLOYER = privateKeyToAccount(generatePrivateKey());
const PAYER = privateKeyToAccount(generatePrivateKey());
const STRANGER = privateKeyToAccount(generatePrivateKey());
const RECEIVER = '0x000000000000000000000000000000000000dEaD' as const;

const run = Boolean(ANVIL) && existsSync(ART);
const local = defineChain({
  id: 97,
  name: 'anvil-97',
  nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
  rpcUrls: { default: { http: [`http://127.0.0.1:${PORT}`] } },
});

let anvil: ChildProcess | undefined;
let token: Hex;
let mintBlock: bigint;
let payBlock: bigint;
let strangerBlock: bigint;
const pub = createPublicClient({ chain: local, transport: http(), cacheTime: 0 });

beforeAll(async () => {
  if (!run) return;
  anvil = spawn(ANVIL!, ['--chain-id', '97', '--port', String(PORT), '--silent'], {
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try {
      await pub.getBlockNumber();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  for (const a of [DEPLOYER, PAYER, STRANGER]) {
    await pub.request({
      method: 'anvil_setBalance' as never,
      params: [a.address, '0x56BC75E2D63100000'] as never, // 100 local tBNB
    });
  }
  const art = JSON.parse(readFileSync(ART, 'utf8')) as {
    abi: unknown[];
    bytecode: { object: Hex };
  };
  const w = (a: typeof DEPLOYER) =>
    createWalletClient({ account: a, chain: local, transport: http() });
  const deployHash = await w(DEPLOYER).deployContract({
    abi: art.abi,
    bytecode: art.bytecode.object,
  });
  token = (await pub.waitForTransactionReceipt({ hash: deployHash })).contractAddress!;
  const call = async (a: typeof DEPLOYER, fn: string, args: unknown[]) => {
    const h = await w(a).writeContract({ address: token, abi: art.abi, functionName: fn, args });
    return (await pub.waitForTransactionReceipt({ hash: h })).blockNumber;
  };
  await call(DEPLOYER, 'mint', [PAYER.address, 100_000_000n]);
  await call(DEPLOYER, 'mint', [STRANGER.address, 50_000_000n]);
  mintBlock = await call(DEPLOYER, 'mint', [RECEIVER, 1n]);
  payBlock = await call(PAYER, 'transfer', [RECEIVER, 25_000_000n]);
  strangerBlock = await call(STRANGER, 'transfer', [RECEIVER, 25_000_000n]);
}, 60_000);

afterAll(() => anvil?.kill());

describe.skipIf(!run)(
  'BscTestnetReader on a local chain (id 97) with the real tUSDT bytecode',
  () => {
    const reader = () => new BscTestnetReader({ token, client: pub as unknown as ChainClient });

    it('finds the payment to the receiver with sender, amount and block', async () => {
      const t = await reader().transfersTo(payBlock, RECEIVER);
      expect(t).toHaveLength(1);
      expect(t[0]).toMatchObject({
        from: PAYER.address,
        value: 25_000_000n,
        blockNumber: payBlock,
      });
    });

    it('reports a transfer from another wallet with its real sender', async () => {
      const t = await reader().transfersTo(strangerBlock, RECEIVER);
      expect(t[0]?.from).toBe(STRANGER.address);
    });

    it('a mint shows the zero address as sender', async () => {
      const t = await reader().transfersTo(mintBlock, RECEIVER);
      expect(t[0]?.from).toBe('0x0000000000000000000000000000000000000000');
    });

    it('ignores transfers to other addresses', async () => {
      expect(await reader().transfersTo(payBlock, PAYER.address)).toEqual([]);
    });

    it('head() returns the latest block', async () => {
      expect(await reader().head()).toBeGreaterThanOrEqual(strangerBlock);
    });
  },
);

describe('BscTestnetReader safety', () => {
  it('refuses a chain that is not BSC testnet', async () => {
    const fake = { getChainId: async () => 56 } as unknown as ChainClient;
    const r = new BscTestnetReader({ token: RECEIVER, client: fake });
    await expect(r.head()).rejects.toThrow(/97/);
  });
  it('refuses a mainnet RPC URL', () => {
    expect(
      () => new BscTestnetReader({ rpcUrl: 'https://bsc-dataseed.bnbchain.org', token: RECEIVER }),
    ).toThrow();
  });
});
