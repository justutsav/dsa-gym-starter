// His week (docs/superpowers/specs/2026-12-20-week-plan-design.md; the look is his pick): a trail over a map with one stop
// for each thing to do. A press on a stop opens the player on it, with the week's list beside it; Done goes on to the next
// thing, Back returns to the trail, where the line has grown. The coach sets the week (`gym week set`), shared/week.ts says
// what is done.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { WeekKind, WeekStop, WeekView } from '../../../../shared/week';
import { api, onMessage } from '../../api';
import { Button, Icons, toast, VideoFrame, VideoPic, weekDay } from '../../ui';
import './week.css';

const ICON: Record<WeekKind, Icons.LucideIcon> = { watch: Icons.Play, solve: Icons.Code, contest: Icons.Trophy, set: Icons.CalendarCheck, note: Icons.Pencil };
const WORD: Record<WeekKind, string> = { watch: 'Watch', solve: 'Solve', contest: 'Contest', set: 'Revise', note: 'Write' };
const byItself = (s: WeekStop) => s.kind === 'solve' || s.kind === 'set'; // ticked by an Accepted, never by hand
const small = (s: WeekStop) => [s.video ? s.video.by : WORD[s.kind], s.at].filter(Boolean).join(' · ');
const ahead = (s: WeekStop) => s.kind === 'contest' && new Date(`${s.day}T${s.at}`).getTime() > Date.now(); // nothing to tick yet
const dayName = (day: string) => new Date(`${day}T12:00`).toLocaleDateString('en', { weekday: 'long' });
const isFirst = (stops: WeekStop[], i: number) => stops[i].day !== stops[i - 1]?.day;

// ---- the trail ----

const CELL = 190, ROW = 204, TOP = 84, SIDE = 22; // a stop's least width, a row's height, where the first row's line runs, room for the flag after a full row
type P = [number, number];
/** Where each stop stands: rows that snake, a little up and down, so the way is not a ruler's. */
export function trailLayout(n: number, width: number): { at: P[]; cell: number; cols: number; height: number; flag: P } {
  const cols = Math.min(6, Math.max(1, Math.floor((width - 2 * SIDE) / CELL)));
  const cell = (width - 2 * SIDE) / cols;
  const at = Array.from({ length: n }, (_, i): P => {
    const r = Math.floor(i / cols), k = i % cols;
    return [SIDE + cell * ((r % 2 ? cols - 1 - k : k) + 0.5), TOP + r * ROW + [0, 16, -10, 8][(i * 3) % 4]];
  });
  const row = Math.floor((n - 1) / cols), [x, y] = at[n - 1];
  return { at, cell, cols, height: TOP + row * ROW + 124, flag: [x + (row % 2 ? -cell / 2 - 8 : cell / 2 - 10), y - 12] }; // it stands right of its pole
}
/** One smooth line through the points; where a row ends it swings wide. */
function line(at: P[], width: number): string {
  return at.slice(1).reduce((d, [x, y], i) => {
    const [a, b] = at[i], m = (a + x) / 2;
    const out = (a > width / 2 ? 1 : -1) * 110;
    return d + (Math.abs(a - x) < 5 ? `C${a + out} ${b + 10} ${x + out} ${y - 10} ${x} ${y}` : `C${m} ${b} ${m} ${y} ${x} ${y}`);
  }, `M${at[0]}`);
}

/** Height lines of an invented hill country, so the way lies on a map and not on a blank. The same for every week. */
let hills = '';
function land(): string {
  if (hills) return hills;
  const tops = [[180, 80, 190, 1], [520, 330, 230, 1.15], [960, 120, 250, 1.1], [1150, 480, 170, 0.9], [250, 560, 200, 0.85], [720, 20, 130, 0.6]];
  const high = (x: number, y: number) => tops.reduce((s, [a, b, r, k]) => s + k * Math.exp(-((x - a) ** 2 + ((y - b) * 1.25) ** 2) / (r * r)), 0) + 0.05 * Math.sin(x / 47 + y / 61) + 0.04 * Math.cos(y / 33 - x / 90);
  const S = 14;
  for (let level = 0.16; level < 1.3; level += 0.13) {
    for (let y = 0; y < 600; y += S) for (let x = 0; x < 1240; x += S) {
      const c: P[] = [[x, y], [x + S, y], [x + S, y + S], [x, y + S]], h = c.map(([a, b]) => high(a, b));
      const cuts = c.flatMap((p, i) => { // where the line of this height crosses the square's sides
        const j = (i + 1) % 4, t = (level - h[i]) / (h[j] - h[i]);
        return (h[i] > level) === (h[j] > level) ? [] : [`${(p[0] + (c[j][0] - p[0]) * t).toFixed(1)} ${(p[1] + (c[j][1] - p[1]) * t).toFixed(1)}`];
      });
      for (let i = 0; i + 1 < cuts.length; i += 2) hills += `M${cuts[i]}L${cuts[i + 1]}`;
    }
  }
  return hills;
}
const Land = () => <svg className="wt-land" viewBox="0 0 1240 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d={land()} /></svg>;

function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const on = () => { if (el.clientWidth) setWidth(el.clientWidth); }; // 0 while the view is hidden: it keeps its shape
    on();
    const o = new ResizeObserver(on);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [box, width] as const;
}

function Trail({ week, onPick }: { week: WeekView; onPick(id: string): void }) {
  const { stops, now, today } = week;
  const [box, width] = useWidth();
  const m = trailLayout(stops.length, width || CELL);
  const here = now ? stops.findIndex((s) => s.id === now) : stops.length;
  const way: P[] = [...m.at, m.flag];
  return (
    <div ref={box} className="wt" style={{ height: m.height }}>
      <Land />
      {width > 0 && <>
        <svg className="wt-way" width={width} height={m.height} aria-hidden="true">
          <path d={line(way, width)} />
          {here > 0 && <path className="is-walked" d={line(way.slice(0, here + 1), width)} />}
        </svg>
        <ol>
          {stops.map((s, i) => {
            const Icon = s.done ? Icons.Check : ICON[s.kind], first = isFirst(stops, i);
            return (
              <li key={s.id} style={{ left: m.at[i][0], top: m.at[i][1], width: m.cell - 12 }}>
                <button type="button" className={`wt-stop wt-${s.kind}${s.done ? ' is-done' : ''}${s.id === now ? ' is-now' : ''}`} data-stop={s.id} aria-current={s.id === now ? 'step' : undefined} data-tip={`${s.title}\n${[small(s), s.video?.len].filter(Boolean).join(' · ')}`}
                  aria-label={`${dayName(s.day)}, ${WORD[s.kind]}: ${s.title}${s.at ? `, ${s.at}` : ''}${s.done ? ', done' : ''}`} onClick={() => onPick(s.id)}>
                  {(first || i % m.cols === 0) && <span className={`wt-day num${s.day === today ? ' is-today' : ''}${first ? '' : ' is-again'}`}>{weekDay(s.day).replace(/ \w+$/, '')}</span>}
                  <span className="wt-mark" data-mark>
                    {s.video ? <><VideoPic id={s.video.id} len={s.video.len} />{s.done && <span className="wt-ok"><Icons.Check aria-hidden="true" /></span>}</> : <Icon aria-hidden="true" />}
                  </span>
                  <span className="wt-name">{s.title}</span>
                  {s.at && <small className="wt-at num">{s.at}</small>}
                </button>
              </li>
            );
          })}
        </ol>
        <Icons.Flag className="wt-flag" style={{ left: m.flag[0], top: m.flag[1] }} aria-hidden="true" />
      </>}
    </div>
  );
}

/** No week yet: the seven days as empty places on the same map. */
function NoTrail({ onPlan }: { onPlan?(): void }) {
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d.toLocaleDateString('en', { weekday: 'short' }); });
  return (
    <div className="wt wt-none">
      <Land />
      <ol aria-hidden="true">{days.map((d) => <li key={d}><i />{d}</li>)}</ol>
      {onPlan && <Button variant="primary" icon={Icons.Sparkles} data-action="week-plan" onClick={onPlan}>Plan my week</Button>}
    </div>
  );
}

// ---- the player ----

/** The way into a thing that is not a video. It has the chalk where there is no Done yet, or none at all. */
function Way({ stop, onOpen, onSet }: { stop: WeekStop; onOpen(id: string): void; onSet(): void }) {
  const main = byItself(stop) && !stop.done ? 'primary' : undefined;
  if (stop.kind === 'solve') return <Button size="lg" variant={main} icon={Icons.ArrowRight} data-action="week-open" onClick={() => onOpen(stop.problem!)}>{stop.done ? 'Open' : 'Start'}</Button>;
  if (stop.kind === 'set') return <Button size="lg" variant={main} icon={Icons.ArrowRight} data-action="week-open" onClick={onSet}>Open the set</Button>;
  return stop.kind === 'contest'
    ? <a className={`btn btn-lg${!stop.done && ahead(stop) ? ' btn-primary' : ''}`} data-action="week-open" href={stop.url}><Icons.ExternalLink aria-hidden="true" />Contest page</a>
    : <a className="btn btn-lg" data-action="week-open" href="#/notes"><Icons.NotebookPen aria-hidden="true" />Notes</a>;
}

function Stage({ stop, onOpen, onSet }: { stop: WeekStop; onOpen(id: string): void; onSet(): void }) {
  const [playing, setPlaying] = useState(false);
  const Icon = ICON[stop.kind];
  if (stop.video && playing) return <VideoFrame id={stop.video.id} title={stop.title} />;
  if (stop.video) return <button type="button" className="wp-cover" data-action="week-play" aria-label={`Play: ${stop.title}`} onClick={() => setPlaying(true)}><VideoPic id={stop.video.id} len={stop.video.len} /></button>;
  return <div className={`wp-flat wt-${stop.kind}`}><Icon aria-hidden="true" /><b>{stop.title}</b><span className="num">{WORD[stop.kind]}{stop.at && ` · ${weekDay(stop.day)}, ${stop.at}`}</span><Way stop={stop} onOpen={onOpen} onSet={onSet} /></div>;
}

function Player({ week, stop, onPick, onBack, onOpen, onSet }: { week: WeekView; stop: WeekStop; onPick(id: string): void; onBack(): void; onOpen(id: string): void; onSet(): void }) {
  const { stops, today } = week;
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const i = stops.indexOf(stop);
  const next = [...stops.slice(i + 1), ...stops.slice(0, i)].find((s) => !s.done);
  useLayoutEffect(() => { // the open thing in sight, in its own list only
    const l = list.current!, q = l.querySelector<HTMLElement>('[aria-current]')!;
    l.scrollTop = q.offsetTop - (l.clientHeight - q.offsetHeight) / 2;
  }, [stop.id]);
  const tick = (on: boolean) => {
    setBusy(true);
    api('POST', 'week/tick', { id: stop.id, on }).then(() => { if (on) next ? onPick(next.id) : onBack(); }, (e) => toast({ tone: 'error', message: e.message })).finally(() => setBusy(false));
  };
  const canTick = !stop.done && !byItself(stop) && !ahead(stop);
  const word = canTick ? 'Done' : stop.done ? 'Next' : 'Skip';
  // the second click of a double-click would land on the next thing's button
  const once = (run: () => void) => (e: React.MouseEvent) => { if (e.detail < 2) run(); };
  const label = <span>{word}{next && <span className="wp-next">{`${canTick ? ', next' : stop.done ? '' : ' to'}: ${next.title}`}</span>}</span>;
  const tip = next && `Next: ${next.title}`;
  return (
    <div className="wp">
      <div className="wp-main">
        <div className="wp-stage" data-mark><Stage key={stop.id} stop={stop} onOpen={onOpen} onSet={onSet} /></div>
        <footer className="wp-foot">
          <span className="wp-what">
            {stop.video && <b>{stop.title}</b>}
            <small className="num">{stop.done && <span><Icons.Check aria-hidden="true" />Done</span>}{stop.video && <span>{stop.video.by} · <a href={`https://youtu.be/${stop.video.id}`}>On YouTube</a></span>}</small>
          </span>
          {stop.ticked && !(stop.kind === 'contest' && stop.day < today) && <Button variant="ghost" busy={busy} data-action="week-undo" onClick={() => tick(false)}>Not done</Button>}
          {canTick
            ? <Button size="lg" variant="primary" icon={Icons.Check} busy={busy} tip={tip} data-action="week-done" onClick={once(() => tick(true))}>{label}</Button>
            : next && <Button size="lg" icon={Icons.ArrowRight} tip={tip} data-action="week-next" onClick={once(() => onPick(next.id))}>{label}</Button>}
        </footer>
      </div>
      <ol ref={list} className="wp-list" aria-label="The week">
        {stops.map((s, k) => {
          const Icon = ICON[s.kind];
          return (
            <Fragment key={s.id}>
              {isFirst(stops, k) && <li className={`wp-day${s.day === today ? ' is-today' : ''}`}>{dayName(s.day)}</li>}
              <li>
                <button type="button" className={`wp-row wt-${s.kind}${s.done ? ' is-done' : ''}`} data-go={s.id} aria-current={s === stop ? 'true' : undefined} onClick={() => onPick(s.id)}>
                  <span className="wp-art">{s.video ? <VideoPic id={s.video.id} len={s.video.len} /> : <Icon aria-hidden="true" />}</span>
                  <span className="wp-what"><b>{s.title}</b><small className="num">{small(s)}</small></span>
                  {s.done && <Icons.Check className="wp-ok" role="img" aria-label="Done" />}
                </button>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </div>
  );
}

/** `onPlan` asks the coach and says whether the question went out. */
export function Week({ week, onOpen, onPlan }: { week: WeekView | null; onOpen(id: string): void; onPlan(): Promise<boolean> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false); // from the press until a new week is there, or the coach is done (it may have asked him something)
  const began = useRef(false);
  useEffect(() => setPlanning(false), [week?.ts]);
  useEffect(() => onMessage((m) => {
    if (m.t !== 'coach') return;
    if (m.busy || m.pending?.length) began.current = true;
    else if (began.current) setPlanning(false);
  }), []);
  const plan = () => {
    began.current = false;
    setPlanning(true);
    void onPlan().then((sent) => { if (!sent) setPlanning(false); });
  };
  const box = useRef<HTMLElement>(null);
  const stop = week?.stops.find((s) => s.id === open);
  if (open && !stop) setOpen(null); // a new plan dropped it: the trail, for good
  const mark = (id: string) => box.current?.querySelector<HTMLElement>(`[data-stop="${CSS.escape(id)}"] [data-mark]`);
  const stage = () => box.current?.querySelector<HTMLElement>('.wp-stage');

  /** The pressed stop grows into the player, and the player shrinks back onto its stop. */
  const change = (from: HTMLElement | null | undefined, id: string | null, to: () => HTMLElement | null | undefined) => {
    const go = () => {
      flushSync(() => setOpen(id));
      const el = to(); // the pressed thing is gone: the keyboard goes on from what took its place
      (el?.closest('button') ?? el?.querySelector<HTMLElement>('button, a'))?.focus({ preventScroll: true });
      (id ? box.current?.querySelector('.wt-head') : el?.closest('li'))?.scrollIntoView({ block: 'nearest' }); // a long trail: Back, or the stop he came from, in sight
    };
    if (!document.startViewTransition || !from || matchMedia('(prefers-reduced-motion: reduce)').matches) return go();
    from.style.viewTransitionName = 'week-pick';
    let el: HTMLElement | null | undefined;
    const t = document.startViewTransition(() => {
      from.style.viewTransitionName = '';
      go();
      if ((el = to())) el.style.viewTransitionName = 'week-pick';
    });
    void t.finished.finally(() => { if (el) el.style.viewTransitionName = ''; });
  };
  const back = () => { const id = stop!.id; change(stage(), null, () => mark(id)); };

  const toSet = () => {
    flushSync(() => setOpen(null));
    const set = document.querySelector<HTMLElement>('.wk-now')!;
    set.scrollIntoView({ block: 'nearest' });
    set.querySelector<HTMLElement>('.wk-row, .empty-state button, button, input')?.focus({ preventScroll: true });
  };

  const now = week?.stops.find((s) => s.id === week.now);
  const ends = !!week && week.stops.every((s) => s.day <= week.today); // its last day, or later: time for the next one
  const count = week?.stops.filter((s) => s.done).length ?? 0;
  return (
    <section ref={box} className="panel wt-panel" aria-label="Your week">
      <header className="wt-head">
        {stop && <Button icon={Icons.ArrowLeft} data-action="week-back" onClick={back}>Back</Button>}
        <h2 className="panel-title">Your week</h2>
        {planning && <Icons.Loader className="spin" aria-hidden="true" />}
        <span className="panel-sub num" role="status">{planning ? 'The coach is planning your week' : week ? `${count} of ${week.stops.length} done` : 'Not planned yet'}</span>
        <span className="wt-acts">
          {week && (!now || ends) && !planning && <Button variant={now ? undefined : 'primary'} icon={Icons.Sparkles} data-action="week-plan" onClick={plan}>Plan the next week</Button>}
          {now && !stop && <Button variant="primary" icon={ICON[now.kind]} data-action="week-go" onClick={() => change(mark(now.id), now.id, stage)}><span className="wp-next">Start: {now.title}</span></Button>}
        </span>
      </header>
      {!week ? <NoTrail onPlan={planning ? undefined : plan} />
        : stop ? <Player week={week} stop={stop} onPick={setOpen} onBack={back} onOpen={onOpen} onSet={toSet} />
        : <Trail week={week} onPick={(id) => change(mark(id), id, stage)} />}
    </section>
  );
}
