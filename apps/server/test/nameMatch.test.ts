import { describe, it, expect } from 'vitest';
import {
  NAME_MATCH_THRESHOLD_DEFAULT,
  jaroWinkler,
  nameSimilarity,
  normalizeName,
} from '../src/engines/nameMatch.ts';

// All names are synthetic.
describe('normalizeName', () => {
  it('lowercases, strips titles and punctuation, token-sorts', () => {
    expect(normalizeName('Mr. Tunde  ADEYEMI')).toBe('adeyemi tunde');
    expect(normalizeName('Chief Engr. Bola-Ade Okon')).toBe('ade bola okon');
    expect(normalizeName('Dr Alhaji  Musa, Bello')).toBe('bello musa');
  });

  it('transliterates diacritics and special letters', () => {
    expect(normalizeName('José Muñoz')).toBe('jose munoz');
    expect(normalizeName('Jørgen Strauß')).toBe('jorgen strauss');
    expect(normalizeName('Ægir Øster')).toBe('aegir oster');
  });

  it("joins apostrophes (O'Brien)", () => {
    expect(normalizeName("Sean O'Brien")).toBe('obrien sean');
  });

  it('handles empty / title-only input', () => {
    expect(normalizeName('')).toBe('');
    expect(normalizeName('Mr. Dr.')).toBe('');
  });
});

describe('jaroWinkler', () => {
  it('matches known reference values', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.9611, 4);
    expect(jaroWinkler('dwayne', 'duane')).toBeCloseTo(0.84, 2);
    expect(jaroWinkler('dixon', 'dicksonx')).toBeCloseTo(0.8133, 4);
  });

  it('identical = 1, disjoint = 0, empty vs non-empty = 0', () => {
    expect(jaroWinkler('abc', 'abc')).toBe(1);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
    expect(jaroWinkler('', 'abc')).toBe(0);
  });
});

describe('nameSimilarity', () => {
  it('passes the same person written differently', () => {
    expect(nameSimilarity('OKAFOR, Ada', 'Mrs. Ada Okafor')).toBe(1);
  });

  it('passes an extra middle name at the default threshold', () => {
    expect(nameSimilarity('Ada Okafor', 'Ada Chioma Okafor')).toBeGreaterThanOrEqual(
      NAME_MATCH_THRESHOLD_DEFAULT,
    );
  });

  it('fails different people', () => {
    expect(nameSimilarity('Ada Okafor', 'Kunle Bakare')).toBeLessThan(NAME_MATCH_THRESHOLD_DEFAULT);
  });

  it('does not pass a single shared first name', () => {
    expect(nameSimilarity('Ada', 'Ada Okafor')).toBeLessThan(NAME_MATCH_THRESHOLD_DEFAULT);
  });

  it('returns 0 for empty names', () => {
    expect(nameSimilarity('', 'Ada Okafor')).toBe(0);
  });
});
