import './env';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CHAT_MAX, chatBusy, chatDropFile, chatImage, chatLog, chatPayload, chatSessionStart, chatStamp, chatText, saveChatImage, takesImages } from '../server/chat';
import { hideAdvice } from '../shared/advice';
import { plainText } from '../shared/agent';
import { chatBeforeLines, logAnswer, logQuestion, markChat, readDay } from '../shared/chats';
import { APP_DIR, DEFAULT_CONFIG, GYM_DIR, P, loadCoachState, localDay, saveCoachState, writeJson } from '../shared/store';
import { deleteVisual } from '../shared/visuals';
import { GREETING, antigravityReader, asTyped, claudeReader, cleanUser, codexReader, geminiReader, openCodeStep, stepLabel } from '../shared/transcript';

// Line shapes as Claude Code 2.1.347 writes them (measured 2026-12-15).
const GYM = '/srv/someone/dsa-gym/gym';
let n = 0;
const base = () => ({ uuid: `u${++n}`, timestamp: `2026-12-15T10:00:${String(n).padStart(2, '0')}.000Z`, cwd: GYM, isSidechain: false });
const you = (content: unknown, extra: object = {}) => ({ ...base(), type: 'user', message: { role: 'user', content }, ...extra });
const coach = (...content: object[]) => ({ ...base(), type: 'assistant', message: { role: 'assistant', content } });
const said = (text: string) => ({ type: 'text', text });
const used = (name: string, input: object) => ({ type: 'tool_use', id: 't', name, input });
const result = () => you([{ type: 'tool_result', tool_use_id: 't', content: 'out' }]);
const read = (lines: object[]) => {
  const r = claudeReader();
  for (const l of lines) r.line(l);
  return r.items;
};

test('chat: his message is shown as he wrote it', () => {
  assert.deepEqual(cleanUser('why is this wrong?'), { text: 'why is this wrong?' });
  assert.deepEqual(cleanUser('\n\n<pasted_content id="4c21">\nint main() {\n    return 0;\n}\n</pasted_content id="4c21">\n'), { text: 'int main() {\n    return 0;\n}' });
  assert.deepEqual(cleanUser('[Image #1] where am I stuck?[Image #2]'), { text: 'where am I stuck?' });
  assert.deepEqual(cleanUser('look<system-reminder>internal</system-reminder>'), { text: 'look' });
  assert.deepEqual(cleanUser(' !echo hi'), { text: '!echo hi' });
});

test('chat: a button of the app or a command is a kind, not words', () => {
  assert.deepEqual(cleanUser('<command-message>gym-review</command-message>\n<command-name>/gym-review</command-name>\n<command-args>28</command-args>'), { kind: 'review', text: '28' });
  assert.deepEqual(cleanUser('<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>'), { kind: 'command', text: '/clear' });
  assert.deepEqual(cleanUser('Follow .claude/skills/gym-hint/SKILL.md.'), { kind: 'hint', text: '' }); // what Codex and Gemini are sent
  assert.deepEqual(cleanUser('Follow .claude/skills/gym-new/SKILL.md. Arguments: arrays 2'), { kind: 'new', text: 'arrays 2' });
  // the weekly set, as the server's tick or the Weekly view's button asks for it (server/weekly.ts)
  assert.deepEqual(cleanUser('<command-name>/gym-weekly</command-name>\n<command-args>2026-12-18</command-args>'), { kind: 'weekly', text: '2026-12-18' });
  assert.deepEqual(cleanUser(plainText('/gym-weekly 2026-12-18')), { kind: 'weekly', text: '2026-12-18' });
  assert.deepEqual(cleanUser(GREETING), { kind: 'greet', text: '' });
  assert.equal(cleanUser('I just installed DSA Gym and finished its setup screen. My name is Asha. Read CLAUDE.md').kind, 'setup');
});

test('chat: a step never names a file, a test or a command line', () => {
  assert.equal(stepLabel('Read', { file_path: `${GYM}/problems/p0001-find-in-sorted/tests/05-all-equal.in` }, GYM), 'Looked at the problem');
  assert.equal(stepLabel('Read', { file_path: `${GYM}/workspace/p0001-find-in-sorted/main.cpp` }, GYM), 'Read your code');
  assert.equal(stepLabel('Write', { file_path: `${GYM}/visuals/two-pointers.md` }, GYM), 'Drew a visual');
  assert.equal(stepLabel('Edit', { file_path: `${GYM}/learnings.md` }, GYM), 'Updated your learnings');
  assert.equal(stepLabel('Bash', { command: 'gym run p0001-find-in-sorted --input tests/03-single.in', description: 'Run his code on the single-element test' }, GYM), 'Ran code');
  assert.equal(stepLabel('Bash', { command: 'gym stats' }, GYM), 'Checked your scores');
  assert.equal(stepLabel('Bash', { command: 'python3 gen.py --edge' }, GYM), 'Ran a command');
  assert.equal(stepLabel('Read', { file_path: '/etc/hostname' }, GYM), 'Read a file');
  assert.equal(stepLabel('Skill', { skill: 'gym-review' }, GYM), 'Opened its playbook');
  assert.equal(stepLabel('SomethingNew', {}, GYM), 'Used a tool');
});

test('chat: a turn is his message, then the coach\'s last words; what it did on the way is a list of steps', () => {
  const items = read([
    you('why does my loop skip the last one?'),
    coach({ type: 'thinking', thinking: 'hidden test 7 is all equal' }),
    coach(said('Let me check test 7, the all-equal one.'), used('Read', { file_path: `${GYM}/workspace/p0001-find-in-sorted/main.cpp` })),
    result(),
    coach(used('Read', { file_path: `${GYM}/workspace/p0001-find-in-sorted/main.cpp` })), // the same step twice is listed once
    result(),
    coach(used('Bash', { command: 'gym run p0001-find-in-sorted' })),
    result(),
    coach(said('It stops one early.'), said('Use `i < n`.')),
    { ...base(), type: 'system', subtype: 'stop_hook_summary' },
    { ...base(), type: 'system', subtype: 'turn_duration', durationMs: 4200 },
  ]);
  assert.equal(items.length, 2);
  assert.deepEqual({ role: items[0].role, text: items[0].text }, { role: 'you', text: 'why does my loop skip the last one?' });
  assert.deepEqual({ role: items[1].role, text: items[1].text, steps: items[1].steps, done: items[1].done, ms: items[1].ms },
    { role: 'coach', text: 'It stops one early.\n\nUse `i < n`.', steps: ['Read your code', 'Ran code'], done: true, ms: 4200 });
  assert.doesNotMatch(JSON.stringify(items), /test 7|all-equal/); // its notes to itself stay out
});

test('chat: a turn still running shows its steps and the words so far; the next message closes it', () => {
  const r = claudeReader();
  r.line(you('hint please'));
  r.line(coach(used('Bash', { command: 'gym log-hint p0001-find-in-sorted 1' })));
  assert.deepEqual(r.items[1], { id: r.items[1].id, role: 'coach', at: r.items[1].at, text: '', steps: ['Recorded a hint'] });
  r.line(result());
  r.line(coach(said('Think about where `mid` goes.')));
  assert.equal(r.items[1].text, 'Think about where `mid` goes.');
  assert.equal(r.items[1].done, undefined);
  r.line(you('ok'));
  assert.equal(r.items[1].done, true);
  assert.equal(r.items.length, 3);
});

test('chat: lines that are not his words or the coach\'s are left out', () => {
  const items = read([
    you('[Image: source: /tmp/x/images/1.png]', { isMeta: true }),
    you('summary of everything', { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    { ...you('a sub-agent task'), isSidechain: true },
    { ...coach(said('from a sub-agent')), isSidechain: true },
    you('<local-command-stdout>Set model to haiku</local-command-stdout>'),
    coach(said('No response requested.')),
    { type: 'file-history-snapshot' }, { type: 'last-prompt' }, null, 'text', 12,
  ] as object[]);
  assert.deepEqual(items, []);
});

test('chat: images, a stop, a summary and a question only the terminal shows', () => {
  const items = read([
    you([{ type: 'text', text: '[Image #1] where am I stuck?' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }]),
    coach(used('AskUserQuestion', { questions: [] })),
  ]);
  assert.deepEqual({ text: items[0].text, images: items[0].images }, { text: 'where am I stuck?', images: 1 });
  assert.equal(items[1].ask, true);
  const more = read([
    you('explain'), coach(used('AskUserQuestion', {})), result(), coach(said('Done.')),
    you([{ type: 'text', text: '[Request interrupted by user]' }]),
    { ...base(), type: 'system', subtype: 'compact_boundary' },
  ]);
  assert.equal(more[1].ask, undefined); // answered
  assert.deepEqual(more.slice(2).map((i) => [i.role, i.text]), [['note', 'You stopped the coach.'], ['note', 'The coach summarised the chat above to make room.']]);
});

test('chat: what he sends is made safe to type into a terminal program', () => {
  assert.equal(chatText('  why?\r\n\r\n\r\n\r\nfor (;;)\t{}  \n'), 'why?\n\nfor (;;)    {}');
  assert.equal(chatText('!echo hi'), ' !echo hi'); // "!" first would run a shell command in Claude Code
  assert.equal(chatText('#include <bits/stdc++.h>\nint main() {}'), ' #include <bits/stdc++.h>\nint main() {}');
  assert.equal(chatText('what is a\x1b[201~ \x07bell'), 'what is a[201~ bell'); // no escape or control character survives
  assert.equal(chatText('continue the line \\'), 'continue the line \\ ');
  assert.equal(chatText('see @main'), 'see @main ');
  assert.equal(chatText('mail a@b.co now'), 'mail a@b.co now');
  assert.equal(chatText('', true), ''); // an image alone
  assert.throws(() => chatText('   '), /Write a message first/);
  assert.throws(() => chatText('/model opus'), /Terminal view/);
  assert.throws(() => chatText('x'.repeat(CHAT_MAX + 1)), /paste less code/);
  assert.equal(chatText('x'.repeat(CHAT_MAX)).length, CHAT_MAX);
});

test('chat: the server reads the conversation file the hooks named, as it grows', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-chat-'));
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const dir = path.join(home, 'projects', '-some-gym');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 's1.jsonl');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const line = (o: object) => `${JSON.stringify(o)}\n`;
    assert.deepEqual(chatPayload().items, []); // no conversation named yet
    assert.equal(chatStamp(), '-');
    const first = you([{ type: 'text', text: '[Image #1] look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }]);
    fs.writeFileSync(file, line(first) + line(coach(said('I see a loop.'))));
    saveCoachState({ ...loadCoachState(), ts: 'x', transcript: file });
    const before = chatStamp();
    let p = chatPayload();
    assert.deepEqual({ agent: p.agent, supported: p.supported, earlier: p.earlier }, { agent: 'claude', supported: true, earlier: 0 });
    assert.deepEqual(p.items.map((i) => [i.role, i.text]), [['you', 'look'], ['coach', 'I see a loop.']]);
    assert.deepEqual(chatImage(first.uuid, 0), { type: 'image/png', data: png });
    assert.equal(chatImage(first.uuid, 1), null);
    assert.equal(chatImage('nope', 0), null);

    // half a line is not read until its end arrives
    const next = line(you('and now?'));
    fs.appendFileSync(file, next.slice(0, 20));
    assert.notEqual(chatStamp(), before);
    assert.equal(chatPayload().items.length, 2);
    fs.appendFileSync(file, next.slice(20));
    p = chatPayload();
    assert.deepEqual(p.items.map((i) => i.text), ['look', 'I see a loop.', 'and now?']);
    assert.equal(p.items[1].done, true);

    // more than a page: the newest are sent, the count of the rest with them
    fs.appendFileSync(file, Array.from({ length: 100 }, (_, i) => line(you(`m${i}`))).join(''));
    p = chatPayload();
    assert.deepEqual([p.items.length, p.earlier, p.items[p.items.length - 1].text], [80, 23, 'm99']);
    assert.equal(chatPayload(true).items.length, 103);

    // a new conversation (Restart, /clear) replaces the old one
    const second = path.join(dir, 's2.jsonl');
    fs.writeFileSync(second, line(you('fresh start')));
    saveCoachState({ ...loadCoachState(), ts: 'y', transcript: second });
    assert.deepEqual(chatPayload().items.map((i) => i.text), ['fresh start']);

    // only a file of the agent's own store is ever opened
    const outside = path.join(home, 'elsewhere.jsonl');
    fs.writeFileSync(outside, line(you('not a conversation')));
    saveCoachState({ ...loadCoachState(), ts: 'z', transcript: outside });
    assert.deepEqual(chatPayload().items, []);
    saveCoachState({ ...loadCoachState(), ts: 'zz', transcript: path.join(dir, '..', '..', 'elsewhere.jsonl') });
    assert.deepEqual(chatPayload().items, []);
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('chat: an attached image is kept by its content, and only an image', () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(`made by chat.test ${process.pid}`)]);
  const name = saveChatImage(png);
  const file = chatDropFile(name);
  try {
    assert.match(name, /^[a-f0-9]{16}\.png$/);
    assert.ok(file && fs.readFileSync(file).equals(png));
    assert.equal(fs.statSync(file!).mode & 0o077, 0); // his alone
    assert.equal(chatDropFile('../../etc/passwd'), null);
    assert.equal(chatDropFile('0123456789abcdef.png'), null); // well formed, not there
    assert.throws(() => saveChatImage(Buffer.from('#!/bin/sh\necho hi')), /Only PNG, JPEG, GIF and WebP/);
  } finally {
    if (file) fs.unlinkSync(file);
  }
});

test('chat: the hooks say where the conversation is kept, and a hook that does not know keeps the last word', () => {
  const gym = (cmd: string, input: object) =>
    execFileSync(process.execPath, [path.join(APP_DIR, 'dist', 'shared', 'cli.js'), cmd], { encoding: 'utf8', input: JSON.stringify(input), env: { ...process.env, GYM_DIR } });
  gym('coach-idle', { hook_event_name: 'SessionStart', transcript_path: '/store/projects/gym/one.jsonl' });
  assert.deepEqual([loadCoachState().busy, loadCoachState().transcript], [false, '/store/projects/gym/one.jsonl']);
  gym('context', { hook_event_name: 'UserPromptSubmit', prompt: 'hello', transcript_path: '/store/projects/gym/two.jsonl' });
  assert.deepEqual([loadCoachState().busy, loadCoachState().transcript], [true, '/store/projects/gym/two.jsonl']);
  gym('context', { hook_event_name: 'UserPromptSubmit', prompt: 'again' }); // an older Claude Code, or the stub
  gym('coach-idle', { hook_event_name: 'Stop', transcript_path: 7 });
  assert.deepEqual([loadCoachState().busy, loadCoachState().transcript], [false, '/store/projects/gym/two.jsonl']);
});

test('chat: a drawing he removed and an advice card he hid are not offered under the answer', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-chat-'));
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const dir = path.join(home, 'projects', '-some-gym');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'cards.jsonl');
    fs.writeFileSync(file, `${JSON.stringify(you('draw it', { timestamp: '2026-01-01T10:00:00.000Z' }))}\n`);
    saveCoachState({ ...loadCoachState(), ts: 'cards', transcript: file });
    const at = new Date(Date.now() - 3600_000); // after his message, before he hides it
    for (const [dir, key] of [['visuals', 'chat-draw'], ['advice', 'outside-chat-tip']] as const) {
      fs.mkdirSync(path.join(GYM_DIR, dir), { recursive: true });
      fs.writeFileSync(path.join(GYM_DIR, dir, `${key}.md`), `# ${key}\n`);
      fs.utimesSync(path.join(GYM_DIR, dir, `${key}.md`), at, at);
    }
    const kinds = () => chatPayload().cards.map((c) => `${c.kind}:${c.key}`).sort().join(' ');
    assert.equal(kinds(), 'advice:outside-chat-tip visual:chat-draw');
    deleteVisual('chat-draw');
    hideAdvice('outside-chat-tip', Date.now());
    assert.equal(kinds(), '');
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ---- Codex: line shapes as Codex CLI 0.162.1 writes them (measured 2026-12-15)
const cx = (type: string, payload: object) => ({ timestamp: base().timestamp, type, payload });
const cxEvent = (type: string, more: object = {}) => cx('event_msg', { type, turn_id: 't1', ...more });
const cxDone = (item: object) => cxEvent('item_completed', { item });
const cxYou = (id: string, ...content: object[]) => cxDone({ type: 'UserMessage', id, content });
const cxSays = (text: string, phase = 'final_answer') => cx('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }], phase });
const cxRan = (command: string) => cxDone({ type: 'CommandExecution', id: 'x', command: ['/bin/bash', '-lc', command], cwd: `file://${GYM}` });

test('chat, Codex: a turn runs from its first line to its last, with steps and the final answer only', () => {
  const r = codexReader();
  const feed = (...lines: object[]) => lines.forEach((l) => r.line(l));
  feed(
    cx('session_meta', { cwd: GYM }),
    cxEvent('task_started'),
    cx('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for the gym' }] }), // its own context
    cxYou('u-1', { type: 'text', text: 'why does my loop skip the last one?' }),
    cxSays('I will run the hidden test 7.', 'commentary'),
    cxRan('gym state'), cxRan('gym state'), cxRan('gym run p0001-find-in-sorted'),
  );
  assert.equal(r.busy(), true);
  assert.deepEqual(r.items[1].steps, ['Checked what is open', 'Ran code']);
  feed(cxDone({ type: 'AgentMessage', id: 'm', content: [{ type: 'Text', text: 'It stops one early.' }], phase: 'final_answer' }), cxSays('It stops one early.'), cxEvent('task_complete', { duration_ms: 4471 }));
  assert.equal(r.busy(), false);
  assert.deepEqual(r.items.map((i) => [i.role, i.text]), [['you', 'why does my loop skip the last one?'], ['coach', 'It stops one early.']]);
  assert.deepEqual([r.items[1].done, r.items[1].ms], [true, 4471]);
  assert.doesNotMatch(JSON.stringify(r.items), /test 7|AGENTS/);

  feed(cxEvent('task_started'), cxYou('u-2', { type: 'text', text: 'Follow .claude/skills/gym-hint/SKILL.md.' }), cxEvent('turn_aborted', { reason: 'interrupted' }));
  assert.equal(r.busy(), false);
  assert.deepEqual(r.items.slice(2).map((i) => [i.role, i.kind ?? i.text]), [['you', 'hint'], ['note', 'You stopped the coach.']]);

  // a model his account cannot use: Codex's own words, not the JSON around them
  const refused = JSON.stringify({ type: 'error', status: 400, error: { message: "The 'x' model is not supported." } });
  feed(cxEvent('task_started'), cxYou('u-3', { type: 'text', text: 'hi' }), cxEvent('task_complete', { error: { message: refused } }));
  assert.equal(r.items[r.items.length - 1].text, "Codex could not answer: The 'x' model is not supported.");
  for (const odd of [null, 7, {}, { type: 'event_msg' }, { type: 'event_msg', payload: { type: 'item_completed', item: null } }]) r.line(odd);
});

test('chat, Codex: the server finds this gym\'s newest conversation since the coach started, with its images', () => {
  const day = (d: Date) => path.join(String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  const dir = path.join(process.env.CODEX_HOME!, 'sessions', day(new Date()));
  fs.mkdirSync(dir, { recursive: true });
  const put = (name: string, cwd: string, ...lines: object[]) => {
    const file = path.join(dir, `rollout-${name}.jsonl`);
    fs.writeFileSync(file, [cx('session_meta', { cwd }), ...lines].map((l) => `${JSON.stringify(l)}\n`).join(''));
    return file;
  };
  try {
    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'codex' });
    const earlier = put('a', GYM_DIR, cxYou('old', { type: 'text', text: 'before this start' }));
    chatSessionStart(Date.now() + 1);
    assert.deepEqual([chatPayload().supported, chatPayload().items.length, chatBusy()], [true, 0, undefined]); // the last one is over
    put('b', path.join(GYM_DIR, '..', 'elsewhere'), cxYou('no', { type: 'text', text: 'another folder' }));
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const soon = new Date(Date.now() + 1000);
    const file = put('c', GYM_DIR, cxEvent('task_started'),
      cx('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<image name=[Image #1]>' }, { type: 'input_image', image_url: `data:image/png;base64,${png.toString('base64')}` }] }),
      cxYou('with-image', { type: 'local_image', path: '/tmp/word.png' }, { type: 'text', text: '[Image #1] what word is this?' }));
    fs.utimesSync(file, soon, soon);
    chatSessionStart(Date.now() - 1000); // (asks again at once: it looks every 2 s)
    fs.utimesSync(earlier, soon, new Date(Date.now() - 5000));
    const p = chatPayload();
    assert.deepEqual(p.items.map((i) => [i.role, i.text, i.images]), [['you', 'what word is this?', 1]]);
    assert.deepEqual([p.images, takesImages(), chatBusy()], [true, true, true]);
    assert.deepEqual(chatImage('with-image', 0), { type: 'image/png', data: png });
    assert.equal(chatImage('with-image', 1), null);
    assert.match(chatStamp(), /rollout-c\.jsonl/);
    // "another command" that runs Codex is read the same way; another program is not
    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'other', agentCommand: '/usr/bin/codex -m some-model' });
    chatSessionStart(Date.now() - 1000);
    assert.equal(chatPayload().items.length, 1);
    // Codex trims a space and would run "!..." as a shell command: something it does not trim goes first, and is not shown
    assert.equal(chatText('!echo hi'), '\u200b!echo hi');
    assert.deepEqual(cleanUser('\u200b!echo hi'), { text: '!echo hi' });
    assert.equal(chatText('#include <x>'), ' #include <x>');
    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'other', agentCommand: 'codexlike --chat' });
    chatSessionStart(Date.now() - 1000);
    assert.deepEqual([chatPayload().supported, chatPayload().images, chatPayload().items.length], [false, false, 0]);
  } finally {
    writeJson(P.config(), DEFAULT_CONFIG);
    chatSessionStart();
    fs.rmSync(process.env.CODEX_HOME!, { recursive: true, force: true });
  }
});

// ---- Gemini CLI: record shapes read from the code of 0.73.0 (2026-12-15), not from a live session
test('chat, Gemini CLI: records become turns; a repeated id replaces, a rewind takes back', () => {
  const r = geminiReader(GYM);
  const feed = (...lines: object[]) => { lines.forEach((l) => r.line(l)); r.done(); };
  const rec = (id: string, type: string, content: unknown, more: object = {}) => ({ id, timestamp: base().timestamp, type, content, ...more });
  feed({ sessionId: 's', projectHash: 'h', startTime: 'x', kind: 'main' }, rec('1', 'user', [{ text: 'why does my loop skip the last one?' }]));
  assert.equal(r.busy(), true);
  const tools = [{ id: 'a', name: 'read_file', args: { file_path: 'workspace/p0001-find-in-sorted/main.cpp' } }, { id: 'b', name: 'run_shell_command', args: { command: 'gym run p0001-find-in-sorted' } }];
  feed(rec('2', 'gemini', 'Let me look at hidden test 7.', { toolCalls: tools }), { $set: { lastUpdated: 'y' } }, rec('3', 'gemini', 'It stops early.'), rec('3', 'gemini', 'It stops one early.'), rec('4', 'info', 'an update is there'));
  assert.equal(r.busy(), false);
  assert.deepEqual(r.items.map((i) => [i.role, i.text, i.steps]), [['you', 'why does my loop skip the last one?', undefined], ['coach', 'It stops one early.', ['Read your code', 'Ran code']]]);
  assert.equal(r.items[1].done, true);
  assert.doesNotMatch(JSON.stringify(r.items), /test 7/);
  feed(rec('5', 'user', 'no, forget that'), { $rewindTo: '5' });
  assert.equal(r.items.length, 2);
  for (const odd of [null, 7, {}, { $rewindTo: 3 }]) r.line(odd);
});

test('chat, Gemini CLI: its conversation is found through its own list of project folders', () => {
  const home = path.join(process.env.GEMINI_CLI_HOME!, '.gemini');
  const chats = path.join(home, 'tmp', 'my-gym', 'chats');
  fs.mkdirSync(chats, { recursive: true });
  try {
    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'gemini' });
    fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify({ projects: { [GYM_DIR]: 'my-gym' } }));
    chatSessionStart(Date.now() - 1000);
    fs.writeFileSync(path.join(chats, 'session-2026-12-15T10-00-abc.jsonl'), `${JSON.stringify({ id: '1', timestamp: '2026-12-15T10:00:00.000Z', type: 'user', content: 'hello' })}\n`);
    const p = chatPayload();
    assert.deepEqual([p.supported, p.images, p.items.map((i) => i.text)], [true, false, ['hello']]);
    fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify({ projects: { [GYM_DIR]: '../../elsewhere' } })); // a name, never a path
    chatSessionStart(Date.now() - 1000);
    assert.deepEqual(chatPayload().items, []);
  } finally {
    writeJson(P.config(), DEFAULT_CONFIG);
    chatSessionStart();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ---- Antigravity CLI: line shapes of a real conversation of July 2026; the words are made up
const agy = (step_index: number, type: string, content: string | null, tool_calls: object[] | null = null) =>
  ({ step_index, type, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : 'MODEL', status: 'DONE', created_at: `2026-07-17T12:32:${10 + step_index}Z`, content, tool_calls });
const asked = (words: string) => `<USER_REQUEST>\n${words}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-07-17T18:10:45+05:30.\n</ADDITIONAL_METADATA>`;
const call = (name: string, args: object) => ({ name, args: { ...args, toolAction: 'x', toolSummary: 'y' } });

test('chat, Antigravity CLI: steps become turns in the order of their numbers, not of the lines', () => {
  const r = antigravityReader(GYM);
  const feed = (...lines: object[]) => { lines.forEach((l) => r.line(l)); r.done(); };
  feed(agy(0, 'USER_INPUT', asked('why does my loop skip the last one?')), agy(1, 'CONVERSATION_HISTORY', null));
  assert.equal(r.busy(), true);
  feed( // the result of a call is written before the call itself
    agy(3, 'VIEW_FILE', 'File Path: `file:///x`'), agy(4, 'RUN_COMMAND', 'The command completed successfully.'),
    agy(2, 'PLANNER_RESPONSE', 'Let me look at hidden test 7.', [call('view_file', { AbsolutePath: `${GYM}/workspace/p0001-find-in-sorted/main.cpp` }), call('run_command', { CommandLine: 'gym run p0001-find-in-sorted', Cwd: GYM })]));
  assert.equal(r.busy(), true);
  assert.deepEqual([r.items[1].text, r.items[1].done], ['', false]);
  feed(agy(5, 'PLANNER_RESPONSE', 'It stops one early.'));
  assert.equal(r.busy(), false);
  assert.deepEqual(r.items.map((i) => [i.role, i.text, i.steps, i.done]), [['you', 'why does my loop skip the last one?', undefined, undefined], ['coach', 'It stops one early.', ['Read your code', 'Ran code'], true]]);
  feed(agy(6, 'CHECKPOINT', '{{ CHECKPOINT 0 }}'), agy(7, 'USER_INPUT', asked('Follow .claude/skills/gym-hint/SKILL.md. Arguments: 28')), agy(8, 'PLANNER_RESPONSE', null, [call('ask_question', { questions: [] })]));
  assert.deepEqual(r.items.slice(2).map((i) => [i.role, i.kind, i.ask]), [['note', undefined, undefined], ['you', 'hint', undefined], ['coach', undefined, true]]);
  feed(agy(9, 'ASK_QUESTION', 'A1: User Skipped'));
  assert.equal(r.items[4].ask, undefined);
  for (const odd of [null, 7, {}, { step_index: 'x' }, agy(20, 'SOMETHING_NEW', null)]) r.line(odd);
  r.done();
  assert.equal(r.items.length, 5);
});

test('chat, Antigravity CLI: its conversation is found through the line it keeps for each message; the day\'s log gets each turn once', () => {
  const root = process.env.GYM_ANTIGRAVITY_DIR!;
  const log = (id: string) => path.join(root, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
  const add = (file: string, ...lines: object[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join('')); };
  const now = (o: object) => ({ ...o, created_at: new Date().toISOString() });
  const today = localDay(new Date());
  const stored = () => readDay(today).map(({ q, a }) => [q, a]);
  fs.rmSync(P.chats(`${today}.md`), { force: true });
  try {
    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'antigravity' });
    const history = path.join(root, 'history.jsonl');
    add(history, { display: 'old', timestamp: String(Date.now() - 60000), workspace: GYM_DIR, conversationId: 'before' });
    add(log('before'), agy(0, 'USER_INPUT', asked('yesterday')));
    chatSessionStart(Date.now() - 1000);
    assert.deepEqual([chatPayload().supported, chatPayload().images, chatPayload().items], [true, false, []], 'a conversation from before this start is not this one');
    add(history, { display: '/model', timestamp: String(Date.now()), workspace: GYM_DIR, type: 'slash_command' }, { display: 'hi', timestamp: String(Date.now()), workspace: GYM_DIR, conversationId: 'mine' }, { display: 'x', timestamp: String(Date.now()), workspace: '/srv/other', conversationId: 'other' });
    add(log('mine'), now(agy(0, 'USER_INPUT', asked('hello'))), now(agy(1, 'PLANNER_RESPONSE', null, [call('run_command', { CommandLine: 'gym context' })])));
    add(log('other'), now(agy(0, 'USER_INPUT', asked('not this folder'))));
    chatSessionStart(Date.now() - 1000);
    assert.deepEqual(chatPayload().items.map((i) => i.text), ['hello', '']);
    assert.equal(chatBusy(), true);
    chatLog();
    assert.deepEqual(stored(), [['hello', '']], 'his words are kept at once: he may pick another coach before the answer');
    add(log('mine'), now(agy(2, 'PLANNER_RESPONSE', 'Hi. Shall we start?')), now(agy(3, 'USER_INPUT', asked('Follow .claude/skills/gym-hint/SKILL.md. Arguments: 28'))));
    assert.equal(chatBusy(), true);
    chatLog();
    chatLog();
    assert.deepEqual(stored(), [['hello', 'Hi. Shall we start?'], ['/gym-hint 28', '']]);
    add(log('mine'), now(agy(4, 'PLANNER_RESPONSE', 'Look at the last index.')));
    chatLog();
    assert.deepEqual(stored(), [['hello', 'Hi. Shall we start?'], ['/gym-hint 28', 'Look at the last index.']]);
    assert.equal(chatBusy(), false);
  } finally {
    writeJson(P.config(), DEFAULT_CONFIG);
    chatSessionStart();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(P.chats(`${today}.md`), { force: true });
  }
});

test('chat: a message reads the same from the day\'s log as from the conversation', () => {
  for (const raw of ['why?', '/gym-hint 28', '/gym-review', '/gym-new arrays 2', GREETING]) {
    const { text, kind } = cleanUser(raw);
    assert.equal(asTyped({ id: 'x', role: 'you', at: '', text, kind }), raw);
    assert.deepEqual(cleanUser(plainText(raw)), { text, ...(kind && { kind }) });
  }
  assert.equal(asTyped({ id: 'x', role: 'you', at: '', text: 'look', images: 2 }), '[image] [image] look');
  assert.equal(openCodeStep('read', { path: '.claude/skills/gym-hint/SKILL.md' }, GYM), 'Opened its playbook');
  assert.equal(openCodeStep('write', { path: `${GYM}/advice/p0001-x.md` }, GYM), 'Wrote advice');
  assert.equal(openCodeStep('shell', { command: 'gym stats' }, GYM), 'Checked your scores');
  assert.equal(openCodeStep('something_new', undefined, GYM), 'Used a tool');
});

test('chat: another agent goes on with the chat of today; a Restart is an empty one', () => {
  const day = localDay(new Date());
  const at = (time: string) => new Date(`${day}T${time}:00`);
  const shown = () => chatPayload().items.map((i) => [i.role, i.text]);
  fs.rmSync(P.chats(`${day}.md`), { force: true });
  try {
    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'claude' });
    markChat('claude', true);
    logQuestion('one', null, at('10:00'));
    logAnswer('first answer', at('10:00'));
    logQuestion('/gym-hint 28', 'p0001-x', at('10:05'));
    logAnswer('look at the\n\nlast index', at('10:05'));
    assert.deepEqual(shown(), [], 'in one and the same conversation the agent\'s own record has it all');
    assert.deepEqual(chatBeforeLines(), []);

    writeJson(P.config(), { ...DEFAULT_CONFIG, agent: 'opencode' });
    markChat('opencode', true);
    const items = chatPayload().items;
    assert.deepEqual(items.map((i) => [i.role, i.kind, i.text]), [['you', undefined, 'one'], ['coach', undefined, 'first answer'], ['you', 'hint', '28'], ['coach', undefined, 'look at the\n\nlast index'], ['note', undefined, 'OpenCode answers from here. It knows how the chat above ended.']]);
    assert.equal(new Set(items.map((i) => i.id)).size, 5);
    assert.equal(items[0].at, at('10:00').toISOString());
    const told = chatBeforeLines();
    assert.match(told[0], new RegExp(`2 exchange\\(s\\) of today stand above it, with another coach program.*chats/${day}\\.md`));
    assert.deepEqual(told.slice(1), ['[gym]   10:00 he: one', '[gym]   the coach: first answer', '[gym]   10:05 he: /gym-hint 28', '[gym]   the coach: look at the last index']);
    markChat('opencode', true); // the app started again before a word was said: still the same change
    assert.match(chatPayload().items.at(-1)!.text, /^OpenCode answers from here\. It knows how the chat above ended\.$/);

    logQuestion('two', null, at('10:10'));
    assert.equal(chatBeforeLines().length, 5, 'it has not answered yet');
    logAnswer('second answer', at('10:10'));
    assert.deepEqual(chatBeforeLines(), [], 'now it has it in its own conversation');
    assert.equal(chatPayload().items.length, 5);

    fs.rmSync(P.data('app.json'), { force: true });
    markChat('codex', true, 'opencode'); // the first change after an update: no mark yet, the server knows who ran
    assert.match(chatPayload().items.at(-1)!.text, /^Codex answers from here/);
    markChat('codex', true);
    assert.equal(chatBeforeLines()[0].includes('3 exchange(s)'), true);
    assert.deepEqual(chatBeforeLines('2026-01-01'), [], 'only on that day');
    markChat('codex', false); // Restart
    assert.deepEqual([shown(), chatBeforeLines()], [[], []]);
    logQuestion('three', null, at('10:20'));
    logAnswer('third answer', at('10:20'));
    markChat('claude', true);
    assert.deepEqual(shown().slice(0, 2), [['you', 'three'], ['coach', 'third answer']], 'what he put away stays away');
  } finally {
    writeJson(P.config(), DEFAULT_CONFIG);
    fs.rmSync(P.chats(`${day}.md`), { force: true });
    fs.rmSync(P.data('app.json'), { force: true });
  }
});
