// Where the nodes and edges of a Tree, a Graph and a List stand. Plain arithmetic: no physics and no randomness, so one
// input always gives one picture, and the unit test checks it without a browser. The page draws what this returns
// (client/src/ui/visual/parts.tsx: each node a value box centred on (x, y), the edges as SVG paths under them).
import type { Props } from './visual';

/** A node's box height; visual.css (.vis-at > .vis-cell) says the same. */
export const NODE_H = 30;
const PAD = 8;
const GAP = 18; // between two nodes of a list: an arrow, and six one-digit boxes still fit the narrowest dock
// the font is mono, so a width is a character count: JetBrains Mono advances 0.6em (13px values, 11px pointer names)
export const nodeW = (v: string) => Math.max(NODE_H, Math.ceil(v.length * 7.8) + 14);
const namesW = (names: string[]) => Math.ceil(Math.max(0, ...names.map((x) => x.length)) * 6.6) + 8;
/** The height of the pointer names a node stands over or under: one line each, and the caret. */
const namesH = (ptrs: string[][]) => { const k = Math.max(0, ...ptrs.map((x) => x.length)); return k ? 22 + 14 * (k - 1) : 0; };

export interface Pt { x: number; y: number }
/** A node: its centre, its box width, its value and the pointers on it. */
export interface LNode extends Pt { w: number; v: string; ptrs: string[] }
/** An edge: the path, the arrowhead (if any), the middle (where a weight stands) and the two nodes it joins. */
export interface LEdge { d: string; head?: string; mid: Pt; ends: [unknown, unknown]; text?: string }
export interface Layout { w: number; h: number; nodes: LNode[]; edges: LEdge[] }

const r = (v: number) => Math.round(v * 10) / 10;
/** Where the line from a's centre towards b leaves a's box (half sizes hw, hh). */
function exit(a: Pt, b: Pt, hw: number, hh: number): Pt {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: a.x + dx * t, y: a.y + dy * t };
}
/** A straight edge from box to box (never under a box), moved `shift` px sideways so a→b and b→a both show. `at`: how far
 *  along it its weight stands. */
function line(a: LNode, b: LNode, arrow: boolean, shift = 0, at = 0.5): Pick<LEdge, 'd' | 'head' | 'mid'> {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const A = { x: a.x - uy * shift, y: a.y + ux * shift }, B = { x: b.x - uy * shift, y: b.y + ux * shift };
  const gap = arrow ? 3 : 0;
  const s = exit(A, B, a.w / 2, NODE_H / 2), e = exit(B, A, b.w / 2 + gap, NODE_H / 2 + gap);
  const end = arrow ? { x: e.x - 7 * ux, y: e.y - 7 * uy } : e; // the line stops inside the arrowhead
  return {
    d: `M${r(s.x)} ${r(s.y)}L${r(end.x)} ${r(end.y)}`,
    head: arrow ? `M${r(e.x)} ${r(e.y)}L${r(e.x - 8 * ux - 4 * uy)} ${r(e.y - 8 * uy + 4 * ux)}L${r(e.x - 8 * ux + 4 * uy)} ${r(e.y - 8 * uy - 4 * ux)}Z` : undefined,
    mid: { x: r(s.x + (e.x - s.x) * at), y: r(s.y + (e.y - s.y) * at) },
  };
}
/** How far p is from the line between a's and b's centres. */
function away(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
const pointersAt = (pointers: Record<string, number> | undefined, k: number) => Object.entries(pointers ?? {}).filter(([, i]) => i === k).map(([name]) => name);

/** A tree, root on top. Every leaf takes the next slot left to right and a parent stands over the middle of its
 *  children, so subtrees never overlap. A lone child of a binary node ([null, c] or [c, null]) keeps its side.
 *  `gap`: the least air between two nodes of one row. */
export function treeLayout(p: Pick<Props['Tree'], 'values' | 'children' | 'pointers'>, gap = 16): Layout {
  const vals = p.values.map(String);
  const ptrs = vals.map((_, k) => pointersAt(p.pointers, k));
  const rowH = NODE_H + 34 + namesH(ptrs); // the names under a node leave the edges below them room
  const top = PAD + namesH(ptrs); // the root's names stand over it, off the edges to its children
  const slot: number[] = [], depth: number[] = [];
  let next = 0;
  const place = (i: number, d: number) => {
    depth[i] = d;
    const s = p.children[i] ?? [], c = s.filter((x): x is number => x != null);
    if (s.length === 2 && c.length === 1) {
      if (s[0] != null) { place(s[0], d + 1); slot[i] = next++; } else { slot[i] = next++; place(c[0], d + 1); }
    } else if (!c.length) slot[i] = next++;
    else { c.forEach((k) => place(k, d + 1)); slot[i] = (slot[c[0]] + slot[c[c.length - 1]]) / 2; }
  };
  place(0, 0);
  // the slots are as narrow as two neighbours of one row allow: a wide word at the root does not push the leaves apart
  const half = vals.map((v, k) => Math.max(nodeW(v), namesW(ptrs[k])) / 2);
  const byRow = vals.map((_, k) => k).sort((a, b) => depth[a] - depth[b] || slot[a] - slot[b]);
  const slotW = Math.max(NODE_H + gap, ...byRow.slice(1).map((b, i) => { const a = byRow[i]; return depth[a] === depth[b] ? (half[a] + half[b] + gap) / (slot[b] - slot[a]) : 0; }));
  const left = PAD + Math.max(...vals.map((_, k) => half[k] - slot[k] * slotW));
  const nodes = vals.map((v, k) => ({ x: r(left + slot[k] * slotW), y: top + NODE_H / 2 + depth[k] * rowH, w: nodeW(v), v, ptrs: ptrs[k] }));
  const edges = vals.flatMap((_, i) => (p.children[i] ?? []).filter((c): c is number => c != null).map((c) => ({ ...line(nodes[i], nodes[c], false), ends: [i, c] as [unknown, unknown] })));
  const deepest = Math.max(...depth);
  return { w: Math.ceil(Math.max(...nodes.map((n, k) => n.x + half[k])) + PAD), h: top + PAD + NODE_H + deepest * rowH + namesH(ptrs), nodes, edges };
}

/** A graph on a circle (node 0 at the top, then clockwise), or in the rows the coach gave, each row centred. Edges are
 *  straight: checkVisual refuses rows with an edge that would pass behind a node of its own row (the circle has no three
 *  nodes on a line). */
export function graphLayout(p: Pick<Props['Graph'], 'nodes' | 'edges' | 'directed' | 'layers'>): Layout {
  const names = p.nodes.map(String), n = names.length;
  const maxW = Math.max(...names.map(nodeW));
  let at: Pt[], w: number, h: number;
  if (p.layers?.length) {
    const rows = p.layers.map((row) => row.map(String));
    const slotW = maxW + 34, rowH = NODE_H + 46, widest = Math.max(...rows.map((row) => row.length));
    const where = new Map(rows.flatMap((row, y) => row.map((x, k): [string, Pt] => [x, { x: PAD + ((widest - row.length) / 2 + k + 0.5) * slotW, y: PAD + NODE_H / 2 + y * rowH }])));
    at = names.map((x) => where.get(x)!);
    [w, h] = [widest * slotW + 2 * PAD, 2 * PAD + NODE_H + (rows.length - 1) * rowH];
  } else {
    const R = n < 2 ? 0 : Math.max(56, (maxW + 56) / (2 * Math.sin(Math.PI / n))); // neighbours on the circle keep room for an arrow and a weight
    at = names.map((_, k) => ({ x: PAD + maxW / 2 + R + R * Math.cos(-Math.PI / 2 + (2 * Math.PI * k) / n), y: PAD + NODE_H / 2 + R + R * Math.sin(-Math.PI / 2 + (2 * Math.PI * k) / n) }));
    [w, h] = [2 * R + maxW + 2 * PAD, 2 * R + NODE_H + 2 * PAD];
  }
  const nodes = names.map((v, k) => ({ x: r(at[k].x), y: r(at[k].y), w: nodeW(v), v, ptrs: [] }));
  const index = new Map(names.map((x, k) => [x, k]));
  const both = new Set(p.edges.map((e) => `${e[0]}\n${e[1]}`));
  const ends = p.edges.map((e) => [nodes[index.get(String(e[0]))!], nodes[index.get(String(e[1]))!]]);
  const edges = p.edges.map((e, k) => {
    const [a, b] = ends[k];
    const pair = !!p.directed && both.has(`${e[1]}\n${e[0]}`);
    const at = (t?: number) => line(a, b, !!p.directed, pair ? 5 : 0, t);
    // a weight stands in the middle, or off it where another edge runs there and it would read as that edge's; the two
    // weights of a both-ways pair stand each nearer its own start
    const others = ends.filter(([x, y]) => !(x === a && y === b) && !(x === b && y === a));
    const clear = (l: ReturnType<typeof line>) => Math.min(14, ...others.map(([x, y]) => away(l.mid, x, y)));
    const best = e[2] == null ? at() : (pair ? [0.32, 0.26] : [0.5, 0.38, 0.62, 0.28, 0.72]).map(at).reduce((m, l) => (clear(l) > clear(m) + 0.5 ? l : m));
    return { ...best, ends: [e[0], e[1]] as [unknown, unknown], text: e[2] == null ? undefined : String(e[2]) };
  });
  return { w: Math.ceil(w), h: Math.ceil(h), nodes, edges };
}

/** A linked list in one row, pointers over the nodes, then null (or, with a cycle, an arrow under the row from the last
 *  node back to node `cycle`). The null box is node values.length. */
export function listLayout(p: Pick<Props['List'], 'values' | 'pointers' | 'cycle'>): Layout {
  const cyc = p.cycle != null;
  const items = [...p.values.map(String), ...(cyc ? [] : ['null'])];
  const ptrs = items.map((_, k) => pointersAt(p.pointers, k));
  const y = PAD + namesH(ptrs) + NODE_H / 2;
  let x = PAD;
  const nodes = items.map((v, k) => {
    const slot = Math.max(nodeW(v), namesW(ptrs[k]));
    const node = { x: r(x + slot / 2), y, w: nodeW(v), v, ptrs: ptrs[k] };
    x += slot + GAP;
    return node;
  });
  const edges: LEdge[] = nodes.slice(1).map((b, k) => ({ ...line(nodes[k], b, true), ends: [k, k + 1] }));
  if (cyc) {
    const from = nodes[nodes.length - 1], to = nodes[p.cycle!];
    const [x1, x2, top, low] = [from.x + 6, to.x - 6, y + NODE_H / 2, y + NODE_H / 2 + 18]; // 6: a node that points to itself still shows a loop
    edges.push({ d: `M${x1} ${top}V${low}H${x2}V${top + 10}`, head: `M${x2} ${top + 2}L${x2 - 4} ${top + 10}L${x2 + 4} ${top + 10}Z`, mid: { x: (x1 + x2) / 2, y: low }, ends: [nodes.length - 1, p.cycle] });
  }
  return { w: Math.ceil(x - GAP + PAD), h: Math.ceil(y + NODE_H / 2 + (cyc ? 26 : 0) + PAD), nodes, edges };
}

/** Which row each piece stands in, so that no two pieces of one row touch: [from, to] in pixels, in the order given. */
export function lanes(pieces: [number, number][], gap = 6): number[] {
  const rows: [number, number][][] = [];
  return pieces.map(([a, b]) => {
    let k = rows.findIndex((r) => r.every(([x, y]) => b + gap <= x || y + gap <= a));
    if (k < 0) k = rows.push([]) - 1;
    rows[k].push([a, b]);
    return k;
  });
}
