/**
 * BSC testnet reader for Glayr Meet (CLAUDE.md P1-5).
 * VERIFIED: node_modules/viem/_types — createPublicClient, http, getChainId, getBlockNumber,
 *   getBlock({ blockNumber, includeTransactions }), getTransactionReceipt({ hash }), decodeEventLog, parseAbi.
 * VERIFIED (2026-11-28): eth_getLogs on the official testnet RPCs answers "-32005 limit exceeded" even for one
 *   block, so transfers are found by reading each new block's transactions to the token contract and decoding
 *   `Transfer` from their receipts (docs/PLAN.md, Phase 2).
 */
import { assertAllowedUrl, assertBscTestnetChainId } from '@glayr/shared';
import {
  createPublicClient,
  decodeEventLog,
  getAddress,
  http,
  parseAbi,
  type Hex,
  type PublicClient,
} from 'viem';

export const ERC20_TRANSFER_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

export interface TokenTransfer {
  from: Hex;
  to: Hex;
  value: bigint;
  txHash: Hex;
  blockNumber: bigint;
}

/** The few client calls the reader needs (a viem PublicClient satisfies it; tests pass a fake). */
export interface ChainClient {
  getChainId(): Promise<number>;
  getBlockNumber(): Promise<bigint>;
  getBlock(a: { blockNumber: bigint; includeTransactions: true }): Promise<{
    transactions: ReadonlyArray<{ hash: Hex; to: Hex | null }>;
  }>;
  getTransactionReceipt(a: { hash: Hex }): Promise<{
    status: 'success' | 'reverted';
    blockNumber: bigint;
    logs: ReadonlyArray<{ address: Hex; data: Hex; topics: readonly Hex[] }>;
  }>;
}

export class BscTestnetReader {
  private readonly client: ChainClient;
  private readonly token: Hex;
  private checked = false;

  constructor(opts: { rpcUrl?: string; token: string; client?: ChainClient }) {
    if (!opts.client) {
      if (!opts.rpcUrl) throw new Error('BSC testnet RPC URL missing');
      assertAllowedUrl(opts.rpcUrl, 'bsc');
    }
    this.token = getAddress(opts.token);
    this.client =
      opts.client ??
      (createPublicClient({
        transport: http(opts.rpcUrl),
        cacheTime: 0, // Meet polls every 3 s: never reuse a cached block number
      }) as unknown as PublicClient as unknown as ChainClient);
  }

  /** Refuses anything that is not BSC testnet (chainId 97), once, before the first read. */
  private async ensureTestnet(): Promise<void> {
    if (this.checked) return;
    assertBscTestnetChainId(await this.client.getChainId());
    this.checked = true;
  }

  async head(): Promise<bigint> {
    await this.ensureTestnet();
    return this.client.getBlockNumber();
  }

  /** Successful token transfers to `to` in block `n`. */
  async transfersTo(n: bigint, to: string): Promise<TokenTransfer[]> {
    await this.ensureTestnet();
    const want = getAddress(to);
    const block = await this.client.getBlock({ blockNumber: n, includeTransactions: true });
    const out: TokenTransfer[] = [];
    for (const tx of block.transactions) {
      if (!tx.to || getAddress(tx.to) !== this.token) continue;
      const r = await this.client.getTransactionReceipt({ hash: tx.hash });
      if (r.status !== 'success') continue;
      for (const log of r.logs) {
        if (getAddress(log.address) !== this.token) continue;
        try {
          const ev = decodeEventLog({
            abi: ERC20_TRANSFER_ABI,
            data: log.data,
            topics: log.topics as [Hex, ...Hex[]],
          });
          if (ev.eventName !== 'Transfer' || getAddress(ev.args.to) !== want) continue;
          out.push({
            from: getAddress(ev.args.from),
            to: want,
            value: ev.args.value,
            txHash: tx.hash,
            blockNumber: r.blockNumber,
          });
        } catch {
          // not a Transfer log
        }
      }
    }
    return out;
  }
}
