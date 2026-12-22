// The parts of a drawing: one renderer per component of shared/visual.ts (which names them and says what each takes).
// A renderer gets `props` as the coach wrote them, already passed by checkVisual: a drawing with a mistake never gets here.
// No p, li, code or heading tag in here: a drawing sits inside .md, whose rules style those.
import { type ComponentRenderProps, useTriggerAction } from '@openuidev/react-lang';
import { createContext, type CSSProperties, Fragment, type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MARKS, type Props, bitWidth, bitsOf, cellsOf, leadOf, rowsOf } from '../../../../shared/visual';
import { type Layout, NODE_H, graphLayout, lanes, listLayout, treeLayout } from '../../../../shared/visual-layout';
import { Button, IconButton } from '../Button';
import { ProblemRefs } from '../Markdown';
import { Chip } from '../Chip';
import { BotMessageSquare, Check, ChevronLeft, ChevronRight, Eye, History, Layers, Lightbulb, type LucideIcon, Pause, Play, Puzzle, RotateCw, Route, Sparkles, Target, X } from '../icons';
import { loadMonaco } from '../monaco';
import { PlanMap } from '../PlanMap';

type R<K extends keyof Props> = ComponentRenderProps<Props[K]>;
type Mark = (typeof MARKS)[number];
interface El { type: 'element'; typeName: string; props: Record<string, any> }
const isEl = (v: unknown): v is El => !!v && typeof v === 'object' && (v as El).type === 'element';
const cls = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

const FIRST: Mark[] = ['bad', 'good', 'now', 'ref', 'off']; // a cell under two marks shows the first of these
const WORD: Record<Mark, string> = { now: 'current', ref: 'read', good: 'good', bad: 'wrong', off: 'out of play' };
/** The marks in words, for a screen reader: "current: index 3. out of play: index 0, 1". */
const said = (marks: Partial<Record<Mark, unknown[]>> | undefined, what: string) =>
  FIRST.flatMap((m) => (marks?.[m]?.length ? [`${WORD[m]}: ${what} ${marks[m]!.map((x) => (Array.isArray(x) ? `(${x.join(', ')})` : x)).join(', ')}`] : [])).join('. ');

/** An element's inner width, also while the dock is dragged: what stands in it can fit itself to that. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  useLayoutEffect(() => {
    const el = ref.current!;
    const on = () => { const s = getComputedStyle(el), w = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); if (w > 0) setWidth(w); };
    on();
    const o = new ResizeObserver(on);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}

/** One value in a box. Good and bad carry a tick or a cross too: colour is never the only sign. */
function Cell({ v, mark, className }: { v: string; mark?: Mark; className?: string }) {
  return (
    <span className={cls('vis-cell', mark && `is-${mark}`, className)}>
      {v}
      {mark === 'good' && <Check className="vis-cell-mark" aria-hidden="true" />}
      {mark === 'bad' && <X className="vis-cell-mark" aria-hidden="true" />}
    </span>
  );
}

/** Inside Steps: what the step before left, so a Vars shows what changed and an Arr where a pointer came from. */
const Before = createContext<Map<string, string> | null>(null);
// shortcut: parts are matched by their label, so two unlabelled Arr in one step that use the same pointer name share its trail; give them labels
const varKey = (label: string | undefined, name: string) => `${label ?? ''}\n${name}`;
const ptrKey = (label: string | undefined, name: string) => `@\n${label ?? ''}\n${name}`;
/** What a step leaves for the next one to compare with: its variables' values and its pointers' places. */
const left = (step: El) => new Map((step.props.show as unknown[]).flatMap((p): [string, string][] => (!isEl(p) ? []
  : p.typeName === 'Vars' ? Object.entries(p.props.values).map(([name, x]) => [varKey(p.props.label, name), String(x)])
  : p.typeName === 'Arr' ? Object.entries(p.props.pointers ?? {}).map(([name, i]) => [ptrKey(p.props.label, name), String(i)])
  : [])));

function Arr({ props }: R<'Arr'>) {
  const before = useContext(Before);
  const cells = cellsOf(props.values), n = cells.length;
  const ptr = Object.entries(props.pointers ?? {});
  // a pointer that moved since the step before leaves its name, in grey, where it stood
  const was = ptr.flatMap(([name, i]): [string, number][] => { const b = before?.get(ptrKey(props.label, name)); return b !== undefined && Number(b) !== i ? [[name, Number(b)]] : []; });
  // a pointer one step outside the array stands on a dashed slot: nothing is there
  const cols = [...(ptr.some(([, i]) => i === -1) ? [-1] : []), ...cells.keys(), ...(ptr.some(([, i]) => i === n) ? [n] : [])];
  const label = [`${props.label ?? 'Array'}: ${cells.join(', ')}`, ptr.map(([name, i]) => `${name} at ${i}`).join(', '), said(props.marks, 'index')].filter(Boolean).join('. ');
  return (
    <div className="vis-part">
      {props.label && <span className="vis-label">{props.label}</span>}
      <div className="vis-scroll">
        <div className="vis-arr" role="img" aria-label={label} style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(var(--vis-cell), max-content))` }}>
          {cols.map((i) => <Cell key={i} v={cells[i] ?? ''} mark={FIRST.find((m) => props.marks?.[m]?.includes(i))} className={i < 0 || i >= n ? 'is-ghost' : undefined} />)}
          {cols.map((i) => <span key={i} className="vis-idx">{i}</span>)}
          {ptr.length > 0 && cols.map((i) => (
            <span key={i} className="vis-ptrs">
              {ptr.filter(([, at]) => at === i).map(([name]) => <b key={name}>{name}</b>)}
              {was.filter(([, at]) => at === i).map(([name]) => <i key={name} aria-hidden="true">{name}</i>)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The widest Bits of the stack this one stands in: every row is drawn that wide, so bit 0 is under bit 0. */
const StackWidth = createContext(0);

function Bits({ props }: R<'Bits'>) {
  const w = Math.max(bitWidth(props.value, props.width), useContext(StackWidth));
  const bits = bitsOf(props.value, w);
  const label = [`${props.label ?? 'Value'}: ${props.value}, in binary ${bits.join('')}`, said(props.marks, 'bit')].filter(Boolean).join('. ');
  return (
    // one row of the stack <Parts> puts every Bits in: name, bits, value, each in its column
    <div className="vis-bits" role="img" aria-label={label}>
      <b className="vis-bits-name">{props.label}</b>
      <div className="vis-bits-rows">
        <div className="vis-row">{bits.map((b, k) => <Cell key={k} v={String(b)} mark={FIRST.find((m) => props.marks?.[m]?.includes(w - 1 - k))} className={b ? undefined : 'is-zero'} />)}</div>
        <div className="vis-row vis-idx-row">{bits.map((_, k) => <span key={k} className="vis-idx">{w - 1 - k}</span>)}</div>
      </div>
      <span className="vis-bits-value">= {props.value}</span>
    </div>
  );
}

function Grid({ props }: R<'Grid'>) {
  const rows = rowsOf(props.rows), w = rows[0]?.length ?? 0;
  const given = (props.rows as unknown[]).map((r) => cellsOf(r).length); // a row may end early: the cells added to square it are drawn as "nothing here"
  const label = [`${props.label ?? 'Grid'}, ${rows.length} rows of ${w}: ${rows.map((r) => r.join(' ')).join(' / ')}`, said(props.marks, 'cell')].filter(Boolean).join('. ');
  return (
    <div className="vis-part">
      {props.label && <span className="vis-label">{props.label}</span>}
      <div className="vis-scroll">
        <div className="vis-grid" role="img" aria-label={label} style={{ gridTemplateColumns: `max-content repeat(${w}, minmax(var(--vis-sq), max-content))` }}>
          <span />{rows[0]?.map((_, c) => <span key={c} className="vis-idx">{c}</span>)}
          {rows.map((row, r) => (
            <Fragment key={r}>
              <span className="vis-idx">{r}</span>
              {row.map((v, c) => <Cell key={c} v={v} mark={FIRST.find((m) => props.marks?.[m]?.some((rc) => rc[0] === r && rc[1] === c))} className={c >= given[r] ? 'is-ghost' : undefined} />)}
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}

function Vars({ props }: R<'Vars'>) {
  const before = useContext(Before);
  return (
    <div className="vis-part">
      {props.label && <span className="vis-label">{props.label}</span>}
      <div className="vis-vars">
        {Object.entries(props.values).map(([name, v]) => {
          const was = before?.get(varKey(props.label, name));
          const changed = !!before && was !== String(v);
          return (
            <span key={name} className={cls('vis-var', changed && 'is-now')}>
              <span>{name}</span>
              <b>{changed && was !== undefined && <s className="vis-was" aria-label={`was ${was}, now`}>{was}</s>}{String(v)}</b>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** The mark a node or an edge shows: the first of FIRST whose list has something `hit` matches. */
const markOf = (marks: Partial<Record<Mark, unknown[]>> | undefined, hit: (x: unknown) => boolean) => FIRST.find((m) => marks?.[m]?.some(hit));
const pair = (x: unknown, a: unknown, b: unknown) => Array.isArray(x) && String(x[0]) === String(a) && String(x[1]) === String(b);

/** A Tree, a Graph or a List where shared/visual-layout.ts puts it: the edges in one SVG, each node a value box over it.
 *  A good or bad edge carries a tick or a cross at its middle, like a cell. `ghost`: the node that is the null end.
 *  In a narrow dock it fits itself: `tight` (less air between the nodes) first, then smaller, but never under 11px letters. */
function Diagram({ at: full, tight = full, marks, edgeMarks, aria, label, ghost, above, round }: { round?: boolean; at: Layout; tight?: Layout; marks: (Mark | undefined)[]; edgeMarks: (Mark | undefined)[]; aria: string; label?: string; ghost?: number; /** Whose pointers stand over it, not under. */ above?(k: number): boolean }) {
  const [box, width] = useWidth();
  const at = full.w > width ? tight : full;
  return (
    <div className="vis-part">
      {label && <span className="vis-label">{label}</span>}
      <div ref={box} className="vis-scroll">
        <div className={cls('vis-diagram', round && 'is-round')} role="img" aria-label={aria} style={{ width: at.w, height: at.h, zoom: Math.max(0.85, Math.min(1, width / at.w)) }}>
          <svg width={at.w} height={at.h} aria-hidden="true">
            {at.edges.map((e, k) => <g key={k} className={cls('vis-edge', edgeMarks[k] && `is-${edgeMarks[k]}`)}><path d={e.d} />{e.head && <path className="vis-head" d={e.head} />}</g>)}
          </svg>
          {at.edges.map((e, k) => (e.text !== undefined || edgeMarks[k] === 'good' || edgeMarks[k] === 'bad') && (
            <span key={k} className={cls('vis-elabel', edgeMarks[k] && `is-${edgeMarks[k]}`)} style={{ left: e.mid.x, top: e.mid.y }}>
              {e.text}{edgeMarks[k] === 'good' && <Check aria-hidden="true" />}{edgeMarks[k] === 'bad' && <X aria-hidden="true" />}
            </span>
          ))}
          {at.nodes.map((n, k) => (
            <span key={k} className="vis-at" style={{ left: n.x - n.w / 2, top: n.y - NODE_H / 2, width: n.w }}>
              <Cell v={n.v} mark={k === ghost ? undefined : marks[k]} className={k === ghost ? 'is-ghost vis-null' : undefined} />
              {n.ptrs.length > 0 && <span className={cls('vis-ptrs', above?.(k) && 'is-above')}>{n.ptrs.map((name) => <b key={name}>{name}</b>)}</span>}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
const ptrsSaid = (pointers: Record<string, number> | undefined, name: (i: number) => string) => Object.entries(pointers ?? {}).map(([p, i]) => `${p} at ${name(i)}`).join(', ');

function Tree({ props }: R<'Tree'>) {
  const at = treeLayout(props);
  const v = props.values.map(String);
  const kids = (i: number) => (props.children[i] ?? []).filter((c): c is number => c != null);
  const aria = [`${props.label ?? 'Tree'}, root ${v[0]}: ${v.flatMap((x, i) => (kids(i).length ? [`${x} has ${kids(i).map((c) => v[c]).join(' and ')}`] : [])).join('; ')}`,
    ptrsSaid(props.pointers, (i) => v[i]), said(props.marks, 'node')].filter(Boolean).join('. ');
  return <Diagram round at={at} tight={treeLayout(props, 4)} aria={aria} label={props.label} marks={v.map((_, k) => markOf(props.marks, (x) => x === k))}
    edgeMarks={at.edges.map((e) => markOf(props.edgeMarks, (x) => pair(x, e.ends[0], e.ends[1])) ?? (props.marks?.off?.includes(e.ends[1] as number) ? 'off' : undefined))} above={(k) => k === 0} />;
}

function Graph({ props }: R<'Graph'>) {
  const at = graphLayout(props);
  const v = props.nodes.map(String), dash = props.directed ? ' → ' : ' - ';
  const aria = [`${props.label ?? 'Graph'}${props.directed ? ', directed' : ''}, nodes ${v.join(', ')}: ${props.edges.map((e) => `${e[0]}${dash}${e[1]}${e[2] == null ? '' : ` (${e[2]})`}`).join(', ') || 'no edges'}`,
    said(props.marks, 'node')].filter(Boolean).join('. ');
  return <Diagram round at={at} aria={aria} label={props.label} marks={v.map((x) => markOf(props.marks, (m) => String(m) === x))}
    edgeMarks={at.edges.map((e) => markOf(props.edgeMarks, (x) => pair(x, e.ends[0], e.ends[1]) || (!props.directed && pair(x, e.ends[1], e.ends[0]))))} />;
}

function List({ props }: R<'List'>) {
  const at = listLayout(props);
  const v = props.values.map(String), n = v.length;
  const aria = [`${props.label ?? 'Linked list'}: ${v.join(' → ')} → ${props.cycle == null ? 'null' : `back to node ${props.cycle} (${v[props.cycle]})`}`,
    ptrsSaid(props.pointers, (i) => (i === n ? 'null' : `node ${i} (${v[i]})`)), said(props.marks, 'node')].filter(Boolean).join('. ');
  return <Diagram at={at} aria={aria} label={props.label} marks={v.map((_, k) => markOf(props.marks, (x) => x === k))} edgeMarks={[]}
    ghost={props.cycle == null ? n : undefined} above={() => true} />;
}

type Item = Props['Scene']['items'][number];
/** Inside Steps, for the frame on show: the step he came from, so the things of a Scene move from where they were. */
const CameFrom = createContext<El | null>(null);

function Scene({ props }: R<'Scene'>) {
  const { w, h, items, ground, label } = props;
  const from = useContext(CameFrom);
  const stage = useRef<HTMLDivElement>(null);
  const box = (it: Item) => ({ left: `${(it.x / w) * 100}%`, top: `${(it.y / h) * 100}%`, width: `${(it.w / w) * 100}%`, height: `${(it.h / h) * 100}%` });
  useLayoutEffect(() => {
    if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const was = (from.props.show as unknown[]).find((p): p is El => isEl(p) && p.typeName === 'Scene' && (p.props.label ?? '') === (label ?? ''));
    if (!was) return;
    const old = new Map((was.props.items as Item[]).map((it) => [it.id, it]));
    const runs = items.flatMap((it, k) => {
      const el = stage.current!.querySelector<HTMLElement>(`[data-item="${k}"]`)!;
      const o = old.get(it.id);
      if (!o) return [el.animate([{ opacity: 0 }, { opacity: 1 }], 300)];
      if (o.x === it.x && o.y === it.y && o.w === it.w && o.h === it.h) return [];
      const a = box(o), b = box(it);
      return [it.over || o.over // either way between the two steps: Back lifts it too
        ? el.animate([a, { ...a, top: '0%', offset: 0.3 }, { ...b, top: '0%', offset: 0.7 }, b], { duration: 800, easing: 'ease-in-out' })
        : el.animate([a, b], { duration: 450, easing: 'ease-in-out' })];
    });
    return () => runs.forEach((r) => r.cancel());
  }, [from]);
  const draw = (it: Item, k?: number) => (
    <span key={k === undefined ? undefined : it.id} data-item={k} className={cls('vis-item', `is-${it.look ?? 'box'}`, it.mark && `is-${it.mark}`)} style={box(it)}>
      {it.text != null && <b>{String(it.text)}</b>}
      {it.mark === 'good' && <Check className="vis-cell-mark" aria-hidden="true" />}
      {it.mark === 'bad' && <X className="vis-cell-mark" aria-hidden="true" />}
    </span>
  );
  const aria = `${label ?? 'Scene'}: ${items.map((it) => `${it.text ?? it.id} at ${it.x}, ${it.y}${it.mark ? ` (${WORD[it.mark]})` : ''}`).join('; ')}`;
  return (
    <div className="vis-part vis-scene">
      {label && <span className="vis-label">{label}</span>}
      <div ref={stage} className="vis-scene-stage" role="img" aria-label={aria} style={{ aspectRatio: `${w} / ${h}`, maxWidth: Math.min(520, (300 * w) / h) }}>
        {ground?.map((it, k) => <Fragment key={k}>{draw(it)}</Fragment>)}
        {items.map(draw)}
      </div>
    </div>
  );
}

/** The recursion as a staircase: a call one step further in, its value beside it on the way back ("fact(n=2) -> 2"). */
function Calls({ props }: R<'Calls'>) {
  const n = props.calls.length;
  const calls = props.calls.map((c) => { const m = /^(.*?)\s*(?:->|→)\s*(.+)$/.exec(c); return { call: m?.[1] ?? c, back: m?.[2] }; });
  return (
    <div className="vis-part">
      {props.label && <span className="vis-label">{props.label}</span>}
      <div className="vis-scroll"><div className="vis-calls" role="img" aria-label={`Calls, ${n} deep: ${calls.map((c) => (c.back ? `${c.call} gives ${c.back}` : c.call)).join(', then ')}`}>
        {calls.map((c, k) => (
          <span key={k} className={cls('vis-call', k === n - 1 && 'is-now', c.back && 'is-back')} style={{ marginLeft: k * 16 }}>{c.call}{c.back && <><i>gives</i><b>{c.back}</b></>}</span>
        ))}
      </div></div>
    </div>
  );
}

/** Values on a line: spans as bars over it, points as dots on it with their name and value under. */
function NumberLine({ props }: R<'NumberLine'>) {
  const { min, max } = props, points = props.points ?? [], spans = props.spans ?? [];
  const [box, width] = useWidth();
  const PAD = 18, x = (v: number) => PAD + ((v - min) / (max - min)) * (width - 2 * PAD);
  const num = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: Math.abs(v) >= 10000 });
  const bars = spans.map((s) => ({ ...s, a: x(s.from), b: Math.max(x(s.to), x(s.from) + 6) }));
  const barRow = lanes(bars.map((s) => [s.a, s.b]), 0), rows = Math.max(0, ...barRow.map((r) => r + 1));
  const names = points.map((p) => { const half = (Math.max(String(p.name ?? '').length, num(p.at).length) * 7.6) / 2; return Math.min(Math.max(x(p.at), half), width - half); });
  const nameRow = lanes(points.map((p, k) => { const half = (Math.max(String(p.name ?? '').length, num(p.at).length) * 7.6) / 2; return [names[k] - half, names[k] + half]; }));
  const axis = rows * 30 + 8, deep = Math.max(0, ...nameRow.map((r) => r + 1));
  const ends = [min, max].filter((v) => !points.some((p) => Math.abs(x(p.at) - x(v)) < 30)); // an end a point stands on is named by the point
  const aria = [`${props.label ?? 'Number line'} from ${num(min)} to ${num(max)}`, ...spans.map((s) => `${s.text ?? 'a span'} from ${num(s.from)} to ${num(s.to)}${s.mark ? ` (${WORD[s.mark]})` : ''}`), ...points.map((p) => `${p.name ?? 'a point'} at ${num(p.at)}${p.mark ? ` (${WORD[p.mark]})` : ''}`)].join('; ');
  return (
    <div className="vis-part vis-nline">
      {props.label && <span className="vis-label">{props.label}</span>}
      <div ref={box} className="vis-nline-box" role="img" aria-label={aria} style={{ height: axis + 14 + Math.max(deep * 34, 18) }}>
        {bars.map((s, k) => (
          <span key={k} className={cls('vis-nspan', s.mark && `is-${s.mark}`)} style={{ left: s.a, width: s.b - s.a, top: (rows - 1 - barRow[k]) * 30 }}>
            {s.text != null && String(s.text).length * 7.4 < s.b - s.a - 6 && <span>{String(s.text)}</span>}
            {(s.mark === 'good' || s.mark === 'bad') && s.b - s.a > 22 && (s.mark === 'good' ? <Check aria-hidden="true" /> : <X aria-hidden="true" />)}
          </span>
        ))}
        <i className="vis-naxis" style={{ top: axis }} />
        {ends.map((v) => <span key={v} className="vis-nend" style={{ left: x(v), top: axis + 10 }}>{num(v)}</span>)}
        {points.map((p, k) => (
          <Fragment key={k}>
            <i className={cls('vis-ndot', p.mark && `is-${p.mark}`)} style={{ left: x(p.at), top: axis }} />
            {nameRow[k] > 0 && <i className="vis-nstem" style={{ left: x(p.at), top: axis + 8, height: nameRow[k] * 34 }} />}
            <span className={cls('vis-nname', p.mark && `is-${p.mark}`)} style={{ left: names[k], top: axis + 10 + nameRow[k] * 34 }}><b>{num(p.at)}</b>{p.name != null && <i>{String(p.name)}</i>}</span>
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/** Parts top to bottom. Bits that follow each other stand as one stack: lined up, with one row of bit positions under the last. */
function Parts({ nodes, renderNode, loops }: { nodes: unknown[]; renderNode(v: unknown): ReactNode; loops?: Map<unknown, { depth: number; fresh: boolean; spare: boolean }> }) {
  const groups: unknown[][] = [];
  for (const n of nodes) {
    const last = groups[groups.length - 1];
    if (last && isEl(n) && n.typeName === 'Bits' && isEl(last[0]) && last[0].typeName === 'Bits') last.push(n);
    else groups.push([n]);
  }
  return groups.map((g, k) => {
    const loop = loops?.get(g[0]);
    return isEl(g[0]) && g[0].typeName === 'Bits'
      ? <div key={k} className="vis-scroll"><div className="vis-bitstack"><StackWidth.Provider value={Math.max(...g.map((b) => bitWidth((b as El).props.value, (b as El).props.width)))}>{renderNode(g)}</StackWidth.Provider></div></div>
      : loop ? <div key={k} className={cls('vis-depth', loop.fresh && 'is-new', loop.spare && 'is-spare')} data-depth={Math.min(loop.depth, 3)} style={{ '--d': loop.depth } as CSSProperties} aria-hidden={loop.spare || undefined} inert={loop.spare}>{renderNode(g[0])}</div>
      : <Fragment key={k}>{renderNode(g[0])}</Fragment>;
  });
}

/** The loop of an open call in a recursion: an array whose name starts with "loop" (`gym visual-help` asks for that name).
 *  shortcut: told by its name, since Arr has no kind; give Arr a kind when another array needs this look. */
const loopsOf = (nodes: unknown[]) => nodes.filter((n): n is El => isEl(n) && n.typeName === 'Arr' && /^loop\b/i.test(String(n.props.label ?? '')));
/** Parts with a shape of their own. What else a step shows belongs to that picture, and stands beside it when there is room. */
const PICTURES = new Set(['Tree', 'Graph', 'Scene', 'Grid']);

/** One step's picture (owner, 2026-12-18).
 *  - A picture first (a tree, a scene): the other parts stand right of it when the card has the room, not under it ("the
 *    loop thing can go on the right ... rather then below"). Arrays stay one under the other: their cells line up.
 *  - The loops of the open calls: one hue, lighter to darker and one step further in, the deeper the darker ("color code
 *    the loops otherwise all look the same").
 *  - Every loop has its own place, empty while its call is not open ("keep the area's fixed ... they show up when it's
 *    used"): `most` is the step with the most loops, and a step with fewer keeps their room, unseen.
 *  - A loop the step before did not have comes in from its caller's ("show it's going into the loop"): `before` is that
 *    step's parts, given only when he stepped forward. */
function Frame({ nodes, renderNode, most, before }: { nodes: unknown[]; renderNode(v: unknown): ReactNode; most: unknown[]; before?: unknown[] }) {
  const mine = loopsOf(nodes), all = loopsOf(most);
  const had = before && new Set(loopsOf(before).map((n) => n.props.label));
  const spare = all.slice(mine.length);
  const at = mine.length ? nodes.indexOf(mine[mine.length - 1]) + 1 : Math.min(most.indexOf(all[0]), nodes.length);
  const list = spare.length ? [...nodes.slice(0, at), ...spare, ...nodes.slice(at)] : nodes;
  const loops = new Map([...mine, ...spare].map((n, depth) => [n as unknown, { depth, fresh: !!had && depth < mine.length && !had.has(n.props.label), spare: depth >= mine.length }]));
  if (list.length < 2 || !isEl(list[0]) || !PICTURES.has(list[0].typeName)) return <Parts nodes={list} renderNode={renderNode} loops={loops} />;
  return <><Parts nodes={list.slice(0, 1)} renderNode={renderNode} /><div className="vis-frame-rest"><Parts nodes={list.slice(1)} renderNode={renderNode} loops={loops} /></div></>;
}

/** The code being traced, the current line lit. Coloured by Monaco once it has loaded; plain until then. */
function CodeLines({ source, line }: { source: string; line?: number }) {
  const lines = useMemo(() => source.replace(/\n+$/, '').split('\n'), [source]);
  const [html, setHtml] = useState<string[] | null>(null);
  useEffect(() => {
    let gone = false;
    // colorize ends every line with <br/>, so its output splits back into the lines it was given
    loadMonaco().then((m) => m.editor.colorize(lines.join('\n'), 'cpp', { tabSize: 4 })).then((out) => { if (!gone) setHtml(out.split('<br/>')); }, () => { /* plain text stays */ });
    return () => { gone = true; };
  }, [lines]);
  return (
    <div className="vis-code" role="group" aria-label={line ? `Code, line ${line} is running` : 'Code'}>
      <div className="vis-code-lines">
        {lines.map((l, k) => (
          <div key={k} className={cls('vis-code-line', k + 1 === line && 'is-on')}>
            <i aria-hidden="true">{k + 1}</i>
            {html?.[k] !== undefined ? <span dangerouslySetInnerHTML={{ __html: html[k] }} /> : <span>{l}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Steps({ props, renderNode }: R<'Steps'>) {
  const steps = props.steps as unknown as El[];
  const [{ i, from }, setAt] = useState<{ i: number; from: number | null }>({ i: 0, from: null });
  const [playing, setPlaying] = useState(false);
  const at = Math.min(i, steps.length - 1), last = steps.length - 1;
  const step = steps[at];
  const befores = useMemo(() => steps.map((_, k) => (k ? left(steps[k - 1]) : null)), [steps]);
  const isQuiz = (p: unknown) => isEl(p) && p.typeName === 'Quiz';
  const shows = steps.map((x) => (x.props.show as unknown[]).filter((p) => !isQuiz(p)));
  const most = shows.reduce((m, x) => (loopsOf(x).length > loopsOf(m).length ? x : m), shows[0]);
  const show = (k: number) => { const to = Math.max(0, Math.min(last, k)); if (to !== at) setAt({ i: to, from: at }); };
  const go = (k: number) => { setPlaying(false); show(k); }; // his own step takes over from Play
  const asks = (k: number) => (steps[k].props.show as unknown[]).some(isQuiz);
  useEffect(() => {
    if (!playing) return;
    if (at === last) { setPlaying(false); return; }
    // time to read the caption (60 ms a letter) and see the move; a step that asks him something waits for him
    const t = setTimeout(() => { if (asks(at + 1)) setPlaying(false); show(at + 1); }, 1600 + String(step.props.caption).length * 60);
    return () => clearTimeout(t);
  }, [playing, at]);
  return (
    // nothing plays until he presses Play: he steps, with the buttons or with the arrow keys while the walk-through has the keyboard
    <div className="vis-steps" tabIndex={0} role="group" aria-label={`Walk-through, ${steps.length} steps: the left and right arrow keys step`}
      onKeyDown={(e) => {
        const k = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last } as Record<string, number>)[e.key];
        if (k === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        go(k);
      }}>
      <div className="vis-steps-bar">
        <IconButton icon={ChevronLeft} label="Step back" kbd="Left" disabled={at === 0} onClick={() => go(at - 1)} />
        <Button variant="primary" aria-label="Next step" tip="Next step" tipKbd="Right" disabled={at === last} onClick={() => go(at + 1)}>Next<ChevronRight aria-hidden="true" /></Button>
        <IconButton icon={playing ? Pause : at === last ? RotateCw : Play} label={playing ? 'Pause' : at === last ? 'Play again' : 'Play'} onClick={() => { if (!playing && at === last) show(0); setPlaying(!playing); }} />
        <input className="vis-steps-range" type="range" min={0} max={last} value={at} tabIndex={-1} aria-label="Step" aria-valuetext={`Step ${at + 1} of ${steps.length}`} style={{ '--done': `${(at / last) * 100}%` } as React.CSSProperties} onChange={(e) => go(Number(e.target.value))} />
        <span className="vis-steps-count" aria-label={`Step ${at + 1} of ${steps.length}`}>{at + 1}<i> / {steps.length}</i></span>
      </div>
      {/* every step is drawn, one over the other, and only the current one shows: the walk-through is as tall as its
          tallest step, so nothing under his pointer moves while he steps */}
      <div className="vis-stack" aria-hidden="true">
        {steps.map((s, k) => <div key={k} className={cls('vis-caption', k === at && 'is-on')}>{s.props.caption}</div>)}
      </div>
      <div className="vis-steps-body">
        <div className="vis-stack vis-stage">
          {steps.map((s, k) => (
            <div key={k} className={cls('vis-frame', k === at && 'is-on')} inert={k !== at}>
              <Before.Provider value={befores[k]}><CameFrom.Provider value={k === at && from !== null ? steps[from] : null}><Frame nodes={shows[k]} renderNode={renderNode} most={most} before={k === at && k > 0 && from === k - 1 ? shows[from] : undefined} /></CameFrom.Provider></Before.Provider>
            </div>
          ))}
        </div>
        {props.code && <CodeLines source={props.code} line={step.props.line} />}
      </div>
      {/* a step's question stands under the picture, so the picture stays where it is; his answer is kept while he steps */}
      {steps.map((s, k) => asks(k) && (
        <div key={k} className="vis-steps-ask" hidden={k !== at}><Parts nodes={(s.props.show as unknown[]).filter(isQuiz)} renderNode={renderNode} /></div>
      ))}
      <div className="sr-only" aria-live="polite">{`Step ${at + 1} of ${steps.length}: ${step.props.caption}`}</div>
    </div>
  );
}

/** The drawing's title: a question sent to the coach names the drawing it is about. */
const Title = createContext('');
const about = (title: string, text: string) => `About your drawing "${title}": ${text}`;

/** Never drawn by itself: Steps draws the step it is on. */
const Step = () => null;

function Quiz({ props }: R<'Quiz'>) {
  const ask = useTriggerAction();
  const title = useContext(Title);
  const [picked, setPicked] = useState<number[]>([]);
  const right = picked.includes(props.answer);
  const wrong = picked.filter((k) => k !== props.answer).pop(); // the wrong answer he picked last
  return (
    <div className="vis-part vis-quiz">
      <div className="vis-quiz-q">{props.question}</div>
      <div className="vis-quiz-options" role="group" aria-label="Answers">
        {props.options.map((o, k) => {
          const state = !picked.includes(k) ? null : k === props.answer ? 'good' : 'bad';
          return (
            <button key={k} type="button" className={cls('vis-quiz-option', state && `is-${state}`)} disabled={right && state !== 'good'} onClick={() => { if (!state) setPicked([...picked, k]); }}>
              <span className="vis-quiz-key" aria-hidden="true">{'ABCDE'[k]}</span><span>{o}</span>
              {state === 'good' && <span className="vis-quiz-word"><Check aria-hidden="true" />Right</span>}
              {state === 'bad' && <span className="vis-quiz-word"><X aria-hidden="true" />Not this one</span>}
            </button>
          );
        })}
      </div>
      {right && props.why && <div className="vis-quiz-why">{props.why}</div>}
      {!right && wrong !== undefined && (
        <>
          {props.whyNot?.[wrong] && <div className="vis-quiz-why">{props.whyNot[wrong]}</div>}
          <Button className="vis-ask" size="sm" icon={BotMessageSquare}
            onClick={() => void ask(about(title, `you ask "${props.question}" I picked "${props.options[wrong]}". Why is that not right?`))}>
            Ask the coach why
          </Button>
        </>
      )}
    </div>
  );
}

function Compare({ props }: R<'Compare'>) {
  const max = props.of ?? (Math.max(...props.values) || 1);
  const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const unit = `${props.unit ? ` ${props.unit}` : ''}${props.of != null ? `${props.unit ? ',' : ''} out of ${fmt(props.of)}` : ''}`;
  return (
    <div className="vis-part vis-compare">
      <div className={cls('vis-compare-rows', props.of != null && 'has-scale')} role="img" aria-label={props.labels.map((l, k) => `${l}: ${fmt(props.values[k])}${unit}`).join('; ')}>
        {unit && <span className="vis-compare-unit">{unit.trim()}</span>}
        {props.labels.map((l, k) => (
          <Fragment key={k}>
            <span className="vis-compare-label">{l}</span>
            <span className="vis-compare-bar">{props.values[k] > 0 && <i style={{ width: `${(props.values[k] / max) * 100}%` }} />}</span>
            <span className="vis-compare-value">{fmt(props.values[k])}</span>
          </Fragment>
        ))}
      </div>
      {props.note && <div className="vis-note">{props.note}</div>}
    </div>
  );
}

/** Never drawn by itself: Roadmap draws its stages. */
const Stage = () => null;

/** A plan as a map (ui/PlanMap.tsx). Each problem shows the state it has now, not the one it had when the coach wrote the
 *  plan, so a stage whose problems are all solved is done and the next one becomes the one he is at. Under the map stands
 *  one stage at a time: the one he is at, or the one he clicked. */
function Roadmap({ props }: R<'Roadmap'>) {
  const { problems, open } = useContext(ProblemRefs);
  const stages = (props.stages as unknown as El[]).map((s) => {
    const p = s.props as Props['Stage'];
    const stops = (p.problems ?? []).map((id) => {
      const ref = problems.find((x) => x.id === id);
      return { id, ref, label: ref?.title ?? id.replace(/^p\d+-/, '').replace(/-/g, ' '), done: ref?.status === 'solved' };
    });
    return { name: p.title, note: p.note, stops, done: p.done === true || (stops.length > 0 && stops.every((x) => x.done)) };
  });
  const first = stages.findIndex((s) => !s.done), at = first < 0 ? stages.length : first;
  const [picked, setPicked] = useState<number | null>(null);
  const i = picked ?? Math.min(at, stages.length - 1), shown = stages[i];
  const next = stages[at]?.stops.find((x) => x.ref && !x.done); // the one to open now
  return (
    <div className="vis-part vis-road">
      {props.label && <span className="vis-label">{props.label}</span>}
      <PlanMap stages={stages} at={at} picked={i} onPick={setPicked} />
      <div className="vis-road-stage" role="group" aria-label={shown.name}>
        <b>{shown.name}</b>
        {shown.note && <span className="vis-road-note">{shown.note}</span>}
        {shown.stops.length > 0 && (
          <div className="vis-road-problems">
            {shown.stops.map((x) => (x.ref ? (
              <button key={x.id} type="button" className={cls('chip chip-problem', x === next && 'is-next', x.done && 'is-done')} data-tip="Open in Practice" aria-label={`${x.label}${x.done ? ', done' : ''}: open in Practice`} onClick={() => open(x.id)}>
                {x.done && <Check aria-hidden="true" />}<span>{x.label}</span>
              </button>
            ) : <Chip key={x.id} kind="empty" data-tip="Not in the gym yet">{x.label}</Chip>))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Lines of a Topic, the bold words over the rest. */
const Lines = ({ of, className }: { of: string[]; className?: string }) => (
  <div className={cls('vis-lines', className)} role="list">
    {of.map((x, k) => { const [lead, rest] = leadOf(x); return <div key={k} role="listitem"><b>{lead}</b><span>{className === 'is-big' ? rest : rest[0].toUpperCase() + rest.slice(1)}</span></div>; })}
  </div>
);

const SCREENS: { icon: LucideIcon; ask: string; show(p: Props['Topic'], draw: (v: unknown) => ReactNode): ReactNode }[] = [
  { icon: History, ask: 'Where does it come from?', show: (p) => <Lines of={p.from} className="is-dates" /> },
  { icon: Lightbulb, ask: 'Why use it?', show: (p, draw) => (
    <>
    {p.why.puzzle && <div className="vis-puzzle"><i>The puzzle</i><span>{p.why.puzzle}</span></div>}
    <div className="vis-topic-pair">
      {p.picture && draw(p.picture)}
      <div className="vis-why">
        {([['Without it', p.why.without], ['With it', p.why.with]] as const).map(([name, line]) => { const [lead, rest] = leadOf(line); return <div key={name}><i>{name}</i><b>{lead}</b><span>{rest}</span></div>; })}
      </div>
    </div>
    </>
  ) },
  { icon: Target, ask: 'When do I reach for it?', show: (p) => (
    <div className="vis-when">
      <div><b><Check aria-hidden="true" />Use it when</b>{p.use.map((x) => <span key={x}>{x}</span>)}</div>
      <div><b><X aria-hidden="true" />Not when</b>{p.skip.map((x) => <span key={x}>{x}</span>)}</div>
    </div>
  ) },
  { icon: Puzzle, ask: 'What is it used for?', show: (p) => <Lines of={p.cases} className="is-pairs" /> },
  { icon: Layers, ask: 'What happens inside?', show: (p, draw) => <div className="vis-topic-pair">{p.inner && draw(p.inner)}<Lines of={p.inside} /></div> },
  { icon: Sparkles, ask: 'Anything cool?', show: (p) => <Lines of={p.cool} className="is-big" /> },
  { icon: Route, ask: 'What will we see?', show: (p) => <PlanMap stages={p.path.map((name) => ({ name, done: false, stops: [] }))} at={0} /> },
  { icon: Eye, ask: 'What do I watch out for?', show: (p) => <Lines of={p.watch} /> },
];

/** How a new topic opens (owner, 2026-12-16: where it came from, why, when and when not, what for, what is inside, what
 *  we will see, what to watch, some cool stuff, never a long paragraph): one question a screen, each a stop on a path.
 *  The big button names the next question; the last one asks the coach for the first thing of the path. */
function Topic({ props, renderNode }: R<'Topic'>) {
  const send = useTriggerAction();
  const title = useContext(Title);
  const [at, setAt] = useState(0);
  const last = SCREENS.length - 1;
  const first = props.path[0];
  const go = (k: number) => setAt(Math.max(0, Math.min(last, k)));
  return (
    <div className="vis-topic" tabIndex={0} role="group" aria-label={`${title}: ${SCREENS.length} short screens, the left and right arrow keys turn them`}
      onKeyDown={(e) => {
        const k = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last } as Record<string, number>)[e.key];
        if (k === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        go(k);
      }}>
      <div className="vis-topic-what">{props.what}</div>
      <div className="vis-topic-nav">
        {SCREENS.map(({ icon: Icon, ask }, k) => (
          <button key={k} type="button" className={cls(k < at && 'is-done', k === at && 'is-now')} aria-current={k === at ? 'step' : undefined} aria-label={ask} data-tip={ask} onClick={() => go(k)}>
            <i aria-hidden="true"><Icon /></i><span aria-hidden="true">{ask}</span>
          </button>
        ))}
      </div>
      {/* every screen is drawn, one over the other: the card is as tall as its tallest, so the button stays where it is */}
      <div className="vis-stack vis-topic-screens">
        {SCREENS.map(({ ask, show }, k) => (
          <div key={k} className={cls('vis-frame', k === at && 'is-on')} inert={k !== at}>
            <div className="vis-topic-ask" role="heading" aria-level={3}>{ask}</div>
            {show(props, (v) => renderNode(v))}
          </div>
        ))}
      </div>
      <div className="vis-topic-bar">
        <IconButton icon={ChevronLeft} label="Back" kbd="Left" disabled={at === 0} onClick={() => go(at - 1)} />
        {at < last
          ? <Button variant="primary" aria-label={`Next: ${SCREENS[at + 1].ask}`} onClick={() => go(at + 1)}>{SCREENS[at + 1].ask}<ChevronRight aria-hidden="true" /></Button>
          : <Button variant="primary" icon={BotMessageSquare} data-tip="Asks the coach to go on" onClick={() => void send(about(title, `I have been through it. Go on with: ${first}`))}>Start: {first}</Button>}
      </div>
      <div className="sr-only" aria-live="polite">{SCREENS[at].ask}</div>
    </div>
  );
}

function Ask({ props }: R<'Ask'>) {
  const ask = useTriggerAction();
  const title = useContext(Title);
  return <Button className="vis-ask" size="sm" icon={BotMessageSquare} data-tip="Sends this question to the coach" onClick={() => void ask(about(title, props.question))}>{props.question}</Button>;
}

/** True when a part of the drawing uses mark `m`: the key under the drawing names only the marks in it. */
const uses = (v: unknown, m: Mark): boolean =>
  Array.isArray(v) ? v.some((x) => uses(x, m)) : isEl(v) && ((v.typeName === 'Scene' && v.props.items.some((it: Item) => it.mark === m)) || (v.typeName === 'NumberLine' && [...(v.props.points ?? []), ...(v.props.spans ?? [])].some((x) => x.mark === m)) || v.props.marks?.[m]?.length > 0 || v.props.edgeMarks?.[m]?.length > 0 || Object.values(v.props).some((x) => uses(x, m)));

function Visual({ props, renderNode }: R<'Visual'>) {
  const used = MARKS.filter((m) => uses(props.children, m));
  const key = used.some((m) => m !== 'now') && !props.children.some((c) => isEl(c) && c.typeName === 'Topic'); // one kind of highlight explains itself: the key is for the other marks (a Topic shows its picture on one screen of eight)
  return (
    <div className="vis" role="figure" aria-label={props.title}>
      <div className="vis-title">{props.title}</div>
      <Title.Provider value={props.title}><Parts nodes={props.children} renderNode={renderNode} /></Title.Provider>
      {key && <div className="vis-key">{used.map((m) => <span key={m}><i className={`is-${m}`} aria-hidden="true" />{WORD[m]}</span>)}</div>}
    </div>
  );
}

export const VIEWS: { [K in keyof Props]: (p: R<K>) => ReactNode } = { Visual, Steps, Step, Arr, Bits, Grid, Vars, Tree, Graph, List, Scene, NumberLine, Calls, Quiz, Compare, Roadmap, Stage, Topic, Ask };
