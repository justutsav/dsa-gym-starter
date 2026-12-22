// The coach's chat memory (owner, 2026-12-10: "store the chats on daily basis in a folder and then weekly compress
// them ... don't store the images"). `gym/chats/<day>.md` holds a day's exchanges as plain text: his message as the
// UserPromptSubmit hook gets it, then the coach's last message as the Stop hook gets it. `gym/chats/weeks/<week>.md`
// is the summary of a finished week (server/coach.ts writes it). `gym recall` reads both, so a new conversation
// never has to load an old one. Nothing here parses Claude Code's own transcripts.
import fs from 'node:fs';
import path from 'node:path';
import { P, isoLocal, localDay, readJson, writeJson } from './store';

export interface Exchange { day: string; time: string; problem: string; q: string; a: string }

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.md$/;
const WEEK_FILE = /^(\d{4}-W\d{2})\.md$/;
const HEAD = /^## (\d\d:\d\d)(?: (\S+))?$/; // one exchange: the time, then the problem on his screen (if any)

const names = (dir: string, re: RegExp): string[] => {
  try {
    return fs.readdirSync(dir).map((f) => re.exec(f)?.[1]).filter((x): x is string => !!x).sort();
  } catch {
    return [];
  }
};
/** The days that have a log, oldest first. */
export const chatDays = () => names(P.chats(), DAY_FILE);
/** The weeks that have a summary, oldest first. */
export const chatWeeks = () => names(P.chats('weeks'), WEEK_FILE);

/** Text as it is stored: no image markers, no trailing blanks, no runs of empty lines, and a limit on its length. */
function tidy(text: string, max: number): string {
  const t = text.replace(/\r\n?/g, '\n').replace(/\[Image #\d+\]/g, '[image]').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > max ? `${t.slice(0, max)} [cut: ${t.length - max} more characters]` : t;
}

function append(day: string, text: string) {
  const file = P.chats(`${day}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, `# ${day}\n`);
  fs.appendFileSync(file, text);
}

/** His message starts an exchange. Each of its lines is quoted, so that it can never be taken for the answer. */
export function logQuestion(prompt: string, problem: string | null, now: Date = new Date()): void {
  const q = tidy(prompt, 3000);
  if (!q) return;
  const ts = isoLocal(now);
  append(ts.slice(0, 10), `\n## ${ts.slice(11, 16)}${problem ? ` ${problem}` : ''}\n${q.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')}\n`);
}

/** The coach's last message of a turn goes under the newest exchange: a turn that ends after midnight stays with its question. */
export function logAnswer(text: string, now: Date = new Date()): void {
  const a = tidy(text, 6000).replace(/^(?=## \d\d:\d\d)/gm, ' '); // a line of the answer must not read as the next exchange's heading
  if (!a) return;
  const days = chatDays();
  if (days.length) return append(days[days.length - 1], `\n${a}\n`);
  const ts = isoLocal(now);
  append(ts.slice(0, 10), `\n## ${ts.slice(11, 16)}\n\n${a}\n`);
}

/** A day's exchanges, in the order they happened. */
export function readDay(day: string): Exchange[] {
  let text: string;
  try {
    text = fs.readFileSync(P.chats(`${day}.md`), 'utf8');
  } catch {
    return [];
  }
  const out: Exchange[] = [];
  let cur: Exchange | null = null;
  let asking = false;
  for (const line of text.split('\n')) {
    const m = HEAD.exec(line);
    if (m) {
      cur = { day, time: m[1], problem: m[2] ?? '', q: '', a: '' };
      out.push(cur);
      asking = true;
    } else if (cur && asking && line.startsWith('>')) cur.q += `${line.replace(/^> ?/, '')}\n`;
    else if (cur) {
      asking = false;
      cur.a += `${line}\n`;
    }
  }
  for (const e of out) {
    e.q = e.q.trim();
    e.a = e.a.trim();
  }
  return out;
}

// ---- one chat of the day, whatever runs it (owner, 2026-12-19: "if the user switches the underneath model then also they should
// have that chat stored") ----

/** Where the chat on show begins in its day's log (`since`) and where the agent's own conversation does (`n`), counted in
 *  exchanges. Between the two stands what he said to another agent, or before an agent that keeps nothing was started again. */
export interface ChatMark { day: string; at: number; since: number; n: number; agent: string; from?: string }
export const chatMark = (): ChatMark | null => readJson<{ chat?: ChatMark }>(P.data('app.json'), {}).chat ?? null;
/** `agent` begins a conversation. `keep`: his chat of today goes on in it; false: a Restart by his hand, which is an empty chat.
 *  `ran`: the agent until now, where the caller knows (the mark of an older build does not say). */
export function markChat(agent: string, keep: boolean, ran = ''): void {
  const day = localDay(new Date());
  const n = readDay(day).length;
  const last = chatMark();
  const was = keep && last?.day === day ? last : null;
  const before = ran || last?.agent || agent;
  const from = !keep ? undefined : before !== agent ? before : was?.n === n ? was.from : undefined;
  writeJson(P.data('app.json'), { ...readJson<object>(P.data('app.json'), {}), chat: { day, at: Date.now(), since: keep ? was?.since ?? 0 : n, n, agent, ...(from && { from }) } });
}
/** What the chat on show held before the agent's own conversation. */
export const chatBefore = (m: ChatMark | null = chatMark()): Exchange[] => (m ? readDay(m.day).slice(m.since, m.n) : []);
/** For `gym context`: how the chat ended, until the new agent has answered once. */
export function chatBeforeLines(today: string = localDay(new Date())): string[] {
  const m = chatMark();
  const before = m?.day === today ? chatBefore(m) : [];
  if (!m || !before.length || readDay(m.day).slice(m.n).some((e) => e.a)) return [];
  const flat = (s: string, max: number) => clip(s.replace(/\s+/g, ' '), max);
  return [
    `[gym] For him this chat goes on: ${before.length} exchange(s) of today stand above it${m.from ? ', with another coach program' : ''}. You have none of them: the whole of it is chats/${m.day}.md. It ended like this:`,
    ...before.slice(-3).flatMap((e) => [`[gym]   ${e.time} he: ${flat(e.q, 300)}`, ...(e.a ? [`[gym]   the coach: ${flat(e.a, 900)}`] : [])]),
  ];
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)} [...]` : s);
const weekPath = (week: string) => `chats/weeks/${week}.md`;
const readWeek = (week: string) => {
  try {
    return fs.readFileSync(P.chats('weeks', `${week}.md`), 'utf8');
  } catch {
    return '';
  }
};

/** `gym recall <words>`: the exchanges that have every word, newest first, within `cap` characters. */
export function recall(words: string[], cap = 6000): string {
  const need = words.map((w) => w.toLowerCase());
  const has = (s: string) => {
    const t = s.toLowerCase();
    return need.every((w) => t.includes(w));
  };
  const shown: string[] = [];
  let size = 0;
  let hits = 0;
  for (const day of chatDays().reverse()) {
    for (const e of readDay(day).reverse()) {
      if (!has(`${e.problem}\n${e.q}\n${e.a}`)) continue;
      hits++;
      const block = `## ${e.day} ${e.time}${e.problem ? ` ${e.problem}` : ''}\n${clip(e.q, 400).split('\n').map((l) => `> ${l}`).join('\n')}\n${clip(e.a, 900)}\n`;
      if (size + block.length > cap && shown.length) continue; // counted, not shown
      shown.push(block);
      size += block.length;
    }
  }
  const weeks = chatWeeks().filter((w) => has(readWeek(w)));
  const asked = `"${words.join(' ')}"`;
  if (!hits && !weeks.length) return `Nothing in chats/ has ${asked}. Try fewer or other words: a problem id, a topic, a word he used. \`gym recall\` with no words lists what is stored.`;
  const lines = [hits ? `${hits} exchange(s) with ${asked}, newest first.` : `No exchange has ${asked}.`];
  if (hits > shown.length) lines[0] += ` ${hits - shown.length} older one(s) not shown: add a word to narrow it.`;
  if (weeks.length) lines.push(`Week summaries that have it: ${weeks.map(weekPath).join(', ')}`);
  return [...lines, '', ...shown].join('\n').trimEnd();
}

/** `gym recall` with no words: what is stored, cheapest to read first, and what he asked on the last day before today
 *  (enough for "what did I do last time" without opening that day's file). */
export function chatIndex(today: string = localDay(new Date())): string {
  const days = chatDays();
  const weeks = chatWeeks();
  if (!days.length && !weeks.length) return 'No earlier chats are stored yet (chats/ is empty).';
  const lines: string[] = [];
  if (weeks.length) lines.push(`Week summaries (read the one that covers the time): ${weeks.map(weekPath).join(', ')}`);
  const loose = days.filter((d) => !weeks.includes(isoWeek(d)));
  if (loose.length) lines.push(`Days with no summary yet: ${loose.map((d) => `chats/${d}.md (${readDay(d).length})`).join(', ')}`);
  if (days.length > loose.length) lines.push(`Older days: ${days.length - loose.length} file(s), chats/${days[0]}.md onwards, one per day he chatted.`);
  const last = days.filter((d) => d < today).pop();
  if (last) {
    const asked = readDay(last).map((e) => `${e.time} ${clip(e.q.replace(/\s+/g, ' '), 70)}`);
    while (asked.join(' | ').length > 1600) asked.shift(); // the end of the day says most about where he stopped
    lines.push(`Last day before today, chats/${last}.md, his messages: ${asked.join(' | ')}`);
  }
  lines.push('Search every day: gym recall <words>');
  return lines.join('\n');
}

/** The ISO week of a day, like 2026-W49 (weeks start on Monday; week 1 holds 4 January). */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3); // the Thursday of that week decides its year
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** The weeks that are over, have a log and have no summary yet, oldest first. */
export function weeksToSummarize(today: string = localDay(new Date())): string[] {
  const done = new Set(chatWeeks());
  const now = isoWeek(today);
  return [...new Set(chatDays().map(isoWeek))].filter((w) => w < now && !done.has(w));
}

/** A week's logs as one text, for the summary. Each exchange carries its date there: with the time alone, a summary
 *  of a long day put its notes under the day before (measured 2026-12-11, one of two runs). */
export function weekText(week: string): string {
  return chatDays().filter((d) => isoWeek(d) === week)
    .map((d) => fs.readFileSync(P.chats(`${d}.md`), 'utf8').trim().replace(/^## (?=\d\d:\d\d(?: \S+)?$)/gm, `## ${d} `))
    .join('\n\n');
}

export function writeWeek(week: string, summary: string): void {
  const file = P.chats('weeks', `${week}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${summary.trim()}\n`);
}
