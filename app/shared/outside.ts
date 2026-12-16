// Practice done outside the gym: Codeforces, LeetCode, CodeChef, HackerRank, SmartInterviews (owner, 2026-12-12).
// The server reads each platform's public pages (no login) into data/outside.json; computeStats (shared/stats.ts) adds
// those days to the calendar and the streak, never to mastery or scores. Handles: `platforms` in config.json.
import { P, isoLocal, loadConfig, localDay, readJson, writeJson } from './store';

/** `note`: what the page must say about a platform's numbers (its chip's tooltip). */
export const PLATFORMS = [
  { id: 'codeforces', name: 'Codeforces', note: null },
  { id: 'leetcode', name: 'LeetCode', note: 'Its days are UTC days. Verdicts: its newest 20 submissions only.' },
  { id: 'codechef', name: 'CodeChef', note: null },
  { id: 'hackerrank', name: 'HackerRank', note: 'Accepted: one for each challenge solved.' },
  { id: 'smartinterviews', name: 'SmartInterviews', note: 'Verdicts: its newest 10 submissions only.' },
] as const;
export type PlatformId = (typeof PLATFORMS)[number]['id'];
// how many of its newest submissions each shows with a verdict (measured 2026-12-12: LeetCode asked for 300 gives 20)
const LC_LIST = 20, SI_LIST = 10;

export interface PlatformData {
  handle: string;
  /** When the last sync that worked began; null before the first. */
  at: string | null;
  /** Why the last sync failed; null when it worked. The days below are then the ones read at `at`. */
  error: string | null;
  /** Submissions per day, as the platform counts days. */
  days: Record<string, number>;
  /** The accepted submissions the platform has shown so far: its id -> day. */
  ac: Record<string, string>;
  /** `ac` is whole from this day on; null: on every day. Before it, a day's accepted are only the ones a short list
   *  happened to hold: at least that many, never a known count. */
  acFrom: string | null;
  /** The problem page of an accepted submission: its id -> page and local day (LeetCode's `ac` days are UTC days).
   *  Codeforces, LeetCode and SmartInterviews (shared/solved.ts knows the rest); missing in a file from before 2026-12-16. */
  links?: Links;
}
type Links = Record<string, { url: string; day: string }>;
export type Outside = Partial<Record<PlatformId, PlatformData>>;

/** What one read of a platform gives. It is merged into what is stored: a day read again is replaced, the rest stay. */
export interface Pull {
  days: Record<string, number>;
  ac: Record<string, string>;
  links?: Links;
  /** Set when the verdicts stop short of the first submission: `at` = when the oldest one given was made (ms),
   *  `from` = the first day given whole (the day after that one's). */
  cut?: { at: number; from: string };
}
/** `since`: the local day of the last sync that worked, so a paged list can stop there; null on the first sync. */
export type Pullers = Record<PlatformId, (handle: string, since: string | null) => Promise<Pull>>;

export const loadOutside = (): Outside => readJson<Outside>(P.data('outside.json'), {});

// ---- what each platform's answer means (pure: tested on samples of the real answers) ----

const pad = (n: number | string) => String(n).padStart(2, '0');
const utcDay = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
const nextDay = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);

/** How far back a list of the newest `limit` submissions gives the verdicts whole. `times`: when each was made (ms);
 *  `day`: the platform's day of a time; `any`: the platform counts a submission on some day. */
function cutOf(times: number[], limit: number, day: (ms: number) => string, any: boolean): Pull['cut'] {
  const t = times.filter(Number.isFinite);
  if (!t.length) return any ? { at: Infinity, from: '9999-12-31' } : undefined; // submissions but no list: no verdict is known
  if (times.length < limit) return undefined; // the list holds every submission
  const at = Math.min(...t);
  return { at, from: nextDay(day(at)) };
}

/** Codeforces `user.status`: every submission, with its time and verdict. */
export function parseCodeforces(json: any): Pull {
  if (json?.status !== 'OK' || !Array.isArray(json.result)) throw new Error(json?.comment || 'unexpected answer');
  const pull: Pull & { links: Links } = { days: {}, ac: {}, links: {} };
  for (const s of json.result) {
    const day = localDay(new Date(s.creationTimeSeconds * 1000));
    pull.days[day] = (pull.days[day] ?? 0) + 1;
    if (s.verdict !== 'OK') continue;
    pull.ac[s.id] = day;
    const { contestId, index } = s.problem ?? {};
    // ids from 100000 up are gym contests, which the problem set does not have
    if (contestId && index) pull.links[s.id] = { day, url: `https://codeforces.com/${contestId < 100000 ? `problemset/problem/${contestId}/${index}` : `gym/${contestId}/problem/${index}`}` };
  }
  return pull;
}

/** LeetCode: one `submissionCalendar` per active year (a JSON string, "<00:00 UTC in seconds>": submissions), and the
 *  newest submissions with their verdicts (the public list stops at 20; its list of accepted ones leaves out a
 *  repeat of the same problem, so it is not used). Its days are UTC days, so the accepted ones are filed the same
 *  way: a solve before 05:30 IST lands on the day before. */
export function parseLeetCode(calendars: string[], recent: { id: string; titleSlug: string; timestamp: string; statusDisplay: string }[] | null): Pull {
  const pull: Pull & { links: Links } = { days: {}, ac: {}, links: {} };
  for (const c of calendars) for (const [sec, n] of Object.entries(JSON.parse(c) as Record<string, number>)) pull.days[utcDay(+sec)] = n;
  for (const s of recent ?? []) {
    if (s.statusDisplay !== 'Accepted') continue;
    pull.ac[s.id] = utcDay(+s.timestamp);
    pull.links[s.id] = { day: localDay(new Date(+s.timestamp * 1000)), url: `https://leetcode.com/problems/${s.titleSlug}/` };
  }
  const cut = cutOf((recent ?? []).map((s) => +s.timestamp * 1000), LC_LIST, (ms) => utcDay(ms / 1000), Object.keys(pull.days).length > 0);
  if (cut) pull.cut = cut;
  return pull;
}

/** CodeChef's profile page carries its heat map in a script: `userDailySubmissionsStats = [{"date":"2026-12-3","value":61}]`. */
export function parseCodeChefDays(html: string): Record<string, number> {
  const m = /userDailySubmissionsStats\s*=\s*(\[[^\]]*\])/.exec(html);
  if (!m) throw new Error('no such user, or the profile page changed');
  const days: Record<string, number> = {};
  for (const { date, value } of JSON.parse(m[1]) as { date: string; value: number }[]) {
    const [y, mo, d] = date.split('-');
    days[`${y}-${pad(mo)}-${pad(d)}`] = value;
  }
  return days;
}

/** The rows of CodeChef's "recent activity" table (`recent/user`), newest first. The time is printed as "09:25 PM 09/12/26"
 *  (IST). A practice problem's row has no link to the solution, so a row is known by its time and problem. */
export function parseCodeChefRecent(html: string): { key: string; day: string; ok: boolean }[] {
  const rows: { key: string; day: string; ok: boolean }[] = [];
  for (const row of html.split(/<tr\b/).slice(1)) {
    const m = /^[^>]*>\s*<td[^>]*title='(\d{1,2}:\d{2} [AP]M (\d{2})\/(\d{2})\/(\d{2}))'[\s\S]*?<td[^>]*title='([^']*)'/.exec(row);
    if (!m) continue; // the header, the pager, or a time that is not printed as a date
    rows.push({ key: `${m[1]} ${m[5]}`, day: `20${m[4]}-${m[3]}-${m[2]}`, ok: /<span[^>]*title='accepted'/.test(row) });
  }
  return rows;
}

/** HackerRank: `submission_histories` is day -> submissions; `recent_challenges` lists the solved challenges. */
export function parseHackerRank(histories: Record<string, number | string>, solved: { ch_slug: string; con_slug: string; created_at: string }[]): Pull {
  const pull: Pull = { days: {}, ac: {} };
  for (const [day, n] of Object.entries(histories)) pull.days[day] = Number(n);
  for (const s of solved) pull.ac[`${s.con_slug}/${s.ch_slug}`] = localDay(s.created_at);
  return pull;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** SmartInterviews (hive.smartinterviews.in) profile data: a heat map keyed "Thu Nov 12 2026" and the newest 10
 *  submissions with their verdicts. */
export function parseSmartInterviews(data: any): Pull {
  const pull: Pull & { links: Links } = { days: {}, ac: {}, links: {} };
  for (const [key, n] of Object.entries(data?.userSubmissionsHeatMapData ?? {})) {
    const m = /^\w{3} (\w{3}) (\d{1,2}) (\d{4})$/.exec(key);
    if (m && MONTHS.includes(m[1])) pull.days[`${m[3]}-${pad(MONTHS.indexOf(m[1]) + 1)}-${pad(m[2])}`] = Number(n);
  }
  const recent: any[] = Array.isArray(data?.recentSubmissions) ? data.recentSubmissions : [];
  for (const s of recent) {
    if (s.verdict !== 'Accepted') continue;
    const key = `${s.problemId}@${s.submittedAt}`, day = localDay(s.submittedAt);
    pull.ac[key] = day;
    if (s.contestSlug && s.problemSlug) pull.links[key] = { day, url: `https://hive.smartinterviews.in/contests/${s.contestSlug}/problems/${s.problemSlug}` }; // as its own profile page links
  }
  const cut = cutOf(recent.map((s) => Date.parse(s.submittedAt)), SI_LIST, (ms) => localDay(new Date(ms)), Object.keys(pull.days).length > 0);
  if (cut) pull.cut = cut;
  return pull;
}

// ---- reading the platforms ----

// the platforms answer a browser; some refuse a bare client
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
// shortcut: past 30 pages on one read (about 360 CodeChef rows, 600 HackerRank challenges) the older accepted are
// missing and nothing says so; give those two readers a `cut` when an account that large is linked
const PAGES = 30;

/** A site that did not give what was asked. The message fits after its name: "LeetCode: down for maintenance". */
export class SiteError extends Error {
  constructor(message: string, readonly kind: 'offline' | 'maintenance' | 'down' | 'busy' | 'blocked' | 'refused', readonly status = 0) {
    super(message);
  }
}

/** fetch threw: nothing came back. */
function noAnswer(e: any, seconds: number): SiteError {
  const code = String(e?.cause?.code ?? '');
  if (/^(ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN)$/.test(code)) return new SiteError('this computer is offline', 'offline');
  return new SiteError(e?.name === 'TimeoutError' ? `no answer in ${seconds} s` : `could not connect${code ? ` (${code})` : ''}`, 'down');
}

/** An error code, or a web page where data should be. */
function badAnswer(res: Response, body: string): SiteError {
  const http = `HTTP ${res.status}`;
  // a 200 page counts only when its title or a heading says so: an ordinary page may announce a coming maintenance
  if (/maintenance/i.test(res.url) || (res.status >= 500 ? /maintenance/i : /<(title|h[1-3])\b[^>]*>[^<]*maintenance/i).test(body)) return new SiteError('down for maintenance', 'maintenance', res.status);
  if (res.headers.get('cf-mitigated') === 'challenge') return new SiteError(`its bot check stopped the request (${http})`, 'blocked', res.status);
  if (res.status === 429) return new SiteError(`too many requests for now (${http})`, 'busy', res.status);
  if (res.ok) return new SiteError('a web page came instead of data', 'down', res.status);
  let said = '';
  try {
    const j = JSON.parse(body);
    said = String(j.comment || j.message || j.error || j.errors?.[0]?.message || ''); // "handle: User with handle x not found", "Not Found"
  } catch {
    /* not JSON */
  }
  if (res.status >= 500) return new SiteError(`trouble on its side (${http}${said ? `: ${said}` : ''})`, 'down', res.status);
  return new SiteError(said ? `${said} (${http})` : `it refused the request (${http})`, 'refused', res.status);
}

export async function get(url: string, init: RequestInit = {}, seconds = 20): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { 'user-agent': UA, ...init.headers }, signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) {
    throw noAnswer(e, seconds);
  }
  if (!res.ok) throw badAnswer(res, await res.text().catch(() => ''));
  return res;
}

export async function getJson(url: string, init: RequestInit = {}, seconds = 20): Promise<any> {
  const res = await get(url, init, seconds);
  const body = await res.text().catch((e) => { throw noAnswer(e, seconds); });
  try {
    return JSON.parse(body);
  } catch {
    throw badAnswer(res, body);
  }
}

/** A maintenance LeetCode announced on its site, kept in data/contests.json (shared/contests.ts reads it with the lists). */
export interface Maintenance { start: string; minutes: number }
/** The announced maintenance that covers this moment: to 2 hours past its end, since "about 30 minutes" can run over. */
export function lcMaintenance(now = Date.now()): Maintenance | null {
  const m = readJson<{ maintenance?: Maintenance | null }>(P.data('contests.json'), {}).maintenance;
  const start = m ? Date.parse(m.start) : NaN;
  return m && now >= start - 10 * 60000 && now < start + m.minutes * 60000 + 2 * 3600000 ? m : null;
}

const LC_QUERY = `query($u:String!,$y:Int){matchedUser(username:$u){userCalendar(year:$y){activeYears submissionCalendar}} recentSubmissionList(username:$u,limit:${LC_LIST}){id titleSlug timestamp statusDisplay}}`;

const FETCH: Pullers = {
  async codeforces(h) {
    return parseCodeforces(await getJson(`https://codeforces.com/api/user.status?handle=${encodeURIComponent(h)}`));
  },

  async leetcode(h) {
    const ask = async (year: number) => {
      const j = await getJson('https://leetcode.com/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', referer: 'https://leetcode.com/' },
        body: JSON.stringify({ query: LC_QUERY, variables: { u: h, y: year } }),
      });
      // "That user does not exist."; with no data at all it is LeetCode that failed, not his handle
      if (!j?.data?.matchedUser) throw j?.data || j?.errors ? new Error(j.errors?.[0]?.message || 'no such user') : new SiteError('an empty answer', 'down');
      return j.data;
    };
    const thisYear = new Date().getUTCFullYear();
    const first = await ask(thisYear);
    const calendars: string[] = [first.matchedUser.userCalendar.submissionCalendar];
    for (const y of first.matchedUser.userCalendar.activeYears as number[]) {
      if (y !== thisYear) calendars.push((await ask(y)).matchedUser.userCalendar.submissionCalendar);
    }
    return parseLeetCode(calendars, Array.isArray(first.recentSubmissionList) ? first.recentSubmissionList : null);
  },

  async codechef(h, since) {
    const days = parseCodeChefDays(await (await get(`https://www.codechef.com/users/${encodeURIComponent(h)}`)).text());
    const ac: Record<string, string> = {};
    for (let page = 0, pages = 1; page < Math.min(pages, PAGES); page++) {
      const j = await getJson(`https://www.codechef.com/recent/user?page=${page}&user_handle=${encodeURIComponent(h)}`);
      pages = Number(j.max_page) || 1;
      const rows = parseCodeChefRecent(String(j.content ?? ''));
      for (const r of rows) if (r.ok) ac[r.key] = r.day;
      // newest first: a page that reaches back before the day of the last sync ends the read (that day itself is read again)
      if (!rows.length || (since && rows[rows.length - 1].day < since)) break;
    }
    return { days, ac };
  },

  async hackerrank(h, since) {
    const base = `https://www.hackerrank.com/rest/hackers/${encodeURIComponent(h)}`;
    const histories = await getJson(`${base}/submission_histories`);
    const solved: { ch_slug: string; con_slug: string; created_at: string }[] = [];
    for (let page = 0, cursor = ''; page < PAGES; page++) {
      const j = await getJson(`${base}/recent_challenges?limit=20&cursor=${encodeURIComponent(cursor)}`);
      const models = Array.isArray(j.models) ? j.models : [];
      solved.push(...models);
      if (j.last_page || !models.length || !j.cursor || (since && localDay(models[models.length - 1].created_at) < since)) break;
      cursor = j.cursor;
    }
    return parseHackerRank(histories, solved);
  },

  async smartinterviews(h) {
    const j = await getJson(`https://hive.smartinterviews.in/api/user/getUserProfileData?username=${encodeURIComponent(h)}`).catch((e) => {
      // "This profile is private and cannot be accessed." (404): only the owner can open it, with the switch on that page
      throw /profile is private/i.test(e?.message) ? new SiteError('your profile there is private; turn on "Public Profile" at hive.smartinterviews.in/profile', 'refused', 404) : e;
    });
    if (!j?.data) throw new Error(j?.message || 'unexpected answer');
    return parseSmartInterviews(j.data);
  },
};

/** Why a platform was not read, in words that fit after its name. */
export function why(e: any, site = ''): string {
  if (e?.name === 'TimeoutError') return 'no answer in 20 s'; // while its page was coming in
  const m = site === 'leetcode' && e instanceof SiteError && (e.kind === 'down' || e.kind === 'maintenance') ? lcMaintenance() : null;
  if (!m) return String(e?.message || e);
  const at = new Date(m.start);
  return `down for maintenance (its notice: ${at.getDate()} ${MONTHS[at.getMonth()]} ${pad(at.getHours())}:${pad(at.getMinutes())}, about ${m.minutes} minutes)`;
}

let running: Promise<Outside> | null = null;

/** Reads every platform that has a handle in config.json and merges it into data/outside.json; answers the file's new
 *  content. A platform that fails keeps its earlier days and says why; one whose handle changed starts empty; one
 *  with no handle leaves the file. A second call while one runs gets the same run. */
export function syncOutside(pull: Pullers = FETCH): Promise<Outside> {
  running ??= (async () => {
    const handles = loadConfig().platforms;
    const before = loadOutside();
    const read = await Promise.all(PLATFORMS.map(async ({ id }): Promise<PlatformData | null> => {
      const handle = typeof handles[id] === 'string' ? handles[id].trim() : '';
      if (!handle) return null;
      const prev = before[id]?.handle === handle ? before[id] : { handle, at: null, error: null, days: {}, ac: {}, acFrom: null };
      const at = isoLocal(); // when the read begins: the next short list must reach back to here for `ac` to stay whole
      try {
        const got = await pull[id](handle, prev.at ? localDay(prev.at) : null);
        // a short list joins the verdicts held so far only if it reaches back to the last sync; if not, `ac` is whole from this list on
        const acFrom = !got.cut ? null : prev.at && got.cut.at <= Date.parse(prev.at) ? prev.acFrom : got.cut.from;
        return { handle, at, error: null, days: { ...prev.days, ...got.days }, ac: { ...prev.ac, ...got.ac }, acFrom, ...(got.links && { links: { ...prev.links, ...got.links } }) };
      } catch (e) {
        return { ...prev, error: why(e, id) };
      }
    }));
    const next: Outside = {};
    PLATFORMS.forEach(({ id }, i) => { if (read[i]) next[id] = read[i]; });
    if (JSON.stringify(next) !== JSON.stringify(before)) writeJson(P.data('outside.json'), next);
    return next;
  })().finally(() => { running = null; });
  return running;
}
