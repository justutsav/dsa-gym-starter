// Problem authoring: scaffold a draft, then build it. Expected outputs are never typed by hand:
// build-problem generates them by running the reference solution, and refuses to mark a problem
// ready until every check in SPEC §6.6 passes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { compile, runBinary, outputsMatch } from './judge';
import { parseNotes } from './notes';
import { Meta, P, PROBLEM_ID, allTopics, asLang, isoLocal, listTests, loadConfig, loadMeta, loadTaxonomy, plantedBug, starterFile, writeJson } from './store';
import { checkSetKey } from './weekly';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function newProblem(slug: string, topic: string, level: number, set?: string): string {
  if (!SLUG.test(slug)) throw new Error(`slug must be lower-case words joined by dashes, got "${slug}"`);
  const topics = allTopics(loadTaxonomy());
  if (!topics.includes(topic)) throw new Error(`unknown topic "${topic}". Run \`gym tags\` for the list.`);
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('level must be an integer 1-5');
  if (set !== undefined) checkSetKey(set);

  fs.mkdirSync(P.problems(), { recursive: true });
  const existing = fs.readdirSync(P.problems()).filter((x) => PROBLEM_ID.test(x));
  if (existing.some((x) => x.slice(6) === slug)) throw new Error(`a problem with slug "${slug}" already exists`);
  const next = Math.max(0, ...existing.map((x) => Number(x.slice(1, 5)))) + 1;
  const id = `p${String(next).padStart(4, '0')}-${slug}`;
  const dir = P.problem(id);
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'ref'), { recursive: true });

  const limits = loadConfig().limits;
  const meta: Meta = {
    id,
    title: slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' '),
    topics: [topic],
    level,
    timeLimitMs: limits.timeLimitMs,
    memoryLimitMb: limits.memoryLimitMb,
    checker: 'tokens',
    targets: [],
    why: '',
    createdAt: isoLocal(),
    status: 'draft',
    ...(set ? { set } : {}),
  };
  writeJson(path.join(dir, 'meta.json'), meta);
  fs.writeFileSync(
    path.join(dir, 'problem.md'),
    `(The statement, in plain words.)

## Input Format

## Output Format

## Constraints

## Explanation

(Explain sample 1. Do not paste sample input or output here: the app renders them from tests/sample-*.in/.out.)
`,
  );
  fs.writeFileSync(path.join(dir, 'approach.md'), `## What makes the obvious way too slow?\n\n## What does the input give you for free?\n\n## Try it by hand\n`);
  fs.writeFileSync(path.join(dir, 'editorial.md'), `## Approach\n\n## Complexity\n\n## Common traps\n`);
  fs.writeFileSync(
    path.join(dir, 'ref', 'solution.cpp'),
    `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n\n    return 0;\n}\n`,
  );
  return dir;
}

export interface BuildReport {
  id: string;
  lines: string[];
}

class BuildError extends Error {}
const fail = (msg: string): never => {
  throw new BuildError(msg);
};

function compileRef(dir: string, file: string, allowWarnings: boolean) {
  const code = fs.readFileSync(path.join(dir, 'ref', file), 'utf8');
  const c = compile(code);
  if (!c.ok) fail(`ref/${file} does not compile:\n${c.stderr}`);
  if (!allowWarnings && c.diagnostics.length) fail(`ref/${file} compiles with warnings (none allowed):\n${c.stderr}`);
  return c.bin;
}

export async function buildProblem(id: string): Promise<BuildReport> {
  const dir = P.problem(id);
  const log: string[] = [];
  const meta = loadMeta(id);
  const cfg = loadConfig();

  // 1. meta
  if (meta.id !== id) fail(`meta.json id "${meta.id}" does not match the folder name`);
  if (!meta.title?.trim()) fail('meta.json: title is empty');
  const taxonomy = loadTaxonomy();
  const topics = allTopics(taxonomy);
  if (!Array.isArray(meta.topics) || !meta.topics.length) fail('meta.json: topics is empty');
  for (const t of meta.topics) if (!topics.includes(t)) fail(`meta.json: unknown topic "${t}"`);
  if (!Number.isInteger(meta.level) || meta.level < 1 || meta.level > 5) fail('meta.json: level must be 1-5');
  if (!['tokens', 'lines'].includes(meta.checker)) fail('meta.json: checker must be "tokens" or "lines"');
  const tags = taxonomy.mistakeTags.map((t) => t.tag);
  for (const t of meta.targets ?? []) if (!tags.includes(t)) fail(`meta.json: unknown mistake tag in targets: "${t}"`);
  if (!(meta.timeLimitMs > 0)) fail('meta.json: timeLimitMs must be positive');
  for (const f of ['problem.md', 'editorial.md', 'ref/solution.cpp']) {
    if (!fs.existsSync(path.join(dir, f))) fail(`missing ${f}`);
  }
  if (!meta.why?.trim()) fail('meta.json: why is empty (one sentence he sees: why this problem now)');
  const statement = fs.readFileSync(path.join(dir, 'problem.md'), 'utf8');
  if (/```/.test(statement)) {
    fail('problem.md contains a code block. Samples are rendered from tests/sample-*.in/.out; remove typed samples.');
  }
  if (statement.includes('(The statement, in plain words.)') || statement.includes('(Explain sample 1.')) fail('problem.md still has the draft placeholder text: write the statement and the Explanation');
  const approach = path.join(dir, 'approach.md');
  if (fs.existsSync(approach)) {
    const text = fs.readFileSync(approach, 'utf8');
    if (/```/.test(text)) fail('approach.md contains a code block. It is a set of nudges he reads before solving: questions and ideas only, no code.');
    // opening the nudges costs him a level-1 hint, so an empty one would cost score for nothing
    const empty = parseNotes(text).children.find((n) => !n.body.trim());
    if (empty) fail(`approach.md: the nudge "${empty.title}" has no text. Write one or two sentences under it, or remove it.`);
  }
  log.push('meta.json and files: ok');

  // 2. generator
  if (fs.existsSync(path.join(dir, 'ref', 'gen.py'))) {
    const r = spawnSync('python3', ['ref/gen.py'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 120000,
      env: { ...process.env, PYTHONHASHSEED: '0', GYM_SEED: '12345' },
    });
    if (r.status !== 0) fail(`ref/gen.py failed:\n${r.stderr || r.error}`);
    log.push('gen.py: ran');
  }

  // 3. reference solution
  const solBin = compileRef(dir, 'solution.cpp', false);
  log.push('solution.cpp: compiles with no warnings');

  // 4. expected outputs, generated
  const tests = listTests(id);
  if (!tests.length) fail('no tests/*.in files');
  for (const t of tests) if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.name)) fail(`bad test name "${t.name}" (use e.g. 04-appears-once)`);
  const limits = { timeLimitMs: meta.timeLimitMs, memoryLimitMb: meta.memoryLimitMb || cfg.limits.memoryLimitMb, outputLimitBytes: cfg.limits.outputLimitBytes };
  const inputs = new Map<string, string>();
  const expected = new Map<string, string>();
  let slowest = { name: '', ms: 0 };
  for (const t of tests) {
    const input = fs.readFileSync(t.inFile, 'utf8');
    if (!input.trim()) fail(`tests/${t.name}.in is empty`);
    const r = await runBinary(solBin, input, limits);
    if (r.status !== 'ok') fail(`solution.cpp failed on ${t.name}: ${r.status}${r.signal ? ' ' + r.signal : ''}`);
    if (!r.stdout.trim()) fail(`solution.cpp printed nothing on ${t.name}`);
    fs.writeFileSync(t.outFile, r.stdout);
    inputs.set(t.name, input);
    expected.set(t.name, r.stdout);
    if (r.timeMs > slowest.ms) slowest = { name: t.name, ms: r.timeMs };
  }
  for (const f of fs.readdirSync(path.join(dir, 'tests'))) {
    if (f.endsWith('.out') && !inputs.has(f.slice(0, -4))) fs.rmSync(path.join(dir, 'tests', f)); // stale output
  }
  log.push(`expected outputs: generated for ${tests.length} tests`);

  // 5. brute force must agree
  if (fs.existsSync(path.join(dir, 'ref', 'brute.cpp'))) {
    const bin = compileRef(dir, 'brute.cpp', true);
    let compared = 0;
    for (const t of tests) {
      const r = await runBinary(bin, inputs.get(t.name)!, { ...limits, timeLimitMs: 5000 });
      if (r.status === 'tle') continue;
      if (r.status !== 'ok') fail(`brute.cpp crashed on ${t.name}`);
      if (!outputsMatch(expected.get(t.name)!, r.stdout, meta.checker)) fail(`brute.cpp and solution.cpp disagree on ${t.name}`);
      compared++;
    }
    if (compared < 5) fail(`brute.cpp finished only ${compared} tests within 5 s; at least 5 must be compared`);
    log.push(`brute.cpp: agrees on ${compared} tests`);
  }

  // 6. the naive approach must NOT pass
  if (fs.existsSync(path.join(dir, 'ref', 'naive.cpp'))) {
    const bin = compileRef(dir, 'naive.cpp', true);
    const failed: string[] = [];
    for (const t of tests) {
      const r = await runBinary(bin, inputs.get(t.name)!, limits);
      if (r.status === 'tle') failed.push(`${t.name} (TLE)`);
      else if (r.status !== 'ok' || !outputsMatch(expected.get(t.name)!, r.stdout, meta.checker)) {
        fail(`naive.cpp ${r.status === 'ok' ? 'gives a wrong answer' : 'crashes'} on ${t.name}. The naive must be correct but too slow: fix it, do not weaken it.`);
      }
    }
    if (!failed.length) fail('naive.cpp passes every test, so the constraints do not force the intended technique. Add larger tests.');
    log.push(`naive.cpp: fails on ${failed.length} tests: ${failed.join(', ')}`);
  }

  // 6b. a fix-the-bug problem (weekly set): the code he starts from (starter.cpp, starter.java for a Java coder) compiles
  // without a warning (a warning would point at the bug), fails at least one test and passes at least one (the bug
  // hides behind a case, so he has to find it)
  const starters = (['cpp', 'java'] as const).filter((lang) => fs.existsSync(starterFile(id, lang)));
  if (starters.length && !plantedBug(id)) fail('missing ref/bug.md: the line of the planted bug, what is wrong, the fix (for you only)');
  if (!starters.length && plantedBug(id)) fail('ref/bug.md names a planted bug, but there is no starter.cpp or starter.java for him to start from');
  const his = asLang(cfg.language); // with no code yet his editor opens in this language
  if (starters.length && !starters.includes(his)) fail(`he codes in ${his === 'java' ? 'Java' : 'C++'}: write the buggy program as starter.${his}, or his editor opens on an empty one`);
  for (const lang of starters) {
    const file = starterFile(id, lang);
    const name = path.basename(file);
    const c = compile(fs.readFileSync(file, 'utf8'), 'release', lang);
    if (!c.ok) fail(`${name} does not compile:\n${c.stderr}`);
    if (c.diagnostics.length) fail(`${name} compiles with warnings (none allowed: a warning points at the bug):\n${c.stderr}`);
    const failed: string[] = [];
    for (const t of tests) {
      const r = await runBinary(c.bin, inputs.get(t.name)!, limits);
      if (r.status !== 'ok' || !outputsMatch(expected.get(t.name)!, r.stdout, meta.checker)) failed.push(t.name);
    }
    if (!failed.length) fail(`${name} passes every test: the planted bug changes nothing the tests check`);
    if (failed.length === tests.length) fail(`${name} fails every test: the bug must hide behind some cases, so he has to find it`);
    log.push(`${name}: fails ${failed.length} of ${tests.length} tests: ${failed.join(', ')}`);
  }

  // 7. coverage and speed
  const samples = tests.filter((t) => t.sample);
  const hidden = tests.filter((t) => !t.sample);
  if (samples.length < 2) fail(`need at least 2 sample tests (sample-1, sample-2), found ${samples.length}`);
  if (hidden.length < 8) fail(`need at least 8 hidden tests, found ${hidden.length}`);
  // The CLI cannot read constraints, so the smallest and largest legal inputs are found by label.
  if (!hidden.some((t) => /(^|-)(min|smallest)(-|$)/.test(t.name))) fail('no hidden test labelled "min" (the smallest legal input), e.g. 02-min-n1');
  if (!hidden.some((t) => /(^|-)(max|largest)(-|$)/.test(t.name))) fail('no hidden test labelled "max" (the largest legal input), e.g. 09-max');
  const budget = 0.4 * meta.timeLimitMs;
  if (slowest.ms > budget) fail(`solution.cpp took ${slowest.ms} ms on ${slowest.name}; it must stay within 40% of the time limit (${budget} ms)`);
  log.push(`tests: ${samples.length} samples + ${hidden.length} hidden; slowest ${slowest.ms} ms of ${meta.timeLimitMs} ms`);

  // 8. ready
  writeJson(path.join(dir, 'meta.json'), { ...meta, status: 'ready' });
  log.push('status: ready');
  return { id, lines: log };
}

export { BuildError };
