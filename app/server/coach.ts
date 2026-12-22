// The coach: the real Claude Code CLI in a pty owned by the server (SPEC §6.1, §6.4).
import { execFile, spawn as spawnProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import type { IPty } from 'node-pty';
import { agentLaunch, plainText } from '../shared/agent';
import { chatSessionStart, takesImages } from './chat';
import { claudeKeyArgs, hasClaudeKey, keyHint, openRouterEnv, readOpenRouterKey } from '../shared/openrouter';
import { chatMark, markChat, weekText, weeksToSummarize, writeWeek } from '../shared/chats';
import { newRecord, recordFromToday, recordSession } from '../shared/opencode';
import { GREETING } from '../shared/transcript';
import { APP_DIR, GYM_DIR, P, isoLocal, loadCoachState, loadConfig, localDay, readJson, saveCoachState, writeJson } from '../shared/store';
import type { CoachApi } from './index';

const REPLAY_MAX = 200 * 1024;
const IMAGE_PASTE_MS = 1200; // between a pasted image path and the next key: Claude Code reads the file first (1,200 ms worked in the measured run; shorter was not tried)

// Variables that belong to a parent Claude Code session (when the server is started from one).
const PARENT_SESSION_VARS = [
  'CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_EXECPATH',
];

/** Sets a pty's size. The pane sends the size it already has only after it attaches (it skips repeats otherwise), and an
 *  attach replays a byte log written at older sizes, which leaves fragments (2026-12-10, his screenshot of a new tab).
 *  Claude Code repaints only on a real size change, so a repeat nudges the width and back: a full repaint. */
export function resizePty(term: IPty, cols: number, rows: number) {
  if (term.cols !== cols || term.rows !== rows) return term.resize(cols, rows);
  term.resize(cols - 1, rows);
  setTimeout(() => {
    try {
      term.resize(cols, rows);
    } catch {
      /* the pty just exited */
    }
  }, 60); // 60 ms apart repainted cleanly in a measured run (headless xterm, Claude Code 2.1.337)
}

export function coachEnv(): Record<string, string> {
  const config = loadConfig();
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  // An API key in the environment would replace the subscription login and bill it, or win over the key he saved.
  if (!config.useApiKeyFromEnv || hasClaudeKey()) {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  for (const k of PARENT_SESSION_VARS) delete env[k];
  // A saved OpenRouter key sends Claude Code (coach, tabs, week summaries) and Codex to OpenRouter, billed to that key.
  const orKey = readOpenRouterKey();
  if (orKey) Object.assign(env, openRouterEnv(orKey, config.openrouterModel));
  // ~/.local/bin: where graphify lives; ~/.opencode/bin: where OpenCode's installer puts it. The app grid's PATH may not have them.
  // macOS: an app opened from Finder does not get Homebrew's folders either (an agent installed with brew lives there).
  const brew = process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [];
  env.PATH = [path.join(GYM_DIR, 'bin'), path.dirname(process.execPath), env.PATH || '/usr/local/bin:/usr/bin:/bin', path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.opencode', 'bin'), ...brew].join(':');
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.GYM_DIR = GYM_DIR;
  env.GYM_APP_DIR = APP_DIR;
  env.GYM_NODE = process.execPath;
  return env;
}

/** node-pty. Its macOS builds (1.1.0) ship spawn-helper without the executable bit, and every pty then fails with
 *  "posix_spawnp failed": set it first. */
export function nodePty(): typeof import('node-pty') {
  if (process.platform === 'darwin') {
    try {
      fs.chmodSync(path.join(path.dirname(require.resolve('node-pty')), '..', 'prebuilds', `darwin-${process.arch}`, 'spawn-helper'), 0o755);
    } catch {
      /* built from source: build/Release has its own helper */
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('node-pty');
}

/** Claude Code keeps each folder's conversations in <config dir>/projects/<folder path with dashes>/. */
const chatDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', fs.realpathSync(GYM_DIR).replace(/[^a-zA-Z0-9]/g, '-'));

/** Is there a conversation of today to go on with? An older one is not continued: it would load every message and
 *  image of the past weeks into each new turn (owner, 2026-12-10: "I don't want you to read all the things from the
 *  start"). What was said before today is in gym/chats (shared/chats.ts), and `/resume` in the pane still opens any
 *  earlier conversation. */
export function chatFromToday(dir: string = chatDir(), today: string = localDay(new Date())): boolean {
  try {
    return fs.readdirSync(dir).some((f) => f.endsWith('.jsonl') && localDay(fs.statSync(path.join(dir, f)).mtime) === today);
  } catch {
    return false;
  }
}

/** The conversation to go on with: the one on screen, else the newest. */
function lastChat(): string | null {
  const dir = chatDir();
  try {
    const shown = loadCoachState().transcript;
    if (shown && path.dirname(shown) === dir && fs.existsSync(shown)) return shown;
    const all = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
    return all.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
  } catch {
    return null;
  }
}

/** Was Claude Code's conversation written to since the chat on show began? An older one is not that chat: its messages stand above it
 *  already, or he has put it away with Restart. Its program can still write a last line as it ends, hence the 5 s. */
const ofThisChat = (file: string | null) => !file || fs.statSync(file).mtimeMs > (chatMark()?.at ?? -Infinity) + 5000;

/** Has the agent a conversation of today that it can go on with itself? The others start a new one each time, and the chat view
 *  shows what the day's log has above it (markChat). */
export function goesOn(): boolean {
  const { agent, rememberChats } = loadConfig();
  return rememberChats && (agent === 'claude' ? chatFromToday() && ofThisChat(lastChat()) : agent === 'opencode' && recordFromToday());
}

/** A message left for the coach in data/first-message.txt: its next start opens a new conversation with it, once. */
function leftMessage(): string {
  const file = P.data('first-message.txt');
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    fs.rmSync(file);
    return text;
  } catch {
    return ''; // none, as on nearly every start
  }
}

const ACCOUNT_MS = 2500; // how long a chat that goes on may take to show whose it is
const WEEK_NOTES = `You are given one week of chat logs between a student, who is learning data structures and algorithms in C++, and his coach. Each "## <date> HH:MM <id>" heading starts one exchange: the lines that begin with ">" are the student's message, the text after them is the coach's final answer. The id is the problem that was open in the app at that moment; he often asks about a problem from another site while it is open, so name an exchange by what it is about, and give the id only when the exchange is about that problem. "[image]" marks an image that was not stored.

Write the notes the coach will read in a later conversation to remember this week. Rules:
- Markdown only, and nothing before or after the notes. The first line is "# Week of <first date> to <last date>", with the dates from the log.
- One "## <date>" section for each day that has exchanges, holding only what happened under that date's headings, with 2 to 5 bullets of at most 30 words each: what he worked on, what he asked, what he got wrong and what fixed it, what was left unfinished.
- Then "## Carry forward" with at most 8 bullets: preferences and decisions he stated (how he wants to be taught, what he dislikes), mistakes that came back, open questions, things the coach promised.
- Third person throughout: "he" for the student, "the coach" for the coach.
- Facts from the log only. Do not invent, do not give advice, do not address anyone. Keep names, ids, numbers and code identifiers exact.
- At most 600 words in total.`;

let summarizing = false;
/** Writes the summary of every finished week of gym/chats that has none, one small headless Claude call each: no tools,
 *  no stored session, and outside gym/, so that neither the coach's hooks nor its CLAUDE.md run for it. A call that
 *  fails (offline, logged out, an older CLI) writes nothing, and the next start tries again.
 *  Sonnet, not Haiku: on the same week (2026-W49, 23,900 tokens in; measured 2026-12-11) Haiku put notes under the
 *  wrong day in 3 of 4 runs and Sonnet in 0 of 1, for about $0.12 of usage a week instead of under $0.01. */
export async function summarizeWeeks(): Promise<void> {
  if (summarizing) return;
  summarizing = true;
  try {
    const config = loadConfig();
    if (config.agent !== 'claude') return; // a headless Claude call: the other agents have no equivalent here
    const args = ['-p', '--model', 'sonnet', '--no-session-persistence', '--tools', '', '--setting-sources', 'project,local', '--strict-mcp-config', '--no-chrome', '--system-prompt', WEEK_NOTES, '--output-format', 'json', ...claudeKeyArgs()];
    for (const week of weeksToSummarize()) {
      const text = await new Promise<string>((resolve) => {
        const child = execFile(config.paths.claude || config.coachCommand, args, { cwd: os.tmpdir(), env: coachEnv(), timeout: 240000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
          try {
            const r = err ? null : JSON.parse(stdout);
            resolve(r && !r.is_error && typeof r.result === 'string' ? r.result.trim() : '');
          } catch {
            resolve('');
          }
        });
        child.stdin?.on('error', () => {}); // the command ended before it read its input
        child.stdin?.end(weekText(week));
      });
      if (!text) return;
      writeWeek(week, text);
    }
  } catch {
    /* the summaries are a convenience: never the server's problem */
  } finally {
    summarizing = false;
  }
}

// What the terminal sends by itself: the mouse, focus, its answers to the agent's questions (attributes, cursor, size,
// keys, modes, colours). PageUp and PageDown scroll the conversation.
const NOT_HIS = /\x1b\[(?:<[\d;]*[Mm]|[IO]|[?>\d;]+[cnRt]|\?\d+u|\?[\d;]+\$y|[56]~)|\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\)/g;
/** The last two characters he pressed in the coach's terminal, after these keys (`last` before them). */
export const pressed = (last: string, keys: string) => (last + keys.replace(NOT_HIS, '')).slice(-2);
/** May a message of his stand unsent in the prompt? Only Enter and Ctrl+C surely empty it: Alt+Enter and a backslash before
 *  Enter are new lines, a paste ends in its own mark, an arrow brings back an old message.
 *  shortcut: an Enter that picks a file after "@" reads as sent, look at the agent's screen if that ever joins two messages. */
export const unsent = (last: string) => last !== '' && !/(?:^|[^\x1b\\])\r$|\x03$/.test(last);

export function startCoach(opts: { broadcast(msg: object): void }): CoachApi {
  const pty = nodePty(); // throws if the native module is missing
  let term: IPty | null = null;
  let replay = '';
  let size = { cols: 100, rows: 30 };
  let spawnedAt = '';
  let ready = false; // a hook has fired since this pty started: Claude Code is past its startup dialogs
  let busy = false;
  let sending = false;
  let typing = false; // a request's text is in the prompt and its Enter is still to come
  let last = ''; // what he last pressed in the terminal since its prompt was surely empty (unsent)
  let busySince = 0;
  let command = '';
  let agent = ''; // since this server started: the one that runs, or ran until this start
  let claude = true; // the dock runs Claude Code
  let hooked = true; // the gym's hooks say when it is ready and busy: Claude Code, and OpenCode through server/opencode.ts
  let started = false; // the first start has happened (it waits for the pane's size)
  const pending = new Map<string, { text: string; files: string[] }>(); // at most one request per kind; each chat message is its own kind, so they queue in order
  const setBusy = (b: boolean) => {
    if (b && !busy) busySince = Date.now();
    busy = b;
  };

  // An agent without hooks may open on a question of its own (to trust the folder, to sign in, to update), and what is
  // typed then answers that question. So until its first turn, nothing is typed while its screen shows one, and the coach
  // is not ready. The words were measured on Codex CLI 0.162.1 and Gemini CLI 0.73.0 (2026-12-15); Antigravity CLI's were
  // read from the text inside its program (1.1.3), not seen on a screen.
  // shortcut: a question worded otherwise is not seen, add its words when an agent changes them.
  const QUESTION = /Trust this folder\?|Sign in with ChatGPT|Trust folder \(|Don.t trust|How would you like to authenticate|Waiting for authentication|Update available|Do you trust the contents|Select login method|authorization code|Choose your color scheme/;
  let opening = false; // no turn yet since this start: later, the same words can be part of an answer
  let screen = ''; // what it has printed since it last cleared its screen, as plain words
  // Claude Code: a chat begun on his plan goes on with an API key (or the other way round) only once he says so in its
  // terminal, as the copy shares the chat's history with that account (2.1.353, seen 2026-12-20). What is typed at that menu picks "Exit".
  const OTHER_ACCOUNT = /belongs to another account/;
  let session: string | undefined; // the chat the hooks named since this start: the copy has another name
  const held = (): false | 'account' | 'setup' => opening && (claude ? OTHER_ACCOUNT.test(screen) && 'account' : QUESTION.test(screen) && 'setup');
  let wasHeld = false;
  let settled = 0;
  let looking = false;
  let pastes = false; // the agent has switched bracketed paste on

  /** With a saved key this agent can run on: what the dock's model button shows. */
  const keyed = () => {
    const c = loadConfig();
    const { set, claude, on } = keyHint();
    return set && (c.agent === 'claude' || (c.agent === 'codex' && !claude)) ? { on, claude, model: c.openrouterModel, effort: c.coachEffort } : undefined;
  };
  const status = () => ({ available: true, keyed: keyed(), running: !!term || !started, ready: ready && !held(), asks: held(), busy: busy || sending, draft: unsent(last), pending: [...new Set([...pending.keys()].map((k) => (k.startsWith('chat-') ? 'message' : k)))] }); // waiting for the pane's size counts as starting
  const announce = () => opts.broadcast({ t: 'coach', ...status() });
  const output = (d: string) => {
    replay = (replay + d).slice(-REPLAY_MAX);
    opts.broadcast({ t: 'term', d });
    const on = d.lastIndexOf('\x1b[?2004h');
    const offAt = d.lastIndexOf('\x1b[?2004l');
    if (on !== offAt) pastes = on > offAt;
    if (!opening) return;
    // Codex clears with ESC[J when its question is answered, Gemini CLI clears each line it redraws (ESC[2K)
    const cleared = Math.max(...['\x1b[J', '\x1b[0J', '\x1b[2J', '\x1b[2K'].map((c) => d.lastIndexOf(c)));
    const words = d.slice(Math.max(cleared, 0)).replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[a-zA-Z~]/g, ' ').replace(/[\x00-\x1f]+/g, ' ');
    screen = `${cleared < 0 ? screen : ''}${words}`.replace(/ {2,}/g, ' ').slice(-4000);
    if (looking) return;
    looking = true;
    setTimeout(() => { // a redraw comes in pieces: look when it is whole
      looking = false;
      if (!!held() === wasHeld) return;
      wasHeld = !wasHeld;
      announce();
      if (!wasHeld) setTimeout(flush, 1000).unref(); // the question is answered: what waited can go
    }, 200).unref();
  };

  /** `keep`: his chat of today goes on, also when the agent itself begins a new conversation (another agent, the app started again). */
  function start(resume: boolean, greet = !resume, said = '', keep = resume) {
    const config = loadConfig();
    let launch;
    try {
      launch = agentLaunch(config, !!readOpenRouterKey());
    } catch (e: any) {
      term = null;
      output(`\r\nCould not read the agent command: ${e.message}. Fix it in Settings.\r\n`);
      announce();
      return;
    }
    command = launch.command;
    claude = launch.claude;
    const own = config.agent === 'opencode'; // answered through server/opencode.ts
    hooked = claude || own;
    const chat = claude && resume ? lastChat() : null;
    const same = resume && (claude || (own && !!recordSession()));
    if (own && !same) newRecord();
    if (!same) markChat(config.agent, keep, agent);
    else if (!ofThisChat(chat)) markChat(config.agent, false); // Resume brings back an older one: it stands alone
    agent = config.agent;
    let args = launch.args;
    const onKey = claude && hasClaudeKey(); // answered through server/printer.ts
    let greeting = '';
    // --model and --continue are Claude Code's flags
    if (claude && config.model) args.push('--model', config.model);
    if (claude && resume && !onKey) {
      // `--continue` passes over a conversation `claude -p` began (on the key): that one is named
      const printed = !!chat && fs.readFileSync(chat).includes('"entrypoint":"sdk-cli"');
      args.push(...(printed ? ['--resume', path.basename(chat, '.jsonl')] : ['--continue']));
    }
    if (said || (greet && config.greetOnLaunch)) {
      // greet on the first launch of the day only; a message left for the coach takes the greeting's place
      const app = readJson<{ lastGreetDay?: string }>(P.data('app.json'), {});
      const today = localDay(new Date());
      if (said || app.lastGreetDay !== today) {
        writeJson(P.data('app.json'), { ...app, lastGreetDay: today });
        if (config.agent === 'antigravity') args.push('--prompt-interactive'); // its flag for a first message that keeps the session open
        if (onKey || own) greeting = said || GREETING;
        else args.push(said || GREETING);
      }
    }
    replay = '';
    screen = '';
    opening = !hooked || (claude && resume && !onKey);
    session = undefined;
    pastes = false;
    wasHeld = false;
    ready = false;
    busy = false;
    sending = false;
    last = '';
    spawnedAt = isoLocal();
    chatSessionStart();
    if (!resume) {
      // a new conversation: the chat view must not show the last one while this one starts (its hooks name the new file)
      try {
        const s = loadCoachState();
        if (s.transcript) saveCoachState({ ...s, transcript: undefined });
      } catch {
        /* an unreadable state file: the first hook writes a good one */
      }
    }
    opts.broadcast({ t: 'term-reset' });
    try {
      const run = onKey || own ? process.execPath : command;
      if (onKey) args = [path.join(__dirname, 'printer.js'), chat ?? '', command, ...args];
      if (own) args = [path.join(__dirname, 'opencode.js'), command];
      if (greeting) pending.set('greet', { text: greeting, files: [] });
      term = pty.spawn(run, args, { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd: GYM_DIR, env: coachEnv() });
    } catch (e: any) {
      term = null;
      output(`\r\nCould not start the coach command "${command}": ${e.message}\r\n`);
      announce();
      return;
    }
    const mine = term;
    // ponytail: no hook tells these agents they are ready, so a wait stands in (a question they open on holds it longer).
    if (!hooked) {
      setTimeout(() => {
        if (term !== mine) return;
        ready = true;
        announce();
        flush();
      }, Number(process.env.GYM_AGENT_READY_MS ?? 6000)).unref();
    }
    mine.onData(output);
    mine.onExit(({ exitCode }) => {
      if (term !== mine) return; // an old pty finishing after a restart
      term = null;
      ready = false;
      busy = false;
      output(`\r\n[coach exited with code ${exitCode}. Press Restart to start it again.]\r\n`);
      announce();
    });
    announce();
  }

  /** Type a message into Claude Code: text first, a pause, then a lone carriage return. */
  function flush() {
    // with hooks a request waits until the turn has ended; the others line up what is typed while they work
    if (!term || !ready || held() || (opening && Date.now() < settled) || (busy && hooked) || sending || !pending.size) return;
    const [kind, { text, files }] = pending.entries().next().value as [string, { text: string; files: string[] }];
    pending.delete(kind);
    sending = true;
    typing = true;
    const target = term;
    // An image goes in the way a dragged file does: its path, pasted. Claude Code and Codex make that "[Image #1]" and
    // read the file themselves (measured on 2.1.347 and 0.162.1).
    const images = takesImages() ? files : [];
    images.forEach((f, i) => setTimeout(() => { if (term === target) target.write(`\x1b[200~${f}\x1b[201~`); }, i * IMAGE_PASTE_MS));
    setTimeout(() => {
      if (term !== target) return void (typing = false);
      // Codex takes fast typing for a paste and the Enter after it for a new line, so a long message waited in its prompt
      // and the next one was joined to it (measured on 0.162.1): it gets a paste with a clear end. Claude Code is typed
      // to, as it marks what is pasted, and so is our own program for OpenCode, which reads the same way.
      target.write(hooked ? text : pastes ? `\x1b[200~${plainText(text)}\x1b[201~` : plainText(text));
      setTimeout(() => {
        if (term === target) target.write('\r');
        last = '';
        typing = false;
        // The UserPromptSubmit hook marks the coach busy. If it never fires, do not stay stuck.
        setTimeout(() => {
          sending = false;
          announce();
          flush();
        }, 3000);
      }, 150);
    }, images.length * IMAGE_PASTE_MS);
    announce();
  }

  // The Stop hook does not fire when he interrupts with Esc (measured on Claude Code 2.1.329), which
  // would leave the coach looking busy. `claude agents --json` is the documented way to read session
  // state from outside, so ask it whenever the coach has looked busy for a while.
  let asking = false;
  const gymReal = fs.realpathSync(GYM_DIR);
  const askIdle = (soon = false) => {
    if (!claude || !term || !ready || !busy || asking || (!soon && Date.now() - busySince < 8000)) return;
    asking = true;
    const pid = term.pid;
    execFile(command, ['agents', '--json'], { env: coachEnv(), cwd: GYM_DIR, timeout: 5000 }, (err, stdout) => {
      asking = false;
      if (err || !term || term.pid !== pid || !busy) return;
      try {
        const mine = (JSON.parse(stdout) as any[]).filter((a) => a.kind === 'interactive' && (a.pid === pid || a.cwd === gymReal));
        if (mine.length && mine.every((a) => a.status === 'idle')) {
          setBusy(false);
          announce();
          flush();
        }
      } catch {
        /* not Claude Code, or a version without this command: keep the hook-based state */
      }
    });
  };
  const poll = setInterval(askIdle, 4000);
  poll.unref();

  // The owner (2026-11-20): the coach should remember earlier chats. Restart still gives a fresh one.
  // The owner (2026-12-10): a new day starts a new conversation (chatFromToday); the earlier ones are in gym/chats.
  // shortcut: an app left open over midnight keeps its conversation, upgrade if he stops closing it at night.
  // The first start waits for the pane to report its size: Claude Code prints a resumed chat once, wrapped at the
  // width it starts with, and a later resize repaints only the visible screen (measured 2026-11-22), so a start at
  // the default 100 columns left the whole restored chat wrapped for a terminal of another width. With no pane
  // within the wait (no window opened), it starts at the default size.
  const first = () => {
    if (started) return;
    if (!loadConfig().setupDone) return; // the first-run screen picks the agent; saving it restarts the coach
    started = true;
    clearTimeout(waiting);
    const said = leftMessage();
    start(!said && goesOn(), true, said, !said && loadConfig().rememberChats);
    void summarizeWeeks();
  };
  const waiting = setTimeout(first, Number(process.env.GYM_COACH_WAIT_MS ?? 20000)); // a cold launch can take seconds to load the window

  return {
    status,
    attach(ws: WebSocket) {
      ws.send(JSON.stringify({ t: 'term-reset' }));
      if (replay) ws.send(JSON.stringify({ t: 'term', d: replay }));
      ws.send(JSON.stringify({ t: 'coach', ...status() }));
    },
    onClientMessage(ws, msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'attach') this.attach(ws); // the pane asks once it is listening, so no replay is lost
      if (msg.t === 'input' && typeof msg.d === 'string' && term) {
        last = pressed(last, msg.d);
        term.write(msg.d);
      }
      if (msg.t === 'resize' && Number.isInteger(msg.cols) && Number.isInteger(msg.rows) && msg.cols > 1 && msg.rows > 1) {
        size = { cols: Math.min(msg.cols, 500), rows: Math.min(msg.rows, 300) };
        if (!started) return first(); // the pane's size is known: start the coach at it
        try {
          if (term) resizePty(term, size.cols, size.rows);
        } catch {
          /* the pty just exited */
        }
      }
    },
    request(kind, text, files = []) {
      pending.set(kind, { text, files });
      announce();
      flush();
    },
    interrupt() {
      if (!term || (!busy && !sending)) return;
      // Esc stops a turn in Claude Code, Codex and Gemini CLI. While a request is being typed it would clear the line: wait for its Enter.
      if (typing) return void setTimeout(() => this.interrupt(), 300);
      term.write('\x1b');
      // no hook says it stopped (see askIdle): ask now, not after the usual wait, so the chat's Stop is seen to work
      for (const ms of [700, 2000]) setTimeout(() => askIdle(true), ms).unref();
      // the others cannot be asked, and Gemini CLI's file does not say it: take it as stopped. If it is not, the next line
      // of its file says so (agentBusy).
      if (!hooked) setTimeout(() => { if (busy) { setBusy(false); announce(); } }, 700).unref();
    },
    restart(resume, keep = resume) {
      started = true;
      clearTimeout(waiting);
      const old = term;
      term = null;
      pending.clear();
      try {
        old?.kill();
      } catch {
        /* already gone */
      }
      start(resume, !resume, '', keep);
    },
    agentBusy(b) {
      if (hooked || !term) return;
      if (b) opening = false;
      if (b === busy) return;
      setBusy(b);
      announce();
    },
    onCoachStateFile() {
      // The hooks (gym context / gym coach-idle) write data/coach.json.
      let s;
      try {
        s = loadCoachState();
      } catch {
        return;
      }
      if (!s.ts || s.ts < spawnedAt) return; // from before this pty started
      if (claude && (s.busy || (session && s.transcript !== session))) opening = false; // a turn began, or the copy is open
      session = s.transcript;
      if (!ready && claude && opening) { // the question may come just after the hook
        settled = Date.now() + ACCOUNT_MS;
        setTimeout(flush, ACCOUNT_MS + 20).unref();
      }
      ready = true;
      setBusy(s.busy);
      announce();
      if (!busy) flush();
    },
    stop() {
      started = true;
      clearTimeout(waiting);
      try {
        term?.kill();
      } catch {
        /* already gone */
      }
    },
  };
}

/** Fallback when the embedded pane cannot work: an external terminal in gym/. */
export function openExternalTerminal(): void {
  const { command, args } = agentLaunch(loadConfig(), !!readOpenRouterKey());
  if (process.platform === 'darwin') {
    // Terminal.app runs a .command file in a new window, in the login shell's environment: the file adds what coachEnv()
    // adds. An OpenRouter key is never written to a file: with one, that window runs the agent on its own login.
    const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
    const file = path.join(os.tmpdir(), 'dsa-gym-coach.command');
    const unset = loadConfig().useApiKeyFromEnv ? '' : 'unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN\n';
    const vars = `GYM_DIR=${q(GYM_DIR)} GYM_APP_DIR=${q(APP_DIR)} GYM_NODE=${q(process.execPath)} PATH=${q(path.join(GYM_DIR, 'bin'))}:${q(path.dirname(process.execPath))}:"$PATH"`;
    fs.writeFileSync(file, `#!/bin/sh\n${unset}export ${vars}\ncd "$GYM_DIR" && exec ${[command, ...args].map(q).join(' ')}\n`);
    fs.chmodSync(file, 0o700);
    spawnProcess('open', ['-a', 'Terminal', file], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return;
  }
  spawnProcess('gnome-terminal', [`--working-directory=${GYM_DIR}`, '--', command, ...args], {
    env: coachEnv(),
    detached: true,
    stdio: 'ignore',
  }).on('error', () => {}).unref(); // no gnome-terminal must not take the server down
}
