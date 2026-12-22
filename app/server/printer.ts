// The coach on a saved Claude key. A plan's monthly API credit pays for `claude -p`, not for Claude Code's own screen
// (platform.claude.com/docs/en/about-claude/api-credits-for-subscribers; his "Credit balance too low", 2026-12-20). So the
// coach's terminal runs this small program: it takes what the app types there as Claude Code's prompt does (text then
// Enter, an image's path pasted, Esc to stop) and answers each message with one `claude -p`, all in one conversation. The
// gym's hooks run in it as usual, so the rest of the app sees no difference.
//   node printer.js <conversation file to go on with, or ""> <claude command> [its arguments]
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { grey, onTyped, prompt, red, say } from './typed';

const [file, command, ...args] = process.argv.slice(2);
const IMAGES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
let session = file ? path.basename(file, '.jsonl') : '';

/** Tells the app the coach is free: at the start, and after a turn whose own Stop hook did not run. */
function idle(): void {
  try {
    execFileSync('gym', ['coach-idle'], { input: JSON.stringify({ hook_event_name: 'SessionStart', ...(file && session === path.basename(file, '.jsonl') && { transcript_path: file }) }), timeout: 10_000 });
  } catch {
    /* as a hook: never the reason a turn fails */
  }
}

const queue: { text: string; files: string[] }[] = [];
let child: ChildProcess | null = null;
// A long chat is summarised while he is away: in front of his question it took 35 s (2026-12-20). His next message ends a
// summary that is still being written. Claude Code's own one (autoCompactWindow in the gym's settings) is only the safety net.
const SUMMARISE_AT = 80_000; // tokens in the conversation
const AWAY_MS = Number(process.env.GYM_AWAY_MS ?? 90_000);
// What the coach writes before a tool call never reaches him (Opus 5.5 returns it as thinking), so it had to record first and
// answer last: he waited 45 s for an answer that was ready after 21 (2026-12-20). Now a turn only answers (GYM_ANSWER_ONLY,
// shared/cli.ts), and a copy of the conversation, not kept, records after it.
// One recording takes about as many tokens as an answer or two: it waits for a pause and covers all he asked since the last one.
const quiet = { ...process.env, GYM_QUIET: '1' }; // the gym's hooks stay out of both
let told: string[] = []; // his messages that were answered and not yet recorded
let recording = false;
const RECORD_MS = Number(process.env.GYM_RECORD_MS ?? 60_000);
let pause: NodeJS.Timeout | undefined;
function record(): void {
  clearTimeout(pause);
  if (recording || !told.length || !session) return;
  const which = told.map((t) => JSON.stringify(t.slice(0, 200))).join(', ');
  told = [];
  recording = true;
  const done = () => { if (recording) { recording = false; record(); } };
  const ask = `[gym] He does not see this turn, so do not answer him. Record now what your answer to ${which} left for later, as CLAUDE.md says: gym log-mistake, learnings.md, student.md, his Advice card, and step 3 of gym-review after a review. Everything before that is recorded already. Edit all rows of a file in as few steps as you can. Nothing to record: stop at once.`;
  // detached: the app may restart while it works
  const mine = spawn(command, [...args, '--effort', 'low', '-p', ask, '--resume', session, '--fork-session', '--no-session-persistence'], { stdio: 'ignore', detached: true, env: quiet });
  mine.on('error', done);
  mine.on('close', done);
}
let size = 0;
let summary: ChildProcess | null = null;
let away: NodeJS.Timeout | undefined;
function summarise(): void {
  if (child || queue.length || unsent() || !session) return;
  size = 0; // once, also when it fails: the next answer says the size again
  const mine = spawn(command, [...args, '-p', '/compact', '--resume', session], { stdio: 'ignore', env: quiet });
  summary = mine;
  mine.on('error', () => {});
  mine.on('close', () => { if (summary === mine) summary = null; });
}
function next(): void {
  const turn = child ? undefined : queue.shift();
  if (!turn) return;
  clearTimeout(away);
  clearTimeout(pause);
  summary?.kill('SIGKILL');
  const mine = spawn(command, [...args, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...(session ? ['--resume', session] : [])], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GYM_ANSWER_ONLY: '1' } });
  child = mine;
  let ok = false;
  let failed = '';
  let err = '';
  readline.createInterface({ input: mine.stdout! }).on('line', (line) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return; // a notice, not an event
    }
    if (m.type === 'system' && m.subtype === 'init' && m.session_id) session = m.session_id;
    if (m.type === 'assistant' && !m.parent_tool_use_id) {
      const u = m.message?.usage;
      if (u) size = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      for (const c of m.message?.content ?? []) {
        if (c.type === 'text') say(c.text);
        if (c.type === 'tool_use') say(`· ${c.name} ${String(c.input?.command ?? c.input?.file_path ?? c.input?.skill ?? '').split('\n')[0].slice(0, 100)}`, grey);
      }
    }
    if (m.type === 'result') {
      ok = !m.is_error;
      if (m.is_error) failed = String(m.result ?? m.errors?.join('\n') ?? m.subtype);
    }
  });
  mine.stderr!.on('data', (d: Buffer) => { err = (err + d).slice(-2000); });
  let over = false;
  const end = (why = '') => {
    if (over) return;
    over = true;
    child = null;
    if (!ok) {
      if (!why && mine.killed) say('Stopped.', grey);
      else say(why || failed || err.trim() || 'Claude ended without an answer.', red);
      idle();
    }
    if (ok && !/^\/gym-(hint|new|visual|weekly)\b/.test(turn.text)) told.push(turn.text); // those record what they do themselves
    prompt();
    next();
    if (told.length >= 5) record();
    else if (!child && told.length) pause = setTimeout(record, RECORD_MS);
    if (!child && size > SUMMARISE_AT) away = setTimeout(summarise, AWAY_MS);
  };
  mine.on('error', (e) => end(`Could not start Claude: ${e.message}`));
  mine.on('close', () => end());
  const images = turn.files.map((f) => ({ type: 'image', source: { type: 'base64', media_type: IMAGES[path.extname(f).toLowerCase()], data: fs.readFileSync(f).toString('base64') } }));
  mine.stdin!.on('error', () => {}); // it ended before it read the message: `close` says so
  mine.stdin!.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [...images, { type: 'text', text: turn.text }] } })}\n`);
}
function stop(): void {
  const c = child;
  if (!c) return;
  c.kill('SIGINT');
  setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 3000).unref();
}

const unsent = onTyped((text, files) => { queue.push({ text: text || 'Look at the image.', files }); next(); }, stop, (f) => !!IMAGES[path.extname(f).toLowerCase()] && fs.existsSync(f));
for (const s of ['SIGHUP', 'SIGTERM'] as const) process.on(s, () => { child?.kill('SIGKILL'); summary?.kill('SIGKILL'); recording = false; record(); process.exit(0); });

say(`Coach on your Claude API key. ${session ? 'This chat goes on; its messages are in the Chat view.' : 'A new chat.'} Esc stops an answer.`);
idle();
prompt();
