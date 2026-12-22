// DSA Gym server: HTTP API + static client + WebSocket, bound to 127.0.0.1 only.
import { spawn } from 'node:child_process';
import { cleanJudge } from '../shared/cleanup';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer, WebSocket } from 'ws';
import { backupCommit } from '../launcher/backup';
import { buildSeedProblems, initGym } from '../launcher/init';
import {
  findSubmission, firstOpened, giveUp, hasApproach, hintLevel, isSolved, loadDetail, openProblem, readApproach, readSolution, revealFailingTest,
  runSamples, saveCode, solutionViewed, submit,
} from '../shared/actions';
import { buildId } from '../shared/build';
import { JudgeResult, compile } from '../shared/judge';
import { DebugAction, debugEval, debugFrame, debugPause, debugStart, debugStep, debugStop } from '../shared/debug';
import { openInBrowser } from '../shared/browsers';
import { lcCompileText, lcProgram, loginStatus, notBuilt, unsupported } from '../shared/leetcode';
import { parseLearnings } from '../shared/learnings';
import { loadContests, syncContests } from '../shared/contests';
import { syncOutside } from '../shared/outside';
import { phoneFiles, startUpdateChecks, updateBusy, updateRoutes } from '../shared/updates';
import { NoteConflict, checkDoc, parseNotes, deleteNotes, listNoteTopics, readNotes, writeNotes, addQuestion, readAllNotes, NOTE_IMAGE_MAX, noteImageFile, saveNoteImage } from '../shared/notes';
import { ADVICE_LOCK_MS, adviceStamp, adviceView, hideAdvice, listAdvice, restoreAdvice, setAdvicePinned } from '../shared/advice';
import { CardError } from '../shared/cardstate';
import { deleteVisual, listVisuals, setVisualPinned, undoVisual, visualsStamp } from '../shared/visuals';
import { planView } from '../shared/plan';
import { loadStats } from '../shared/stats';
import { walk } from '../shared/steps';
import { deleteScratch, listScratch, makeScratchFolder, readScratch, renameScratch, runScratch, saveScratch, showScratch } from '../shared/scratch';
import { followContests, tickWeek, viewWeek } from '../shared/week';
import { weekKey } from '../shared/weekly';
import { checkSetup, firstSessionText, reopenUnansweredSetup, saveCoachModel, saveKeyOn, saveSetup, setupInfo } from '../shared/setup';
import { CHAT_IMAGE_MAX, chatBusy, chatDropFile, chatImage, chatLog, chatPayload, chatStamp, chatText, pruneChatImages, saveChatImage, takesImages } from './chat';
import { coachEnv, goesOn } from './coach';
import { companionStatus, startCompanion } from './companion';
import { MAX_TABS, parseHandover, type TabsApi } from './tabs';
import { WeeklyRefused, weeklyMake, weeklyState, weeklyTick } from './weekly';
import {
  APP_DIR, GYM_DIR, P, localDay, listProblems, listTests, loadConfig, loadEvents, loadMeta, loadState,
  asLang, codeLang, holdsPlanted, loadSubmissions, loadTaxonomy, plantedBug, readCode, readJson, writeJson,
} from '../shared/store';

const config = loadConfig();
const PORT = Number(process.env.GYM_PORT) || config.port;
const CLIENT_DIR = path.join(APP_DIR, 'dist', 'client');
// A server that restarts itself after an update hands its token to the next one, so the open window stays
// logged in. Taken out of the environment at once: the coach's terminal must never inherit it.
const handedToken = /^[a-f0-9]{48}$/.test(process.env.GYM_TOKEN || '') ? process.env.GYM_TOKEN! : null;
delete process.env.GYM_TOKEN;
const TOKEN = handedToken ?? crypto.randomBytes(24).toString('hex');
const BUILD = buildId(); // the build this process runs
const NO_SYNC = process.env.GYM_NO_SYNC === '1'; // tests: this server never calls an outside platform
let staleCheck = { at: 0, stale: false };
/** True once the app on disk is a different build from the one this process loaded. */
function isStale(): boolean {
  if (Date.now() - staleCheck.at > 5000) staleCheck = { at: Date.now(), stale: buildId() !== BUILD };
  return staleCheck.stale;
}
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
const ORIGINS = HOSTS.map((h) => `http://${h}`);

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---- security (SPEC §9) ----------------------------------------------------

const safeEqual = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function cookieToken(req: http.IncomingMessage): string {
  const m = /(?:^|;\s*)gym_token=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : '';
}

/** Host, Origin and token checks shared by HTTP requests and the WebSocket upgrade. */
function checkRequest(req: http.IncomingMessage, needOrigin: boolean): string | null {
  if (!HOSTS.includes(req.headers.host || '')) return 'bad host';
  const origin = req.headers.origin;
  if (origin ? !ORIGINS.includes(origin) : needOrigin) return 'bad origin';
  if (!safeEqual(cookieToken(req), TOKEN)) return 'no token';
  return null;
}

// ---- helpers ---------------------------------------------------------------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.map': 'application/json',
};

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (d: Buffer) => {
      size += d.length;
      if (size > 2 * 1024 * 1024) {
        reject(new HttpError(413, 'body too large'));
        req.destroy();
      } else chunks.push(d);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'body is not JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** Breakpoint lines from the browser: whole numbers 1..100000, at most 200 of them. */
function debugLines(v: unknown): number[] {
  if (!Array.isArray(v) || v.length > 200 || !v.every((n) => Number.isInteger(n) && n >= 1 && n <= 100000)) throw new HttpError(400, 'breakpoints must be line numbers');
  return v;
}
function debugFrameNo(v: unknown): number {
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 10000) throw new HttpError(400, 'frame must be a frame number');
  return v as number;
}

function requireCode(body: any): string {
  if (typeof body.code !== 'string') throw new HttpError(400, 'code must be a string');
  if (body.code.length > 512 * 1024) throw new HttpError(413, 'code too large');
  return body.code;
}

function readyMeta(id: string) {
  let meta;
  try {
    meta = loadMeta(id);
  } catch (e: any) {
    throw new HttpError(404, e.message);
  }
  if (meta.status === 'draft') throw new HttpError(404, `${id} is a draft`);
  return meta;
}

/** What the browser may see of a judge result: hidden tests keep their names and data hidden. */
function publicResult(r: JudgeResult) {
  let hidden = 0;
  return {
    verdict: r.verdict,
    compiled: r.compiled,
    diagnostics: r.diagnostics,
    compileOutput: r.compileOutput,
    passed: r.passed,
    total: r.total,
    maxTimeMs: r.maxTimeMs,
    sanitizer: r.sanitizer,
    tests: r.tests.map((t) =>
      t.sample
        ? { name: t.name, sample: true, status: t.status, timeMs: t.timeMs, detail: t.detail, got: t.got, stderr: t.stderr, prints: t.prints }
        : { name: `hidden ${++hidden}`, sample: false, status: t.status, timeMs: t.timeMs, detail: t.detail },
    ),
  };
}

function reviewNotes(): Map<number, string> {
  const notes = new Map<number, string>();
  for (const e of loadEvents()) if (e.type === 'review') notes.set(e.submission, e.note);
  return notes;
}

function problemPayload(id: string) {
  const meta = readyMeta(id);
  const notes = reviewNotes();
  const revealed = new Set(loadEvents().filter((e) => e.type === 'reveal').map((e) => (e as any).submission));
  const solved = isSolved(id);
  const { targets, ...publicMeta } = meta;
  return {
    meta: solved ? meta : publicMeta, // targets stay hidden until he solves it
    statement: fs.readFileSync(path.join(P.problem(id), 'problem.md'), 'utf8'),
    samples: listTests(id)
      .filter((t) => t.sample)
      .map((t) => ({ name: t.name, input: fs.readFileSync(t.inFile, 'utf8'), output: fs.readFileSync(t.outFile, 'utf8') })),
    lang: codeLang(id),
    code: readCode(id),
    codes: { cpp: readCode(id, 'cpp'), java: readCode(id, 'java') },
    planted: { cpp: holdsPlanted(id, 'cpp'), java: holdsPlanted(id, 'java') },
    openedAt: firstOpened(id),
    solved,
    solutionViewed: solutionViewed(id),
    hasApproach: hasApproach(id),
    hintLevel: hintLevel(id),
    submissions: loadSubmissions()
      .filter((s) => s.problem === id)
      .map((s) => ({ ...s, firstFail: revealed.has(s.n) ? s.firstFail : null, hasFail: !!s.firstFail, note: notes.get(s.n) ?? null }))
      .reverse(),
  };
}

/** Reads the contest lists; what the week plan says of a contest goes along. */
const syncCalendar = () => syncContests().then((c) => { followContests(); return c; });

function boot() {
  const stats = loadStats();
  const why = new Map(listProblems().map((m) => [m.id, m.why]));
  return {
    problems: stats.problems.map((p) => ({ ...p, why: why.get(p.id) ?? '', bug: plantedBug(p.id) })),
    state: loadState(),
    plan: planView(stats.problems), // the coach's newest decision: what to do now
    taxonomy: loadTaxonomy(),
    settings: { coachReviews: loadConfig().coachReviews, weeklySet: loadConfig().weeklySet, scoring: loadConfig().scoring },
    week: viewWeek(new Date(), stats.problems), // the coach's seven days, the trail on top of Weekly
    weekly: weeklyState(new Date(), stats.problems), // this week's set: its key, due or why not (server/weekly.ts)
    setupDone: loadConfig().setupDone, // false: the window shows the first-run screen (client/src/shell/Setup.tsx)
    coach: coach.status(),
    tabs: tabs.list(),
    build: BUILD,
    stale: isStale(), // the window offers a restart
  };
}

// ---- coach (Phase 3 plugs in here) -----------------------------------------

export interface CoachApi {
  status(): { available: boolean; busy: boolean; running?: boolean; ready?: boolean; asks?: false | 'account' | 'setup'; draft?: boolean; pending?: string[]; reason?: string };
  attach(ws: WebSocket): void;
  onClientMessage(ws: WebSocket, msg: any): void;
  request(kind: string, text: string, files?: string[]): void;
  interrupt(): void;
  /** `keep`: his chat of today stays on show, also when the agent begins a new conversation (default: as `resume`). */
  restart(resume: boolean, keep?: boolean): void;
  onCoachStateFile(): void;
  /** An agent without hooks: its conversation file says whether a turn is running (server/chat.ts). */
  agentBusy(busy: boolean): void;
  stop(): void;
}
let coach: CoachApi = {
  status: () => ({ available: false, busy: false, reason: 'coach is disabled' }),
  attach() {},
  onClientMessage() {},
  request() {},
  interrupt() {},
  restart() {},
  onCoachStateFile() {},
  agentBusy() {},
  stop() {},
};
// Claude tabs beside the coach (server/tabs.ts). Taken out of the environment at once, as the token is.
const handedTabs = parseHandover(process.env.GYM_TABS);
delete process.env.GYM_TABS;
let tabs: TabsApi = {
  list: () => [],
  open: () => { throw new HttpError(503, 'Claude tabs need the embedded terminal'); },
  close() {},
  onClientMessage() {},
  allIdle: async () => true,
  handover: () => handedTabs, // never started: pass them on untouched
  stop() {},
};

// ---- API -------------------------------------------------------------------

type Handler = (m: RegExpExecArray, body: any) => unknown | Promise<unknown>;
const CHAT_IMAGES = 4; // images with one chat message
let chatSeq = 0;
let inFlight = 0; // API requests being answered (a Run or Submit can take seconds)
let lastActivity = Date.now(); // his last keystroke in the coach pane or change in the app
const chatDrafts = new Set<WebSocket>(); // windows whose chat box holds a message he has not sent
const card = <T>(run: () => T) => { // a card route's refusal becomes its HTTP status
  try {
    return run() ?? {};
  } catch (e) {
    throw e instanceof CardError ? new HttpError(e.status, e.message) : e;
  }
};
const routes: [string, RegExp, Handler][] = [
  ['GET', /^\/api\/boot$/, () => boot()],
  ['GET', /^\/api\/problem\/([^/]+)$/, (m) => problemPayload(m[1])],
  ['POST', /^\/api\/open\/([^/]+)$/, (m) => {
    readyMeta(m[1]);
    openProblem(m[1]);
    return problemPayload(m[1]);
  }],
  ['PUT', /^\/api\/code\/([^/]+)$/, (m, body) => {
    readyMeta(m[1]);
    saveCode(m[1], requireCode(body), asLang(body.lang));
    return { ok: true };
  }],
  ['POST', /^\/api\/run\/([^/]+)$/, async (m, body) => {
    readyMeta(m[1]);
    const custom = typeof body.customInput === 'string' ? body.customInput.slice(0, 1024 * 1024) : undefined;
    const r = await runSamples(m[1], requireCode(body), custom, asLang(body.lang));
    return { ...publicResult(r), inputs: r.inputs, custom: r.custom, notice: r.notice };
  }],
  ['POST', /^\/api\/submit\/([^/]+)$/, async (m, body) => {
    readyMeta(m[1]);
    const { submission, result } = await submit(m[1], requireCode(body), asLang(body.lang));
    setImmediate(cleanLeftovers); // after the verdict is sent, never before
    if (loadConfig().coachReviews) coach.request('review', `/gym-review ${submission.n}`);
    return { ...publicResult(result), n: submission.n, took: submission.secondsSinceOpen, inputs: result.inputs, lc: result.lc && { id: result.lc.id, runtime: result.lc.runtime, runtimePercentile: result.lc.runtimePercentile, memory: result.lc.memory, memoryPercentile: result.lc.memoryPercentile } };
  }],
  ['GET', /^\/api\/submission\/(\d+)$/, (m) => {
    const s = findSubmission(Number(m[1]));
    return { submission: { ...s, firstFail: null }, code: fs.readFileSync(path.join(GYM_DIR, s.code), 'utf8'), lang: asLang(path.extname(s.code).slice(1)), diagnostics: loadDetail(s.problem, s.n)?.diagnostics ?? [] };
  }],
  ['POST', /^\/api\/reveal\/(\d+)$/, (m) => revealFailingTest(Number(m[1]))],
  ['POST', /^\/api\/giveup\/([^/]+)$/, (m) => {
    readyMeta(m[1]);
    giveUp(m[1]);
    return readSolution(m[1]);
  }],
  ['GET', /^\/api\/solution\/([^/]+)$/, (m) => {
    readyMeta(m[1]);
    try {
      return readSolution(m[1]);
    } catch {
      throw new HttpError(403, 'The solution is locked until you solve the problem or give up.');
    }
  }],
  // the Code view: his own files, no problem and no score (shared/scratch.ts)
  ['GET', /^\/api\/scratch$/, () => listScratch()],
  ['POST', /^\/api\/scratch-folder$/, (_m, body) => { makeScratchFolder(String(body.name ?? '')); return { ok: true }; }],
  ['POST', /^\/api\/scratch-shown$/, (_m, body) => { showScratch(body.name ?? null); return { ok: true }; }],
  ['GET', /^\/api\/scratch\/([\w./-]+)$/, (m) => ({ code: readScratch(m[1]) })],
  ['PUT', /^\/api\/scratch\/([\w./-]+)$/, (m, body) => { saveScratch(m[1], requireCode(body)); return { ok: true }; }],
  ['DELETE', /^\/api\/scratch\/([\w./-]+)$/, (m) => { deleteScratch(m[1]); return { ok: true }; }],
  ['POST', /^\/api\/scratch\/([\w./-]+)\/rename$/, (m, body) => { renameScratch(m[1], String(body.to ?? '')); return { ok: true }; }],
  ['POST', /^\/api\/scratch\/([\w./-]+)\/run$/, (m, body) => runScratch(m[1], requireCode(body), typeof body.input === 'string' ? body.input.slice(0, 1024 * 1024) : '')],
  // the debugger (shared/debug.ts): gdb for C++, jdb for Java, one session at a time
  ['POST', /^\/api\/debug\/start\/([^/]+)$/, async (m, body) => {
    const meta = readyMeta(m[1]);
    const code = requireCode(body);
    const lang = asLang(body.lang);
    const lc = meta.checker === 'leetcode';
    const why = lc ? unsupported(meta) : null;
    if (why) throw new HttpError(400, notBuilt(why));
    saveCode(m[1], code, lang);
    const c = compile(lc ? lcProgram(meta, code, lang) : code, 'debug', lang);
    if (!c.ok) return { compiled: false, diagnostics: c.diagnostics, compileOutput: lc ? lcCompileText(c.stderr, lang) : c.stderr };
    const input = typeof body.input === 'string' ? body.input.slice(0, 1024 * 1024) : '';
    return { compiled: true, diagnostics: c.diagnostics, state: await debugStart(c.bin, input, debugLines(body.breakpoints)) };
  }],
  ['POST', /^\/api\/debug\/step$/, async (_m, body) => {
    if (!['continue', 'next', 'step', 'finish'].includes(body.action)) throw new HttpError(400, 'action must be continue, next, step or finish');
    return debugStep(body.action as DebugAction, debugLines(body.breakpoints));
  }],
  ['POST', /^\/api\/debug\/frame$/, async (_m, body) => ({ vars: await debugFrame(debugFrameNo(body.frame)) })],
  ['POST', /^\/api\/debug\/eval$/, async (_m, body) => {
    if (typeof body.expr !== 'string' || !body.expr.trim() || body.expr.length > 2000) throw new HttpError(400, 'expr must be a short expression');
    return { value: await debugEval(body.expr, debugFrameNo(body.frame)) };
  }],
  ['POST', /^\/api\/debug\/pause$/, () => { debugPause(); return { ok: true }; }],
  ['POST', /^\/api\/debug\/stop$/, () => { debugStop(); return { ok: true }; }],
  ['POST', /^\/api\/approach\/([^/]+)$/, (m) => {
    readyMeta(m[1]);
    return readApproach(m[1]);
  }],
  ['GET', /^\/api\/walk\/([^/]+)(?:\/([\w-]+))?$/, (m) => { readyMeta(m[1]); return walk(m[1], m[2]); }],
  ['GET', /^\/api\/stats$/, () => loadStats()],
  ...updateRoutes, // a newer release: GET the state, POST install (shared/updates.ts)
  // Reads the outside platforms now (the timer in main() does it every 30 minutes). The page hears of new days through `changed`.
  ['GET', /^\/api\/contests$/, () => loadContests()],
  ['POST', /^\/api\/contests\/sync$/, async () => {
    if (NO_SYNC) throw new HttpError(503, 'syncing is switched off (GYM_NO_SYNC)');
    return syncCalendar();
  }],
  ['POST', /^\/api\/outside\/sync$/, async () => {
    if (NO_SYNC) throw new HttpError(503, 'syncing is switched off (GYM_NO_SYNC)');
    return Object.entries(await syncOutside()).map(([id, p]) => ({ id, at: p.at, error: p.error }));
  }],
  ['GET', /^\/api\/learnings$/, () => {
    const markdown = fs.existsSync(P.learnings()) ? fs.readFileSync(P.learnings(), 'utf8') : '';
    return { markdown, doc: parseNotes(markdown), parsed: parseLearnings(markdown) };
  }],
  ['GET', /^\/api\/advice$/, () => ({ ...adviceView(), lockMs: ADVICE_LOCK_MS })],
  ['GET', /^\/api\/visuals$/, () => ({ cards: listVisuals() })],
  // pin, remove and hide cards (shared/cardstate.ts): the key is validated by the function before it is used in a path
  ['POST', /^\/api\/visuals\/([^/]+)\/pin$/, (m, body) => card(() => setVisualPinned(m[1], body.pinned === true))],
  ['POST', /^\/api\/visuals\/([^/]+)\/delete$/, (m) => card(() => ({ mtime: deleteVisual(m[1]) }))],
  ['POST', /^\/api\/visuals\/([^/]+)\/undo$/, (m, body) => card(() => undoVisual(m[1], body.mtime))],
  ['POST', /^\/api\/advice\/([^/]+)\/pin$/, (m, body) => card(() => setAdvicePinned(m[1], body.pinned === true))],
  ['POST', /^\/api\/advice\/([^/]+)\/hide$/, (m) => card(() => hideAdvice(m[1]))],
  ['POST', /^\/api\/advice\/([^/]+)\/restore$/, (m) => card(() => restoreAdvice(m[1]))],
  ['GET', /^\/api\/notes$/, () => ({ topics: listNoteTopics(), notes: readAllNotes() })],
  ['POST', /^\/api\/notes\/([^/]+)\/question$/, (m, body) => {
    const meta = readyMeta(String(body.problem)); // 404 for a problem that does not exist
    try {
      return addQuestion(m[1], meta.id, meta.title);
    } catch (e: any) {
      throw e instanceof NoteConflict ? new HttpError(409, e.message) : e;
    }
  }],
  ['GET', /^\/api\/notes\/([^/]+)$/, (m) => {
    const n = readNotes(m[1]);
    if (!n) throw new HttpError(404, `no notes for ${m[1]}`);
    return n;
  }],
  ['PUT', /^\/api\/notes\/([^/]+)$/, (m, body) => {
    try {
      return { version: writeNotes(m[1], checkDoc(body.doc), typeof body.base === 'string' ? body.base : null) };
    } catch (e: any) {
      throw e instanceof NoteConflict ? new HttpError(409, e.message) : e;
    }
  }],
  ['DELETE', /^\/api\/notes\/([^/]+)$/, (m) => {
    deleteNotes(m[1]);
    return { ok: true };
  }],
  ['POST', /^\/api\/settings$/, (_m, body) => {
    const key = (['coachReviews', 'companion', 'weeklySet'] as const).find((k) => typeof body[k] === 'boolean'); // one switch a call
    if (!key) throw new HttpError(400, 'coachReviews, companion or weeklySet must be true or false');
    writeJson(P.config(), { ...readJson<object>(P.config(), {}), [key]: body[key] });
    return { [key]: body[key] };
  }],
  // The Weekly view's button: ask the coach for this week's set now (any agent; the tick asks Claude Code by itself).
  ['POST', /^\/api\/week\/tick$/, (_m, body) => {
    tickWeek(String(body.id), body.on === true, new Date());
    return {};
  }],
  ['POST', /^\/api\/weekly\/make$/, () => {
    try {
      weeklyMake(new Date(), coach);
    } catch (e) {
      throw e instanceof WeeklyRefused ? new HttpError(409, e.message) : e;
    }
    return weeklyState(new Date());
  }],
  // The first-run screen and the Settings dialog: name, platform handles, agent. Saving the first time starts the agent.
  ['GET', /^\/api\/setup$/, () => setupInfo(coachEnv().PATH)],
  ['POST', /^\/api\/setup$/, (_m, body) => {
    const before = loadConfig();
    let answers;
    try {
      answers = checkSetup(body, coachEnv().PATH);
    } catch (e: any) {
      throw new HttpError(400, e.message);
    }
    saveSetup(answers);
    const changed = answers.agent !== before.agent || answers.agentCommand !== before.agentCommand
      || answers.openrouterKey !== undefined || answers.openrouterModel !== before.openrouterModel || answers.coachEffort !== before.coachEffort
      || (answers.keyOn ?? before.keyOn) !== before.keyOn;
    if (!before.setupDone) {
      // the first message below is the greeting: the daily one would only repeat it
      writeJson(P.data('app.json'), { ...readJson<object>(P.data('app.json'), {}), lastGreetDay: localDay(new Date()) });
      coach.restart(false);
      coach.request('setup', firstSessionText(answers.name, answers.language));
    } else if (changed) {
      // today's chat stays on show (an empty one looked lost to him, 2026-12-20): in the agent's own conversation when it is the same agent
      coach.restart(answers.agent === before.agent && goesOn(), true);
    }
    if (!NO_SYNC) void syncOutside().catch((e) => console.error(`outside sync failed: ${e.message}`));
    return setupInfo(coachEnv().PATH);
  }],
  // the model button in the dock: the same chat goes on with the new model and effort
  ['POST', /^\/api\/coach-model$/, (_m, body) => {
    if (coach.status().busy) throw new HttpError(409, 'The coach is answering: wait until it is done');
    saveCoachModel(body.model, body.effort);
    coach.restart(goesOn(), true);
    return { ok: true };
  }],
  // the same button: his own login or the saved key; Claude Code's chat goes on
  ['POST', /^\/api\/coach-key$/, (_m, body) => {
    if (coach.status().busy) throw new HttpError(409, 'The coach is answering: wait until it is done');
    saveKeyOn(body.on);
    coach.restart(goesOn(), true);
    return { ok: true };
  }],
  // After an update: start the new build in this one's place. Same port, same token, so the window reloads.
  ['POST', /^\/api\/restart$/, () => {
    setTimeout(restart, 150); // after this answer has gone out
    return { ok: true };
  }],
  // A link in a statement or a note must open in his browser, never replace the app window.
  ['POST', /^\/api\/open-external$/, (_m, body) => {
    let url: URL;
    try {
      url = new URL(String(body.url));
    } catch {
      throw new HttpError(400, 'bad url');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'only http and https links can be opened');
    // a server under test opens nothing: a check that clicked a link once put a page in his real browser
    if (!NO_SYNC) openInBrowser(url.href);
    return { ok: true };
  }],
  // LeetCode's sign-in page, in the browser the gym reads the login from (any other would not help)
  ['GET', /^\/api\/leetcode-login$/, () => loginStatus()],
  ['POST', /^\/api\/leetcode-login$/, (_m, body) => {
    if (!NO_SYNC) openInBrowser('https://leetcode.com/accounts/login/', String(body.browser ?? ''));
    return { ok: true };
  }],
  ['POST', /^\/api\/tabs$/, (_m, body) => {
    const tab = tabs.open(body);
    if (!tab) throw new HttpError(409, `at most ${MAX_TABS} Claude tabs at once`);
    return tab;
  }],
  ['POST', /^\/api\/tabs\/(t\d+)\/close$/, (m) => {
    tabs.close(m[1]);
    return { ok: true };
  }],
  ['GET', /^\/api\/chat(\/all)?$/, (m) => chatPayload(!!m[1])],
  ['GET', /^\/api\/companion$/, () => companionStatus()],
  ['POST', /^\/api\/coach\/(hint|review|new|teach|focus|visual|ask|say|stop|restart|resume|external)$/, (m, body) => {
    const kind = m[1];
    if (kind === 'say') {
      // a message from the chat view: typed into the same prompt as the terminal's, each one queued behind the last
      const files: string[] = [];
      for (const name of Array.isArray(body.images) ? body.images.slice(0, CHAT_IMAGES) : []) {
        const file = chatDropFile(name);
        if (!file) throw new HttpError(400, 'An attached image is gone: attach it again.');
        files.push(file);
      }
      if (files.length && !takesImages()) throw new HttpError(400, 'This coach takes no images from the chat: describe the picture, or paste its text.');
      let text;
      try {
        text = chatText(body.text, files.length > 0);
      } catch (e: any) {
        throw new HttpError(400, e.message);
      }
      coach.request(`chat-${++chatSeq}`, text, files);
    } else if (kind === 'stop') coach.interrupt();
    else if (kind === 'ask') {
      // a question from a drawing's button (Ask, or a Quiz he got wrong), typed into the coach's terminal as his own line
      const text = String(body.text ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
      if (!text) throw new HttpError(400, 'text is required');
      coach.request('ask', text);
    } else if (kind === 'external') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./coach').openExternalTerminal();
    } else if (kind === 'restart' || kind === 'resume') {
      coach.restart(kind === 'resume');
    }
    else if (kind === 'hint') coach.request('hint', '/gym-hint');
    else if (kind === 'review') coach.request('review', Number.isInteger(body.n) ? `/gym-review ${body.n}` : '/gym-review');
    else if (kind === 'teach' || kind === 'focus' || kind === 'visual') {
      // typed into a terminal: one line, no control characters
      const text = String(body.text ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) throw new HttpError(400, 'text is required');
      if (kind !== 'focus') coach.request(kind, `/gym-${kind} ${text}`);
      else coach.request('new', `Give me one practice problem for this item of my next focus: ${text}`);
    }
    else {
      const topics = loadTaxonomy().topicGroups.flatMap((g) => g.topics);
      const topic = topics.includes(body.topic) ? body.topic : '';
      const level = [1, 2, 3, 4, 5].includes(body.level) ? body.level : '';
      coach.request('new', `/gym-new ${topic} ${level}`.trim());
    }
    return coach.status();
  }],
];

/** Files the Phone tab saves without leaving the window (GET /api/download/<key>). They come through this server because a
 *  link to another site opens in his browser (client/src/shell/desktop.ts), and here an error page would replace the app. */
const DOWNLOADS = new Map<string, () => string>([
  ['ipa', () => phoneFiles().ipa],
  // Sideloadly's own installers, as its page links them (2026-12-16): they put an .ipa on an iPhone
  ['sideloadly-windows', () => 'https://sideloadly.io/SideloadlySetup64.exe'],
  ['sideloadly-mac', () => 'https://sideloadly.io/SideloadlySetup.dmg'],
]);

/** The bytes of a request, for an image: the JSON routes stop at 2 MiB of text. */
function readBytes(req: http.IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (d: Buffer) => {
      size += d.length;
      if (size > max) { reject(new HttpError(413, 'The image is over 8 MB.')); req.destroy(); } else chunks.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
  const send = (status: number, value: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  try {
    // images of the notes: bytes in (POST), bytes out (GET /api/notes-img/<name>); a name is its content's hash, so it never changes
    const img = /^\/api\/notes-img(?:\/([^/]+))?$/.exec(pathname);
    if (img && req.method === 'POST' && !img[1]) {
      lastActivity = Date.now();
      return send(200, { name: saveNoteImage(await readBytes(req, NOTE_IMAGE_MAX)) });
    }
    if (img && req.method === 'GET' && img[1]) {
      const file = noteImageFile(img[1]);
      if (!file || !fs.existsSync(file)) return send(404, { error: 'no such image' });
      res.writeHead(200, { 'content-type': IMAGE_MIME[path.extname(file)], 'cache-control': 'max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
      return void fs.createReadStream(file).pipe(res);
    }
    // images of the chat: one he attaches (POST, bytes in, kept until the agent has read it) and the ones in the conversation (GET)
    const cimg = /^\/api\/chat\/image(?:\/([\w-]{1,80})\/(\d))?$/.exec(pathname);
    if (cimg && req.method === 'POST' && !cimg[1]) {
      lastActivity = Date.now();
      return send(200, { name: saveChatImage(await readBytes(req, CHAT_IMAGE_MAX)) });
    }
    if (cimg && req.method === 'GET' && cimg[1]) {
      const found = chatImage(cimg[1], Number(cimg[2]));
      if (!found) return send(404, { error: 'no such image' });
      res.writeHead(200, { 'content-type': found.type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
      return void res.end(found.data);
    }
    // a video's picture, through the server: the page itself loads pictures from nowhere else
    const yt = /^\/api\/yt\/([\w-]{11})$/.exec(pathname);
    if (yt && req.method === 'GET') {
      let r: Response | null = null;
      const signal = AbortSignal.timeout(3000); // for both tries: the browser opens few connections, and Run needs one
      for (const size of NO_SYNC ? [] : ['maxresdefault', 'hqdefault']) { // an older video has no large one
        r = await fetch(`https://i.ytimg.com/vi/${yt[1]}/${size}.jpg`, { signal }).catch(() => null);
        if (r?.ok) break;
      }
      if (!r?.ok) return send(404, { error: 'no picture' });
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=2592000', 'x-content-type-options': 'nosniff' });
      return void res.end(Buffer.from(await r.arrayBuffer()));
    }
    const dl = /^\/api\/download\/([\w-]+)$/.exec(pathname);
    if (dl && req.method === 'GET') {
      const url = DOWNLOADS.get(dl[1])?.();
      if (!url || (NO_SYNC && !url.startsWith('data:'))) return send(404, { error: 'no such file' }); // a server under test fetches nothing
      const r = await fetch(url);
      if (!r.ok || !r.body) return send(502, { error: `${new URL(url).hostname} answered HTTP ${r.status}` });
      const size = r.headers.get('content-length');
      // no file name here: the link's `download` attribute has it
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'cache-control': 'no-store', ...(size && !r.headers.get('content-encoding') && { 'content-length': size }) });
      inFlight++; // a restart waits for it
      return void pipeline(Readable.fromWeb(r.body as any), res).catch(() => {}).finally(() => { inFlight--; }); // cancelled or cut off: the browser says so
    }
    for (const [method, re, handler] of routes) {
      const m = re.exec(pathname);
      if (!m || method !== req.method) continue;
      const body = method === 'GET' ? {} : await readBody(req);
      inFlight++;
      if (method !== 'GET') lastActivity = Date.now();
      try {
        return send(200, await handler(m, body));
      } finally {
        inFlight--;
      }
    }
    send(404, { error: 'not found' });
  } catch (e: any) {
    send(e instanceof HttpError ? e.status : 400, { error: e.message || String(e), signIn: e.signIn });
  }
}

function serveStatic(res: http.ServerResponse, pathname: string) {
  let file = path.normalize(path.join(CLIENT_DIR, pathname));
  if (!file.startsWith(CLIENT_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(CLIENT_DIR, 'index.html'); // single-page app
  }
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    return res.end('Client is not built. Run: npm run build');
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    'cache-control': file.includes(`${path.sep}assets${path.sep}`) ? 'max-age=31536000, immutable' : 'no-store',
    'content-security-policy':
      `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src https://www.youtube-nocookie.com; ` + // the videos (client/src/ui/Video.tsx)
      `worker-src 'self' blob:; connect-src 'self' ws://127.0.0.1:${PORT} ws://localhost:${PORT}; frame-ancestors 'none'`,
    'x-content-type-options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${HOSTS[0]}`);
  // The launch URL carries the token once; swap it for a cookie and redirect to a clean URL.
  const t = url.searchParams.get('token');
  if (t !== null && req.method === 'GET' && HOSTS.includes(req.headers.host || '')) {
    if (!safeEqual(t, TOKEN)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('Wrong or expired token. Open DSA Gym from its launcher.');
    }
    res.writeHead(302, { 'set-cookie': `gym_token=${TOKEN}; HttpOnly; SameSite=Strict; Path=/`, location: url.pathname });
    return res.end();
  }
  const problem = checkRequest(req, req.method !== 'GET');
  if (problem) {
    res.writeHead(403, { 'content-type': 'text/plain' });
    return res.end(`Forbidden (${problem}). Open DSA Gym from its launcher.`);
  }
  if (url.pathname.startsWith('/api/')) return void handleApi(req, res, url.pathname);
  if (req.method !== 'GET') {
    res.writeHead(405);
    return res.end();
  }
  serveStatic(res, url.pathname);
});

// ---- WebSocket: live events + the coach terminal ---------------------------

const wss = new WebSocketServer({ noServer: true });
const clients = new Set<WebSocket>();
export function broadcast(msg: object) {
  const text = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === WebSocket.OPEN) ws.send(text);
}

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${HOSTS[0]}`);
  if (url.pathname !== '/ws' || checkRequest(req, true)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    clients.add(ws);
    cancelIdleExit();
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg?.t === 'input' || msg?.t === 'draft') lastActivity = Date.now();
        if (msg?.t === 'draft') return void (msg.on ? chatDrafts.add(ws) : chatDrafts.delete(ws));
        if (typeof msg?.tab === 'string') tabs.onClientMessage(ws, msg);
        else coach.onClientMessage(ws, msg);
      } catch {
        /* ignore malformed messages */
      }
    });
    ws.on('close', () => {
      clients.delete(ws);
      chatDrafts.delete(ws);
      scheduleIdleExit();
    });
  });
});

// When started from the launcher, the server goes when the last window closes (owner, 2026-11-21:
// closing the app must stop it, so the next open always starts the current build). The few seconds
// are for a page reload, which closes the socket and opens it again.
let idleTimer: NodeJS.Timeout | null = null;
const FROM_LAUNCHER = process.argv.includes('--launcher');
function scheduleIdleExit() {
  if (!FROM_LAUNCHER || clients.size) return;
  idleTimer = setTimeout(() => shutdown(), Number(process.env.GYM_IDLE_EXIT_MS) || 8000);
}
function cancelIdleExit() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

// ---- watch gym/ ------------------------------------------------------------

function watchGym() {
  // Polls modification times. Node's recursive fs.watch stops reporting a file once it has been
  // replaced by rename twice (measured on Node 20), and every write here is an atomic rename.
  const stamp = (file: string) => {
    try {
      const st = fs.statSync(file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '-';
    }
  };
  const signatures = (): Record<string, string> => {
    let ids: string[] = [];
    try {
      ids = fs.readdirSync(P.problems());
    } catch {
      /* no problems folder yet */
    }
    return {
      learnings: stamp(P.learnings()),
      notes: listNoteTopics().map((t) => `${t}=${stamp(path.join(P.notes(), `${t}.md`))}`).join('|'),
      advice: adviceStamp(),
      visuals: visualsStamp(),
      coach: stamp(P.data('coach.json')),
      chat: chatStamp(),
      plan: stamp(P.data('plan.json')),
      week: stamp(P.data('week.json')) + new Date().toDateString(), // at midnight what is open moves to the new day
      weekly: stamp(P.data('weekly.json')) + weekKey(new Date()), // an ask for the set, or Friday 18:00 itself: boot's `weekly` changed
      code: ids.map((id) => stamp(P.workspace(id)) + stamp(P.workspace(id, 'java'))).join('|'), // the line-by-line card plays his newest code
      data: ['events.jsonl', 'submissions.jsonl', 'mistakes.jsonl', 'taxonomy.json', 'outside.json', 'contests.json'].map((f) => stamp(P.data(f))).join('|'),
      problems: ids.map((id) => `${id}=${stamp(path.join(P.problems(), id, 'meta.json'))}`).join('|'),
    };
  };
  let last = signatures();
  let ready = new Set(listProblems().filter((m) => m.status === 'ready').map((m) => m.id));
  setInterval(() => {
    const now = signatures();
    const what = Object.keys(now).filter((k) => now[k] !== last[k]);
    last = now;
    if (!what.length) return;
    if (what.includes('coach')) coach.onCoachStateFile();
    if (what.includes('chat')) {
      const busy = chatBusy();
      if (busy !== undefined) coach.agentBusy(busy);
      try { chatLog(); } catch (e: any) { console.error(`chat log: ${e.message}`); } // this timer must never throw
    }
    if (what.includes('advice')) { // starts a new card's lock clock now, not when the page next asks
      try { listAdvice(); } catch { /* a bad data line: GET /api/advice reports it; this timer must never throw */ }
    }
    if (what.includes('problems')) {
      const list = listProblems().filter((m) => m.status === 'ready');
      for (const m of list) if (!ready.has(m.id)) broadcast({ t: 'new-problem', id: m.id, title: m.title, topic: m.topics[0], level: m.level, from: m.origin?.site, set: m.set });
      ready = new Set(list.map((m) => m.id));
    }
    const changed = what.filter((w) => w !== 'coach');
    if (changed.length) broadcast({ t: 'changed', what: changed });
  }, 250);
}

// ---- start -----------------------------------------------------------------

function shutdown() {
  coach.stop();
  tabs.stop();
  debugStop(); // gdb and his paused program go with the server
  try {
    fs.rmSync(P.data('.token'), { force: true });
  } catch {
    /* ignore */
  }
  process.exit(0);
}

/** Replaces this process with a fresh one from the build on disk. The coach comes back with --continue, each Claude tab
 *  with --resume. */
function restart() {
  const handover = JSON.stringify(tabs.handover());
  coach.stop();
  tabs.stop();
  debugStop();
  spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), detached: true, stdio: 'inherit', env: { ...process.env, GYM_TOKEN: TOKEN, GYM_TABS: handover } }).unref();
  process.exit(0); // frees the port; the new process retries until it can listen
}

/**
 * The app was rebuilt while this server runs: move to the new build without being asked (owner,
 * 2026-11-21). Waits until the build has been the same for three checks (a build writes many files),
 * the coach and every Claude tab are idle (a tab builds the app mid-task: never cut it off), no Run or Submit is being
 * answered, and he has not typed or changed anything for 45 seconds. The window reloads itself when it
 * reconnects to a different build (client/src/api.ts).
 */
function watchForUpdate() {
  let seen = '';
  let times = 0;
  let asking = false; // a tab-state check is running
  setInterval(() => {
    const now = buildId();
    if (now === BUILD) return void (times = 0);
    times = now === seen ? times + 1 : 1;
    seen = now;
    const ready = () => {
      const c = coach.status();
      const quiet = Date.now() - lastActivity > (Number(process.env.GYM_UPDATE_QUIET_MS) || 45000); // not while he is typing
      return !c.busy && !c.pending?.length && inFlight === 0 && quiet && !updateBusy();
    };
    if (times < 3 || asking || !ready()) return;
    asking = true;
    void tabs.allIdle().then((idle) => {
      asking = false;
      if (!idle || !ready()) return; // checked again: the tab check takes a moment
      console.log(`DSA Gym was updated (build ${BUILD} -> ${now}): restarting`);
      restart();
    });
  }, Number(process.env.GYM_UPDATE_CHECK_MS) || 5000).unref();
}

/** The judge's leftovers on his laptop (shared/cleanup.ts): after every Submit and once at start. */
function cleanLeftovers() {
  try {
    const f = cleanJudge();
    if (f.removed) console.log(`cleanup: removed ${f.removed} judge leftovers, ${(f.bytes / 1e6).toFixed(1)} MB`);
  } catch (e: any) {
    console.error(`cleanup failed: ${e.message}`);
  }
}

async function main() {
  initGym();
  setImmediate(cleanLeftovers);
  if (reopenUnansweredSetup()) console.log('gym/ was set up without asking: the first-run screen asks now');
  const backup = backupCommit(); // one local commit of gym/ per start; never pushed
  if (backup) console.log(`gym/ backup commit: ${backup}`);
  let tries = 0;
  server.on('error', (e: any) => {
    // taking over from a server that is restarting: its port is free a moment after it exits
    if (e.code === 'EADDRINUSE' && handedToken && ++tries < 40) return void setTimeout(() => server.listen(PORT, '127.0.0.1'), 150);
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is DSA Gym already running?` : e);
    process.exit(1);
  });
  server.once('listening', () => {
    fs.writeFileSync(P.data('.token'), TOKEN, { mode: 0o600 });
    console.log(`DSA Gym on http://127.0.0.1:${PORT}/?token=${TOKEN}`);
    if (process.env.GYM_NO_COACH !== '1') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        coach = require('./coach').startCoach({ port: PORT, broadcast });
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        tabs = require('./tabs').startTabs({ broadcast, handover: handedTabs });
      } catch (e: any) {
        console.error(`coach pane unavailable: ${e.message}`);
        coach.status = () => ({ available: false, busy: false, reason: e.message });
      }
    }
    watchGym();
    pruneChatImages();
    // a problem page sent by the Competitive Companion extension; a page sent again says so too (a new one is announced by watchGym)
    startCompanion((id, refreshed) => {
      if (!refreshed) return;
      try {
        const m = loadMeta(id);
        broadcast({ t: 'new-problem', id, title: m.title, from: m.origin?.site, again: true });
      } catch {
        /* removed meanwhile */
      }
    });
    watchForUpdate();
    startUpdateChecks(); // a newer GitHub release: at start and every 6 hours
    scheduleIdleExit();
    if (!NO_SYNC) {
      // his practice on other platforms: read at start and every 30 minutes; a failure is kept in the file, for the page to show
      const sync = () => {
        void syncOutside().catch((e) => console.error(`outside sync failed: ${e.message}`));
        void syncCalendar().catch((e) => console.error(`contest sync failed: ${e.message}`));
      };
      setTimeout(sync, 3000).unref();
      setInterval(sync, 30 * 60 * 1000).unref();
    }
    // the weekly set: from Friday 18:00 the coach is asked for it, at a quiet moment (server/weekly.ts)
    const tick = Number(process.env.GYM_WEEKLY_TICK_MS) || (NO_SYNC ? 0 : 60000); // under test only the one that asks for it
    if (tick) {
      setInterval(() => {
        try {
          const key = weeklyTick(new Date(), coach, { idleMs: Date.now() - lastActivity, draft: chatDrafts.size > 0 });
          if (key) console.log(`weekly set ${key}: asked the coach`);
        } catch (e: any) {
          console.error(`weekly set: ${e.message}`);
        }
      }, tick).unref();
    }
    // first start: seed problems ship as drafts and are built here (the watcher announces them)
    buildSeedProblems().catch((e) => console.error(`building seed problems failed: ${e.message}`));
  });
  server.listen(PORT, '127.0.0.1');
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
