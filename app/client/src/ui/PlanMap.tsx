// A plan as a map: every stage on one path, walked up to where he is (owner, 2026-12-16: a roadmap "let's you see all the
// things", "not a simply line"). It snakes to fit the width it gets, so nothing scrolls. Three looks, picked by the
// plan's own stages: a new plan looks new, and the same plan looks the same every day.
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { Check, Flag } from './icons';
import './plan-map.css';

export interface MapStage { name: string; done: boolean; stops: { id?: string; label: string; done: boolean }[] }
type Look = 'trail' | 'metro' | 'stairs';
const LOOKS: Look[] = ['trail', 'metro', 'stairs'];
type P = [number, number];

const CELL = 124; // a stage never gets less width than this
const ROW = 132, TOP = 34; // a row's height, and where its path runs
const SMALL = 24; // a small map (no dots, short names) gives up this much of both
const RISE = 18; // a stair

const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
export const lookOf = (names: string[]): Look => LOOKS[hash(names.join('\n')) % LOOKS.length];

/** Where each stage stands and the path from each to the next. Names are set under the path, so it never crosses one. */
export function mapLayout(n: number, width: number, wanted: Look, small = false): { look: Look; cell: number; height: number; at: P[]; legs: string[] } {
  const cols = Math.max(1, Math.min(n, Math.floor(width / (small ? CELL - SMALL : CELL))));
  const rows = Math.ceil(n / cols), cell = width / cols;
  const look = wanted === 'stairs' && (rows > 1 || n < 3) ? 'trail' : wanted; // stairs climb in one go
  const extra = (look === 'stairs' ? RISE * (n - 1) : 16) - (small ? SMALL : 0);
  const at = Array.from({ length: n }, (_, i): P => {
    const r = Math.floor(i / cols), k = i % cols;
    const x = cell * ((r % 2 ? cols - 1 - k : k) + 0.5);
    const lift = look === 'stairs' ? RISE * (n - 1 - i) : cols > 1 && i % 2 ? 16 : 0;
    return [x, r * (ROW + extra) + TOP + lift];
  });
  const legs = at.slice(1).map(([x, y], i) => {
    const [a, b] = at[i];
    if (Math.floor(i / cols) !== Math.floor((i + 1) / cols)) { // round the end of a row, outside the names
      if (cols === 1) return `M${a} ${b}V${y}`;
      const out = (Math.floor(i / cols) % 2 ? -1 : 1) * (cell / 2 - 5);
      return look === 'metro'
        ? `M${a} ${b}H${a + out - Math.sign(out) * 12}q${Math.sign(out) * 12} 0 ${Math.sign(out) * 12} 12V${y - 12}q0 12 ${-Math.sign(out) * 12} 12H${x}`
        : `M${a} ${b}C${a + out * 1.3} ${b} ${a + out * 1.3} ${y} ${x} ${y}`;
    }
    const m = (a + x) / 2, s = Math.sign(x - a), d = Math.abs(y - b) / 2;
    if (look === 'metro') return `M${a} ${b}H${m - s * d}L${m + s * d} ${y}H${x}`;
    if (look === 'stairs') return `M${a} ${b}H${m - 6}q6 0 6 -6V${y + 6}q0 -6 6 -6H${x}`;
    return `M${a} ${b}C${m} ${b} ${m} ${y} ${x} ${y}`;
  });
  return { look, cell, height: rows * (ROW + extra), at, legs };
}

/** Without `onPick` it is a picture of the way, with nothing to press. */
export function PlanMap({ stages, at, picked, onPick }: { stages: MapStage[]; at: number; picked?: number; onPick?(i: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [end, setEnd] = useState(0); // where the lowest name ends: no empty strip stays under the last row
  useLayoutEffect(() => {
    const el = box.current!;
    const on = () => setWidth(el.clientWidth); // clientWidth is 0 while its tab is hidden: it draws when shown
    on();
    const o = new ResizeObserver(on);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  useLayoutEffect(() => { // after every draw: a name takes one line or more
    setEnd(Math.max(0, ...[...box.current!.querySelectorAll('li')].map((li) => li.offsetTop + li.offsetHeight)));
  });
  const Stop = onPick ? 'button' : 'div';
  const m = mapLayout(stages.length, width || CELL, lookOf(stages.map((s) => s.name)), !onPick);
  const height = end || m.height;
  return (
    <div ref={box} className="pmap" data-look={m.look} style={{ height, '--pmap-cell': `${m.cell}px` } as CSSProperties}>
      {width > 0 && <>
        <svg className="pmap-path" width={width} height={height} aria-hidden="true">
          {m.legs.map((d, i) => <path key={i} d={d} className={i < at ? 'is-walked' : undefined} />)}
        </svg>
        <ol>
          {stages.map((s, i) => {
            const state = s.done ? 'done' : i === at ? 'now' : 'later';
            const left = s.stops.filter((x) => !x.done).length;
            return (
              <li key={i} style={{ left: m.at[i][0], top: m.at[i][1] }}>
                <Stop {...(onPick && { type: 'button', 'aria-pressed': picked === i, onClick: () => onPick(i), 'aria-current': state === 'now' ? 'step' : undefined,
                  'data-tip': s.stops.length ? `${left} of ${s.stops.length} ${s.stops.length === 1 ? 'problem' : 'problems'} left` : 'No problem yet',
                  'aria-label': `Stage ${i + 1}, ${s.name}: ${state === 'done' ? 'done' : state === 'now' ? 'you are here' : 'later'}${s.stops.length ? `, ${left} of ${s.stops.length} left` : ', no problem yet'}` })} className={`pmap-stop is-${state}`}>
                  <span className="pmap-mark" aria-hidden="true">{state === 'done' ? <Check /> : i === stages.length - 1 ? <Flag /> : state === 'now' ? <i /> : null}</span>
                  <span className="pmap-name">{s.name}</span>
                  {state === 'now' && <span className="pmap-here">You are here</span>}
                  {s.stops.length > 0 && (
                    <span className="pmap-dots" aria-hidden="true">{s.stops.map((x, k) => <i key={k} className={x.done ? 'is-done' : undefined} />)}</span>
                  )}
                </Stop>
              </li>
            );
          })}
        </ol>
      </>}
    </div>
  );
}
