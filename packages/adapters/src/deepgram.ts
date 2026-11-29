/**
 * Deepgram live speech-to-text (CLAUDE.md §3: Nova-3 streaming).
 * VERIFIED (developers.deepgram.com, 2026-11-28): reference/speech-to-text/listen-streaming,
 *   docs/audio-keep-alive, docs/close-stream:
 *   - wss://api.deepgram.com/v1/listen, header `Authorization: Token <API_KEY>`
 *   - query: model=nova-3, encoding=linear16, sample_rate, channels, interim_results, smart_format, numerals, keyterm
 *   - results: { type: "Results", is_final, speech_final, channel: { alternatives: [{ transcript }] } }
 *   - `{"type":"KeepAlive"}` as a TEXT frame every 3–5 s; the socket closes after 10 s without audio/KeepAlive
 *   - `{"type":"CloseStream"}` flushes the remaining audio, then the server closes.
 * VERIFIED: node_modules/@types/ws — new WebSocket(url, { headers }).
 * Privacy: audio is streamed, never stored; transcripts are handed to the caller and never logged here.
 */
import WebSocket from 'ws';
import { assertAllowedUrl, DEFAULT_ENDPOINTS } from '@glayr/shared';

export const DEEPGRAM_LISTEN_URL =
  `${DEFAULT_ENDPOINTS.deepgramWs}/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1` +
  // VERIFIED (2026-11-29): docs/smart-format ("smart_format=true", streaming supported; applies punctuation),
  // reference/listen-streaming `numerals` ("Convert numbers from written format to numerical format"),
  // docs/keyterm (Nova-3 streaming; repeat `keyterm=` per term; 500-token limit). Digits are needed for voice
  // orders ("Glayr buy 0.001 at 45000"); "Glayr" is not a dictionary word, so it is boosted.
  '&interim_results=false&smart_format=true&numerals=true' +
  '&keyterm=Glayr&keyterm=Glasses&keyterm=disarm&keyterm=CPI&keyterm=FOMC';

/** What the server needs from any STT engine (Deepgram now; AssemblyAI could implement the same). */
export interface SttStream {
  send(pcm: Uint8Array): void;
  close(): void;
}

/** Minimal surface of a `ws` client, so tests can pass a fake. */
export interface WsLike {
  readyState: number;
  send(data: Uint8Array | string): void;
  close(): void;
  on(event: 'open' | 'close', cb: () => void): void;
  on(event: 'message', cb: (data: Buffer | string, isBinary: boolean) => void): void;
  on(event: 'error', cb: (e: Error) => void): void;
}

export interface DeepgramOptions {
  apiKey: string;
  onFinal: (transcript: string) => void;
  onError?: (message: string) => void;
  connect?: (url: string, headers: Record<string, string>) => WsLike;
  keepAliveMs?: number;
}

const OPEN = 1;

export class DeepgramStream implements SttStream {
  private readonly ws: WsLike;
  private readonly pending: Uint8Array[] = [];
  private lastSent = Date.now();
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(o: DeepgramOptions) {
    if (!o.apiKey) throw new Error('DEEPGRAM_API_KEY missing');
    assertAllowedUrl(DEEPGRAM_LISTEN_URL, 'deepgram');
    const connect =
      o.connect ?? ((url, headers) => new WebSocket(url, { headers }) as unknown as WsLike);
    this.ws = connect(DEEPGRAM_LISTEN_URL, { Authorization: `Token ${o.apiKey}` });
    this.ws.on('open', () => {
      for (const f of this.pending.splice(0)) this.ws.send(f);
    });
    this.ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      try {
        const m = JSON.parse(data.toString()) as {
          type?: string;
          is_final?: boolean;
          description?: string;
          channel?: { alternatives?: Array<{ transcript?: string }> };
        };
        if (m.type === 'Results' && m.is_final) {
          const t = m.channel?.alternatives?.[0]?.transcript?.trim();
          if (t) o.onFinal(t);
        } else if (m.type === 'Error') {
          o.onError?.(m.description ?? 'Deepgram error');
        }
      } catch {
        // ignore non-JSON frames
      }
    });
    this.ws.on('error', (e) => o.onError?.(e.message));
    this.ws.on('close', () => {
      this.closed = true;
      clearInterval(this.timer);
    });
    const every = o.keepAliveMs ?? 4000;
    this.timer = setInterval(() => {
      if (this.ws.readyState === OPEN && Date.now() - this.lastSent >= every) {
        this.ws.send(JSON.stringify({ type: 'KeepAlive' })); // text frame, per the docs
        this.lastSent = Date.now();
      }
    }, every);
  }

  send(pcm: Uint8Array): void {
    if (this.closed) return;
    this.lastSent = Date.now();
    if (this.ws.readyState === OPEN) this.ws.send(pcm);
    else if (this.pending.length < 50) this.pending.push(pcm); // ≤ 5 s buffered before the socket opens
  }

  close(): void {
    clearInterval(this.timer);
    if (this.closed) return;
    this.closed = true;
    if (this.ws.readyState === OPEN) this.ws.send(JSON.stringify({ type: 'CloseStream' }));
    setTimeout(() => this.ws.close(), 2000);
  }
}
