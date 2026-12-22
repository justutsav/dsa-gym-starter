// The week plan (docs/superpowers/specs/2026-12-20-week-plan-design.md): seven days of things to watch, solve and do, set
// by the coach with `gym week set` and kept in data/week.json. The app shows it as the trail on top of Weekly. What is
// done is worked out when it is shown, and a thing not done on its day stands on today: nothing is ever late.
import fs from 'node:fs';
import path from 'node:path';
import { type Contest, endsAt, loadContests } from './contests';
import type { ProblemRow } from './stats';
import { P, isoLocal, listProblems, loadSubmissions, readJson, withLock, writeJson } from './store';
import { weekKey } from './weekly';
import { type Video, loadShelf, videoId } from './youtube';

export const WEEK_KINDS = ['watch', 'solve', 'contest', 'set', 'note'] as const;
export type WeekKind = (typeof WEEK_KINDS)[number];
export interface WeekItem {
  id: string; // its kind and what it is: the same thing planned again keeps its tick
  kind: WeekKind;
  day: string; // YYYY-MM-DD, the day it was planned for
  title: string;
  added: string; // when it came into the plan: a problem counts as solved from then on
  done?: string; // when he ticked it
  at?: string; // HH:MM
  ends?: string; // a contest's end
  url?: string; // a contest's page
  problem?: string;
  set?: string; // a weekly set's key
  video?: Video;
}
export interface Week { ts: string; from: string; items: WeekItem[] }
/** What the window draws, in the order of the trail. `ticked`: done by his own tick, so he can take it back. */
export interface WeekStop { id: string; kind: WeekKind; day: string; title: string; done: boolean; ticked: boolean; at?: string; url?: string; problem?: string; video?: Video }
export interface WeekView { ts: string; today: string; stops: WeekStop[]; now: string | null }

type Row = Pick<ProblemRow, 'id' | 'status' | 'set'>;
const file = () => P.data('week.json');
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MAX = 21;
const dayOf = (d: Date) => isoLocal(d).slice(0, 10);
const dateOf = (day: string, hour = 0) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, hour); };
const plusDays = (day: string, n: number) => { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); };
const word = (day: string) => DAYS[dateOf(day).getDay()];

/** A file that cannot be read is no plan: the window must open. A problem deleted since is nothing to solve. */
export function loadWeek(): Week | null {
  try {
    const w = readJson<Week | null>(file(), null);
    if (!w || !Array.isArray(w.items) || !w.items.every((i) => i?.id && i.day && i.kind)) return null;
    return { ...w, items: w.items.filter((i) => i.kind !== 'solve' || fs.existsSync(path.join(P.problem(i.problem!), 'meta.json'))) };
  } catch {
    return null;
  }
}
export const clearWeek = () => withLock(file(), () => fs.rmSync(file(), { force: true }));

/** What an item takes from the calendar. */
const ofContest = (c: Contest) => ({ day: dayOf(new Date(c.start)), title: c.name, at: isoLocal(new Date(c.start)).slice(11, 16), ends: isoLocal(new Date(endsAt(c))), url: c.url });

function isDone(i: WeekItem, rows: Row[], accepted: { problem: string; ts: string }[]): boolean {
  if (i.done) return true;
  if (i.kind === 'solve') return accepted.some((a) => a.problem === i.problem && Date.parse(a.ts) >= Date.parse(i.added));
  const of = i.kind === 'set' ? rows.filter((r) => r.set === i.set) : [];
  return of.length > 0 && of.every((r) => r.status === 'solved' || r.status === 'studied');
}
const accepted = () => loadSubmissions().filter((s) => s.verdict === 'AC');

/** 'sun watch DKCbsiDBN6c', 'mon solve p0023', 'wed contest Starters 270', 'fri set', 'sat note Your pick or skip code'.
 *  Days are the seven from today on. What he has done in the running week stays. Throws with every mistake named. */
export const setWeek = (args: string[], now: Date, rows: Row[]): Week => withLock(file(), () => makeWeek(args, now, rows));
function makeWeek(args: string[], now: Date, rows: Row[]): Week {
  const today = dayOf(now), ts = isoLocal(now);
  const bad: string[] = [];
  const old = loadWeek(), ac = accepted();
  // the running week goes on; one that is over, or all done, does not: its things planned again start open
  const running = old && today < plusDays(old.from, 7) && old.items.some((i) => !isDone(i, rows, ac)) ? old : null;
  const ready = listProblems().filter((m) => m.status === 'ready');
  const videos = loadShelf().videos;
  const items: WeekItem[] = [];
  for (const a of args) {
    const no = (why: string) => void bad.push(`"${a}": ${why}`);
    const [, dayWord = '', kind = '', what = ''] = /^\s*([a-z]+)\s+([a-z]+)\b\s*([\s\S]*?)\s*$/i.exec(a) ?? [];
    const ahead = DAYS.indexOf(dayWord.slice(0, 3).toLowerCase());
    if (ahead < 0 || !(WEEK_KINDS as readonly string[]).includes(kind)) { no(`write '<day> <kind> <what>', day one of ${DAYS.join(', ')}, kind one of ${WEEK_KINDS.join(', ')}`); continue; }
    const day = plusDays(today, (ahead - now.getDay() + 7) % 7);
    const put = (ref: string, title: string, more: Partial<WeekItem> = {}) => {
      const id = `${kind}-${ref}`, was = running?.items.find((i) => i.id === id);
      if (items.some((i) => i.id === id)) no('it is in the week twice');
      else items.push({ id, kind: kind as WeekKind, day, title, added: was?.added ?? ts, ...(was?.done && { done: was.done }), ...more });
    };
    if (kind === 'watch') {
      const v = videos[videoId(what) ?? ''];
      if (v) put(v.id, v.title, { video: v });
      else no("not a video gym videos has listed: find one with gym videos '<topic>' and use its id");
    } else if (kind === 'solve') {
      const m = ready.find((x) => x.id === what || x.id.slice(0, 5) === what);
      if (!m) no('no ready problem by that id (gym stats lists them)');
      else if (m.set) no("it is in a weekly set: plan 'fri set' for the whole set");
      else put(m.id, m.title, { problem: m.id });
    } else if (kind === 'contest') {
      const c = what && loadContests().list.find((x) => x.id.toLowerCase() === what.toLowerCase() || x.name.toLowerCase().includes(what.toLowerCase()));
      if (!c) { no(`no such contest in the app's calendar. It has: ${loadContests().list.filter((x) => Date.parse(x.start) > now.getTime()).slice(0, 12).map((x) => x.name).join('; ') || 'none'}`); continue; }
      const { day: on, title, ...more } = ofContest(c);
      if (on !== day) no(`it starts on ${on} (${word(on)})`);
      else put(`${c.platform}-${c.id}`, title, more);
    } else if (kind === 'set') {
      const set = weekKey(dateOf(day, 23));
      put(set, 'Revision set', { set, ...(set === day && { at: '18:00' }) });
    } else if (!what || what.length > 60) no('a note says what to write, in at most 60 characters');
    else if (/\bp\d{4}/.test(what)) no('he reads it: name a problem by its title, not by its id');
    else put(what.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-'), what);
  }
  if (!items.length) bad.push(`a week needs things to do: gym week set 'sun watch <video id>' 'sun solve p0023' 'fri set'`);
  if (items.length > MAX) bad.push(`${items.length} things are too many: at most ${MAX}, and far fewer are better`);
  if (bad.length) throw new Error(bad.join('\n- '));

  // what he has done in the running week stays on the trail; of one past its seventh day only what he did today
  const past = old && !running && today >= plusDays(old.from, 7) ? old.items.filter((i) => i.done?.slice(0, 10) === today) : [];
  const kept = (running?.items ?? past).filter((i) => isDone(i, rows, ac) && !items.some((n) => n.id === i.id));
  const week: Week = { ts, from: running?.from ?? today, items: [...kept, ...items] };
  writeJson(file(), week);
  return week;
}

/** After the calendar was read: a contest that its platform moved or renamed is moved in the plan. Written down, because the
 *  calendar forgets a contest that is over, and he can still tick it that day. */
export function followContests(): void {
  const list = loadContests().list;
  withLock(file(), () => {
    const w = loadWeek();
    let moved = false;
    for (const i of w?.items ?? []) {
      const c = list.find((x) => `contest-${x.platform}-${x.id}` === i.id), is = c && ofContest(c);
      if (!is || (Object.keys(is) as (keyof typeof is)[]).every((k) => i[k] === is[k])) continue;
      Object.assign(i, is);
      moved = true;
    }
    if (moved) writeJson(file(), w);
  });
}

/** His tick in the app, or the taking back of one. */
export function tickWeek(id: string, on: boolean, now: Date): void {
  withLock(file(), () => {
    const w = loadWeek(), i = w?.items.find((x) => x.id === id);
    if (!w || !i) throw new Error('That is not in the week plan any more.');
    if (on) i.done = isoLocal(now);
    else delete i.done;
    writeJson(file(), w);
  });
}

export function viewWeek(now: Date, rows: Row[], week = loadWeek()): WeekView | null {
  if (!week) return null;
  const today = dayOf(now), ac = accepted();
  const stops = week.items.flatMap((i): WeekStop[] => {
    const done = isDone(i, rows, ac);
    if (!done && i.ends && i.ends.slice(0, 10) < today) return []; // a contest cannot be done tomorrow, only ticked on the day it ends
    const day = done || i.ends || i.day > today ? i.day : today;
    return [{ id: i.id, kind: i.kind, day, title: i.title, done, ticked: !!i.done, at: day === i.day ? i.at : undefined, url: i.url, problem: i.problem, video: i.video }];
  });
  if (!stops.length) return null;
  // by day; in a day what is done first, so the walked line never jumps over an open thing of that day
  stops.sort((a, b) => a.day.localeCompare(b.day) || Number(b.done) - Number(a.done));
  return { ts: week.ts, today, stops, now: stops.find((s) => !s.done)?.id ?? null };
}

const asArg = (s: WeekStop, i: WeekItem) => `${word(s.day)} ${s.kind}${s.kind === 'set' ? '' : ` ${i.video?.id ?? i.problem ?? i.title}`}`;
/** For the coach (`gym week`): each open line can go back into `gym week set`; a done one could not, its day is over. */
export function formatWeek(v: WeekView): string {
  const items = new Map(loadWeek()!.items.map((i) => [i.id, i]));
  return [`THE WEEK (he sees it as a trail in Weekly). Today is ${word(v.today)} ${v.today}. To change it, give gym week set the open lines; what is done stays by itself.`,
    ...v.stops.map((s) => (s.done ? `done ${word(s.day)} ${s.kind} "${s.title}"`
      : `${s.id === v.now ? 'NOW ' : '    '} '${asArg(s, items.get(s.id)!)}'${s.video || s.problem ? `  "${s.title}"` : ''}${s.at ? `  ${s.at}` : ''}`))].join('\n');
}
/** The contests of the seven days `gym week set` covers, by the names it takes. */
export function contestsAhead(now: Date): string {
  const last = plusDays(dayOf(now), 6);
  const list = loadContests().list.filter((c) => Date.parse(c.start) > now.getTime() && dayOf(new Date(c.start)) <= last);
  return `Contests in these seven days: ${list.map((c) => `${word(dayOf(new Date(c.start)))} ${isoLocal(new Date(c.start)).slice(11, 16)} "${c.name}"`).join('; ') || 'none in the calendar'}`;
}
/** One line of every message's context, or none without a plan. */
export function weekLine(v: WeekView | null): string | null {
  if (!v) return null;
  if (!v.now) return '[gym] Everything in his week plan is done. If he asks what comes next, offer to plan the next seven days (gym-week skill).';
  const open = v.stops.filter((s) => !s.done && s.day === v.today).map((s) => `${s.kind === 'set' ? 'do the' : s.kind} "${s.title}"${s.at ? ` at ${s.at}` : ''}`);
  return `[gym] His week plan (trail in Weekly), today: ${open.join(', ') || 'nothing left'}. If his week changes in this turn, run gym week set before you answer (gym week shows it).`;
}
