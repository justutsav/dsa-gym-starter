// What the chat view shows of the coach's conversation (owner, 2026-12-15: "the toggle to cli mode or the chat mode,
// with the same chats ... you should still run the cli underneath it's just that the ui should be different").
// The agent keeps its own record of the conversation: Claude Code writes one JSON line per message into
// <config dir>/projects/<folder>/<session>.jsonl. This file turns that record into the items of the chat, so the chat
// and the terminal are two faces of one session. It shows what the terminal's focus view shows: his messages and the
// coach's answer to each. What the coach did on the way is a list of plain labels: never a file name, a command or
// its notes to itself, which can name a hidden test.
// The line shapes were measured on Claude Code 2.1.347 (2026-12-15).
import path from 'node:path';

export interface ChatItem {
  id: string;
  role: 'you' | 'coach' | 'note';
  at: string; // ISO time, '' when the record has none
  text: string; // you: his words. coach: its answer, markdown. note: one line
  kind?: string; // you: a button of the app or a command, not typed words (KINDS, or 'command')
  images?: number; // you: how many images came with the message
  steps?: string[]; // coach: what it did before answering
  ms?: number; // coach: how long the turn took
  done?: boolean; // coach: the turn has ended
  ask?: boolean; // coach: it is asking him something in a dialog that only the terminal shows
  unanswered?: boolean; // note: why his message got no answer
}

/** The first message of the day, sent by the app (server/coach.ts). The chat shows the greeting it gets, not this. */
export const GREETING = 'Greet me in at most three lines: what I did last time, one thing to work on today, then ask what I want to do.';

/** Put before a message that starts with "!" where a space is not enough (server/chat.ts chatText). */
export const NO_WIDTH = '\u200b';

/** Skills the app's buttons run, by what the chat calls them. */
const KINDS: Record<string, string> = { 'gym-hint': 'hint', 'gym-review': 'review', 'gym-new': 'new', 'gym-teach': 'teach', 'gym-plan': 'plan', 'gym-visual': 'visual', 'gym-weekly': 'weekly' };

/** His message as he wrote it: Claude Code's wrappers taken off. `kind` when the app or a command sent it. */
export function cleanUser(raw: string): { text: string; kind?: string } {
  // a slash command or skill: <command-name>/gym-review</command-name> ... <command-args>28</command-args>
  const cmd = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/.exec(raw);
  if (cmd) {
    const args = (/<command-args>([\s\S]*?)<\/command-args>/.exec(raw)?.[1] ?? '').trim();
    return KINDS[cmd[1]] ? { kind: KINDS[cmd[1]], text: args } : { kind: 'command', text: `/${cmd[1]}${args ? ` ${args}` : ''}` };
  }
  // the same request as another agent gets it (shared/agent.ts plainText)
  const skill = /^Follow \.claude\/skills\/(gym-[a-z]+)\/SKILL\.md\.(?: Arguments: ([\s\S]*))?$/.exec(raw.trim())
    ?? /^\/(gym-[a-z]+)(?:\s+([\s\S]*))?$/.exec(raw.trim()); // and as the day's log has it (shared/chats.ts)
  if (skill && KINDS[skill[1]]) return { kind: KINDS[skill[1]], text: (skill[2] ?? '').trim() };
  const text = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command-[a-z]+>[\s\S]*?<\/local-command-[a-z]+>/g, '')
    .replace(/<bash-(input|stdout|stderr)>[\s\S]*?<\/bash-\1>/g, '')
    .replace(/<pasted_content id="[^"]*">\n?([\s\S]*?)\n?<\/pasted_content(?: id="[^"]*")?>/g, '$1') // a long or pasted message arrives wrapped
    .replace(/\[Image #\d+\]/g, '').replace(NO_WIDTH, '')
    .replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (text === GREETING) return { kind: 'greet', text: '' };
  if (text.startsWith('I just installed DSA Gym and finished its setup screen.')) return { kind: 'setup', text: '' }; // shared/setup.ts firstSessionText
  return { text };
}

/** The other way round: a message of the chat as the day's log keeps it. */
export function asTyped({ text, kind, images }: ChatItem): string {
  const words = !kind || kind === 'command' ? text : kind === 'greet' ? GREETING : kind === 'setup' ? 'I just installed DSA Gym and finished its setup screen.' : `/gym-${kind} ${text}`.trim();
  return `${'[image] '.repeat(images ?? 0)}${words}`.trim();
}

const GYM: Record<string, string> = {
  stats: 'Checked your scores', state: 'Checked what is open', show: 'Looked at a submission', run: 'Ran code', trace: 'Ran code',
  'new-problem': 'Built a problem', 'build-problem': 'Built a problem', 'add-leetcode': 'Added a LeetCode problem',
  'log-hint': 'Recorded a hint', 'log-solution': 'Recorded the solution', 'log-mistake': 'Noted a mistake', 'log-review': 'Recorded the review',
  'check-learnings': 'Checked your learnings', 'check-visual': 'Checked the drawing', 'visual-help': 'Read the drawing guide',
  recall: 'Looked at earlier chats', tags: 'Checked the tags', 'add-tag': 'Added a tag',
};
const READ: [RegExp, string][] = [
  [/^\.claude\/skills\//, 'Opened its playbook'],
  [/^workspace\//, 'Read your code'], [/^learnings\.md$/, 'Read your learnings'], [/^notes\//, 'Read your notes'], [/^chats\//, 'Looked at earlier chats'],
  [/^problems\//, 'Looked at the problem'], [/^(advice|visuals)\//, 'Looked at its cards'], [/\.(png|jpe?g|gif|webp)$/i, 'Looked at your image'],
];
const WROTE: [RegExp, string][] = [
  [/^learnings\.md$/, 'Updated your learnings'], [/^advice\//, 'Wrote advice'], [/^visuals\//, 'Drew a visual'], [/^problems\//, 'Wrote a problem'], [/^notes\//, 'Edited your notes'],
];

/** One thing the coach did, as a label that tells him nothing a hidden test could give away. */
export function stepLabel(tool: string, input: any, cwd: string): string {
  const file = typeof input?.file_path === 'string' ? input.file_path : typeof input?.path === 'string' ? input.path : '';
  const rel = file ? (cwd && !path.relative(cwd, file).startsWith('..') ? path.relative(cwd, file) : path.basename(file)).split(path.sep).join('/') : '';
  if (tool === 'Read') return READ.find(([re]) => re.test(rel))?.[1] ?? 'Read a file';
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') return WROTE.find(([re]) => re.test(rel))?.[1] ?? 'Edited a file';
  if (tool === 'Bash') {
    const m = /^\s*(?:\.?\/?bin\/)?(gym|graphify)\s+([a-z-]+)/.exec(String(input?.command ?? ''));
    return m ? (m[1] === 'graphify' ? 'Asked the graph' : GYM[m[2]] ?? 'Ran a gym command') : 'Ran a command';
  }
  if (tool === 'Skill') return 'Opened its playbook';
  if (tool === 'Grep' || tool === 'Glob') return 'Searched the files';
  return 'Used a tool';
}

/** Reads a Claude Code transcript one parsed line at a time. `items` grows in place; the last coach item changes while
 *  its turn runs. */
export function claudeReader() {
  const items: ChatItem[] = [];
  let turn: ChatItem | null = null; // the coach's turn being written
  let tail: string[] = []; // what it has said since its last tool call: the answer so far
  const close = (ms?: number) => {
    if (turn) {
      turn.done = true;
      delete turn.ask;
      if (ms) turn.ms = ms;
    }
    turn = null;
    tail = [];
  };
  const open = (o: any): ChatItem => {
    if (!turn) {
      turn = { id: String(o.uuid ?? items.length), role: 'coach', at: String(o.timestamp ?? ''), text: '', steps: [] };
      items.push(turn);
    }
    return turn;
  };
  return {
    items,
    /** Never throws: a line it does not know is skipped. */
    line(o: any): void {
      try {
        if (!o || typeof o !== 'object' || o.isSidechain) return; // a sub-agent's own conversation
        if (o.type === 'system') {
          if (o.subtype === 'turn_duration') close(Number(o.durationMs) || undefined);
          else if (o.subtype === 'compact_boundary') {
            close();
            items.push({ id: String(o.uuid ?? items.length), role: 'note', at: String(o.timestamp ?? ''), text: 'The coach summarised the chat above to make room.' });
          }
          return;
        }
        if (o.type === 'user') {
          if (o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return;
          const c = o.message?.content;
          let raw = '';
          let images = 0;
          if (typeof c === 'string') raw = c;
          else if (Array.isArray(c)) {
            if (c.some((b: any) => b?.type === 'tool_result')) { // a tool's output, not his message
              if (turn) delete turn.ask; // and the answer to a question it asked
              return;
            }
            for (const b of c) {
              if (b?.type === 'text' && typeof b.text === 'string') raw += (raw ? '\n' : '') + b.text;
              else if (b?.type === 'image') images++;
            }
          } else return;
          const id = String(o.uuid ?? items.length);
          const at = String(o.timestamp ?? '');
          if (/^\s*\[Request interrupted by user/.test(raw)) {
            close();
            items.push({ id, role: 'note', at, text: 'You stopped the coach.' });
            return;
          }
          const { text, kind } = cleanUser(raw);
          if (!text && !images && !kind) return;
          close();
          items.push({ id, role: 'you', at, text, ...(kind ? { kind } : {}), ...(images ? { images } : {}) });
          return;
        }
        if (o.type === 'assistant' && Array.isArray(o.message?.content)) {
          for (const b of o.message.content) {
            if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim() && b.text.trim() !== 'No response requested.') {
              const t = open(o);
              tail.push(b.text.trim());
              t.text = tail.join('\n\n');
            } else if (b?.type === 'tool_use') {
              const t = open(o);
              tail = []; // said before a tool call: a note to itself, as the focus view treats it
              t.text = '';
              const label = stepLabel(String(b.name ?? ''), b.input, typeof o.cwd === 'string' ? o.cwd : '');
              if (t.steps![t.steps!.length - 1] !== label) t.steps!.push(label);
              if (b.name === 'AskUserQuestion' || b.name === 'ExitPlanMode') t.ask = true;
            }
          }
        }
      } catch {
        /* a shape this version does not know: skip the line */
      }
    },
  };
}

const firstLine = (s: string, max = 300) => s.replace(/\s+/g, ' ').trim().slice(0, max);

/** Reads a Codex session file (<codex home>/sessions/<year>/<month>/<day>/rollout-*.jsonl), one parsed line at a time.
 *  Codex writes it while it works, so `busy` is true from a turn's first line to its last.
 *  The line shapes were measured on Codex CLI 0.162.1 (2026-12-15). */
export function codexReader() {
  const items: ChatItem[] = [];
  let turn: ChatItem | null = null;
  let busy = false;
  let cwd = '';
  const open = (o: any): ChatItem => {
    if (!turn) {
      turn = { id: `coach-${items.length}`, role: 'coach', at: String(o.timestamp ?? ''), text: '', steps: [] };
      items.push(turn);
    }
    return turn;
  };
  const close = (ms?: number) => {
    if (turn) {
      turn.done = true;
      if (ms) turn.ms = ms;
    }
    turn = null;
  };
  const note = (o: any, text: string) => items.push({ id: `note-${items.length}`, role: 'note', at: String(o.timestamp ?? ''), text });
  const step = (o: any, label: string) => {
    const t = open(o);
    t.text = ''; // said before it: a note to itself
    if (t.steps![t.steps!.length - 1] !== label) t.steps!.push(label);
  };
  return {
    items,
    busy: () => busy,
    /** Never throws: a line it does not know is skipped. */
    line(o: any): void {
      try {
        const p = o?.payload;
        if (!p || typeof p !== 'object') return;
        if (o.type === 'session_meta') {
          if (typeof p.cwd === 'string') cwd = p.cwd;
        } else if (o.type === 'event_msg') {
          if (p.type === 'task_started') busy = true;
          else if (p.type === 'task_complete') {
            busy = false;
            if (p.error) { // for one, a model this account cannot use: the terminal shows the same line
              let why = typeof p.error.message === 'string' ? p.error.message : '';
              try {
                why = JSON.parse(why).error.message || why;
              } catch {
                /* plain words already */
              }
              close();
              note(o, `Codex could not answer${why ? `: ${firstLine(String(why))}` : '.'}`);
            } else close(Number(p.duration_ms) || undefined);
          } else if (p.type === 'turn_aborted') {
            busy = false;
            close();
            note(o, 'You stopped the coach.');
          } else if (p.type === 'item_completed' && p.item && typeof p.item === 'object') {
            const it = p.item;
            const kind = String(it.type ?? '');
            if (kind === 'UserMessage') {
              const parts: any[] = Array.isArray(it.content) ? it.content : [];
              const images = parts.filter((c) => /image/.test(String(c?.type))).length;
              const { text, kind: sent } = cleanUser(parts.map((c) => (typeof c?.text === 'string' ? c.text : '')).filter(Boolean).join('\n'));
              if (!text && !sent && !images) return;
              close();
              items.push({ id: String(it.id ?? `you-${items.length}`), role: 'you', at: String(o.timestamp ?? ''), text, ...(sent ? { kind: sent } : {}), ...(images ? { images } : {}) });
            } else if (kind === 'CommandExecution') step(o, stepLabel('Bash', { command: Array.isArray(it.command) ? it.command[it.command.length - 1] : it.command }, cwd));
            else if (/Patch|FileChange/.test(kind)) step(o, 'Edited a file');
            else if (/Search/.test(kind)) step(o, 'Searched the web');
            else if (/Tool/.test(kind)) step(o, 'Used a tool');
          }
        } else if (o.type === 'response_item' && p.type === 'message' && p.role === 'assistant' && p.phase !== 'commentary') {
          const text = (Array.isArray(p.content) ? p.content : []).map((c: any) => (c?.type === 'output_text' && typeof c.text === 'string' ? c.text.trim() : '')).filter(Boolean).join('\n\n');
          if (!text) return;
          const t = open(o);
          t.text = t.text ? `${t.text}\n\n${text}` : text;
        }
      } catch {
        /* a shape this version does not know: skip the line */
      }
    },
  };
}

const GEMINI_TOOLS: Record<string, string> = {
  run_shell_command: 'Bash', read_file: 'Read', read_many_files: 'Read', write_file: 'Write', replace: 'Edit', edit: 'Edit',
  glob: 'Glob', grep: 'Grep', search_file_content: 'Grep', list_directory: 'Glob',
};

/** Reads a Gemini CLI chat file (<gemini home>/.gemini/tmp/<project>/chats/session-*.jsonl). One record a line; a record
 *  whose id is known replaces the earlier one, and {"$rewindTo": id} drops that message and all after it. The answers
 *  between two of his messages are one turn of the coach. Call `done()` after a batch of lines: it rebuilds `items`.
 *  The shapes are read from the code of Gemini CLI 0.73.0 and from older chat files; not run against a live session.
 *  `cwd`: the folder it runs in (the file does not say). */
export function geminiReader(cwd = '') {
  const items: ChatItem[] = [];
  let records: any[] = [];
  const textOf = (c: any): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(textOf).join('') : typeof c?.text === 'string' ? c.text : '');
  return {
    items,
    busy: () => items.length > 0 && items[items.length - 1].role === 'you', // it writes an answer only when the answer is whole
    line(o: any): void {
      try {
        if (!o || typeof o !== 'object') return;
        if (typeof o.$rewindTo === 'string') {
          const i = records.findIndex((r) => r.id === o.$rewindTo);
          records = i === -1 ? [] : records.slice(0, i);
        } else if (typeof o.id === 'string' && (o.type === 'user' || o.type === 'gemini')) {
          const i = records.findIndex((r) => r.id === o.id);
          if (i === -1) records.push(o);
          else records[i] = o;
        }
      } catch {
        /* skip the line */
      }
    },
    done(): void {
      items.length = 0;
      let turn: ChatItem | null = null;
      for (const r of records) {
        try {
          if (r.type === 'user') {
            const { text, kind } = cleanUser(textOf(r.displayContent ?? r.content));
            if (!text && !kind) continue;
            if (turn) turn.done = true;
            turn = null;
            items.push({ id: r.id, role: 'you', at: String(r.timestamp ?? ''), text, ...(kind ? { kind } : {}) });
            continue;
          }
          if (!turn) {
            turn = { id: r.id, role: 'coach', at: String(r.timestamp ?? ''), text: '', steps: [] };
            items.push(turn);
          }
          for (const tc of Array.isArray(r.toolCalls) ? r.toolCalls : []) {
            const file = tc?.args?.file_path ?? tc?.args?.absolute_path ?? tc?.args?.path;
            const label = stepLabel(GEMINI_TOOLS[String(tc?.name)] ?? '', { command: tc?.args?.command, file_path: typeof file === 'string' ? path.resolve(cwd, file) : undefined }, cwd);
            if (turn.steps![turn.steps!.length - 1] !== label) turn.steps!.push(label);
            turn.text = '';
          }
          const said = textOf(r.content).trim();
          if (said) turn.text = said;
        } catch {
          /* skip the record */
        }
      }
      if (turn && items[items.length - 1] === turn && turn.text) turn.done = true;
    },
  };
}

const OPENCODE_TOOLS: Record<string, string> = { shell: 'Bash', read: 'Read', edit: 'Edit', write: 'Write', patch: 'Edit', glob: 'Glob', grep: 'Grep', skill: 'Skill' };
/** One tool call of OpenCode, as the step the chat shows. */
export const openCodeStep = (tool: string, input: any, cwd: string): string =>
  stepLabel(OPENCODE_TOOLS[tool] ?? '', { command: input?.command, file_path: typeof input?.path === 'string' ? path.resolve(cwd, input.path) : undefined }, cwd);

/** Reads the record server/opencode.ts keeps of the coach's conversation on OpenCode (shared/opencode.ts). */
export function openCodeReader() {
  const items: ChatItem[] = [];
  let turn: ChatItem | null = null;
  let before = ''; // what it said before its last call: the answer of a model that ends on one
  const close = (ms?: number) => {
    if (turn) Object.assign(turn, { done: true }, ms ? { ms } : {});
    turn = null;
    before = '';
  };
  return {
    items,
    /** Never throws: a line it does not know is skipped. */
    line(o: any): void {
      if (!o || typeof o !== 'object') return;
      const at = String(o.at ?? '');
      const id = `oc-${items.length}`;
      if (o.t === 'you') {
        close();
        const { text, kind } = cleanUser(String(o.text ?? ''));
        items.push({ id, role: 'you', at, text, ...(kind ? { kind } : {}) });
      } else if (o.t === 'note') {
        close();
        items.push({ id, role: 'note', at, text: String(o.text ?? ''), ...(o.unanswered && { unanswered: true }) });
      } else if (o.t === 'step' || o.t === 'said') {
        if (!turn) items.push((turn = { id, role: 'coach', at, text: '', steps: [] }));
        if (o.t === 'said') turn.text = turn.text ? `${turn.text}\n\n${o.text}` : String(o.text);
        else {
          before = turn.text || before;
          turn.text = ''; // said before it: a note to itself
          if (o.label && turn.steps![turn.steps!.length - 1] !== o.label) turn.steps!.push(String(o.label));
        }
      } else if (o.t === 'end') {
        if (turn && !turn.text) turn.text = before;
        close(Number(o.ms) || undefined);
      }
    },
  };
}

const ANTIGRAVITY_TOOLS: Record<string, string> = {
  run_command: 'Bash', view_file: 'Read', write_to_file: 'Write', replace_file_content: 'Edit', multi_replace_file_content: 'Edit',
  list_dir: 'Glob', find_by_name: 'Glob', grep_search: 'Grep',
};

/** Reads an Antigravity CLI conversation (<home>/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl): one
 *  step a line, written when the step is over, so the lines are not in order and `step_index` is. Call `done()` after a batch of
 *  lines: it rebuilds `items`. The shapes are those of a real conversation of July 2026 (its file edits were not in it: their
 *  names come from the program); version 1.6.1 still names them all, and no conversation of that version has been read.
 *  `cwd`: the folder it runs in. */
export function antigravityReader(cwd = '') {
  const items: ChatItem[] = [];
  const steps: any[] = [];
  let busy = false;
  return {
    items,
    busy: () => busy,
    line(o: any): void {
      if (o && typeof o === 'object' && Number.isInteger(o.step_index)) steps.push(o);
    },
    done(): void {
      items.length = 0;
      busy = false;
      let turn: ChatItem | null = null;
      for (const s of steps.sort((a, b) => a.step_index - b.step_index)) {
        const at = String(s.created_at ?? '');
        const content = typeof s.content === 'string' ? s.content : '';
        if (s.type === 'USER_INPUT') {
          const { text, kind } = cleanUser(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)?.[1] ?? content);
          if (!text && !kind) continue;
          if (turn) turn.done = true;
          turn = null;
          busy = true;
          items.push({ id: `you-${s.step_index}`, role: 'you', at, text, ...(kind ? { kind } : {}) });
        } else if (s.type === 'CHECKPOINT') {
          items.push({ id: `note-${s.step_index}`, role: 'note', at, text: 'The coach summarised the chat above to make room.' });
        } else if (s.type === 'ASK_QUESTION') {
          if (turn) delete turn.ask; // he has answered it
        } else if (s.type === 'PLANNER_RESPONSE') {
          if (!turn) items.push((turn = { id: `coach-${s.step_index}`, role: 'coach', at, text: '', steps: [] }));
          const calls: any[] = Array.isArray(s.tool_calls) ? s.tool_calls : [];
          for (const c of calls) {
            const file = c?.args?.AbsolutePath ?? c?.args?.TargetFile;
            const label = stepLabel(ANTIGRAVITY_TOOLS[String(c?.name)] ?? '', { command: c?.args?.CommandLine, file_path: typeof file === 'string' ? path.resolve(cwd, file) : undefined }, cwd);
            if (turn.steps![turn.steps!.length - 1] !== label) turn.steps!.push(label);
            if (c?.name === 'ask_question') turn.ask = true;
          }
          busy = calls.length > 0;
          turn.text = busy ? '' : content.trim(); // said before a tool call: a note to itself
          turn.done = !busy;
        }
      }
    },
  };
}

/** A reader of one agent's conversation file. */
export type Reader = { items: ChatItem[]; line(o: any): void; busy?(): boolean; done?(): void };
export const READERS: Partial<Record<string, (cwd?: string) => Reader>> = { claude: claudeReader, codex: codexReader, gemini: geminiReader, opencode: openCodeReader, antigravity: antigravityReader };
