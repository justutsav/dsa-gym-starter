import './env';
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { initGym } from '../launcher/init';
import { buildProblem, newProblem } from '../shared/problems';
import { readDay } from '../shared/chats';
import { saveOpenRouterKey } from '../shared/openrouter';
import { chatFromToday } from '../server/coach';
import { APP_DIR, DEFAULT_CONFIG, GYM_DIR, P, appendJsonl, isoLocal, loadMeta, localDay, writeJson } from '../shared/store';
import { loadWeekly, weekKey } from '../shared/weekly';
import { parseHandover } from '../server/tabs';

const PORT = 4900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let cookie = '';
let ws: WebSocket;
let screen = '';
let status: any = {};
let problem = '';
const tabScreen: Record<string, string> = {}; // Claude tabs' screens, by tab id
let tabList: { id: string; title: string; live: boolean }[] = [];
const CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-claude-config-')); // where the server looks for tab chats
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, cond: () => boolean, ms = 10000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}\n--- screen ---\n${screen.slice(-1500)}\n--- status --- ${JSON.stringify(status)}`);
    await sleep(50);
  }
}
const post = async (p: string, body: unknown = {}) => {
  const r = await fetch(BASE + p, { method: 'POST', headers: { cookie, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 200, `${p}: ${await r.clone().text()}`);
  return r.json() as Promise<any>;
};
function connect(): Promise<WebSocket> {
  return new Promise((resolve) => {
    const s = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie, origin: BASE } });
    s.on('message', (m) => {
      const msg = JSON.parse(m.toString());
      if (msg.tab) {
        if (msg.t === 'term') tabScreen[msg.tab] = (tabScreen[msg.tab] ?? '') + msg.d;
        if (msg.t === 'term-reset') tabScreen[msg.tab] = '';
        return;
      }
      if (msg.t === 'tabs') tabList = msg.list;
      if (msg.t === 'term') screen += msg.d;
      if (msg.t === 'term-reset') screen = '';
      if (msg.t === 'coach') status = msg;
    });
    s.on('open', () => {
      s.send(JSON.stringify({ t: 'attach' }));
      resolve(s);
    });
  });
}
const count = (needle: string) => screen.split(needle).length - 1;

before(async () => {
  initGym();
  const dir = newProblem('double-it', 'math-basics', 1);
  problem = path.basename(dir);
  const w = (f: string, s: string) => fs.writeFileSync(path.join(dir, f), s);
  w('problem.md', 'Print twice the number.\n');
  fs.rmSync(path.join(dir, 'approach.md'));
  writeJson(path.join(dir, 'meta.json'), { ...JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')), why: 'Warm-up.' });
  w('ref/solution.cpp', '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    long long x;\n    cin >> x;\n    cout << 2 * x << "\\n";\n    return 0;\n}\n');
  ['sample-1', 'sample-2', '01-min', '02-a', '03-b', '04-c', '05-d', '06-e', '07-f', '08-max'].forEach((n, i) => w(`tests/${n}.in`, `${i * 7}\n`));
  await buildProblem(problem);
  const stub = path.join(APP_DIR, 'test', 'fixtures', 'stub-coach.js');
  writeJson(P.config(), { ...DEFAULT_CONFIG, setupDone: true, coachCommand: process.execPath, coachArgs: [stub], tabArgs: [stub] });

  await startServer();
});

async function startServer() {
  server = spawn(process.execPath, [path.join(APP_DIR, 'dist', 'server', 'index.js')], {
    env: {
      GYM_RECORD_MS: '300',
      ...process.env, GYM_DIR, GYM_PORT: String(PORT), STUB_START_DELAY: '1200', GYM_COACH_WAIT_MS: '20000', CLAUDE_CONFIG_DIR: CONFIG_DIR,
      GYM_WEEKLY_TICK_MS: '200', GYM_UPDATE_QUIET_MS: '400', // the last test; until then too few problems are solved for a weekly set
      ANTHROPIC_API_KEY: 'sk-ant-should-not-leak', ANTHROPIC_AUTH_TOKEN: 'tok-should-not-leak', CLAUDECODE: '1',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const token = await new Promise<string>((resolve, reject) => {
    server.stdout!.on('data', (d: Buffer) => {
      const m = /token=([a-f0-9]+)/.exec(d.toString());
      if (m) resolve(m[1]);
    });
    server.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
  const r = await fetch(`${BASE}/?token=${token}`, { redirect: 'manual' });
  cookie = r.headers.get('set-cookie')!.split(';')[0];
  ws = await connect();
}
async function stopServer() {
  ws.close();
  server.removeAllListeners('exit');
  const gone = new Promise((r) => server.once('exit', r));
  server.kill();
  await gone;
}

after(() => {
  ws?.close();
  server?.kill();
  fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
});

test('the coach starts once the pane has reported its size, and at that size', async () => {
  await until('the first status message', () => status.available !== undefined);
  assert.ok(!screen.includes('STUB READY'), 'not started before a size is known');
  assert.equal(status.running, true, 'waiting for the size shows as starting, not as "not running"');
  assert.equal(status.ready, false);
  ws.send(JSON.stringify({ t: 'resize', cols: 77, rows: 21 }));
  await until('stub start', () => /SIZE=\d+x\d+/.test(screen));
  assert.match(screen, /SIZE=77x21/);
  assert.doesNotMatch(screen, /SIZE=100x30/, 'never ran at the default size');
});

test('a request made before the coach is ready waits (never typed into a startup dialog)', async () => {
  await until('stub start', () => screen.includes('STUB READY'));
  assert.equal(status.ready, false);
  await post('/api/coach/hint');
  assert.deepEqual(status.pending ?? (await post('/api/coach/hint')).pending, ['hint']);
  await until('hint delivered', () => screen.includes('DONE: /gym-hint'));
  assert.ok(screen.indexOf('IDLE-MARKED') < screen.indexOf('GOT: /gym-hint'), 'delivered only after the ready signal');
  assert.equal(count('GOT: /gym-hint'), 1, 'one pending request per kind');
});

test('coach process: cwd, environment, greeting on the first launch of the day', async () => {
  assert.match(screen, new RegExp(`CWD=${fs.realpathSync(GYM_DIR).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(screen, /APIKEY=absent AUTHTOKEN=absent CLAUDECODE=absent/);
  assert.match(screen, /TERM=xterm-256color COLORTERM=truecolor/);
  assert.ok(screen.includes(`PATH0=${path.join(GYM_DIR, 'bin')}`));
  assert.match(screen, /STUB READY args=\["Greet me in at most three lines/);
});

test('typing in the pane reaches the coach; resize reaches the pty', async () => {
  await until('idle', () => status.ready && !status.busy);
  ws.send(JSON.stringify({ t: 'resize', cols: 91, rows: 27 }));
  await until('resize', () => screen.includes('SIZE=91x27'));
  // the same size again comes after an attach: the width is nudged and set back, so Claude Code repaints
  ws.send(JSON.stringify({ t: 'resize', cols: 91, rows: 27 }));
  await until('repaint nudge', () => /SIZE=90x27[\s\S]*SIZE=91x27/.test(screen));
  ws.send(JSON.stringify({ t: 'input', d: 'what problem am I on?' }));
  ws.send(JSON.stringify({ t: 'input', d: '\r' }));
  await until('typed line', () => screen.includes('DONE: what problem am I on?'));
  await until('idle', () => !status.busy);
});

test('the hooks write the day\'s chat log: his message, then the coach\'s last message', async () => {
  const log = readDay(localDay(new Date()));
  const mine = log.find((e) => e.q === 'what problem am I on?');
  assert.ok(mine, `no such exchange in ${JSON.stringify(log)}`);
  assert.equal(mine.a, 'DONE: what problem am I on?');
  assert.match(mine.time, /^\d\d:\d\d$/);
  assert.deepEqual([log[0].q, log[0].a], ['/gym-hint', 'DONE: /gym-hint'], 'a request the app typed is logged too, and the start of the session logged nothing before it');
});

test('only a conversation of today is continued on launch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-chats-'));
  assert.equal(chatFromToday(dir, '2026-12-11'), false, 'no conversation at all');
  assert.equal(chatFromToday(path.join(dir, 'missing'), '2026-12-11'), false, 'no folder at all');
  const at = (name: string, iso: string) => {
    fs.writeFileSync(path.join(dir, name), '{}\n');
    fs.utimesSync(path.join(dir, name), new Date(iso), new Date(iso));
    return localDay(iso);
  };
  const old = at('a.jsonl', '2026-12-09T12:00:00');
  assert.equal(chatFromToday(dir, localDay('2026-12-11T12:00:00')), false, 'the newest one is two days old');
  assert.equal(chatFromToday(dir, old), true);
  at('notes.txt', '2026-12-11T12:00:00');
  assert.equal(chatFromToday(dir, localDay('2026-12-11T12:00:00')), false, 'only conversation files count');
  at('b.jsonl', '2026-12-11T12:00:00');
  assert.equal(chatFromToday(dir, localDay('2026-12-11T12:00:00')), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Submit asks for a review, and the hook context carries the new submission', async () => {
  await post(`/api/open/${problem}`);
  const r = await post(`/api/submit/${problem}`, { code: '#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n    cout << 1 << endl;\n    return 0;\n}\n' });
  assert.equal(r.verdict, 'WA');
  await until('review request', () => screen.includes(`DONE: /gym-review ${r.n}`));
  assert.match(screen, new RegExp(`CTX: \\[gym\\] On screen: ${problem}`));
  assert.match(screen, new RegExp(`CTX: \\[gym\\] New submission #${r.n} on ${problem}: WA, passed \\d+/10`));
  await until('idle', () => !status.busy);
});

test('requests while the coach is working are queued and sent when it goes idle', async () => {
  await post('/api/coach/new', { topic: 'binary-search', level: 2 });
  await sleep(100);
  await post('/api/coach/review', { n: 1 });
  await post('/api/coach/review'); // replaces the pending review: one per kind
  const s = await post('/api/coach/hint');
  assert.equal(s.busy, true);
  assert.deepEqual(s.pending.sort(), ['hint', 'review']);
  await until('all delivered', () => screen.includes('DONE: /gym-hint\r\n') && count('DONE: /gym-hint') === 2 && screen.includes('DONE: /gym-review\r\n'), 15000);
  assert.ok(screen.includes('GOT: /gym-new binary-search 2'));
  assert.equal(count('GOT: /gym-review 1\r\n'), 1, 'the replaced review request was not sent'); // only the one from Submit
  // each message arrived whole, after the previous one finished
  const order = [...screen.matchAll(/(GOT|DONE): (\/gym-[^\r]*)/g)].map((m) => `${m[1]} ${m[2]}`).slice(-6);
  assert.deepEqual(order, ['GOT /gym-new binary-search 2', 'DONE /gym-new binary-search 2', 'GOT /gym-review', 'DONE /gym-review', 'GOT /gym-hint', 'DONE /gym-hint']);
  await until('idle', () => !status.busy && !status.pending.length);
});

test('a reload re-attaches and replays the screen', async () => {
  const before2 = screen;
  ws.close();
  screen = '';
  ws = await connect();
  await until('replay', () => screen.length > 0);
  assert.equal(screen, before2.slice(-screen.length));
  assert.ok(screen.includes('DONE: what problem am I on?'));
});

test('Restart starts a fresh session without a second greeting; Resume passes --continue', async () => {
  await post('/api/coach/restart');
  await until('fresh start', () => count('STUB READY') === 1 && !screen.includes('DONE:'));
  assert.match(screen, /STUB READY args=\[\]/, 'no greeting twice in a day, no --continue');
  await until('ready', () => status.ready);
  await post('/api/coach/resume');
  await until('resumed', () => /STUB READY args=\["--continue"\]/.test(screen));
});

test('on a Claude key: every message is one `claude -p` of one conversation, with the picked model and effort', async () => {
  saveOpenRouterKey('sk-ant-api03-' + 'ef56'.repeat(20)); // made up
  const file = path.join(GYM_DIR, 'recorded.jsonl');
  const recorded = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  try {
    await until('ready', () => status.ready && !status.busy);
    await post('/api/coach-model', { model: 'sonnet', effort: 'high' });
    await until('restarted', () => /Coach on your Claude API key/.test(screen) && status.ready);
    assert.deepEqual(status.keyed, { on: true, claude: true, model: 'sonnet', effort: 'high' });
    await post('/api/coach/say', { text: 'one' });
    await until('answered', () => /GOT one/.test(screen) && !status.busy);
    assert.match(screen.replace(/[\r\n]+/g, ' '), /PRINT \[.*"--model","sonnet","--effort","high","-p".*"--verbose"\] GOT one/, 'a new conversation');
    await post('/api/coach/say', { text: 'two' });
    await until('answered again', () => /GOT two/.test(screen) && !status.busy);
    assert.match(screen.replace(/[\r\n]+/g, ' '), /"--resume","stub-print"\] GOT two/, 'the same conversation');
    await until('what it answered is recorded after it, in a copy of the conversation', () => /\\"two\\".*"--resume","stub-print","--fork-session","--no-session-persistence"/.test(recorded()));
    assert.equal(recorded().match(/\\"one\\"/g)?.length, 1, 'each answer is recorded once');
    await post('/api/coach/say', { text: 'STUB-BROKE' });
    await until('the reason is shown, and the coach is free', () => /Credit balance is too low/.test(screen) && !status.busy);
    await post('/api/coach/say', { text: 'STUB-SLOW' });
    await until('at work', () => /GOT STUB-SLOW/.test(screen) && status.busy);
    await post('/api/coach/stop');
    await until('stopped', () => /Stopped\./.test(screen) && !status.busy);
    await post('/api/coach-key', { on: false });
    await until('on his own login, the key still saved', () => /STUB READY/.test(screen) && !/Coach on your Claude API key/.test(screen) && status.ready && status.keyed?.on === false);
    await post('/api/coach-key', { on: true });
    await until('on the key again', () => /Coach on your Claude API key/.test(screen) && status.ready && status.keyed?.on === true);
    assert.ok(!screen.includes('ef56ef56'));
    await sleep(600);
    assert.doesNotMatch(recorded(), /STUB-/, 'a message without an answer leaves nothing to record');
  } finally {
    saveOpenRouterKey(null);
    await post('/api/coach/restart');
    await until('back', () => /STUB READY args=\[\]/.test(screen) && status.ready);
  }
});

test('a chat of another login: what he sends waits until its question is answered in the terminal', async () => {
  fs.writeFileSync(path.join(GYM_DIR, 'other-account'), '');
  try {
    await post('/api/coach/resume');
    await until('ready', () => status.ready);
    await post('/api/coach/say', { text: 'hey' });
    await until('the question', () => status.asks === 'account');
    assert.equal(status.ready, false);
    await sleep(3500);
    assert.ok(!/MENU GOT/.test(screen), 'nothing is typed into the menu');
    assert.ok(!/DONE: hey/.test(screen));
    ws.send(JSON.stringify({ t: 'input', d: '\x1b[B' }));
    await until('delivered', () => /DONE: hey/.test(screen) && !status.asks);
  } finally {
    fs.rmSync(path.join(GYM_DIR, 'other-account'), { force: true });
    await post('/api/coach/restart');
    await until('back', () => /STUB READY args=\[\]/.test(screen) && status.ready);
  }
});

test('another coach goes on with the chat of today; a Restart is an empty one', async () => {
  const chat = async (): Promise<any[]> => (await (await fetch(`${BASE}/api/chat`, { headers: { cookie } })).json() as any).items;
  const pick = (agent: string, more: object = {}) => post('/api/setup', { name: '', platforms: {}, agent, ...more });
  const file = path.join(GYM_DIR, 'stub-opencode.jsonl');
  const calls = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  fs.copyFileSync(path.join(APP_DIR, 'test', 'fixtures', 'stub-opencode.js'), path.join(GYM_DIR, 'bin', 'opencode')); // the coach's PATH starts there
  try {
    await until('ready', () => status.ready && !status.busy);
    await post('/api/coach/say', { text: 'said to Claude' });
    await until('answered', () => /DONE: said to Claude/.test(screen) && !status.busy);
    await pick('opencode');
    await until('on OpenCode', () => /Coach on OpenCode, on its free models\. A new chat/.test(screen) && status.ready);
    let items = await chat();
    assert.match(items.at(-1).text, /^OpenCode answers from here/);
    assert.ok(items.some((i) => i.role === 'you' && i.text === 'said to Claude'), JSON.stringify(items));

    await post('/api/coach/say', { text: 'said to OpenCode' });
    await until('answered', () => /ANSWER to said to OpenCode/.test(screen) && !status.busy);
    assert.match(calls()[0].message, /For him this chat goes on: [\s\S]* he: said to Claude\n/);
    assert.equal((await chat()).at(-1).text, 'ANSWER to said to OpenCode');
    assert.equal(readDay(localDay(new Date())).at(-1)!.a, 'ANSWER to said to OpenCode');

    await pick('opencode', { opencodeModel: 'acme/big' }); // the model below it changes: the same conversation, no new start
    await post('/api/coach/say', { text: 'and to a model of my own' });
    await until('answered', () => /ANSWER to and to a model/.test(screen) && !status.busy);
    assert.deepEqual([calls()[1].model, calls()[1].session], ['acme/big', calls()[0].session]);
    assert.doesNotMatch(calls()[1].message, /For him this chat goes on/, 'told once');

    await post('/api/coach/resume');
    await until('its own conversation again', () => /This chat goes on/.test(screen) && status.ready);
    assert.ok((await chat()).some((i) => i.text === 'said to Claude'));
    await post('/api/coach/restart');
    await until('a fresh one', () => /A new chat/.test(screen) && status.ready);
    assert.deepEqual(await chat(), []);
    await post('/api/coach/say', { text: 'after the Restart' });
    await until('answered', () => /ANSWER to after the Restart/.test(screen) && !status.busy);
    assert.notEqual(calls().at(-1).session, calls()[0].session);
    assert.doesNotMatch(calls().at(-1).message, /said to/);

    await pick('claude');
    await until('back on Claude Code', () => /STUB READY args=\[\]/.test(screen) && status.ready);
    items = await chat();
    const texts = ['after the Restart', 'ANSWER to after the Restart', 'Claude Code answers from here. It knows how the chat above ended.'];
    assert.deepEqual(items.map((i) => i.text), texts);

    // the app starts again before a word was said: not the conversation of this morning, whose messages stand above already
    const old = path.join(CONFIG_DIR, 'projects', fs.realpathSync(GYM_DIR).replace(/[^a-zA-Z0-9]/g, '-'));
    fs.mkdirSync(old, { recursive: true });
    const morning = path.join(old, 'morning.jsonl');
    fs.writeFileSync(morning, `${JSON.stringify({ type: 'user', uuid: 'm1', timestamp: new Date().toISOString(), message: { role: 'user', content: 'said this morning' } })}\n`);
    const ago = new Date(Date.now() - 60000);
    fs.utimesSync(morning, ago, ago);
    await stopServer();
    screen = '';
    status = {};
    await startServer();
    ws.send(JSON.stringify({ t: 'resize', cols: 101, rows: 31 }));
    await until('started again', () => /STUB READY args=\[\]/.test(screen) && status.ready);
    assert.deepEqual((await chat()).map((i) => i.text), texts);
    await post('/api/coach/resume'); // by his hand it does come back, and stands alone
    await until('resumed', () => /STUB READY args=\["--continue"\]/.test(screen) && status.ready);
    writeJson(P.data('coach.json'), { ...JSON.parse(fs.readFileSync(P.data('coach.json'), 'utf8')), ts: isoLocal(), transcript: morning });
    for (let i = 0; i < 40 && (await chat()).length !== 1; i++) await sleep(100);
    assert.deepEqual((await chat()).map((i) => i.text), ['said this morning']);
    fs.rmSync(morning);
  } finally {
    await post('/api/coach/restart');
    await until('back', () => /STUB READY args=\[\]/.test(screen) && status.ready);
  }
});

test('Review toggle off: Submit does not ask the coach', async () => {
  await until('ready', () => status.ready && !status.busy);
  await post('/api/settings', { coachReviews: false });
  const r = await post(`/api/submit/${problem}`, { code: 'int main() { return 0; }\n' });
  await sleep(1500);
  assert.ok(!screen.includes(`/gym-review ${r.n}`));
  assert.equal(JSON.parse(fs.readFileSync(P.config(), 'utf8')).coachReviews, false);
});

// ---- Claude tabs (server/tabs.ts) ------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tabArgs = (id: string) => JSON.parse(/STUB READY args=(\[.*?\])/.exec(tabScreen[id] ?? '')?.[1] ?? 'null');
const running = (sessionId: string) => {
  try {
    return execFileSync('pgrep', ['-f', sessionId], { encoding: 'utf8' }).trim().length > 0;
  } catch {
    return false; // pgrep exits 1 when nothing matches
  }
};

test('a Claude tab is his own Claude Code in the project folder, at the pane size, without the coach arguments', async () => {
  const tab = await post('/api/tabs', { cols: 90, rows: 20 });
  assert.equal(tab.title, 'Claude 1');
  await until('the tab starts', () => /SIZE=90x20/.test(tabScreen[tab.id] ?? ''));
  const args = tabArgs(tab.id);
  assert.equal(args.length, 2, JSON.stringify(args));
  assert.equal(args[0], '--session-id');
  assert.match(args[1], UUID);
  assert.ok(tabScreen[tab.id].includes(`CWD=${path.dirname(APP_DIR)}`), tabScreen[tab.id]);
  assert.match(tabScreen[tab.id], /APIKEY=absent AUTHTOKEN=absent CLAUDECODE=absent/);
  assert.ok(!screen.includes('--session-id'), "the tab's output stays out of the coach's screen");
  await until('the tab list is broadcast', () => tabList.some((t) => t.id === tab.id && t.live));
});

test('typing reaches the tab; a new window gets its screen back; Enter after it ends opens the same chat with --resume', async () => {
  const [tab] = tabList;
  const sessionId = tabArgs(tab.id)[1];
  ws.send(JSON.stringify({ t: 'input', tab: tab.id, d: 'hide the parked problems' }));
  await sleep(100);
  ws.send(JSON.stringify({ t: 'input', tab: tab.id, d: '\r' }));
  await until('the tab got the line', () => tabScreen[tab.id].includes('DONE: hide the parked problems'));
  assert.ok(!screen.includes('hide the parked problems'), 'nothing typed into a tab reaches the coach');

  const replay = await new Promise<string>((resolve) => {
    let got = '';
    const s = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie, origin: BASE } });
    s.on('open', () => s.send(JSON.stringify({ t: 'attach', tab: tab.id })));
    s.on('message', (m) => {
      const msg = JSON.parse(m.toString());
      if (msg.tab === tab.id && msg.t === 'term') got += msg.d;
      if (got.includes('DONE: hide the parked problems')) { s.close(); resolve(got); }
    });
  });
  assert.ok(replay.includes(`CWD=${path.dirname(APP_DIR)}`));

  // Claude Code writes the chat once it has a message: then the tab opens it again rather than starting a new one
  const dir = path.join(CONFIG_DIR, 'projects', fs.realpathSync(path.dirname(APP_DIR)).replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), '{}\n');
  ws.send(JSON.stringify({ t: 'input', tab: tab.id, d: '\x03' })); // the stub quits on Ctrl+C
  await until('the tab shows it ended', () => tabScreen[tab.id].includes('Claude Code ended') && tabList.some((t) => t.id === tab.id && !t.live));
  ws.send(JSON.stringify({ t: 'input', tab: tab.id, d: '\r' }));
  await until('the same chat again', () => JSON.stringify(tabArgs(tab.id)) === JSON.stringify(['--resume', sessionId]) || tabScreen[tab.id].includes(`"--resume","${sessionId}"`));
  await until('live again', () => tabList.some((t) => t.id === tab.id && t.live));
});

test('at most three Claude tabs; closing one ends its process and frees its title; boot lists them', async () => {
  const b = await post('/api/tabs', { cols: 90, rows: 20 });
  const c = await post('/api/tabs', { cols: 90, rows: 20 });
  assert.deepEqual([b.title, c.title], ['Claude 2', 'Claude 3']);
  const full = await fetch(`${BASE}/api/tabs`, { method: 'POST', headers: { cookie, origin: BASE, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(full.status, 409);
  await until('tab 2 starts', () => (tabScreen[b.id] ?? '').includes('STUB READY'));
  const sessionId = tabArgs(b.id)[1];
  assert.ok(running(sessionId));
  await post(`/api/tabs/${b.id}/close`);
  await until('tab 2 is gone from the list', () => !tabList.some((t) => t.id === b.id));
  await until('its process has ended', () => !running(sessionId));
  assert.equal((await post('/api/tabs', { cols: 90, rows: 20 })).title, 'Claude 2');
  const boot = await (await fetch(`${BASE}/api/boot`, { headers: { cookie, origin: BASE } })).json();
  assert.deepEqual(boot.tabs.map((t: any) => t.title).sort(), ['Claude 1', 'Claude 2', 'Claude 3']);
});

test('the tab handover a restarting server passes on keeps only well-formed tabs, at most three', () => {
  const ok = { id: 't4', title: 'Claude 1', sessionId: '0f70e0b7-50c8-4aa4-b407-87e5e685ff63', size: { cols: 90, rows: 20 } };
  assert.deepEqual(parseHandover(JSON.stringify([ok])), [ok]);
  assert.deepEqual(parseHandover(JSON.stringify([{ ...ok, size: { cols: 9000, rows: 20 } }]))[0].size, { cols: 500, rows: 20 });
  for (const bad of [{ ...ok, id: '../x' }, { ...ok, sessionId: 'x; rm -rf ~' }, { ...ok, size: { cols: 0, rows: 1 } }, { ...ok, title: 5 }, null]) {
    assert.deepEqual(parseHandover(JSON.stringify([bad])), [], JSON.stringify(bad));
  }
  assert.equal(parseHandover(JSON.stringify([ok, ok, ok, ok])).length, 3);
  assert.deepEqual(parseHandover('not json'), []);
  assert.deepEqual(parseHandover(undefined), []);
});

test('a message left for the coach opens a new conversation at its next start, once', async () => {
  const left = P.data('first-message.txt');
  const chats = path.join(CONFIG_DIR, 'projects', fs.realpathSync(GYM_DIR).replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(chats, { recursive: true });
  fs.writeFileSync(path.join(chats, 'today.jsonl'), '{}\n'); // a conversation of today: without the message it is continued
  const openedWith = async () => {
    await stopServer();
    screen = '';
    await startServer();
    ws.send(JSON.stringify({ t: 'resize', cols: 80, rows: 24 }));
    await until('stub start', () => /STUB READY args=.*\r?\n/.test(screen));
    return /STUB READY args=(.*)/.exec(screen)![1].trim();
  };
  fs.writeFileSync(left, 'Teach me heaps from the start.\n');
  assert.equal(await openedWith(), '["Teach me heaps from the start."]');
  assert.ok(!fs.existsSync(left), 'taken');
  assert.equal(await openedWith(), '[]', 'nothing was said in it yet: not back to the conversation before it');
  fs.writeFileSync(path.join(chats, 'heaps.jsonl'), '{}\n'); // Claude Code writes the new one as he talks
  const later = new Date(Date.now() + 10000);
  fs.utimesSync(path.join(chats, 'heaps.jsonl'), later, later);
  assert.equal(await openedWith(), '["--continue"]', 'the start after it goes on with the conversation, and says nothing');
});

test('this week\'s set is asked for by itself, but never while a message of his stands unsent: in the terminal, in the chat box', async () => {
  const say = (o: object) => ws.send(JSON.stringify(o));
  const asks = () => Object.values(loadWeekly().requests).flat().length;
  await until('idle', () => status.ready && !status.busy);
  say({ t: 'input', d: 'half a question' });
  say({ t: 'draft', on: true });
  for (const n of [1, 2, 3]) { // now a set is due
    const id = path.basename(newProblem(`solved-${n}`, 'arrays', 1));
    writeJson(path.join(P.problem(id), 'meta.json'), { ...loadMeta(id), status: 'ready' });
    appendJsonl(P.data('submissions.jsonl'), { n: 900 + n, ts: isoLocal(), problem: id, verdict: 'AC', passed: 1, total: 1 });
  }
  await sleep(1500);
  assert.equal(asks(), 0, 'one stands in the terminal, one in the chat box');
  say({ t: 'draft', on: false });
  await sleep(1500);
  assert.equal(asks(), 0, 'the one in the terminal still stands');
  say({ t: 'draft', on: true });
  say({ t: 'input', d: '\r' });
  await until('his question answered', () => screen.includes('DONE: half a question') && !status.busy);
  await sleep(1500);
  assert.equal(asks(), 0, 'the one in the chat box still stands');
  say({ t: 'draft', on: false });
  await until('the set asked for', () => screen.includes(`GOT: /gym-weekly ${weekKey(new Date())}`));
  assert.equal(asks(), 1);

  say({ t: 'draft', on: true });
  await until('idle again', () => status.ready && !status.busy);
  fs.rmSync(P.data('weekly.json')); // due again
  await sleep(1500);
  assert.equal(asks(), 0);
  ws.close(); // the window with the unsent message is gone, and the message with it
  await until('asked again', () => asks() === 1);
  ws = await connect();
});
