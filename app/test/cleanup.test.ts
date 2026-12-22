import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cleanDev, cleanJudge } from '../shared/cleanup';
import { compile } from '../shared/judge';

const NOW = Date.now();
const H = 3600000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-test-clean-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const MARK = { '.fixture': 'made by app/test/ui/fixture.js\n', 'data/stats.json': '{}' };

/** A folder with these files, all of it last changed `age` ms ago. */
function dir(p: string, age: number, files: Record<string, string> = {}) {
  fs.mkdirSync(p, { recursive: true });
  for (const [f, s] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(p, f)), { recursive: true });
    fs.writeFileSync(path.join(p, f), s);
  }
  const t = new Date(NOW - age);
  for (const f of Object.keys(files)) for (const x of [path.join(p, f), path.dirname(path.join(p, f))]) fs.utimesSync(x, t, t);
  fs.utimesSync(p, t, t);
  return p;
}

test('the judge cache keeps its newest 100 programs and every one used in the last 2 days; the precompiled header stays', () => {
  const cache = path.join(root, 'cache1');
  for (let i = 0; i < 95; i++) dir(path.join(cache, 'bin', `old${i}`), 72 * H, { main: 'x' });
  for (let i = 0; i < 10; i++) dir(path.join(cache, 'bin', `new${i}`), 0, { main: 'x' });
  dir(path.join(cache, 'pch-abc'), 72 * H, { 'bits.gch': 'x' });
  const f = cleanJudge({ cache, tmp: path.join(root, 'no-tmp'), now: NOW });
  assert.equal(f.removed, 5);
  const left = fs.readdirSync(path.join(cache, 'bin'));
  assert.equal(left.length, 100);
  assert.equal(left.filter((x) => x.startsWith('new')).length, 10);
  assert.ok(fs.existsSync(path.join(cache, 'pch-abc')));
  const small = path.join(root, 'cache2');
  for (let i = 0; i < 20; i++) dir(path.join(small, 'bin', `old${i}`), 72 * H, { main: 'x' });
  assert.equal(cleanJudge({ cache: small, tmp: path.join(root, 'no-tmp'), now: NOW }).removed, 0);
});

test('a cache hit marks its program as used, so a program in use is never the oldest', () => {
  const programs = [
    [`int main() { return 0; } // ${NOW} ${Math.random()}`, 'cpp'],
    [`public class Main { public static void main(String[] a) {} } // ${NOW} ${Math.random()}`, 'java'],
  ] as const;
  for (const [src, lang] of programs) {
    const d = path.dirname(compile(src, 'release', lang).bin);
    const old = new Date(NOW - 72 * H);
    fs.utimesSync(d, old, old);
    assert.equal(compile(src, 'release', lang).cached, true);
    assert.ok(Date.now() - fs.statSync(d).mtimeMs < 60000, `${lang}: touched on the hit`);
  }
});

test('judge run folders left in the temp dir go after an hour; other folders stay', () => {
  const tmp = path.join(root, 'tmp2');
  dir(path.join(tmp, 'gym-run-old'), 2 * H);
  dir(path.join(tmp, 'gym-run-new'), 10 * 60000);
  dir(path.join(tmp, 'other-dir'), 2 * H);
  assert.equal(cleanJudge({ cache: path.join(root, 'no-cache'), tmp, now: NOW }).removed, 1);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['gym-run-new', 'other-dir']);
});

test('a UI-check fixture gym goes after 3 idle hours at any depth, a hand-marked one (empty mark, a gym) too; one in use, one marked by something else, an empty mark on no gym and one behind a symlink stay', () => {
  const tmp = path.join(root, 'tmp3');
  const stale = dir(path.join(tmp, 'claude-1000', 's', '1', 'scratchpad', 'ui', 'gym-rich'), 4 * H, MARK);
  const busy = dir(path.join(tmp, 'a', 'gym-busy'), 1 * H, MARK);
  const other = dir(path.join(tmp, 'b', 'not-ours'), 4 * H, { '.fixture': 'something else\n' });
  const hand = dir(path.join(tmp, 'c', 'lc-spike', 'gym'), 4 * H, { '.fixture': '', 'config.json': '{}', 'data/stats.json': '{}' });
  const bare = dir(path.join(tmp, 'd', 'empty-mark'), 4 * H, { '.fixture': '' });
  const outside = dir(path.join(root, 'outside', 'gym-x'), 4 * H, MARK);
  fs.symlinkSync(path.join(root, 'outside'), path.join(tmp, 'link'));
  const f = cleanDev({ tmp, claudeProjects: path.join(root, 'no-projects'), now: NOW });
  assert.deepEqual([...f.paths].sort(), [stale, hand].sort());
  assert.ok(f.bytes > 0);
  assert.ok(!fs.existsSync(stale) && !fs.existsSync(hand));
  assert.ok(fs.existsSync(busy) && fs.existsSync(other) && fs.existsSync(bare) && fs.existsSync(outside));
});

test('coach-eval and release folders go after 3 hours, APK copies after one, finished probes\' Claude Code folders at once; a dry run only lists', () => {
  const tmp = path.join(root, 'tmp4');
  const proj = path.join(root, 'projects');
  dir(path.join(tmp, 'coach-eval-b'), 1 * H);
  // the top folder never changes while an eval writes in its gym's data, or a release builds in its app
  dir(path.join(tmp, 'coach-eval-c', 'gym'), 4 * H, { 'data/chat.json': '{}' });
  dir(path.join(tmp, 'dsa-gym-release-c', 'app'), 0, { 'dist/a.js': '' });
  for (const [p, age] of [['coach-eval-c/gym/data', 0], ['coach-eval-c/gym', 4], ['coach-eval-c', 4], ['dsa-gym-release-c', 4]] as const) fs.utimesSync(path.join(tmp, p), new Date(NOW - age * H), new Date(NOW - age * H));
  dir(path.join(tmp, 'dsa-gym-live'), 0);
  fs.writeFileSync(path.join(tmp, 'dsa-gym-0.1.4.apk'), 'apk');
  fs.utimesSync(path.join(tmp, 'dsa-gym-0.1.4.apk'), new Date(NOW - 2 * H), new Date(NOW - 2 * H));
  for (const p of ['-tmp-dsa-gym-gone', '-tmp-dsa-gym-live', '-tmp-coach-eval-zz', '-home-someone-x']) dir(path.join(proj, p), 0, { 'a.jsonl': '{}' });
  const want = [dir(path.join(tmp, 'coach-eval-a'), 4 * H), dir(path.join(tmp, 'dsa-gym-release-a'), 4 * H), path.join(tmp, 'dsa-gym-0.1.4.apk'),
    path.join(proj, '-tmp-dsa-gym-gone'), path.join(proj, '-tmp-coach-eval-zz')].sort();
  const seen = cleanDev({ tmp, claudeProjects: proj, now: NOW, dry: true });
  assert.deepEqual([...seen.paths].sort(), want);
  assert.ok(want.every((p) => fs.existsSync(p)), 'a dry run removes nothing');
  const done = cleanDev({ tmp, claudeProjects: proj, now: NOW });
  assert.deepEqual([...done.paths].sort(), want);
  assert.ok(want.every((p) => !fs.existsSync(p)));
  assert.deepEqual(fs.readdirSync(proj).sort(), ['-home-someone-x', '-tmp-dsa-gym-live']);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['coach-eval-b', 'coach-eval-c', 'dsa-gym-live', 'dsa-gym-release-c']);
});
