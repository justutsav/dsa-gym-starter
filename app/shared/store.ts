// Paths, config, and the plain-file data store shared by the server and the gym CLI.
import fs from 'node:fs';
import path from 'node:path';

export const APP_DIR = path.resolve(__dirname, '..', '..');
export const GYM_DIR = path.resolve(process.env.GYM_DIR || path.join(APP_DIR, '..', 'gym'));

export const P = {
  config: () => path.join(GYM_DIR, 'config.json'),
  learnings: () => path.join(GYM_DIR, 'learnings.md'),
  notes: () => path.join(GYM_DIR, 'notes'),
  advice: () => path.join(GYM_DIR, 'advice'),
  visuals: () => path.join(GYM_DIR, 'visuals'),
  chats: (...p: string[]) => path.join(GYM_DIR, 'chats', ...p),
  problems: () => path.join(GYM_DIR, 'problems'),
  problem: (id: string) => path.join(GYM_DIR, 'problems', id),
  workspace: (id: string, lang: Lang = 'cpp') => path.join(GYM_DIR, 'workspace', id, SOURCE[lang]),
  data: (...p: string[]) => path.join(GYM_DIR, 'data', ...p),
  scratch: (...p: string[]) => path.join(GYM_DIR, 'code', ...p),
};

// ---- types -----------------------------------------------------------------

export type Lang = 'cpp' | 'java';
export const SOURCE: Record<Lang, string> = { cpp: 'main.cpp', java: 'Main.java' };
export const asLang = (x: unknown): Lang => (x === 'java' ? 'java' : 'cpp');

export type Verdict = 'AC' | 'WA' | 'TLE' | 'RE' | 'CE';

export interface Meta {
  id: string;
  title: string;
  topics: string[];
  level: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  checker: 'tokens' | 'lines' | 'leetcode'; // leetcode: LeetCode's answer format (shared/leetcode.ts lcMatch)
  targets: string[];
  why: string;
  createdAt: string;
  status: 'draft' | 'ready' | 'archived';
  source?: Source; // a problem imported from LeetCode (shared/leetcode.ts)
  origin?: Origin; // a problem sent by Competitive Companion (shared/companion.ts): the page's samples only, never scored
  set?: string; // a weekly set's problem: the week's key (shared/weekly.ts); listed under Weekly, never in Problems
}
/** Where a problem sent by the browser extension lives: the site's name, its page, and the contest or set it is in. */
export interface Origin { site: string; url: string; group: string }
/** LeetCode's metaData for a problem: the function his class Solution must have. */
export interface LcFn { name: string; params: { name: string; type: string }[]; return: { type: string }; output?: { paramindex: number }; systemdesign?: boolean; classname?: string }
export interface Source {
  platform: 'leetcode'; num: string; slug: string; difficulty: string; url: string;
  questionId?: string; fn?: LcFn; anyOrder?: boolean; // absent on problems imported before Run on this laptop existed
}

export interface Submission {
  n: number;
  ts: string;
  problem: string;
  verdict: Verdict;
  passed: number;
  total: number;
  firstFail: string | null;
  warnings: number;
  maxTimeMs: number;
  code: string;
  secondsSinceOpen: number;
}

export type GymEvent =
  | { ts: string; type: 'opened'; problem: string }
  | { ts: string; type: 'hint'; problem: string; level: number }
  | { ts: string; type: 'reveal'; problem: string; submission: number }
  | { ts: string; type: 'solution-viewed'; problem: string }
  | { ts: string; type: 'review'; submission: number; note: string };

export interface Mistake {
  ts: string;
  problem: string | null;
  submission: number | null;
  tag: string;
  kind: 'bug' | 'concept' | 'style';
  note: string;
}

export interface Taxonomy {
  topicGroups: { group: string; topics: string[] }[];
  mistakeTags: { tag: string; meaning: string }[];
}

export interface RunSummary {
  ts: string;
  compiled: boolean;
  warnings: string[];
  errors?: string[];
  samples: { name: string; pass: boolean; status: string; got: string }[];
}

export interface State {
  currentProblem: string | null;
  codePath: string | null;
  openedAt: string | null; // first opened, ever
  shownAt?: string; // when it came on screen this time: a plan newer than this one wins at launch
  lastRun: RunSummary | null;
  lastSubmission: number | null;
  scratch?: string | null; // the file open in the Code view while that view is on screen (shared/scratch.ts)
}

export interface CoachState {
  busy: boolean;
  ts: string;
  seenSubmission: number;
  seenRunTs: string | null;
  seenProblem: string | null;
  transcript?: string; // where the agent keeps this conversation, as its hooks say (the chat view reads it: server/chat.ts)
}

export type AgentId = 'antigravity' | 'opencode' | 'claude' | 'codex' | 'gemini' | 'other';

export interface Config {
  port: number;
  limits: { timeLimitMs: number; memoryLimitMb: number; outputLimitBytes: number };
  scoring: {
    wrongPenalty: number;
    hintPenalty: number[]; // index = highest hint level used (0..3)
    revealPenalty: number;
    minScore: number;
    halfLifeDays: number;
    masteryScale: number;
    staleDays: number;
  };
  coachReviews: boolean;
  weeklySet: boolean; // from Friday 18:00 the coach makes the week's revision set (shared/weekly.ts)
  companion: boolean; // take the problems the Competitive Companion browser extension sends (server/companion.ts)
  greetOnLaunch: boolean;
  rememberChats: boolean;
  useApiKeyFromEnv: boolean;
  coachCommand: string;
  coachArgs: string[];
  tabArgs: string[]; // before the session flags of a Claude tab (server/tabs.ts); tests put the stub here
  model: string | null;
  paths: { node: string | null; gpp: string | null; claude: string | null };
  platforms: Record<string, string>; // his handle on each outside platform (shared/outside.ts); one with no handle is not read
  setupDone: boolean; // the first-run screen has been answered (shared/setup.ts)
  profile: { name: string };
  language: Lang; // what he codes in (the first-run screen): a problem with no code of his yet opens in it
  agent: AgentId; // which CLI runs in the coach dock (shared/agent.ts)
  agentCommand: string; // agent 'other': a command line, split into argv and run without a shell
  opencodeModel: string; // agent 'opencode': a model of a provider he connected there ("anthropic/..."), '' = its free ones (shared/opencode.ts)
  openrouterModel: string; // with a saved API key (shared/openrouter.ts): OpenRouter's model slug or one of CLAUDE_MODELS, '' = the agent's default
  keyOn: boolean; // false: the saved API key is kept but not used, the agents run on his own login
  coachEffort: string; // with a saved Claude key: one of EFFORTS (shared/openrouter.ts), '' = Claude Code's default
}

export const DEFAULT_CONFIG: Config = {
  port: 4517,
  limits: { timeLimitMs: 1000, memoryLimitMb: 256, outputLimitBytes: 1024 * 1024 },
  scoring: {
    wrongPenalty: 10,
    hintPenalty: [0, 5, 15, 30],
    revealPenalty: 5,
    minScore: 30,
    halfLifeDays: 60,
    masteryScale: 8,
    staleDays: 21,
  },
  coachReviews: true,
  weeklySet: true,
  companion: true,
  greetOnLaunch: true,
  rememberChats: true, // the coach starts by continuing today's conversation, if there is one (server/coach.ts)
  useApiKeyFromEnv: false,
  coachCommand: 'claude',
  // The owner's decision (2026-11-20): the coach must not load his global hooks, skills or CLAUDE.md.
  // --strict-mcp-config and --no-chrome also keep out his account's claude.ai connectors, plugin MCP
  // servers and Claude in Chrome (checked with /mcp on Claude Code 2.1.329: 8 servers before, 1 after).
  // The owner (2026-12-08): the coach always starts in auto mode, a resumed chat too (checked on 2.1.337: "auto mode on").
  coachArgs: ['--setting-sources', 'project,local', '--permission-mode', 'auto', '--strict-mcp-config', '--no-chrome', '--tools', 'Bash,Read,Edit,Write,Skill'], // all the coach has ever used (10 chats, 2026-12-20): every other tool is paid for in every chat
  // Claude tabs (owner, 2026-11-29) are his own Claude Code: his global settings, hooks and skills, no coach limits.
  tabArgs: [],
  model: null,
  paths: { node: null, gpp: null, claude: null },
  platforms: {},
  setupDone: false,
  profile: { name: '' },
  language: 'cpp',
  agent: 'claude', // what a config.json from before this setting means; a new gym starts on NEW_GYM_AGENT
  agentCommand: '',
  opencodeModel: '',
  openrouterModel: '',
  keyOn: true,
  coachEffort: '',
};

/** Free with a personal Google account; Gemini CLI stopped serving those on 2026-06-18 (the owner, 2026-12-15:
 *  "whichever is better make that default for new users"). */
export const NEW_GYM_AGENT: AgentId = 'antigravity';

// ---- file helpers ----------------------------------------------------------

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (e: any) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`${file}: ${e.message}`);
  }
}

/** Atomic write: a reader never sees a half-written file. */
export function writeFileAtomic(file: string, text: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export function writeJson(file: string, value: unknown): void {
  writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n');
}

/** One change at a time, across processes: for a file that the app's server and a `gym` command both read, change and write. */
export function withLock<T>(file: string, run: () => T): T {
  const lock = `${file}.lock`; // an empty folder: making one is atomic, and git never commits it
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e: any) {
      if (e.code !== 'EEXIST') throw e;
    }
    // shortcut: such a change takes milliseconds, so a lock 5 s old was left by a process that died; nothing slow may run under one
    if (Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 5000) fs.rmSync(lock, { recursive: true, force: true });
    else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  try {
    return run();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

export function readJsonl<T>(file: string): T[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e: any) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
}

export function appendJsonl(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(value) + '\n');
}

/** ISO 8601 with the local UTC offset, e.g. 2026-11-21T09:10:00+05:30. */
export function isoLocal(d: Date = new Date()): string {
  const off = -d.getTimezoneOffset();
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${off >= 0 ? '+' : '-'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
}

/** Local calendar day (YYYY-MM-DD) of a timestamp. */
export function localDay(ts: string | Date): string {
  return isoLocal(typeof ts === 'string' ? new Date(ts) : ts).slice(0, 10);
}

// ---- data access -----------------------------------------------------------

export function loadConfig(): Config {
  const c = readJson<Partial<Config>>(P.config(), {});
  return {
    ...DEFAULT_CONFIG,
    ...c,
    limits: { ...DEFAULT_CONFIG.limits, ...c.limits },
    scoring: { ...DEFAULT_CONFIG.scoring, ...c.scoring },
    paths: { ...DEFAULT_CONFIG.paths, ...c.paths },
    profile: { ...DEFAULT_CONFIG.profile, ...c.profile },
  };
}

export const loadTaxonomy = () =>
  readJson<Taxonomy>(P.data('taxonomy.json'), { topicGroups: [], mistakeTags: [] });
export const allTopics = (t: Taxonomy) => t.topicGroups.flatMap((g) => g.topics);

export const loadSubmissions = () => readJsonl<Submission>(P.data('submissions.jsonl'));
export const loadEvents = () => readJsonl<GymEvent>(P.data('events.jsonl'));
export const loadMistakes = () => readJsonl<Mistake>(P.data('mistakes.jsonl'));
export const logEvent = (e: GymEvent) => appendJsonl(P.data('events.jsonl'), e);

const EMPTY_STATE: State = {
  currentProblem: null,
  codePath: null,
  openedAt: null,
  lastRun: null,
  lastSubmission: null,
};
export const loadState = () => ({ ...EMPTY_STATE, ...readJson<Partial<State>>(P.data('state.json'), {}) });
export const saveState = (s: State) => writeJson(P.data('state.json'), s);

const EMPTY_COACH: CoachState = { busy: false, ts: '', seenSubmission: 0, seenRunTs: null, seenProblem: null };
export const loadCoachState = () => ({
  ...EMPTY_COACH,
  ...readJson<Partial<CoachState>>(P.data('coach.json'), {}),
});
export const saveCoachState = (s: CoachState) => writeJson(P.data('coach.json'), s);

export const PROBLEM_ID = /^p\d{4}-[a-z0-9]+(-[a-z0-9]+)*$/;

export function loadMeta(id: string): Meta {
  if (!PROBLEM_ID.test(id)) throw new Error(`bad problem id: ${id}`);
  const file = path.join(P.problem(id), 'meta.json');
  if (!fs.existsSync(file)) throw new Error(`no such problem: ${id}`);
  return readJson<Meta>(file, null as never);
}

/** Every problem with a readable meta.json, in id order. Drafts included: callers filter. */
export function listProblems(): Meta[] {
  let ids: string[];
  try {
    ids = fs.readdirSync(P.problems());
  } catch {
    return [];
  }
  const out: Meta[] = [];
  for (const id of ids.filter((x) => PROBLEM_ID.test(x)).sort()) {
    try {
      out.push(loadMeta(id));
    } catch {
      // a half-written draft must not break the app
    }
  }
  return out;
}

export interface TestCase {
  name: string;
  sample: boolean;
  inFile: string;
  outFile: string;
}

/** Tests in judging order: samples first, then by file name (01-…, 02-…). */
export function listTests(id: string): TestCase[] {
  const dir = path.join(P.problem(id), 'tests');
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return files
    .filter((f) => f.endsWith('.in'))
    .map((f) => f.slice(0, -3))
    .map((name) => ({
      name,
      sample: name.startsWith('sample-'),
      inFile: path.join(dir, `${name}.in`),
      outFile: path.join(dir, `${name}.out`),
    }))
    .sort((a, b) => Number(b.sample) - Number(a.sample) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

export const STARTER_CODE = `#include <bits/stdc++.h>
using namespace std;

int main() {

    return 0;
}
`;

export const JAVA_STARTER_CODE = `import java.util.*;
import java.io.*;

public class Main {
    public static void main(String[] args) throws IOException {

    }
}
`;

const JAVA_SCALAR: Record<string, string> = { integer: 'int', long: 'long', double: 'double', boolean: 'boolean', string: 'String', character: 'char' };
const JAVA_BOX: Record<string, string> = { int: 'Integer', long: 'Long', double: 'Double', boolean: 'Boolean', char: 'Character' };
/** LeetCode's type name -> Java type. A class of LeetCode's own (TreeNode) keeps its name. */
export function javaType(t: string): string {
  if (t.endsWith('[]')) return `${javaType(t.slice(0, -2))}[]`;
  const list = /^list<(.+)>$/.exec(t);
  if (!list) return JAVA_SCALAR[t] ?? t;
  const inner = javaType(list[1]);
  return `List<${JAVA_BOX[inner] ?? inner}>`;
}

/** LeetCode's Java template, rebuilt from the function's details: problems imported before their starters were kept have none. */
function javaStarter({ fn, slug }: Source): string {
  if (!fn || fn.classname || fn.systemdesign) return `// LeetCode's Java template is not here yet: ask the coach to run  gym add-leetcode ${slug}\nclass ${fn?.classname ?? 'Solution'} {\n\n}\n`;
  return `class Solution {\n    public ${javaType(fn.return.type)} ${fn.name}(${fn.params.map((p) => `${javaType(p.type)} ${p.name}`).join(', ')}) {\n\n    }\n}\n`;
}

/** A LeetCode problem's own template, kept beside its statement until he types (shared/leetcode.ts writes it). */
export const starterFile = (id: string, lang: Lang) => path.join(P.problem(id), `starter.${lang}`);
/** A fix-the-bug problem of a weekly set. Its mark is the coach's record of the planted bug, not a starter: every LeetCode
 *  problem has one of those too. build-problem asks for both. */
export const plantedBug = (id: string) => fs.existsSync(path.join(P.problem(id), 'ref', 'bug.md'));

/** Is the program with the planted bug still what his editor holds? He may have cleared it and written his own: then fewer
 *  than half of its lines are left (lines like "}" and "int t;" are in every program and do not count). */
export function holdsPlanted(id: string, lang: Lang): boolean {
  if (!plantedBug(id) || !fs.existsSync(starterFile(id, lang))) return false;
  const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter((l) => l.length > 12);
  const given = lines(fs.readFileSync(starterFile(id, lang), 'utf8'));
  const his = new Set(lines(readCode(id, lang)));
  return given.filter((l) => his.has(l)).length * 2 >= given.length;
}

const mtime = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1;

/** The language he last saved code in for this problem; with no code yet, the one he said he codes in. */
export function codeLang(id: string): Lang {
  const cpp = mtime(P.workspace(id, 'cpp')), java = mtime(P.workspace(id, 'java'));
  if (cpp === java) return asLang(loadConfig().language);
  return java > cpp ? 'java' : 'cpp';
}

export function readCode(id: string, lang: Lang = codeLang(id)): string {
  for (const f of [P.workspace(id, lang), starterFile(id, lang)]) if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  if (lang === 'cpp') return STARTER_CODE;
  const { source } = loadMeta(id);
  return source ? javaStarter(source) : JAVA_STARTER_CODE;
}
