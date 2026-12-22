import './env';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { APP_DIR, P } from '../shared/store';
import { EXAMPLES, SPECS, bitWidth, bitsOf, cellsOf, checkVisual, checkVisualFile, rowsOf, visualBlocks, visualHelp } from '../shared/visual';
import { graphLayout, lanes, listLayout, treeLayout } from '../shared/visual-layout';
import { listVisuals, visualsStamp } from '../shared/visuals';

const ok = (src: string) => assert.deepEqual(checkVisual(src), []);
const fails = (src: string, re: RegExp) => {
  const p = checkVisual(src);
  assert.ok(p.some((l) => re.test(l)), `expected ${re} in:\n${p.join('\n') || '(no problem reported)'}`);
};

test('visual: every example of `gym visual-help` is a drawing the check accepts', () => {
  for (const e of EXAMPLES) assert.deepEqual(checkVisual(e.source), [], e.name);
});

test('visual: the help names every component with its signature, taken from the library', () => {
  const help = visualHelp();
  for (const s of SPECS) assert.match(help, new RegExp(`^${s.name}\\(`, 'm'), s.name);
  assert.match(help, /^Arr\(values: \(string \| number\)\[\] \| string, pointers\?: Record<string, number>, marks\?: \{now\?: number\[\], ref\?: number\[\], good\?: number\[\], bad\?: number\[\], off\?: number\[\]\}, label\?: string\)$/m);
  assert.match(help, /```visual\nroot = Visual\(/);
});

test('visual: a string is one cell per character, and a value defined once is reused', () => {
  ok('root = Visual("Palindrome", [Arr("racecar", {i: 0, j: 6})])');
  ok('root = Visual("Two", [x, y])\nv = [4, 8]\nx = Arr(v)\ny = Arr(v, {i: 1})');
});

test('visual: what the parser reports comes back with the statement it is in', () => {
  fails('root = Visual("x", [a])\na = Arrr([1, 2])', /`a`: Unknown component "Arrr"/);
  fails('root = Visual("x", [a])\na = Arr()', /`a`: missing required field "\/values"/);
  fails('root = Visual("x", [a])\na = Arr([1, 2], "lo")', /`a`: field "\/pointers" expects object but got string/);
  fails('root = Visual("x", [a])', /`a` is used but never defined/);
  fails('root = Visual("x", [a])\na = Arr([1])\nb = Arr([2])', /`b` is defined but nothing uses it/);
});

test('visual: text that is no drawing, or stops half way, is refused', () => {
  fails('just some words', /nothing to draw/);
  fails('a = Arr([1, 2])', /No root statement/);
  fails('', /nothing to draw/);
});

test('visual: an index, a pointer, a bit or a cell outside the drawing is named', () => {
  fails('root = Visual("x", [Arr([1, 2, 3], null, {now: [3]})])', /marks\.now has 3, but the indexes run from 0 to 2/);
  fails('root = Visual("x", [Arr([1, 2, 3], {hi: 4})])', /pointer hi is at 4/);
  ok('root = Visual("x", [Arr([1, 2, 3], {lo: 3, hi: -1})])'); // one past either end is where a finished search leaves them
  fails('root = Visual("x", [Bits(5, 4, {now: [4]})])', /marks\.now has 4, but the bit positions run from 0 to 3/);
  fails('root = Visual("x", [Bits(300, 8)])', /300 does not fit in 8 bits/);
  fails('root = Visual("x", [Bits(1.5)])', /not a whole number/);
  fails('root = Visual("x", [Grid(["ab", "cd"], {good: [[2, 0]]})])', /marks\.good has \[2,0\]/);
  ok('root = Visual("x", [Grid([[1, 2], [3, 4]], {good: [[1, 1]]}, "dp")])');
});

test('visual: steps need two frames, a short caption, and a line that the code has', () => {
  const steps = (body: string, code = '') => `root = Visual("x", [Steps([${body}]${code})])`;
  fails(steps('Step("only one", [Arr([1])])'), /1 step: a walk-through needs at least 2/);
  fails(steps(`Step("${'w'.repeat(111)}", [Arr([1])]), Step("b", [Arr([1])])`), /caption is 111 characters/);
  fails(steps('Step("a", [Arr([1])], 1), Step("b", [Arr([1])])'), /line is given, but its Steps has no code/);
  fails(steps('Step("a", [Arr([1])], 3), Step("b", [Arr([1])])', ', "int x;\\nx = 1;"'), /line 3, but the code has lines 1 to 2/);
  fails(steps('Step("a", []), Step("b", [Arr([1])])'), /show is empty/);
  ok(steps('Step("a", [Arr([1])], 2), Step("b", [Vars({x: 1})], 1)', ', "int x;\\nx = 1;"'));
});

test('visual: a quiz needs an answer among its options; a comparison one label per value', () => {
  fails('root = Visual("x", [Quiz("q?", ["a", "b"], 2)])', /answer 2, but the options are numbered 0 to 1/);
  fails('root = Visual("x", [Quiz("q?", ["a"], 0)])', /1 options: from 2 to 5/);
  fails('root = Visual("x", [Quiz("q?", ["a", "a"], 0)])', /two options are the same/);
  fails('root = Visual("x", [Compare(["a", "b"], [1])])', /2 labels for 1 values/);
  ok('root = Visual("x", [Compare(["a", "b"], [1, 20], "steps", "computed: n = 20")])');
  ok('root = Visual("x", [Compare(["a", "b"], [1, 20], "mastery", "measured: gym stats", 100)])');
  fails('root = Visual("x", [Compare(["a", "b"], [1, 20], "steps", null, 10)])', /of is 10/);
  ok('root = Visual("x", [Roadmap([Stage("Binary search", ["p0001-find-in-sorted"], "why now"), Stage("Basics", null, null, true)], "plan")])');
  fails('root = Visual("x", [Roadmap([Stage("Only one")])])', /1 stage: from 2/);
  fails('root = Visual("x", [Roadmap([Stage("a", ["p0001 Find in Sorted"]), Stage("b")])])', /not a problem id/);
  fails('root = Visual("x", [Roadmap([Stage(""), Stage("b")])])', /title is empty/);
  fails('root = Visual("x", [Roadmap([Stage("a", ["p0001-find-in-sorted"], null, true), Stage("b")])])', /done is for a stage without problems/);
});

test('visual: $variables and tool calls are not part of a drawing', () => {
  fails('$n = 3\nroot = Visual("x", [Arr([1, 2])])', /\$variables, Query and Mutation are not part of a drawing/);
});

test('visual: the blocks of a file are found by their fence, and each problem says which drawing it is in', () => {
  const good = 'root = Visual("x", [Arr([1])])';
  const md = `# Title\n\ntext\n\n\`\`\`visual\n${good}\n\`\`\`\n\n\`\`\`cpp\nint x;\n\`\`\`\n\n~~~visual\nroot = Visual("y", [Arr([])])\n~~~\n`;
  assert.deepEqual(visualBlocks(md).map((b) => [b.line, b.source.split('\n')[0]]), [[5, good], [13, 'root = Visual("y", [Arr([])])']]);
  const r = checkVisualFile(md);
  assert.equal(r.blocks, 2);
  assert.deepEqual(r.problems.length, 1);
  assert.match(r.problems[0], /^drawing 2 \(line 13\): .*Arr: values is empty/);
  // a fence quoted inside a longer fence is an example, not a drawing
  assert.equal(visualBlocks('````md\n```visual\nroot = nonsense\n```\n````\n').length, 0);
  assert.deepEqual(checkVisualFile('no drawing here'), { blocks: 0, problems: [] });
});

test('visual: bits and cells are worked out the same for the page and the check', () => {
  assert.deepEqual(bitsOf(12, 8), [0, 0, 0, 0, 1, 1, 0, 0]);
  assert.deepEqual(bitsOf(-1, 4), [1, 1, 1, 1]);
  assert.deepEqual(bitsOf(2 ** 32 - 1, 32).length, 32);
  assert.deepEqual([bitWidth(255), bitWidth(256), bitWidth(-128), bitWidth(-129), bitWidth(70000), bitWidth(5, 4)], [8, 16, 8, 16, 32, 4]);
  assert.deepEqual(cellsOf('abc'), ['a', 'b', 'c']);
  assert.deepEqual(cellsOf([1, 'x']), ['1', 'x']);
  assert.deepEqual(rowsOf(['*', '***']), [['*', '', ''], ['*', '*', '*']]);
});

const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(APP_DIR, 'dist', 'shared', 'cli.js'), ...args], { encoding: 'utf8' });
const fence = (source: string) => '```visual\n' + source + '\n```\n';

test('visuals: no folder yet is no cards; then newest first, the title from the first heading, other files left out', () => {
  assert.deepEqual(listVisuals(), []);
  assert.equal(visualsStamp(), '');
  fs.mkdirSync(path.join(P.visuals(), 'src'), { recursive: true });
  fs.writeFileSync(path.join(P.visuals(), 'older.md'), `# The older one\n\n${fence(EXAMPLES[0].source)}`);
  fs.utimesSync(path.join(P.visuals(), 'older.md'), new Date('2026-12-01T10:00:00Z'), new Date('2026-12-01T10:00:00Z'));
  fs.writeFileSync(path.join(P.visuals(), 'newer.md'), fence(EXAMPLES[1].source)); // no heading: the key stands in
  fs.writeFileSync(path.join(P.visuals(), 'src', 'trace.cpp'), 'int main() {}\n');
  fs.writeFileSync(path.join(P.visuals(), 'Not A Key.md'), '# skipped\n');
  const before = visualsStamp();
  assert.deepEqual(listVisuals().map((c) => [c.key, c.title, c.updated.slice(0, 10)]), [['newer', 'newer', new Date().toISOString().slice(0, 10)], ['older', 'The older one', '2026-12-01']]);
  fs.appendFileSync(path.join(P.visuals(), 'older.md'), '\nmore\n');
  assert.notEqual(visualsStamp(), before, 'the stamp changes when a card is written');
});

test('gym check-visual: OK for a file that draws, the reasons and exit 1 for one that does not; with no file, every drawing', () => {
  const good = path.join(P.visuals(), 'older.md');
  let r = cli('check-visual', good);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^visuals\/older\.md: OK, 1 drawing$/m);
  fs.mkdirSync(P.advice(), { recursive: true });
  fs.writeFileSync(path.join(P.advice(), 'outside-x.md'), `# X\n\n## Better way\n\n${fence('root = Visual("x", [Arr([1], null, {now: [4]})])')}`);
  fs.writeFileSync(path.join(P.advice(), 'outside-plain.md'), '# No drawing here\n');
  r = cli('check-visual');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /visuals\/older\.md: OK/);
  assert.match(r.stderr, /advice\/outside-x\.md:\n- line 5: `root`: Arr: marks\.now has 4, but the indexes run from 0 to 0/);
  assert.doesNotMatch(r.stdout + r.stderr, /outside-plain/, 'a file without a drawing is not named when every file is checked');
  r = cli('check-visual', path.join(P.advice(), 'outside-plain.md'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no ```visual block in this file/);
});

test('gym visual-help prints the components and examples', () => {
  const r = cli('visual-help');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trimEnd(), visualHelp());
});

test('visual: a step may ask him to predict, and a wrong option may say why not', () => {
  ok('root = Visual("x", [Steps([a, b])])\na = Step("start", [Arr([1, 2], {i: 0}), Quiz("next?", ["0", "1"], 1, "one right", ["it moves", ""])])\nb = Step("moved", [Arr([1, 2], {i: 1})])');
  fails('root = Visual("x", [Steps([a, b])])\na = Step("start", [Quiz("next?", ["0", "1"], 1)])\nb = Step("moved", [Arr([1, 2])])', /show has only a Quiz/);
  fails('root = Visual("x", [Quiz("q?", ["a", "b"], 0, "w", ["only one"])])', /whyNot has 1 lines for 2 options/);
});

test('visual: ref marks the cells a step reads', () => {
  ok('root = Visual("x", [Grid([[1, 1], [1, 2]], {now: [[1, 1]], ref: [[0, 1], [1, 0]]})])');
  fails('root = Visual("x", [Arr([1, 2], null, {ref: [2]})])', /marks\.ref has 2, but the indexes run from 0 to 1/);
});

test('visual: null skips an argument in the middle', () => {
  ok('root = Visual("x", [Bits(256, null, null, "x"), Steps([a, b], "int i;")])\na = Step("start", [Arr([1])], null)\nb = Step("end", [Arr([2])], 1)');
});

test('visual: a tree, a graph and a list draw alone and inside a step', () => {
  ok('root = Visual("BST", [Tree([4, 2, 7, 1, 3], [[1, 2], [3, 4]], {cur: 2}, {now: [2]}, {ref: [[0, 1]]}, "bst")])');
  ok('root = Visual("Right only", [Tree([1, 2, 3], [[null, 1], [2]])])');
  ok('root = Visual("Weighted", [Graph(["A", "B", "C"], [["A", "B", 4], ["B", "C", 1], ["C", "A", 2]], true, {now: ["B"]}, {good: [["A", "B"]]})])');
  ok('root = Visual("Undirected", [Graph([0, 1], [[0, 1]], false, null, {bad: [[1, 0]]})])'); // either end first when there are no arrows
  ok('root = Visual("Null end", [List([1, 2, 3], {head: 0, fast: 3})])');
  ok('root = Visual("Walk", [Steps([Step("start", [Tree([1, 2], [[1]], {cur: 0})]), Step("down", [Graph([1, 2], [[1, 2]]), List([1, 2], {p: 1}, null, 0)])])])');
});

test('visual: a tree that is no tree, and marks or pointers on nodes it lacks, are named', () => {
  fails('root = Visual("x", [Tree([1, 2, 3], [[1, 5]])])', /node 0 has child 5, but the nodes run from 0 to 2/);
  fails('root = Visual("x", [Tree([1, 2, 3], [[1, 2], [2]])])', /node 2 is a child of both 0 and 1/);
  fails('root = Visual("x", [Tree([1, 2, 3], [[1]])])', /no parent for node 2/);
  fails('root = Visual("x", [Tree([1, 2, 3], [[], [2], [1]])])', /node 2, 1: a loop of children, not under node 0/);
  fails('root = Visual("x", [Tree([1, 2], [[1], [0]])])', /node 1 has child 0, but node 0 is the root/);
  fails('root = Visual("x", [Tree([1, 2], [[1], [], []])])', /children has 3 lists for 2 nodes/);
  fails('root = Visual("x", [Tree([1, 2], [[1]], {cur: 2})])', /pointer cur is at 2/);
  fails('root = Visual("x", [Tree([1, 2], [[1]], null, {now: [9]})])', /marks\.now has 9, but the nodes run from 0 to 1/);
  fails('root = Visual("x", [Tree([1, 2, 3], [[1, 2]], null, null, {now: [[1, 2]]})])', /edgeMarks\.now has \[1,2\], but an edge is a \[parent, child\] pair/);
  fails(`root = Visual("x", [Tree([${Array.from({ length: 32 }, (_, i) => i).join(', ')}], [])])`, /32 nodes: at most 31/);
  fails('root = Visual("x", [Tree(["a very long value"], [])])', /over 8 characters/);
});

test('visual: a graph names its edges, marks and layers by its nodes, and stays small', () => {
  fails('root = Visual("x", [Graph([0, 1], [[0, 2]])])', /edge \[0,2\] names node 2, which is not in nodes \(the nodes are 0, 1\)/);
  fails('root = Visual("x", [Graph([0, 1], [[0, 0]])])', /goes from a node to itself/);
  fails('root = Visual("x", [Graph([0, 1], [[0, 1], [1, 0]])])', /edge 1 - 0 is given twice/);
  ok('root = Visual("x", [Graph([0, 1], [[0, 1], [1, 0]], true)])'); // with arrows, both ways are two edges
  fails('root = Visual("x", [Graph([0, 1], [[0]])])', /write \[from, to\] or \[from, to, weight\]/);
  fails('root = Visual("x", [Graph([0, 1, 1], [])])', /node 1 is listed twice/);
  fails('root = Visual("x", [Graph(["A", "B"], [["A", "B"]], false, {now: ["C"]})])', /marks\.now has "C", which is not in nodes/);
  fails('root = Visual("x", [Graph([0, 1, 2], [[0, 1]], true, null, {good: [[1, 0]]})])', /edgeMarks\.good has \[1,0\], but there is no such edge/);
  fails('root = Visual("x", [Graph([0, 1, 2], [], false, null, null, [[0], [1]])])', /layers leave out node 2/);
  fails('root = Visual("x", [Graph([0, 1], [], false, null, null, [[0, 1], [1, 7]])])', /node 1 is in two layers/);
  fails('root = Visual("x", [Graph([0, 1], [], false, null, null, [[0, 1], [7]])])', /layers name 7/);
  fails('root = Visual("x", [Graph([0, 1, 2], [[0, 2]], false, null, null, [[0, 1, 2]])])', /edge 0 - 2 joins two nodes of one row with others between them/);
  ok('root = Visual("x", [Graph([0, 1, 2], [[0, 1], [1, 2]], false, null, null, [[0, 1, 2]])])');
  fails(`root = Visual("x", [Graph([${Array.from({ length: 13 }, (_, i) => i).join(', ')}], [])])`, /13 nodes: at most 12/);
});

test('visual: a list points back only to a node it has, and a pointer sits on a node or on null', () => {
  fails('root = Visual("x", [List([1, 2, 3], null, null, 3)])', /cycle is 3, but the nodes run from 0 to 2/);
  fails('root = Visual("x", [List([1, 2, 3], {fast: 4})])', /pointer fast is at 4, but a pointer sits from 0 \(the head\) to 3 \(the null/);
  fails('root = Visual("x", [List([1, 2, 3], {fast: 3}, null, 1)])', /a list with a cycle has no null/);
  fails('root = Visual("x", [List([1, 2], null, {bad: [2]})])', /marks\.bad has 2/);
  fails('root = Visual("x", [List([])])', /values is empty/);
});

test('visual layout: the same input draws the same picture, and no two nodes overlap', () => {
  const apart = (l: ReturnType<typeof treeLayout>) => l.nodes.every((a, i) => l.nodes.every((b, j) => i >= j || Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= 30));
  const inside = (l: ReturnType<typeof treeLayout>) => l.nodes.every((n) => n.x - n.w / 2 >= 0 && n.x + n.w / 2 <= l.w && n.y - 15 >= 0 && n.y + 15 <= l.h);
  const full = { values: Array.from({ length: 31 }, (_, i) => i), children: Array.from({ length: 15 }, (_, i) => [2 * i + 1, 2 * i + 2]) };
  const tree = treeLayout(full);
  assert.deepEqual(treeLayout(full), tree);
  assert.ok(apart(tree) && inside(tree));
  assert.equal(tree.edges.length, 30);
  // a lone child keeps its side: a right child stands right of its parent, a left child left
  const side = treeLayout({ values: [1, 2, 3], children: [[null, 1], [2, null]] });
  assert.ok(side.nodes[1].x > side.nodes[0].x && side.nodes[2].x < side.nodes[1].x, JSON.stringify(side.nodes));
  // a narrow dock gets less air, and a wide word at the root costs the leaves nothing
  const words = { values: ['beginning', 'a', 'b', 'aa', 'ab', 'ba', 'bb'], children: [[1, 2], [3, 4], [5, 6]] };
  const tight = treeLayout(words, 4);
  assert.ok(apart(tight) && inside(tight) && tight.w < treeLayout(words).w && tight.w < 4 * tight.nodes[0].w, `${tight.w}`);
  const g = { nodes: Array.from({ length: 12 }, (_, i) => i), edges: [[0, 6, 5], [6, 0, 2]], directed: true };
  const circle = graphLayout(g);
  assert.deepEqual(graphLayout(g), circle);
  assert.ok(apart(circle) && inside(circle));
  assert.notEqual(circle.edges[0].d, circle.edges[1].d); // both ways: two lines side by side, not one over the other
  assert.ok(circle.edges.every((e) => e.head) && circle.edges[0].text === '5');
  // a weight reads as its own edge's: it never stands on another edge (B → C's 3 stood on B → D)
  const d = { nodes: ['A', 'B', 'C', 'D', 'E', 'F'], edges: [['A', 'B', 4], ['A', 'C', 2], ['C', 'B', 1], ['B', 'C', 3], ['B', 'D', 5], ['C', 'E', 10], ['D', 'E', 3], ['E', 'F', 2], ['D', 'F', 6]], directed: true };
  const dij = graphLayout(d);
  const node = (v: unknown) => dij.nodes.find((n) => n.v === String(v))!;
  for (const e of dij.edges) for (const o of dij.edges) {
    if (o === e || (o.ends[0] === e.ends[1] && o.ends[1] === e.ends[0])) continue;
    const [a, b] = o.ends.map(node), t = Math.max(0, Math.min(1, ((e.mid.x - a.x) * (b.x - a.x) + (e.mid.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
    const off = Math.hypot(e.mid.x - a.x - t * (b.x - a.x), e.mid.y - a.y - t * (b.y - a.y));
    assert.ok(off > 11, `the weight of ${e.ends.join(' → ')} is ${off.toFixed(1)} px from ${o.ends.join(' → ')}`);
  }
  const rows = graphLayout({ nodes: [0, 1, 2, 3], edges: [], layers: [[0], [1, 2], [3]] });
  assert.ok(apart(rows) && inside(rows) && rows.nodes[1].y === rows.nodes[2].y && rows.nodes[0].x === rows.nodes[3].x);
  const list = listLayout({ values: [1, 2, 3], pointers: { slow: 0, fast: 3 } });
  assert.deepEqual(list.nodes.map((n) => n.v + ':' + n.ptrs.join(',')), ['1:slow', '2:', '3:', 'null:fast']);
  assert.ok(apart(list) && inside(list) && list.edges.length === 3);
  const loop = listLayout({ values: [1, 2, 3], cycle: 1 });
  assert.equal(loop.nodes.length, 3); // no null end
  assert.ok(inside(loop) && loop.edges.length === 3 && loop.edges[2].ends[1] === 1);
});

const scene = (items: string, rest = '') => `root = Visual("t", [a])\na = Scene(10, 5, [${items}]${rest})`;
test('visual: a scene names an item that is off the stage, has no id, shares one, or has no room for its text', () => {
  ok(scene('{id: "d", x: 0, y: 0, w: 10, h: 5, text: "disk", look: "round", mark: "now", over: true}', ', [{x: 0, y: 4, w: 10, h: 1, look: "solid"}], "pegs"'));
  fails(scene('{id: "d", x: 8, y: 0, w: 4, h: 1}'), /"d" stands from \(8, 0\) to \(12, 1\), outside the 10 x 5 stage/);
  fails(scene('{x: 0, y: 0, w: 1, h: 1}'), /no id/);
  fails(scene('{id: "d", x: 0, y: 0, w: 1, h: 1}, {id: "d", x: 2, y: 0, w: 1, h: 1}'), /two items have the id "d"/);
  fails(scene('{id: "d", x: 0, y: 0, w: 1, h: 1, text: "seven"}'), /room for 4 characters/);
  fails(scene('{id: "d", x: 0, y: 0, w: 1, h: 1, look: "star"}'), /star/);
  fails(scene(''), /items is empty/);
  const two = (w: number) => (`root = Visual("t", [s])\ns = Steps([a, b])\na = Step("one", [Scene(10, 5, [{id: "d", x: 0, y: 0, w: 1, h: 1}])])\nb = Step("two", [Scene(${w}, 5, [{id: "d", x: 1, y: 0, w: 1, h: 1}])])`);
  ok(two(10));
  fails(two(12), /10 x 5 in one step and 12 x 5 in another/);
});

test('visual: a call stack has a call in it and stays shallow', () => {
  const calls = (c: string) => (`root = Visual("t", [a])\na = Calls([${c}])`);
  ok(calls('"solve(2, A, B)", "solve(1, A, C)"'));
  fails(calls(''), /calls is empty/);
  fails(calls(Array(9).fill('"f()"').join(', ')), /9 calls deep/);
});

test('visual: a number line keeps its points and spans on the line', () => {
  const line = (a: string) => checkVisual(`root = Visual("t", [n])\nn = NumberLine(${a})`);
  assert.deepEqual(line('0, 30, [{at: 15, name: "mid", mark: "bad"}], [{from: 0, to: 14, text: "left", mark: "now"}]'), []);
  assert.match(line('5, 5, [{at: 5}]').join(), /min must be smaller/);
  assert.match(line('0, 10, [{at: 11}]').join(), /a point is 11, outside the line from 0 to 10/);
  assert.match(line('0, 10, null, [{from: 6, to: 2}]').join(), /from comes first/);
  assert.match(line('0, 10').join(), /nothing to show/);
});

test('visual: pieces that would touch stand in different rows', () => {
  assert.deepEqual(lanes([[0, 10], [5, 20], [30, 40]]), [0, 1, 0]);
  assert.deepEqual(lanes([[0, 10], [10, 20]], 0), [0, 0], 'the thrown-away half stands beside what is left, not over it');
});

test('visual: check-visual refuses what a tired student cannot use, the page still draws it', () => {
  const md = (src: string) => '# t\n\n```visual\n' + src + '\n```\n';
  const says = (src: string) => { assert.deepEqual(checkVisual(src), [], 'it draws'); return checkVisualFile(md(src)).problems.join('\n'); };
  assert.match(says('root = Visual("t", [v])\nv = Vars({"1st": "p0023 Fibonacci"})'), /shows him the id p0023/);
  assert.match(says('root = Visual("t", [c])\nc = Compare(["bits", "arrays"], [67, 19], "mastery")'), /draw a Roadmap/);
  assert.match(says('root = Visual("t", [w])\nw = Steps([a, b])\na = Step("one", [Vars({x: 1})])\nb = Step("two", [Vars({x: 2})])'), /only Vars/);
  assert.equal(says('root = Visual("t", [r])\nr = Roadmap([a, b])\na = Stage("Recursion", ["p0023-fibonacci-number"])\nb = Stage("Sorting")'), '', 'a stage names its problems by id');
});

test('visual: the opening of a topic is short lines only, each screen with its own number of them', () => {
  const opening = EXAMPLES.find((e) => /new topic opens/.test(e.name))!.source;
  const but = (from: string | RegExp, to: string) => {
    const out = opening.replace(from, to);
    assert.notEqual(out, opening, `nothing to replace: ${from}`);
    return out;
  };
  ok(opening);
  fails(but('The undo: Forget to', `The undo: ${'forget it and '.repeat(9)}`), /watch, line 1 is \d+ characters: at most 110, one short line/);
  fails(but('Sudoku: Write', 'Sudoku, write'), /cases, line 1 has no bold words/);
  fails(but('1848: A chess', 'In the year 1848: A chess'), /from, line 1: the part before ": " is 16 characters: at most 10/);
  fails(but(/use = \[.*\]/, 'use = ["You need all of them"]'), /use has 1 line: from 2 to 4/);
  fails(but(/, with: "57,310[^"]*"/, ', with: ""'), /why, line 2 (has no bold words|is empty)/);
  fails(but('Make a choice and go on.', 'Make a choice and go on. '.repeat(4)), /what is \d+ characters: at most 100/);
  const bare = but(/puzzle: "[^"]*", /, '');
  assert.deepEqual(checkVisual(bare), [], 'an opening written before the puzzle still draws');
  assert.match(checkVisualFile('```visual\n' + bare + '\n```\n').problems.join('\n'), /why has no puzzle/);
  fails(but(/puzzle: "[^"]*"/, `puzzle: "${'x'.repeat(171)}"`), /why, puzzle is 171 characters: at most 170/);
});
