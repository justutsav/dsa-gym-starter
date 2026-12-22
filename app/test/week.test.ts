import './env';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { before, beforeEach, test } from 'node:test';
import { initGym } from '../launcher/init';
import { P, appendJsonl, isoLocal, listProblems, withLock, writeJson } from '../shared/store';
import { clearWeek, contestsAhead, followContests, formatWeek, loadWeek, setWeek, tickWeek, viewWeek, weekLine } from '../shared/week';

const SUN = new Date(2026, 11, 20, 12, 0); // a Sunday
const at = (days: number, hour = 12) => new Date(2026, 11, 20 + days, hour, 0);
const V = { id: 'DKCbsiDBN6c', title: 'Introduction to Backtracking', by: 'Abdul Bari', len: '8:15' };
let A = '', B = '';
let n = 0;
const solve = (problem: string, when: Date) => appendJsonl(P.data('submissions.jsonl'), { n: ++n, problem, ts: isoLocal(when), verdict: 'AC', passed: 1, total: 1 } as any);

before(() => {
  initGym();
  // the seeds are drafts until the judge has built them: two marked ready here
  for (const m of listProblems().slice(0, 2)) writeJson(`${P.problems()}/${m.id}/meta.json`, { ...m, status: 'ready' });
  [A, B] = listProblems().filter((m) => m.status === 'ready').map((m) => m.id);
  writeJson(P.data('youtube.json'), { channel: null, videos: { [V.id]: V } });
  writeJson(P.data('contests.json'), { at: null, errors: {}, list: [{ platform: 'codechef', id: 'START270', name: 'Starters 270', start: at(3, 20).toISOString(), minutes: 120, rated: true, url: 'https://www.codechef.com/START270' }] });
});
beforeEach(() => { clearWeek(); fs.rmSync(P.data('submissions.jsonl'), { force: true }); n = 0; });

const full = () => setWeek([`sun watch https://youtu.be/${V.id}`, `sun solve ${A.slice(0, 5)}`, 'wed contest starters 270', 'fri set', `sat solve ${B}`, 'sat note Your pick or skip code'], SUN, []);
const days = (d: Date, rows: any[] = []) => viewWeek(d, rows)!.stops.map((s) => `${s.day.slice(8)} ${s.kind}${s.done ? ' done' : ''}`);

test('the seven days run from today, and each thing carries what the app needs to open it', () => {
  full();
  const v = viewWeek(SUN, [])!;
  assert.deepEqual(days(SUN), ['20 watch', '20 solve', '23 contest', '25 set', '26 solve', '26 note']);
  assert.equal(v.now, `watch-${V.id}`);
  assert.deepEqual([v.stops[0].video, v.stops[1].problem, v.stops[2].at, v.stops[2].url, v.stops[3].at], [V, A, '20:00', 'https://www.codechef.com/START270', '18:00']);
  setWeek([`fri note Next Friday`, 'mon note Monday'], at(5), []); // planned on a Friday: Friday is today, Monday the one after
  assert.deepEqual(viewWeek(at(5), [])!.stops.map((s) => s.day), ['2026-12-25', '2026-12-28']);
});

test('every mistake is named and nothing is written', () => {
  assert.throws(() => setWeek(['sun watch aaaaaaaaaaa', 'sun solve p9999', 'thu contest Starters 270', 'wed contest Nope', 'someday rest', 'sat note', `mon solve ${A}`, `tue solve ${A}`, 'sun note solve p0001 again'], SUN, []), (e: Error) => {
    for (const part of ['gym videos', 'no ready problem', 'it starts on 2026-12-23 (wed)', 'It has: Starters 270', "write '<day> <kind>", 'at most 60', 'twice', 'not by its id']) assert.ok(e.message.includes(part), `${part}\n${e.message}`);
    return true;
  });
  assert.equal(loadWeek(), null);
  assert.throws(() => setWeek([], SUN, []), /needs things to do/);
});

test('a solve after it was planned ticks itself; one from before does not', () => {
  solve(A, at(0, 9));
  full();
  assert.ok(!days(SUN).some((d) => d.endsWith('done')));
  solve(A, at(0, 15));
  assert.deepEqual(days(SUN).slice(0, 2), ['20 solve done', '20 watch']); // done first, so the line he walked has no gap
});

test('what is missed stands on today, for as many days as it takes; a contest that is over is left out', () => {
  full();
  tickWeek(`watch-${V.id}`, true, SUN);
  assert.deepEqual(days(at(2)), ['20 watch done', '22 solve', '23 contest', '25 set', '26 solve', '26 note']);
  assert.deepEqual(days(at(3, 23)), ['20 watch done', '23 solve', '23 contest', '25 set', '26 solve', '26 note']); // over, but he can still tick it today
  assert.deepEqual(days(at(9)), ['20 watch done', '29 solve', '29 set', '29 solve', '29 note']);
});

test('the Friday set is done when its problems are', () => {
  full();
  const set = (status: string) => [{ id: 'x', status: 'solved', set: '2026-12-25' }, { id: 'y', status, set: '2026-12-25' }, { id: 'z', status: 'new', set: '2026-12-18' }];
  assert.ok(days(at(6), set('attempted')).includes('26 set'));
  assert.ok(days(at(6), set('studied')).includes('25 set done'));
});

test('planned again in the week: what he did stays, with its tick; after the week, or when all is done, a new one starts', () => {
  full();
  tickWeek(`watch-${V.id}`, true, SUN);
  solve(A, at(1));
  setWeek([`wed solve ${B}`, 'thu note Templates'], at(3), []);
  assert.deepEqual(days(at(3)), ['20 watch done', '20 solve done', '23 solve', '24 note']);
  assert.equal(loadWeek()!.from, '2026-12-20');
  setWeek([`wed watch ${V.id}`, 'thu note Templates'], at(3), []);
  assert.deepEqual(days(at(3)), ['20 solve done', '23 watch done', '24 note']); // planned again: it keeps its tick
  setWeek(['sun note A new week'], at(7), []);
  assert.deepEqual(days(at(7)), ['27 note']);
  tickWeek('note-a-new-week', true, at(7));
  assert.equal(viewWeek(at(7), [])!.now, null);
  setWeek(['tue note Once more'], at(8), []);
  assert.deepEqual(days(at(8)), ['29 note']);
});

test('a tick can be taken back; one for a thing that left the plan is refused', () => {
  full();
  tickWeek('note-your-pick-or-skip-code', true, SUN);
  tickWeek('note-your-pick-or-skip-code', false, SUN);
  assert.ok(!days(SUN).some((d) => d.endsWith('done')));
  assert.throws(() => tickWeek('note-gone', true, SUN), /not in the week plan/);
});

test('a broken week.json is no plan; the coach\'s text can go back into gym week set', () => {
  for (const bad of ['', '{"items": 5}', 'null', '[]', '{"items": []}', '{"items": [null]}']) { fs.writeFileSync(P.data('week.json'), bad); assert.equal(viewWeek(SUN, []), null, bad); }
  assert.equal(weekLine(null), null);
  full();
  const v = viewWeek(SUN, [])!, args = [...formatWeek(v).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.equal(args.length, 6);
  setWeek(args, SUN, []);
  assert.deepEqual(viewWeek(SUN, [])!.stops, v.stops);
  assert.match(weekLine(v)!, /today: watch "Introduction to Backtracking", solve /);
});

test('the coach sees the contests of these seven days, by the names the plan takes', () => {
  assert.equal(contestsAhead(SUN), 'Contests in these seven days: wed 20:00 "Starters 270"');
  assert.match(contestsAhead(at(3, 21)), /none/); // it has begun
  assert.match(contestsAhead(at(-4)), /none/); // the eighth day
});

test('a thing of an earlier week planned again is open again', () => {
  setWeek([`sun watch ${V.id}`, `sun solve ${A}`, 'mon note Templates'], SUN, []);
  for (const id of [`watch-${V.id}`, 'note-templates']) tickWeek(id, true, SUN);
  solve(A, at(1));
  setWeek([`sun watch ${V.id}`, `sun solve ${A}`, 'mon note Templates'], at(14), []);
  assert.ok(!days(at(14)).some((d) => d.endsWith('done')), days(at(14)).join());
});

test('what is done is not offered as text for gym week set: a Sunday would become the next one', () => {
  full();
  tickWeek(`watch-${V.id}`, true, SUN);
  const args = [...formatWeek(viewWeek(at(2), [])!).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.equal(args.length, 5);
  setWeek(args.filter((a) => !a.includes('fri')), at(2), []);
  assert.deepEqual(days(at(2)), ['20 watch done', '22 solve', '23 contest', '26 solve', '26 note']);
});

test('ticked today stays when the week is planned again today, also past its seventh day', () => {
  setWeek(['sun note Old one', 'mon note Open'], SUN, []);
  tickWeek('note-old-one', true, SUN);
  setWeek(['sat note Open', 'sun note Small'], at(6), []);
  tickWeek('note-small', true, at(7));
  setWeek(['mon note Open'], at(7), []);
  assert.deepEqual(days(at(7)), ['27 note done', '28 note']);
});

test('a week with nothing left on it is no week: a contest that is over was all of it', () => {
  setWeek(['wed contest Starters 270'], SUN, []);
  assert.equal(viewWeek(at(4), []), null);
});

test('a contest over midnight keeps its day and can still be ticked when it is over', () => {
  const file = P.data('contests.json'), was = fs.readFileSync(file, 'utf8');
  writeJson(file, { at: null, errors: {}, list: [{ platform: 'codechef', id: 'LATE', name: 'Late one', start: at(3, 23).toISOString(), minutes: 120, rated: true, url: 'https://x.test' }] });
  setWeek(['wed contest Late one', 'fri note N'], SUN, []);
  fs.writeFileSync(file, was);
  assert.deepEqual(days(at(4, 0)), ['23 contest', '25 note']);
  assert.deepEqual(days(at(4, 9)), ['23 contest', '25 note']);
  assert.deepEqual(days(at(5, 0)), ['25 note']);
});

test('a missed set does not say 18:00 on another day', () => {
  setWeek(['fri set'], SUN, []);
  assert.deepEqual([5, 7].map((d) => viewWeek(at(d), [])!.stops[0].at), ['18:00', undefined]);
});

test('a contest its platform moves is moved on the trail too, and stays there when it is over', () => {
  const file = P.data('contests.json'), was = fs.readFileSync(file, 'utf8');
  const calendar = (...list: object[]) => { writeJson(file, { at: null, errors: {}, list }); followContests(); };
  setWeek(['wed contest Starters 270', 'fri note N'], SUN, []);
  const planned = fs.readFileSync(P.data('week.json'), 'utf8');
  followContests();
  assert.equal(fs.readFileSync(P.data('week.json'), 'utf8'), planned); // nothing moved: nothing is written
  try {
    calendar({ platform: 'codechef', id: 'START270', name: 'Starters 270 (moved)', start: at(4, 21).toISOString(), minutes: 60, rated: true, url: 'https://x.test/moved' });
    calendar(); // it is over, and the calendar has forgotten it
    assert.deepEqual(viewWeek(SUN, [])!.stops.map((s) => [s.day, s.title, s.at, s.url]), [['2026-12-24', 'Starters 270 (moved)', '21:00', 'https://x.test/moved'], ['2026-12-25', 'N', undefined, undefined]]);
    assert.deepEqual(days(at(4, 23)), ['24 contest', '25 note']); // he can still tick it on its new day
  } finally {
    fs.writeFileSync(file, was);
  }
});

test('a problem that is gone leaves the trail', () => {
  full();
  fs.renameSync(P.problem(A), `${P.problem(A)}.gone`);
  try {
    assert.deepEqual(viewWeek(SUN, [])!.stops.filter((s) => s.kind === 'solve').map((s) => s.problem), [B]);
    assert.ok(!formatWeek(viewWeek(SUN, [])!).includes(A));
    assert.throws(() => tickWeek(`solve-${A}`, true, SUN), /not in the week plan/);
  } finally {
    fs.renameSync(`${P.problem(A)}.gone`, P.problem(A));
  }
});

test('his tick and the coach\'s new plan at the same moment: neither is lost', async () => {
  full();
  const file = P.data('week.json');
  const kid = withLock(file, () => {
    const w = loadWeek()!; // this process is in the middle of its change
    const kid = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '..', 'shared', 'week.js'))}).tickWeek('watch-${V.id}', true, new Date())`], { stdio: 'inherit' });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800); // long enough for the other one to have written
    w.items[5].title = 'Changed here';
    writeJson(file, w);
    return kid;
  });
  assert.deepEqual(await once(kid, 'exit'), [0, null]);
  assert.deepEqual([!!loadWeek()!.items[0].done, loadWeek()!.items[5].title], [true, 'Changed here']);
  assert.equal(fs.existsSync(`${file}.lock`), false);
});

test('a lock left by a process that died does not stop the next one', () => {
  full();
  const lock = `${P.data('week.json')}.lock`, old = new Date(Date.now() - 60000);
  fs.mkdirSync(lock);
  fs.utimesSync(lock, old, old);
  tickWeek(`watch-${V.id}`, true, SUN);
  assert.ok(loadWeek()!.items[0].done);
  assert.throws(() => withLock(P.data('week.json'), () => { throw new Error('mine'); }), /mine/);
  assert.equal(fs.existsSync(lock), false);
});
