#!/usr/bin/env node
/**
 * Glayr Meet setup on BSC TESTNET ONLY (chainId 97). Run from the repo root:
 *   pnpm meet status                 deployer address, tBNB balance, token
 *   pnpm meet deploy                 deploy tUSDT (contracts/out) and write TUSDT_ADDRESS + MEET_RECEIVE_ADDRESS
 *   pnpm meet mint <0xaddress> <n>   mint n tUSDT (test token, no value) to an address
 *   pnpm meet payer [n]              demo payer test wallet: key to .env, 0.001 tBNB gas, mint n tUSDT (default 500)
 *   pnpm meet pay <n> [0xTo]         the demo payer sends n tUSDT (default to MEET_RECEIVE_ADDRESS)
 * Reads BSC_TESTNET_PRIVATE_KEY / BSC_TESTNET_RPC_URL from .env. Never prints the private key.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  http,
  parseEther,
  parseUnits,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import { assertAllowedUrl, assertBscTestnetChainId, parseDotEnv } from '@glayr/shared';

const ROOT = resolve(import.meta.dirname, '../../..');
const ENV = resolve(ROOT, '.env');
const env = parseDotEnv(readFileSync(ENV, 'utf8'));
const rpc = env.BSC_TESTNET_RPC_URL;
const pk = env.BSC_TESTNET_PRIVATE_KEY;
if (!rpc || !/^0x[0-9a-fA-F]{64}$/.test(pk ?? ''))
  throw new Error('BSC_TESTNET_RPC_URL / BSC_TESTNET_PRIVATE_KEY missing in .env');
assertAllowedUrl(rpc, 'bsc');

const account = privateKeyToAccount(pk);
const pub = createPublicClient({ chain: bscTestnet, transport: http(rpc) });
const wallet = createWalletClient({ account, chain: bscTestnet, transport: http(rpc) });
assertBscTestnetChainId(await pub.getChainId());

const art = JSON.parse(readFileSync(resolve(ROOT, 'contracts/out/TUSDT.sol/TUSDT.json'), 'utf8'));
const setEnv = (k, v) => {
  let t = readFileSync(ENV, 'utf8');
  const re = new RegExp(`^${k}=.*$`, 'm');
  t = re.test(t) ? t.replace(re, `${k}=${v}`) : `${t.replace(/\s*$/, '')}\n${k}=${v}\n`;
  writeFileSync(ENV, t);
};

const [cmd, a1, a2] = process.argv.slice(2);
const bal = await pub.getBalance({ address: account.address });
console.log(`chain 97 (BSC testnet) · deployer ${account.address} · ${formatEther(bal)} tBNB`);

if (cmd === 'deploy') {
  if (env.TUSDT_ADDRESS) {
    console.log(
      `tUSDT already deployed at ${env.TUSDT_ADDRESS} (clear TUSDT_ADDRESS in .env to redeploy)`,
    );
  } else {
    if (bal === 0n)
      throw new Error('deployer has 0 tBNB: fund it from the BNB testnet faucet first');
    const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode.object });
    console.log(`deploy tx ${hash}`);
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== 'success' || !r.contractAddress) throw new Error('deploy failed');
    setEnv('TUSDT_ADDRESS', r.contractAddress);
    if (!env.MEET_RECEIVE_ADDRESS) setEnv('MEET_RECEIVE_ADDRESS', account.address);
    console.log(`tUSDT deployed at ${r.contractAddress} (block ${r.blockNumber}); written to .env`);
  }
} else if (cmd === 'mint') {
  if (!env.TUSDT_ADDRESS) throw new Error('deploy first');
  if (!/^0x[0-9a-fA-F]{40}$/.test(a1 ?? '') || !a2)
    throw new Error('usage: pnpm meet mint 0x<address> <amount>');
  const hash = await wallet.writeContract({
    address: env.TUSDT_ADDRESS,
    abi: art.abi,
    functionName: 'mint',
    args: [a1, parseUnits(a2, 6)],
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`minted ${a2} tUSDT to ${a1}: ${r.status} (tx ${hash})`);
} else if (cmd === 'payer') {
  // Demo payer ("the other side" at a meet): a separate TESTNET wallet. Its key is written to .env only.
  if (!env.TUSDT_ADDRESS) throw new Error('deploy first');
  let payerKey = env.MEET_PAYER_PRIVATE_KEY;
  if (!/^0x[0-9a-fA-F]{64}$/.test(payerKey ?? '')) {
    payerKey = generatePrivateKey();
    setEnv('MEET_PAYER_PRIVATE_KEY', payerKey);
    console.log('new payer test wallet created; key written to .env (not printed)');
  }
  const payer = privateKeyToAccount(payerKey);
  const gasBal = await pub.getBalance({ address: payer.address });
  if (gasBal < parseEther('0.0005')) {
    const hash = await wallet.sendTransaction({ to: payer.address, value: parseEther('0.001') });
    await pub.waitForTransactionReceipt({ hash });
    console.log(`sent 0.001 tBNB (gas) to payer (tx ${hash})`);
  }
  const hash = await wallet.writeContract({
    address: env.TUSDT_ADDRESS,
    abi: art.abi,
    functionName: 'mint',
    args: [payer.address, parseUnits(a1 ?? '500', 6)],
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`payer ${payer.address}: minted ${a1 ?? '500'} tUSDT (${r.status}, tx ${hash})`);
} else if (cmd === 'pay') {
  // The payer sends tUSDT: /meet then sees it arrive on the glasses.
  if (!env.TUSDT_ADDRESS || !env.MEET_PAYER_PRIVATE_KEY) throw new Error('run: pnpm meet payer');
  if (!a1) throw new Error('usage: pnpm meet pay <amount> [0xTo]');
  const to = a2 ?? env.MEET_RECEIVE_ADDRESS;
  if (!/^0x[0-9a-fA-F]{40}$/.test(to ?? '')) throw new Error('no receiving address');
  const payer = privateKeyToAccount(env.MEET_PAYER_PRIVATE_KEY);
  const pw = createWalletClient({ account: payer, chain: bscTestnet, transport: http(rpc) });
  const hash = await pw.writeContract({
    address: env.TUSDT_ADDRESS,
    abi: art.abi,
    functionName: 'transfer',
    args: [to, parseUnits(a1, 6)],
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(
    `payer ${payer.address} sent ${a1} tUSDT to ${to}: ${r.status} (block ${r.blockNumber}, tx ${hash})`,
  );
} else {
  console.log(env.TUSDT_ADDRESS ? `tUSDT ${env.TUSDT_ADDRESS}` : 'tUSDT not deployed yet');
  if (env.MEET_PAYER_PRIVATE_KEY)
    console.log(`payer ${privateKeyToAccount(env.MEET_PAYER_PRIVATE_KEY).address}`);
}
