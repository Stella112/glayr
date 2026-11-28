#!/usr/bin/env node
/**
 * Check a Glayr receipt yourself, without trusting the Glayr server's answer:
 *   node scripts/verify-receipt.mjs "https://app.glayr.xyz/verify/12?sig=…"
 * Downloads the receipt record and the server's Ed25519 public key, rebuilds the signed message
 * ("glayr-receipt-v1\n<kind>\n<createdAt>\n<canonical JSON>"), checks SHA-256 and the Ed25519 signature locally.
 * Tip: pin the public key (save /receipts/public-key once) so a compromised server cannot swap it later.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';

const canonical = (v) =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v !== null && typeof v === 'object'
      ? `{${Object.keys(v)
          .filter((k) => v[k] !== undefined)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
          .join(',')}}`
      : JSON.stringify(v);

const url = new URL(process.argv[2] ?? '');
const rec = await (await fetch(url)).json();
if (!rec.valid) {
  console.log(`✗ server says invalid: ${rec.reason}`);
  process.exit(1);
}
const pem = await (await fetch(new URL('/receipts/public-key', url))).text();
const msg = `glayr-receipt-v1\n${rec.kind}\n${rec.createdAt}\n${canonical(rec.payload)}`;
const sha = createHash('sha256').update(msg).digest('hex');
const ok = verify(
  null,
  Buffer.from(msg),
  createPublicKey(pem),
  Buffer.from(rec.ed25519, 'base64url'),
);
console.log(`receipt #${rec.id} (${rec.kind}) at ${new Date(rec.createdAt).toISOString()}`);
console.log(`SHA-256  ${sha} ${sha === rec.sha256 ? '✓ matches' : '✗ MISMATCH'}`);
console.log(`Ed25519  ${ok ? '✓ valid signature (checked locally)' : '✗ INVALID'}`);
process.exit(ok && sha === rec.sha256 ? 0 : 1);
