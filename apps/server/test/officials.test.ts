import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { loadOfficials, officialCommand } from '../src/officials.ts';

describe('official account allowlist', () => {
  it('starts empty; add/remove keep the live map Guard reads in sync', () => {
    const db = openDb(':memory:');
    const live = new Map<number, string>();
    loadOfficials(db, live);
    expect(live.size).toBe(0);
    expect(officialCommand(db, live, 1, '', 1)).toMatch(/trusts nobody by default/);
    expect(officialCommand(db, live, 1, 'add 777000 @TestExchangeHelp Test exchange', 1)).toMatch(
      /Added/,
    );
    expect(live.get(777000)).toBe('testexchangehelp');
    expect(officialCommand(db, live, 1, '', 1)).toMatch(
      /Test exchange: @testexchangehelp \(id 777000\)/,
    );
    officialCommand(db, live, 1, 'remove 777000', 2);
    expect(live.size).toBe(0);
  });
  it('rejects malformed input by showing the help', () => {
    const db = openDb(':memory:');
    const live = new Map<number, string>();
    expect(officialCommand(db, live, 1, 'add abc @x y', 1)).toMatch(/\/official add/);
    expect(live.size).toBe(0);
  });
});
