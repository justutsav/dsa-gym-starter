import { TEST_GYM } from './env';
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, before, test } from 'node:test';
import { initGym } from '../launcher/init';
import { wrapped } from '../server/typed';
import { chatPayload, chatSessionStart } from '../server/chat';
import { readDay } from '../shared/chats';
import { FREE_MODELS, OPENCODE_MODEL, PERMISSIONS, newRecord, recordFromToday, recordSession } from '../shared/opencode';
import { APP_DIR, DEFAULT_CONFIG, P, loadCoachState, localDay, writeJson } from '../shared/store';

// The program the coach's terminal runs (server/opencode.ts), with a stand-in for OpenCode and the gym's real hooks.
const [ONE, TWO, THREE, FOUR] = FREE_MODELS.map((m) => m.id);
const CALLS = path.join(TEST_GYM, 'stub-opencode.jsonl');
const calls = (): any[] => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const does = (what: object) => fs.writeFileSync(path.join(TEST_GYM, 'stub-opencode.json'), JSON.stringify(what));
const today = () => localDay(new Date());
let program: ChildProcess | null = null;
let out = '';

async function until(what: string, cond: () => boolean, ms = 10000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}\n${out.slice(-1500)}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}
const prompts = () => out.split('\x1b[1m>').length - 1;
/** Starts the program: on a new conversation, or on the one on record. */
async function start(fresh = true, config: object = {}) {
  writeJson(P.config(), { ...DEFAULT_CONFIG, setupDone: true, agent: 'opencode', ...config });
  if (fresh) {
    newRecord();
    chatSessionStart();
    fs.rmSync(CALLS, { force: true });
    fs.rmSync(P.chats(`${today()}.md`), { force: true });
  }
  out = '';
  program = spawn(process.execPath, [path.join(APP_DIR, 'dist', 'server', 'opencode.js'), path.join(APP_DIR, 'test', 'fixtures', 'stub-opencode.js')],
    { cwd: TEST_GYM, env: { ...process.env, GYM_APP_DIR: APP_DIR, GYM_NODE: process.execPath, PATH: `${path.join(TEST_GYM, 'bin')}:${path.dirname(process.execPath)}:/usr/bin:/bin` }, stdio: ['pipe', 'pipe', 'inherit'] });
  program.stdout!.on('data', (d: Buffer) => { out += d; });
  await until('the prompt', () => prompts() === 1);
}
async function say(text: string) {
  const n = prompts();
  program!.stdin!.write(`${text}\r`);
  await until(`an end to "${text}"`, () => prompts() > n);
}
const items = () => chatPayload().items.map(({ role, text, kind, steps, done, unanswered }) => ({ role, text, ...(kind && { kind }), ...(steps && { steps }), ...(done && { done }), ...(unanswered && { unanswered }) }));

before(() => {
  initGym();
});
afterEach(() => {
  program?.kill('SIGKILL');
  does({});
});

test('OpenCode: a message goes out with the gym\'s context, and the answer is on record, in the day\'s log and in the chat', async () => {
  await start();
  await say('/gym-hint 28');
  const [c] = calls();
  assert.equal(c.model, ONE);
  assert.equal(c.session, recordSession());
  assert.match(c.message, /\[gym\] No problem is open in the app\./);
  assert.match(c.message, /\n\nFollow \.claude\/skills\/gym-hint\/SKILL\.md\. Arguments: 28$/);
  assert.match(c.message, /learnings/i, 'the first message carries what a new conversation is told');
  assert.deepEqual([c.config.share, c.claudeOff, c.configDir], ['disabled', '1', P.data('opencode')]);
  assert.deepEqual(c.config.instructions.map((f: string) => [path.basename(f), fs.existsSync(f)]), [['CLAUDE.md', true], ['student.md', true], ['OPENCODE.md', true]]);
  assert.deepEqual(items(), [
    { role: 'you', text: '28', kind: 'hint' },
    { role: 'coach', text: 'ANSWER to Follow .claude/skills/gym-hint/SKILL.md. Arguments: 28', steps: ['Read your code'], done: true }, // not what it said on the way, and no step for the refused command
  ]);
  assert.deepEqual(readDay(today()).map(({ q, a }) => ({ q, a })), [{ q: '/gym-hint 28', a: 'ANSWER to Follow .claude/skills/gym-hint/SKILL.md. Arguments: 28' }]);
  assert.equal(loadCoachState().busy, false);

  await say('and now?');
  const second = calls()[1];
  assert.equal(second.session, c.session, 'one session');
  assert.doesNotMatch(second.message, /learnings\.md/i);
  assert.match(second.message, /\n\nand now\?$/);
  assert.equal(chatPayload().supported, true);
});

test('OpenCode: a used-up model is passed over, once with the message and then with a short line, and is left alone until its time', async () => {
  does({ [ONE]: 'limit', [TWO]: 'wait' });
  await start();
  await say('why is this slow?');
  assert.deepEqual(calls().map((c) => c.model), [ONE, TWO, THREE]);
  assert.match(calls()[0].message, /why is this slow\?$/);
  for (const c of calls().slice(1)) assert.match(c.message, /^\[gym\] The model before you could not finish\./); // the session has his message already
  assert.equal(items().at(-1)!.done, true);
  assert.equal(items().filter((i) => i.role === 'note').length, 0, 'nobody had answered before: nothing changed for him');
  await say('and this?');
  assert.deepEqual(calls().slice(3).map((c) => c.model), [THREE], 'the two others rest');
  assert.equal(readDay(today()).length, 2, 'his message is logged once, whoever answers');
});

test('OpenCode: a model that is cut off in the middle hands over, and the chat says who answers', async () => {
  await start();
  await say('one');
  does({ [ONE]: 'cut' });
  await say('two');
  assert.deepEqual(calls().map((c) => c.model), [ONE, ONE, TWO]);
  assert.deepEqual(items().map((i) => i.role), ['you', 'coach', 'you', 'coach', 'note', 'coach']);
  assert.equal(items()[4].text, 'DeepSeek V4.1 Flash is at its free limit. Hy4 Flash answers from here.');
  assert.match(out, /DeepSeek V4\.1 Flash is at its free limit\. Hy4 Flash answers from here\./, 'its terminal says it too');
  assert.deepEqual(items()[3], { role: 'coach', text: '', steps: ['Read your code', 'Recorded a hint'], done: true });
  does({ [ONE]: 'limit', [TWO]: 'broken' });
  await say('three');
  assert.equal(items().filter((i) => i.role === 'note').at(-1)!.text, 'Hy4 Flash could not answer. Muse Ember 1.1 answers from here.', 'another fault is not called a limit');
});

test('OpenCode: every free model used up: the chat says until when, and the coach is free again', async () => {
  does({ [ONE]: 'limit', [TWO]: 'limit', [THREE]: 'limit', [FOUR]: 'limit' });
  await start();
  await say('hello');
  assert.match(items().at(-1)!.text, /^OpenCode's free models are at their limit\. Try again after about \d{1,2}:\d\d.* \(OpenCode's own guess, it can move\), or pick another coach in Settings\.$/);
  assert.equal(items().at(-1)!.unanswered, true, 'the chat offers the other coaches under it');
  assert.equal(loadCoachState().busy, false);
  assert.equal(calls().length, 4);
  await say('hello again');
  assert.equal(calls().length, 5, 'one is asked all the same: the time it named can be wrong');
  does({});
  await say('and now?');
  assert.equal(items().at(-1)!.text, 'ANSWER to and now?');
});

test('OpenCode: a model of his own is the only one asked', async () => {
  does({ 'acme/big': 'limit' });
  await start(true, { opencodeModel: 'acme/big' });
  await say('hello');
  assert.deepEqual(calls().map((c) => c.model), ['acme/big'], 'his words go to no other');
  assert.match(items().at(-1)!.text, /^acme\/big could not answer: Free usage limit reached/);
  for (const ok of ['anthropic/claude-sonnet-5-5', 'openrouter/z-ai/glm-5:free', ONE]) assert.ok(OPENCODE_MODEL.test(ok), ok);
  for (const bad of ['', 'gpt', '-m x/y', '--auto/x', 'a/b c', 'a/b;c', '/x']) assert.ok(!OPENCODE_MODEL.test(bad), bad);
});

test('OpenCode: Esc stops a turn, and what he sent meanwhile goes next', async () => {
  await start();
  program!.stdin!.write('STUB-SLOW\r');
  await until('it works', () => /Let me look/.test(out));
  assert.equal(loadCoachState().busy, true);
  program!.stdin!.write('next one\r');
  program!.stdin!.write('\x1b');
  await until('the next answer', () => /ANSWER to next one/.test(out));
  await until('its end', () => items().at(-1)!.done === true);
  assert.deepEqual(items().map((i) => i.role), ['you', 'coach', 'note', 'you', 'coach']);
  assert.deepEqual(items()[2], { role: 'note', text: 'You stopped the coach.' }, 'his own doing: not marked as unanswered');
  assert.deepEqual(calls().map((c) => c.model), [ONE, ONE], 'a stop is not a refusal: no other model is asked');
});

test('OpenCode: the same conversation goes on after a restart; an answer before a last command still counts', async () => {
  await start();
  await say('STUB-LAST-TOOL');
  assert.equal(readDay(today()).at(-1)!.a, 'ANSWER to STUB-LAST-TOOL');
  assert.deepEqual(items().at(-1), { role: 'coach', text: 'ANSWER to STUB-LAST-TOOL', steps: ['Read your code', 'Checked your scores'], done: true });
  const was = recordSession();
  program!.kill('SIGTERM');
  assert.equal(recordFromToday(), true);
  await start(false);
  assert.match(out, /This chat goes on/);
  await say('back');
  assert.equal(calls().at(-1).session, was);
  assert.doesNotMatch(calls().at(-1).message, /learnings\.md/i, 'it was told that at the start');
  assert.equal(items().filter((i) => i.role === 'you').length, 2);
});

test('OpenCode: an old version or none is said in the chat, with the line that installs it', async () => {
  does({ version: '1.17.3' });
  await start();
  assert.match(items().at(-1)!.text, /needs OpenCode 2 and this computer has 1\.17\.3\. In a terminal: curl -fsSL https:\/\/opencode\.ai/);
  await say('hello');
  assert.equal(calls().length, 0);
  does({}); // he has installed it
  await say('hello');
  assert.equal(items().at(-1)!.text, 'ANSWER to hello');
  assert.match(calls()[0].message, /learnings/i, 'the first message that arrives carries what a new conversation is told');
});

test('OpenCode: what a run may do', () => {
  // OpenCode's own matching: * is any run of characters, slashes too, and the last rule that fits decides
  const may = (action: string, resource: string) => PERMISSIONS.filter((r) => [[r.action, action], [r.resource, resource]].every(([p, s]) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*')}$`).test(s))).at(-1)!.effect;
  for (const c of ['gym stats', 'bin/gym run p0001-x', 'graphify query "x"', "gym log-mistake p0001 'used > instead of >='"]) assert.equal(may('shell', c), 'allow', c);
  for (const c of ['rm -rf notes', 'cat learnings.md', 'gymx', 'gym stats > workspace/p0001-x/main.cpp', 'gym stats >/tmp/x', 'gym stats > ../x']) assert.equal(may('shell', c), 'deny', c);
  for (const f of ['problems/p0001-x/problem.md', 'learnings.md', 'student.md', 'notes/a.md', 'advice/p0001-x.md', 'visuals/src/a.cpp']) assert.equal(may('edit', f), 'allow', f);
  for (const f of ['workspace/p0001-x/main.cpp', 'data/submissions.jsonl', 'chats/2026-12-22.md', 'CLAUDE.md', 'config.json', '.claude/settings.json', 'bin/gym']) assert.equal(may('edit', f), 'deny', f);
  for (const a of ['webfetch', 'websearch', 'subagent', 'question', 'execute', 'external_directory']) assert.equal(may(a, 'x'), 'deny', a);
});

test('the coach\'s own programs print whole words, and code as it is', () => {
  assert.equal(wrapped('one two three four', 9), 'one two\nthree\nfour');
  assert.equal(wrapped('one two\nthree', 9), 'one two\nthree', 'what fits is left alone');
  assert.equal(wrapped('see averyveryverylongword now it goes on', 12), 'see\naveryveryverylongword\nnow it goes\non');
  const code = '```cpp\nint first = 1; // a long line of code\n```';
  assert.equal(wrapped(`Look at this one:\n${code}\nand this`, 10), `Look at\nthis one:\n${code}\nand this`);
});
