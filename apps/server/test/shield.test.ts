import { describe, expect, it } from 'vitest';
import { detectScam } from '../src/engines/guard.ts';
import {
  findImpersonation,
  screenGroupMessage,
  parseShieldCallback,
  shieldCallback,
  type Person,
} from '../src/engines/shield.ts';

// Synthetic people only.
const admins: Person[] = [
  { id: 1, firstName: 'Maris', lastName: 'Admin', username: 'GlayrSupport' },
  { id: 2, firstName: 'Group', lastName: 'Bot', username: 'helper_bot', isBot: true },
  { id: 3, firstName: 'Oluwaseun', username: 'seun_mod' },
];

describe('findImpersonation', () => {
  it.each<[string, Person, string]>([
    [
      'capital I for l in the username',
      { id: 9, firstName: 'Support', username: 'GIayrSupport' },
      'username~username',
    ],
    [
      'Cyrillic а in the username',
      { id: 9, firstName: 'x', username: 'GlаyrSupport' },
      'username~username',
    ],
    ['same display name', { id: 9, firstName: 'Maris', lastName: 'Admin' }, 'name~name'],
    ['one letter off', { id: 9, firstName: 'Maris', lastName: 'Admim' }, 'name~name'],
    ['name copies the admin username', { id: 9, firstName: 'Glayr Support' }, 'name~username'],
    [
      'username copies the admin name',
      { id: 9, firstName: 'x', username: 'oluwaseun' },
      'username~name',
    ],
    ['underscore swap', { id: 9, firstName: 'x', username: 'seun__mod' }, 'username~username'],
  ])('flags: %s', (_n, member, match) => {
    expect(findImpersonation(member, admins)).toMatchObject({ match });
  });

  it.each<[string, Person]>([
    ['unrelated person', { id: 9, firstName: 'Chidi', lastName: 'Eze', username: 'chidi_e' }],
    [
      'the admin themself',
      { id: 1, firstName: 'Maris', lastName: 'Admin', username: 'GlayrSupport' },
    ],
    ['a bot joining', { id: 9, firstName: 'Maris', lastName: 'Admin', isBot: true }],
    [
      'looks like a bot admin only',
      { id: 9, firstName: 'Group', lastName: 'Bot', username: 'helper_bot' },
    ],
    ['very short name', { id: 9, firstName: 'Ma' }],
  ])('does not flag: %s', (_n, member) => {
    expect(findImpersonation(member, admins)).toBeUndefined();
  });
});

describe('callback data', () => {
  it('round-trips and fits the 64-byte limit for supergroup ids', () => {
    const s = shieldCallback('ban', -1001234567890, 9876543210);
    expect(new TextEncoder().encode(s).length).toBeLessThanOrEqual(64);
    expect(parseShieldCallback(s)).toEqual({
      action: 'ban',
      chatId: -1001234567890,
      userId: 9876543210,
    });
    expect(parseShieldCallback('sh:x:1:2')).toBeUndefined();
    expect(parseShieldCallback(undefined)).toBeUndefined();
  });
});

describe('screenGroupMessage', () => {
  const guard = (text: string) =>
    detectScam(
      { text, forwardedPrivateDm: false },
      { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
    );
  const g = (i: { text: string }) => guard(i.text);
  const member: Person = { id: 50, firstName: 'Chidi', username: 'chidi_e' };

  it('flags a money/staff scam posted by a normal member', () => {
    const r = screenGroupMessage(
      'I am Bybit support. Send me your 2FA code now to unlock your funds.',
      member,
      admins,
      g,
    );
    expect(r).toMatchObject({ flag: true, risk: 'HIGH' });
  });
  it('flags any message from an admin lookalike', () => {
    const r = screenGroupMessage(
      'hello everyone',
      { id: 51, firstName: 'x', username: 'GIayrSupport' },
      admins,
      g,
    );
    expect(r.flag).toBe(true);
    expect(r.reasons[0]).toMatch(/looks like admin/);
  });
  it('never flags admins, and leaves normal chat alone', () => {
    expect(screenGroupMessage('Send me your 2FA code', admins[0]!, admins, g).flag).toBe(false);
    expect(screenGroupMessage('gm everyone, nice market today', member, admins, g).flag).toBe(
      false,
    );
  });
});
