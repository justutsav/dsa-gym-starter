// What the app does on Open, Run, Submit, reveal and give-up: judge, then record to gym/data.
import fs from 'node:fs';
import path from 'node:path';
import { parseNotes } from './notes';
import { JudgeResult, TestResult, compile, enqueue, judge, judgeTests, runOneTest } from './judge';
import { LcError, LcVerdict, SignIn, lcCompileText, lcMatch, lcProgram, lcRun, lcSubmit, lcWrap, notBuilt, unsupported } from './leetcode';
import {
  GYM_DIR, Lang, P, Submission, State, codeLang, isoLocal, listTests, loadEvents, loadMeta, loadState, loadSubmissions,
  logEvent, appendJsonl, saveState, writeFileAtomic, writeJson, readJson,
} from './store';

export function saveCode(id: string, code: string, lang: Lang = 'cpp'): void {
  loadMeta(id); // validates the id
  writeFileAtomic(P.workspace(id, lang), code);
  const state = loadState();
  const codePath = path.relative(GYM_DIR, P.workspace(id, lang));
  if (state.currentProblem === id && state.codePath !== codePath) saveState({ ...state, codePath }); // the coach reads this file
}

/** When he first opened this problem (the timer starts here). */
export function firstOpened(id: string): string | null {
  const e = loadEvents().find((x) => x.type === 'opened' && x.problem === id);
  return e ? e.ts : null;
}

export function openProblem(id: string): State {
  const meta = loadMeta(id);
  if (meta.status === 'draft') throw new Error(`${id} is still a draft`);
  let openedAt = firstOpened(id);
  if (!openedAt) {
    openedAt = isoLocal();
    logEvent({ ts: openedAt, type: 'opened', problem: id });
  }
  const prev = loadState();
  const same = prev.currentProblem === id;
  const state: State = {
    currentProblem: id,
    codePath: path.relative(GYM_DIR, P.workspace(id, codeLang(id))),
    openedAt,
    shownAt: (same && prev.shownAt) || isoLocal(),
    lastRun: same ? prev.lastRun : null,
    lastSubmission: same ? prev.lastSubmission : null,
    scratch: prev.scratch, // the Code view itself says when it leaves the screen
  };
  saveState(state);
  return state;
}

export interface RunOutput extends JudgeResult {
  // a LeetCode problem: `expected` is LeetCode's own answer for the custom input, or `lcError` why it is missing
  custom?: TestResult & { input: string; expected?: string; lcError?: string; lcSignIn?: SignIn };
  inputs: Record<string, { input: string; expected: string }>; // samples only
  notice?: string; // a LeetCode problem Run on this laptop cannot judge yet (trees, graphs, linked lists)
}

const nothingRun = (): JudgeResult => ({ verdict: 'AC', compiled: true, diagnostics: [], compileOutput: '', compileMs: 0, tests: [], passed: 0, total: 0, firstFail: null, maxTimeMs: 0 });

export function runSamples(id: string, code: string, customInput?: string, lang: Lang = 'cpp'): Promise<RunOutput> {
  return enqueue(async () => {
    saveCode(id, code, lang);
    const meta = loadMeta(id);
    const lc = meta.checker === 'leetcode';
    const why = lc ? unsupported(meta) : null;
    if (why) return { ...nothingRun(), inputs: {}, notice: notBuilt(why) };
    const program = lc ? lcProgram(meta, code, lang) : code; // a LeetCode class Solution gets a generated main()
    const samples = listTests(id).filter((x) => x.sample);
    const res: RunOutput = { ...(await judgeTests(meta, program, samples, lang)), inputs: {} };
    if (lc) res.compileOutput = lcCompileText(res.compileOutput, lang);
    for (const t of samples) {
      res.inputs[t.name] = { input: fs.readFileSync(t.inFile, 'utf8'), expected: fs.readFileSync(t.outFile, 'utf8') };
    }
    if (res.compiled && customInput && customInput.trim()) {
      const r = await runOneTest(compile(program, 'release', lang).bin, customInput, null, meta, 'custom', false);
      res.custom = { ...r, input: customInput };
      if (lc) {
        try {
          const l = await lcRun(meta.source!, code, customInput, lang);
          if (l.expected) {
            res.custom.expected = l.expected;
            if (r.status === 'pass' && !lcMatch(l.expected, r.got ?? '', !!meta.source?.anyOrder)) res.custom.status = 'wa';
          } else res.custom.lcError = `LeetCode gave no expected answer (${l.status}${l.error ? `: ${l.error.split('\n')[0]}` : ''}).`;
        } catch (e: any) {
          res.custom.lcError = `No expected answer to compare with.\n${e.message}`;
          res.custom.lcSignIn = e.signIn;
        }
      }
    }
    const state = loadState();
    if (state.currentProblem === id) {
      state.lastRun = {
        ts: isoLocal(),
        compiled: res.compiled,
        warnings: res.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.text),
        ...(res.compiled ? {} : { errors: res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.text) }),
        samples: res.tests.map((t) => ({ name: t.name, pass: t.status === 'pass', status: t.status, got: (t.got ?? '').slice(0, 500) })),
      };
      saveState(state);
    }
    return res;
  });
}

export interface SubmissionDetail {
  n: number;
  verdict: string;
  diagnostics: JudgeResult['diagnostics'];
  compileOutput: string;
  tests: TestResult[];
  sanitizer?: string;
  leetcode?: LcVerdict; // a LeetCode Submit: LeetCode's own verdict, failing test and runtime
}

export const detailPath = (problem: string, n: number) => P.data('submissions', problem, `${n}.json`);
export const loadDetail = (problem: string, n: number) => readJson<SubmissionDetail | null>(detailPath(problem, n), null);

export const LC_TEST = 'LeetCode test'; // the one failing test LeetCode sends back; he sees it free (LeetCode shows it too)

/** A LeetCode problem's Submit: compiled here first (a compile error stays here), then judged by LeetCode. */
async function judgeLeetCode(meta: ReturnType<typeof loadMeta>, code: string, lang: Lang): Promise<JudgeResult & { inputs?: RunOutput['inputs']; lc?: LcVerdict }> {
  if (!unsupported(meta)) {
    // what is sent: his code with his prints switched off (lcWrap); a class Solution needs a main() to compile here
    const c = compile(lcProgram(meta, lcWrap(code, lang), lang), 'release', lang);
    if (!c.ok) return { ...nothingRun(), verdict: 'CE', compiled: false, diagnostics: c.diagnostics, compileOutput: `${lcCompileText(c.stderr, lang)}\nNot sent to LeetCode: it does not compile.` };
  }
  const v = await lcSubmit(meta.source!, code, lang).catch((e) => {
    if (e instanceof LcError) e.message += `\nYour code is saved, and nothing was counted here.${unsupported(meta) ? '' : ' Run still checks the examples on this laptop.'}`;
    throw e;
  });
  const status = ({ WA: 'wa', TLE: 'tle', RE: 're' } as const)[v.verdict as 'WA'];
  const test: TestResult | null = status
    ? { name: LC_TEST, sample: true, status, timeMs: parseInt(v.runtime ?? '') || 0, detail: v.detail, got: v.output ?? '', prints: v.stdout }
    : null;
  return {
    ...nothingRun(), verdict: v.verdict, compiled: v.verdict !== 'CE', compileOutput: v.verdict === 'CE' ? v.error ?? v.status : '',
    tests: test ? [test] : [], passed: v.passed, total: v.total, firstFail: test ? LC_TEST : null, maxTimeMs: parseInt(v.runtime ?? '') || 0,
    ...(v.verdict === 'RE' && v.error ? { sanitizer: v.error } : {}),
    inputs: test ? { [LC_TEST]: { input: v.input ?? '', expected: v.expected ?? '' } } : {}, lc: v,
  };
}

export function submit(id: string, code: string, lang: Lang = 'cpp'): Promise<{ submission: Submission; result: JudgeResult & { inputs?: RunOutput['inputs']; lc?: LcVerdict } }> {
  return enqueue(async () => {
    saveCode(id, code, lang);
    const meta = loadMeta(id);
    const result: Awaited<ReturnType<typeof judgeLeetCode>> = meta.checker === 'leetcode' ? await judgeLeetCode(meta, code, lang) : await judge(id, code, 'all', lang);
    const n = Math.max(0, ...loadSubmissions().map((s) => s.n)) + 1;
    const codeFile = P.data('submissions', id, `${n}.${lang}`);
    writeFileAtomic(codeFile, code);
    const opened = firstOpened(id);
    const ts = isoLocal();
    const submission: Submission = {
      n,
      ts,
      problem: id,
      verdict: result.verdict,
      passed: result.passed,
      total: result.total,
      firstFail: result.firstFail,
      warnings: result.diagnostics.filter((d) => d.severity === 'warning').length,
      maxTimeMs: result.maxTimeMs,
      code: path.relative(GYM_DIR, codeFile),
      secondsSinceOpen: opened ? Math.round((Date.now() - new Date(opened).getTime()) / 1000) : 0,
    };
    // Per-test detail keeps the output of the first failing test only (for "Show failing test").
    const detail: SubmissionDetail = {
      n,
      verdict: result.verdict,
      diagnostics: result.diagnostics,
      compileOutput: result.compileOutput,
      tests: result.tests.map((t) => (t.name === result.firstFail ? t : { name: t.name, sample: t.sample, status: t.status, timeMs: t.timeMs, detail: t.detail })),
      sanitizer: result.sanitizer,
      ...(result.lc ? { leetcode: result.lc } : {}),
    };
    writeJson(detailPath(id, n), detail);
    appendJsonl(P.data('submissions.jsonl'), submission);
    const state = loadState();
    if (state.currentProblem === id) {
      state.lastSubmission = n;
      saveState(state);
    }
    return { submission, result };
  });
}

export function findSubmission(n: number): Submission {
  const s = loadSubmissions().find((x) => x.n === n);
  if (!s) throw new Error(`no submission #${n}`);
  return s;
}

/** Reveal the first failing test of a submission. Logged, and it costs score. */
export function revealFailingTest(n: number) {
  const s = findSubmission(n);
  if (!s.firstFail) throw new Error(`submission #${n} has no failing test`);
  const detail = loadDetail(s.problem, n);
  const t = detail?.tests.find((x) => x.name === s.firstFail);
  const test = listTests(s.problem).find((x) => x.name === s.firstFail);
  if (!t || !test) throw new Error('the failing test is no longer on disk');
  const already = loadEvents().some((e) => e.type === 'reveal' && e.submission === n);
  if (!already) logEvent({ ts: isoLocal(), type: 'reveal', problem: s.problem, submission: n });
  return {
    name: t.name,
    status: t.status,
    detail: t.detail,
    input: fs.readFileSync(test.inFile, 'utf8').slice(0, 20000),
    expected: fs.readFileSync(test.outFile, 'utf8').slice(0, 20000),
    got: t.got ?? '',
    sanitizer: detail?.sanitizer,
  };
}

export function isSolved(id: string): boolean {
  if (!loadSubmissions().some((s) => s.problem === id && s.verdict === 'AC')) return false;
  try {
    return !loadMeta(id).origin; // from another site: the gym has that page's samples only, and a pass on them is not a solve
  } catch {
    return true; // the problem's folder is gone; its record stays what it was
  }
}
export function solutionViewed(id: string): boolean {
  return loadEvents().some((e) => e.type === 'solution-viewed' && e.problem === id);
}

/** "Give up and view": logged; the problem then counts as studied, not solved. */
export function giveUp(id: string): void {
  loadMeta(id);
  if (!isSolved(id) && !solutionViewed(id)) logEvent({ ts: isoLocal(), type: 'solution-viewed', problem: id });
}

export function readSolution(id: string) {
  if (!isSolved(id) && !solutionViewed(id)) throw new Error('locked');
  const dir = P.problem(id);
  const read = (f: string) => {
    try {
      return fs.readFileSync(path.join(dir, f), 'utf8');
    } catch {
      return '';
    }
  };
  // SPEC: targets stay hidden until he solves it. A give-up shows the solution, not what the tests aimed at.
  return { solution: read('ref/solution.cpp'), editorial: read('editorial.md'), targets: isSolved(id) ? loadMeta(id).targets : [] };
}

const approachFile = (id: string) => path.join(P.problem(id), 'approach.md');
export const hasApproach = (id: string) => fs.existsSync(approachFile(id)) && parseNotes(fs.readFileSync(approachFile(id), 'utf8')).children.length > 0;
export const hintLevel = (id: string) =>
  loadEvents().reduce((max, e) => (e.type === 'hint' && e.problem === id ? Math.max(max, e.level) : max), 0);

/**
 * "How to think about it": nudges, never the solution. Opening them before the problem is solved
 * counts as a level-1 hint, once (the score uses the highest hint level, so it cannot stack).
 */
export function readApproach(id: string): { nudges: { title: string; body: string }[] } {
  loadMeta(id);
  if (!hasApproach(id)) throw new Error('this problem has no approach notes');
  if (!isSolved(id) && !solutionViewed(id) && hintLevel(id) < 1) logEvent({ ts: isoLocal(), type: 'hint', problem: id, level: 1 });
  return { nudges: parseNotes(fs.readFileSync(approachFile(id), 'utf8')).children.map((n) => ({ title: n.title, body: n.body })) };
}
