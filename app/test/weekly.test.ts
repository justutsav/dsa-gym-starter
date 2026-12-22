import './env';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { initGym } from '../launcher/init';
import { newProblem } from '../shared/problems';
import { pressed, unsent } from '../server/coach';
import { weeklyMake, weeklyState, weeklyTick } from '../server/weekly';
import { APP_DIR, GYM_DIR, P, appendJsonl, holdsPlanted, isoLocal, listProblems, loadMeta, loadState, readJson, saveState, writeJson } from '../shared/store';
import { loadWeekly, recordRequest, weekKey, weeklyDue } from '../shared/weekly';

before(() => { initGym(); });

test('the week key is the Friday whose 18:00 began the week, in local time', () => {
  assert.equal(weekKey(new Date(2026, 11, 18, 17, 59)), '2026-12-11');
  assert.equal(weekKey(new Date(2026, 11, 18, 18, 0)), '2026-12-18');
  assert.equal(weekKey(new Date(2026, 11, 20, 23, 59)), '2026-12-18'); // Sunday night
  assert.equal(weekKey(new Date(2026, 11, 25, 17, 59)), '2026-12-18');
  assert.equal(weekKey(new Date(2026, 11, 25, 18, 0)), '2026-12-25');
  assert.equal(weekKey(new Date(2027, 0, 1, 10, 0)), '2026-12-25'); // a Friday morning across the new year
});

test('a set is due when the switch is on, 3 problems are solved, none has this week, under 3 asks, the last over 30 minutes ago', () => {
  const now = new Date(2026, 11, 18, 19, 0);
  const ago = (min: number) => isoLocal(new Date(now.getTime() - min * 60000));
  const base = { now, enabled: true, solved: 3, keys: [] as string[], requests: [] as string[] };
  assert.deepEqual([weeklyDue(base).due, weeklyDue(base).key], [true, '2026-12-18']);
  assert.equal(weeklyDue({ ...base, enabled: false }).due, false);
  assert.equal(weeklyDue({ ...base, solved: 2 }).due, false);
  assert.equal(weeklyDue({ ...base, keys: ['2026-12-11', '2026-12-18'] }).due, false); // one item made is enough: never asked again
  assert.equal(weeklyDue({ ...base, keys: ['2026-12-11'] }).due, true); // last week's set does not count
  assert.equal(weeklyDue({ ...base, requests: [ago(200), ago(100), ago(60)] }).due, false);
  assert.equal(weeklyDue({ ...base, requests: [ago(29)] }).due, false);
  assert.equal(weeklyDue({ ...base, requests: [ago(31)] }).due, true);
});

test('asks are recorded per week in data/weekly.json', () => {
  const d = new Date(2026, 11, 18, 18, 30);
  assert.deepEqual(loadWeekly(), { requests: {} });
  recordRequest('2026-12-18', d);
  assert.deepEqual(loadWeekly().requests['2026-12-18'], [isoLocal(d)]);
});

test('an empty or broken data/weekly.json counts as no asks: boot reads it, so it must not keep the window from opening', () => {
  const file = P.data('weekly.json'), good = fs.readFileSync(file, 'utf8');
  for (const bad of ['', '{"requests": {', 'null', '[]', '{"requests": 5}']) {
    fs.writeFileSync(file, bad);
    assert.deepEqual(loadWeekly(), { requests: {} }, JSON.stringify(bad));
  }
  fs.writeFileSync(file, good);
});

test('a set problem carries its week in meta.json, from the function and from the CLI; a key that is not a date is refused', () => {
  assert.equal(loadMeta(path.basename(newProblem('two-sums', 'arrays', 1, '2026-12-18'))).set, '2026-12-18');
  assert.equal(loadMeta(path.basename(newProblem('plain-one', 'arrays', 1))).set, undefined);
  assert.throws(() => newProblem('bad-key', 'arrays', 1, 'friday'), /set must be a date YYYY-MM-DD/);
  const r = spawnSync(path.join(GYM_DIR, 'bin', 'gym'), ['new-problem', 'cli-made', '--topic', 'arrays', '--level', '2', '--set', '2026-12-18'],
    { encoding: 'utf8', env: { ...process.env, GYM_APP_DIR: APP_DIR } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(listProblems().find((m) => m.id.endsWith('-cli-made'))?.set, '2026-12-18');
});

test('the coach is told that a fix-the-bug problem was planted, on every message; a LeetCode template beside a problem is no planted bug', () => {
  const gym = (...a: string[]) => spawnSync(path.join(GYM_DIR, 'bin', 'gym'), a, { encoding: 'utf8', env: { ...process.env, GYM_APP_DIR: APP_DIR } }).stdout;
  const id = path.basename(newProblem('find-it', 'arrays', 1, '2026-12-18'));
  saveState({ ...loadState(), currentProblem: id });
  fs.writeFileSync(path.join(P.problem(id), 'starter.cpp'), 'int main() {}\n');
  assert.doesNotMatch(gym('state'), /planted/);
  fs.writeFileSync(path.join(P.problem(id), 'ref', 'bug.md'), 'Line 1.\n');
  for (const cmd of ['state', 'context']) assert.match(gym(cmd), /one planted bug \(problems\/p\d{4}-find-it\/ref\/bug\.md\).*never gym log-mistake.*where it is and what kind it is come only through hints/, cmd);
  saveState({ ...loadState(), currentProblem: null });
});

test('why a set is not due has a code for the page', () => {
  const now = new Date(2026, 11, 18, 19, 0);
  const ago = (min: number) => isoLocal(new Date(now.getTime() - min * 60000));
  const base = { now, enabled: true, solved: 3, keys: [] as string[], requests: [] as string[] };
  const cases = [{}, { enabled: false }, { solved: 2 }, { keys: ['2026-12-18'] }, { requests: [ago(200), ago(100), ago(60)] }, { requests: [ago(29)] }];
  assert.deepEqual(cases.map((c) => weeklyDue({ ...base, ...c }).code), ['due', 'off', 'few', 'made', 'capped', 'wait']);
});

// ---- the server's side (server/weekly.ts): the tick, the button, his unsent message ----

const FRI = new Date(2027, 0, 8, 18, 1); // a Friday, one minute into its week
const KEY = '2027-01-08';
const QUIET = { idleMs: 60000, draft: false };
const after = (min: number) => new Date(FRI.getTime() + min * 60000);
const setConfig = (over: object) => writeJson(P.config(), { ...readJson<object>(P.config(), {}), ...over });
/** A coach that is free, and what it was asked. */
function freeCoach(over: object = {}) {
  const sent: string[] = [];
  return { sent, status: () => ({ available: true, running: true, ready: true, busy: false, pending: [] as string[], ...over }), request: (kind: string, text: string) => void sent.push(`${kind}: ${text}`) };
}
/** A problem of the gym with an Accepted submission: the stats count it as solved (a draft is not listed). */
function solve(slug: string, n: number) {
  const id = path.basename(newProblem(slug, 'arrays', 1));
  writeJson(path.join(P.problem(id), 'meta.json'), { ...loadMeta(id), status: 'ready' });
  appendJsonl(P.data('submissions.jsonl'), { n, ts: isoLocal(new Date(2027, 0, 1, 10, n)), problem: id, verdict: 'AC', passed: 1, total: 1 });
}

test('the tick asks Claude Code for the set once the week has begun: three problems solved, he is quiet, no unsent message, the coach free', () => {
  setConfig({ agent: 'claude' });
  const coach = freeCoach();
  assert.equal(weeklyTick(FRI, coach, QUIET), null, 'nothing solved: nothing to revise');
  assert.equal(weeklyState(FRI).code, 'few');
  [1, 2, 3].forEach((n) => solve(`done-${n}`, n));
  assert.deepEqual(weeklyState(FRI), { key: KEY, code: 'due', asked: null, auto: true });
  // each of these alone holds the request back
  assert.equal(weeklyTick(FRI, coach, { idleMs: 60000, draft: true }), null, 'a message he typed and has not sent');
  assert.equal(weeklyTick(FRI, coach, { idleMs: 44000, draft: false }), null, 'he typed or clicked in the last 45 s');
  for (const over of [{ busy: true }, { pending: ['hint'] }, { ready: false }, { running: false }, { available: false }, { draft: true }]) {
    assert.equal(weeklyTick(FRI, freeCoach(over), QUIET), null, JSON.stringify(over));
  }
  setConfig({ weeklySet: false });
  assert.equal(weeklyTick(FRI, coach, QUIET), null, 'switched off');
  setConfig({ weeklySet: true, agent: 'codex' });
  assert.equal(weeklyTick(FRI, coach, QUIET), null, 'only Claude Code says when it is busy');
  setConfig({ agent: 'claude' });
  assert.deepEqual([coach.sent, loadWeekly().requests[KEY]], [[], undefined], 'nothing asked or recorded so far');

  assert.equal(weeklyTick(FRI, coach, QUIET), KEY);
  assert.deepEqual(coach.sent, [`weekly: /gym-weekly ${KEY}`]);
  assert.deepEqual(loadWeekly().requests[KEY], [isoLocal(FRI)]);
  assert.equal(weeklyState(FRI).asked, isoLocal(FRI));
  assert.equal(weeklyTick(after(1), coach, QUIET), null, 'asked a minute ago');
  assert.equal(weeklyTick(after(31), coach, QUIET), KEY, 'the coach made nothing: asked again after 30 minutes');
  newProblem('set-item', 'arrays', 1, KEY);
  assert.equal(weeklyTick(after(62), coach, QUIET), null, 'one item, even a draft, and the week is never asked for again');
  assert.equal(weeklyState(after(62)).code, 'made');
  assert.equal(coach.sent.length, 2);
});

test('the button asks once for any agent; a week that has its set, a switch that is off and a coach that is not running are refused', () => {
  const sat = new Date(2027, 0, 16, 9, 0); // the week after, Saturday morning
  setConfig({ agent: 'codex' });
  const coach = freeCoach();
  assert.equal(weeklyTick(sat, coach, QUIET), null);
  assert.equal(weeklyState(sat).auto, false);
  assert.throws(() => weeklyMake(sat, freeCoach({ available: false })), /coach is not running/);
  assert.equal(weeklyMake(sat, coach), '2027-01-15');
  assert.deepEqual(coach.sent, ['weekly: /gym-weekly 2027-01-15']);
  assert.equal(weeklyState(sat).asked, isoLocal(sat));
  newProblem('next-item', 'arrays', 1, '2027-01-15');
  assert.throws(() => weeklyMake(sat, coach), /already has its set/);
  setConfig({ weeklySet: false });
  assert.throws(() => weeklyMake(new Date(2027, 0, 23, 9, 0), coach), /switched off/);
  setConfig({ weeklySet: true });
  assert.equal(coach.sent.length, 1);
});

test('a message may stand unsent in the coach terminal until a plain Enter or Ctrl+C; what the terminal sends by itself is not his', () => {
  const stands = (...chunks: string[]) => unsent(chunks.reduce(pressed, ''));
  const E = '\x1b', paste = (s: string) => `${E}[200~${s}${E}[201~`;
  const yes: Record<string, string[]> = {
    'typed words': ['abc'], 'words after a sent message': ['abc', '\r', 'd'], 'a paste that ends with a new line': [paste('int main() {\r}\r')],
    'words, then that paste': ['why? ', paste('int x;\r')], 'Alt+Enter': ['one', `${E}\r`], 'Esc, then Enter, in two pieces': ['one', E, '\r'],
    'a backslash, then Enter': ['one\\', '\r'], 'Ctrl+J': ['one', '\n'], 'Up brings back an old message': [`${E}[A`],
  };
  for (const [name, keys] of Object.entries(yes)) assert.equal(stands(...keys), true, name);
  const own = [`${E}[<64;10;5M`, `${E}[<35;10;5m`, `${E}[I`, `${E}[O`, `${E}[5~`, `${E}[6~`, `${E}[?1;2c`, `${E}[>0;276;0c`, `${E}[0n`, `${E}[12;40R`, `${E}[?12;40R`, `${E}[8;30;100t`, `${E}[?0u`, `${E}[?2026;2$y`,
    `${E}]11;rgb:1414/1414/1414${E}\\`, `${E}]11;rgb:1414/1414/1414\x07`, `${E}P>|xterm.js(5.5.0)${E}\\`];
  for (const k of own) {
    assert.equal(stands(k), false, `${JSON.stringify(k)} alone`);
    assert.equal(stands('abc', '\r', k), false, `${JSON.stringify(k)} after a sent message`);
    assert.equal(stands('abc', k), true, `${JSON.stringify(k)} after words`);
  }
  for (const keys of [['abc', '\r'], ['abc\r'], ['abc', '\x03'], ['abc', `${E}[A`, '\r']]) assert.equal(stands(...keys), false, JSON.stringify(keys));
});

test('the editor holds the program with the planted bug until he writes his own', () => {
  const id = 'p0990-planted';
  const given = '#include <bits/stdc++.h>\nusing namespace std;\n\nint sum(int n) {\n    if (n == 0) return 0;\n    sum(n - 1);\n    return n;\n}\n\nint main() {\n    int n;\n    cin >> n;\n    cout << sum(n) << endl;\n}\n';
  fs.mkdirSync(path.join(P.problem(id), 'ref'), { recursive: true });
  fs.writeFileSync(path.join(P.problem(id), 'starter.cpp'), given);
  assert.equal(holdsPlanted(id, 'cpp'), false, 'a starter alone is a LeetCode template, not a planted bug');
  fs.writeFileSync(path.join(P.problem(id), 'ref', 'bug.md'), 'Line 6.\n');
  assert.equal(holdsPlanted(id, 'cpp'), true, 'nothing typed yet');
  assert.equal(holdsPlanted(id, 'java'), false, 'no program was given in Java');
  fs.mkdirSync(path.dirname(P.workspace(id, 'cpp')), { recursive: true });
  fs.writeFileSync(P.workspace(id, 'cpp'), given.replace('    sum(n - 1);\n    return n;', '    return n + sum(n - 1);'));
  assert.equal(holdsPlanted(id, 'cpp'), true, 'his fix in the given program');
  fs.writeFileSync(P.workspace(id, 'cpp'), '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    long long k, total = 0;\n    cin >> k;\n    for (int i = 1; i <= k; i++) total += i;\n    cout << total;\n}\n');
  assert.equal(holdsPlanted(id, 'cpp'), false, 'his own program');
  fs.rmSync(P.problem(id), { recursive: true });
});
