// The coach on OpenCode. Its own screen tells the app neither when a turn has ended nor what was said. So the coach's terminal
// runs this small program: it takes what the app types there (typed.ts), answers each message with one `opencode run`, all in one
// OpenCode session, runs the gym's hooks around it as Claude Code would, and keeps the record the chat view reads.
// What a run may do, and the free models: shared/opencode.ts.
//   node opencode.js <opencode command>
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import readline from 'node:readline';
import { AGENTS, plainText } from '../shared/agent';
import { FREE_MODELS, modelName, newRecord, openCodeEnv, record, recordAnswered, recordSession } from '../shared/opencode';
import { GYM_DIR, loadConfig } from '../shared/store';
import { openCodeStep } from '../shared/transcript';
import { grey, onTyped, prompt, red, say } from './typed';

const command = process.argv[2];
const PATIENCE_MS = 20_000; // a model that asks for a longer wait is used up: the next one answers (it can ask for an hour)
const INSTALL = AGENTS.find((a) => a.id === 'opencode')!.install;
if (!recordSession()) newRecord();
const goesOn = recordAnswered();
const session = recordSession()!;


/** The gym's own hooks, with the JSON Claude Code would give them. What they print is for the coach. */
function hook(name: 'context' | 'coach-idle', input: object): string {
  try {
    return execFileSync('gym', [name], { input: JSON.stringify(input), encoding: 'utf8', timeout: 10_000 }).trim();
  } catch {
    return ''; // as a hook: never the reason a turn fails
  }
}

/** Why OpenCode cannot run here, or ''. */
function missing(): string {
  try {
    const v = execFileSync(command, ['--version'], { encoding: 'utf8', timeout: 15_000 }).trim();
    return Number(/\d+/.exec(v)?.[0]) >= 2 ? '' : `The coach needs OpenCode 2 and this computer has ${v}. In a terminal: ${INSTALL}`;
  } catch {
    return `OpenCode is not on this computer. In a terminal: ${INSTALL}`;
  }
}

const queue: string[] = [];
let child: ChildProcess | null = null;
let working = false;
let stopped = false;
let modelNow = ''; // the model that answered last
const rest = new Map<string, number>(); // a used-up model -> when it can be asked again
let opening = ''; // for the coach, in front of the first message of a new conversation

/** The models to ask for the next answer, in order. One of his own (Settings) is the only one: his words go nowhere else. */
function models(): string[] {
  const own = loadConfig().opencodeModel;
  if (own) return [own];
  const ids = [...new Set([modelNow, ...FREE_MODELS.map((m) => m.id)])].filter((id) => FREE_MODELS.some((m) => m.id === id));
  const until = (id: string) => rest.get(id) ?? 0;
  const free = ids.filter((id) => until(id) <= Date.now());
  // all used up: the wait they named can be wrong, so the first one due is asked all the same
  return free.length ? free : [ids.sort((a, b) => until(a) - until(b))[0]];
}

interface Reply { ok: boolean; answer: string; taken: boolean; why: string }
/** One `opencode run`. `begins`: called at its first word or tool call. `taken`: the session has the message, also when the model then
 *  refused it (measured: limit reached, unknown model, no such provider). */
function ask(model: string, message: string, begins: () => void): Promise<Reply> {
  return new Promise((resolve) => {
    let answer = ''; // what it said since its last tool call
    let before = ''; // what it said before that: the answer of a model that ends on a tool call
    let taken = false;
    let worked = false;
    let why = '';
    let err = '';
    const mine = spawn(command, ['run', '--standalone', '--format', 'json', '--auto', '-m', model, '-s', session, '--title', 'DSA Gym coach', '--', message],
      { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...openCodeEnv() } });
    child = mine;
    readline.createInterface({ input: mine.stdout! }).on('line', (line) => {
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        return; // a notice, not an event
      }
      taken = true;
      const said = e.type === 'text' ? String(e.part?.text ?? '').trim() : '';
      if (said || e.type === 'tool_use') {
        if (!worked) begins();
        worked = true;
      }
      if (said) {
        say(said);
        record({ t: 'said', text: said });
        answer = answer ? `${answer}\n\n${said}` : said;
      } else if (e.type === 'tool_use') {
        const { status, input } = e.part?.state ?? {};
        say(`· ${e.part?.tool} ${String(input?.command ?? input?.path ?? input?.id ?? '').split('\n')[0].slice(0, 100)}${status === 'error' ? ' (refused or failed)' : ''}`, grey);
        record({ t: 'step', ...(status !== 'error' && { label: openCodeStep(String(e.part?.tool), input, GYM_DIR) }) }); // refused: no label, but what it said before it was still a note to itself
        before = answer || before;
        answer = '';
      } else if (e.type === 'error' || (e.type === 'retry' && e.nextRetryAt > Date.now() + PATIENCE_MS)) {
        why = String(e.error?.message ?? e.error?.type ?? 'it gave no reason');
        const wait = e.nextRetryAt ? e.nextRetryAt - Date.now() : Number(e.error?.retryAfterMs) || 0;
        if (wait > PATIENCE_MS) rest.set(model, Date.now() + wait);
        if (e.type === 'retry') mine.kill('SIGINT'); // it would sit out the wait
      }
    });
    mine.stderr!.on('data', (d: Buffer) => { err = (err + d).slice(-500); });
    mine.on('error', (e) => { why = e.message; });
    mine.on('close', () => {
      child = null;
      resolve({ ok: !why && !!(answer || before), answer: answer || before, taken, why: why || err.trim() || 'it ended without an answer' });
    });
  });
}

/** One message of his, from the hooks before it to the hook after it. */
async function turn(text: string): Promise<void> {
  const began = Date.now();
  record({ t: 'you', text: plainText(text) });
  const fail = (why: string) => {
    say(why, stopped ? grey : red);
    record({ t: 'note', text: why, ...(!stopped && { unanswered: true }) });
    hook('coach-idle', { hook_event_name: 'SessionStart' });
  };
  const context = hook('context', { hook_event_name: 'UserPromptSubmit', prompt: text });
  if (none) none = missing(); // he may have installed it since
  if (none) return fail(none);
  let message = [opening, context, plainText(text)].filter(Boolean).join('\n\n');
  let why = '';
  const asked = models();
  for (const model of asked) {
    const r = await ask(model, message, () => {
      if (modelNow && modelNow !== model) {
        const text = `${modelName(modelNow)} ${(rest.get(modelNow) ?? 0) > Date.now() ? 'is at its free limit' : 'could not answer'}. ${modelName(model)} answers from here.`;
        say(text, grey);
        record({ t: 'note', text });
      }
      modelNow = model;
    });
    if (r.taken) {
      opening = '';
      message = '[gym] The model before you could not finish. Answer his last message now; what was already done for it is above.'; // the message itself again would log a hint twice
    }
    if (stopped) return fail('You stopped the coach.');
    if (r.ok) {
      record({ t: 'end', ms: Date.now() - began });
      hook('coach-idle', { hook_event_name: 'Stop', last_assistant_message: r.answer });
      return;
    }
    why = `${modelName(model)} could not answer: ${r.why}`;
  }
  const next = Math.min(...asked.map((m) => rest.get(m) ?? 0));
  if (loadConfig().opencodeModel || !(next > Date.now())) return fail(why);
  // the time moves on each time they are asked (2026-12-22: 17:02 at 16:00, 17:27 at 16:16): no promise
  fail(`OpenCode's free models are at their limit. Try again after about ${new Date(next).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} (OpenCode's own guess, it can move), or pick another coach in Settings.`);
}

async function next(): Promise<void> {
  if (working) return;
  working = true;
  for (let text = queue.shift(); text !== undefined; text = queue.shift()) {
    stopped = false;
    await turn(text);
    prompt();
  }
  working = false;
}

function stop(): void {
  const c = child;
  if (!c) return;
  stopped = true;
  c.kill('SIGINT');
  setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 3000).unref();
}

onTyped((text) => { queue.push(text); void next(); }, stop);
for (const s of ['SIGHUP', 'SIGTERM'] as const) process.on(s, () => { child?.kill('SIGKILL'); process.exit(0); });

say(`Coach on OpenCode, ${loadConfig().opencodeModel || 'on its free models'}. ${goesOn ? 'This chat goes on; its messages are in the Chat view.' : 'A new chat.'} Esc stops an answer.`);
let none = missing();
if (none) {
  say(none);
  record({ t: 'note', text: none });
}
opening = hook('coach-idle', { hook_event_name: 'SessionStart', source: goesOn ? 'resume' : 'startup' });
prompt();
