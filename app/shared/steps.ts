// Line by line (owner, 2026-12-16: "a custom line by line debugger so that the user's can see what's going on with their
// code ... shown in the visuals section automatically"). Plays his saved program once on a sample inside gdb, writes down
// what every line did (steps.py), and hands the Visuals tab the steps (walk.ts). No coach, no tokens, nothing guessed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compile, haveBwrap } from './judge';
import { lcCompileText, lcProgram, LC_MARK, unsupported } from './leetcode';
import { APP_DIR, codeLang, listTests, loadMeta, loadState, readCode } from './store';
import { type Rec, type Seen, type Val, type Walk, tell } from './walk';

export interface WalkResult {
  id: string; test: string; tests: string[]; input: string;
  code: string;
  state: 'ok' | 'empty' | 'compile' | 'off'; // off: cannot be recorded here, and `why` says so
  why?: string;
  walk?: Walk; out?: string;
}

// cout unbuffered, so each step knows what was printed by then; the library's checks name an index out of range
const HEAD = `#define _GLIBCXX_ASSERTIONS 1
#include <bits/stdc++.h>
namespace { struct GymPrints { GymPrints() { setvbuf(stdout, nullptr, _IONBF, 0); std::cout << std::unitbuf; } } gym_prints; }
#line 1 "main.cpp"
`;
const LIMIT = 8 * 1024 * 1024; // bytes its files may take

function play(bin: string, input: string): Promise<{ recs: Rec[]; out: string }> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-steps-'));
  fs.copyFileSync(bin, path.join(work, 'main'));
  fs.chmodSync(path.join(work, 'main'), 0o755);
  fs.copyFileSync(path.join(APP_DIR, 'shared', 'steps.py'), path.join(work, 'steps.py'));
  fs.writeFileSync(path.join(work, 'in.txt'), input);
  const cmd = ['prlimit', `--fsize=${LIMIT}`, '--', 'gdb', '--nx', '-q', '-batch', '-x', 'steps.py', 'main'];
  if (haveBwrap()) cmd.unshift('bwrap', '--ro-bind', '/', '/', '--unshare-pid', '--proc', '/proc', '--dev', '/dev', '--bind', work, work, '--chdir', work, '--unshare-net', '--die-with-parent', '--');
  return new Promise((resolve, reject) => {
    const p = spawn(cmd[0], cmd.slice(1), { cwd: work, detached: true, stdio: 'ignore' });
    const kill = setTimeout(() => { try { process.kill(-p.pid!, 'SIGKILL'); } catch { /* gone */ } }, 15000); // steps.py stops itself after 10 s; a line that never ends does not
    p.on('error', (e) => { clearTimeout(kill); fs.rmSync(work, { recursive: true, force: true }); reject(e); });
    p.on('close', () => {
      clearTimeout(kill);
      const read = (f: string) => { try { return fs.readFileSync(path.join(work, f), 'utf8'); } catch { return ''; } };
      const recs = read('trace.jsonl').split('\n').flatMap((l): Rec[] => { try { return [JSON.parse(l)]; } catch { return []; } }); // a killed run's last line is cut
      const last = new Map<string, Val>(); // a value that did not change was not written again: the same one goes back in its place
      const whole = (seen: Seen[]) => seen.forEach((s) => { const k = `${s[0]}@${s[1]}`; if (s[2]) last.set(k, s[2]); else s[2] = last.get(k)!; });
      for (const r of recs) if (r.t === 'at') { whole(r.v); whole(r.g); }
      const out = read('out.txt');
      fs.rmSync(work, { recursive: true, force: true });
      resolve({ recs: recs.at(-1)?.t === 'end' ? recs : [...recs, { t: 'end', why: 'time' }], out });
    });
  });
}

/** A whole program on an input: what each line did. */
export async function record(code: string, input: string, program = code): Promise<{ walk: Walk; out: string } | { error: string }> {
  const c = compile(HEAD + program, 'debug');
  if (!c.ok) return { error: c.stderr };
  const { recs, out } = await play(c.bin, input);
  const mine = out.split(LC_MARK)[0];
  return { walk: tell(code, recs, mine), out: mine.slice(0, 20000) };
}

const kept = new Map<string, WalkResult>(); // the last few, by code and input
let running: Promise<unknown> = Promise.resolve();

/** His saved code on `test` (else the sample his last Run failed, else the first). */
export async function walk(id: string, test?: string): Promise<WalkResult> {
  const meta = loadMeta(id), code = readCode(id);
  const samples = listTests(id).filter((t) => t.sample);
  const run = loadState();
  const failed = run.currentProblem === id ? run.lastRun?.samples.find((s) => !s.pass)?.name : undefined;
  const pick = samples.find((t) => t.name === test) ?? samples.find((t) => t.name === failed) ?? samples[0];
  const input = pick ? fs.readFileSync(pick.inFile, 'utf8') : '';
  const base = { id, test: pick?.name ?? '', tests: samples.map((t) => t.name), input, code };
  const lc = meta.checker === 'leetcode';
  const off = codeLang(id) === 'java' ? 'Line by line reads C++ only for now. The Debug button works for Java.'
    : process.platform === 'darwin' ? 'Line by line needs gdb, which does not run on this Mac.'
    : lc && unsupported(meta) ? 'Trees, graphs and linked lists from LeetCode cannot be run here yet.' : '';
  if (off) return { ...base, state: 'off', why: off };
  const key = createHash('sha1').update([id, code, input].join('\0')).digest('hex');
  const had = kept.get(key);
  if (had) return { ...base, ...had };
  const job = running.then(async (): Promise<WalkResult> => { // one at a time: each one compiles
    const r = await record(code, input, lc ? lcProgram(meta, code) : code);
    if ('error' in r) { // the first error, in his words: "line 22: expected ';'"
      const m = /main\.cpp:(\d+):\d+: (?:fatal )?error: (.*)/.exec(r.error);
      return { ...base, state: 'compile', why: m ? `line ${m[1]}, ${m[2]}` : (lc ? lcCompileText(r.error) : r.error).split('\n')[0] };
    }
    return { ...base, state: r.walk.main.length ? 'ok' : 'empty', ...r };
  });
  running = job.catch(() => {});
  const res = await job.catch((e: NodeJS.ErrnoException): WalkResult => {
    if (e.code === 'ENOENT') return { ...base, state: 'off', why: 'gdb was not found. Install it with: sudo apt install gdb' };
    throw e;
  });
  if (res.state !== 'off') {
    kept.set(key, res);
    if (kept.size > 8) kept.delete(kept.keys().next().value!);
  }
  return res;
}
