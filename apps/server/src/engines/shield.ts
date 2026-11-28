/**
 * Glayr Shield (CLAUDE.md P1-3): a new group member whose name or username looks like a current admin's is
 * flagged. "Looks like" = same visual skeleton (homoglyphs, I/l, rn/m folded) or a small edit distance
 * (≤ 2, less for short names), checked name↔name, username↔username and name↔username.
 */
import { levenshtein, maxEditsFor, skeleton } from './confusables.ts';

export interface Person {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  isBot?: boolean;
}

export interface Impersonation {
  admin: Person;
  /** Which of the member's fields imitates which admin field. */
  match: 'name~name' | 'username~username' | 'name~username' | 'username~name';
  how: 'same look' | 'near spelling';
}

const fullName = (p: Person) => [p.firstName, p.lastName].filter(Boolean).join(' ');

function looksLike(
  a: string | undefined,
  b: string | undefined,
): 'same look' | 'near spelling' | undefined {
  if (!a || !b) return undefined;
  const sa = skeleton(a);
  const sb = skeleton(b);
  if (sa.length < 3 || sb.length < 3) return undefined;
  if (sa === sb) return 'same look';
  const budget = Math.min(2, maxEditsFor(sb));
  return budget > 0 && levenshtein(sa, sb) <= budget ? 'near spelling' : undefined;
}

export function findImpersonation(
  member: Person,
  admins: readonly Person[],
): Impersonation | undefined {
  if (member.isBot) return undefined;
  for (const admin of admins) {
    if (admin.id === member.id || admin.isBot) continue;
    const checks: Array<[Impersonation['match'], string | undefined, string | undefined]> = [
      ['username~username', member.username, admin.username],
      ['name~name', fullName(member), fullName(admin)],
      ['name~username', fullName(member), admin.username],
      ['username~name', member.username, fullName(admin)],
    ];
    for (const [match, m, a] of checks) {
      const how = looksLike(m, a);
      if (how) return { admin, match, how };
    }
  }
  return undefined;
}

/** Callback data for the one-tap buttons; Bot API limit is 1–64 bytes. */
export function shieldCallback(action: 'ban' | 'ignore', chatId: number, userId: number): string {
  const s = `sh:${action === 'ban' ? 'b' : 'i'}:${chatId}:${userId}`;
  if (new TextEncoder().encode(s).length > 64) throw new Error('callback_data too long');
  return s;
}

export function parseShieldCallback(
  data: string | undefined,
): { action: 'ban' | 'ignore'; chatId: number; userId: number } | undefined {
  const m = /^sh:([bi]):(-?\d+):(\d+)$/.exec(data ?? '');
  if (!m) return undefined;
  return { action: m[1] === 'b' ? 'ban' : 'ignore', chatId: Number(m[2]), userId: Number(m[3]) };
}

export interface GroupScreen {
  flag: boolean;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  reasons: string[];
  impersonation?: Impersonation;
}

const MONEY_OR_STAFF = new Set([
  'STAFF_CLAIM',
  'SECRET_REQUEST',
  'URGENCY_MONEY',
  'BLOCKLISTED_LINK',
  'REMOTE_ACCESS',
  'OFFICIAL_ID_MISMATCH',
]);

/**
 * A message posted in a group (P1-3): flag it when the sender imitates an admin, or Guard rates it HIGH, or MEDIUM
 * with a money / staff / secret signal. Admins are never flagged. Pure: Guard and admins are passed in.
 */
export function screenGroupMessage(
  text: string,
  sender: Person,
  admins: readonly Person[],
  guard: (input: {
    text: string;
    forwardedPrivateDm: boolean;
    sender: { username?: string; displayName?: string; userId?: number };
  }) => { risk: 'LOW' | 'MEDIUM' | 'HIGH'; codes: string[]; reasons: string[] },
): GroupScreen {
  if (admins.some((a) => a.id === sender.id) || sender.isBot)
    return { flag: false, risk: 'LOW', reasons: [] };
  const imp = findImpersonation(sender, admins);
  const g = guard({
    text,
    forwardedPrivateDm: false,
    sender: {
      ...(sender.username ? { username: sender.username } : {}),
      displayName: [sender.firstName, sender.lastName].filter(Boolean).join(' '),
      userId: sender.id,
    },
  });
  const reasons = [...(imp ? [`Name looks like admin (${imp.how})`] : []), ...g.reasons];
  const flag =
    Boolean(imp) ||
    g.risk === 'HIGH' ||
    (g.risk === 'MEDIUM' && g.codes.some((c) => MONEY_OR_STAFF.has(c)));
  return { flag, risk: imp ? 'HIGH' : g.risk, reasons, ...(imp ? { impersonation: imp } : {}) };
}
