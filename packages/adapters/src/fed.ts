/**
 * Economic announcements from the Federal Reserve (Watch + Event).
 * VERIFIED (2026-11-28, HTTP 200; trimmed copies in fixtures/fed/):
 *   RSS  https://www.federalreserve.gov/feeds/speeches.xml, …/feeds/press_monetary.xml
 *        <item><title>…</title><link><![CDATA[url]]></link><category>…</category><pubDate><![CDATA[RFC 822]]></pubDate>
 *   HTML https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm — "2026 FOMC Meetings" then
 *        "January 27-28 … March 17-18* …" (* = with projections). Statements are released at 2:00 p.m. ET on the
 *        last meeting day (Fed practice; the time is not on this page, so Event uses a window around it).
 * The BLS release calendar (CPI, jobs) refuses automated requests (HTTP 403), so it is not used.
 */
import { assertAllowedUrl } from '@glayr/shared';

export const FED_FEEDS = {
  speeches: 'https://www.federalreserve.gov/feeds/speeches.xml',
  policy: 'https://www.federalreserve.gov/feeds/press_monetary.xml',
} as const;
export const FOMC_CALENDAR_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';

export interface FedItem {
  title: string;
  link: string;
  published: number; // ms
  category: string;
}

const cdata = (s: string | undefined) =>
  (s ?? '')
    .replace(/^\s*<!\[CDATA\[/, '')
    .replace(/\]\]>\s*$/, '')
    .trim();
const tag = (block: string, name: string) =>
  new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block)?.[1];
const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

export function parseFedRss(xml: string): FedItem[] {
  const out: FedItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1]!;
    const title = decode(cdata(tag(b, 'title')));
    const link = cdata(tag(b, 'link'));
    if (!title || !/^https:\/\/www\.federalreserve\.gov\//.test(link)) continue;
    out.push({
      title,
      link,
      published: Date.parse(cdata(tag(b, 'pubDate'))) || 0,
      category: cdata(tag(b, 'category')),
    });
  }
  return out;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

export interface FomcMeeting {
  year: number;
  /** Last meeting day (the statement day), as a UTC date at 00:00. */
  decisionDay: number;
  label: string; // "December 8-9"
  projections: boolean;
}

/** The meetings listed under "<year> FOMC Meetings" (that section only). */
export function parseFomcCalendar(html: string, year: number): FomcMeeting[] {
  const start = html.indexOf(`${year} FOMC Meetings`);
  if (start < 0) return [];
  const next = html.indexOf(`${year - 1} FOMC Meetings`, start + 10);
  const seg = html
    .slice(start, next > 0 ? next : start + 60_000)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const out: FomcMeeting[] = [];
  const re =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)(?:\/(January|February|March|April|May|June|July|August|September|October|November|December))? (\d{1,2})-(\d{1,2})(\*)?/g;
  for (const m of seg.matchAll(re)) {
    const month = MONTHS.indexOf((m[2] ?? m[1]!).toLowerCase());
    const day = Number(m[4]);
    if (month < 0 || !(day >= 1 && day <= 31)) continue;
    out.push({
      year,
      decisionDay: Date.UTC(year, month, day),
      label: m[0].replace('*', ''),
      projections: Boolean(m[5]),
    });
    if (out.length >= 8) break; // the FOMC holds eight scheduled meetings a year
  }
  return out;
}

async function getText(url: string, fetchImpl: typeof fetch): Promise<string> {
  assertAllowedUrl(url, 'econ');
  const r = await fetchImpl(url);
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}

export async function fetchFedFeed(
  which: keyof typeof FED_FEEDS,
  fetchImpl: typeof fetch = fetch,
): Promise<FedItem[]> {
  return parseFedRss(await getText(FED_FEEDS[which], fetchImpl));
}

export async function fetchFomcMeetings(
  year: number,
  fetchImpl: typeof fetch = fetch,
): Promise<FomcMeeting[]> {
  return parseFomcCalendar(await getText(FOMC_CALENDAR_URL, fetchImpl), year);
}

/** 2:00 p.m. America/New_York on the decision day, as epoch ms (handles EST/EDT via Intl). */
export function fomcStatementTime(decisionDayUtc: number): number {
  const d = new Date(decisionDayUtc);
  const noonUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12);
  const nyHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      hour12: false,
    }).format(noonUtc),
  );
  const offsetH = 12 - nyHour; // 5 in winter (EST), 4 in summer (EDT)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 14 + offsetH);
}
