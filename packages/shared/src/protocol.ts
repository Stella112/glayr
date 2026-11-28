/**
 * Glasses ⇄ server WebSocket protocol. The glasses are a thin client (CLAUDE.md §5): they send presence and
 * input, and render whatever screen the server sends. No exchange key or token ever reaches them.
 */

export type ScreenName =
  'PAIR' | 'HOME' | 'ALERT' | 'ORDER' | 'AWAY_REPORT' | 'SOS_SENT' | 'MEET' | 'CONFIRM';

/** Wear signal source. 'none' = the host emitted no device status (the simulator never does). */
export type WearSource = 'device' | 'simulated' | 'none';

export type InputAction =
  'tap' | 'double_tap' | 'up' | 'down' | 'long_press' | 'long_press_release';

/** SDK EventSourceType 1/3 = glasses temple R/L, 2 = ring; the simulator sends no source on long press. */
export type InputSource = 'temple' | 'ring' | 'unknown';

export type GlassesToServer =
  | { type: 'hello'; sessionId?: string }
  | { type: 'presence'; isWearing: boolean | null; source: WearSource; ts: number }
  | { type: 'input'; action: InputAction; source: InputSource; ts: number }
  /** Answer to {type:'locate'}: one reading, or available:false. Sent only during an SOS. */
  | {
      type: 'location';
      requestId: string;
      available: boolean;
      lat?: number;
      lon?: number;
      accuracyM?: number;
    };

export type ServerToGlasses =
  | { type: 'session'; sessionId: string; paired: boolean }
  | { type: 'screen'; screen: ScreenName; lines: readonly string[]; mock: boolean }
  /** Turn the glasses microphone on/off (P1-4 spoken SOS word). Audio then flows as binary frames. */
  | { type: 'mic'; on: boolean }
  /** SOS only: ask the glasses' host app for one location reading. */
  | { type: 'locate'; requestId: string };

/** SDK AudioSpeakerRole ("self" | "other" | "unknown"); the simulator always reports "unknown". */
export type SpeakerRole = 'self' | 'other' | 'unknown';

const AUDIO_MAGIC = 0x47; // 'G'
const ROLE_BYTE: Record<SpeakerRole, number> = { unknown: 0, self: 1, other: 2 };
const BYTE_ROLE: readonly SpeakerRole[] = ['unknown', 'self', 'other'];
/** Largest PCM frame accepted (the simulator sends 3200-byte, 100 ms frames of 16 kHz s16le mono). */
export const MAX_AUDIO_FRAME_BYTES = 32_000;

/** Binary WebSocket frame: [0x47, speaker role, …16 kHz s16le mono PCM]. */
export function encodeAudioFrame(role: SpeakerRole, pcm: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(pcm.length + 2);
  out[0] = AUDIO_MAGIC;
  out[1] = ROLE_BYTE[role];
  out.set(pcm, 2);
  return out;
}

export function decodeAudioFrame(buf: Uint8Array): { role: SpeakerRole; pcm: Uint8Array } | null {
  if (buf.length < 4 || buf.length > MAX_AUDIO_FRAME_BYTES + 2 || buf[0] !== AUDIO_MAGIC)
    return null;
  const role = BYTE_ROLE[buf[1] ?? 255];
  const pcm = buf.subarray(2);
  if (!role || pcm.length % 2 !== 0) return null; // s16le: whole samples only
  return { role, pcm };
}

export const PRESENCE_INTERVAL_MS = 5_000;

export function parseGlassesMessage(raw: string): GlassesToServer | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const o = m as Record<string, unknown>;
  switch (o.type) {
    case 'hello':
      return typeof o.sessionId === 'string' && o.sessionId.length <= 64
        ? { type: 'hello', sessionId: o.sessionId }
        : { type: 'hello' };
    case 'presence':
      if (!['device', 'simulated', 'none'].includes(o.source as string)) return null;
      if (!(o.isWearing === null || typeof o.isWearing === 'boolean')) return null;
      return {
        type: 'presence',
        isWearing: o.isWearing,
        source: o.source as WearSource,
        ts: Number(o.ts) || 0,
      };
    case 'input':
      if (
        !['tap', 'double_tap', 'up', 'down', 'long_press', 'long_press_release'].includes(
          o.action as string,
        )
      ) {
        return null;
      }
      return {
        type: 'input',
        action: o.action as InputAction,
        source: ['temple', 'ring'].includes(o.source as string)
          ? (o.source as InputSource)
          : 'unknown',
        ts: Number(o.ts) || 0,
      };
    case 'location': {
      if (typeof o.requestId !== 'string' || o.requestId.length > 64) return null;
      const lat = Number(o.lat);
      const lon = Number(o.lon);
      const ok =
        o.available === true &&
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lon) <= 180;
      if (!ok) return { type: 'location', requestId: o.requestId, available: false };
      const acc = Number(o.accuracyM);
      return {
        type: 'location',
        requestId: o.requestId,
        available: true,
        lat,
        lon,
        ...(Number.isFinite(acc) && acc >= 0 ? { accuracyM: acc } : {}),
      };
    }
    default:
      return null;
  }
}
