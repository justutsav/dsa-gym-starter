// Leftovers on his laptop ("make something which is garbage for my laptop ... and then clean them", 2026-12-14; spec
// docs/superpowers/specs/2026-12-13-weekly-set-design.md, "Cleanup"). cleanJudge runs after every Submit and when the
// server starts; cleanDev when a dev session ends (SessionEnd hook) and by hand (`npm run clean`). Only folders and
// files with one of these marks or name patterns are ever deleted: never gym/, the app or his notes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CACHE } from './judge';

export interface Freed { removed: number; bytes: number }

const H = 3600000;
const KEEP_BINS = 100; // the newest compiled programs always stay
const BIN_IDLE_MS = 48 * H; // a program nobody compiled or ran for 2 days goes
const RUN_MS = H; // a run folder lives for seconds
const DEV_MS = 3 * H; // a fixture, eval or release folder: an active check is never hit
const APK_MS = H;
const FIXTURE_MARK = 'made by app/test/ui/fixture.js'; // what test/ui/fixture.js writes in a fixture gym's .fixture
const DEPTH = 8;

const list = (dir: string): fs.Dirent[] => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
/** Last change of `p`, not following a link; `missing` when it cannot be read. */
const mtime = (p: string, missing = Infinity): number => {
  try {
    return fs.lstatSync(p).mtimeMs;
  } catch {
    return missing;
  }
};
/** When something was last done in a folder: its own change, its entries', and those of a gym's data in it. An eval or a
 *  release works below the top folder, which then never changes. */
const touched = (p: string): number => Math.max(mtime(p), ...list(p).flatMap((e) => [mtime(path.join(p, e.name), 0), mtime(path.join(p, e.name, 'data'), 0)]));
/** Bytes of the files under `p`, not following links. */
function sizeOf(p: string): number {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(p);
  } catch {
    return 0;
  }
  return st.isDirectory() ? list(p).reduce((n, e) => n + sizeOf(path.join(p, e.name)), 0) : st.size;
}

/** `inUse` is asked again right before each delete: another process (a UI check's server, the coach's `gym`) may have
 *  used the thing since the list was read. */
function remove(paths: string[], dry = false, inUse: (p: string) => boolean = () => false): Freed & { paths: string[] } {
  const done: string[] = [];
  let bytes = 0;
  for (const p of paths) {
    const b = sizeOf(p); // takes a while on a big folder: before the question
    if (inUse(p)) continue;
    try {
      if (!dry) fs.rmSync(p, { recursive: true, force: true });
    } catch {
      continue; // not ours to delete after all (permissions): leave it
    }
    done.push(p);
    bytes += b;
  }
  return { removed: done.length, bytes, paths: done };
}

/** The judge's compiled programs unused for 2 days (the newest 100 always stay; the precompiled header is left alone)
 *  and run folders left in the temp dir by a server that died mid-run. */
export function cleanJudge(o: { cache?: string; tmp?: string; now?: number } = {}): Freed {
  const now = o.now ?? Date.now();
  const bin = path.join(o.cache ?? CACHE, 'bin');
  const bins = list(bin)
    .filter((e) => e.isDirectory())
    .map((e) => ({ p: path.join(bin, e.name), t: mtime(path.join(bin, e.name)) }))
    .sort((a, b) => b.t - a.t);
  const old = bins.slice(KEEP_BINS).filter((b) => now - b.t > BIN_IDLE_MS).map((b) => b.p);
  const tmp = o.tmp ?? os.tmpdir();
  const runs = list(tmp)
    .filter((e) => e.isDirectory() && e.name.startsWith('gym-run-') && now - mtime(path.join(tmp, e.name)) > RUN_MS)
    .map((e) => path.join(tmp, e.name));
  // shortcut: a program reused in the instant between this check and its delete still loses its binary (a crash
  // verdict on a rerun); upgrade to a lock file per program if that is ever seen
  const a = remove(old, false, (p) => now - mtime(p) <= BIN_IDLE_MS);
  const b = remove(runs);
  return { removed: a.removed + b.removed, bytes: a.bytes + b.bytes };
}

/** UI-check fixture gyms idle for 3 hours anywhere under the temp dir, coach-eval and release temp folders, release APK
 *  copies, and the Claude Code project folders of probes whose folder is gone. `dry`: list only. */
export function cleanDev(o: { tmp?: string; claudeProjects?: string; now?: number; dry?: boolean } = {}): Freed & { paths: string[] } {
  const now = o.now ?? Date.now();
  const roots = o.tmp ? [o.tmp] : [...new Set([os.tmpdir(), '/tmp'])];
  const found = new Map<string, number>(); // what to delete, and how long it must have been idle
  const idle = (p: string, ms: number) => now - touched(p) > ms;
  const walk = (dir: string, depth: number) => {
    for (const e of list(dir)) {
      // a link is not a directory here, so it is never followed
      if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
      const p = path.join(dir, e.name);
      if (isFixture(p)) {
        if (idle(p, DEV_MS)) found.set(p, DEV_MS);
      } else if (depth < DEPTH) walk(p, depth + 1);
    }
  };
  for (const root of roots) {
    for (const e of list(root)) {
      const p = path.join(root, e.name);
      if (e.isDirectory() && /^(coach-eval-|dsa-gym-release-)/.test(e.name) && idle(p, DEV_MS)) found.set(p, DEV_MS);
      if (e.isFile() && /^dsa-gym-.*\.apk$/.test(e.name) && idle(p, APK_MS)) found.set(p, APK_MS);
    }
    walk(root, 0);
  }
  const projects = o.claudeProjects ?? path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  for (const e of list(projects)) {
    const m = /^-tmp-((?:dsa-gym-|coach-eval-).*)$/.exec(e.name);
    if (e.isDirectory() && m && !roots.some((r) => probeExists(r, m[1], found))) found.set(path.join(projects, e.name), -Infinity); // its probe is gone
  }
  return remove([...found.keys()], o.dry, (p) => !idle(p, found.get(p)!));
}

function isFixture(dir: string): boolean {
  try {
    const mark = fs.readFileSync(path.join(dir, '.fixture'), 'utf8');
    // an empty mark is a gym marked by hand for test/ui/serve.js (which takes any .fixture): counted only on a gym
    return mark.startsWith(FIXTURE_MARK) || (mark === '' && fs.existsSync(path.join(dir, 'config.json')));
  } catch {
    return false; // no mark (the usual case) or not a file
  }
}

/** Is there a folder under `root` whose path, spelled as Claude Code names its project folders (every character but a
 *  letter or a digit becomes '-'), is `rest`? A folder about to be removed does not count. */
function probeExists(root: string, rest: string, gone: Map<string, number>): boolean {
  return list(root).some((e) => {
    const p = path.join(root, e.name);
    if (gone.has(p) || !(e.isDirectory() || e.isSymbolicLink())) return false;
    const s = e.name.replace(/[^a-zA-Z0-9]/g, '-');
    return s === rest || (rest.startsWith(s + '-') && probeExists(p, rest.slice(s.length + 1), gone));
  });
}
