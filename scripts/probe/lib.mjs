// Shared helpers for Phase 0 probes. Never prints secret values.
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { assertAllowedUrl, assertSafeBoot } from '../../packages/shared/src/safety.ts';

const ROOT = resolve(import.meta.dirname, '../..');

/** Minimal .env parser (KEY=value, # comments). Does not touch process.env. */
export function loadEnv() {
  const env = {};
  for (const line of readFileSync(resolve(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    env[m[1]] = m[2].replace(/\s+#.*$/, '').trim();
  }
  assertSafeBoot(env);
  return env;
}

let secrets = [];
/** Register values that must never appear in output or fixtures. */
export function registerSecrets(...values) {
  secrets.push(...values.filter((v) => typeof v === 'string' && v.length >= 6));
}

const NAME_KEYS = new Set([
  'first_name',
  'last_name',
  'username',
  'sender_user_name',
  'title',
  'sender_name',
  'account_name',
  'email',
  'phone',
]);

/** Mask a name-like string: "Ada Okafor" -> "A** O*****". */
const mask = (s) =>
  s
    .split(/\s+/)
    .map((w) => (w ? w[0] + '*'.repeat(w.length - 1) : w))
    .join(' ');

/** Deep-copy with secrets replaced and personal fields masked. */
// Account identifiers: not secrets, but they identify Maris's accounts in a public repo.
const ID_KEYS = new Set(['mainUid', 'uid', 'ip', 'integration']);

export function redact(value) {
  const walk = (v, key) => {
    if (key && ID_KEYS.has(key) && v !== '' && v !== null && v !== undefined) return '<REDACTED>';
    if (typeof v === 'string') {
      let out = v;
      for (const s of secrets) out = out.split(s).join('<REDACTED>');
      if (key && NAME_KEYS.has(key) && out !== '<REDACTED>') out = mask(out);
      return out;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    return v;
  };
  return walk(value);
}

/** Save a redacted fixture under fixtures/<rel>. */
export async function saveFixture(rel, data) {
  const path = resolve(ROOT, 'fixtures', rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(redact(data), null, 2) + '\n');
  return `fixtures/${rel}`;
}

/** fetch() that refuses non-allowlisted hosts and never logs URLs containing secrets. */
export async function safeFetch(url, init, service) {
  assertAllowedUrl(url, service);
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    // One retry on a dropped connection (seen once: ECONNRESET from openapi.okx.com).
    console.log(`  network error (${e.cause?.code ?? e.message}), retrying once`);
    await wait(1500);
    res = await fetch(url, init);
  }
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { _nonJson: text.slice(0, 500) };
  }
  return { status: res.status, headers: Object.fromEntries(res.headers), body };
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Print a redacted one-line summary. */
export function show(label, data) {
  console.log(`${label}: ${JSON.stringify(redact(data))}`);
}
