// Visuals: drawings the coach writes for him (owner, 2026-12-12: "explanations can be made using this ... the coach
// should have this"). A drawing is a fenced block ```visual in any markdown of the gym (visuals/, advice/, notes/, an
// editorial), written in OpenUI Lang (openui.com, MIT): one `name = Component(args)` per line, starting at `root`.
// This module is the vocabulary: the components the coach may use and what each takes. It has no renderer and needs
// neither node nor the browser, so three places share it:
//   - the page draws a block with these components (client/src/ui/visual/, through OpenUI's React Renderer);
//   - `gym check-visual` checks a file the coach wrote, with the same parser, before he sees it;
//   - `gym visual-help` prints the components for the coach, so its skill file never repeats (or misses) one.
import './zod-csp'; // first: see that file
import { createLibrary, createParser, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';

/** The fence's language: ```visual */
export const VISUAL_LANG = 'visual';
export const LIMITS = { cells: 64, gridRows: 24, bits: 32, steps: 60, caption: 110, title: 60, options: 5, bars: 6, question: 200, option: 80, why: 160, source: 20_000, treeNodes: 31, graphNodes: 12, graphEdges: 30, listNodes: 16, node: 8, stages: 10, stageProblems: 6, sceneSide: 40, sceneItems: 40, calls: 8, call: 44, linePoints: 12, lineSpans: 10, lineText: 24 };
/** The lines of a Topic: how many, how long its bold words (the part before ": ") and the rest may be. Short on purpose
 *  (owner, 2026-12-16: "make sure that the coach don't write all the things in a large ass paragraph"), with room for a whole sentence: clipped words taught a newcomer nothing (owner, 2026-12-17). */
export const TOPIC: Record<'from' | 'why' | 'use' | 'skip' | 'cases' | 'inside' | 'cool' | 'path' | 'watch', { n: [number, number]; lead?: number; rest: number }> = {
  from: { n: [1, 3], lead: 10, rest: 110 }, why: { n: [2, 2], lead: 26, rest: 120 }, use: { n: [2, 4], rest: 90 }, skip: { n: [1, 3], rest: 90 }, cases: { n: [3, 5], lead: 22, rest: 90 },
  inside: { n: [1, 3], lead: 24, rest: 110 }, cool: { n: [1, 3], lead: 14, rest: 120 }, path: { n: [3, 7], rest: 30 }, watch: { n: [2, 4], lead: 22, rest: 110 },
};
export const TOPIC_WHAT = 100;
export const TOPIC_PUZZLE = 170;
/** "Undo: take it out after the call" as its bold words and the rest. */
export const leadOf = (line: string): [string, string] => { const k = line.indexOf(': '); return k < 0 ? ['', line] : [line.slice(0, k), line.slice(k + 2)]; };
/** A gym problem's id (= PROBLEM_ID in shared/store.ts, which needs node). */
const PROBLEM = /^p\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---- the components (key order = argument order: required first) ----------------------------------------------------

const value = z.union([z.string(), z.number()]);
const at = z.array(z.number());
const marks = z.object({ now: at.optional(), ref: at.optional(), good: at.optional(), bad: at.optional(), off: at.optional() });
const cellMarks = z.object({ now: z.array(at).optional(), ref: z.array(at).optional(), good: z.array(at).optional(), bad: z.array(at).optional(), off: z.array(at).optional() });
/** Marks that name a node of a Graph (by its name) or an edge ([from, to]). */
const markSet = <T extends z.ZodType>(t: T) => z.object({ now: z.array(t).optional(), ref: z.array(t).optional(), good: z.array(t).optional(), bad: z.array(t).optional(), off: z.array(t).optional() });
const spec = <T extends z.ZodObject>(name: string, description: string, props: T) => defineComponent({ name, description, props, component: null });

const Arr = spec('Arr', 'An array, or a string (one character per cell), with its indexes. pointers: name → index, drawn under that cell; -1 and n are allowed (before the first cell, after the last). marks: indexes. Inside Steps a pointer that moved leaves its name in grey where it stood.', z.object({
  values: z.union([z.array(value), z.string()]),
  pointers: z.record(z.string(), z.number()).optional(),
  marks: marks.optional(),
  label: z.string().optional(),
}));
const Bits = spec('Bits', 'A number in binary, bit 0 on the right. width: how many bits to draw (default 8, or as many as the number needs). marks: bit positions. Bits that follow each other stand as one stack, every row as wide as the widest, so an operation lines up (x, x - 1, x & (x - 1)).', z.object({
  value: z.number(),
  width: z.number().optional(),
  marks: marks.optional(),
  label: z.string().optional(),
}));
const Grid = spec('Grid', 'A matrix, a DP table, or a character pattern (rows as strings). marks: [row, column] pairs.', z.object({
  rows: z.union([z.array(z.array(value)), z.array(z.string())]),
  marks: cellMarks.optional(),
  label: z.string().optional(),
}));
const Vars = spec('Vars', 'Named values: the variables at this point, or what a map or a set holds. Inside Steps a value that changed since the step before shows "old → new" by itself.', z.object({
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  label: z.string().optional(),
}));
const Tree = spec('Tree', 'A tree, node 0 at the top (the root). A node is named by its index in values. children: for each node, the indexes of its children, left to right ([] for a leaf; the lists of leaves at the end may be left off). In a binary tree write null for a missing child: [null, 4] is a right child only. pointers: name → node, drawn under it. marks: nodes. edgeMarks: [parent, child] pairs.', z.object({
  values: z.array(value),
  children: z.array(z.array(z.number().nullable())),
  pointers: z.record(z.string(), z.number()).optional(),
  marks: marks.optional(),
  edgeMarks: cellMarks.optional(),
  label: z.string().optional(),
}));
const Graph = spec('Graph', 'A small graph. nodes: their names (numbers or short strings); edges, marks and layers name nodes by these. edges: [from, to] or [from, to, weight]. directed: true draws arrows. Drawn on a circle; give layers (rows of node names, top to bottom: BFS levels, a topological order, every node in one row) to draw it in rows. edgeMarks: [from, to] pairs.', z.object({
  nodes: z.array(value),
  edges: z.array(z.array(value)),
  directed: z.boolean().optional(),
  marks: markSet(value).optional(),
  edgeMarks: markSet(z.array(value)).optional(),
  layers: z.array(z.array(value)).optional(),
  label: z.string().optional(),
}));
const List = spec('List', 'A linked list: boxes joined by arrows, from the head (node 0) to null. A node is named by its index. pointers: name → node, drawn over it; the number of nodes is the null at the end (fast = null). cycle: the node the last one points back to (then there is no null). marks: nodes.', z.object({
  values: z.array(value),
  pointers: z.record(z.string(), z.number()).optional(),
  marks: marks.optional(),
  cycle: z.number().optional(),
  label: z.string().optional(),
}));
const item = z.object({
  id: z.string().optional(), x: z.number(), y: z.number(), w: z.number(), h: z.number(),
  text: value.optional(), look: z.enum(['box', 'round', 'solid', 'frame', 'label']).optional(), mark: z.enum(['now', 'ref', 'good', 'bad', 'off']).optional(), over: z.boolean().optional(),
});
const Scene = spec('Scene', 'The real things of the problem, placed freely: the disks and pegs of Tower of Hanoi, water in jugs, people in a queue, a robot on a floor. w, h: the size of the stage in units of your choice; x runs right, y runs DOWN, and an item is its top left corner and its size. items: what can move, each with an id. Inside Steps an item keeps its id, and it slides and resizes from its old place to its new one; one that is new fades in. over: true lifts it up, across and down instead of straight (a disk off its peg). ground: what never moves (pegs, floor, walls), drawn behind and without ids: define it once and reuse it. look: box (default), round (a person, a ball), solid (filled: pegs, floor, water), frame (an empty outline around other items: a window), label (text only).', z.object({
  w: z.number(),
  h: z.number(),
  items: z.array(item),
  ground: z.array(item).optional(),
  label: z.string().optional(),
}));
const NumberLine = spec('NumberLine', 'A line of numbers from min to max, for anything that is a range or a distance: the search space of a binary search (one span from lo to hi, the thrown-away part marked off, lo, mid and hi as points), intervals that overlap or merge, a gap between two values, a jump. points: a dot at a value with a short name ("mid"); the value is written by itself. spans: a bar from one value to another with a short text. Spans that overlap are stacked. Keep min and max the same in every step.', z.object({
  min: z.number(),
  max: z.number(),
  points: z.array(z.object({ at: z.number(), name: value.optional(), mark: z.enum(['now', 'ref', 'good', 'bad', 'off']).optional() })).optional(),
  spans: z.array(z.object({ from: z.number(), to: z.number(), text: value.optional(), mark: z.enum(['now', 'ref', 'good', 'bad', 'off']).optional() })).optional(),
  label: z.string().optional(),
}));
const Calls = spec('Calls', 'A recursion as a staircase: every call one step further in. The calls open at this moment, the first one first, the one that is running last. Write each parameter with its name, so he sees what his variables hold in that call: "solve(n=2, from=A, to=B)". When a call comes back, keep it one step longer as the last line with its value after an arrow: "fact(n=2) -> 2".', z.object({
  calls: z.array(z.string()),
  label: z.string().optional(),
}));
const Quiz = spec('Quiz', 'A question he answers with a click. answer: the index of the right option (0 = the first). why: one line shown once he is right. whyNot: one line per option, shown when he picks that one: the mistake behind it ("" for the right option). Inside a Step it makes him predict the next step.', z.object({
  question: z.string(),
  options: z.array(z.string()),
  answer: z.number(),
  why: z.string().optional(),
  whyNot: z.array(z.string()).optional(),
}));
const Step = spec('Step', 'One frame of Steps. The first step is the start; each later one is one decision and the change it makes. caption: what just happened and why, at most 12 words. show: the state AFTER it (and, if you like, one Quiz that makes him predict the next step). line: the line of the Steps code that just ran (1 = its first line).', z.object({
  caption: z.string(),
  show: z.array(z.union([Arr.ref, Bits.ref, Grid.ref, Vars.ref, Tree.ref, Graph.ref, List.ref, Scene.ref, NumberLine.ref, Calls.ref, Quiz.ref])),
  line: z.number().optional(),
}));
const Steps = spec('Steps', 'A walk-through he steps through (buttons, or ← →) or plays. code: the C++ being traced, drawn beside the frames with the current line lit.', z.object({
  steps: z.array(Step.ref),
  code: z.string().optional(),
}));
const Compare = spec('Compare', 'Numbers side by side as bars (steps, ms, bytes). Only when the size of real numbers IS the point (10^10 steps against 10^5): never for his mastery, his scores or his progress, which the Dashboard shows. note: where the numbers come from ("computed: N·Q at N = Q = 2·10^5"). of: what a full bar stands for; give it for every percent, mastery or score (100), or the largest value fills its bar.', z.object({
  labels: z.array(z.string()),
  values: z.array(z.number()),
  unit: z.string().optional(),
  note: z.string().optional(),
  of: z.number().optional(),
}));
const Stage = spec('Stage', 'One stop of a Roadmap. title: the topic in one to three words, it stands under its stop ("Binary search"). problems: ids of gym problems ("p0001-find-in-sorted"); each is drawn with its name and its live state, and opens with a click. note: one line, why this one now or what to watch. done: true only for a finished stage without problems; one with problems is done when he has solved them all.', z.object({
  title: z.string(),
  problems: z.array(z.string()).optional(),
  note: z.string().optional(),
  done: z.boolean().optional(),
}));
const Roadmap = spec('Roadmap', 'A plan as a map: every stage is a stop on one winding path, walked up to where he is. What comes next, an order to learn things in. Use this for any plan, never Steps, never Vars. A click on a stop shows its note and its problems. The first stage that is not done is drawn as the one he is at, and it moves on by itself as he solves.', z.object({
  stages: z.array(Stage.ref),
  label: z.string().optional(),
}));
const picture = z.union([Arr.ref, Bits.ref, Grid.ref, Tree.ref, Graph.ref, List.ref, Scene.ref, NumberLine.ref, Calls.ref]);
const Topic = spec('Topic', 'How a topic he has not met opens: eight small screens he clicks through, one question each. It is the whole drawing, nothing beside it. Write it for someone who has never heard of the topic, in whole, friendly sentences, the way you would tell a friend; never clipped notes. what: the topic in one plain sentence. from: where it comes from, a date and what happened ("1848: a chess puzzle asks for it"). why: puzzle first: the small question the whole screen is about, with its rule and one thing that passes and one that fails, so that he could try it by hand. Then what that puzzle costs without the topic and with it, the size first, the same thing counted both times ("2,097,150 letters written: You finish every word, then check it."). use / skip: when to reach for it, when not. cases: where it is used, a name and how ("Sudoku: fill a cell, erase it when stuck"). inside: what it uses internally (the call stack, a heap, hashing) and what that means for him. cool: things worth telling a friend, the number or the name first ("92: ways to place 8 queens"). path: what you will do together, in order, a few words each; the first one is what his button asks you for. watch: what usually goes wrong. Lines of from, why, cases, inside, cool and watch are "bold words: the rest". picture: one drawing of the idea, shown with why: the same puzzle, small enough to see whole, its label saying what one circle or box stands for. inner: one drawing of what happens inside, on that example too. Only facts you are sure of: run a program for a count, and leave out a date or a name you would have to guess.', z.object({
  what: z.string(),
  from: z.array(z.string()),
  why: z.object({ puzzle: z.string().optional(), without: z.string(), with: z.string() }), // optional: an opening written before 2026-12-17 still draws, checkTaste asks for it
  use: z.array(z.string()),
  skip: z.array(z.string()),
  cases: z.array(z.string()),
  inside: z.array(z.string()),
  cool: z.array(z.string()),
  path: z.array(z.string()),
  watch: z.array(z.string()),
  picture: picture.optional(),
  inner: picture.optional(),
}));
const Ask = spec('Ask', 'A button that sends this question to you in the chat: a follow-up he is likely to want. At most 2 in a drawing.', z.object({
  question: z.string(),
}));
const Visual = spec('Visual', 'The drawing: a title (what it shows, at most 8 words) and its parts, top to bottom.', z.object({
  title: z.string(),
  children: z.array(z.union([Steps.ref, Arr.ref, Bits.ref, Grid.ref, Vars.ref, Tree.ref, Graph.ref, List.ref, Scene.ref, NumberLine.ref, Calls.ref, Quiz.ref, Compare.ref, Roadmap.ref, Topic.ref, Ask.ref])),
}));

/** Every component, the root first. The page gives each its renderer (client/src/ui/visual/parts.tsx). */
export const SPECS = [Visual, Steps, Step, Arr, Bits, Grid, Vars, Tree, Graph, List, Scene, NumberLine, Calls, Quiz, Compare, Roadmap, Stage, Topic, Ask];
/** What each renderer is given. A part inside another (a Step's `show`) arrives as a parsed element, not as these. */
export interface Props {
  Visual: z.infer<typeof Visual.props>; Steps: z.infer<typeof Steps.props>; Step: z.infer<typeof Step.props>; Arr: z.infer<typeof Arr.props>;
  Bits: z.infer<typeof Bits.props>; Grid: z.infer<typeof Grid.props>; Vars: z.infer<typeof Vars.props>; Quiz: z.infer<typeof Quiz.props>;
  Compare: z.infer<typeof Compare.props>; Roadmap: z.infer<typeof Roadmap.props>; Stage: z.infer<typeof Stage.props>; Ask: z.infer<typeof Ask.props>;
  Tree: z.infer<typeof Tree.props>; Graph: z.infer<typeof Graph.props>; List: z.infer<typeof List.props>;
  Scene: z.infer<typeof Scene.props>; NumberLine: z.infer<typeof NumberLine.props>; Calls: z.infer<typeof Calls.props>; Topic: z.infer<typeof Topic.props>;
}
export const ROOT = 'Visual';
const library = createLibrary({ root: ROOT, components: SPECS });

// ---- what the page and the check both need to know about a value ------------------------------------------------------

export const MARKS = ['now', 'ref', 'good', 'bad', 'off'] as const;
export const LOOKS = ['box', 'round', 'solid', 'frame', 'label'] as const;
export type Marks = Partial<Record<(typeof MARKS)[number], number[]>>;
export type CellMarks = Partial<Record<(typeof MARKS)[number], number[][]>>;

/** The cells of an Arr: a string is one character per cell. */
export const cellsOf = (values: unknown): string[] => (typeof values === 'string' ? [...values] : Array.isArray(values) ? values.map(String) : []);
/** The rows of a Grid, each padded to the widest row (a pattern's rows may end early). */
export function rowsOf(rows: unknown): string[][] {
  const out = Array.isArray(rows) ? rows.map(cellsOf) : [];
  const w = Math.max(0, ...out.map((r) => r.length));
  return out.map((r) => [...r, ...Array<string>(w - r.length).fill('')]);
}
/** How many bits a Bits draws: the width asked for, else 8, 16 or 32, whichever first holds the value. */
export function bitWidth(v: number, width?: number): number {
  if (width != null) return width; // null: the coach skipped the argument
  for (const w of [8, 16]) if (v >= -(2 ** (w - 1)) && v < 2 ** w) return w;
  return 32;
}
/** The bits of `v` as 0/1, the highest first; a negative number in two's complement of that width. */
export function bitsOf(v: number, width: number): number[] {
  const u = BigInt.asUintN(width, BigInt(Math.trunc(v)));
  return Array.from({ length: width }, (_, i) => Number((u >> BigInt(width - 1 - i)) & 1n));
}

// ---- checking a drawing --------------------------------------------------------------------------------------------

interface El { type: 'element'; typeName: string; props: Record<string, any>; statementId?: string; componentId?: string; hasDynamicProps?: boolean }
const isEl = (v: unknown): v is El => !!v && typeof v === 'object' && (v as El).type === 'element';
let parser: ReturnType<typeof createParser> | null = null;

/** What is wrong with one drawing's source; empty when the page will draw all of it. Each line names the statement. */
export function checkVisual(source: string): string[] {
  if (source.length > LIMITS.source) return [`the drawing is ${source.length} characters long: keep one under ${LIMITS.source} (one idea per drawing)`];
  parser ??= createParser(library.toJSONSchema(), ROOT);
  const r = parser.parse(source);
  const out: string[] = [];
  // a part written inside another statement has the id `<statement>.<n>`: the statement is what the coach can find
  const where = (e: { statementId?: string; componentId?: string; component?: string }) => {
    const id = (e.statementId ?? e.componentId)?.replace(/\.\d+$/, '');
    return id ? `\`${id}\`: ` : e.component ? `${e.component}: ` : '';
  };
  for (const e of r.meta.errors) out.push(where(e) + e.message);
  for (const name of r.meta.unresolved) out.push(`\`${name}\` is used but never defined`);
  for (const name of r.meta.orphaned) out.push(`\`${name}\` is defined but nothing uses it, so it is not drawn: put it in its parent's list, or delete the line`);
  if (Object.keys(r.stateDeclarations).length || r.queryStatements.length || r.mutationStatements.length) out.push('$variables, Query and Mutation are not part of a drawing: write plain values');
  if (!r.root) return out.length ? out : ['nothing to draw: the first line must be `root = Visual("title", [...])`'];
  if (r.meta.incomplete) out.push('the drawing stops in the middle of a statement (an unclosed bracket or quote)');

  const walk = (el: El, inSteps: boolean, code: string | null) => {
    const p = el.props;
    const bad = (msg: string) => out.push(where(el) + `${el.typeName}: ${msg}`);
    const intsIn = (name: string, xs: unknown, lo: number, hi: number, what: string) => {
      for (const x of Array.isArray(xs) ? xs : []) if (!Number.isInteger(x) || x < lo || x > hi) bad(`${name} has ${JSON.stringify(x)}, but ${what} run from ${lo} to ${hi}`);
    };
    const tooLong = (what: string, xs: unknown) => {
      for (const x of Array.isArray(xs) ? xs : []) if (String(x).length > LIMITS.node) bad(`${what} ${JSON.stringify(x)} is over ${LIMITS.node} characters: a node holds a short value`);
    };
    if (el.hasDynamicProps) bad('write plain values (no $variables, no @functions)');
    switch (el.typeName) {
      case 'Visual': {
        if (!String(p.title ?? '').trim()) bad('the title is empty');
        else if (String(p.title).length > LIMITS.title) bad(`the title is ${String(p.title).length} characters: at most ${LIMITS.title}`);
        if (!p.children?.length) bad('it has no parts');
        if ((p.children ?? []).filter((c: El) => c.typeName === 'Ask').length > 2) bad('more than 2 Ask buttons');
        break;
      }
      case 'Steps': {
        const n = p.steps?.length ?? 0;
        if (n < 2) bad(`${n} step${n === 1 ? '' : 's'}: a walk-through needs at least 2 (for one state, put the Arr straight into the Visual)`);
        if (n > LIMITS.steps) bad(`${n} steps: at most ${LIMITS.steps} (trace a smaller input)`);
        if (typeof p.code === 'string' && !p.code.trim()) bad('code is empty: leave the argument out');
        const stage = new Map<string, string>(); // a stage that changes size between steps would make everything on it jump
        for (const c of ((p.steps ?? []) as El[]).flatMap((x) => (x?.props?.show ?? []) as El[])) {
          if (c?.typeName !== 'Scene') continue;
          const name = c.props.label ?? '', size = `${c.props.w} x ${c.props.h}`, first = stage.get(name) ?? size;
          if (first !== size) { bad(`the Scene${name ? ` "${name}"` : ''} is ${first} in one step and ${size} in another: one size in every step`); break; }
          stage.set(name, size);
        }
        break;
      }
      case 'Step': {
        const cap = String(p.caption ?? '');
        if (!cap.trim()) bad('the caption is empty');
        else if (cap.length > LIMITS.caption) bad(`the caption is ${cap.length} characters: at most ${LIMITS.caption} (about 12 words)`);
        if (!p.show?.length) bad('show is empty: a step shows the state after it');
        else if ((p.show as El[]).every((c) => c.typeName === 'Quiz')) bad('show has only a Quiz: a step shows a state too (a Scene, an Arr, Bits, Grid, Vars, Tree, Graph, List or Calls)');
        if ((p.show ?? []).filter((c: El) => c.typeName === 'Quiz').length > 1) bad('more than one Quiz in a step');
        if (p.line != null) {
          const lines = code === null ? 0 : code.replace(/\n+$/, '').split('\n').length;
          if (code === null) bad('line is given, but its Steps has no code');
          else if (!Number.isInteger(p.line) || p.line < 1 || p.line > lines) bad(`line ${p.line}, but the code has lines 1 to ${lines}`);
        }
        break;
      }
      case 'Arr': {
        const n = cellsOf(p.values).length;
        if (!n) bad('values is empty');
        if (n > LIMITS.cells) bad(`${n} cells: at most ${LIMITS.cells} (trace a smaller input)`);
        for (const m of MARKS) intsIn(`marks.${m}`, p.marks?.[m], 0, n - 1, 'the indexes');
        for (const [name, i] of Object.entries(p.pointers ?? {})) if (!Number.isInteger(i) || (i as number) < -1 || (i as number) > n) bad(`pointer ${name} is at ${JSON.stringify(i)}, but a pointer sits from -1 (before the first cell) to ${n} (after the last)`);
        break;
      }
      case 'Bits': {
        if (!Number.isInteger(p.value) || p.value < -(2 ** 31) || p.value >= 2 ** 32) bad(`value ${p.value} is not a whole number that fits 32 bits`);
        if (p.width != null && (!Number.isInteger(p.width) || p.width < 1 || p.width > LIMITS.bits)) bad(`width ${p.width}: from 1 to ${LIMITS.bits}`);
        else if (Number.isInteger(p.value)) {
          const w = bitWidth(p.value, p.width);
          if (p.value >= 2 ** w || p.value < -(2 ** (w - 1))) bad(`${p.value} does not fit in ${w} bits`);
          for (const m of MARKS) intsIn(`marks.${m}`, p.marks?.[m], 0, w - 1, 'the bit positions');
        }
        break;
      }
      case 'Grid': {
        const rows = rowsOf(p.rows);
        const w = rows[0]?.length ?? 0;
        if (!rows.length || !w) bad('rows is empty');
        if (rows.length > LIMITS.gridRows || w > LIMITS.cells) bad(`${rows.length} rows of ${w}: at most ${LIMITS.gridRows} rows of ${LIMITS.cells}`);
        for (const m of MARKS) for (const rc of p.marks?.[m] ?? []) {
          if (!Array.isArray(rc) || rc.length !== 2 || !Number.isInteger(rc[0]) || !Number.isInteger(rc[1]) || rc[0] < 0 || rc[0] >= rows.length || rc[1] < 0 || rc[1] >= w) {
            bad(`marks.${m} has ${JSON.stringify(rc)}, but a cell is [row, column] with rows 0 to ${rows.length - 1} and columns 0 to ${w - 1}`);
          }
        }
        break;
      }
      case 'Tree': {
        const n = p.values?.length ?? 0;
        if (!n) bad('values is empty');
        if (n > LIMITS.treeNodes) bad(`${n} nodes: at most ${LIMITS.treeNodes} (draw a smaller tree)`);
        tooLong('a value', p.values);
        const kids: unknown[] = p.children ?? [];
        if (kids.length > n) bad(`children has ${kids.length} lists for ${n} nodes: one list per node, in the order of values`);
        const parent = new Map<number, number>();
        kids.forEach((list, i) => {
          for (const c of Array.isArray(list) ? list : []) {
            if (c === null) continue;
            if (!Number.isInteger(c) || c < 0 || c >= n) bad(`node ${i} has child ${JSON.stringify(c)}, but the nodes run from 0 to ${n - 1}`);
            else if (c === 0) bad(`node ${i} has child 0, but node 0 is the root`);
            else if (c === i) bad(`node ${i} lists itself as its child`);
            else if (parent.has(c)) bad(`node ${c} is a child of both ${parent.get(c)} and ${i}: a node has one parent`);
            else parent.set(c, i);
          }
        });
        const orphans = Array.from({ length: n }, (_, i) => i).filter((i) => i > 0 && !parent.has(i));
        if (orphans.length) bad(`no parent for node ${orphans.join(', ')}: put each node but 0 (the root) in one children list`);
        else {
          const seen = new Set([0]);
          for (const i of seen) for (const c of (Array.isArray(kids[i]) ? kids[i] : []) as unknown[]) if (typeof c === 'number' && parent.get(c) === i) seen.add(c);
          if (seen.size < n) bad(`node ${[...parent.keys()].filter((i) => !seen.has(i)).join(', ')}: a loop of children, not under node 0 (a tree has no loop)`);
        }
        for (const m of MARKS) intsIn(`marks.${m}`, p.marks?.[m], 0, n - 1, 'the nodes');
        for (const [name, i] of Object.entries(p.pointers ?? {})) if (!Number.isInteger(i) || (i as number) < 0 || (i as number) >= n) bad(`pointer ${name} is at ${JSON.stringify(i)}, but the nodes run from 0 to ${n - 1}`);
        for (const m of MARKS) for (const pc of p.edgeMarks?.[m] ?? []) {
          if (!Array.isArray(pc) || pc.length !== 2 || parent.get(pc[1]) !== pc[0]) bad(`edgeMarks.${m} has ${JSON.stringify(pc)}, but an edge is a [parent, child] pair of the tree`);
        }
        break;
      }
      case 'Graph': {
        const names: string[] = (p.nodes ?? []).map(String);
        const has = new Set(names);
        const all = `(the nodes are ${names.join(', ')})`;
        if (!names.length) bad('nodes is empty');
        if (names.length > LIMITS.graphNodes) bad(`${names.length} nodes: at most ${LIMITS.graphNodes} (draw a smaller graph)`);
        const twice = names.find((x, k) => names.indexOf(x) !== k);
        if (twice !== undefined) bad(`node ${twice} is listed twice: every node has its own name`);
        tooLong('a node name', p.nodes);
        const key = (a: unknown, b: unknown) => (p.directed ? [String(a), String(b)] : [String(a), String(b)].sort()).join('\n');
        const arrow = (e: unknown[]) => `${JSON.stringify(e[0])} ${p.directed ? '→' : '-'} ${JSON.stringify(e[1])}`;
        const edges = new Set<string>();
        if ((p.edges?.length ?? 0) > LIMITS.graphEdges) bad(`${p.edges.length} edges: at most ${LIMITS.graphEdges}`);
        for (const e of p.edges ?? []) {
          if (!Array.isArray(e) || e.length < 2 || e.length > 3) { bad(`edge ${JSON.stringify(e)}: write [from, to] or [from, to, weight]`); continue; }
          const missing = e.slice(0, 2).filter((x) => !has.has(String(x)));
          if (missing.length) bad(`edge ${JSON.stringify(e)} names node ${missing.map((x) => JSON.stringify(x)).join(' and ')}, which is not in nodes ${all}`);
          else if (String(e[0]) === String(e[1])) bad(`edge ${JSON.stringify(e)} goes from a node to itself: a loop is not drawn`);
          else if (edges.has(key(e[0], e[1]))) bad(`edge ${arrow(e)} is given twice`);
          else edges.add(key(e[0], e[1]));
          if (e.length === 3) tooLong('a weight', [e[2]]);
        }
        for (const m of MARKS) for (const x of p.marks?.[m] ?? []) if (!has.has(String(x))) bad(`marks.${m} has ${JSON.stringify(x)}, which is not in nodes ${all}`);
        for (const m of MARKS) for (const e of p.edgeMarks?.[m] ?? []) {
          if (!Array.isArray(e) || e.length !== 2 || !edges.has(key(e[0], e[1]))) bad(`edgeMarks.${m} has ${JSON.stringify(e)}, but there is no such edge: write [from, to] of an edge in edges`);
        }
        if (Array.isArray(p.layers)) {
          const placed = new Set<string>();
          for (const x of p.layers.flat()) {
            if (!has.has(String(x))) bad(`layers name ${JSON.stringify(x)}, which is not in nodes ${all}`);
            else if (placed.has(String(x))) bad(`node ${x} is in two layers: each node goes in one row`);
            placed.add(String(x));
          }
          const left = names.filter((x) => !placed.has(x));
          if (left.length) bad(`layers leave out node ${left.join(', ')}: every node goes in one row`);
          const where = new Map((p.layers as unknown[][]).flatMap((row, y) => row.map((x, k): [string, number[]] => [String(x), [y, k]])));
          for (const e of p.edges ?? []) {
            const [a, b] = Array.isArray(e) ? [where.get(String(e[0])), where.get(String(e[1]))] : [];
            if (a && b && a[0] === b[0] && Math.abs(a[1] - b[1]) > 1) bad(`edge ${arrow(e)} joins two nodes of one row with others between them, so it would pass behind those: put the two side by side, or leave layers out`);
          }
        }
        break;
      }
      case 'List': {
        const n = p.values?.length ?? 0;
        if (!n) bad('values is empty');
        if (n > LIMITS.listNodes) bad(`${n} nodes: at most ${LIMITS.listNodes} (trace a shorter list)`);
        tooLong('a value', p.values);
        const cycle = p.cycle != null;
        if (cycle && (!Number.isInteger(p.cycle) || p.cycle < 0 || p.cycle >= n)) bad(`cycle is ${JSON.stringify(p.cycle)}, but the nodes run from 0 to ${n - 1}: cycle is the node the last one points back to`);
        for (const m of MARKS) intsIn(`marks.${m}`, p.marks?.[m], 0, n - 1, 'the nodes');
        for (const [name, i] of Object.entries(p.pointers ?? {})) {
          if (!Number.isInteger(i) || (i as number) < 0 || (i as number) > (cycle ? n - 1 : n)) {
            bad(cycle ? `pointer ${name} is at ${JSON.stringify(i)}, but the nodes run from 0 to ${n - 1} (a list with a cycle has no null)` : `pointer ${name} is at ${JSON.stringify(i)}, but a pointer sits from 0 (the head) to ${n} (the null after the last node)`);
          }
        }
        break;
      }
      case 'Scene': {
        const side = (v: unknown) => typeof v === 'number' && v > 0 && v <= LIMITS.sceneSide;
        if (!side(p.w) || !side(p.h)) { bad(`the stage is ${p.w} x ${p.h}: each side is over 0 and at most ${LIMITS.sceneSide}`); break; }
        const items: any[] = p.items ?? [], ground: any[] = p.ground ?? [];
        if (!items.length) bad('items is empty: what moves goes there (what never moves goes in ground)');
        if (items.length + ground.length > LIMITS.sceneItems) bad(`${items.length + ground.length} items: at most ${LIMITS.sceneItems} with the ground (use a smaller input)`);
        const ids = new Set<string>();
        for (const it of items) {
          if (!it?.id) bad(`an item at (${it?.x}, ${it?.y}) has no id: without one it cannot move`);
          else if (ids.has(it.id)) bad(`two items have the id ${JSON.stringify(it.id)}`);
          else ids.add(it.id);
        }
        for (const it of [...items, ...ground]) {
          const name = `item ${JSON.stringify(it?.id ?? it?.text ?? 'of the ground')}`;
          if (![it?.x, it?.y, it?.w, it?.h].every(Number.isFinite)) { bad(`${name} needs numbers for x, y, w and h`); continue; }
          if (it.w < 0 || it.h < 0) bad(`${name} has a negative size`);
          // a hair of slack: thirds and tenths do not add up exactly
          else if (it.x < -1e-6 || it.y < -1e-6 || it.x + it.w > p.w + 1e-6 || it.y + it.h > p.h + 1e-6) bad(`${name} stands from (${it.x}, ${it.y}) to (${it.x + it.w}, ${it.y + it.h}), outside the ${p.w} x ${p.h} stage`);
          if (it.look != null && !LOOKS.includes(it.look)) bad(`${name} has look ${JSON.stringify(it.look)}: one of ${LOOKS.join(', ')}`);
          if (it.mark != null && !MARKS.includes(it.mark)) bad(`${name} has mark ${JSON.stringify(it.mark)}: one of ${MARKS.join(', ')}`);
          // in a narrow dock the stage is about 280px wide and a letter 7px
          const room = Math.max(1, Math.floor((it.w / p.w) * 40));
          if (it.text != null && String(it.text).length > room) bad(`${name} has room for ${room} character${room === 1 ? '' : 's'} at its width, but its text is ${JSON.stringify(it.text)}: make it wider or the text shorter`);
        }
        break;
      }
      case 'NumberLine': {
        if (!(Number.isFinite(p.min) && Number.isFinite(p.max) && p.min < p.max)) { bad(`min is ${p.min} and max is ${p.max}: min must be smaller`); break; }
        const inside = (v: unknown, what: string) => { if (typeof v !== 'number' || v < p.min || v > p.max) bad(`${what} is ${JSON.stringify(v)}, outside the line from ${p.min} to ${p.max}`); };
        const short = (v: unknown) => { if (v != null && String(v).length > LIMITS.lineText) bad(`${JSON.stringify(v)} is over ${LIMITS.lineText} characters: the caption has room for more`); };
        if (!p.points?.length && !p.spans?.length) bad('no points and no spans: nothing to show on the line');
        if ((p.points?.length ?? 0) > LIMITS.linePoints || (p.spans?.length ?? 0) > LIMITS.lineSpans) bad(`at most ${LIMITS.linePoints} points and ${LIMITS.lineSpans} spans`);
        for (const x of p.points ?? []) { inside(x?.at, 'a point'); short(x?.name); }
        for (const x of p.spans ?? []) { inside(x?.from, 'the start of a span'); inside(x?.to, 'the end of a span'); if (x?.from > x?.to) bad(`a span runs from ${x.from} to ${x.to}: from comes first (an empty range is no span)`); short(x?.text); }
        break;
      }
      case 'Calls': {
        const n = p.calls?.length ?? 0;
        if (!n) bad('calls is empty: leave the part out, or show the call that just returned in the caption');
        if (n > LIMITS.calls) bad(`${n} calls deep: at most ${LIMITS.calls} (use a smaller input)`);
        for (const c of p.calls ?? []) if (!String(c).trim() || String(c).length > LIMITS.call) bad(`the call ${JSON.stringify(c)} is empty or over ${LIMITS.call} characters`);
        break;
      }
      case 'Vars':
        if (!Object.keys(p.values ?? {}).length) bad('values is empty');
        break;
      case 'Quiz': {
        const n = p.options?.length ?? 0;
        if (!String(p.question ?? '').trim()) bad('the question is empty');
        else if (String(p.question).length > LIMITS.question) bad(`the question is over ${LIMITS.question} characters`);
        if ((p.options ?? []).some((o: string) => !String(o).trim() || String(o).length > LIMITS.option)) bad(`an option is empty or over ${LIMITS.option} characters`);
        if (n < 2 || n > LIMITS.options) bad(`${n} options: from 2 to ${LIMITS.options}`);
        else if (!Number.isInteger(p.answer) || p.answer < 0 || p.answer >= n) bad(`answer ${p.answer}, but the options are numbered 0 to ${n - 1}`);
        if (new Set(p.options ?? []).size !== n) bad('two options are the same');
        if (typeof p.why === 'string' && p.why.length > LIMITS.why) bad(`why is over ${LIMITS.why} characters: one line`);
        if (Array.isArray(p.whyNot)) {
          if (p.whyNot.length !== n) bad(`whyNot has ${p.whyNot.length} lines for ${n} options: one per option, "" for the right one`);
          else if (p.whyNot.some((w: string) => String(w).length > LIMITS.why)) bad(`a whyNot line is over ${LIMITS.why} characters`);
        }
        break;
      }
      case 'Compare': {
        const n = p.labels?.length ?? 0;
        if (n !== (p.values?.length ?? 0)) bad(`${n} labels for ${p.values?.length ?? 0} values`);
        else if (n < 2 || n > LIMITS.bars) bad(`${n} bars: from 2 to ${LIMITS.bars}`);
        if ((p.values ?? []).some((v: number) => !(v >= 0) || !Number.isFinite(v))) bad('a value is negative or not a number');
        else if (p.of != null && !(p.of > 0 && p.of >= Math.max(...p.values))) bad(`of is ${p.of}: it is the most a value can be, and no value may pass it`);
        break;
      }
      case 'Roadmap': {
        const n = p.stages?.length ?? 0;
        if (n < 2 || n > LIMITS.stages) bad(`${n} stage${n === 1 ? '' : 's'}: from 2 to ${LIMITS.stages}`);
        break;
      }
      case 'Stage': {
        const title = String(p.title ?? '').trim();
        if (!title) bad('the title is empty');
        else if (title.length > LIMITS.title) bad(`the title is ${title.length} characters: at most ${LIMITS.title}`);
        if (typeof p.note === 'string' && p.note.length > LIMITS.caption) bad(`the note is ${p.note.length} characters: at most ${LIMITS.caption}, one line`);
        if ((p.problems?.length ?? 0) > LIMITS.stageProblems) bad(`${p.problems.length} problems: at most ${LIMITS.stageProblems} in a stage`);
        if (p.done && p.problems?.length) bad('done is for a stage without problems: one with problems is done when he has solved them all, which the app knows');
        for (const id of p.problems ?? []) if (!PROBLEM.test(id)) bad(`problems has ${JSON.stringify(id)}, which is not a problem id: write it as the folder in problems/ is called ("p0001-find-in-sorted"). Anything else goes in the note`);
        break;
      }
      case 'Topic': {
        const line = (name: string, text: unknown, most: number) => {
          const t = String(text ?? '').trim();
          if (!t) bad(`${name} is empty`);
          else if (t.length > most) bad(`${name} is ${t.length} characters: at most ${most}, one short line ("${t.slice(0, 40)}...")`);
        };
        line('what', p.what, TOPIC_WHAT);
        if (p.why?.puzzle !== undefined) line('why, puzzle', p.why.puzzle, TOPIC_PUZZLE);
        for (const [name, { n: [lo, hi], lead, rest }] of Object.entries(TOPIC)) {
          const lines = (name === 'why' ? [p.why?.without, p.why?.with] : p[name] ?? []) as unknown[];
          if (lines.length < lo || lines.length > hi) bad(`${name} has ${lines.length} line${lines.length === 1 ? '' : 's'}: from ${lo} to ${hi}`);
          lines.forEach((x, k) => {
            const [a, b] = lead ? leadOf(String(x)) : ['', String(x)];
            if (lead && !a) bad(`${name}, line ${k + 1} has no bold words: write "two or three words: the rest" ("${String(x).slice(0, 40)}")`);
            else if (lead && a.length > lead) bad(`${name}, line ${k + 1}: the part before ": " is ${a.length} characters: at most ${lead} ("${a}")`);
            line(`${name}, line ${k + 1}`, b, rest);
          });
        }
        break;
      }
      case 'Ask':
        if (!String(p.question ?? '').trim()) bad('the question is empty');
        else if (String(p.question).length > LIMITS.question) bad(`the question is over ${LIMITS.question} characters`);
        break;
    }
    const steps = el.typeName === 'Steps';
    for (const v of Object.values(p)) for (const c of Array.isArray(v) ? v : [v]) if (isEl(c)) walk(c, inSteps || steps, steps ? (typeof p.code === 'string' ? p.code : null) : code);
  };
  walk(r.root as El, false, null);
  return out;
}

/** The ```visual blocks of a markdown file: each one's source and the line its fence opens on (1 = the first). */
export function visualBlocks(markdown: string): { line: number; source: string }[] {
  const out: { line: number; source: string }[] = [];
  const lines = markdown.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([\w+#-]*)\s*$/.exec(lines[i]);
    if (!open) continue;
    const close = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !close.test(lines[j])) j++;
    if (open[2] === VISUAL_LANG) out.push({ line: i + 1, source: lines.slice(i + 1, j).join('\n') });
    i = j; // any other fence is skipped whole: a ```visual quoted inside a ```md example is not a drawing
  }
  return out;
}

/** What draws, but does not help a tired student (owner, 2026-12-16: "either those blocky things or just those bar chart").
 *  Only `gym check-visual` says these: a card written before this rule still draws in the app. */
export function checkTaste(source: string): string[] {
  parser ??= createParser(library.toJSONSchema(), ROOT);
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v === 'string') { // an id is a folder name: he knows problems by their titles
      const id = /\bp\d{4}\b[\w-]*/.exec(v);
      if (id) out.push(`"${v.slice(0, 60)}" shows him the id ${id[0]}: write the problem's title (only a Stage's problems takes ids)`);
      return;
    }
    if (!v || typeof v !== 'object') return;
    if (!isEl(v)) return Object.entries(v).forEach(([name, x]) => { walk(name); walk(x); });
    const p = v.props;
    if (v.typeName === 'Compare' && /master|score|progress/i.test(`${p.unit ?? ''} ${p.note ?? ''}`)) out.push('Compare: his mastery and scores are on the Dashboard already. For where he stands and what comes next, draw a Roadmap');
    if (v.typeName === 'Steps' && (p.steps as El[])?.every((s) => (s?.props?.show as El[])?.every((c) => c?.typeName === 'Vars'))) out.push('Steps: every step shows only Vars, rows of words in boxes. A plan is a Roadmap; an algorithm needs the thing it works on (Arr, NumberLine, Grid, Tree, Graph, List, Scene, Calls)');
    if (v.typeName === 'Topic' && !(p.why as Record<string, string>)?.puzzle) out.push('Topic: why has no puzzle. Two counts mean nothing to someone who was never told the question: why = {puzzle: "the question and its rule", without: ..., with: ...}');
    for (const [name, x] of Object.entries(p)) if (!(v.typeName === 'Stage' && name === 'problems')) walk(x);
  };
  walk(parser.parse(source).root);
  return [...new Set(out)];
}

/** Checks every drawing of a markdown file. `problems` is empty when all of them draw. */
export function checkVisualFile(markdown: string): { blocks: number; problems: string[] } {
  const blocks = visualBlocks(markdown);
  const problems = blocks.flatMap((b, k) => [...checkVisual(b.source), ...checkTaste(b.source)].map((p) => `${blocks.length > 1 ? `drawing ${k + 1} (line ${b.line})` : `line ${b.line}`}: ${p}`));
  return { blocks: blocks.length, problems };
}

// ---- what the coach reads: `gym visual-help` ------------------------------------------------------------------------

export const EXAMPLES: { name: string; source: string }[] = [
  {
    name: 'A walk-through with code (binary search for 7)',
    source: `root = Visual("Binary search for 7", [steps])
a = [1, 3, 4, 5, 7, 8, 9]
code = "int lo = 0, hi = n - 1;\\nwhile (lo <= hi) {\\n    int mid = lo + (hi - lo) / 2;\\n    if (a[mid] == x) return mid;\\n    if (a[mid] < x) lo = mid + 1;\\n    else hi = mid - 1;\\n}"
steps = Steps([s0, s1, s2, s3], code)
s0 = Step("Start: the whole array is in play", [Arr(a, {lo: 0, hi: 6}), Vars({lo: 0, hi: 6})], 1)
s1 = Step("a[3] is 5, smaller than 7: lo = mid + 1", [Arr(a, {lo: 4, mid: 3, hi: 6}, {now: [3], off: [0, 1, 2, 3]}), Vars({lo: 4, hi: 6, mid: 3})], 5)
s2 = Step("a[5] is 8, bigger than 7: hi = mid - 1", [Arr(a, {lo: 4, mid: 5, hi: 4}, {now: [5], off: [0, 1, 2, 3, 5, 6]}), Vars({lo: 4, hi: 4, mid: 5})], 6)
s3 = Step("a[4] is 7: found, return 4", [Arr(a, {lo: 4, mid: 4, hi: 4}, {good: [4], off: [0, 1, 2, 3, 5, 6]}), Vars({lo: 4, hi: 4, mid: 4})], 4)`,
  },
  {
    name: 'An operation on bits, then a question',
    source: `root = Visual("x & (x - 1) clears the lowest set bit", [x, y, z, q])
x = Bits(12, 8, {now: [2]}, "x")
y = Bits(11, 8, {now: [2, 1, 0]}, "x - 1")
z = Bits(8, 8, {now: [2]}, "x & (x - 1)")
q = Quiz("How many times can you do this to 13 before it is 0?", ["2", "3", "4"], 1, "13 is 1101: three set bits, one cleared each time.", ["Count the 1s in 1101: there are more than two.", "", "Only a set bit is cleared, and 1101 has three of them."])`,
  },
  {
    name: 'A pattern and a follow-up button',
    source: `root = Visual("Hollow diamond: edge cells of a 5 x 5", [g, more])
g = Grid(["  *  ", " * * ", "*   *", " * * ", "  *  "], {now: [[1, 3]]}, "(1, 3): abs(1 - 2) + abs(3 - 2) == 2")
more = Ask("Why does abs(i - c) + abs(j - c) == c give the edge?")`,
  },
  {
    name: 'A linked list with a cycle, step by step',
    source: `root = Visual("Slow and fast meet inside the cycle", [walk])
a = [3, 1, 4, 1, 5]
walk = Steps([s0, s1, s2, s3])
s0 = Step("Start: slow and fast at the head", [List(a, {slow: 0, fast: 0}, null, 2)])
s1 = Step("slow moves one node, fast moves two", [List(a, {slow: 1, fast: 2}, {now: [1, 2]}, 2)])
s2 = Step("fast is inside the cycle now", [List(a, {slow: 2, fast: 4}, {now: [2, 4]}, 2)])
s3 = Step("fast goes 5, 4, 1 and lands on slow: a cycle", [List(a, {slow: 3, fast: 3}, {good: [3]}, 2)])`,
  },
  {
    name: 'A graph in layers, and the tree a BFS makes of it',
    source: `root = Visual("BFS from 0: the edges it keeps", [g, t])
g = Graph([0, 1, 2, 3, 4], [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4]], false, {good: [0]}, {good: [[0, 1], [0, 2], [1, 3], [3, 4]], off: [[2, 3]]}, [[0], [1, 2], [3], [4]], "the graph, by distance from 0")
t = Tree([0, 1, 2, 3, 4], [[1, 2], [3], [], [4]], {start: 0}, null, null, "the BFS tree")`,
  },
  {
    name: 'How a new topic opens (backtracking)',
    source: `root = Visual("Backtracking", [t])
t = Topic("Make a choice and go on. If it goes wrong, undo that one choice and try the next.", from, why, use, skip, cases, inside, cool, path, watch, tries, calls)
from = ["1848: A chess puzzle asks: can 8 queens share one board so that no queen attacks another?", "1950s: The mathematician D. H. Lehmer gives this way of searching its name: backtrack."]
why = {puzzle: "Find every 20-letter word made of only a and b. One rule: two b's may never stand side by side. So abab is fine, and abba is out.", without: "2,097,150 letters written: You finish every word, then check it. Even a word that starts with bb gets its other 18 letters first.", with: "57,310 letters written: The moment you see bb, you stop. Rub out that last b and try the next word. (Both computed.)"}
use = ["The question wants all of them: every subset, every order, every path.", "You build the answer one choice at a time, like the letters of a word.", "You can tell early that a start is bad, so you never finish it."]
skip = ["You only need how many there are, or the best one. DP is often faster.", "You can never tell early, and the input is big. You would still try everything."]
cases = ["Sudoku: Write a number in a cell and go on. When you get stuck, erase it and try another.", "Mazes: Walk until you hit a dead end, then go back to the last fork.", "Regex: Try one way to match the text. If it fails, go back and try the next way.", "Timetables: Place a class. If it clashes with another one, move it."]
inside = ["The call stack: Every letter you add is one more function call. Each call remembers which letter it tried.", "One shared word: All the calls write on the same word, so each one must rub out the letter it added.", "Little memory: You only keep the word you are on now, never the whole tree."]
cool = ["92: That is how many ways 8 queens fit on the board. Backtracking finds them all. (Computed.)", "27 minutes: In 2019, one regex that backtracked far too much took Cloudflare down, and many websites with it."]
path = ["The template", "Watch it run", "Subsets", "Permutations", "N-Queens"]
watch = ["The undo: Forget to take your choice back, and it leaks into every answer after it.", "The base case: This is where a call stops. Save a copy of the answer there, then return.", "Where the loop starts: Start at 0 every time and you get the same set twice."]
tries = Tree(["start", "a", "b", "aa", "ab", "ba", "bb", "aaa", "aab", "aba", "abb", "baa", "bab"], [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12]], null, {good: [7, 8, 9, 11, 12], bad: [6, 10]}, null, "The same puzzle with 3 letters. Each circle is one letter written. Nothing grows under bb.")
calls = Calls(["go(word = empty)", "go(word = a)", "go(word = ab)"], "You are at ab: three calls are open, and all share one word.")`,
  },
  {
    name: 'A plan as a map',
    source: `root = Visual("Your road to two pointers", [road])
road = Roadmap([a, b, c])
a = Stage("Binary search", ["p0001-find-in-sorted", "p0002-first-and-last-sorted"], "Typed from memory this time")
b = Stage("Sorting", null, "Sort first, then one pass does the rest")
c = Stage("Two pointers", null, "Both ends walk in: sorting makes it work")`,
  },
  {
    name: 'A search space that shrinks, on a number line (the whole root of 30)',
    source: `root = Visual("The whole root of 30, by halving", [walk])
walk = Steps([s0, s1, s2, s3])
s0 = Step("The answer is somewhere from 0 to 30", [NumberLine(0, 30, null, [{from: 0, to: 30, text: "could be any"}])])
s1 = Step("15 x 15 is 225, too big: drop 15 and above", [NumberLine(0, 30, [{at: 15, name: "mid", mark: "bad"}], [{from: 0, to: 14, text: "left", mark: "now"}, {from: 15, to: 30, text: "too big", mark: "off"}]), q])
q = Quiz("The range is 0 to 14 now. Which number do you try next?", ["7", "14", "1"], 0, "The middle: it throws away half whatever the answer is.", ["", "The end throws away one number at a time.", "The start throws away one number at a time."])
s2 = Step("7 x 7 is 49, too big: drop 7 and above", [NumberLine(0, 30, [{at: 7, name: "mid", mark: "bad"}], [{from: 0, to: 6, text: "left", mark: "now"}, {from: 7, to: 30, text: "too big", mark: "off"}])])
s3 = Step("5 x 5 is 25 and 6 x 6 is 36: the answer is 5", [NumberLine(0, 30, [{at: 5, name: "answer", mark: "good"}, {at: 6}], [{from: 6, to: 30, text: "too big", mark: "off"}])])`,
  },
  {
    name: 'A recursion going in and coming back (factorial of 3)',
    source: `root = Visual("factorial(3) goes in, then comes back", [walk])
code = "int fact(int n) {\\n    if (n <= 1) return 1;\\n    return n * fact(n - 1);\\n}"
walk = Steps([s0, s1, s2, s3, s4, s5], code)
s0 = Step("fact(3) needs fact(2) first: it waits", [Calls(["fact(n=3)"])], 3)
s1 = Step("fact(2) needs fact(1) first: it waits too", [Calls(["fact(n=3)", "fact(n=2)"])], 3)
s2 = Step("n is 1: the base case, nothing left to ask", [Calls(["fact(n=3)", "fact(n=2)", "fact(n=1)"])], 2)
s3 = Step("fact(1) comes back with 1", [Calls(["fact(n=3)", "fact(n=2)", "fact(n=1) -> 1"])], 2)
s4 = Step("fact(2) can finish: 2 x 1 is 2", [Calls(["fact(n=3)", "fact(n=2) -> 2"])], 3)
s5 = Step("fact(3) can finish: 3 x 2 is 6", [Calls(["fact(n=3) -> 6"])], 3)`,
  },
  {
    name: 'The real things of a problem, moved by the code (Tower of Hanoi, 2 disks)',
    source: `root = Visual("Tower of Hanoi: 2 disks from A to C", [walk])
code = "void solve(int n, char from, char to, char via) {\\n    if (n == 0) return;\\n    solve(n - 1, from, via, to);\\n    moveDisk(n, from, to);\\n    solve(n - 1, via, to, from);\\n}"
pegs = [{x: 0, y: 6, w: 24, h: 0.4, look: "solid"}, {x: 3.8, y: 2, w: 0.4, h: 4, look: "solid"}, {x: 11.8, y: 2, w: 0.4, h: 4, look: "solid"}, {x: 19.8, y: 2, w: 0.4, h: 4, look: "solid"}, {x: 3, y: 6.6, w: 2, h: 1.2, text: "A", look: "label"}, {x: 11, y: 6.6, w: 2, h: 1.2, text: "B", look: "label"}, {x: 19, y: 6.6, w: 2, h: 1.2, text: "C", look: "label"}]
walk = Steps([s0, s1, s2, s3], code)
s0 = Step("Start: both disks on A, all must go to C", [Scene(24, 8, [{id: "1", x: 2, y: 3, w: 4, h: 1.5, text: 1}, {id: "2", x: 1, y: 4.5, w: 6, h: 1.5, text: 2}], pegs), Calls(["solve(n=2, from=A, to=C, via=B)"])], 1)
s1 = Step("Disk 2 is blocked, so disk 1 steps aside to B", [Scene(24, 8, [{id: "1", x: 10, y: 4.5, w: 4, h: 1.5, text: 1, mark: "now", over: true}, {id: "2", x: 1, y: 4.5, w: 6, h: 1.5, text: 2}], pegs), Calls(["solve(n=2, from=A, to=C, via=B)", "solve(n=1, from=A, to=B, via=C)"])], 4)
s2 = Step("Disk 2 is free: it goes to C", [Scene(24, 8, [{id: "1", x: 10, y: 4.5, w: 4, h: 1.5, text: 1}, {id: "2", x: 17, y: 4.5, w: 6, h: 1.5, text: 2, mark: "now", over: true}], pegs), Calls(["solve(n=2, from=A, to=C, via=B)"])], 4)
s3 = Step("Disk 1 follows from B onto disk 2: done", [Scene(24, 8, [{id: "1", x: 18, y: 3, w: 4, h: 1.5, text: 1, mark: "now", over: true}, {id: "2", x: 17, y: 4.5, w: 6, h: 1.5, text: 2}], pegs), Calls(["solve(n=2, from=A, to=C, via=B)", "solve(n=1, from=B, to=C, via=A)"])], 4)`,
  },
];

/** The text of `gym visual-help`: the language in a few lines, each component's signature (from the library, so it
 *  cannot drift from what the page draws), the marks, the limits and the examples, which `checkVisual` accepts. */
export function visualHelp(): string {
  const parts = library.toSpec().components;
  return [
    'VISUALS: a drawing is a fenced block whose language is `visual`, inside any markdown file of the gym.',
    '',
    'WHICH PART (he reads this tired: one picture, one sentence, one button. Ask what he would draw on paper)',
    '- a topic he has not met: Topic, before any template or problem.',
    '- what comes next, an order to learn things: Roadmap. Nothing else beside it.',
    '- things you could point at (disks, jugs, people, a robot, coins): Scene, moved by the code.',
    '- a recursion: Calls, going in and coming back with values. All its branches at once: Tree.',
    '- a recursion with a loop in it (backtracking): one Arr per open call\'s loop, named "loop 1: in go(w=empty)", "loop 2: in go(w=a)", the loop variable as its pointer; the app shades them by depth. A loop is in a step only while its call is open. One step per line that runs, with that line lit: the base check, the loop taking its next value, the if, the add, the call (the new loop appears), the return, the undo, the loop finding no value left, the end of the call.',
    '- a range that shrinks, intervals, gaps, a distance: NumberLine.',
    '- code that walks an array, a grid, a tree, a graph, a list: Arr, Grid, Tree, Graph, List.',
    '- one operation on bits: Bits.   the one thing he must predict: Quiz, before the step that answers it.',
    '- Vars only beside a picture, for the one to four values that decide. Alone it is a dry run, not a picture.',
    '- Compare only when the size of real numbers is the point. Never his mastery, scores or progress.',
    '- Two drawings in a row should not look the same: for the next idea try the part that fits it better, not the one you used last.',
    '',
    'THE LANGUAGE (OpenUI Lang)',
    '- One statement per line: `name = Component(arg, arg)` or `name = [values]`. The first line is `root = Visual(...)`.',
    '- Arguments go by position, in the order shown below. Arguments marked ? may be left off the end; write null to skip one in the middle.',
    '- Strings in double quotes; \\n for a new line and \\" for a quote inside one. Numbers, true/false, [lists] and {name: value} objects as in JSON (object keys need no quotes).',
    '- A name defined on its own line can be used anywhere, before or after. Define a value once (`a = [1, 3, 4]`) and reuse it in every step.',
    '- A name that nothing uses is not drawn. No `$variables`, no `@functions`, no Query or Mutation.',
    '',
    'COMPONENTS',
    ...SPECS.map((s) => `${parts[s.name].signature}\n    ${s.description}`),
    '',
    'MARKS (the same five everywhere; colour is never the only sign: say it in the caption too)',
    '- now: the cell this step is about (in a still picture: the cell your label is about).',
    '- ref: the cells it reads or compares with (dp[i-1][j] and dp[i][j-1] while dp[i][j] is now).',
    '- good: a match found, the answer.   bad: a mismatch, what is wrong.',
    '- off: out of play (the half that was thrown away). Never for a value that just changed: that one is now.',
    '',
    'LIMITS',
    `- Arr at most ${LIMITS.cells} cells, Grid ${LIMITS.gridRows} rows, Bits ${LIMITS.bits} bits, Steps 2 to ${LIMITS.steps} steps, a caption ${LIMITS.caption} characters, a title ${LIMITS.title}, Quiz 2 to ${LIMITS.options} options, Compare 2 to ${LIMITS.bars} bars, Roadmap 2 to ${LIMITS.stages} stages of at most ${LIMITS.stageProblems} problems.`,
    `- Tree at most ${LIMITS.treeNodes} nodes, Graph ${LIMITS.graphNodes} nodes and ${LIMITS.graphEdges} edges, List ${LIMITS.listNodes} nodes; a node's value, name or weight at most ${LIMITS.node} characters.`,
    `- Scene at most ${LIMITS.sceneSide} units a side and ${LIMITS.sceneItems} items with the ground, the same size in every step; Calls ${LIMITS.calls} deep, ${LIMITS.call} characters each; NumberLine ${LIMITS.linePoints} points and ${LIMITS.lineSpans} spans, a name ${LIMITS.lineText} characters.`,
    `- Topic: what ${TOPIC_WHAT} characters, why's puzzle ${TOPIC_PUZZLE}, ${Object.entries(TOPIC).map(([k, t]) => `${k} ${t.n[0]} to ${t.n[1]} lines of ${t.lead ? `${t.lead} + ` : ''}${t.rest}`).join(', ')} ("bold words" + rest).`,
    '',
    ...EXAMPLES.flatMap((e) => [`EXAMPLE: ${e.name}`, '```visual', e.source, '```', '']),
    'After writing: `gym check-visual <file>` must print OK before you tell him.',
  ].join('\n');
}
