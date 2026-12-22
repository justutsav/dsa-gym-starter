import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadPlan, planLine, setPlan, viewPlan } from '../shared/plan';
import { P, writeJson } from '../shared/store';

const make = (id: string, title: string, set?: string) => {
  fs.mkdirSync(P.problem(id), { recursive: true });
  writeJson(path.join(P.problem(id), 'meta.json'), { id, title, topics: ['recursion'], level: 1, timeLimitMs: 1000, memoryLimitMb: 256, checker: 'tokens', targets: [], why: '', createdAt: '2026-12-01T10:00:00+05:30', status: 'ready', set });
};
make('p0001-a', 'A'); make('p0002-b', 'B'); make('p0003-c', 'C');
const rows = (...s: string[]) => ['p0001-a', 'p0002-b', 'p0003-c'].map((id, i) => ({ id, title: 'ABC'[i], status: s[i] as 'new' }));

test('a plan is refused whole, with every mistake named, and the old one stays', () => {
  setPlan('Class is here', ['Recursion: p0001, p0002-b', 'Prefix sums']);
  assert.deepEqual(loadPlan()!.stages, [{ name: 'Recursion', problems: ['p0001-a', 'p0002-b'] }, { name: 'Prefix sums', problems: [] }]);
  assert.throws(() => setPlan('', ['Recursion: p0001 p0009 p0001', ': p0002']), (e: Error) => /--why/.test(e.message) && /p0009/.test(e.message) && /twice/.test(e.message) && /needs a name/.test(e.message));
  assert.throws(() => setPlan('Do p0001 first', ['Recursion p0001']), /by title[\s\S]*|after a colon/);
  make('p0004-d', 'D', '2026-12-18');
  assert.throws(() => setPlan('Why', ['Recursion: p0001 p0004']), /p0004-d is in a weekly set/); // "don't mix with problems"
  assert.equal(loadPlan()!.why, 'Class is here');
});

test('now is the first problem not done; an empty stage asks for one; done stages pass', () => {
  const plan = setPlan('Why', ['Recursion: p0001 p0002', 'Prefix sums', 'Stack: p0003']);
  const topics = ['recursion', 'prefix-sums'];
  const a = viewPlan(plan, rows('solved', 'attempted', 'new'), [], topics)!;
  assert.deepEqual([a.at, a.now, a.stages[1].topic, a.stages[2].topic], [0, 'p0002-b', 'prefix-sums', null]);
  const b = viewPlan(plan, rows('solved', 'solved', 'new'), [], topics)!;
  assert.deepEqual([b.at, b.now], [1, null]);
  assert.match(planLine(b), /Prefix sums, which has no open problem/);
  assert.equal(viewPlan(setPlan('Why', ['Recursion: p0001']), rows('solved', 'new', 'new'), [], topics)!.at, 1);
});

test('a problem he was shown counts once he solves it after it came into the plan, and a new plan keeps that', () => {
  const plan = setPlan('Redo', ['Again: p0003']);
  const before = [{ problem: 'p0003-c', ts: '2026-01-01T10:00:00+05:30' }], after = [{ problem: 'p0003-c', ts: new Date(Date.now() + 1000).toISOString() }];
  assert.equal(viewPlan(plan, rows('new', 'new', 'studied'), before, [])!.now, 'p0003-c');
  assert.equal(viewPlan(plan, rows('new', 'new', 'studied'), after, [])!.now, null);
  assert.equal(setPlan('Other order', ['New: p0001', 'Again: p0003']).since['p0003-c'], plan.since['p0003-c']);
});
