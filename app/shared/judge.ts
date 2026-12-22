// The local judge: compile, run under limits, compare. Deterministic; never talks to Claude.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LC_JAVA_DRIVER, LC_JAVA_IMPORTS, lcMatch, splitAnswer } from './leetcode';
import { APP_DIR, loadConfig, listTests, loadMeta, Lang, SOURCE, Verdict, Meta, TestCase } from './store';

// All language settings live here so another language can be added without a redesign.
export const LANG = {
  id: 'cpp',
  source: 'main.cpp',
  compiler: () => loadConfig().paths.gpp || defaultCompiler(),
  // macOS: Homebrew's GCC cannot always link the sanitizers (g++-13 and 14 fail there); Apple's clang always can
  sanitizeCompiler: () => (process.platform === 'darwin' ? '/usr/bin/clang++' : LANG.compiler()),
  release: ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Wshadow'],
  sanitize: ['-std=c++17', '-O1', '-g', '-fsanitize=address,undefined', '-fno-omit-frame-pointer'],
  debug: ['-std=c++17', '-O0', '-g'], // the debugger (shared/debug.ts): every line and variable kept
  pchHeader: 'bits/stdc++.h',
};

let brewGcc: string | null | undefined;
/** macOS: the newest Homebrew GCC (g++-15, ...), or null. Apple's own g++ is clang, and its cin stays slow even with
 *  sync_with_stdio(false): 500 ms against GCC's 36 ms on the same 3 MB input (GitHub's macos-15 runner, 2026-12-14). */
export function homebrewGcc(): string | null {
  if (brewGcc === undefined) {
    const found = ['/opt/homebrew/bin', '/usr/local/bin'].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /^g\+\+-\d+$/.test(f)).map((f) => path.join(d, f)) : []));
    const major = (f: string) => Number(f.slice(f.lastIndexOf('-') + 1));
    brewGcc = found.sort((a, b) => major(b) - major(a))[0] ?? null;
  }
  return brewGcc;
}
const defaultCompiler = () => (process.platform === 'darwin' && homebrewGcc()) || 'g++';

// Java: javac builds Main.class, runBinary starts it on the JVM (heap capped with -Xmx, not with an address-space limit).
const JAVA = { compiler: 'javac', flags: ['-encoding', 'UTF-8', '-Xlint:all'] };

export const CACHE = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'dsa-gym');
const ENV = { ...process.env, LC_ALL: 'C', LANG: 'C' }; // plain ASCII quotes in compiler messages

export interface Diagnostic {
  line: number;
  col: number;
  severity: 'warning' | 'error';
  message: string;
  text: string; // "main.cpp:25:23: warning: …" (javac: "Main.java:25: warning: …")
}

export interface CompileResult {
  ok: boolean;
  bin: string;
  diagnostics: Diagnostic[];
  stderr: string;
  cached: boolean;
  ms: number;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);

const versions = new Map<string, string>();
function compilerVersion(cxx = LANG.compiler()): string {
  if (!versions.has(cxx)) versions.set(cxx, execFileSync(cxx, ['--version'], { encoding: 'utf8' }).split('\n')[0]);
  return versions.get(cxx)!;
}

/** How to get a language's compiler on this computer, and whether it is here. */
export const INSTALL: Record<Lang, string> = process.platform === 'darwin'
  ? { cpp: 'brew install gcc', java: 'brew install --cask temurin' }
  : { cpp: 'sudo apt install g++', java: 'sudo apt install openjdk-21-jdk' };
export function hasCompiler(lang: Lang): boolean {
  try {
    return !!compilerVersion(lang === 'java' ? JAVA.compiler : LANG.compiler());
  } catch {
    return false;
  }
}

/** clang has no bits/stdc++.h (it comes with GCC's library), and on macOS g++ is clang: the judge brings one. */
const isClang = (cxx: string) => /clang/i.test(compilerVersion(cxx));
const CLANG_INCLUDE = path.join(APP_DIR, 'shared', 'include');

/** Precompile bits/stdc++.h once with the exact release flags; returns the include dir, or null. */
function pchDir(): string | null {
  if (isClang(LANG.compiler())) return null; // clang reads a .gch only for -include, never beside an #include as GCC does
  const dir = path.join(CACHE, 'pch-' + sha(compilerVersion() + LANG.release.join(' ')));
  const gch = path.join(dir, LANG.pchHeader + '.gch');
  if (fs.existsSync(gch)) return dir;
  try {
    fs.mkdirSync(path.dirname(gch), { recursive: true });
    const probe = spawnSync(LANG.compiler(), ['-std=c++17', '-x', 'c++', '-H', '-fsyntax-only', '-'], {
      input: `#include <${LANG.pchHeader}>\n`,
      encoding: 'utf8',
      env: ENV,
    });
    const header = /^\. (\S*bits\/stdc\+\+\.h)$/m.exec(probe.stderr)?.[1];
    if (!header) return null;
    const tmp = `${gch}.${process.pid}.tmp`;
    const r = spawnSync(LANG.compiler(), [...LANG.release, '-x', 'c++-header', header, '-o', tmp], { env: ENV });
    if (r.status !== 0) return null;
    fs.renameSync(tmp, gch);
    return dir;
  } catch {
    return null; // slower compiles, same results
  }
}

function parseDiagnostics(stderr: string, lang: Lang = 'cpp'): Diagnostic[] {
  const out: Diagnostic[] = [];
  const src = SOURCE[lang].replace('.', '\\.');
  // javac prints no column: it is the caret two lines below the message
  const re = lang === 'java'
    ? new RegExp(`^${src}:(\\d+)():? (warning|error): (.*)$`)
    : new RegExp(`^${src}:(\\d+):(\\d+): (warning|error|fatal error): (.*)$`);
  const lines = stderr.split('\n');
  lines.forEach((text, i) => {
    const m = re.exec(text);
    if (m) {
      out.push({
        line: Number(m[1]),
        col: m[2] ? Number(m[2]) : Math.max(1, (lines[i + 2] ?? '').indexOf('^') + 1),
        severity: m[3] === 'warning' ? 'warning' : 'error',
        message: m[4],
        text,
      });
    }
  });
  return out;
}

/** Move a finished build into the cache. */
function moveIntoPlace(work: string, dir: string) {
  try {
    fs.renameSync(work, dir);
  } catch {
    // the same code is in place already (compiled at the same time), or an older version left a half-built folder
    if (fs.existsSync(path.join(dir, 'result.json'))) fs.rmSync(work, { recursive: true, force: true });
    else {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(work, dir);
    }
  }
}

/** A cache hit marks its program as in use: shared/cleanup.ts deletes the programs unused for 2 days. */
function touch(dir: string) {
  try {
    const now = new Date();
    fs.utimesSync(dir, now, now);
  } catch {
    /* a read-only cache: the program may just go sooner */
  }
}

/** Compile `code`. Results are cached by a hash of the code, so Submit right after Run is instant. */
export function compile(code: string, mode: 'release' | 'sanitize' | 'debug' = 'release', lang: Lang = 'cpp'): CompileResult {
  if (lang === 'java') return compileJava(code, mode === 'debug');
  const t0 = Date.now();
  const flags = LANG[mode];
  const cxx = mode === 'sanitize' ? LANG.sanitizeCompiler() : LANG.compiler();
  const dir = path.join(CACHE, 'bin', sha([compilerVersion(cxx), mode, flags.join(' '), code].join('\0')));
  const bin = path.join(dir, 'main');
  const resultFile = path.join(dir, 'result.json');
  if (fs.existsSync(resultFile)) {
    const saved = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    touch(dir);
    return { ...saved, bin, cached: true, ms: Date.now() - t0 };
  }
  // built in a folder of its own, then moved into place whole: two windows or test files may compile the same code at
  // once, and one must never run a binary while the other rewrites it
  const work = `${dir}.${process.pid}.tmp`;
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, LANG.source), code);
  const args = [...flags];
  if (isClang(cxx)) args.push('-I', CLANG_INCLUDE);
  if (mode === 'release') {
    const pch = pchDir();
    if (pch) args.push('-I', pch);
  } else {
    args.push(`-ffile-prefix-map=${work}=.`);
  }
  args.push(LANG.source, '-o', 'main');
  const r = spawnSync(cxx, args, { cwd: work, encoding: 'utf8', env: ENV, timeout: 60000 });
  const stderr = r.stderr || String(r.error || '');
  const saved = { ok: r.status === 0, diagnostics: parseDiagnostics(stderr), stderr };
  fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(saved));
  moveIntoPlace(work, dir);
  return { ...saved, bin, cached: false, ms: Date.now() - t0 };
}

function compileJava(code: string, debug = false): CompileResult {
  const t0 = Date.now();
  const flags = debug ? [...JAVA.flags, '-g'] : JAVA.flags; // -g: local variables for the debugger
  let version: string;
  try {
    version = compilerVersion(JAVA.compiler);
  } catch {
    // thrown, not a compile error: a Submit on a computer without Java must not count as his wrong answer
    throw new Error(`Java was not found. Install it with: ${INSTALL.java}`);
  }
  const dir = path.join(CACHE, 'bin', sha([version, flags.join(' '), code].join('\0')));
  const bin = path.join(dir, 'Main.class');
  const resultFile = path.join(dir, 'result.json');
  if (fs.existsSync(resultFile)) {
    const saved = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    touch(dir);
    return { ...saved, bin, cached: true, ms: Date.now() - t0 };
  }
  const work = `${dir}.${process.pid}.tmp`; // moved into place whole, as in compile()
  fs.mkdirSync(work, { recursive: true });
  const [his, driver] = code.split(LC_JAVA_DRIVER); // a LeetCode class Solution: the generated class Main is a second file
  const files = [SOURCE.java, ...(driver ? ['GymMain.java'] : [])];
  fs.writeFileSync(path.join(work, SOURCE.java), his);
  if (driver) fs.writeFileSync(path.join(work, files[1]), driver);
  const r = spawnSync(JAVA.compiler, [...flags, ...(driver ? ['-Xlint:-auxiliaryclass'] : []), ...files], { cwd: work, encoding: 'utf8', env: ENV, timeout: 60000 });
  let stderr = r.stderr || String(r.error || '');
  if (driver) { // his line 1 as he typed it, and the caret under it moved back with it
    const lines = stderr.split('\n');
    lines.forEach((l, i) => {
      if (!l.startsWith(LC_JAVA_IMPORTS)) return;
      lines[i] = l.slice(LC_JAVA_IMPORTS.length);
      if (/^ *\^/.test(lines[i + 1] ?? '')) lines[i + 1] = lines[i + 1].slice(LC_JAVA_IMPORTS.length);
    });
    stderr = lines.join('\n');
  }
  const ok = r.status === 0 && fs.existsSync(path.join(work, 'Main.class'));
  const saved = { ok, diagnostics: parseDiagnostics(stderr, 'java'), stderr: ok || stderr ? stderr : 'Main.java must declare: public class Main' };
  fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(saved));
  moveIntoPlace(work, dir);
  return { ...saved, bin, cached: false, ms: Date.now() - t0 };
}

// ---- running ---------------------------------------------------------------

export interface RunResult {
  status: 'ok' | 'tle' | 're' | 'ole';
  stdout: string;
  stderr: string;
  timeMs: number;
  exitCode: number | null;
  signal: string | null;
}

export interface Limits {
  timeLimitMs: number;
  memoryLimitMb: number | null; // null: no address-space limit (sanitizer builds)
  outputLimitBytes: number;
}

let bwrapOk: boolean | null = null;
export function haveBwrap(): boolean {
  if (bwrapOk === null) {
    const r = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-net', '--die-with-parent', 'true']);
    bwrapOk = r.status === 0;
  }
  return bwrapOk;
}

/** Run a binary (or a Java Main.class) in a fresh temp dir with stdin from `input`, under time, memory and output limits. */
export function runBinary(bin: string, input: string | Buffer, limits: Limits, env?: NodeJS.ProcessEnv): Promise<RunResult> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-run-'));
  const cmd: string[] = [];
  if (haveBwrap()) {
    // No network, read-only filesystem except the temp dir.
    cmd.push('bwrap', '--ro-bind', '/', '/', '--bind', work, work, '--chdir', work, '--unshare-net', '--die-with-parent', '--');
  } else if (process.platform === 'darwin') {
    // macOS: the same rules through Seatbelt (sandbox-exec). Its paths are real ones: /var is a link to /private/var.
    const writable = `(subpath ${JSON.stringify(fs.realpathSync(work))}) (literal "/dev/null")`;
    cmd.push('/usr/bin/sandbox-exec', '-p', `(version 1)(allow default)(deny network*)(deny file-write* (require-not (require-any ${writable})))`);
  }
  if (bin.endsWith('.class')) {
    // the JVM reserves far more address space than it uses, so the heap cap replaces prlimit --as
    cmd.push('java', '-XX:-UsePerfData', '-Xss256m', ...(limits.memoryLimitMb ? [`-Xmx${limits.memoryLimitMb}m`] : []), '-cp', path.dirname(bin), 'Main');
  } else {
    // shortcut: macOS has no prlimit and does not enforce an address-space limit, so a Mac judges C++ without the memory
    // limit; upgrade to a peak-memory check (wait4's ru_maxrss) if memory limits matter on a Mac
    if (limits.memoryLimitMb && process.platform !== 'darwin') cmd.push('prlimit', `--as=${limits.memoryLimitMb * 1024 * 1024}`, '--');
    cmd.push(bin);
  }

  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const child = spawn(cmd[0], cmd.slice(1), { cwd: work, detached: true, stdio: ['pipe', 'pipe', 'pipe'], env });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let killedFor: 'tle' | 'ole' | null = null;
    const killGroup = (why: 'tle' | 'ole') => {
      if (killedFor) return;
      killedFor = why;
      try {
        process.kill(-child.pid!, 'SIGKILL'); // the whole process group
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => killGroup('tle'), limits.timeLimitMs);
    child.stdout.on('data', (d: Buffer) => {
      outBytes += d.length;
      if (outBytes > limits.outputLimitBytes) killGroup('ole');
      else out.push(d);
    });
    child.stderr.on('data', (d: Buffer) => {
      errBytes += d.length;
      if (errBytes <= 256 * 1024) err.push(d);
    });
    child.stdin.on('error', () => {}); // program exited without reading its input
    child.stdin.end(input);
    child.on('error', (e) => {
      clearTimeout(timer);
      fs.rmSync(work, { recursive: true, force: true });
      resolve({ status: 're', stdout: '', stderr: String(e), timeMs: 0, exitCode: null, signal: null });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const timeMs = Number((process.hrtime.bigint() - t0) / 1000000n);
      fs.rmSync(work, { recursive: true, force: true });
      // bwrap reports a signalled child as exit code 128 + signal number
      let sig: string | null = signal;
      if (!sig && code !== null && code > 128) {
        sig = Object.entries(os.constants.signals).find(([, n]) => n === code - 128)?.[0] ?? null;
      }
      const status = killedFor ?? (code === 0 ? 'ok' : 're');
      resolve({
        status,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        timeMs,
        exitCode: code,
        signal: killedFor ? null : sig,
      });
    });
  });
}

// ---- comparing -------------------------------------------------------------

export function outputsMatch(expected: string, got: string, checker: Meta['checker'] = 'tokens'): boolean {
  if (checker === 'lines') {
    const norm = (s: string) => s.replace(/[ \t\r]+$/gm, '').replace(/\n+$/, '');
    return norm(expected) === norm(got);
  }
  const a = expected.split(/\s+/).filter(Boolean);
  const b = got.split(/\s+/).filter(Boolean);
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

// ---- judging a problem -----------------------------------------------------

export interface TestResult {
  name: string;
  sample: boolean;
  status: 'pass' | 'wa' | 'tle' | 're' | 'skipped';
  timeMs: number;
  detail?: string; // signal name, exit code, or "output limit exceeded"
  got?: string;
  stderr?: string;
  prints?: string; // a LeetCode problem: what his code printed besides the answer (stdout before the answer, plus stderr)
}

export interface JudgeResult {
  verdict: Verdict;
  compiled: boolean;
  diagnostics: Diagnostic[];
  compileOutput: string;
  compileMs: number;
  tests: TestResult[];
  passed: number;
  total: number;
  firstFail: string | null;
  maxTimeMs: number;
  sanitizer?: string; // first sanitizer report for the first RE
}

const clip = (s: string, n = 20000) => (s.length > n ? s.slice(0, n) + '\n…(truncated)' : s);

function describeCrash(r: RunResult): string {
  if (r.status === 'ole') return 'output limit exceeded';
  if (r.signal) return r.signal;
  return `exit code ${r.exitCode}`;
}

function limitsFor(meta: Pick<Meta, 'timeLimitMs' | 'memoryLimitMb'>): Limits {
  const c = loadConfig().limits;
  return {
    timeLimitMs: meta.timeLimitMs || c.timeLimitMs,
    memoryLimitMb: meta.memoryLimitMb || c.memoryLimitMb,
    outputLimitBytes: c.outputLimitBytes,
  };
}

export async function runOneTest(bin: string, input: string, expected: string | null, meta: Meta, name: string, sample: boolean): Promise<TestResult> {
  const r = await runBinary(bin, input, limitsFor(meta));
  if (meta.checker === 'leetcode') {
    // the hidden main() prints the answer after a marker line; everything else is his debug printing
    const { answer, prints } = splitAnswer(r.stdout, r.stderr);
    const base = { name, sample, timeMs: r.timeMs, got: answer ?? '', prints: clip(prints, 8000) };
    if (r.status === 'tle') return { ...base, status: 'tle' };
    if (r.status !== 'ok') return { ...base, status: 're', detail: describeCrash(r) };
    if (answer === null) return { ...base, status: 're', detail: 'the program ended before his function returned' };
    if (expected !== null && !lcMatch(expected, answer, !!meta.source?.anyOrder)) return { ...base, status: 'wa' };
    return { ...base, status: 'pass' };
  }
  const base = { name, sample, timeMs: r.timeMs, got: clip(r.stdout), stderr: clip(r.stderr, 4000) };
  if (r.status === 'tle') return { ...base, status: 'tle' };
  if (r.status !== 'ok') return { ...base, status: 're', detail: describeCrash(r) };
  if (expected !== null && !outputsMatch(expected, r.stdout, meta.checker)) return { ...base, status: 'wa' };
  return { ...base, status: 'pass' };
}

/** macOS: turn raw frames of the judged program, "#0 0x… (/…/main:arm64+0x100000b8c)", into "#0 0x… in main main.cpp:9". */
function symbolizeMac(bin: string, stderr: string): string {
  const frame = /\(\S*\/main(?::\w+)?\+(0x[0-9a-f]+)\)/;
  const lines = stderr.split('\n');
  // an offset from the start of the program or from address 0: an executable's code starts at 0x100000000
  const addrs = lines.map((l) => frame.exec(l)?.[1]).filter((o): o is string => !!o).map((o) => '0x' + (BigInt(o) < 0x100000000n ? BigInt(o) + 0x100000000n : BigInt(o)).toString(16));
  if (!addrs.length) return stderr;
  const dwarf = `${bin}.dSYM/Contents/Resources/DWARF/main`; // clang writes it when it compiles and links with -g
  const out = spawnSync('atos', ['-o', fs.existsSync(dwarf) ? dwarf : bin, ...addrs], { encoding: 'utf8', timeout: 10000 }).stdout?.split('\n') ?? [];
  let i = 0;
  return lines
    .map((l) => {
      if (!frame.test(l)) return l;
      const m = /^(.+?) \(in .*\((main\.cpp:\d+)\)/.exec(out[i++] ?? ''); // "main (in main) (main.cpp:9)"
      return m ? l.replace(frame, `in ${m[1]} ${m[2]}`) : l;
    })
    .join('\n');
}

/** Re-run a crashing test on a sanitizer build and return the first report (it names the line). */
export async function sanitizerReport(code: string, input: string): Promise<string | undefined> {
  const c = compile(code, 'sanitize');
  if (!c.ok) return undefined;
  // No address-space limit here: ASan cannot start under one.
  // macOS: ASan finds lines through atos attached to the crashed program, which needs debugging rights (a password
  // prompt, or nothing on CI): it prints raw frames instead, and they are looked up in the build's debug symbols here
  const mac = process.platform === 'darwin';
  const r = await runBinary(c.bin, input, { timeLimitMs: 10000, memoryLimitMb: null, outputLimitBytes: 1024 * 1024 }, mac ? { ...process.env, ASAN_OPTIONS: 'symbolize=0' } : undefined);
  const lines = (mac ? symbolizeMac(c.bin, r.stderr) : r.stderr).split('\n');
  const start = lines.findIndex((l) => /runtime error:|ERROR: AddressSanitizer|ERROR: LeakSanitizer/.test(l));
  if (start < 0) return undefined;
  const keep: string[] = [lines[start].replace(/^=+\d+=+/, '').trim()];
  for (const l of lines.slice(start + 1)) {
    if (/^SUMMARY:/.test(l)) break;
    if (/main\.cpp:\d+/.test(l) && keep.length < 6) keep.push(l.trim());
  }
  return keep.join('\n');
}

/**
 * Judge `code` against a problem. `which` = 'samples' (Run) or 'all' (Submit).
 * After a WA or RE it keeps going so "passed k of n" is real; it stops at the first TLE.
 */
export async function judge(problemId: string, code: string, which: 'samples' | 'all', lang: Lang = 'cpp'): Promise<JudgeResult> {
  const meta = loadMeta(problemId);
  const tests = listTests(problemId).filter((t) => which === 'all' || t.sample);
  return judgeTests(meta, code, tests, lang);
}

export async function judgeTests(meta: Meta, code: string, tests: TestCase[], lang: Lang = 'cpp'): Promise<JudgeResult> {
  const c = compile(code, 'release', lang);
  const res: JudgeResult = {
    verdict: 'CE',
    compiled: c.ok,
    diagnostics: c.diagnostics,
    compileOutput: c.stderr,
    compileMs: c.ms,
    tests: [],
    passed: 0,
    total: tests.length,
    firstFail: null,
    maxTimeMs: 0,
  };
  if (!c.ok) return res;

  let stopped = false;
  for (const t of tests) {
    if (stopped) {
      res.tests.push({ name: t.name, sample: t.sample, status: 'skipped', timeMs: 0 });
      continue;
    }
    const input = fs.readFileSync(t.inFile, 'utf8');
    const expected = fs.readFileSync(t.outFile, 'utf8');
    const r = await runOneTest(c.bin, input, expected, meta, t.name, t.sample);
    res.tests.push(r);
    res.maxTimeMs = Math.max(res.maxTimeMs, r.timeMs);
    if (r.status === 'pass') res.passed++;
    else if (!res.firstFail) res.firstFail = t.name;
    // Java needs no sanitizer: its exception and stack trace are already in stderr
    if (r.status === 're' && lang === 'cpp' && res.sanitizer === undefined && r.detail !== 'output limit exceeded') {
      res.sanitizer = (await sanitizerReport(code, input)) ?? '';
    }
    if (r.status === 'tle') stopped = true;
  }
  const first = res.tests.find((t) => t.status !== 'pass');
  res.verdict = !first ? 'AC' : first.status === 'tle' ? 'TLE' : first.status === 're' ? 'RE' : 'WA';
  if (!res.sanitizer) delete res.sanitizer;
  return res;
}

// One judge job at a time; the rest queue behind it.
let chain: Promise<unknown> = Promise.resolve();
export function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.then(job, job);
  chain = next.catch(() => {});
  return next;
}
