import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fomcStatementTime, parseFedRss, parseFomcCalendar } from '../src/fed.ts';

const fx = (f: string) =>
  readFileSync(resolve(import.meta.dirname, '../../../fixtures/fed', f), 'utf8');

describe('Federal Reserve RSS (real samples)', () => {
  it('reads speeches with CDATA links and dates', () => {
    const items = parseFedRss(fx('speeches.sample.xml'));
    expect(items.length).toBe(3);
    expect(items[0]!.title).toMatch(/Bowman/);
    expect(items[0]!.link).toMatch(/^https:\/\/www\.federalreserve\.gov\/newsevents\/speech\//);
    expect(items[0]!.published).toBe(Date.parse('Wed, 25 Nov 2026 12:25:00 GMT'));
    expect(items[0]!.category).toBe('Speech');
  });
  it('reads monetary policy press releases', () => {
    expect(parseFedRss(fx('press_monetary.sample.xml')).length).toBe(3);
  });
  it('drops items whose link is not on federalreserve.gov', () => {
    const xml = '<item><title>x</title><link>https://evil.example/a</link></item>';
    expect(parseFedRss(xml)).toEqual([]);
  });
});

describe('FOMC calendar (real 2026 page)', () => {
  const m = parseFomcCalendar(fx('fomccalendars.2026.sample.html'), 2026);
  it('lists the eight 2026 meetings with decision days', () => {
    expect(m.map((x) => x.label)).toEqual([
      'January 27-28',
      'March 17-18',
      'April 28-29',
      'June 16-17',
      'July 28-29',
      'September 15-16',
      'October 27-28',
      'December 8-9',
    ]);
    expect(m.at(-1)!.decisionDay).toBe(Date.UTC(2026, 11, 9));
    expect(m.at(-1)!.projections).toBe(true);
  });
  it('statement time is 2 p.m. New York: 19:00 UTC in December, 18:00 UTC in June', () => {
    expect(new Date(fomcStatementTime(Date.UTC(2026, 11, 9))).toISOString()).toBe(
      '2026-12-09T19:00:00.000Z',
    );
    expect(new Date(fomcStatementTime(Date.UTC(2026, 5, 17))).toISOString()).toBe(
      '2026-06-17T18:00:00.000Z',
    );
  });
});
