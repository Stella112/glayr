import { describe, expect, it } from 'vitest';
import { MAX_AUDIO_FRAME_BYTES, decodeAudioFrame, encodeAudioFrame } from '../src/protocol.ts';

describe('audio frames', () => {
  it('round-trips role and PCM', () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    for (const role of ['self', 'other', 'unknown'] as const) {
      expect(decodeAudioFrame(encodeAudioFrame(role, pcm))).toEqual({ role, pcm });
    }
  });
  it.each([
    ['too short', new Uint8Array([0x47, 1])],
    ['wrong marker', new Uint8Array([0x00, 1, 0, 0])],
    ['unknown role byte', new Uint8Array([0x47, 9, 0, 0])],
    ['odd PCM length', new Uint8Array([0x47, 1, 0, 0, 0])],
    ['too large', new Uint8Array(MAX_AUDIO_FRAME_BYTES + 10).fill(0x47)],
  ])('rejects %s', (_n, b) => {
    expect(decodeAudioFrame(b)).toBeNull();
  });
});
