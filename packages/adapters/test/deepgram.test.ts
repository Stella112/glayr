import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEEPGRAM_LISTEN_URL, DeepgramStream, type WsLike } from '../src/deepgram.ts';

class FakeWs {
  readyState = 0;
  sent: Array<Uint8Array | string> = [];
  closed = false;
  private h: Record<string, Array<(...a: unknown[]) => void>> = {};
  on(e: string, cb: (...a: unknown[]) => void) {
    (this.h[e] ??= []).push(cb);
  }
  emit(e: string, ...a: unknown[]) {
    for (const cb of this.h[e] ?? []) cb(...a);
  }
  send(d: Uint8Array | string) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.emit('open');
  }
}

afterEach(() => vi.useRealTimers());

function make(onFinal = vi.fn(), onError = vi.fn()) {
  let ws!: FakeWs;
  let seen: { url: string; headers: Record<string, string> } | undefined;
  const s = new DeepgramStream({
    apiKey: 'dg-test-key',
    onFinal,
    onError,
    keepAliveMs: 4000,
    connect: (url, headers) => {
      seen = { url, headers };
      ws = new FakeWs();
      return ws as unknown as WsLike;
    },
  });
  return { s, ws: () => ws, seen: () => seen!, onFinal, onError };
}

const results = (transcript: string, is_final: boolean) =>
  JSON.stringify({
    type: 'Results',
    is_final,
    speech_final: is_final,
    channel: { alternatives: [{ transcript }] },
  });

describe('DeepgramStream', () => {
  it('connects to the documented URL with the Token header and Nova-3 linear16 16 kHz mono', () => {
    const t = make();
    expect(t.seen().headers).toEqual({ Authorization: 'Token dg-test-key' });
    const u = new URL(t.seen().url);
    expect(u.host).toBe('api.deepgram.com');
    expect(u.pathname).toBe('/v1/listen');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      model: 'nova-3',
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
    });
    expect(t.seen().url).toBe(DEEPGRAM_LISTEN_URL);
    t.s.close();
  });

  it('buffers audio until open, then sends binary frames', () => {
    const t = make();
    const a = new Uint8Array([1, 2]);
    t.s.send(a);
    expect(t.ws().sent).toEqual([]);
    t.ws().open();
    expect(t.ws().sent).toEqual([a]);
    t.s.send(a);
    expect(t.ws().sent).toHaveLength(2);
    t.s.close();
  });

  it('reports only final, non-empty transcripts', () => {
    const t = make();
    t.ws().open();
    t.ws().emit('message', results('blue', false), false);
    t.ws().emit('message', results('   ', true), false);
    t.ws().emit('message', results('blue mango', true), false);
    t.ws().emit('message', 'not json', false);
    expect(t.onFinal.mock.calls).toEqual([['blue mango']]);
    t.s.close();
  });

  it('surfaces Deepgram errors', () => {
    const t = make();
    t.ws().emit('message', JSON.stringify({ type: 'Error', description: 'bad key' }), false);
    expect(t.onError).toHaveBeenCalledWith('bad key');
    t.s.close();
  });

  it('sends a KeepAlive text frame when no audio went out for 4 s', () => {
    vi.useFakeTimers();
    const t = make();
    t.ws().open();
    vi.advanceTimersByTime(4100);
    expect(t.ws().sent).toContain('{"type":"KeepAlive"}');
    t.s.close();
  });

  it('close sends CloseStream then closes the socket', () => {
    vi.useFakeTimers();
    const t = make();
    t.ws().open();
    t.s.close();
    expect(t.ws().sent.at(-1)).toBe('{"type":"CloseStream"}');
    vi.advanceTimersByTime(2100);
    expect(t.ws().closed).toBe(true);
  });

  it('refuses to start without a key', () => {
    expect(() => new DeepgramStream({ apiKey: '', onFinal: () => {} })).toThrow();
  });
});
