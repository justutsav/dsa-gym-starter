// LeetCode problems: the generated main() compiled and run on LeetCode-format input, the comparator, the prints wrapper
// sent to LeetCode, and the importer's shaping. Offline: nothing here reaches leetcode.com.
import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { initGym } from '../launcher/init';
import { runSamples } from '../shared/actions';
import { compile, runBinary, runOneTest } from '../shared/judge';
import { LcQuestion, cppType, importLeetCode, lcCompileText, lcMatch, lcProgram, lcWrap, splitAnswer, unsupported, writeLeetCodeProblem } from '../shared/leetcode';
import { LcFn, Meta, P, codeLang, javaType, listTests, loadConfig, loadMeta, readCode, starterFile, writeJson } from '../shared/store';

before(() => {
  initGym();
});

const meta = (fn: LcFn, anyOrder = false) => ({ checker: 'leetcode', timeLimitMs: 5000, memoryLimitMb: 256, source: { platform: 'leetcode', num: '0', slug: 'x', difficulty: 'Easy', url: '', fn, anyOrder } }) as unknown as Meta;
const fn = (name: string, params: [string, string][], ret: string, paramindex?: number): LcFn =>
  ({ name, params: params.map(([n, type]) => ({ name: n, type })), return: { type: ret }, ...(paramindex === undefined ? {} : { output: { paramindex } }) });

async function judgeOne(m: Meta, code: string, input: string, expected: string) {
  const c = compile(lcProgram(m, code));
  assert.ok(c.ok, c.stderr);
  assert.equal(c.diagnostics.length, 0, c.stderr); // the generated parts compile with no warning under -Wall -Wextra -Wshadow
  return runOneTest(c.bin, input, expected, m, 'sample-1', true);
}

test('int(string): one string parameter', async () => {
  const m = meta(fn('titleToNumber', [['columnTitle', 'string']], 'integer'));
  const code = '#include <bits/stdc++.h>\nclass Solution {\npublic:\n    int titleToNumber(string s) { int v = 0; for (char c : s) v = v * 26 + (c - \'A\' + 1); return v; }\n};';
  const r = await judgeOne(m, code, '"ZY"\n', '701\n');
  assert.equal(r.status, 'pass');
  assert.equal(r.got, '701\n');
});

test('vector<int>(vector<int>&, int): "any order" ignores the order of the answer', async () => {
  const code = 'class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        for (int i = 0; i < (int)nums.size(); i++) for (int j = i + 1; j < (int)nums.size(); j++) if (nums[i] + nums[j] == target) return {j, i};\n        return {};\n    }\n};';
  const f = fn('twoSum', [['nums', 'integer[]'], ['target', 'integer']], 'integer[]');
  assert.equal((await judgeOne(meta(f, true), code, '[2,7,11,15]\n9\n', '[0,1]\n')).status, 'pass');
  const strict = await judgeOne(meta(f, false), code, '[2,7,11,15]\n9\n', '[0,1]\n');
  assert.equal(strict.status, 'wa');
  assert.equal(strict.got, '[1,0]\n');
});

test('bool(int)', async () => {
  const m = meta(fn('isPowerOfTwo', [['n', 'integer']], 'boolean'));
  const code = 'class Solution {\npublic:\n    bool isPowerOfTwo(int n) { return n > 0 && (n & (n - 1)) == 0; }\n};';
  assert.equal((await judgeOne(m, code, '16\n', 'true\n')).status, 'pass');
  assert.equal((await judgeOne(m, code, '-16\n', 'false\n')).status, 'pass');
});

test('void(vector<int>&) prints the parameter output.paramindex names', async () => {
  const m = meta(fn('moveZeroes', [['nums', 'integer[]']], 'void', 0));
  const code = 'class Solution {\npublic:\n    void moveZeroes(vector<int>& nums) { stable_partition(nums.begin(), nums.end(), [](int x) { return x != 0; }); }\n};';
  const r = await judgeOne(m, code, '[0,1,0,3,12]\n', '[1,3,12,0,0]\n');
  assert.equal(r.status, 'pass');
  assert.equal(r.got, '[1,3,12,0,0]\n');
});

test('double: printed with 5 decimals, compared within 1e-5', async () => {
  const m = meta(fn('findMaxAverage', [['nums', 'integer[]'], ['k', 'integer']], 'double'));
  const code = 'class Solution {\npublic:\n    double findMaxAverage(vector<int>& a, int k) { double s = 0, best; for (int i = 0; i < k; i++) s += a[i]; best = s; for (int i = k; i < (int)a.size(); i++) { s += a[i] - a[i - k]; best = max(best, s); } return best / k; }\n};';
  const r = await judgeOne(m, code, '[1,12,-5,-6,50,3]\n4\n', '12.75000\n');
  assert.equal(r.status, 'pass');
  assert.equal(r.got, '12.75000\n');
});

test('vector<vector<int>>: in and out', async () => {
  const m = meta(fn('transpose', [['matrix', 'integer[][]']], 'integer[][]'));
  const code = 'class Solution {\npublic:\n    vector<vector<int>> transpose(vector<vector<int>>& a) { vector<vector<int>> t(a[0].size(), vector<int>(a.size())); for (size_t i = 0; i < a.size(); i++) for (size_t j = 0; j < a[0].size(); j++) t[j][i] = a[i][j]; return t; }\n};';
  const r = await judgeOne(m, code, '[[1,2,3],[4,5,6]]\n', '[[1,4],[2,5],[3,6]]\n');
  assert.equal(r.status, 'pass');
  assert.equal(r.got, '[[1,4],[2,5],[3,6]]\n');
});

test('string[] in, string out; string[] out; character out', async () => {
  const lcp = meta(fn('longestCommonPrefix', [['strs', 'string[]']], 'string'));
  const code1 = 'class Solution {\npublic:\n    string longestCommonPrefix(vector<string>& s) { string p = s[0]; for (auto& w : s) while (w.compare(0, p.size(), p) != 0) p.pop_back(); return p; }\n};';
  assert.equal((await judgeOne(lcp, code1, '["flower","flow","flight"]\n', '"fl"\n')).got, '"fl"\n');
  const fb = meta(fn('fizzBuzz', [['n', 'integer']], 'list<string>'));
  const code2 = 'class Solution {\npublic:\n    vector<string> fizzBuzz(int n) { vector<string> r; for (int i = 1; i <= n; i++) r.push_back(i % 15 == 0 ? "FizzBuzz" : i % 3 == 0 ? "Fizz" : i % 5 == 0 ? "Buzz" : to_string(i)); return r; }\n};';
  const r2 = await judgeOne(fb, code2, '5\n', '["1","2","Fizz","4","Buzz"]\n');
  assert.equal(r2.status, 'pass');
  assert.equal(r2.got, '["1","2","Fizz","4","Buzz"]\n');
  const diff = meta(fn('findTheDifference', [['s', 'string'], ['t', 'string']], 'character'));
  const code3 = 'class Solution {\npublic:\n    char findTheDifference(string s, string t) { char x = 0; for (char c : s) x ^= c; for (char c : t) x ^= c; return x; }\n};';
  assert.equal((await judgeOne(diff, code3, '"abcd"\n"abcde"\n', '"e"\n')).got, '"e"\n');
});

test('his prints (cout, printf, cerr) never break the answer; they come back as prints', async () => {
  const m = meta(fn('isPowerOfTwo', [['n', 'integer']], 'boolean'));
  const code = 'class Solution {\npublic:\n    bool isPowerOfTwo(int n) {\n        cout << "n=" << n << endl;\n        printf("bits %d", __builtin_popcount(n));\n        cerr << "err line\\n";\n        return n > 0 && (n & (n - 1)) == 0;\n    }\n};';
  const r = await judgeOne(m, code, '8\n', 'true\n');
  assert.equal(r.status, 'pass');
  assert.equal(r.got, 'true\n');
  assert.match(r.prints ?? '', /n=8\nbits 1/);
  assert.match(r.prints ?? '', /err line/);
});

test('a crash before the answer is a runtime error, its prints kept', async () => {
  const m = meta(fn('isPowerOfTwo', [['n', 'integer']], 'boolean'));
  const code = 'class Solution {\npublic:\n    bool isPowerOfTwo(int n) { cout << "before" << endl; vector<int> v; return v.at(n); }\n};';
  const r = await judgeOne(m, code, '3\n', 'true\n');
  assert.equal(r.status, 're');
  assert.match(r.prints ?? '', /before/);
  // no endl: the print must not die in cout's buffer with the program
  const unflushed = await judgeOne(m, 'class Solution {\npublic:\n    bool isPowerOfTwo(int n) { cout << n * 7; abort(); }\n};', '3\n', 'true\n');
  assert.equal(unflushed.status, 're');
  assert.match(unflushed.prints ?? '', /^21/);
  assert.deepEqual(splitAnswer('x\ny', ''), { answer: null, prints: 'x\ny' });
  assert.equal(splitAnswer('21', '*** stack smashing detected ***: terminated\n').prints, '21\n*** stack smashing detected ***: terminated\n');
});

test('a bad input line is reported plainly', async () => {
  const m = meta(fn('isPowerOfTwo', [['n', 'integer']], 'boolean'));
  const code = 'class Solution {\npublic:\n    bool isPowerOfTwo(int n) { return n == 1; }\n};';
  const r = await judgeOne(m, code, '\n', 'true\n');
  assert.equal(r.status, 're');
  assert.match(r.prints ?? '', /needs 1 line, one per parameter \(n\)/);
});

test('compiler messages keep his line numbers', () => {
  const m = meta(fn('isPowerOfTwo', [['n', 'integer']], 'boolean'));
  const c = compile(lcProgram(m, 'class Solution {\npublic:\n    bool isPowerOfTwo(int n) {\n        return n == 1 + ;\n    }\n};'));
  assert.equal(c.ok, false);
  assert.equal(c.diagnostics.find((d) => d.severity === 'error')?.line, 4);
});

test('wrapper sent to LeetCode: prints off, if/else pairing, std::cout, endl, loops; nothing extra printed', async () => {
  const m = meta(fn('f', [['a', 'integer']], 'integer'));
  const code = [
    'class Solution {',
    'public:',
    '    int f(int a) {',
    '        int y = 0;',
    '        if (a > 0) cout << "pos" << endl; else y = 7;', // a macro without the else would steal this else
    '        for (int i = 0; i < 3; i++) std::cout << i << " ";',
    '        std::cerr << "dbg" << std::endl;',
    '        printf("%d\\n", a);',
    '        std::printf("x");',
    '        return y + a;',
    '    }',
    '};',
  ].join('\n');
  const wrapped = lcWrap(code);
  assert.match(wrapped, /#undef cout\n#undef cerr\n#undef printf\n$/);
  const c = compile(lcProgram(m, wrapped));
  assert.ok(c.ok, c.stderr);
  for (const [a, want] of [['5', '5\n'], ['-1', '6\n']]) {
    const r = await runBinary(c.bin, a + '\n', { timeLimitMs: 5000, memoryLimitMb: 256, outputLimitBytes: 1 << 20 });
    const s = splitAnswer(r.stdout, r.stderr);
    assert.equal(s.answer, want);
    assert.equal(s.prints, ''); // with the wrapper his prints are gone
  }
  // unwrapped, the same code prints (the local Run shows them)
  const plain = await judgeOne(m, code, '5\n', '5\n');
  assert.match(plain.prints ?? '', /^pos\n0 1 2 5\nx/); // stdout first, then stderr
  assert.match(plain.prints ?? '', /dbg\n$/);
  // the wrapped code's line numbers are his
  const bad = compile(lcProgram(m, lcWrap('class Solution {\npublic:\n    int f(int a) {\n        return a +;\n    }\n};')));
  assert.equal(bad.diagnostics.find((d) => d.severity === 'error')?.line, 4);
});

// ---- Java ----

async function judgeJava(m: Meta, code: string, input: string, expected: string) {
  const c = compile(lcProgram(m, code, 'java'), 'release', 'java');
  assert.ok(c.ok, c.stderr);
  assert.equal(c.stderr, '', 'the generated parts compile with no warning under -Xlint:all');
  return runOneTest(c.bin, input, expected, m, 'sample-1', true);
}
const java = (method: string) => `class Solution {\n    ${method}\n}\n`;

test('Java: every type in and out, as LeetCode writes it', async () => {
  const same = async (type: string, value: string, jt: string) => {
    assert.equal(javaType(type), jt);
    const r = await judgeJava(meta(fn('f', [['x', type]], type)), java(`public ${jt} f(${jt} x) { return x; }`), `${value}\n`, `${value}\n`);
    assert.deepEqual([type, r.status, r.got], [type, 'pass', `${value}\n`], r.prints);
  };
  await same('integer', '-7', 'int');
  await same('long', '9000000000', 'long');
  await same('double', '2.50000', 'double');
  await same('boolean', 'true', 'boolean');
  await same('string', String.raw`"a \"q\" \\ é"`, 'String');
  await same('character', '"x"', 'char');
  await same('integer[][]', '[[1,2],[],[3]]', 'int[][]');
  await same('character[][]', '[["1","0"],["0","1"]]', 'char[][]');
  await same('string[]', '["a","",""]', 'String[]');
  await same('list<string>', '["x","y"]', 'List<String>');
  await same('list<list<integer>>', '[[],[1],[1,2]]', 'List<List<Integer>>');
  await same('list<integer>[]', '[[1],[2,3]]', 'List<Integer>[]');
});

test('Java: subsets in any order, a void function, `public class Solution` with his own import and class', async () => {
  const subsets = java('public List<List<Integer>> subsets(int[] nums) { List<List<Integer>> out = new ArrayList<>(); for (int m = (1 << nums.length) - 1; m >= 0; m--) { List<Integer> s = new ArrayList<>(); for (int i = 0; i < nums.length; i++) if ((m >> i & 1) == 1) s.add(nums[i]); out.add(s); } return out; }');
  assert.equal((await judgeJava(meta(fn('subsets', [['nums', 'integer[]']], 'list<list<integer>>'), true), subsets, '[1,2]\n', '[[],[1],[2],[1,2]]\n')).status, 'pass');
  const zeroes = 'import java.util.*;\n\npublic class Solution {\n    public void moveZeroes(int[] nums) { int k = 0; for (int x : nums) if (x != 0) nums[k++] = x; while (k < nums.length) nums[k++] = 0; }\n}\nclass Reader {}\n';
  assert.equal((await judgeJava(meta(fn('moveZeroes', [['nums', 'integer[]']], 'void', 0)), zeroes, '[0,1,0,3]\n', '[1,3,0,0]\n')).got, '[1,3,0,0]\n');
});

test('Java: his prints stay apart, a crash and a compile error name his own line, a bad input is said plainly', async () => {
  const m = meta(fn('f', [['a', 'integer[]']], 'integer'));
  const ok = await judgeJava(m, java('public int f(int[] a) { System.out.print("hello"); System.err.println("e"); return a[0]; }'), '[5]\n', '5\n');
  assert.deepEqual([ok.status, ok.got, ok.prints], ['pass', '5\n', 'hello\ne\n']);
  const re = await judgeJava(m, java('public int f(int[] a) {\n        System.out.print("at");\n        return a[9];\n    }'), '[5]\n', '5\n');
  assert.equal(re.status, 're');
  assert.match(re.prints!, /^at[\s\S]*ArrayIndexOutOfBounds[\s\S]*Solution\.f\(Main\.java:4\)/);
  const ce = compile(lcProgram(m, java('public int f(int[] a) {\n        return "x";\n    }'), 'java'), 'release', 'java');
  assert.deepEqual([ce.ok, ce.diagnostics.map((d) => [d.line, d.col])], [false, [[3, 16]]]);
  const first = compile(lcProgram(m, 'class Solution { int f(int[] a) { return "x"; } }', 'java'), 'release', 'java');
  assert.deepEqual(first.diagnostics.map((d) => [d.line, d.col]), [[1, 42]]);
  assert.doesNotMatch(first.stderr, /import java/);
  const bad = await judgeJava(m, java('public int f(int[] a) { return 0; }'), '5\n', '0\n');
  assert.match(bad.prints!, /gym: expected \[ at character 1 of the input line: 5/);
});

test('Java sent to LeetCode: prints off, everything else of System kept, his words back in an error', () => {
  const m = meta(fn('f', [['a', 'integer']], 'integer'));
  const sent = lcWrap(java('public int f(int a) { System.out.println("debug"); if (a > 0) System.err.print(1); else System . out.print(2); long t = System.nanoTime(); return t > 0 ? a : 0; }'), 'java');
  assert.doesNotMatch(sent, /System\s*\.\s*(out|err)/);
  assert.match(sent, /System\.nanoTime/);
  return judgeJava(m, sent, '3\n', '3\n').then((r) => {
    assert.deepEqual([r.status, r.prints], ['pass', '']);
    const ce = compile(lcProgram(m, lcWrap(java('public int f(int a) { System.out.println(b); return a; }'), 'java'), 'java'), 'release', 'java');
    assert.equal(ce.ok, false);
    assert.match(lcCompileText(ce.stderr, 'java'), /Main\.java:2: error: cannot find symbol\n.*System\.out\.println\(b\)/);
  });
});

test('types Run on this laptop does not build: trees, linked lists, graphs, class design', () => {
  assert.equal(cppType('list<list<integer>>'), 'vector<vector<int>>');
  assert.equal(cppType('long[]'), 'vector<long long>');
  assert.equal(cppType('TreeNode'), null);
  assert.equal(unsupported(meta(fn('maxDepth', [['root', 'TreeNode']], 'integer'))), 'TreeNode');
  assert.equal(unsupported(meta(fn('reverseList', [['head', 'ListNode']], 'ListNode'))), 'ListNode');
  assert.equal(unsupported(meta(fn('cloneGraph', [['node', 'Node']], 'Node'))), 'Node');
  assert.equal(unsupported(meta({ ...fn('x', [], 'void'), systemdesign: true, classname: 'LRUCache' })), 'class design');
  assert.equal(unsupported(meta(fn('rotate', [['m', 'integer[][]']], 'void'))), 'a function that returns nothing');
  assert.equal(unsupported(meta(fn('f', [['a', 'integer[]']], 'integer'))), null);
  assert.throws(() => lcProgram(meta(fn('maxDepth', [['root', 'TreeNode']], 'integer')), ''), /trees, graphs and linked lists still have to be built\. Submit still works\./);
});

test('comparator: JSON deep-equal, 1e-5, any order, whitespace fallback', () => {
  assert.ok(lcMatch('[0,1]', '[0, 1]\n'));
  assert.ok(!lcMatch('[0,1]', '[1,0]'));
  assert.ok(lcMatch('[0,1]', '[1,0]', true));
  assert.ok(lcMatch('[[1,2],[3]]', '[[3],[1,2]]', true));
  assert.ok(!lcMatch('[[1,2],[3]]', '[[2,1],[3]]', true)); // only the top level is unordered
  assert.ok(lcMatch('2.00000', '2.000004'));
  assert.ok(!lcMatch('2.00000', '2.0001'));
  assert.ok(lcMatch('"fl"', '"fl"'));
  assert.ok(!lcMatch('"fl"', 'fl'));
  assert.ok(lcMatch('true', 'true\n'));
  assert.ok(!lcMatch('true', 'false'));
  assert.ok(lcMatch('not json  here', 'not json here'));
});

// made-up wording in LeetCode's HTML shape (three example shapes are handled; two are here)
const CONTENT = `<p>Return the indices of the two numbers in <code>nums</code>&nbsp;that add up to <code>target</code>.</p>
<p>Return them in any order.</p>
<p>&nbsp;</p>
<p><strong class="example">Example 1:</strong></p>
<pre>
<strong>Input:</strong> nums = [2,7,11,15], target = 9
<strong>Output:</strong> [0,1]
<strong>Explanation:</strong> Because nums[0] + nums[1] is 9.
</pre>
<p><strong class="example">Example 2:</strong></p>
<div class="example-block"><p><strong>Input:</strong> <span class="example-io">nums = [3,2,4], target = 6</span></p><p><strong>Output:</strong> <span class="example-io">[1,2]</span></p></div>
<p>&nbsp;</p>
<p><strong>Constraints:</strong></p>
<ul>
\t<li><code>2 &lt;= nums.length &lt;= 10<sup>4</sup></code></li>
\t<li><strong>Only one valid answer exists.</strong></li>
</ul>
<p>&nbsp;</p>
<strong>Follow-up:&nbsp;</strong>Faster than <code>O(n<sup>2</sup>)</code>?`;
const Q: LcQuestion = {
  questionId: '1', questionFrontendId: '1', title: 'Two Sum', titleSlug: 'two-sum', difficulty: 'Easy', content: CONTENT, isPaidOnly: false,
  topicTags: [{ slug: 'array' }, { slug: 'hash-table' }],
  codeSnippets: [{ langSlug: 'cpp', code: 'class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        \n    }\n};' },
    { langSlug: 'java', code: "class Solution {\n    public int[] twoSum(int[] nums, int target) { // LeetCode's own\n        \n    }\n}" }],
  metaData: JSON.stringify(fn('twoSum', [['nums', 'integer[]'], ['target', 'integer']], 'integer[]')),
  exampleTestcaseList: ['[2,7,11,15]\n9', '[3,2,4]\n6'],
};

test('import: shaping, tests, template, refresh in place, premium refused', async () => {
  const r = writeLeetCodeProblem(Q, { why: 'hashing warm-up' });
  assert.equal(r.unsupported, null);
  assert.equal(r.refreshed, false);
  const m = loadMeta(r.id);
  assert.match(r.id, /^p\d{4}-two-sum$/);
  assert.equal(m.checker, 'leetcode');
  assert.deepEqual(m.topics, ['arrays', 'hashing']);
  assert.equal(m.level, 2);
  assert.equal(m.why, 'hashing warm-up');
  assert.equal(m.source?.questionId, '1');
  assert.equal(m.source?.anyOrder, true);
  assert.equal(m.source?.fn?.name, 'twoSum');
  const md = fs.readFileSync(path.join(P.problem(r.id), 'problem.md'), 'utf8');
  assert.match(md, /## Constraints\n\n- 2 <= nums.length <= 10\^4\n- Only one valid answer exists\./);
  assert.match(md, /Follow-up/);
  assert.match(md, /## Explanation\n\n\*\*Example 1:\*\* Because nums\[0\]/);
  assert.doesNotMatch(md, /Example 2/);
  const tests = listTests(r.id);
  assert.deepEqual(tests.map((t) => t.name), ['sample-1', 'sample-2']);
  assert.equal(fs.readFileSync(tests[0].inFile, 'utf8'), '[2,7,11,15]\n9\n');
  assert.equal(fs.readFileSync(tests[1].outFile, 'utf8'), '[1,2]\n');
  // both templates wait beside the statement; his workspace is empty until he types, so the problem opens in his language
  assert.equal(fs.existsSync(P.workspace(r.id)), false);
  assert.match(readCode(r.id), /vector<int> twoSum/);
  writeJson(P.config(), { ...loadConfig(), language: 'java' });
  assert.equal(codeLang(r.id), 'java');
  assert.match(readCode(r.id), /public int\[\] twoSum\(int\[\] nums, int target\) \{ \/\/ LeetCode's own/);
  fs.rmSync(starterFile(r.id, 'java')); // imported before the starters were kept: rebuilt from the function's details
  assert.match(readCode(r.id), /^class Solution \{\n {4}public int\[\] twoSum\(int\[\] nums, int target\) \{/);
  writeJson(P.config(), { ...loadConfig(), language: 'cpp' });

  // Run judges the examples on this laptop
  const solved = 'class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        unordered_map<int, int> at;\n        for (int i = 0; i < (int)nums.size(); i++) {\n            if (at.count(target - nums[i])) return {i, at[target - nums[i]]};\n            at[nums[i]] = i;\n        }\n        return {};\n    }\n};\n';
  const run = await runSamples(r.id, solved);
  assert.equal(run.verdict, 'AC');
  assert.equal(run.passed, 2);

  // the same slug again: same id, his code kept, a refresh may drop an example
  const again = writeLeetCodeProblem({ ...Q, exampleTestcaseList: ['[2,7,11,15]\n9'] });
  assert.equal(again.id, r.id);
  assert.equal(again.refreshed, true);
  assert.equal(loadMeta(r.id).why, 'hashing warm-up');
  assert.equal(fs.readFileSync(P.workspace(r.id), 'utf8'), solved);
  assert.deepEqual(listTests(r.id).map((t) => t.name), ['sample-1']);

  assert.throws(() => writeLeetCodeProblem({ ...Q, titleSlug: 'paid', isPaidOnly: true }), /premium/);
  const tree = writeLeetCodeProblem({ ...Q, title: 'Maximum Depth', titleSlug: 'maximum-depth-of-binary-tree', metaData: JSON.stringify(fn('maxDepth', [['root', 'TreeNode']], 'integer')), exampleTestcaseList: ['[3,9,20,null,null,15,7]', '[1,null,2]'] });
  assert.equal(tree.unsupported, 'TreeNode');
  const notice = await runSamples(tree.id, 'class Solution {};');
  assert.match(notice.notice ?? '', /trees, graphs and linked lists still have to be built/);
});

test('GYM_NO_SYNC=1 refuses every LeetCode call', async () => {
  process.env.GYM_NO_SYNC = '1';
  try {
    await assert.rejects(importLeetCode('two-sum'), /LeetCode calls are switched off here/);
  } finally {
    process.env.GYM_NO_SYNC = '1'; // test/env.ts keeps it on for every test
  }
});

test('a weekly set never takes a LeetCode problem the gym has; a refresh keeps its key; a key that is not a date is refused', () => {
  const had = writeLeetCodeProblem(Q); // in the gym already (the import test), or now
  const file = path.join(P.problem(had.id), 'meta.json');
  const was = fs.readFileSync(file, 'utf8');
  assert.throws(() => writeLeetCodeProblem(Q, { set: '2026-12-18' }), /already in the gym/);
  assert.equal(fs.readFileSync(file, 'utf8'), was);
  const dup = { ...Q, questionId: '217', questionFrontendId: '217', title: 'Contains Duplicate', titleSlug: 'contains-duplicate' };
  const fresh = writeLeetCodeProblem(dup, { set: '2026-12-18' });
  assert.equal(loadMeta(fresh.id).set, '2026-12-18');
  writeLeetCodeProblem(dup);
  assert.equal(loadMeta(fresh.id).set, '2026-12-18');
  assert.throws(() => writeLeetCodeProblem({ ...dup, titleSlug: 'valid-anagram' }, { set: 'friday' }), /set must be a date YYYY-MM-DD/);
});
