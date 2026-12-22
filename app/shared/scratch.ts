// The Code view (owner, 2026-12-20: "a normal practise area ... where I will just code, my own thing, say I have to test a
// code, or while learning from a youtube video"): his own files in gym/code/, run on the input he types. No problem, no tests, no score.
import fs from 'node:fs';
import path from 'node:path';
import { compile, enqueue, runBinary, type Diagnostic } from './judge';
import { JAVA_STARTER_CODE, P, STARTER_CODE, loadConfig, loadState, saveState, writeFileAtomic, type Lang } from './store';

// "bfs.cpp", "graphs/bfs.cpp", or a folder "graphs": no part starts with a dot, so a name never leaves gym/code
const NAME = /^([A-Za-z0-9_][\w-]{0,59}\/){0,6}[A-Za-z0-9_][\w-]{0,59}(\.(cpp|java))?$/;
const isFile = (name: string) => /\.(cpp|java)$/.test(name);
const TIME_LIMIT_MS = 10_000; // practice code may be slow on purpose, an endless loop still has to end

function at(name: string): string {
  if (!NAME.test(name)) throw new Error('A name is letters, digits, - and _');
  return P.scratch(name);
}
function file(name: string): string {
  if (!isFile(name)) throw new Error('A file name ends in .cpp or .java');
  return at(name);
}
const langOf = (name: string): Lang => (name.endsWith('.java') ? 'java' : 'cpp');

/** His folders and files as the list shows them: what a folder holds comes right after it, folders before files. */
export function listScratch(dir = ''): { name: string; dir: boolean }[] {
  if (!fs.existsSync(P.scratch(dir))) return [];
  return fs.readdirSync(P.scratch(dir), { withFileTypes: true })
    .filter((e) => NAME.test(dir + e.name) && (e.isDirectory() ? !isFile(e.name) : e.isFile() && isFile(e.name)))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .flatMap((e) => [{ name: dir + e.name, dir: e.isDirectory() }, ...(e.isDirectory() ? listScratch(`${dir}${e.name}/`) : [])]);
}
export function makeScratchFolder(name: string): void {
  if (isFile(name)) throw new Error('That is a file name');
  fs.mkdirSync(at(name), { recursive: true });
}
/** A name with no file yet opens on the empty program. */
export function readScratch(name: string): string {
  const f = file(name);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : langOf(name) === 'java' ? JAVA_STARTER_CODE : STARTER_CODE;
}
export function saveScratch(name: string, code: string): void {
  const f = file(name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeFileAtomic(f, code);
}
/** A folder goes with everything in it: the page asks first and says how many files. */
export const deleteScratch = (name: string): void => fs.rmSync(at(name), { recursive: true });
/** Also moves: the new name may be in another folder. */
export function renameScratch(name: string, to: string): void {
  if (isFile(name) !== isFile(to)) throw new Error('A file stays a file, a folder a folder');
  if (fs.existsSync(at(to))) throw new Error(`${to} is already there`);
  fs.mkdirSync(path.dirname(at(to)), { recursive: true });
  fs.renameSync(at(name), at(to));
}
/** The coach is told which file is on screen (gym context); null when the view is left. */
export function showScratch(name: string | null): void {
  if (name !== null) file(name);
  const state = loadState();
  if ((state.scratch ?? null) !== name) saveState({ ...state, scratch: name });
}

export interface ScratchRun { compiled: boolean; diagnostics: Diagnostic[]; status: 'ok' | 'tle' | 're' | 'ole' | 'ce'; stdout: string; stderr: string; timeMs: number; exit: string }
export function runScratch(name: string, code: string, input: string): Promise<ScratchRun> {
  saveScratch(name, code);
  return enqueue(async () => {
    const c = compile(code, 'release', langOf(name));
    if (!c.ok) return { compiled: false, diagnostics: c.diagnostics, status: 'ce' as const, stdout: '', stderr: c.stderr, timeMs: 0, exit: '' };
    const { memoryLimitMb, outputLimitBytes } = loadConfig().limits;
    const r = await runBinary(c.bin, input, { timeLimitMs: TIME_LIMIT_MS, memoryLimitMb, outputLimitBytes });
    return { compiled: true, diagnostics: c.diagnostics, status: r.status, stdout: r.stdout, stderr: r.stderr, timeMs: r.timeMs, exit: r.signal ?? (r.exitCode ? `exit code ${r.exitCode}` : '') };
  });
}
