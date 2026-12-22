// The chat view of the coach: the same conversation as the terminal, read from the file the agent keeps of it
// (shared/transcript.ts), plus the images he sends from the chat box.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listAdvice } from '../shared/advice';
import { AGENTS } from '../shared/agent';
import { chatBefore, chatMark, logAnswer, logQuestion } from '../shared/chats';
import { imageExt } from '../shared/notes';
import { recordFile } from '../shared/opencode';
import { GYM_DIR, P, loadCoachState, loadConfig, loadState } from '../shared/store';
import { type ChatItem, NO_WIDTH, READERS, type Reader, asTyped, cleanUser } from '../shared/transcript';
import { listVisuals } from '../shared/visuals';

export const CHAT_MAX = 12000; // characters of one message: a whole solution file with room to spare
export const CHAT_IMAGE_MAX = 8 * 1024 * 1024;
const PAGE = 80; // items sent unless the page asks for all of them
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const stamp = (file: string) => {
  try {
    const st = fs.statSync(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '-';
  }
};

/** Where Claude Code keeps conversations. Only a file in there is ever opened: the path comes from a file in gym/data. */
const store = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
let named = { at: '', file: null as string | null };
/** The conversation file the coach's hooks named (gym context, gym coach-idle), or null. */
function transcriptFile(): string | null {
  const at = stamp(P.data('coach.json'));
  if (at === named.at) return named.file;
  let file: string | null = null;
  try {
    const p = loadCoachState().transcript;
    if (typeof p === 'string' && p.endsWith('.jsonl') && path.resolve(p).startsWith(store() + path.sep)) file = path.resolve(p);
  } catch {
    /* a half-written state file: the next look reads it */
  }
  named = { at, file };
  return file;
}

// ---- Codex, Gemini CLI, Antigravity CLI: no hook names their file, so it is looked for where each keeps its conversations ----
// (measured on Codex CLI 0.162.1; read from the code of Gemini CLI 0.73.0; Antigravity CLI: antigravityReader). It is the newest
// file of this gym folder written since the coach started: each start of these is a new conversation. The conversation before it can still
// get a last line as its program ends, so an older file counts only when it is written to later than that (/resume).
let sessionAt = 0;
let looked = { at: 0, agent: '', file: null as string | null };
/** The coach's program has just been started (server/coach.ts). */
export function chatSessionStart(ms = Date.now()): void {
  sessionAt = ms;
  looked = { at: 0, agent: '', file: null };
  cur = null; // OpenCode's record keeps its name and begins again: it must be read from its first line
}

/** The agents that take a pasted image path (measured: Claude Code 2.1.347, Codex CLI 0.162.1). */
export const takesImages = (): boolean => ['claude', 'codex'].includes(chatAgent());

/** The agent whose conversations the dock holds: for "another command", codex or gemini when that is the program. */
function chatAgent(): string {
  const c = loadConfig();
  if (c.agent !== 'other') return c.agent;
  return /^\s*(?:\S*[\\/])?(codex|gemini)(?:\.\w+)?(?:\s|$)/.exec(c.agentCommand ?? '')?.[1] ?? 'other';
}

const gymPaths = (): string[] => {
  try {
    return [...new Set([GYM_DIR, fs.realpathSync(GYM_DIR)])];
  } catch {
    return [GYM_DIR];
  }
};
const ranIn = new Map<string, string>(); // a Codex session file -> the folder it runs in (its first line says)
function codexFiles(): string[] {
  const root = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  const days = new Set<string>(); // sessions/<year>/<month>/<day>: today, yesterday and the day the coach started
  const two = (n: number) => String(n).padStart(2, '0');
  for (const t of [Date.now(), Date.now() - 86400000, sessionAt || Date.now()]) {
    const d = new Date(t);
    days.add(path.join(String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate())));
    days.add(path.join(String(d.getUTCFullYear()), two(d.getUTCMonth() + 1), two(d.getUTCDate())));
  }
  const gym = gymPaths();
  const out: string[] = [];
  for (const day of days) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(path.join(root, day));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^rollout-.*\.jsonl$/.test(name)) continue;
      const file = path.join(root, day, name);
      let cwd = ranIn.get(file);
      if (cwd === undefined) {
        try {
          const buf = Buffer.alloc(262144);
          const fd = fs.openSync(file, 'r');
          let n = 0;
          try {
            n = fs.readSync(fd, buf, 0, buf.length, 0);
          } finally {
            fs.closeSync(fd);
          }
          const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buf.toString('utf8', 0, n).split('\n')[0]);
          if (m) ranIn.set(file, (cwd = JSON.parse(m[1]) as string)); // not there yet: the file is being started, look again next time
        } catch {
          /* unreadable: not ours */
        }
      }
      if (cwd !== undefined && gym.includes(cwd)) out.push(file);
    }
  }
  return out;
}
function geminiFiles(): string[] {
  const root = path.join(process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini');
  try {
    const projects = JSON.parse(fs.readFileSync(path.join(root, 'projects.json'), 'utf8')).projects ?? {};
    const name = gymPaths().map((p) => projects[p]).find((n) => typeof n === 'string' && /^[\w.-]+$/.test(n) && !/^\.+$/.test(n));
    if (!name) return [];
    const dir = path.join(root, 'tmp', name, 'chats');
    return fs.readdirSync(dir).filter((f) => /^session-.*\.jsonl$/.test(f)).map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

const FILES: Record<string, () => string[]> = { codex: codexFiles, gemini: geminiFiles, antigravity: antigravityFiles };
/** Antigravity CLI keeps a line for each message he sent, with its folder, time and conversation. */
function antigravityFiles(): string[] {
  const root = process.env.GYM_ANTIGRAVITY_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli'); // the variable: for tests
  try {
    const gym = gymPaths();
    for (const line of fs.readFileSync(path.join(root, 'history.jsonl'), 'utf8').trimEnd().split('\n').slice(-200).reverse()) {
      const o = JSON.parse(line);
      if (Number(o.timestamp) < sessionAt) break;
      if (gym.includes(o.workspace) && /^[\w-]+$/.test(o.conversationId ?? '')) return [path.join(root, 'brain', o.conversationId, '.system_generated', 'logs', 'transcript_full.jsonl')];
    }
  } catch {
    /* none yet, or a line still being written: the next look reads it */
  }
  return [];
}

/** The file that holds the coach's conversation, or null. Looked for at most every 2 s (the poll asks 4 times a second). */
function conversationFile(): { agent: string; file: string | null } {
  if (Date.now() - looked.at < 2000) return looked;
  const agent = chatAgent();
  let file: string | null = null;
  if (agent === 'claude') file = transcriptFile();
  else if (agent === 'opencode') file = recordFile();
  else if (agent in FILES) {
    let newest = 0;
    for (const f of FILES[agent]()) {
      try {
        const { mtimeMs: at, birthtimeMs: born } = fs.statSync(f);
        if (at >= newest && at >= sessionAt + (born < sessionAt ? 5000 : 0)) {
          newest = at;
          file = f;
        }
      } catch {
        /* gone */
      }
    }
  }
  // Claude Code's file is named by its hooks the moment it exists, OpenCode's is ours: never wait 2 s to see them
  looked = { at: agent in FILES ? Date.now() : 0, agent, file };
  return looked;
}

/** Changes when the conversation does. For the 250 ms poll of server/index.ts: it must never throw. */
export function chatStamp(): string {
  try {
    const { file } = conversationFile();
    return file ? `${file}:${stamp(file)}` : '-';
  } catch {
    return '-';
  }
}

type Place = { at: number; len: number };
let cur: { file: string; offset: number; rest: Buffer; reader: Reader; images: Map<string, Place>; pictures?: Place } | null = null;
/** The images inside one line of a conversation file: Claude Code's image blocks, or Codex's data: addresses. */
const imagesIn = (o: any): { type: unknown; data: unknown }[] => {
  const blocks = Array.isArray(o?.message?.content) ? o.message.content : o?.type === 'response_item' && Array.isArray(o.payload?.content) ? o.payload.content : [];
  return blocks.flatMap((b: any) => {
    if (b?.type === 'image') return [{ type: b.source?.type === 'base64' && b.source.media_type, data: b.source?.data }];
    const m = b?.type === 'input_image' && /^data:([\w/+.-]+);base64,/.exec(String(b.image_url));
    return m ? [{ type: m[1], data: b.image_url.slice(m[0].length) }] : [];
  });
};

/** Reads what the file has gained since the last look. A message with images can be megabytes long (the images are
 *  inside the line), so only its place in the file is kept. */
function sync(): ChatItem[] {
  const { agent, file } = conversationFile();
  const make = READERS[agent];
  let size = -1;
  try {
    if (file) size = fs.statSync(file).size;
  } catch {
    /* gone */
  }
  if (!file || size < 0 || !make) {
    cur = null;
    return [];
  }
  if (!cur || cur.file !== file || size < cur.offset) cur = { file, offset: 0, rest: Buffer.alloc(0), reader: make(GYM_DIR), images: new Map() };
  if (size === cur.offset) return cur.reader.items;
  const fresh = Buffer.alloc(size - cur.offset);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, fresh, 0, fresh.length, cur.offset);
  } finally {
    fs.closeSync(fd);
  }
  const data = cur.rest.length ? Buffer.concat([cur.rest, fresh]) : fresh;
  const base = cur.offset - cur.rest.length;
  let start = 0;
  for (let nl = data.indexOf(10, start); nl !== -1; nl = data.indexOf(10, start)) {
    let o: any = null;
    try {
      o = JSON.parse(data.toString('utf8', start, nl));
    } catch {
      /* not a whole line of JSON: skip it */
    }
    const said = o?.payload?.item;
    if (said?.type === 'UserMessage' && cur.pictures) { // Codex: the message's own line follows the one with its images
      cur.images.set(String(said.id), cur.pictures);
      cur.pictures = undefined;
    } else if (imagesIn(o).length) {
      const place = { at: base + start, len: nl - start };
      if (o.type === 'user' && typeof o.uuid === 'string') cur.images.set(o.uuid, place);
      else if (o.payload?.role === 'user') cur.pictures = place;
    }
    cur.reader.line(o);
    start = nl + 1;
  }
  cur.rest = Buffer.from(data.subarray(start)); // a line still being written
  cur.offset = size;
  cur.reader.done?.();
  return cur.reader.items;
}

/** Whether the agent is in the middle of a turn, as its conversation file says. Undefined: the file does not say
 *  (Claude Code: its hooks do), or there is none yet. Never throws. */
export function chatBusy(): boolean | undefined {
  try {
    sync();
    return cur?.reader.busy?.();
  } catch {
    return undefined;
  }
}

// ---- one chat, whatever runs it ----
let logged = { file: '', ids: new Set<string>() };
/** Claude Code's and OpenCode's hooks write the day's log (gym context, gym coach-idle). The other agents have none, so each message
 *  and each finished answer of theirs since the coach started is written from their conversation file, once. */
export function chatLog(): void {
  if (!(chatAgent() in FILES)) return;
  const items = sync();
  if (!cur) return;
  if (logged.file !== cur.file) logged = { file: cur.file, ids: new Set() };
  for (const it of items) {
    if (logged.ids.has(it.id)) continue;
    if (it.role === 'coach' && !it.done) return; // its turn is still running
    logged.ids.add(it.id);
    if (Date.parse(it.at) < sessionAt) continue; // an old conversation he opened again
    if (it.role === 'you') logQuestion(asTyped(it), loadState().currentProblem ?? null, new Date(it.at));
    else if (it.role === 'coach') logAnswer(it.text, new Date(it.at));
  }
}

/** What his chat of today held before this agent's conversation began, from the day's log (markChat in shared/chats.ts). */
function earlier(): ChatItem[] {
  const m = chatMark();
  const items = chatBefore(m).flatMap((e, i): ChatItem[] => {
    const id = `log-${e.day}-${m!.since + i}`;
    const at = new Date(`${e.day}T${e.time}:00`).toISOString();
    const { text, kind } = cleanUser(e.q);
    return [...(text || kind ? [{ id, role: 'you' as const, at, text, ...(kind && { kind }) }] : []), ...(e.a ? [{ id: `${id}-a`, role: 'coach' as const, at, text: e.a, done: true }] : [])];
  });
  if (items.length && m!.from) items.push({ id: `log-${m!.n}-from`, role: 'note', at: items[items.length - 1].at, text: `${AGENTS.find((a) => a.id === m!.agent)?.name ?? 'Another program'} answers from here. It knows how the chat above ended.` });
  return items;
}

/** What the chat view shows. `supported` false: this agent's conversations cannot be read yet, the view says so. */
export function chatPayload(all = false) {
  const agent = chatAgent();
  const items = [...earlier(), ...sync()];
  const from = all ? 0 : Math.max(0, items.length - PAGE);
  return { agent, supported: !!READERS[agent], images: takesImages(), items: items.slice(from), earlier: from, cards: items.length ? cardsSince(Date.parse(items[from].at)) : [] };
}

/** What the coach drew or advised since `since`: the chat shows each under the answer it came with. An Advice card goes
 *  without its text: the Advice tab keeps a scored problem's card shut for its first minutes (shared/advice.ts). */
function cardsSince(since: number) {
  const fresh = <T extends { updated: string }>(list: () => T[]): T[] => {
    try {
      return list().filter((c) => Date.parse(c.updated) >= since);
    } catch {
      return []; // a bad data line: its own tab reports it
    }
  };
  return [
    ...fresh(listVisuals).map((c) => ({ kind: 'visual' as const, key: c.key, title: c.title, updated: c.updated, text: c.text })),
    ...fresh(listAdvice).map((c) => ({ kind: 'advice' as const, key: c.key, title: c.title, updated: c.updated })),
  ];
}

/** The `n`-th image of his message `id`, out of the conversation file. */
export function chatImage(id: string, n: number): { type: string; data: Buffer } | null {
  sync();
  const where = cur?.images.get(id);
  if (!cur || !where) return null;
  try {
    const buf = Buffer.alloc(where.len);
    const fd = fs.openSync(cur.file, 'r');
    try {
      fs.readSync(fd, buf, 0, where.len, where.at);
    } finally {
      fs.closeSync(fd);
    }
    const img = imagesIn(JSON.parse(buf.toString('utf8')))[n];
    if (!img || typeof img.type !== 'string' || !IMAGE_TYPES.includes(img.type) || typeof img.data !== 'string') return null;
    return { type: img.type, data: Buffer.from(img.data, 'base64') };
  } catch {
    return null;
  }
}

// ---- what he sends -----------------------------------------------------------

/** His message as it will be typed into the agent's prompt. Throws what the chat box should say instead. */
export function chatText(raw: unknown, withImages = false): string {
  let t = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!t && !withImages) throw new Error('Write a message first.');
  if (t.length > CHAT_MAX) throw new Error(`That is ${t.length} characters and the chat box takes ${CHAT_MAX}: paste less code.`);
  if (t.startsWith('/')) throw new Error('A line that starts with / is a command of the coach\'s own program: type it in the Terminal view.');
  // It is typed into a terminal program, where some characters are keys. A first "!" makes Claude Code run the line as a
  // shell command; with a space in front it stays a message (both measured on 2.1.347). Codex takes the space off and runs
  // it all the same (0.162.1), so there a character with no width stands in front. A last "\" would join the Enter to the
  // text, and a last "@word" leaves a file picker open that takes the Enter.
  if (t && !/^[\p{L}\p{N}]/u.test(t)) t = `${t.startsWith('!') && chatAgent() !== 'claude' ? NO_WIDTH : ' '}${t}`;
  if (/\\$/.test(t) || /(^|\s)@\S*$/.test(t)) t += ' ';
  return t;
}

/** Images wait here until the agent has read them (Claude Code copies a pasted image into its own conversation file).
 *  Outside gym/: the owner's rule for the chat logs is "don't store the images" (2026-12-10). */
const dropDir = () => path.join(os.tmpdir(), `dsa-gym-chat-${os.userInfo().uid}`);
const DROP_NAME = /^[a-f0-9]{16}\.(?:png|jpg|gif|webp)$/;
export const chatDropFile = (name: unknown) => (typeof name === 'string' && DROP_NAME.test(name) && fs.existsSync(path.join(dropDir(), name)) ? path.join(dropDir(), name) : null);

/** Stores an image he attached and gives its name. The kind is read from the bytes. */
export function saveChatImage(buf: Buffer): string {
  const ext = imageExt(buf);
  if (!ext) throw new Error('Only PNG, JPEG, GIF and WebP images can be sent.');
  if (buf.length > CHAT_IMAGE_MAX) throw new Error('The image is over 8 MB.');
  const dir = dropDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buf, { mode: 0o600 });
  return name;
}

/** At start: yesterday's images are long read. */
export function pruneChatImages(now = Date.now()): void {
  try {
    for (const f of fs.readdirSync(dropDir())) {
      const file = path.join(dropDir(), f);
      if (DROP_NAME.test(f) && now - fs.statSync(file).mtimeMs > 24 * 3600 * 1000) fs.unlinkSync(file);
    }
  } catch {
    /* nothing to prune */
  }
}
