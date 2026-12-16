import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { record } from '../shared/steps';
import { inputLines, show, work, type Val } from '../shared/walk';

const gdb = spawnSync('gdb', ['--version']).status === 0 && process.platform === 'linux';
const skip = gdb ? false : 'needs gdb';
const HEAD = '#include <bits/stdc++.h>\nusing namespace std;\n';
const play = async (code: string, input = '') => {
  const r = await record(HEAD + code, input);
  assert.ok('walk' in r, 'error' in r ? r.error : '');
  return { ...r, says: r.walk.steps.map((s) => s.say) };
};
const int = (v: number): Val => ({ k: 'int', v: String(v) });

test('a condition is worked out with the values filled in, or not at all', () => {
  const vars: Record<string, Val> = { i: int(1), n: int(5), a: { k: 'arr', n: 3, v: [int(3), int(6), int(9)] }, s: { k: 'str', n: 2, v: 'ab' } };
  const of = (e: string) => { const w = work(e, (n) => vars[n]); return [w.s, !!w.n]; };
  assert.deepEqual(of('i < n'), ['1 < 5', true]);
  assert.deepEqual(of('a[i] - a[i-1] == 4'), ['6 - 3 == 4', false]);
  assert.deepEqual(of('i<(int)a.size()'), ['1 < 3', true]);
  assert.deepEqual(of("s[0] == 'a' && n % 2"), ["'a' == 'a' && 5 % 2", true]);
  assert.deepEqual(of('i >= 3 && a[i + 5] > 0'), ['1 >= 3', false], 'what C++ never reads is not read here');
  // never a wrong answer: a call, a map's [], a size that may wrap round below zero, a name it does not know
  for (const e of ['f(i) > 2', 'a.size() - 4 > 0', 'zz == 1', 'i++ < n', 'a[7] == 1', 'n / 0']) assert.throws(() => of(e), Error, e);
});

test('reading the input is told apart from the work', () => {
  const code = 'int n;\ncin >> n;\nvector<int> a(n);\nfor (int i = 0; i < n; i++) {\n  cin >> a[i];\n}\nfor (int i = 0; i < n; i++) sum += a[i];'.split('\n');
  assert.deepEqual([...inputLines(code)].sort(), [2, 4, 5]);
  assert.equal(show({ k: 'char', v: '97' }), "'a'");
});

test('a loop over an array: the input is one step, and each line says what it did', { skip }, async () => {
  const { walk, says, out } = await play('int main(){\n  int n; cin >> n;\n  vector<int> a(n);\n  for (int i = 0; i < n; i++) cin >> a[i];\n  int best = a[0];\n  for (int i = 1; i < n; i++) {\n    if (a[i] > best)\n      best = a[i];\n  }\n  cout << best;\n}', '3\n4 9 2\n');
  assert.deepEqual(says, ['Reads n = 3, a = [4, 9, 2]', 'best starts at 4', 'i starts at 1. 1 < 3: yes', '9 > 4: yes', 'best becomes 9', 'i becomes 2. 2 < 3: yes', '2 > 9: no', 'i < n is no longer true: the loop ends', 'Prints 9']);
  assert.equal(out, '9');
  const step = walk.steps[3];
  assert.deepEqual(step.vars.find((v) => v.name === 'a')?.at, { i: 1 });
  assert.deepEqual(step.vars.find((v) => v.name === 'a')?.read, [1]);
  assert.ok(!walk.main.includes(6), 'reading the input is not the main section');
});

test('recursion: every call goes in, and gives its value back with the sum it made', { skip }, async () => {
  const { walk, says } = await play('int fact(int n) {\n  if (n <= 1) return 1;\n  return n * fact(n - 1);\n}\nint main(){\n  cout << fact(3);\n}');
  assert.deepEqual(says, ['Calls fact(3)', '3 <= 1: no', 'Calls fact(2)', '2 <= 1: no', 'Calls fact(1)', '1 <= 1: yes', 'fact(1) gives back 1', 'fact(2) gives back 2 * 1 = 2', 'fact(3) gives back 3 * 2 = 6', ...says.slice(9)]);
  assert.deepEqual(walk.steps[6].calls.map((c) => [c.name, c.depth, c.ret, c.now]), [['fact(3)', 0, undefined, undefined], ['fact(2)', 1, undefined, undefined], ['fact(1)', 2, '1', true]]);
});

test('a crash and a variable without a value are named; a loop without an end is cut', { skip }, async () => {
  const crash = await play('int main(){\n  vector<int> a(3);\n  int sum = 0;\n  for (int i = 0; i <= 3; i++)\n    sum += a[i];\n  cout << sum;\n}');
  assert.equal(crash.says.at(-1), 'It crashed here: index 3 does not exist');
  assert.equal(crash.walk.steps.at(-1)!.line, 7);
  const unset = await play('int main(){\n  int count;\n  for (int i = 0; i < 2; i++)\n    count += i;\n  cout << count;\n}');
  assert.ok(unset.walk.steps.some((s) => s.tone === 'bad' && /^count never got a starting value/.test(s.say)), unset.says.join(' | '));
  const endless = await play('int main(){\n  int i = 0;\n  while (i < 5) {\n    i = 1;\n  }\n}');
  assert.equal(endless.walk.stopped, 'steps');
});

test('a line says what it stored once its calls came back', { skip }, async () => {
  const { says } = await play('int twice(int a) {\n  return a + a;\n}\nint main(){\n  int x = twice(2);\n  x = twice(x);\n  vector<int> dp(3);\n  dp[1] = twice(4);\n  x = twice(0) + 8;\n  cout << x;\n}');
  assert.deepEqual(says.filter((s) => !/^(Calls|twice)/.test(s)), ['x starts at 4', 'x becomes 8', 'dp is [0, 0, 0]', 'dp[1] becomes 8', 'x stays 8', 'Prints 8'], says.join(' | '));
});

test('a class: what it holds is in sight, but not before he gave it a value', { skip }, async () => {
  const { walk, says } = await play(`class Solution {
public:
  vector<int> path;
  int calls = 0;
  int memo[8];
  void go(int i) {
    calls++;
    if (i == 1) {
      return;
    }
    memset(memo, -1, sizeof(memo));
    path.push_back(i);
    go(i + 1);
    path.pop_back();
  }
};
int main(){
  Solution().go(0);
}`);
  const at = (say: string) => walk.steps[says.indexOf(say)];
  assert.deepEqual(says.filter((s) => /path|memo|calls/.test(s)), ['calls becomes 1', 'Every cell of memo is -1', '0 joins the end of path', 'calls becomes 2', '0 leaves the end of path'], says.join(' | '));
  assert.deepEqual(at('calls becomes 1').vars.map((v) => v.name), ['path', 'calls', 'i'], 'memo holds whatever was in memory: not shown yet');
  assert.ok(at('0 joins the end of path').vars.some((v) => v.name === 'memo'));
});

test('a big table in the class: the run is not cut, and only the part it used is kept', { skip }, async () => {
  const { walk, says } = await play(`class Solution {
public:
  int memo[1001][1001];
  int go(int i, int j) {
    if (i == 0 || j == 0) return 1;
    if (memo[i][j] != -1) return memo[i][j];
    memo[i][j] = go(i - 1, j) + go(i, j - 1);
    return memo[i][j];
  }
  int paths(int m, int n) {
    memset(memo, -1, sizeof(memo));
    return go(m, n);
  }
};
int main(){
  static Solution s;
  cout << s.paths(6, 6);
}`);
  assert.equal(walk.stopped, undefined);
  for (const s of ['Every cell of memo is -1', 'memo[1][1] becomes 2', 'memo[6][6] becomes 924']) assert.ok(says.includes(s), `${s}: ${says.slice(0, 12).join(' | ')}`);
  for (const s of walk.steps) for (const x of s.vars) if (x.name === 'memo') {
    assert.ok(x.v.k === 'arr' && x.v.n === 1001 && x.v.v.length === 8 && x.v.v.every((r) => r?.k === 'arr' && r.n === 1001 && r.v.length === 8));
  }
  assert.ok(JSON.stringify(walk).length < 1e6);
});
