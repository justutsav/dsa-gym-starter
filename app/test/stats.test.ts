import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeStats, formatStats, StatsInput } from '../shared/stats';
import { DEFAULT_CONFIG, GymEvent, Meta, Mistake, Submission, Taxonomy } from '../shared/store';

const taxonomy: Taxonomy = {
  topicGroups: [{ group: 'Techniques', topics: ['binary-search', 'hashing', 'two-pointers'] }],
  mistakeTags: [{ tag: 'missing-braces', meaning: 'x' }, { tag: 'off-by-one', meaning: 'y' }],
};
const NOW = new Date('2026-12-01T18:00:00+05:30');
const TODAY = '2026-12-01T10:00:00+05:30';

let n = 0;
const meta = (id: string, level: number, topics = ['binary-search']): Meta => ({
  id, title: id, topics, level, timeLimitMs: 1000, memoryLimitMb: 256, checker: 'tokens', targets: [], why: '', createdAt: TODAY, status: 'ready',
});
const sub = (problem: string, verdict: Submission['verdict'], ts = TODAY): Submission => ({
  n: ++n, ts, problem, verdict, passed: 0, total: 10, firstFail: null, warnings: 0, maxTimeMs: 1, code: '', secondsSinceOpen: 60,
});
const stats = (problems: Meta[], submissions: Submission[], events: GymEvent[] = [], mistakes: Mistake[] = []) =>
  computeStats({ problems, submissions, events, mistakes, taxonomy, config: DEFAULT_CONFIG, now: NOW } as StatsInput);
const mastery = (s: ReturnType<typeof stats>, topic = 'binary-search') => s.topics.find((t) => t.topic === topic)!.mastery;

test('SPEC §8 worked check: mastery 22, 63, 83', () => {
  const l2 = ['a', 'b', 'c', 'd'].map((x) => meta(`p000${x}`, 2));
  const l3 = ['e', 'f'].map((x) => meta(`p000${x}`, 3));
  // one clean level-2 solve alone
  assert.equal(mastery(stats([l2[0]], [sub(l2[0].id, 'AC')])), 22);
  // four clean level-2 solves: sum = 8
  assert.equal(mastery(stats(l2, l2.map((m) => sub(m.id, 'AC')))), 63);
  // plus two clean level-3 solves: sum = 14
  assert.equal(mastery(stats([...l2, ...l3], [...l2, ...l3].map((m) => sub(m.id, 'AC')))), 83);
});

test('problem score: max(30, 100 - 10*wrong - hint - 5*reveals), fixed at the first AC', () => {
  const m = meta('p0001-x', 2);
  const subs = [sub(m.id, 'WA', '2026-12-01T09:00:00+05:30'), sub(m.id, 'CE', '2026-12-01T09:01:00+05:30'), sub(m.id, 'RE', '2026-12-01T09:02:00+05:30')];
  const ac = sub(m.id, 'AC', '2026-12-01T09:10:00+05:30');
  const events: GymEvent[] = [
    { ts: '2026-12-01T09:03:00+05:30', type: 'hint', problem: m.id, level: 1 },
    { ts: '2026-12-01T09:04:00+05:30', type: 'hint', problem: m.id, level: 2 },
    { ts: '2026-12-01T09:05:00+05:30', type: 'reveal', problem: m.id, submission: subs[0].n },
    // after the AC: must not change the score
    { ts: '2026-12-01T09:30:00+05:30', type: 'hint', problem: m.id, level: 3 },
    { ts: '2026-12-01T09:31:00+05:30', type: 'solution-viewed', problem: m.id },
  ];
  const later = sub(m.id, 'WA', '2026-12-01T09:40:00+05:30');
  const row = stats([m], [...subs, ac, later], events).problems[0];
  assert.equal(row.wrong, 2); // the CE does not count
  assert.equal(row.hints, 2);
  assert.equal(row.reveals, 1);
  assert.equal(row.score, 100 - 10 * 2 - 15 - 5); // 60
  assert.equal(row.status, 'solved');
  // floor at 30
  const many = [...Array(9)].map(() => sub(m.id, 'WA', '2026-12-01T08:00:00+05:30'));
  assert.equal(stats([m], [...many, sub(m.id, 'AC', '2026-12-01T09:00:00+05:30')]).problems[0].score, 30);
});

test('viewing the solution before AC: studied, score 0, no mastery credit', () => {
  const m = meta('p0001-x', 3);
  const s = stats([m], [sub(m.id, 'WA', '2026-12-01T09:00:00+05:30'), sub(m.id, 'AC', '2026-12-01T09:20:00+05:30')],
    [{ ts: '2026-12-01T09:10:00+05:30', type: 'solution-viewed', problem: m.id }]);
  assert.equal(s.problems[0].status, 'studied');
  assert.equal(s.problems[0].score, 0);
  assert.equal(mastery(s), 0);
});

test('mastery fades with a 60-day half-life; a secondary topic gets half credit', () => {
  const m = meta('p0001-x', 4, ['binary-search', 'hashing']);
  const fresh = stats([m], [sub(m.id, 'AC')]);
  assert.equal(mastery(fresh), Math.round(100 * (1 - Math.exp(-4 / 8)))); // 39
  assert.equal(mastery(fresh, 'hashing'), Math.round(100 * (1 - Math.exp(-2 / 8)))); // 22
  const old = stats([m], [sub(m.id, 'AC', '2026-10-02T10:00:00+05:30')]); // 60 days before NOW's date
  assert.equal(mastery(old), Math.round(100 * (1 - Math.exp(-(4 * Math.pow(0.5, (NOW.getTime() - new Date('2026-10-02T10:00:00+05:30').getTime()) / 86400000 / 60)) / 8))));
  assert.ok(mastery(old) < mastery(fresh));
  assert.equal(old.topics.find((t) => t.topic === 'binary-search')!.stale, true);
  assert.equal(fresh.topics.find((t) => t.topic === 'two-pointers')!.practised, false);
});

test('streaks and mistake status', () => {
  const ms = [1, 2, 3, 4, 5, 6].map((i) => meta(`p000${i}-x`, 1));
  const subs = [
    sub(ms[0].id, 'AC', '2026-11-20T10:00:00+05:30'),
    sub(ms[1].id, 'AC', '2026-11-21T10:00:00+05:30'),
    sub(ms[2].id, 'AC', '2026-11-22T23:50:00+05:30'),
    sub(ms[3].id, 'AC', '2026-11-29T10:00:00+05:30'),
    sub(ms[4].id, 'AC', '2026-11-30T10:00:00+05:30'),
    sub(ms[5].id, 'AC', '2026-11-30T11:00:00+05:30'),
  ];
  const mistakes: Mistake[] = [
    { ts: '2026-11-19T10:00:00+05:30', problem: null, submission: null, tag: 'missing-braces', kind: 'bug', note: '' },
    { ts: '2026-11-29T09:00:00+05:30', problem: ms[3].id, submission: null, tag: 'off-by-one', kind: 'bug', note: '' },
  ];
  const s = stats(ms, subs, [], mistakes);
  assert.equal(s.calendar.longestStreak, 3);
  assert.equal(s.calendar.currentStreak, 2); // 29th and 30th; today (Dec 1) not yet practised
  assert.equal(s.calendar.days['2026-11-30'], 2);
  const by = Object.fromEntries(s.mistakes.map((m) => [m.tag, m]));
  assert.equal(by['missing-braces'].status, 'fixed'); // 6 problems solved since it was last seen
  assert.equal(by['off-by-one'].status, 'active'); // seen 2 days ago, only 3 solved since
  assert.equal(s.lacking.length, 3);
  // Dec 1 2026 is a Tuesday: the current week starts Monday Nov 30, the one before on Nov 23
  assert.equal(s.mistakeWeeks.weekStarts.length, 12);
  assert.deepEqual(s.mistakeWeeks.weekStarts.slice(-2), ['2026-11-23', '2026-11-30']);
  const weeks = Object.fromEntries(s.mistakeWeeks.rows.map((r) => [r.tag, r.counts]));
  assert.deepEqual(weeks['off-by-one'].slice(-2), [1, 0]); // seen Sunday Nov 29: the week of Nov 23
  assert.deepEqual(weeks['missing-braces'].slice(-3), [1, 0, 0]); // seen Nov 19, in the week of Nov 16
  assert.equal(weeks['missing-braces'].reduce((a, b) => a + b, 0), 1);
  assert.equal(s.mistakeWeeks.rows.every((r) => r.older === 0), true);
  const old = stats(ms, subs, [], [{ ts: '2026-08-01T10:00:00+05:30', problem: null, submission: null, tag: 'off-by-one', kind: 'bug', note: '' }]);
  assert.deepEqual(old.mistakeWeeks.rows.map((r) => [r.tag, r.older, r.counts.reduce((a, b) => a + b, 0)]), [['off-by-one', 1, 0]]);
  // Accepted per day, the last Accepted day, the average score of solved problems, problems per topic and level
  assert.equal(s.calendar.accepted['2026-11-30'], 2);
  assert.equal(s.calendar.lastAccepted, '2026-11-30');
  assert.equal(s.avgScoreSolved, Math.round(s.problems.filter((p) => p.status === 'solved').reduce((a, p) => a + p.score!, 0) / s.problems.filter((p) => p.status === 'solved').length));
  const bs = s.topics.find((t) => t.topic === 'binary-search')!;
  assert.equal(bs.problems, ms.filter((m) => m.topics.includes('binary-search')).length);
  assert.equal(bs.byLevelTotal.reduce((a, b) => a + b, 0), bs.problems);
  assert.equal(stats([], []).avgScoreSolved, null);
  assert.equal(stats([], []).calendar.lastAccepted, null);
});

test('outside platforms: their days keep the streak and show beside the gym\'s own, which stay as they were', () => {
  const m = meta('p0001-x', 1);
  const pf = (days: Record<string, number>, ac: Record<string, string> = {}, acFrom: string | null = null) => ({ handle: 'someone', at: null, error: null, days, ac, acFrom });
  const input = { problems: [m], submissions: [sub(m.id, 'AC', '2026-11-28T10:00:00+05:30')], events: [], mistakes: [], taxonomy, config: DEFAULT_CONFIG, now: NOW } as StatsInput;
  const alone = computeStats(input).calendar;
  assert.deepEqual([alone.currentStreak, alone.longestStreak, alone.lastAccepted, alone.outside], [0, 1, '2026-11-28', []]);
  // the gym on 28 Nov, LeetCode on 29 and 30 Nov, Codeforces on 1 Dec (today): four days in a row
  const c = computeStats({
    ...input,
    outside: {
      leetcode: pf({ '2026-11-29': 4, '2026-11-30': 1 }, { a: '2026-11-30', b: '2026-11-30' }, '2026-11-30'),
      codeforces: pf({ '2026-12-01': 2, '2026-10-01': 1 }, { 7: '2026-12-01' }),
    },
  }).calendar;
  assert.deepEqual([c.currentStreak, c.longestStreak, c.lastAccepted], [4, 4, '2026-12-01']);
  assert.deepEqual(c.days, { '2026-11-28': 1 }); // the gym's own
  assert.deepEqual(c.accepted, { '2026-11-28': 1 });
  assert.deepEqual(c.outside.map((o) => [o.id, o.name, o.accepted]), [['codeforces', 'Codeforces', { '2026-12-01': 1 }], ['leetcode', 'LeetCode', { '2026-11-30': 2 }]]); // in the platforms' fixed order
  assert.deepEqual(c.outside[1].days, { '2026-11-29': 4, '2026-11-30': 1 });
  assert.deepEqual(c.outside.map((o) => o.acceptedFrom), [null, '2026-11-30']); // from which day each platform's accepted are whole
});

test('solved links: SmartInterviews only, each problem once a day, one without a page is counted', () => {
  const pf = (ac: Record<string, string>, links?: object) => ({ handle: 'a', at: null, error: null, days: {}, ac, acFrom: null, links }) as never;
  const solved = (outside: object) => computeStats({ problems: [], submissions: [], events: [], mistakes: [], taxonomy, config: DEFAULT_CONFIG, now: NOW, outside } as StatsInput).calendar.solved;
  const d = '2026-12-01', page = (url: string) => ({ day: d, url });
  assert.deepEqual(solved({
    codechef: pf({ '09:17 PM 01/12/26 CAKEQUEUE': d }),
    smartinterviews: pf({ 'a@1': d, 'a@2': d, 'b@3': d, 'c@4': d, 'a@5': '2026-12-02' }, { 'a@2': page('u/a'), 'b@3': page('u/b') }),
  }), { [d]: { links: ['u/a', 'u/b'], noLink: 1 }, '2026-12-02': { links: [], noLink: 1 } });
  assert.deepEqual(solved({}), {});
});

test('a weekly set problem carries its key in the stats rows and the stats text; others carry null', () => {
  const s = stats([{ ...meta('p0001-a', 1), set: '2026-12-18' }, meta('p0002-b', 1)], []);
  assert.deepEqual(s.problems.map((p) => p.set), ['2026-12-18', null]);
  assert.match(formatStats(s), /p0001-a \[binary-search L1\] new.*\[weekly 2026-12-18\]/);
  assert.doesNotMatch(formatStats(s), /p0002-b.*\[weekly/);
});
