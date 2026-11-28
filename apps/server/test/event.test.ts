import { describe, expect, it } from 'vitest';
import { detectEventTerms } from '../src/engines/event.ts';

describe('detectEventTerms', () => {
  it.each([
    ['The Fed just announced a rate cut of 25 basis points.', ['rate cut', 'Fed']],
    ['CPI came in hot, inflation at 4.1%', ['CPI', 'inflation']],
    ['They will hike rates again at the FOMC meeting', ['rate hike', 'FOMC']],
    ['New tariffs on imports start Monday', ['tariff']],
    ['Non farm payrolls beat expectations', ['jobs report']],
  ])('%s', (text, terms) => {
    expect(detectEventTerms(text)).toEqual(expect.arrayContaining(terms));
  });
  it('ignores ordinary talk', () => {
    expect(detectEventTerms('Let us cut the cake and fed the dog')).toEqual([]);
    expect(detectEventTerms('')).toEqual([]);
  });
});
