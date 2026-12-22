import './env';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { buildSeedProblems, initGym } from '../launcher/init';
import { openProblem, revealFailingTest, runSamples, submit } from '../shared/actions';
import { compile, judge, outputsMatch } from '../shared/judge';
import { buildProblem, newProblem } from '../shared/problems';
import { APP_DIR, GYM_DIR, P, STARTER_CODE, codeLang, loadEvents, loadMeta, loadMistakes, loadState, loadSubmissions, readCode, readJson, writeJson } from '../shared/store';

const P1 = 'p0001-find-in-sorted';
const SEEDS = [P1, 'p0002-first-and-last-sorted', 'p0003-count-in-sorted'];
const fixture = (f: string) => fs.readFileSync(path.join(APP_DIR, 'test', 'fixtures', f), 'utf8');
const ref = (id: string, f: string) => fs.readFileSync(path.join(P.problem(id), 'ref', f), 'utf8');
const gym = (...args: string[]) => spawnSync(path.join(GYM_DIR, 'bin', 'gym'), args, { encoding: 'utf8', env: { ...process.env, GYM_APP_DIR: APP_DIR } });

const body = (inner: string) => `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n, q;
    cin >> n >> q;
    vector<int> arr(n);
    for (int i = 0; i < n; i++) cin >> arr[i];
${inner}
    return 0;
}
`;

before(async () => {
  initGym();
  const built = await buildSeedProblems();
  assert.deepEqual(built, SEEDS);
});

test('seed problems are built ready by the pipeline', () => {
  for (const id of SEEDS) assert.equal(loadMeta(id).status, 'ready');
});

test('AC: a correct solution in his style (cin/cout, endl)', async () => {
  // his style: plain cin and endl, without the reference's fast-input lines
  const code = ref(P1, 'solution.cpp').replace(/\n\s*ios::sync_with_stdio\(false\);\n\s*cin\.tie\(nullptr\);/, '').replace('"\\n"', 'endl');
  assert.match(code, /endl/);
  assert.doesNotMatch(code, /sync_with_stdio/);
  const r = await judge(P1, code, 'all');
  assert.equal(r.verdict, 'AC');
  assert.equal(r.passed, r.total);
  assert.equal(r.total, 12);
});

test('WA: wrong answers are counted, judging continues', async () => {
  // always answers -1: right only where every query is absent
  const r = await judge(P1, body('    while (q--) { int x; cin >> x; cout << -1 << endl; }'), 'all');
  assert.equal(r.verdict, 'WA');
  assert.equal(r.firstFail, 'sample-1');
  assert.ok(r.passed >= 1 && r.passed < r.total, `passed ${r.passed}`);
  assert.ok(r.tests.every((t) => t.status !== 'skipped'));
});

test('TLE: an infinite loop is killed and judging stops', async () => {
  const t0 = Date.now();
  const r = await judge(P1, body('    while (true) { n++; if (n == q) n = 0; }'), 'all');
  assert.equal(r.verdict, 'TLE');
  assert.equal(r.tests[0].status, 'tle');
  assert.ok(r.tests.slice(1).every((t) => t.status === 'skipped'));
  assert.ok(Date.now() - t0 < 4000, 'stopped after the first TLE');
});

test('RE: an out-of-bounds write crashes, and the sanitizer names the line', async () => {
  // 2^47 bytes past the end, beyond the user address space, so it crashes on every system (200 MB past landed in
  // mapped memory on a Mac and ran on)
  const r = await judge(P1, body('    arr[n + (1LL << 45)] = 1;\n    cout << arr[0] << endl;'), 'samples');
  assert.equal(r.verdict, 'RE');
  assert.equal(r.tests[0].status, 're');
  assert.match(r.tests[0].detail ?? '', /^SIG(SEGV|BUS)$/); // Linux reports an address past the address space as SIGBUS
  assert.match(r.sanitizer ?? '', /main\.cpp:9/);
});

test('RE: non-zero exit code', async () => {
  const r = await judge(P1, body('    return 3;'), 'samples');
  assert.equal(r.verdict, 'RE');
  assert.equal(r.tests[0].detail, 'exit code 3');
});

test('CE: a syntax error, with a marker on its line', async () => {
  const r = await judge(P1, body('    int y = ;'), 'all');
  assert.equal(r.verdict, 'CE');
  assert.equal(r.compiled, false);
  assert.equal(r.diagnostics[0].severity, 'error');
  assert.equal(r.diagnostics[0].line, 9);
});

test('naive.cpp fails on all three seed problems', async () => {
  for (const id of SEEDS) {
    const r = await judge(id, ref(id, 'naive.cpp'), 'all');
    assert.equal(r.verdict, 'TLE', `${id}: naive got ${r.verdict}`);
  }
});

test('Appendix D programs compile and show the uninitialised-variable warning', () => {
  // the public copy ships its own two programs (uninit-1/2.cpp) in place of these (scripts/release.mjs)
  const own = fs.existsSync(path.join(APP_DIR, 'test', 'fixtures', 'appendix-d1.cpp'));
  for (const [file, name] of [[own ? 'appendix-d1.cpp' : 'uninit-1.cpp', 'last'], [own ? 'appendix-d2.cpp' : 'uninit-2.cpp', 'dup']]) {
    const c = compile(fixture(file));
    assert.equal(c.ok, true);
    const w = c.diagnostics.filter((d) => d.severity === 'warning');
    assert.ok(w.some((d) => d.message.includes(`'${name}' may be used uninitialized`)), JSON.stringify(w));
    // a cached compile must still report the warning
    assert.deepEqual(compile(fixture(file)).diagnostics, c.diagnostics);
    assert.equal(compile(fixture(file)).cached, true);
  }
});

test('memory limit: a 1 GB allocation fails under the 256 MB limit', { skip: process.platform === 'darwin' && 'macOS: no prlimit, the memory limit is not enforced' }, async () => {
  const r = await judge(P1, body('    vector<long long> big(134217728, 1);\n    cout << big[n] << endl;'), 'samples');
  assert.equal(r.verdict, 'RE');
});

test('output limit: endless printing is stopped', async () => {
  const r = await judge(P1, body('    while (true) cout << "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\n";'), 'samples');
  assert.equal(r.tests[0].status, 're');
  assert.equal(r.tests[0].detail, 'output limit exceeded');
});

test('judged programs have no network and cannot write outside their temp dir', async () => {
  const marker = path.join(GYM_DIR, 'escaped.txt');
  const code = body(`    ofstream f("${marker}"); f << "x"; f.close();
    cout << (system("${process.platform === 'darwin' ? 'curl -s -m 5 -o /dev/null http://example.com' : 'getent hosts example.com > /dev/null 2>&1'}") == 0 ? "net" : "nonet") << endl;`);
  const r = await runSamples(P1, code, '1 1\n1\n1\n');
  assert.equal(fs.existsSync(marker), false, 'write outside the temp dir was blocked');
  assert.match(r.custom!.got!, /nonet/);
});

test('token compare forgives whitespace; line compare does not forgive layout', () => {
  assert.equal(outputsMatch('1 2\n3\n', '1  2 \n\n3'), true);
  assert.equal(outputsMatch('1 2\n3\n', '1 2 4'), false);
  assert.equal(outputsMatch('1 2\n', '1 2', 'lines'), true);
  assert.equal(outputsMatch('1 2\n3\n', '1 2 3\n', 'lines'), false);
  assert.equal(outputsMatch('12', '1 2'), false);
});

test('Run saves lastRun; Submit records a line, a snapshot and a reveal', async () => {
  execFileSync(path.join(GYM_DIR, 'bin', 'gym'), ['state'], { env: { ...process.env, GYM_APP_DIR: APP_DIR } });
  openProblem(P1);
  const wrong = body('    while (q--) { int x; cin >> x; cout << -1 << endl; }');
  const run = await runSamples(P1, wrong);
  assert.equal(run.tests.length, 2);
  assert.equal(loadState().lastRun!.samples[0].pass, false);
  assert.equal(loadSubmissions().length, 0, 'a Run is not a submission');

  const { submission } = await submit(P1, wrong);
  assert.equal(submission.n, 1);
  assert.equal(submission.verdict, 'WA');
  assert.equal(fs.readFileSync(path.join(GYM_DIR, submission.code), 'utf8'), wrong);
  assert.equal(fs.readFileSync(P.workspace(P1), 'utf8'), wrong);
  assert.equal(loadState().lastSubmission, 1);

  const rev = revealFailingTest(1);
  assert.equal(rev.name, 'sample-1');
  assert.match(rev.expected, /^3\n-1\n0\n$/);
  assert.match(rev.got, /^-1\n-1\n-1\n$/);
  revealFailingTest(1);
  assert.equal(loadEvents().filter((e) => e.type === 'reveal').length, 1, 'a reveal is logged once');
});

test('gym CLI: validation, exit codes, logging', () => {
  assert.equal(gym('show', '1').status, 0);
  assert.match(gym('show', '1').stdout, /Verdict: WA/);
  assert.equal(gym('show', '99').status, 1);
  assert.equal(gym('nonsense').status, 2);
  assert.equal(gym('log-hint', P1, '4').status, 2);
  assert.equal(gym('log-hint', P1, '2').status, 0);
  assert.equal(gym('log-mistake', '1', 'not-a-tag', '--kind', 'bug', '--note', 'x').status, 2);
  assert.equal(gym('log-mistake', '1', 'wrong-condition', '--kind', 'oops', '--note', 'x').status, 2);
  assert.equal(gym('log-mistake', '1', 'wrong-condition', '--kind', 'bug', '--note', 'always prints -1').status, 0);
  // a mistake on a problem from outside the app: counted, tied to no problem
  const outside = gym('log-mistake', 'outside', 'off-by-one', '--kind', 'bug', '--note', 'Count Ones: loop stopped at n-1');
  assert.equal(outside.status, 0, outside.stderr);
  assert.match(outside.stdout, /logged off-by-one on a problem from outside the app/);
  assert.equal(gym('log-mistake', 'outside', 'not-a-tag', '--kind', 'bug', '--note', 'x').status, 2);
  const again = gym('log-mistake', '1', 'wrong-condition', '--kind', 'bug', '--note', 'reviewed twice');
  assert.equal(again.status, 0);
  assert.match(again.stdout, /already logged for #1: nothing added/);
  assert.equal(loadMistakes().filter((m) => m.submission === 1 && m.tag === 'wrong-condition').length, 1, 'a second review does not count one bug twice');
  assert.equal(gym('log-review', '1', '--note', 'prints -1 for every query').status, 0);
  const show = gym('show', '1').stdout;
  assert.match(show, /Your review note \(he sees it\): prints -1 for every query/);
  assert.match(show, /sample-1 \[sample, he sees it\]: WA/);
  assert.match(show, /02-\S+ \[HIDDEN, not revealed\]: WA/, 'the coach is told which failing tests he has not seen');
  assert.equal(gym('check-learnings').status, 0, 'the template learnings.md follows its contract');
  const learnings = fs.readFileSync(P.learnings(), 'utf8');
  fs.writeFileSync(P.learnings(), learnings.replace('## Fixed', '## Fixd'));
  const broken = gym('check-learnings');
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /breaks its contract[\s\S]*"## Fixed" is missing/);
  fs.writeFileSync(P.learnings(), learnings);
  assert.equal(gym('add-tag', 'topic', 'x', 'y').status, 2);
  assert.equal(gym('add-tag', 'mistake', 'slow-io', 'Used endl in a tight loop').status, 0);
  assert.equal(gym('add-tag', 'mistake', 'slow-io', 'again').status, 2);
  assert.match(gym('tags').stdout, /slow-io/);
  const run = spawnSync(path.join(GYM_DIR, 'bin', 'gym'), ['run', P1, '--input', '-'], { input: '3 1\n1 2 3\n2\n', encoding: 'utf8', env: { ...process.env, GYM_APP_DIR: APP_DIR } });
  assert.equal(run.stdout.trim(), '-1'); // his (wrong) workspace code really runs
  assert.match(gym('stats').stdout, /p0001-find-in-sorted \[binary-search L1\] attempted.*, title "Find in Sorted"/);
  JSON.parse(gym('stats', '--json').stdout);
});

test('gym context: at most ten lines, tracks what is new, never fails', () => {
  const a = gym('context');
  assert.equal(a.status, 0);
  assert.ok(a.stdout.trim().split('\n').length <= 10);
  assert.match(a.stdout, /On screen: p0001-find-in-sorted/);
  assert.match(a.stdout, /New submission #1 .* WA, passed/);
  assert.match(gym('context').stdout, /already seen/);
  assert.equal(JSON.parse(fs.readFileSync(P.data('coach.json'), 'utf8')).busy, true);
  assert.equal(gym('coach-idle').status, 0);
  assert.equal(JSON.parse(fs.readFileSync(P.data('coach.json'), 'utf8')).busy, false);
  // broken data must not break a prompt
  const state = fs.readFileSync(P.data('state.json'), 'utf8');
  fs.writeFileSync(P.data('state.json'), '{broken');
  const b = gym('context');
  assert.equal(b.status, 0);
  assert.equal(b.stdout, '');
  fs.writeFileSync(P.data('state.json'), state);
});

test('gym context: a just-opened problem has no code file yet, and the hook says so', () => {
  const P2 = SEEDS[1];
  openProblem(P2);
  assert.equal(fs.existsSync(P.workspace(P2)), false);
  const out = gym('context').stdout;
  assert.match(out, /His current code: none yet/);
  assert.doesNotMatch(out, /workspace\/p0002/);
  openProblem(P1);
  assert.match(gym('context').stdout, /His current code: workspace\/p0001-find-in-sorted\/main\.cpp/);
});

test('gym log-solution: a solved problem stays solved', async () => {
  const P3 = SEEDS[2];
  assert.equal((await submit(P3, ref(P3, 'solution.cpp'))).submission.verdict, 'AC');
  assert.match(gym('log-solution', P3).stdout, /already solved/);
  assert.equal(loadEvents().filter((e) => e.type === 'solution-viewed' && e.problem === P3).length, 0);
  assert.match(gym('stats').stdout, /p0003-count-in-sorted \[binary-search L2\] solved/);
});

test('gym log-solution: a solution shown in chat makes the problem studied, once', () => {
  const P2 = SEEDS[1];
  assert.equal(gym('log-solution').status, 2);
  assert.equal(gym('log-solution', 'not-an-id').status, 2);
  assert.equal(gym('log-solution', 'p0999-missing').status, 1);
  const draft = path.basename(newProblem('draft-only', 'arrays', 1));
  assert.equal(gym('log-solution', draft).status, 2, 'a draft cannot be on his screen');
  fs.rmSync(P.problem(draft), { recursive: true });
  assert.equal(gym('log-solution', P2).status, 0);
  assert.match(gym('log-solution', P2).stdout, /already counts as studied/);
  assert.equal(loadEvents().filter((e) => e.type === 'solution-viewed' && e.problem === P2).length, 1);
  assert.match(gym('stats').stdout, /p0002-first-and-last-sorted \[binary-search L2\] studied/);
});

test('build-problem: hand-typed outputs are replaced, a passing naive fails the build', async () => {
  const dir = newProblem('double-it', 'math-basics', 1);
  const id = path.basename(dir);
  const w = (f: string, s: string) => fs.writeFileSync(path.join(dir, f), s);
  w('problem.md', 'Print twice the number.\n\n## Input Format\n\nOne integer.\n');
  const sol = '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    long long x;\n    cin >> x;\n    cout << 2 * x << "\\n";\n    return 0;\n}\n';
  w('ref/solution.cpp', sol);
  const names = ['sample-1', 'sample-2', '01-min', '02-a', '03-b', '04-c', '05-d', '06-e', '07-f', '08-max'];
  names.forEach((n, i) => w(`tests/${n}.in`, `${i * 7}\n`));
  w('tests/sample-2.out', '999\n'); // a hand-typed, wrong expected output
  await assert.rejects(buildProblem(id), /why is empty/);
  w('meta.json', JSON.stringify({ ...loadMeta(id), why: 'Warm-up.' }));
  await assert.rejects(buildProblem(id), /the nudge "What makes the obvious way too slow\?" has no text/, 'the scaffold nudges are empty');
  fs.rmSync(path.join(dir, 'approach.md'));
  await buildProblem(id);
  assert.equal(fs.readFileSync(path.join(dir, 'tests/sample-2.out'), 'utf8'), '14\n');
  assert.equal(loadMeta(id).status, 'ready');

  w('ref/naive.cpp', sol); // a "naive" that passes: the constraints force nothing
  await assert.rejects(buildProblem(id), /naive\.cpp passes every test/);
  w('ref/naive.cpp', sol.replace('2 * x', '3 * x')); // a wrong naive must not count as "too slow"
  await assert.rejects(buildProblem(id), /naive\.cpp gives a wrong answer on sample-2/);

  fs.rmSync(path.join(dir, 'ref/naive.cpp'));
  w('ref/solution.cpp', sol.replace('long long x;', 'long long x, unused;'));
  await assert.rejects(buildProblem(id), /warnings/);
  w('ref/solution.cpp', sol);
  fs.rmSync(path.join(dir, 'tests/08-max.in'));
  await assert.rejects(buildProblem(id), /at least 8 hidden|labelled "max"/);
  assert.equal(gym('build-problem', id).status, 1);
  w('tests/08-max.in', '49\n');
  w('problem.md', '(The statement, in plain words.)\n\n## Input Format\n');
  await assert.rejects(buildProblem(id), /draft placeholder text/);
});

test('build-problem: a fix-the-bug starter compiles cleanly, fails a test and passes one; his code starts from it', async () => {
  const dir = newProblem('double-it-bug', 'math-basics', 1, '2026-12-18');
  const id = path.basename(dir);
  const w = (f: string, s: string) => fs.writeFileSync(path.join(dir, f), s);
  w('problem.md', 'Print twice the number. The code you start from has one bug: find it and fix it.\n\n## Input Format\n\nOne integer.\n');
  w('meta.json', JSON.stringify({ ...loadMeta(id), why: 'Spot the bug.' }));
  fs.rmSync(path.join(dir, 'approach.md'));
  const sol = '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    long long x;\n    cin >> x;\n    cout << 2 * x << "\\n";\n    return 0;\n}\n';
  w('ref/solution.cpp', sol);
  ['sample-1', 'sample-2', '01-min', '02-a', '03-b', '04-c', '05-d', '06-e', '07-f', '08-max'].forEach((n, i) => w(`tests/${n}.in`, `${i * 7}\n`));
  assert.equal(readCode(id), STARTER_CODE);
  const buggy = sol.replace('2 * x', 'x * x'); // right for 0 only
  w('starter.cpp', buggy);
  await assert.rejects(buildProblem(id), /missing ref\/bug\.md/); // the coach's own record of the planted bug
  w('ref/bug.md', 'Line 7: x * x, should be 2 * x.\n');
  await buildProblem(id);
  assert.equal(loadMeta(id).status, 'ready');
  assert.equal(readCode(id), buggy, 'his editor opens on the planted code');
  w('starter.cpp', sol);
  await assert.rejects(buildProblem(id), /starter\.cpp passes every test/);
  w('starter.cpp', '#include <bits/stdc++.h>\nint main() { return 0; }\n');
  await assert.rejects(buildProblem(id), /starter\.cpp fails every test/);
  w('starter.cpp', buggy.replace('long long x;', 'long long x, unused;'));
  await assert.rejects(buildProblem(id), /starter\.cpp compiles with warnings/);
  w('starter.cpp', buggy.replace('return 0;', 'return 0'));
  await assert.rejects(buildProblem(id), /starter\.cpp does not compile/);
  // a Java coder starts from starter.java: the same check, and without it his editor would open on an empty program
  w('starter.cpp', buggy);
  const config = readJson<object>(P.config(), {});
  writeJson(P.config(), { ...config, language: 'java' });
  await assert.rejects(buildProblem(id), /he codes in Java: .*starter\.java/);
  fs.rmSync(path.join(dir, 'starter.cpp'));
  const java = (answer: string) => `import java.io.*;\n\npublic class Main {\n    public static void main(String[] args) throws IOException {\n        long x = Long.parseLong(new BufferedReader(new InputStreamReader(System.in)).readLine().trim());\n        System.out.println(${answer});\n    }\n}\n`;
  w('starter.java', java('2 * x'));
  await assert.rejects(buildProblem(id), /starter\.java passes every test/);
  w('starter.java', java('x * x'));
  await buildProblem(id);
  assert.equal(readCode(id, 'java'), java('x * x'));
  writeJson(P.config(), config);
  await assert.rejects(buildProblem(id), /he codes in C\+\+: .*starter\.cpp/);
  fs.rmSync(path.join(dir, 'starter.java'));
  await assert.rejects(buildProblem(id), /no starter/); // the statement would speak of code he never sees
});

test('several processes compiling the same new code at once each get a whole program (the cleanup makes cold compiles common)', async () => {
  const code = `int main() { return 7; } // ${process.pid} ${Date.now()} ${Math.random()}`;
  const child = `const { compile } = require(${JSON.stringify(path.join(__dirname, '..', 'shared', 'judge.js'))});
    const c = compile(process.argv[1]);
    const r = require('node:child_process').spawnSync(c.bin);
    process.stdout.write(c.ok && r.status === 7 ? 'ok' : 'bad ok=' + c.ok + ' status=' + r.status + ' ' + (r.error || ''));`;
  const outs = await Promise.all(Array.from({ length: 8 }, () => new Promise<string>((done) => {
    const p = spawn(process.execPath, ['-e', child, code], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => done(out));
  })));
  assert.deepEqual(outs, Array(8).fill('ok'));
  assert.equal(fs.readdirSync(path.dirname(path.dirname(compile(code).bin))).filter((n) => n.endsWith('.tmp')).length, 0, 'no build folder left behind');
});

test('gym trace runs one C++ file of the gym under the judge and prints what it printed', () => {
  const dir = path.join(GYM_DIR, 'visuals', 'src');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sum.cpp'), '#include <bits/stdc++.h>\nusing namespace std;\nint main() { int n, s = 0; cin >> n; for (int i = 1; i <= n; i++) { s += i; cout << "i=" << i << " s=" << s << "\\n"; } }\n');
  fs.writeFileSync(path.join(dir, 'in.txt'), '3\n');
  const ok = gym('trace', path.join(dir, 'sum.cpp'), '--input', path.join(dir, 'in.txt'));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, 'i=1 s=1\ni=2 s=3\ni=3 s=6\n');
  fs.writeFileSync(path.join(dir, 'broken.cpp'), 'int main() { return x; }\n');
  const broken = gym('trace', path.join(dir, 'broken.cpp'));
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /visuals\/src\/broken\.cpp does not compile/);
  const outside = gym('trace', path.join(APP_DIR, 'test', 'fixtures', 'stub-coach.js'));
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /a \.cpp file inside the gym/);
});

// ---- Java ------------------------------------------------------------------

const javaBody = (inner: string) => `import java.util.*;
import java.io.*;

public class Main {
    public static void main(String[] args) throws IOException {
        StreamTokenizer in = new StreamTokenizer(new BufferedReader(new InputStreamReader(System.in)));
        in.nextToken(); int n = (int) in.nval;
        in.nextToken(); int q = (int) in.nval;
        int[] arr = new int[n];
        for (int i = 0; i < n; i++) { in.nextToken(); arr[i] = (int) in.nval; }
        StringBuilder out = new StringBuilder();
${inner}
        System.out.print(out);
    }
}
`;

const JAVA_AC = javaBody(`        while (q-- > 0) {
            in.nextToken(); int x = (int) in.nval;
            int lo = 0, hi = n - 1, ans = -1;
            while (lo <= hi) {
                int mid = lo + (hi - lo) / 2;
                if (arr[mid] == x) { ans = mid; break; }
                else if (arr[mid] < x) lo = mid + 1;
                else hi = mid - 1;
            }
            out.append(ans).append('\\n');
        }`);

test('Java: AC, WA, RE with a stack trace, CE with a marker', async () => {
  const ac = await judge(P1, JAVA_AC, 'all', 'java');
  assert.equal(ac.verdict, 'AC', JSON.stringify(ac.tests.find((t) => t.status !== 'pass')));
  assert.equal(ac.passed, 12);

  const wa = await judge(P1, javaBody('        while (q-- > 0) out.append("-1\\n");'), 'all', 'java');
  assert.equal(wa.verdict, 'WA');

  const re = await judge(P1, javaBody('        out.append(arr[n]);'), 'samples', 'java');
  assert.equal(re.verdict, 'RE');
  assert.match(re.tests[0].stderr!, /ArrayIndexOutOfBoundsException[\s\S]*Main\.java:\d+/);

  const ce = await judge(P1, javaBody('        int y = "x";'), 'samples', 'java');
  assert.equal(ce.verdict, 'CE');
  assert.equal(ce.diagnostics[0].line, 12);
  assert.equal(ce.diagnostics[0].severity, 'error');
  assert.ok(ce.diagnostics[0].col > 1);

  const misnamed = compile('class Solution { public static void main(String[] a) {} }', 'release', 'java');
  assert.equal(misnamed.ok, false);
  assert.match(misnamed.stderr, /public class Main/);
});

test('Java: memory limit caps the heap; Submit keeps Main.java and a .java snapshot', async () => {
  const mle = await judge(P1, javaBody('        long[] big = new long[134217728]; out.append(big[n - 1]);'), 'samples', 'java');
  assert.equal(mle.verdict, 'RE');
  assert.match(mle.tests[0].stderr!, /OutOfMemoryError/);

  openProblem(P1);
  const { submission } = await submit(P1, JAVA_AC, 'java');
  assert.equal(submission.verdict, 'AC');
  assert.match(submission.code, /\.java$/);
  assert.equal(fs.readFileSync(P.workspace(P1, 'java'), 'utf8'), JAVA_AC);
  assert.equal(codeLang(P1), 'java');
  assert.equal(readCode(P1), JAVA_AC);
  assert.equal(loadState().codePath, path.join('workspace', P1, 'Main.java'));
});

test('a computer without Java: Submit says how to install it and records no wrong answer', async () => {
  const code = `const { submit } = require(${JSON.stringify(path.resolve(__dirname, '../shared/actions'))});
    submit(${JSON.stringify(P1)}, 'public class Main {}', 'java').then(() => console.log('judged'), (e) => console.log(e.message));`;
  const before = loadSubmissions().length;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...process.env, GYM_DIR, PATH: '/nonexistent' } });
  assert.match(r.stdout, /Java was not found\. Install it with/);
  assert.equal(loadSubmissions().length, before);
});
