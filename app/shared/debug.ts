// The debugger: one session at a time, in the same sandbox as the judge. C++: gdb's machine interface (MI2) on a -O0 -g
// build. Java: jdb on a javac -g build, attached to the JVM over JDWP. Breakpoints, continue, step over / into / out,
// pause, the call stack, each frame's variables, and an expression box.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { haveBwrap } from './judge';

// ---- the MI output syntax --------------------------------------------------

type MiValue = string | MiValue[] | { [key: string]: MiValue };
export interface MiRecord { token?: number; kind: string; cls: string; data: { [key: string]: MiValue } }

/** One line of gdb's MI output, e.g. `12^done,bkpt={number="1",line="5"}` or `*stopped,reason="exited-normally"`. Null: not a record. */
export function parseMi(line: string): MiRecord | null {
  const m = /^(\d*)([\^*=~&@])/.exec(line);
  if (!m) return null;
  let i = m[0].length;
  const cstring = (): string => {
    let out = '';
    i++; // the opening quote
    while (i < line.length && line[i] !== '"') {
      if (line[i] === '\\') {
        const c = line[++i];
        out += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c;
      } else out += line[i];
      i++;
    }
    i++; // the closing quote
    return out;
  };
  const value = (): MiValue => {
    if (line[i] === '"') return cstring();
    const close = line[i] === '{' ? '}' : ']';
    const isTuple = close === '}';
    i++;
    const obj: { [key: string]: MiValue } = {};
    const arr: MiValue[] = [];
    while (i < line.length && line[i] !== close) {
      if (line[i] === ',') { i++; continue; }
      if (/[\w-]/.test(line[i])) { // a result: name=value (in a list, the names repeat and are dropped)
        const eq = line.indexOf('=', i);
        const key = line.slice(i, eq);
        i = eq + 1;
        const v = value();
        if (isTuple) obj[key] = v;
        else arr.push(v);
      } else arr.push(value());
    }
    i++;
    return isTuple ? obj : arr;
  };
  if (m[2] === '~' || m[2] === '&' || m[2] === '@') return { kind: m[2], cls: line[i] === '"' ? cstring() : '', data: {} };
  const cls = /^[\w-]+/.exec(line.slice(i))?.[0] ?? '';
  i += cls.length;
  const data: { [key: string]: MiValue } = {};
  while (line[i] === ',') {
    i++;
    const eq = line.indexOf('=', i);
    const key = line.slice(i, eq);
    i = eq + 1;
    data[key] = value();
  }
  return { token: m[1] ? Number(m[1]) : undefined, kind: m[2], cls, data };
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + ' …' : s);

// ---- the session -------------------------------------------------------------

export interface DebugFrame { level: number; func: string; file: string; line: number; mine: boolean } // mine: in his main.cpp / Main.java
export interface DebugVar { name: string; value: string; arg: boolean }
export interface DebugState {
  status: 'paused' | 'exited';
  // why it stopped: breakpoint, step, finish, pause, signal (a crash or an uncaught exception, paused on its line), exited
  reason: 'breakpoint' | 'step' | 'finish' | 'pause' | 'signal' | 'exited';
  signal?: string; // "SIGSEGV, Segmentation fault", "java.lang.ArrayIndexOutOfBoundsException"
  exitCode?: number | null;
  returned?: string; // C++ Step out: what the function returned
  frames: DebugFrame[]; // [0] is where it stopped
  frame: number; // the frame shown: the innermost one in his file
  vars: DebugVar[]; // the shown frame's arguments and locals
  stdout: string;
  stderr: string;
}

export type DebugAction = 'continue' | 'next' | 'step' | 'finish';
const OUTPUT_LIMIT = 8 * 1024 * 1024; // bytes his program may write (RLIMIT_FSIZE: past it, SIGXFSZ)
const IDLE_MS = 30 * 60 * 1000; // a forgotten session goes after half an hour

/** A debugger process in the sandbox, its idle timer, and his program's output files. */
abstract class Session {
  protected proc: ChildProcess;
  private idle: NodeJS.Timeout | null = null;
  busy = false; // a run or a step is under way
  dead = false;

  constructor(cmd: string[], readonly work: string) {
    // his program inherits the file-size cap: the debuggers write no files themselves
    cmd = ['prlimit', `--fsize=${OUTPUT_LIMIT}`, '--', ...cmd];
    // the judge's sandbox, plus its own /proc: gdb writes breakpoints through /proc/<pid>/mem, which --ro-bind / leaves read-only
    if (haveBwrap()) cmd.unshift('bwrap', '--ro-bind', '/', '/', '--unshare-pid', '--proc', '/proc', '--dev', '/dev', '--bind', work, work, '--chdir', work, '--unshare-net', '--die-with-parent', '--');
    this.proc = spawn(cmd[0], cmd.slice(1), { cwd: work, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout!.setEncoding('utf8');
    this.proc.stdout!.on('data', (d: string) => this.onData(d));
    this.proc.stderr!.on('data', () => {});
    this.proc.on('close', () => this.gone());
    this.proc.on('error', () => this.gone());
    this.touch();
  }

  protected abstract onData(d: string): void;
  abstract start(lines: number[]): Promise<DebugState>;
  abstract step(action: DebugAction, lines: number[]): Promise<DebugState>;
  abstract vars(frame: number): Promise<DebugVar[]>;
  abstract evaluate(expr: string, frame: number): Promise<string>;
  abstract interrupt(): void;

  protected gone() {
    if (this.dead) return;
    this.dead = true;
    if (this.idle) clearTimeout(this.idle);
  }

  touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.kill(), IDLE_MS);
    this.idle.unref();
  }

  protected output(file: string) {
    try {
      const s = fs.readFileSync(path.join(this.work, file), 'utf8');
      return s.length > 20000 ? '…' + s.slice(-20000) : s;
    } catch {
      return '';
    }
  }

  protected base() {
    return { frames: [] as DebugFrame[], frame: 0, vars: [] as DebugVar[], stdout: this.output('out.txt'), stderr: this.output('err.txt') };
  }

  kill() {
    if (!this.dead) {
      try {
        process.kill(-this.proc.pid!, 'SIGKILL'); // the debugger, the sandbox and his program
      } catch {
        /* already gone */
      }
      this.gone();
    }
    fs.rmSync(this.work, { recursive: true, force: true });
  }
}

// ---- C++: gdb ------------------------------------------------------------------

const GDB_EXEC: Record<DebugAction, string> = { continue: '-exec-continue', next: '-exec-next', step: '-exec-step', finish: '-exec-finish' };

class Gdb extends Session {
  private buf = '';
  private next = 1;
  private replies = new Map<number, { resolve(r: MiRecord): void; reject(e: Error): void }>();
  private onStop: ((r: MiRecord) => void) | null = null;
  private bps = new Map<number, string>(); // his line -> gdb's breakpoint number

  constructor(bin: string, work: string) {
    super(['gdb', '--interpreter=mi2', '--nx', '-q', bin], work);
  }

  protected onData(d: string) {
    this.buf += d;
    let at;
    while ((at = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, at).replace(/\r$/, '');
      this.buf = this.buf.slice(at + 1);
      this.onLine(line);
    }
  }

  private onLine(line: string) {
    const r = parseMi(line);
    if (!r) return;
    if (r.kind === '^' && r.token !== undefined) {
      const w = this.replies.get(r.token);
      this.replies.delete(r.token);
      if (r.cls === 'error') w?.reject(new Error(String(r.data.msg ?? 'gdb error')));
      else w?.resolve(r);
    } else if (r.kind === '*' && r.cls === 'stopped') {
      const w = this.onStop;
      this.onStop = null;
      w?.(r);
    }
  }

  protected gone() {
    if (this.dead) return;
    super.gone();
    for (const w of this.replies.values()) w.reject(new Error('the debugger stopped'));
    this.replies.clear();
    this.onStop?.({ kind: '*', cls: 'stopped', data: { reason: 'exited' } });
    this.onStop = null;
  }

  private cmd(text: string): Promise<MiRecord> {
    if (this.dead) return Promise.reject(new Error('the debugger stopped'));
    const token = this.next++;
    return new Promise((resolve, reject) => {
      this.replies.set(token, { resolve, reject });
      this.proc.stdin!.write(`${token}${text}\n`);
    });
  }

  /** An exec command (run, continue, a step): resolves at the next *stopped. */
  private async exec(text: string): Promise<MiRecord> {
    const stopped = new Promise<MiRecord>((resolve) => { this.onStop = resolve; });
    try {
      await this.cmd(text);
    } catch (e) {
      this.onStop = null;
      throw e;
    }
    return stopped;
  }

  /** Make gdb's breakpoints the lines he has marked. A line with no code moves to the next line that has some (gdb's rule). */
  private async setBreakpoints(lines: number[]) {
    const want = new Set(lines);
    for (const [line, n] of this.bps) {
      if (!want.has(line)) {
        this.bps.delete(line);
        await this.cmd(`-break-delete ${n}`).catch(() => {});
      }
    }
    for (const line of want) {
      if (this.bps.has(line)) continue;
      const r = await this.cmd(`-break-insert main.cpp:${line}`).catch(() => null); // past the last line of code: no breakpoint
      const bkpt = r?.data.bkpt as { number?: string } | undefined;
      if (bkpt?.number) this.bps.set(line, bkpt.number);
    }
  }

  async start(lines: number[]) {
    await this.cmd('-gdb-set mi-async on'); // Pause needs gdb to take commands while his program runs
    await this.cmd('-gdb-set print elements 200');
    // Step into goes into his functions, never into the standard library or the LeetCode driver's helpers
    await this.cmd(`-interpreter-exec console ${quote('skip -rfu ^(std|__gnu_cxx|__cxx|gym_lc)::')}`);
    await this.setBreakpoints(lines);
    await this.cmd('-exec-arguments < in.txt > out.txt 2> err.txt');
    return this.state(await this.exec('-exec-run'));
  }

  async step(action: DebugAction, lines: number[]) {
    await this.setBreakpoints(lines);
    // an error (Step out of main(), say) leaves the session paused where it was
    return this.state(await this.exec(GDB_EXEC[action]));
  }

  async vars(frame: number): Promise<DebugVar[]> {
    const r = await this.cmd(`-stack-list-variables --thread 1 --frame ${frame} --all-values`);
    return ((r.data.variables ?? []) as { name: string; value?: string; arg?: string }[])
      .map((v) => ({ name: v.name, value: clip(v.value ?? '', 4000), arg: v.arg === '1' }));
  }

  async evaluate(expr: string, frame: number): Promise<string> {
    const r = await this.cmd(`-data-evaluate-expression --thread 1 --frame ${frame} ${quote(expr)}`);
    return clip(String(r.data.value ?? ''), 4000);
  }

  /** The state after a *stopped record: where, why, the stack, and the shown frame's variables. */
  private async state(stop: MiRecord): Promise<DebugState> {
    const d = stop.data as { [key: string]: string };
    const base = this.base();
    if (d.reason?.startsWith('exited') || this.dead) {
      const signal = d.reason === 'exited-signalled' ? `${d['signal-name']}, ${d['signal-meaning']}` : undefined;
      const exitCode = d.reason === 'exited-normally' ? 0 : d['exit-code'] ? parseInt(d['exit-code'], 8) : null; // MI gives the code in octal
      this.kill();
      return { ...base, status: 'exited', reason: 'exited', signal, exitCode };
    }
    const r = await this.cmd('-stack-list-frames');
    // the debug build maps its folder to ".", so gdb names his file ./main.cpp
    const frames = ((r.data.stack ?? []) as { level: string; func?: string; file?: string; line?: string }[]).map((f) => {
      const file = (f.file ?? '').replace(/^\.\//, '');
      return { level: Number(f.level), func: f.func ?? '??', file, line: Number(f.line ?? 0), mine: file === 'main.cpp' };
    });
    const frame = Math.max(0, frames.findIndex((f) => f.mine));
    const reason = d.reason === 'breakpoint-hit' ? 'breakpoint'
      : d.reason === 'function-finished' ? 'finish'
      : d.reason === 'signal-received' ? (d['signal-name'] === 'SIGINT' ? 'pause' : 'signal')
      : 'step';
    return {
      ...base, status: 'paused', reason, frames, frame, vars: frames.length ? await this.vars(frame) : [],
      ...(reason === 'signal' ? { signal: `${d['signal-name']}, ${d['signal-meaning']}` } : {}),
      ...(d['return-value'] !== undefined ? { returned: clip(d['return-value'], 4000) } : {}),
    };
  }

  interrupt() {
    if (!this.dead) this.proc.stdin!.write('-exec-interrupt\n');
  }
}

// ---- Java: jdb -------------------------------------------------------------------

// jdb is a console: each command is answered by text and then a prompt ("main[1] " with a current thread, "> " without).
// Its answers come asynchronously, so a command is sent only once the last one's prompt is back.
const PROMPT = /(?:^|\n)(?:\S+\[\d+\]|>) $/;
const EVENT = /(Breakpoint hit:|Step completed:|Exception occurred:)([^\n]*)\n[\s\S]*\n\S+\[\d+\] $/;
const JDB_EXEC: Record<DebugAction, string> = { continue: 'cont', next: 'next', step: 'step', finish: 'step up' };

export function parseJdbVars(text: string): DebugVar[] {
  const out: DebugVar[] = [];
  let arg = false;
  for (const line of text.split('\n')) {
    if (/^Method arguments:/.test(line)) arg = true;
    else if (/^Local variables:/.test(line)) arg = false;
    else {
      const m = /^(\w+) = (.*)$/.exec(line.trim());
      if (m) out.push({ name: m[1], value: m[2], arg });
    }
  }
  return out;
}

export function parseJdbFrames(text: string): DebugFrame[] {
  return [...text.matchAll(/\[(\d+)\] (\S+) \(([^:)]*)(?::([\d,]+))?\)/g)].map((m) => ({
    level: Number(m[1]) - 1, func: m[2], file: m[3], line: Number((m[4] ?? '0').replace(/,/g, '')), mine: m[3] === 'Main.java',
  }));
}

/** `javap -p -l` of every class file -> which class each line of Main.java is in. */
export function parseJavapLines(text: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const part of text.split(/^Compiled from /m)) {
    const name = /^"Main\.java"\n[^\n]*?\b(?:class|interface|enum) ([\w$.]+)/.exec(part)?.[1];
    if (name) for (const m of part.matchAll(/^\s+line (\d+): \d+$/gm)) if (!out.has(Number(m[1]))) out.set(Number(m[1]), name);
  }
  return out;
}

class Jdb extends Session {
  private out = '';
  private waiter: { test(s: string): boolean; resolve(s: string): void } | null = null;
  private bps = new Set<number>();
  private classAt: Map<number, string>; // a line of Main.java -> its class (Solution, Main$Node): jdb wants both
  private at = 0; // jdb's current frame
  private pausing = false; // Pause sent: the waiting step answers once every thread is suspended
  private suspended = false; // paused by Pause (not by an event): Resume is jdb's `resume`

  constructor(classDir: string, work: string) {
    // the JVM waits for the go file, so it connects only once jdb listens; jdb learns of the exit through `exit.txt`
    fs.writeFileSync(path.join(work, 'run.sh'), [
      '( until [ -e go ]; do sleep 0.02; done',
      `  java -XX:-UsePerfData -Xss256m -agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=127.0.0.1:$1 -cp ${quoteSh(classDir)} Main < in.txt > out.txt 2> err.txt`,
      '  echo $? > exit.txt ) &',
      'exec jdb -listen $1',
      '',
    ].join('\n'));
    // in the sandbox the network is its own, so any port is free; outside it, a random high one
    super(['sh', 'run.sh', String(haveBwrap() ? 5005 : 20000 + Math.floor(Math.random() * 30000))], work);
    const files = fs.readdirSync(classDir).filter((f) => f.endsWith('.class')).map((f) => path.join(classDir, f));
    this.classAt = parseJavapLines(spawnSync('javap', ['-p', '-l', ...files], { encoding: 'utf8', timeout: 15000 }).stdout ?? '');
  }

  protected onData(d: string) {
    this.out += d;
    if (this.waiter?.test(this.out)) {
      const w = this.waiter;
      this.waiter = null;
      const text = this.out;
      this.out = '';
      w.resolve(text);
    }
  }

  protected gone() {
    if (this.dead) return;
    super.gone();
    const w = this.waiter;
    this.waiter = null;
    w?.resolve(this.out);
  }

  /** Wait until the output so far passes `test` (or the session ends); `ms`: give up then and take what came. */
  private until(test: (s: string) => boolean, ms = 0): Promise<string> {
    return new Promise((resolve) => {
      if (this.dead) return resolve('');
      let timer: NodeJS.Timeout | undefined;
      const done = (s: string) => { clearTimeout(timer); resolve(s); };
      this.waiter = { test, resolve: done };
      if (ms) timer = setTimeout(() => { if (this.waiter?.resolve === done) { this.waiter = null; const s = this.out; this.out = ''; done(s); } }, ms);
      if (test(this.out)) this.onData('');
    });
  }

  /** One command and its answer, prompt dropped. */
  private async cmd(text: string, quiet = false): Promise<string> {
    if (this.dead) throw new Error('the debugger stopped');
    this.out = '';
    this.proc.stdin!.write(text + '\n');
    // an answer is text then a prompt; a command that answers nothing gets half a second
    const s = await this.until((o) => PROMPT.test(o) && o.replace(/(?:\S+\[\d+\]|>) /g, '').trim() !== '', quiet ? 200 : 10000);
    return s.replace(/(?:^|\n)(?:\S+\[\d+\]|>) /g, '\n').trim();
  }

  private async setBreakpoints(lines: number[]) {
    const want = new Set(lines);
    const at = (line: number) => `${this.classAt.get(line) ?? 'Main'}:${line}`;
    for (const line of this.bps) if (!want.has(line)) { this.bps.delete(line); await this.cmd(`clear ${at(line)}`); }
    for (const line of want) if (!this.bps.has(line)) { this.bps.add(line); await this.cmd(`stop at ${at(line)}`); }
  }

  async start(lines: number[]) {
    await this.until((o) => /Listening at address/.test(o), 15000);
    fs.writeFileSync(path.join(this.work, 'go'), '');
    // "VM Started: > " comes first; jdb takes commands for the suspended JVM only once the thread prompt follows
    const hello = await this.until((o) => /VM Started:[\s\S]*\n\S+\[\d+\] $/.test(o), 15000);
    if (!/VM Started/.test(hello)) throw new Error('The JVM did not start under the debugger.');
    await this.setBreakpoints(lines);
    return this.exec('cont');
  }

  async step(action: DebugAction, lines: number[]) {
    await this.setBreakpoints(lines);
    if (action === 'continue' && this.suspended) {
      this.suspended = false;
      return this.exec('resume');
    }
    this.suspended = false;
    return this.exec(JDB_EXEC[action]);
  }

  /** Run until the next event (breakpoint, step, uncaught exception), a Pause, or the end. */
  private async exec(text: string): Promise<DebugState> {
    this.out = '';
    this.proc.stdin!.write(text + '\n');
    const s = await this.until((o) => EVENT.test(o) || /The application exited/.test(o) || (this.pausing && /All threads suspended/.test(o)));
    this.at = 0;
    if (this.pausing) {
      this.pausing = false;
      this.suspended = true;
      const threads = await this.cmd('threads');
      const main = /\(java\.lang\.Thread\)(\d+)\s+main\s/.exec(threads)?.[1] ?? '1';
      await this.cmd(`thread ${main}`, true);
      return this.state('pause');
    }
    const ev = EVENT.exec(s);
    if (!ev) {
      await this.until(() => this.dead, 3000); // jdb ends with the program; exit.txt is written just before
      const code = parseInt(this.output('exit.txt'), 10);
      const base = this.base(); // before kill(), which deletes the files
      this.kill();
      return { ...base, status: 'exited', reason: 'exited', exitCode: Number.isNaN(code) ? null : code };
    }
    if (ev[1] === 'Exception occurred:') return this.state('signal', /^\s*(\S+)/.exec(ev[2])?.[1]);
    return this.state(ev[1] === 'Breakpoint hit:' ? 'breakpoint' : text === 'step up' ? 'finish' : 'step');
  }

  private async goTo(frame: number) {
    if (frame > this.at) await this.cmd(`up ${frame - this.at}`, true); // answers with a bare prompt
    else if (frame < this.at) await this.cmd(`down ${this.at - frame}`, true);
    this.at = frame;
  }

  private async state(reason: DebugState['reason'], signal?: string): Promise<DebugState> {
    const frames = parseJdbFrames(await this.cmd('where'));
    const frame = Math.max(0, frames.findIndex((f) => f.mine));
    return { ...this.base(), status: 'paused', reason, frames, frame, vars: frames.length ? await this.vars(frame) : [], ...(signal ? { signal } : {}) };
  }

  async vars(frame: number): Promise<DebugVar[]> {
    await this.goTo(frame);
    const vars = parseJdbVars(await this.cmd('locals'));
    // jdb shows an array or an object as "instance of int[3] (id=759)": its contents read better. An array or his own
    // class: dump (elements, fields); a java.util collection or a java.lang box: print (calls toString); a Scanner and
    // the like: left as it is
    for (const v of vars) {
      const cls = /^instance of ([\w.$]+)(\[\d+\])?/.exec(v.value);
      if (!cls) continue;
      const dump = !!cls[2] || !cls[1].includes('.');
      if (!dump && (!/^java\.(util|lang)\./.test(cls[1]) || /Scanner|Reader|Stream|Random/.test(cls[1]))) continue;
      const r = await this.cmd(`${dump ? 'dump' : 'print'} ${v.name}`);
      const m = /^\S+ = ([\s\S]*)$/.exec(r.trim());
      if (m && !/Exception/.test(r)) v.value = m[1].replace(/\s*\n\s*/g, ' ').replace(/^\{ /, '{').replace(/ \}$/, '}');
    }
    return vars.map((v) => ({ ...v, value: clip(v.value, 4000) }));
  }

  async evaluate(expr: string, frame: number): Promise<string> {
    await this.goTo(frame);
    const r = await this.cmd(`print ${expr}`);
    const err = /(?:Exception|Error)[^\n:]*: ([^\n]*)/.exec(r);
    if (err) throw new Error(err[1]);
    return clip(r.slice(r.indexOf(' = ') + 3), 4000);
  }

  interrupt() {
    if (this.dead) return;
    this.pausing = true;
    this.proc.stdin!.write('suspend\n');
  }
}

const quoteSh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

// ---- one session at a time -------------------------------------------------

let session: Session | null = null;

function current(): Session {
  if (!session || session.dead) throw new Error('No debug session: start one with Debug.');
  session.touch();
  return session;
}

/** Start his program under the debugger, with `input` on stdin, stopping at `lines`. `bin`: a binary built with
 *  compile(code, 'debug'), or its Main.class (compile(code, 'debug', 'java')). */
export async function debugStart(bin: string, input: string, lines: number[]): Promise<DebugState> {
  debugStop();
  if (process.platform === 'darwin') throw new Error('The debugger does not work on a Mac yet.'); // no gdb on Apple silicon, no prlimit
  if (!bin.endsWith('.class') && spawnSync('gdb', ['--version']).error) throw new Error('gdb was not found. Install it with: sudo apt install gdb');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-debug-'));
  fs.writeFileSync(path.join(work, 'in.txt'), input);
  const s = (session = bin.endsWith('.class') ? new Jdb(path.dirname(bin), work) : new Gdb(bin, work));
  s.busy = true;
  try {
    return await s.start(lines);
  } catch (e) {
    s.kill();
    throw e;
  } finally {
    s.busy = false;
  }
}

/** Continue or step. The breakpoints go along, so the ones he set or cleared while paused count. */
export async function debugStep(action: DebugAction, lines: number[]): Promise<DebugState> {
  const s = current();
  if (s.busy) throw new Error('The program is running: pause it first.');
  s.busy = true;
  try {
    return await s.step(action, lines);
  } finally {
    s.busy = false;
  }
}

/** Another frame of the stack: its variables. */
export async function debugFrame(frame: number): Promise<DebugVar[]> {
  const s = current();
  if (s.busy) throw new Error('The program is running.');
  return s.vars(frame);
}

export async function debugEval(expr: string, frame: number): Promise<string> {
  const s = current();
  if (s.busy) throw new Error('The program is running.');
  if (/[\n\r]/.test(expr)) throw new Error('One line, please.');
  return s.evaluate(expr, frame);
}

/** Pause a running program: the waiting Continue answers with where it stopped. */
export function debugPause() {
  current().interrupt();
}

export function debugStop() {
  session?.kill();
  session = null;
}
