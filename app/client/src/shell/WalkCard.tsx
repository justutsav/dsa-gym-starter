// Line by line, at the top of the Visuals tab (owner, 2026-12-16): his own code for the problem on screen, played on a
// sample. The line that runs is lit and says under itself what it did; the values it changed stand out in the picture.
// Comes by itself from a real run (shared/steps.ts): no coach, no waiting for one. It plays his newest code again after
// each save; code that does not compile leaves the last version that did.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, onMessage } from '../api';
import { Button, IconButton, loadMonaco } from '../ui';
import { ChevronLeft, ChevronRight, CircleAlert, Pause, Play, RotateCw } from '../ui/icons';
import { useStored } from '../util';
import type { WalkResult } from '../../../shared/steps';
import type { Val, WalkCall, WalkStep, WalkVar } from '../../../shared/walk';
import './walk.css';

const cls = (...c: unknown[]) => c.filter(Boolean).join(' ');
const SETTLE_MS = 1200; // after his last keystroke's save, before his code is compiled and played again

// The same words as shared/walk.ts show(); that file stays out of the page's bundle.
function text(v: Val | null | undefined): string {
  if (!v) return '?';
  switch (v.k) {
    case 'int': return v.v === '2147483647' ? 'INT_MAX' : v.v === '-2147483648' ? 'INT_MIN' : v.v;
    case 'dbl': return v.v;
    case 'bool': return v.v === '1' ? 'true' : 'false';
    case 'char': { const c = String.fromCharCode(Number(v.v) & 255); return c === '\0' ? "'\\0'" : c === '\n' ? "'\\n'" : `'${c}'`; }
    case 'str': return `"${v.v}${v.n > v.v.length ? '…' : ''}"`;
    case 'ptr': return v.v ? `→ ${text(v.v)}` : 'null';
    case 'it': return 'a position';
    case 'pair': return `(${v.v.map(text).join(', ')})`;
    case 'obj': return `{${v.v.map(([n, x]) => `${n}: ${text(x)}`).join(', ')}}`;
    case 'map': return `{${v.v.map(([a, b]) => `${text(a)}: ${text(b)}`).join(', ')}}`;
    default: return `[${v.v.map(text).join(', ')}]`;
  }
}

const LISTS = ['arr', 'stack', 'queue', 'heap', 'set', 'str'];
const HINT: Record<string, string> = { stack: 'top on the right', queue: 'front on the left', heap: 'top on the left' };
const cellsOf = (v: Val): (Val | null)[] => (v.k === 'str' ? [...v.v].map((c): Val => ({ k: 'char', v: String(c.charCodeAt(0)) })) : 'n' in v && v.k !== 'map' ? (v.v as (Val | null)[]) : []);

/** A list as one strip: the values side by side, the variables that point into it standing under their place. */
function Strip({ v, before }: { v: WalkVar; before?: WalkVar }) {
  const cells = cellsOf(v.v), old = before ? cellsOf(before.v).map(text) : null;
  const more = 'n' in v.v ? v.v.n - cells.length : 0;
  const under = (i: number) => Object.entries(v.at ?? {}).filter(([, k]) => k === i).map(([n]) => n).join(', ');
  const ends = cells.length + more;
  const out = Object.entries(v.at ?? {}).filter(([, k]) => k < 0 || k >= ends);
  return (
    <div className="walk-scroll">
      <ol className="walk-strip" data-kind={v.v.k}>
        {cells.map((c, i) => {
          const t = text(c), ptr = under(i);
          return (
            <li key={i} className={cls(v.read?.includes(i) && 'is-read', v.changed && old && old[i] !== t && 'is-new', ptr && 'is-at')}>
              <b>{v.v.k === 'str' ? t.slice(1, -1) : t}</b>
              {(v.v.k === 'arr' || v.v.k === 'str') && <i>{i}</i>}
              {ptr && <em>{ptr}</em>}
            </li>
          );
        })}
        {!cells.length && <li className="is-none"><b>empty</b></li>}
        {more > 0 && <li className="is-none"><b>+{more}</b></li>}
        {out.map(([n, k]) => <li key={n} className="is-out is-at"><b>{' '}</b><i>{k}</i><em>{n}</em></li>)}
      </ol>
    </div>
  );
}

function Table({ v, before }: { v: WalkVar; before?: WalkVar }) {
  const rows = cellsOf(v.v), old = before ? cellsOf(before.v) : [];
  return (
    <div className="walk-scroll">
      <table className="walk-table"><tbody>
        {rows.map((r, i) => (
          <tr key={i}><th scope="row">{i}</th>
            {r && cellsOf(r).map((c, j) => {
              const t = text(c), was = old[i] ? text(cellsOf(old[i]!)[j]) : t;
              return <td key={j} className={cls(v.cells?.some(([a, b]) => a === i && b === j) && 'is-read', v.changed && before && was !== t && 'is-new')}>{t}</td>;
            })}
            {r && 'n' in r && r.n > cellsOf(r).length && <td className="is-more">…</td>}
          </tr>
        ))}
        {'n' in v.v && v.v.n > rows.length && <tr><th scope="row">…</th><td className="is-more" colSpan={99}>{v.v.n - rows.length} more rows</td></tr>}
      </tbody></table>
    </div>
  );
}

/** A map: each key over what it holds. */
function Pairs({ v, before }: { v: WalkVar; before?: WalkVar }) {
  if (v.v.k !== 'map') return null;
  const old = before?.v.k === 'map' ? new Map(before.v.v.map(([k, x]) => [text(k), text(x)])) : null;
  return (
    <ul className="walk-pairs">
      {v.v.v.map(([k, x], i) => <li key={i} className={cls(v.changed && old && old.get(text(k)) !== text(x) && 'is-new')}><span>{text(k)}</span><b>{text(x)}</b></li>)}
      {!v.v.n && <li className="is-none"><b>empty</b></li>}
      {v.v.n > v.v.v.length && <li className="is-none"><b>+{v.v.n - v.v.v.length}</b></li>}
    </ul>
  );
}

/** The calls, each one a step deeper; a finished one keeps what it gave back beside it. */
const Dive = ({ calls }: { calls: WalkCall[] }) => (
    <ol className="walk-dive" aria-label="Calls">
      {calls.map((c, i) => (
        <li key={i} className={cls(c.now && 'is-now', !c.open && 'is-done')} style={{ '--depth': Math.min(c.depth, 12) } as React.CSSProperties}>
          <code>{c.name}</code>{!c.open && c.ret && <><span aria-hidden="true">gives</span><b>{c.ret}</b></>}
        </li>
      ))}
    </ol>
);

function Picture({ step, before, out }: { step: WalkStep; before?: WalkStep; out: string }) {
  const was = (v: WalkVar) => before?.vars.find((x) => x.name === v.name && x.v.k === v.v.k);
  const big = step.vars.filter((v) => LISTS.includes(v.v.k) || v.v.k === 'map'), small = step.vars.filter((v) => !big.includes(v));
  const isTable = (v: WalkVar) => v.v.k === 'arr' && v.v.v.length > 0 && v.v.v.every((r) => r?.k === 'arr' || r?.k === 'str');
  return (
    <div className="walk-picture">
      {step.calls.length > 0 && <Dive calls={step.calls} />}
      {small.length > 0 && (
        <dl className="walk-values">
          {small.map((v) => (
            <div key={v.name} className={cls(v.changed && 'is-new', v.unset && 'is-none')}>
              <dt>{v.name}</dt>
              <dd key={text(v.v)}>{v.unset ? 'no value yet' : <>{v.was !== undefined && <s>{v.was}</s>}{text(v.v)}</>}</dd>
            </div>
          ))}
        </dl>
      )}
      {big.map((v) => (
        <div key={v.name} className={cls('walk-big', v.changed && 'is-new')}>
          <span className="walk-name">{v.name}{HINT[v.v.k] && 'n' in v.v && v.v.n > 1 && <small>{HINT[v.v.k]}</small>}</span>
          {v.v.k === 'map' ? <Pairs v={v} before={was(v)} /> : isTable(v) ? <Table v={v} before={was(v)} /> : <Strip v={v} before={was(v)} />}
        </div>
      ))}
      {out.trim() && <div className="walk-big"><span className="walk-name">Printed so far</span><pre className="walk-out">{out.replace(/\s+$/, '')}</pre></div>}
    </div>
  );
}

function CodeBox({ code, step, main }: { code: string; step: WalkStep; main: number[] }) {
  const lines = useMemo(() => code.replace(/\s+$/, '').split('\n'), [code]);
  const [html, setHtml] = useState<string[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    setHtml(null);
    loadMonaco().then((m) => m.editor.colorize(lines.join('\n'), 'cpp', { tabSize: 4 })).then((out) => { if (!gone) setHtml(out.split('<br/>')); }, () => { /* plain text stays */ });
    return () => { gone = true; };
  }, [lines]);
  useLayoutEffect(() => { // the line that runs stays in the middle: his eyes do not have to look for it
    const el = box.current, on = el?.querySelector<HTMLElement>('.is-on');
    if (el && on) el.scrollTo({ top: Math.round((on.offsetTop - (el.clientHeight - on.offsetHeight) / 2) / 21) * 21, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [step, html]);
  const isMain = useMemo(() => new Set(main), [main]);
  return (
    <div ref={box} className="walk-code" style={{ '--lines': lines.length } as React.CSSProperties} role="group" aria-label={`Your code, line ${step.line} is running`}>
      <div className="walk-lines">
        {lines.map((l, i) => {
          const on = i + 1 === step.line;
          return (
            <div key={i} className={cls('walk-line', on && 'is-on', on && step.tone && `is-${step.tone}`, !on && !isMain.has(i + 1) && 'is-side')}>
              <i aria-hidden="true">{i + 1}</i>
              {html?.[i] !== undefined ? <code dangerouslySetInnerHTML={{ __html: html[i] }} /> : <code>{l}</code>}
              {on && step.say && <p className="walk-say">{step.tone === 'bad' && <CircleAlert aria-hidden="true" />}{step.say}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Player({ data }: { data: WalkResult }) {
  const { steps, main, stopped } = data.walk!;
  // past the reading of the input, on the first line that does his idea's work
  const first = Math.max(0, steps.findIndex((s) => main.includes(s.line)));
  const [i, setI] = useState(first);
  const [playing, setPlaying] = useState(false);
  const last = steps.length - 1, at = Math.min(i, last), step = steps[at];
  const go = (k: number) => { setPlaying(false); setI(Math.max(0, Math.min(last, k))); };
  useEffect(() => {
    if (!playing) return;
    if (at === last) { setPlaying(false); return; }
    const t = setTimeout(() => setI(at + 1), 900 + step.say.length * 35);
    return () => clearTimeout(t);
  }, [playing, at]);
  return (
    <div className="walk-player" tabIndex={0} role="group" aria-label={`Your code, ${steps.length} steps: the left and right arrow keys step`}
      onKeyDown={(e) => {
        const k = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last } as Record<string, number>)[e.key];
        if (k === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        go(k);
      }}>
      <div className="walk-bar">
        <IconButton icon={ChevronLeft} label="Step back" kbd="Left" disabled={at === 0} onClick={() => go(at - 1)} />
        <Button tip="Next step" tipKbd="Right" disabled={at === last} onClick={() => go(at + 1)}>Next line<ChevronRight aria-hidden="true" /></Button>
        <IconButton icon={playing ? Pause : at === last ? RotateCw : Play} label={playing ? 'Pause' : at === last ? 'Play again' : 'Play'} onClick={() => { if (!playing && at === last) setI(0); setPlaying(!playing); }} />
        <input className="walk-range" type="range" min={0} max={last} value={at} aria-label="Step" aria-valuetext={`Step ${at + 1} of ${steps.length}, line ${step.line}`} style={{ '--done': `${last ? (at / last) * 100 : 100}%` } as React.CSSProperties} onChange={(e) => go(Number(e.target.value))} />
        <span className="walk-count num">{at + 1}<i> / {steps.length}</i></span>
      </div>
      <div className="walk-body">
        <CodeBox code={data.code} step={step} main={main} />
        <Picture step={step} before={steps[at - 1]} out={(data.out ?? '').slice(0, step.out)} />
      </div>
      {stopped && at === last && <p className="walk-note">{stopped === 'steps' ? 'Stops here: your code keeps going, but this shows its first 500 lines only.' : 'Stops here: your code was still running after 10 seconds.'}</p>}
    </div>
  );
}

export function WalkCard({ id, shown }: { id: string; shown: boolean }) {
  const [open, setOpen] = useStored<boolean>('visuals.walk', true, (v) => typeof v === 'boolean');
  const [data, setData] = useState<WalkResult | null>(null); // the newest answer
  const [good, setGood] = useState<WalkResult | null>(null); // the newest one that can be played
  const [failed, setFailed] = useState<string | null>(null);
  const [test, setTest] = useState('');
  const [turn, setTurn] = useState(0);
  const want = shown && open;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onMessage((msg) => {
      if (msg.t !== 'ws-open' && !(msg.t === 'changed' && msg.what?.includes('code'))) return;
      clearTimeout(timer);
      timer = setTimeout(() => setTurn((n) => n + 1), SETTLE_MS);
    });
    return () => { off(); clearTimeout(timer); };
  }, []);
  useEffect(() => { // only while he can see it: each new version of his code is compiled and run
    if (!want) return;
    let gone = false;
    api<WalkResult>('GET', `walk/${id}${test ? `/${test}` : ''}`).then((d) => {
      if (gone) return;
      setFailed(null);
      setData(d);
      if (d.state === 'ok') setGood((g) => (g && g.code === d.code && g.input === d.input ? g : d)); // the same run: he stays on his step
      else if (d.state !== 'compile') setGood(null);
    }, (e) => { if (!gone) setFailed(e.message); });
    return () => { gone = true; };
  }, [id, test, turn, want]);

  const say = failed ?? (!data ? 'Running your code' : data.state === 'ok' ? '' : data.state === 'compile'
    ? `${good ? 'This is the last version that compiled. Now: ' : 'It does not compile yet: '}${data.why}`
    : data.state === 'off' ? data.why! : 'Write a few lines of your solution and they play here, step by step.');
  return (
    <details className="visuals-card walk" open={open} onToggle={(e) => { if (e.currentTarget.open !== open) setOpen(e.currentTarget.open); }}>
      <summary className="visuals-head">
        <ChevronRight className="fold-arrow" aria-hidden="true" /><h3 className="visuals-title">Your code, line by line</h3>
        {open && data && data.tests.length > 1 && (
          <select className="field walk-pick" value={data.test} aria-label="Sample to play" onClick={(e) => e.stopPropagation()} onChange={(e) => setTest(e.target.value)}>
            {data.tests.map((t) => <option key={t} value={t}>{`Sample ${t.replace(/^sample-0*/, '')}`}</option>)}
          </select>
        )}
      </summary>
      {open && say && <p className="walk-note" role="status">{say}</p>}
      {open && good?.walk && <Player key={`${good.test}\n${good.code}`} data={good} />}
    </details>
  );
}
