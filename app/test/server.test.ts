import './env';
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { APP_DIR, GYM_DIR } from '../shared/store';
import { appVersion } from '../shared/updates';
import { weekKey } from '../shared/weekly';

const PORT = 4600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const P1 = 'p0001-find-in-sorted';
let server: ChildProcess;
let token = '';
let cookie = '';
// GitHub's answer about the latest release, and the phone app's file in it: the server asks nobody outside
const RELEASE = `data:application/json,${encodeURIComponent(JSON.stringify({ tag_name: `v${appVersion()}`, assets: [{ name: 'x.ipa', browser_download_url: 'data:application/zip,the%20app' }] }))}`;

const req = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(BASE + p, {
    method,
    redirect: 'manual',
    headers: { cookie, ...(method === 'GET' ? {} : { origin: BASE, 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (method: string, p: string, body?: unknown) => {
  const r = await req(method, p, body);
  const data: any = await r.json();
  assert.equal(r.status, 200, `${method} ${p}: ${JSON.stringify(data)}`);
  return data;
};
const wsStatus = (headers: Record<string, string>) =>
  new Promise<string>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers });
    ws.on('open', () => { ws.close(); resolve('open'); });
    ws.on('unexpected-response', (_r, res) => resolve(String(res.statusCode)));
    ws.on('error', () => resolve('error'));
  });

before(async () => {
  server = spawn(process.execPath, [path.join(APP_DIR, 'dist', 'server', 'index.js')], {
    env: { ...process.env, GYM_DIR, GYM_PORT: String(PORT), GYM_NO_COACH: '1', GYM_NO_SYNC: '', GYM_UPDATE_URL: RELEASE }, // its outside/sync route is checked below
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  token = await new Promise<string>((resolve, reject) => {
    server.stdout!.on('data', (d: Buffer) => {
      const m = /token=([a-f0-9]+)/.exec(d.toString());
      if (m) resolve(m[1]);
    });
    server.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
  const r = await fetch(`${BASE}/?token=${token}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/');
  const set = r.headers.get('set-cookie')!;
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  cookie = set.split(';')[0];
  // first start builds the seed problems in the background
  for (let i = 0; i < 240; i++) {
    const b = await json('GET', '/api/boot');
    if (b.problems.length === 3) return;
    await new Promise((r2) => setTimeout(r2, 500));
  }
  throw new Error('seed problems were not built');
});

after(() => server?.kill());

test('security: token, Host and Origin are required everywhere', async () => {
  assert.equal(fs.statSync(path.join(GYM_DIR, 'data', '.token')).mode & 0o777, 0o600);
  assert.equal((await fetch(`${BASE}/api/boot`)).status, 403, 'no cookie');
  assert.equal((await fetch(`${BASE}/`)).status, 403, 'no cookie on the page');
  assert.equal((await fetch(`${BASE}/?token=${'0'.repeat(48)}`, { redirect: 'manual' })).status, 403, 'wrong token');
  assert.equal((await req('GET', '/api/boot', undefined, { origin: 'http://evil.example' })).status, 403, 'foreign origin');
  assert.equal((await req('POST', `/api/open/${P1}`, {}, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/open/${P1}`, { method: 'POST', headers: { cookie } })).status, 403, 'POST without Origin');
  // DNS rebinding: right address, wrong Host header
  const raw = await new Promise<string>((resolve) => {
    const s = require('node:net').connect(PORT, '127.0.0.1', () => s.write(`GET /api/boot HTTP/1.1\r\nHost: evil.example\r\nCookie: ${cookie}\r\nConnection: close\r\n\r\n`));
    let out = '';
    s.on('data', (d: Buffer) => (out += d));
    s.on('end', () => resolve(out));
  });
  assert.match(raw, /^HTTP\/1\.1 403/);
  assert.equal(await wsStatus({ origin: BASE }), '403', 'ws without cookie');
  assert.equal(await wsStatus({ cookie, origin: 'http://evil.example' }), '403', 'ws from a foreign origin');
  assert.equal(await wsStatus({ cookie }), '403', 'ws without origin');
  assert.equal(await wsStatus({ cookie, origin: BASE }), 'open');
  assert.equal((await req('GET', '/api/boot')).status, 200);
});

test('the page and its assets are served locally with a CSP', async () => {
  const r = await req('GET', '/');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
  assert.doesNotMatch(html, /https?:\/\//, 'no CDN references');
  const asset = /src="(\/assets\/[^"]+\.js)"/.exec(html)![1];
  assert.equal((await req('GET', asset)).status, 200);
  assert.equal((await req('GET', '/../../etc/passwd')).headers.get('content-type'), 'text/html; charset=utf-8');
});

test('the phone app\'s file downloads through this server; nothing but the listed files does', async () => {
  const r = await req('GET', '/api/download/ipa');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-disposition'), 'attachment', 'saved, never shown in place of the app');
  assert.equal(await r.text(), 'the app');
  for (const p of ['apk', 'constructor', 'https:%2F%2Fexample.com']) assert.equal((await req('GET', `/api/download/${p}`)).status, 404, p);
  assert.equal((await req('GET', '/api/download/ipa', undefined, { cookie: '' })).status, 403);
});

test('end to end: open, autosave, run, wrong submit, reveal, locked solution, AC, unlocked', async () => {
  const p = await json('POST', `/api/open/${P1}`, {});
  assert.equal(p.meta.title, 'Find in Sorted');
  assert.equal(p.meta.targets, undefined, 'targets hidden before solving');
  assert.equal(p.samples.length, 2);
  assert.equal(p.samples[0].output, '3\n-1\n0\n');
  assert.match(p.code, /int main\(\) \{\n\n {4}return 0;/, 'starter code');
  assert.ok(p.openedAt);
  assert.equal(JSON.parse(fs.readFileSync(path.join(GYM_DIR, 'data', 'state.json'), 'utf8')).currentProblem, P1);

  const wrong = p.code.replace('    return 0;', '    int n, q; cin >> n >> q;\n    while (q--) cout << -1 << endl;\n    return 0;');
  await json('PUT', `/api/code/${P1}`, { code: wrong });
  assert.equal(fs.readFileSync(path.join(GYM_DIR, 'workspace', P1, 'main.cpp'), 'utf8'), wrong);

  const run = await json('POST', `/api/run/${P1}`, { code: wrong, customInput: '1 1\n5\n5\n' });
  assert.equal(run.tests.length, 2);
  assert.equal(run.tests[0].status, 'wa');
  assert.equal(run.inputs['sample-1'].expected, '3\n-1\n0\n');
  assert.equal(run.custom.got, '-1\n');

  const s1 = await json('POST', `/api/submit/${P1}`, { code: wrong });
  assert.equal(s1.verdict, 'WA');
  assert.equal(s1.total, 12);
  const hidden = s1.tests.filter((t: any) => !t.sample);
  assert.ok(hidden.every((t: any) => /^hidden \d+$/.test(t.name) && t.got === undefined), 'hidden tests stay hidden');

  assert.equal((await req('GET', `/api/solution/${P1}`)).status, 403, 'solution locked');
  const rev = await json('POST', `/api/reveal/${s1.n}`, {});
  assert.equal(rev.name, 'sample-1');

  const good = fs.readFileSync(path.join(GYM_DIR, 'problems', P1, 'ref', 'solution.cpp'), 'utf8');
  const s2 = await json('POST', `/api/submit/${P1}`, { code: good });
  assert.equal(s2.verdict, 'AC');
  assert.equal(s2.passed, 12);

  const after2 = await json('GET', `/api/problem/${P1}`);
  assert.equal(after2.solved, true);
  assert.deepEqual(after2.submissions.map((s: any) => s.verdict), ['AC', 'WA']);
  assert.ok(after2.meta.targets.length > 0, 'targets shown once solved');
  const sol = await json('GET', `/api/solution/${P1}`);
  assert.match(sol.solution, /lo <= hi/);
  assert.match(sol.editorial, /## Approach/);

  const row = (await json('GET', '/api/boot')).problems.find((x: any) => x.id === P1);
  assert.equal(row.status, 'solved');
  assert.equal(row.score, 85); // 100 - 10 (one wrong) - 5 (one reveal)
  assert.equal((await json('GET', `/api/submission/${s1.n}`)).code, wrong);
});

test('give up: logged, problem becomes studied', async () => {
  const id = 'p0003-count-in-sorted';
  await json('POST', `/api/open/${id}`, {});
  assert.equal((await req('GET', `/api/solution/${id}`)).status, 403);
  const sol = await json('POST', `/api/giveup/${id}`, {});
  assert.match(sol.solution, /smaller/);
  assert.deepEqual(sol.targets, [], 'targets stay hidden after a give-up (SPEC: until solved)');
  const row = (await json('GET', '/api/boot')).problems.find((x: any) => x.id === id);
  assert.equal(row.status, 'studied');
  assert.equal(row.score, 0);
});

test('dashboard numbers equal `gym stats` for the same data', async () => {
  const api = await json('GET', '/api/stats');
  const cli = JSON.parse(execFileSync(path.join(GYM_DIR, 'bin', 'gym'), ['stats', '--json'], { encoding: 'utf8', env: { ...process.env, GYM_APP_DIR: APP_DIR } }));
  delete api.generatedAt;
  delete cli.generatedAt;
  assert.deepEqual(api, cli);
  const bs = api.topics.find((t: any) => t.topic === 'binary-search');
  // one level-1 solve at score 85: 100 * (1 - e^(-0.85/8)) = 10.08 -> 10
  assert.equal(bs.mastery, 10);
  assert.equal(bs.solved, 1);
  assert.equal(bs.attempted, 2); // p0001 solved, p0003 studied
  assert.equal(api.calendar.currentStreak, 1);
  const learn = await json('GET', '/api/learnings');
  assert.match(learn.markdown, /^# Learnings/);
});

test('outside platforms: the file\'s days are in the stats, a change is pushed to the page, a sync with no handle reads nothing', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie, origin: BASE } });
  const pushed = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    ws.on('message', (d: Buffer) => {
      const m = JSON.parse(d.toString());
      if (m.t === 'changed' && m.what.includes('data')) { clearTimeout(timer); resolve(true); }
    });
  });
  await new Promise((r) => ws.on('open', r));
  fs.writeFileSync(path.join(GYM_DIR, 'data', 'outside.json'), JSON.stringify({ leetcode: { handle: 'someone', at: null, error: null, days: { '2026-01-14': 2 }, ac: { 1: '2026-01-14' } } }));
  assert.equal(await pushed, true, 'a changed message naming data');
  ws.close();
  const { calendar } = await json('GET', '/api/stats');
  assert.deepEqual(calendar.outside.map((o: any) => [o.id, o.name, o.days, o.accepted]), [['leetcode', 'LeetCode', { '2026-01-14': 2 }, { '2026-01-14': 1 }]]);
  // config.json names no handle: nothing is fetched, and the platform leaves the file
  assert.deepEqual(await json('POST', '/api/outside/sync', {}), []);
  assert.deepEqual((await json('GET', '/api/stats')).calendar.outside, []);
});

test('the weekly set: on by default, this week in boot, the switch, an ask pushed to the page, no coach to ask', async () => {
  const b = await json('GET', '/api/boot');
  assert.equal(b.settings.weeklySet, true);
  assert.equal(b.weekly.key, weekKey(new Date()));
  assert.deepEqual(await json('POST', '/api/settings', { weeklySet: false }), { weeklySet: false });
  assert.equal((await json('GET', '/api/boot')).weekly.code, 'off');
  assert.deepEqual(await json('POST', '/api/settings', { weeklySet: true }), { weeklySet: true });
  const r = await req('POST', '/api/weekly/make', {});
  assert.equal(r.status, 409, 'refused with its reason: fewer than three problems are solved here (and GYM_NO_COACH leaves nobody to ask)');
  assert.match(((await r.json()) as any).error, /solve three problems first/);
  // an ask (the tick's or the button's) changes what boot says of the week: the page is told to read it again
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie, origin: BASE } });
  const pushed = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    ws.on('message', (d: Buffer) => {
      const m = JSON.parse(d.toString());
      if (m.t === 'changed' && m.what.includes('weekly')) { clearTimeout(timer); resolve(true); }
    });
  });
  await new Promise((r2) => ws.on('open', r2));
  fs.writeFileSync(path.join(GYM_DIR, 'data', 'weekly.json'), JSON.stringify({ requests: { [b.weekly.key]: ['2026-12-18T18:01:00+05:30'] } }));
  assert.equal(await pushed, true, 'a changed message naming weekly');
  ws.close();
  assert.equal((await json('GET', '/api/boot')).weekly.asked, '2026-12-18T18:01:00+05:30');
});

test('bad input is rejected', async () => {
  assert.equal((await req('POST', '/api/open/p9999-nope', {})).status, 404);
  assert.equal((await req('POST', '/api/open/..%2F..%2Fetc', {})).status, 404);
  assert.equal((await req('POST', `/api/submit/${P1}`, { code: 5 })).status, 400);
  assert.equal((await req('POST', '/api/settings', { coachReviews: 'yes' })).status, 400);
  assert.equal((await req('GET', '/api/submission/999')).status, 400);
  // links: only web addresses may be handed to the desktop
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'not a url', undefined]) {
    assert.equal((await req('POST', '/api/open-external', { url })).status, 400, String(url));
  }
  assert.equal((await req('POST', '/api/coach/teach', { text: ' \n ' })).status, 400);
  assert.equal((await req('POST', '/api/coach/visual', {})).status, 400, 'a drawing of nothing');
  assert.equal((await req('POST', '/api/tabs', {})).status, 503, 'no terminal, no Claude tabs');
  assert.equal((await req('POST', '/api/coach/focus', { text: 'Binary search, typed from memory' })).status, 200);
});

test('notes: stored as markdown, read back as a tree, never overwritten blindly', async () => {
  const snippet = '```cpp\n#include <bits/stdc++.h>\n# not a heading\nint lo = 0;\n```';
  const doc = { body: '', children: [
    { title: 'Shortcuts', body: 'lo + (hi - lo) / 2', children: [{ title: 'Template', body: snippet, children: [] }] },
    { title: 'Questions', body: '', children: [] },
  ] };
  const { version } = await json('PUT', '/api/notes/binary-search', { doc, base: null });
  const file = path.join(GYM_DIR, 'notes', 'binary-search.md');
  assert.equal(fs.readFileSync(file, 'utf8'), `# Shortcuts\n\nlo + (hi - lo) / 2\n\n## Template\n\n${snippet}\n\n# Questions\n`);
  assert.deepEqual(await json('GET', '/api/notes/binary-search'), { doc, version });
  assert.deepEqual((await json('GET', '/api/notes')).topics, ['binary-search']);
  // the coach edits the file: the browser's stale copy must not overwrite it
  fs.appendFileSync(file, '\n## From the coach\n\nadded\n');
  assert.equal((await req('PUT', '/api/notes/binary-search', { doc, base: version })).status, 409);
  const fresh = await json('GET', '/api/notes/binary-search');
  assert.equal(fresh.doc.children[1].children[0].title, 'From the coach');
  assert.equal((await req('PUT', '/api/notes/binary-search', { doc, base: null })).status, 409); // "new topic" over an existing one
  assert.equal((await req('PUT', '/api/notes/..%2Fx', { doc, base: null })).status, 400);
  assert.equal((await req('PUT', `/api/notes/${'a'.repeat(61)}`, { doc, base: null })).status, 400, 'a name over 60 characters');
  assert.equal((await req('PUT', '/api/notes/ok', { doc: { body: '', children: [{ title: 5 }] }, base: null })).status, 400);
  assert.equal((await req('GET', '/api/notes/nope')).status, 404);
  assert.deepEqual((await json('GET', '/api/notes')).notes.map((n: any) => [n.topic, n.version, n.doc.children.length]), [['binary-search', fresh.version, 2]]);
  await json('DELETE', '/api/notes/binary-search');
  assert.deepEqual((await json('GET', '/api/notes')).topics, []);

  // saving a problem as a question: creates the topic with its starter branches, once
  assert.equal((await json('POST', '/api/notes/two-pointers/question', { problem: P1 })).added, true);
  assert.equal((await json('POST', '/api/notes/two-pointers/question', { problem: P1 })).added, false);
  const saved = fs.readFileSync(path.join(GYM_DIR, 'notes', 'two-pointers.md'), 'utf8');
  assert.match(saved, /^# Shortcuts\n\n# Approach\n\n# Questions\n\n- Find in Sorted \(`p0001-find-in-sorted`\)\n\n# Snippets\n$/);
  assert.equal((await req('POST', '/api/notes/two-pointers/question', { problem: 'p9999-nope' })).status, 404);
  assert.equal((await req('POST', '/api/notes/Bad%20Name/question', { problem: P1 })).status, 400);
  await json('DELETE', '/api/notes/two-pointers');
});

test('approach nudges: no code, cost one level-1 hint once, free after giving up', async () => {
  const hints = (id: string) => fs.readFileSync(path.join(GYM_DIR, 'data', 'events.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"hint"') && l.includes(id)).length;
  const P2 = 'p0002-first-and-last-sorted'; // untouched so far: opening the nudges costs a hint
  const before = await json('GET', `/api/problem/${P2}`);
  assert.deepEqual([before.hasApproach, before.hintLevel, hints(P2)], [true, 0, 0]);
  const a = await json('POST', `/api/approach/${P2}`);
  assert.ok(a.nudges.length >= 3);
  assert.ok(a.nudges.every((n: any) => n.title && n.body && !n.body.includes('```')));
  await json('POST', `/api/approach/${P2}`);
  assert.equal(hints(P2), 1); // once, not per view
  assert.equal((await json('GET', `/api/problem/${P2}`)).hintLevel, 1);
  const P3 = 'p0003-count-in-sorted'; // given up earlier: nothing left to protect, so no hint is logged
  await json('POST', `/api/approach/${P3}`);
  assert.equal(hints(P3), 0);
  assert.equal((await req('POST', '/api/approach/p9999-nope', {})).status, 404);
});

test('advice: read-only cards, an unsolved app card locked without its text, a change pushed to the page', async () => {
  const dir = path.join(GYM_DIR, 'advice');
  fs.mkdirSync(dir, { recursive: true });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie, origin: BASE } });
  const pushed = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    ws.on('message', (d: Buffer) => {
      const m = JSON.parse(d.toString());
      if (m.t === 'changed' && m.what.includes('advice')) { clearTimeout(timer); resolve(true); }
    });
  });
  await new Promise((r) => ws.on('open', r));
  fs.writeFileSync(path.join(dir, 'outside-demo.md'), '# Demo\n\n## Trick\nopen at once\n');
  fs.writeFileSync(path.join(dir, 'p0002-first-and-last-sorted.md'), '# First and Last\n\n## Better way\nhidden for now\n'); // unsolved
  fs.writeFileSync(path.join(dir, 'p0003-count-in-sorted.md'), '# Count\n\n## Trick\nopen: given up\n');
  assert.equal(await pushed, true, 'a changed message naming advice');
  ws.close();
  const { cards, lockMs } = await json('GET', '/api/advice');
  assert.equal(lockMs, 5 * 60_000, 'the page draws the countdown ring against the real lock');
  const by = (k: string) => cards.find((c: any) => c.key === k);
  assert.equal(by('outside-demo').text, '# Demo\n\n## Trick\nopen at once\n');
  assert.equal(by('p0002-first-and-last-sorted').locked, true);
  assert.equal(by('p0002-first-and-last-sorted').text, null);
  assert.ok(!JSON.stringify(cards).includes('hidden for now'), 'a locked card never leaves the server');
  assert.equal(by('p0003-count-in-sorted').locked, false);
  assert.equal((await req('PUT', '/api/advice', {})).status, 404, 'no route writes advice');
});

test('advice: a corrupt advice.json or a bad data line never brings the server down', async () => {
  const seen = path.join(GYM_DIR, 'data', 'advice.json');
  const subs = path.join(GYM_DIR, 'data', 'submissions.jsonl');
  const card = path.join(GYM_DIR, 'advice', 'p0002-first-and-last-sorted.md');
  // the process still runs and answers (notes read no data file: boot would fail on the bad line by design)
  const alive = async () => server.exitCode === null && server.signalCode === null && (await req('GET', '/api/notes')).status === 200;
  fs.writeFileSync(seen, '{bad');
  fs.appendFileSync(card, '\n## Small upgrades\nmore\n'); // the poll sees a change and reads the cards
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await alive().catch(() => false), true, 'alive after a corrupt advice.json');
  assert.equal((await json('GET', '/api/advice')).cards.length >= 3, true, 'cards still listed');
  const good = fs.readFileSync(subs, 'utf8');
  fs.appendFileSync(subs, '{bad line\n');
  fs.appendFileSync(card, 'and more\n');
  await new Promise((r) => setTimeout(r, 800));
  const ok = await alive().catch(() => false);
  fs.writeFileSync(subs, good);
  assert.equal(ok, true, 'alive after a bad submissions line');
});
