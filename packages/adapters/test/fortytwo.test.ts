import { describe, expect, it } from 'vitest';
import { FortytwoReader, parseClaims } from '../src/fortytwo.ts';

describe('FortytwoReader', () => {
  it('sends a strict JSON-schema request with the bearer key and parses the claims', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const f = (async (url: URL | string, init?: RequestInit) => {
      seen = { url: String(url), init: init! };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"claims":["WITHDRAWAL_PENDING","SEND_MONEY"]}' } }],
        }),
      );
    }) as typeof fetch;
    const r = new FortytwoReader({ apiKey: 'sk-ft-v1-test', fetch: f });
    expect(await r.readClaims('your withdrawal is pending')).toEqual(['WITHDRAWAL_PENDING']);
    expect(seen!.url).toBe('https://api.fortytwo.network/v1/chat/completions');
    expect(new Headers(seen!.init.headers).get('authorization')).toBe('Bearer sk-ft-v1-test');
    const body = JSON.parse(String(seen!.init.body));
    expect(body.model).toBe('qwen/qwen3.8-27b');
    expect(body.response_format.json_schema.strict).toBe(true);
  });

  it('throws on HTTP errors (the caller treats AI as unavailable)', async () => {
    const f = (async () => new Response('{}', { status: 429 })) as unknown as typeof fetch;
    await expect(new FortytwoReader({ apiKey: 'k', fetch: f }).readClaims('x')).rejects.toThrow(
      /429/,
    );
  });

  it('parseClaims drops junk', () => {
    expect(parseClaims('not json')).toEqual([]);
    expect(parseClaims('{"claims":"x"}')).toEqual([]);
    expect(parseClaims('{"claims":["ACCOUNT_FROZEN","ACCOUNT_FROZEN"]}')).toEqual([
      'ACCOUNT_FROZEN',
    ]);
  });
});
