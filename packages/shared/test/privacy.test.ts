import { describe, expect, it } from 'vitest';
import { maskName } from '../src/privacy.ts';

describe('maskName', () => {
  it.each([
    ['Ada Okafor', 'A** O*****'],
    ['  Ada   Okafor ', 'A** O*****'],
    ['X', 'X'],
    ['', ''],
    ['Ñandú Pérez', 'Ñ**** P****'],
  ])('%j -> %j', (input, expected) => {
    expect(maskName(input)).toBe(expected);
  });
});
