#!/usr/bin/env node
// Stands in for OpenCode in tests: `run --format json` as measured on 2.6.6 (2026-12-22). stub-opencode.json in the gym says what
// each model does: "limit" (its free limit is reached), "wait" (told to come back in an hour, it would sit that out), "cut" (it
// stops in the middle of a turn), "broken" (no event at all). The rest answer. Each call is written to stub-opencode.jsonl.
const fs = require('fs');
const args = process.argv.slice(2);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const does = read('stub-opencode.json');
if (args[0] === '--version') {
  console.log(does.version ?? '2.6.6');
  process.exit(0);
}
const arg = (name) => args[args.indexOf(name) + 1];
const model = arg('-m');
const message = args[args.indexOf('--') + 1];
const words = message.trim().split('\n').pop(); // his own: what stands above them is the gym's
fs.appendFileSync('stub-opencode.jsonl', JSON.stringify({ model, session: arg('-s'), message, args: args.slice(0, args.indexOf('--')), config: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT), configDir: process.env.OPENCODE_CONFIG_DIR, claudeOff: process.env.OPENCODE_DISABLE_CLAUDE_CODE }) + '\n');
const event = (type, more) => console.log(JSON.stringify({ type, timestamp: Date.now(), sessionID: arg('-s'), ...more }));
const text = (t) => event('text', { part: { type: 'text', text: t } });
const tool = (name, input, status = 'completed') => event('tool_use', { part: { type: 'tool', tool: name, state: { status, input } } });
const limit = { type: 'provider.free-limit', message: 'Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.', status: 429, retryAfterMs: 3767000 };
if (does[model] === 'broken') {
  console.error('ENOSPC: no space left on device');
  process.exit(1);
}
event('step_start', { part: { type: 'step-start' } });
if (does[model] === 'limit') {
  event('error', { error: limit });
  process.exit(1);
}
if (does[model] === 'wait') {
  event('retry', { attempt: 2, nextRetryAt: Date.now() + 3600000, error: { type: 'provider.rate-limit', message: 'slow down', status: 429, retryAfterMs: 3600000 } });
  setTimeout(() => process.exit(0), 60000);
  return;
}
text('Let me look at hidden test 7 first.');
tool('read', { path: 'workspace/p0001-x/main.cpp' });
if (does[model] === 'cut') {
  tool('shell', { command: 'gym log-hint p0001-x 1' });
  event('error', { error: limit });
  process.exit(1);
}
text('Now the tests folder.');
tool('shell', { command: 'cat problems/p0001-x/tests/01.in' }, 'error');
if (words.includes('STUB-SLOW')) return void setTimeout(() => process.exit(0), 60000);
text(`ANSWER to ${words}`);
if (words.includes('STUB-LAST-TOOL')) tool('shell', { command: 'gym stats' });
event('step_finish', { part: { type: 'step-finish', reason: 'stop', tokens: { input: 10, output: 5 } } });
