import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { initGym } from '../launcher/init';
import { deleteScratch, listScratch, makeScratchFolder, readScratch, renameScratch, runScratch, saveScratch, showScratch } from '../shared/scratch';
import { P } from '../shared/store';

test('code view: files and folders are made, listed, moved and deleted, and no name leaves gym/code', async () => {
  initGym();
  assert.deepEqual(listScratch(), []);
  assert.match(readScratch('new.cpp'), /int main/);
  makeScratchFolder('graphs');
  saveScratch('graphs/bfs.cpp', 'int main() {}\n');
  saveScratch('a.cpp', '// a\n');
  assert.deepEqual(listScratch().map((f) => f.name), ['graphs', 'graphs/bfs.cpp', 'a.cpp']);
  assert.throws(() => renameScratch('a.cpp', 'graphs/bfs.cpp'), /already there/);
  renameScratch('a.cpp', 'graphs/a.cpp');
  renameScratch('graphs', 'g');
  assert.equal(readScratch('g/a.cpp'), '// a\n');
  for (const bad of ['../x.cpp', 'a/../../x.cpp', '/etc/x.cpp', '.git', 'a b.cpp', 'x.sh', '', 'g/']) {
    assert.throws(() => saveScratch(bad, ''), new RegExp(''), bad);
  }
  for (const bad of ['', '.', '..', 'g/..', 'g/']) assert.throws(() => deleteScratch(bad), new RegExp(''), bad);
  deleteScratch('g');
  assert.deepEqual(listScratch(), []);
  assert.ok(fs.existsSync(P.scratch()));

  const ok = await runScratch('sum.cpp', '#include <iostream>\nint main() { int a, b; std::cin >> a >> b; std::cout << a + b; }\n', '3 4');
  assert.deepEqual([ok.status, ok.stdout], ['ok', '7']);
  const ce = await runScratch('sum.cpp', 'int main() { return x; }\n', '');
  assert.equal(ce.status, 'ce');
  assert.equal(ce.diagnostics[0].line, 1);
  showScratch('sum.cpp');
  assert.throws(() => showScratch('../x.cpp'));
  showScratch(null);
});
