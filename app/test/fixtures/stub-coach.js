#!/usr/bin/env node
// Stands in for `claude` in tests. Emulates the hooks: SessionStart -> gym coach-idle,
// each submitted line -> gym context (UserPromptSubmit), then gym coach-idle (Stop). Each gets its JSON on the
// standard input, with the fields the chat log reads (measured on Claude Code 2.1.337).
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// Started as a Claude tab (server/tabs.ts passes --session-id or --resume): his own Claude Code has no gym hooks.
const print = process.argv.includes('-p'); // one message of server/printer.ts
const asTab = !print && (process.argv.includes('--session-id') || process.argv.includes('--resume'));
const gym = (input, ...a) => {
  if (asTab) return '';
  try {
    return execFileSync('gym', a, { encoding: 'utf8', input: JSON.stringify(input) });
  } catch (e) {
    return `GYM-ERROR ${e.message}`;
  }
};
const say = (s) => process.stdout.write(s + '\n');
if (process.env.GYM_QUIET) { // the recording after an answer, which he does not see
  fs.appendFileSync('recorded.jsonl', JSON.stringify(process.argv.slice(process.argv.indexOf('-p') + 1)) + '\n');
  process.exit(0);
}
if (print) {
  const out = (o) => say(JSON.stringify(o));
  const text = JSON.parse(fs.readFileSync(0, 'utf8')).message.content.map((c) => (c.type === 'text' ? c.text : `[${c.source.media_type}]`)).join(' ');
  out({ type: 'system', subtype: 'init', session_id: 'stub-print' });
  gym({ hook_event_name: 'UserPromptSubmit', prompt: text }, 'context');
  out({ type: 'assistant', message: { content: [{ type: 'text', text: `PRINT ${JSON.stringify(process.argv.slice(2).filter((a) => !a.includes('apiKeyHelper')))} GOT ${text}` }] } });
  if (text.includes('STUB-BROKE')) {
    out({ type: 'result', is_error: true, result: 'Credit balance is too low' });
    process.exit(1);
  }
  if (text.includes('STUB-SLOW')) execFileSync('sleep', ['30']);
  gym({ hook_event_name: 'Stop', last_assistant_message: 'x' }, 'coach-idle');
  out({ type: 'result', is_error: false, result: 'x' });
  process.exit(0);
}
// The chat view reads the conversation file Claude Code keeps and its hooks name (server/chat.ts). With CLAUDE_CONFIG_DIR
// set (test/ui/serve.js does), the stub keeps one of the same line shapes (measured on 2.1.347): --continue goes on with
// the newest, anything else starts a new one. Not in the gym's own folder of that store: the server reads that one to
// decide on --continue.
const store = !asTab && process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'stub') : null;
const earlier = store && process.argv.includes('--continue') && fs.existsSync(store) ? fs.readdirSync(store).filter((f) => f.endsWith('.jsonl')).sort((a, b) => fs.statSync(path.join(store, a)).mtimeMs - fs.statSync(path.join(store, b)).mtimeMs).pop() : null;
const session = earlier ? earlier.slice(0, -6) : crypto.randomUUID();
const transcript = store && path.join(store, `${session}.jsonl`);
const record = (o) => {
  if (!transcript) return;
  fs.mkdirSync(store, { recursive: true });
  fs.appendFileSync(transcript, JSON.stringify({ uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), isSidechain: false, sessionId: session, cwd: process.cwd(), ...o }) + '\n');
};
const hook = (o) => (transcript ? { ...o, transcript_path: transcript } : o);
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
say(`STUB READY args=${JSON.stringify(process.argv.slice(2))}`);
say(`CWD=${process.cwd()}`);
say(`APIKEY=${process.env.ANTHROPIC_API_KEY ? 'present' : 'absent'} AUTHTOKEN=${process.env.ANTHROPIC_AUTH_TOKEN ? 'present' : 'absent'} CLAUDECODE=${process.env.CLAUDECODE ? 'present' : 'absent'}`);
say(`TERM=${process.env.TERM} COLORTERM=${process.env.COLORTERM} PATH0=${process.env.PATH.split(':')[0]}`);
say(`SIZE=${process.stdout.columns}x${process.stdout.rows}`);
process.stdout.on('resize', () => say(`SIZE=${process.stdout.columns}x${process.stdout.rows}`));
setTimeout(() => {
  gym(hook({ hook_event_name: 'SessionStart' }), 'coach-idle');
  say('IDLE-MARKED');
}, Number(process.env.STUB_START_DELAY || 0));

// a chat of another login (a file `other-account` in the gym): Claude Code asks first, and its copy is a chat of another name
let asking = process.argv.includes('--continue') && fs.existsSync('other-account');
if (asking) setTimeout(() => say('This session belongs to another account'), Number(process.env.STUB_START_DELAY || 0) + 300);

let line = '';
let images = []; // files whose path was pasted: Claude Code attaches such an image and writes "[Image #n]" in the prompt
const queue = [];
let working = null; // the turn being answered
function done(stopped) {
  const { text, timer, since } = working;
  clearTimeout(timer);
  if (stopped) record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
  else {
    record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `DONE: ${text}` }], stop_reason: 'end_turn' } });
    record({ type: 'system', subtype: 'turn_duration', durationMs: Date.now() - since });
  }
  say(stopped ? `STOPPED: ${text}` : `DONE: ${text}`);
  // Claude Code runs no Stop hook after Esc (the app asks `claude agents` then): the stub runs it, so a check need not wait for that
  gym(hook({ hook_event_name: 'Stop', last_assistant_message: stopped ? '' : `DONE: ${text}` }), 'coach-idle');
  working = null;
  work();
}
function work() {
  if (working || !queue.length) return;
  const { text, files } = queue.shift();
  const skill = /^\/([\w-]+) ?(.*)$/s.exec(text); // a slash command is kept as its name and arguments, not as typed
  const said = skill ? `<command-message>${skill[1]}</command-message>\n<command-name>/${skill[1]}</command-name>\n<command-args>${skill[2]}</command-args>` : text;
  record({ type: 'user', message: { role: 'user', content: files.length ? [{ type: 'text', text: said }, ...files.map((f) => ({ type: 'image', source: { type: 'base64', media_type: MIME[path.extname(f)], data: fs.readFileSync(f).toString('base64') } }))] : said } });
  const context = gym(hook({ hook_event_name: 'UserPromptSubmit', prompt: text }), 'context');
  say(`GOT: ${text}`);
  for (const l of context.split('\n').filter(Boolean)) say(`CTX: ${l}`);
  record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'gym state' } }], stop_reason: 'tool_use' } });
  record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } });
  // a prompt with STUB-SLOW in it takes long enough to be stopped
  working = { text, since: Date.now(), timer: setTimeout(() => done(false), text.includes('STUB-SLOW') ? 60000 : Number(process.env.STUB_WORK_MS || 400)) };
}
process.stdin.setRawMode(true);
let input = '';
process.stdin.on('data', (d) => {
  if (asking) {
    if (d.toString() !== '\x1b[B') return say(`MENU GOT ${JSON.stringify(d.toString())}`);
    asking = false;
    say('Copied to API key');
    return void gym({ hook_event_name: 'SessionStart', transcript_path: '/nowhere/copy.jsonl' }, 'coach-idle');
  }
  input += d.toString();
  while (input) {
    if (input.startsWith('\x1b[200~')) { // a bracketed paste
      const end = input.indexOf('\x1b[201~');
      if (end < 0) return; // its end is still to come
      const pasted = input.slice(6, end);
      input = input.slice(end + 6);
      if (MIME[path.extname(pasted)] && fs.existsSync(pasted)) line += `[Image #${images.push(pasted)}] `;
      else line += pasted;
      continue;
    }
    const ch = input[0];
    input = input.slice(1);
    if (ch === '\r') {
      queue.push({ text: line, files: images });
      line = '';
      images = [];
      work();
    } else if (ch === '\x03') process.exit(0);
    else if (ch === '\x1b') { if (working) done(true); } // Esc stops the turn
    else line += ch;
  }
});
