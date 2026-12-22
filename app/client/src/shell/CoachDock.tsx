// The coach dock: Claude Code in an xterm.js terminal, on the right of every view. The pty lives in the
// server, so a reload re-attaches. Collapsing leaves a 44px rail that never vanishes; the terminal stays mounted
// (its screen survives). State is a shape and a word: idle = grey dot, busy = turning loader + verb, unavailable = red ring.
// Tabs, as in a browser (owner, 2026-11-29, like HQ's Claude panel): the coach first, then up to three Claude tabs, each his
// own Claude Code working on the app (server/tabs.ts). Ctrl+Tab and Ctrl+Shift+Tab move through them; he drags them into his own order.
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type React from 'react';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api, onMessage, send } from '../api';
import { CLAUDE_MODELS, EFFORTS } from './Setup';
import type { Boot } from '../App';
import { BlockError, Button, Chip, confirmDialog, IconButton, Keys, Menu, Popover, Switch, toast, topicName } from '../ui';
import {
  BotMessageSquare, Check, CircleAlert, History, Lightbulb, Loader, Maximize2, MessageSquare, Minimize2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Plus, RotateCw, ScanSearch, Send, Shapes, Sparkles,
  SquareTerminal, Unplug, X,
} from '../ui/icons';
import { Divider, isStringList, useStored } from '../util';
import { Advice } from './Advice';
import { Chat, type ChatHandle } from './Chat';
import { type VisualCard, Visuals } from './Visuals';
import type { Side } from './layout';
import { SHORTCUTS } from './shortcuts';

interface Keyed { on: boolean; claude: boolean; model: string; effort: string } // server/coach.ts keyed()
export interface Status { available: boolean; running?: boolean; ready?: boolean; asks?: false | 'account' | 'setup'; busy: boolean; pending?: string[]; reason?: string; keyed?: Keyed }
interface TopicRow { topic: string; mastery: number; practised: boolean }
export interface DockHandle { hint(): void; newProblem(): void }
export interface TabInfo { id: string; title: string; live: boolean }
const MAX_TABS = 3; // = MAX_TABS in server/tabs.ts

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** What the coach runs on: his own login or the saved API key, and on a Claude key its model and effort. A pick restarts the coach on it; the chat goes on. */
function CoachModel({ on, claude, model, effort, busy }: Keyed & { busy: boolean }) {
  const use = (key: boolean) => void (key === on || api('POST', 'coach-key', { on: key }).catch((err) => toast({ tone: 'error', message: `Could not change that: ${err.message}` })));
  const pick = (m: string, e: string) => void ((m === model && e === effort) || api('POST', 'coach-model', { model: m, effort: e }).catch((err) => toast({ tone: 'error', message: `Could not change that: ${err.message}` })));
  return (
    <Menu className="dock-model" label={<span>{!on ? 'My plan' : !claude ? 'API key' : `API · ${model ? cap(model) : 'Model'} · ${effort ? cap(effort) : 'Effort'}`}</span>} variant="ghost" size="sm" up tip={!on ? 'The coach runs on your plan. Your API key stays saved' : !claude ? 'The coach runs on your API key' : `The coach runs on your API key: ${model ? cap(model) : 'default model'}, ${effort || 'default'} effort`} items={[
      ...[false, true].map((key) => ({ label: key ? 'API key' : 'My plan', icon: key === on ? Check : undefined, note: 'runs on', disabled: busy, onSelect: () => use(key) })),
      ...(!on || !claude ? [] : [...['', ...CLAUDE_MODELS].map((m) => ({ label: m ? cap(m) : 'Default model', icon: m === model ? Check : undefined, note: 'model', disabled: busy, onSelect: () => pick(m, effort) })),
      ...['', ...EFFORTS].map((e) => ({ label: e ? cap(e) : 'Default effort', icon: e === effort ? Check : undefined, note: 'effort', disabled: busy, onSelect: () => pick(model, e) }))]),
    ]} />
  );
}

/** What the busy coach is doing, from the last thing asked of it. Typing into the terminal yourself shows "Working". */
const VERB: Record<string, string> = { review: 'Reviewing', new: 'Writing a problem', hint: 'Writing a hint', visual: 'Drawing', resume: 'Resuming', restart: 'Starting' };

/** [mark, word]: off = red ring, ask = a question only its terminal shows, busy = loader glyph, idle = dot. */
function stateOf(s: Status, last: string): ['off' | 'ask' | 'busy' | 'idle', string] {
  if (!s.available || !s.running) return ['off', 'Unavailable'];
  if (!s.ready) return s.asks ? ['ask', 'Needs you'] : ['busy', 'Starting'];
  return s.busy ? ['busy', VERB[last] ?? 'Working'] : ['idle', 'Idle'];
}
const Mark = ({ state }: { state: string }) =>
  state === 'busy' ? <Loader className="spin" aria-hidden="true" /> : state === 'ask' ? <CircleAlert aria-hidden="true" /> : <i className={`dot${state === 'off' ? ' dot-off' : ''}`} aria-hidden="true" />;

/** Mastery bin of a topic, as in the dashboard: never practised = hatch, then 0 / 1-19 / ... / 80-100. */
const bin = (t: TopicRow) => (!t.practised ? 'is-never' : t.mastery === 0 ? 'h0' : `h${Math.min(5, Math.floor(t.mastery / 20) + 1)}`);

/** The one New problem flow: coach's choice, or a topic (weakest practised first) and a level. */
function NewProblem({ boot, off, close, ask }: { boot: Boot; off: boolean; close(): void; ask(body: object): void }) {
  const [pick, setPick] = useState(false);
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState(0);
  const [all, setAll] = useState(false);
  const [stats, setStats] = useState<TopicRow[] | null>(null);
  useEffect(() => { api<{ topics: TopicRow[] }>('GET', 'stats').then((s) => setStats(s.topics), () => setStats([])); }, []);
  const order = boot.taxonomy.topicGroups.flatMap((g) => g.topics);
  const row = (t: string) => stats?.find((s) => s.topic === t) ?? { topic: t, mastery: 0, practised: false };
  const weakest = (stats ?? []).filter((t) => t.practised).sort((a, b) => a.mastery - b.mastery).slice(0, 5).map((t) => t.topic);
  const withProblems = order.filter((t) => boot.problems.some((p) => p.topic === t));
  const shown = all ? order : weakest.length ? weakest : withProblems.length ? withProblems : order.slice(0, 5);
  const choose = (t: string) => { setPick(true); setTopic(t); };
  return (
    <form className="newp" onSubmit={(e) => { e.preventDefault(); ask({ topic: pick ? topic : undefined, level: level || undefined }); close(); }}>
      <div className="popover-head"><Plus aria-hidden="true" /><b>New problem</b></div>
      <div className="seg seg-wide" role="group" aria-label="Who picks the topic">
        <button type="button" className={pick ? '' : 'is-on'} aria-pressed={!pick} autoFocus={!pick} onClick={() => setPick(false)}>Coach's choice</button>
        <button type="button" className={pick ? 'is-on' : ''} aria-pressed={pick} onClick={() => { setPick(true); if (!topic) setTopic(shown[0] ?? ''); }}>I'll pick</button>
      </div>
      {pick && (
        <div className="field-row">
          <span className="field-label">Topic</span>
          <div className="pick" role="group" aria-label="Topic">
            {shown.map((t) => {
              const r = row(t);
              return (
                <button key={t} type="button" className={`chip chip-pick${t === topic ? ' is-on' : ''}`} aria-pressed={t === topic} onClick={() => choose(t)}
                  data-tip={r.practised ? `${topicName(t)} · mastery ${r.mastery} of 100` : `${topicName(t)} · never practised`}>
                  <i className={`cell cell-mini ${bin(r)}`} aria-hidden="true">{r.practised ? r.mastery : ''}</i>{topicName(t)}
                </button>
              );
            })}
            {!all && <button type="button" className="chip chip-pick" onClick={() => setAll(true)}>All {order.length}</button>}
          </div>
          <span className="field-hint">{all ? 'in taxonomy order' : weakest.length ? 'weakest first' : 'topics with problems'} · the number is mastery</span>
        </div>
      )}
      <div className="field-row">
        <span className="field-label">Level</span>
        <div className="seg" role="group" aria-label="Level">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className={`num${n === level ? ' is-on' : ''}`} aria-pressed={n === level} onClick={() => setLevel(n)}>{n || 'Auto'}</button>
          ))}
        </div>
      </div>
      <div className="popover-foot">
        <Button variant="ghost" onClick={close}>Cancel<Keys combo="Esc" /></Button>
        <Button type="submit" variant="primary" icon={Send} disabled={off || (pick && !topic)}>Ask the coach<Keys combo="Enter" /></Button>
      </div>
    </form>
  );
}

/** One terminal: the coach's pty (no tab) or a Claude tab's. All of them share one cell and stay mounted, so a switch keeps
 *  each screen and scroll. The ones behind are invisible, not display:none: xterm measures nothing in a box with no size,
 *  and this way every tab keeps the pane's size. */
function Term({ tab, open, shown, onTerm }: { tab?: string; open: boolean; shown: boolean; onTerm(id: string, t: Terminal | null): void }) {
  const host = useRef<HTMLDivElement>(null);
  const fit = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);

  // Fit the terminal to its host and tell the pty, once the size has stopped changing. Claude Code repaints its screen
  // on every resize and never re-wraps what has scrolled off (measured 2026-11-22): a resize per pixel of a drag, or
  // one at a width the window only passes through at launch, leaves wrongly wrapped text and fragments in the chat.
  const sent = useRef('');
  const settle = useRef(0);
  const refit = () => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      const el = host.current;
      if (!el || !fit.current || !termRef.current || el.clientWidth < 50 || el.clientHeight < 50) return; // collapsed
      fit.current.fit();
      const size = `${termRef.current.cols}x${termRef.current.rows}`;
      if (size === sent.current) return;
      sent.current = size;
      send({ t: 'resize', tab, cols: termRef.current.cols, rows: termRef.current.rows });
    }, sent.current ? 150 : 500); // the first size starts the coach (the server waits for it): let a window that is still being maximised settle
  };

  useEffect(() => {
    let term: Terminal | null = null;
    let cleanup = () => {};
    let gone = false;
    // measure the terminal's cells with the real font, not a fallback that is swapped later
    const mono = token('--mono');
    document.fonts.load(`${token('--term-fs')} ${mono}`).catch(() => {}).then(() => {
      if (gone) return;
      term = new Terminal({
        fontSize: parseFloat(token('--term-fs')) || 12.5,
        lineHeight: 1.15, // about 19px rows at 12.5px, as the design draws the terminal (xterm multiplies the cell height, not the font size)
        fontFamily: mono, // no ligature addon: <= and == paint as typed
        cursorBlink: true,
        scrollback: 5000,
        theme: { background: token('--term-bg'), foreground: token('--term-ink'), cursor: token('--term-ink'), selectionBackground: token('--line-strong') },
      });
      const f = new FitAddon();
      term.loadAddon(f);
      term.open(host.current!);
      termRef.current = term;
      fit.current = f;
      term.onData((d) => send({ t: 'input', tab, d }));
      const t = term;
      const off = onMessage((msg) => {
        if (msg.t === 'ws-open') {
          send({ t: 'attach', tab }); // reconnected: the server replays the screen
          sent.current = ''; // a new server does not know the size yet
          refit();
        } else if (msg.tab === tab) { // the coach's messages carry no tab
          if (msg.t === 'term') t.write(msg.d);
          else if (msg.t === 'term-reset') t.reset();
        }
      });
      send({ t: 'attach', tab });
      const ro = new ResizeObserver(() => refit());
      ro.observe(host.current!);
      refit();
      onTerm(tab ?? 'coach', t);
      cleanup = () => { off(); ro.disconnect(); window.clearTimeout(settle.current); sent.current = ''; onTerm(tab ?? 'coach', null); };
    });
    return () => {
      gone = true;
      cleanup();
      term?.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (open) requestAnimationFrame(refit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return <div className={`term-host${shown ? '' : ' is-behind'}`} aria-hidden={!shown || undefined} ref={host} data-tab={tab ?? 'coach'} />;
}

/** Drag a tab to its place, as in a browser: it follows the pointer, the others make room, and `drop` gets its old and new
 *  place. A press that does not move stays a click. Done on the elements, so nothing in the dock renders until the drop. */
function dragTab(e: React.PointerEvent<HTMLElement>, drop: (from: number, to: number) => void) {
  if (e.button !== 0) return;
  const el = e.currentTarget, all = [...el.parentElement!.children] as HTMLElement[], from = all.indexOf(el);
  const box = all.map((t) => ({ left: t.offsetLeft, right: t.offsetLeft + t.offsetWidth }));
  const me = box[from], gap = all.length > 1 ? box[1].left - box[0].right : 0, x0 = e.clientX;
  const place = (t: HTMLElement, dx: number) => { t.style.transform = dx ? `translateX(${dx}px)` : ''; };
  let to = from, dx = 0, on = false;
  const move = (m: PointerEvent) => {
    if (!on && Math.abs(m.clientX - x0) < 5) return;
    if (!on) { on = true; el.setPointerCapture(m.pointerId); el.classList.add('is-moving'); }
    dx = Math.max(box[0].left - me.left, Math.min(box[all.length - 1].right - me.right, m.clientX - x0));
    const mid = (me.left + me.right) / 2 + dx;
    to = box.filter((b, k) => k !== from && (b.left + b.right) / 2 < mid).length;
    all.forEach((t, k) => place(t, k === from ? dx : (k > from && k <= to ? -1 : k < from && k >= to ? 1 : 0) * (me.right - me.left + gap)));
  };
  const end = (u: PointerEvent) => {
    for (const [type, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) removeEventListener(type, f);
    if (!on) return;
    el.classList.remove('is-moving');
    all.forEach((t) => place(t, 0));
    if (u.type === 'pointerup' && to !== from) drop(from, to);
    requestAnimationFrame(() => el.animate([{ transform: `translateX(${me.left + dx - el.offsetLeft}px)` }, { transform: 'none' }], { duration: 120, easing: 'ease-out' })); // from under the pointer into its place
  };
  for (const [type, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) addEventListener(type, f);
}

const BESIDE_MIN = 2200; // px of window width from which the chat and a second panel both fit

export function CoachDock({ ref, boot, problem, side, open, full, width, reviews, onToggle, onFull, onResize, onResizeTo, onResizeEnd, onReviews, onCoaches }: {
  ref?: React.Ref<DockHandle>; boot: Boot; problem: string | null; side: Side; open: boolean; full: boolean; width: number | null; reviews: boolean;
  onToggle(): void; onFull(): void; onResize(delta: number): void; onResizeTo(x: number): void; onResizeEnd(): void; onReviews(on: boolean): void; onCoaches(): void;
}) {
  const aside = useRef<HTMLElement>(null);
  const firstOpen = useRef(true);
  const terms = useRef(new Map<string, Terminal>()); // by tab id; the coach's is 'coach'
  const want = useRef(''); // the tab whose terminal takes the keyboard once it exists and shows
  const [status, setStatus] = useState<Status>(boot.coach);
  const [last, setLast] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [tabs, setTabs] = useState<TabInfo[]>(boot.tabs);
  const [active, setActive] = useStored('dock.tab', 'coach', (v) => typeof v === 'string');
  const current = active === 'advice' || active === 'visuals' || tabs.some((t) => t.id === active) ? active : 'coach';
  // The tabs stand in his order (owner, 2026-12-16: "the user can move the tabs according to their needs"): dragged, or
  // Ctrl+Shift+PgUp / PgDn for the open one, as in a browser. A new Claude tab joins at the end.
  const [order, setOrder] = useStored<string[]>('dock.order', [], isStringList);
  const here = ['coach', 'advice', 'visuals', ...tabs.map((t) => t.id)];
  const all = [...order.filter((id) => here.includes(id)), ...here.filter((id) => !order.includes(id))];
  const moveTab = (from: number, to: number) => { const next = [...all]; next.splice(to, 0, ...next.splice(from, 1)); setOrder(next); };
  // The coach is a chat or its own terminal (owner, 2026-12-15): two views of one conversation. The terminal stays mounted
  // behind the chat, so the program under it always has a screen of the pane's size.
  const [view, setView] = useStored<'chat' | 'term'>('coach.view', 'chat', (v) => v === 'chat' || v === 'term');
  const [chatOk, setChatOk] = useState(true); // false: this agent's conversations cannot be read, its terminal is all there is
  const coachView = chatOk ? view : 'term';
  // The whole window (owner, 2026-12-15: "full screen chat ui is not good"): the chat keeps its reading column and the
  // drawings or the advice stand beside it. Only on a big screen (owner, 2026-12-18: "only valid if the monitor is big
  // otherwise it's becoming messy ... in the small screen it's only chat or only advice tab"): his 2560 monitor has both,
  // his 1920 laptop one thing at a time, as in the dock.
  const beside = open && full && innerWidth >= BESIDE_MIN && current === 'coach' && coachView === 'chat' && !!status.available && !!status.running;
  const [besideTab, setBesideTab] = useStored<'visuals' | 'advice'>('coach.beside', 'visuals', (v) => v === 'visuals' || v === 'advice');
  const adviceShown = current === 'advice' || (beside && besideTab === 'advice');
  const visualsShown = current === 'visuals' || (beside && besideTab === 'visuals');
  const chat = useRef<ChatHandle>(null);
  /** Give the keyboard to what a tab shows: the chat box, or the tab's terminal. */
  const focusTab = (id: string) => (id === 'coach' && coachView === 'chat' ? chat.current?.focus() : terms.current.get(id)?.focus());
  const viewed = useRef(coachView);
  useEffect(() => { // he switched the view: the keyboard goes with it
    if (viewed.current === coachView) return;
    viewed.current = coachView;
    if (open && current === 'coach') focusTab('coach');
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // The chat box keeps the keyboard (owner, 2026-12-18: "always keep the cursor there ... it should be always be ready"):
  // while the chat shows, a click or a scroll-bar drag anywhere in the dock gives it back, and so does a letter typed while
  // nothing has the keyboard. Not while he selects text to copy, not in a field of the dock's own, not after a click in the
  // page (his code), and never from a control reached with Tab.
  const chatOn = useRef(false);
  chatOn.current = open && current === 'coach' && coachView === 'chat';
  const fullNow = useRef(full);
  fullNow.current = full;
  useEffect(() => { if (full && chatOn.current) focusTab('coach'); }, [full]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const FIELDS = 'input, textarea, select, [contenteditable]';
    let inDock = true; // where the pointer was pressed last
    const free = () => chatOn.current && !document.querySelector('dialog[open], .popover');
    const down = (e: PointerEvent) => { inDock = !!aside.current?.contains(e.target as Node); };
    const up = (e: PointerEvent) => {
      if (!aside.current?.contains(e.target as Node)) return;
      requestAnimationFrame(() => { // after the click did its work: a tab it opened, a popover, a field
        if (free() && !document.activeElement?.matches(FIELDS) && getSelection()?.isCollapsed !== false) chat.current?.focus();
      });
    };
    const key = (e: KeyboardEvent) => { // focus moves before the letter is typed, so the letter lands in the box
      if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.defaultPrevented || !free()) return;
      const a = document.activeElement;
      if (!a || a === document.body ? !(inDock || fullNow.current) : !aside.current?.contains(a) || !!a.closest(`button, a, summary, [tabindex="0"], ${FIELDS}`)) return;
      chat.current?.focus();
    };
    addEventListener('pointerdown', down, true);
    addEventListener('pointerup', up, true);
    addEventListener('keydown', key);
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('pointerup', up, true); removeEventListener('keydown', key); };
  }, []);
  // Advice (2026-12-08): "New" while a card has changed since he last had the tab open
  const [adviceLatest, setAdviceLatest] = useState<string | null>(null);
  const [adviceSeen, setAdviceSeen] = useStored('advice.seen', 0, (v) => typeof v === 'number');
  const adviceNew = !!adviceLatest && Date.parse(adviceLatest) > adviceSeen && !(open && adviceShown);
  useEffect(() => {
    if (open && adviceShown && adviceLatest) setAdviceSeen(Date.parse(adviceLatest));
  }, [open, adviceShown, adviceLatest]); // eslint-disable-line react-hooks/exhaustive-deps
  const adviceTip = adviceNew ? 'Advice: something new for you' : 'Advice: better ways and tricks for your problems';
  // Visuals (2026-12-12): "New" while the coach has drawn since he last had the tab open, and a toast with the way there
  const [visualsLatest, setVisualsLatest] = useState<VisualCard | null>(null);
  const [visualsSeen, setVisualsSeen] = useStored('visuals.seen', 0, (v) => typeof v === 'number');
  const visualsAt = visualsLatest ? Date.parse(visualsLatest.updated) : 0;
  const visualsNew = visualsAt > visualsSeen && !(open && visualsShown);
  useEffect(() => {
    if (open && visualsShown && visualsAt) setVisualsSeen(visualsAt);
  }, [open, visualsShown, visualsAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const visualsTip = visualsNew ? 'Visuals: the coach drew something' : 'Visuals: what the coach drew for you';
  const show = useRef((_id: string) => {}); // from a toast, clicked later: the tab is shown whatever the dock is doing by then
  show.current = (id) => (open ? pick(id) : openOn(id));
  const visualsTold = useRef<number | null>(null); // the newest drawing's time at the last load; null before the first: what is there at launch is not news
  const onVisual = (card: VisualCard | null) => {
    const at = card ? Date.parse(card.updated) : 0;
    if (card && visualsTold.current !== null && at > visualsTold.current && !(open && (current === 'visuals' || (current === 'coach' && coachView === 'chat')))) { // the chat shows the drawing itself
      toast({ tone: 'info', message: <>The coach drew <b>{card.title}</b></>, action: { label: 'Show', run: () => show.current('visuals') } });
    }
    if (card && beside && visualsTold.current !== null && at > visualsTold.current) setBesideTab('visuals');
    visualsTold.current = Math.max(visualsTold.current ?? 0, at); // a removed drawing that Undo brings back is not news
    setVisualsLatest(card);
  };
  useEffect(() => { // a button inside a drawing sent the coach a question: show the coach, or say where the answer will be
    const asked = () => (open ? pick('coach') : toast({ tone: 'info', message: 'Asked the coach', action: { label: 'Show', run: () => show.current('coach') } }));
    addEventListener('gym-asked-coach', asked);
    return () => removeEventListener('gym-asked-coach', asked);
  });

  // status is wanted while the terminal is still being set up, and in the collapsed rail
  useEffect(() => onMessage((msg) => {
    if (msg.t === 'coach') setStatus(msg);
    else if (msg.t === 'tabs') setTabs(msg.list);
  }), []);
  useEffect(() => { if (!status.busy && status.ready) setLast(''); }, [status.busy, status.ready]);

  /** Show a tab and give its terminal the keyboard (at once, or when a new tab's terminal exists). */
  const pick = (id: string) => {
    if (beside && (id === 'advice' || id === 'visuals')) return setBesideTab(id); // it stands beside the chat: the chat stays
    if (id === current) return void focusTab(id);
    want.current = id;
    setActive(id);
  };
  /** A card named in the chat: shown beside it, or in its own tab, open and in sight. */
  const showCard = (id: 'advice' | 'visuals', key: string) => {
    pick(id);
    requestAnimationFrame(() => {
      const card = aside.current?.querySelector(`#${id}-panel [data-key="${CSS.escape(key)}"]`);
      if (card instanceof HTMLDetailsElement) card.open = true;
      card?.scrollIntoView({ block: 'start' });
    });
  };
  /** From the collapsed rail: open the dock on that tab. */
  const openOn = (id: string) => {
    pick(id);
    onToggle();
  };
  const onTerm = (id: string, t: Terminal | null) => {
    if (!t) return void terms.current.delete(id);
    terms.current.set(id, t);
    if (want.current === id && !(id === 'coach' && coachView === 'chat')) { want.current = ''; t.focus(); }
  };
  useEffect(() => {
    const t = terms.current.get(current);
    if (want.current === current && (t || (current === 'coach' && coachView === 'chat'))) { want.current = ''; focusTab(current); }
    // a narrow dock scrolls the tab strip: keep the open tab in sight
    aside.current?.querySelector('.dock-ctab.is-on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, tabs.length, order]);
  // Ctrl+Tab and Ctrl+Shift+Tab move through the tabs, Ctrl+1..8 picks one, Ctrl+9 the last, as in a browser; Ctrl+T opens a Claude tab, Ctrl+W closes the open
  // one. A collapsed dock opens first, except for Ctrl+W: it never closes a tab he cannot see.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]')) return;
      // shortcut: takes Ctrl+T and Ctrl+W from the terminals too (Claude Code's task list toggle, delete word), pick other keys if he misses them
      const isNew = e.key.toLowerCase() === 't' && !e.shiftKey;
      const isClose = e.key.toLowerCase() === 'w' && !e.shiftKey;
      const n = !e.shiftKey && /^Digit[1-9]$/.test(e.code) ? Number(e.code.slice(5)) : 0; // Ctrl+1..8 the nth tab, Ctrl+9 the last
      const step = e.shiftKey ? ({ PageUp: -1, PageDown: 1 } as Record<string, number>)[e.key] ?? 0 : 0; // moves the open tab
      if (e.key !== 'Tab' && !isNew && !isClose && !n && !step) return;
      e.preventDefault(); // for Ctrl+W also: the app window must not close on it (closing stops the server)
      e.stopPropagation();
      if (isClose) {
        if (!open || e.repeat) return;
        if (tabs.some((t) => t.id === current)) closeTab(current);
        else toast({ message: 'Ctrl+W closes Claude tabs only: the coach, Advice and Visuals stay' });
        return;
      }
      if (step) {
        const from = all.indexOf(current), to = from + step;
        if (open && to >= 0 && to < all.length) moveTab(from, to);
        return;
      }
      if (!open) onToggle();
      if (isNew) {
        if (e.repeat || !status.available) return;
        if (tabs.length >= MAX_TABS) toast({ message: `At most ${MAX_TABS} Claude tabs: close one first` });
        else newTab();
        return;
      }
      if (n) {
        const id = n === 9 ? all[all.length - 1] : all[n - 1];
        if (id) pick(id);
        return;
      }
      const ring = beside ? all.filter((id) => id !== 'advice' && id !== 'visuals') : all; // those two are in sight already
      pick(ring[(ring.indexOf(current) + (e.shiftKey ? -1 : 1) + ring.length) % ring.length]);
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    if (firstOpen.current) { firstOpen.current = false; return; } // launch: leave focus alone
    // the control that had focus just went away: move focus to its counterpart (not when Ctrl+J came from the editor)
    const a = document.activeElement;
    if (a && a !== document.body && !aside.current?.contains(a)) return;
    if (!open) aside.current?.querySelector<HTMLElement>('.dock-tab')?.focus();
    else if (terms.current.get(current) || (current === 'coach' && coachView === 'chat')) focusTab(current);
    else aside.current?.querySelector<HTMLElement>(current === 'advice' ? '.advice' : current === 'visuals' ? '.visuals' : '[data-action="dock-collapse"]')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const failed = (e: Error) => { toast({ tone: 'error', message: `Coach: ${e.message}` }); };
  const newTab = () => {
    const t = terms.current.get('coach'); // a new tab starts at the size the pane already has
    api<TabInfo>('POST', 'tabs', t ? { cols: t.cols, rows: t.rows } : {}).then((tab) => pick(tab.id), failed);
  };
  const closeTab = (id: string) => {
    const chats = all.filter((x) => x !== 'advice' && x !== 'visuals');
    const i = chats.indexOf(id);
    api('POST', `tabs/${id}/close`).then(() => { if (current === id) pick(chats[i + 1] ?? chats[i - 1]); }, failed);
  };
  // every coach action brings the coach's tab forward
  const ask = (kind: string, body: object = {}) => { setLast(kind); setActive('coach'); return api<Status>('POST', `coach/${kind}`, body).then(setStatus, failed); };
  const restart = async () => {
    if (await confirmDialog({ title: 'Restart the coach?', body: 'This starts a fresh coach session. Resume brings the last conversation back.', confirmLabel: 'Restart', icon: RotateCw })) void ask('restart');
  };
  useImperativeHandle(ref, () => ({ hint: () => void ask('hint'), newProblem: () => setNewOpen(true) }));

  const [state, word] = stateOf(status, last);
  const left = side === 'left';
  const queued = status.pending?.length ? ` · queued: ${status.pending.join(', ')}` : '';
  const newPanel = (close: () => void) => <NewProblem boot={boot} off={!status.available} close={close} ask={(body) => void ask('new', body)} />;
  const newProps = { label: 'New problem', icon: Plus, tipKbd: SHORTCUTS.newProblem, panelLabel: 'New problem', open: newOpen, onOpenChange: setNewOpen };

  return (
    <aside ref={aside} className={`dock ${open ? 'is-open' : 'is-collapsed'}`} aria-label="Coach" data-state={state}
      style={open && width && !full ? { width } : undefined}>
      {open && <Divider label="Resize the coach" onDrag={(d) => onResize(left ? d : -d)} onDragTo={onResizeTo} onDragEnd={onResizeEnd} />}
      <div className={`dock-panel${beside ? ' has-beside' : ''}`} hidden={!open}>
        <header className="dock-head">
          <div className="dock-tabs" role="tablist" aria-label="Coach and Claude tabs" onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY; }}>
            {all.map((id, i) => {
              const claude = tabs.find((t) => t.id === id);
              const aside = beside && besideTab === id; // it stands beside the chat: its tab is lit as the coach's is
              const chip = { className: `dock-ctab${current === id || aside ? ' is-on' : ''}`, onPointerDown: (e: React.PointerEvent<HTMLElement>) => dragTab(e, moveTab) };
              const tab = { type: 'button' as const, role: 'tab', 'aria-selected': current === id, 'aria-expanded': aside || undefined, 'data-kbd': `Ctrl+${i + 1}`, onClick: () => pick(id) };
              if (claude) return (
                <span key={id} {...chip}>
                  <button {...tab} data-tab={id} data-tip={claude.live ? 'Claude Code on the app' : 'Claude Code ended: press Enter in it to open the chat again'}>{claude.title}</button>
                  <button type="button" className="dock-ctab-x" data-action="tab-close" aria-label={`Close ${claude.title}`} data-tip={`Close ${claude.title}`} data-kbd={SHORTCUTS.closeTab} onClick={() => closeTab(id)}><X aria-hidden="true" /></button>
                </span>
              );
              if (id === 'coach') return (
                <span key={id} {...chip}>
                  <button {...tab} aria-label="Coach" data-action="tab-coach" data-tip="The coach">
                    <BotMessageSquare aria-hidden="true" /><span className="dock-ctab-word">Coach</span>
                  </button>
                  <span className={`pill pill-${state}`} role="status" aria-label={`${word}${queued}`}><Mark state={state} /><span className="pill-word">{word}{queued}</span></span>
                </span>
              );
              const [name, Icon, fresh, tip] = id === 'advice' ? ['Advice', Sparkles, adviceNew, adviceTip] as const : ['Visuals', Shapes, visualsNew, visualsTip] as const;
              return (
                <span key={id} {...chip}>
                  <button {...tab} aria-controls={`${id}-panel`} aria-label={fresh ? `${name}, new` : name} data-action={`tab-${id}`} data-tip={tip}>
                    <Icon aria-hidden="true" /><span className="dock-ctab-word">{name}</span>{fresh && <Chip className="advice-new">New</Chip>}
                  </button>
                </span>
              );
            })}
          </div>
          <IconButton icon={Plus} label={tabs.length >= MAX_TABS ? `At most ${MAX_TABS} Claude tabs` : 'New Claude tab: Claude Code on the app'} kbd={SHORTCUTS.newTab} data-action="tab-new"
            disabled={!status.available || tabs.length >= MAX_TABS} onClick={newTab} />
          <span className="dock-head-actions">
            <IconButton icon={History} label="Resume the last conversation" data-action="coach-resume" disabled={!status.available} onClick={() => void ask('resume')} />
            <IconButton icon={RotateCw} label="Restart the coach" data-action="coach-restart" disabled={!status.available} onClick={() => void restart()} />
            <IconButton icon={full ? Minimize2 : Maximize2} label={full ? 'Back to the split view' : 'Give the coach the whole window'} data-action="dock-full" aria-pressed={full} onClick={onFull} />
            <IconButton icon={left ? PanelLeftClose : PanelRightClose} label="Collapse" kbd={SHORTCUTS.dock} data-action="dock-collapse" onClick={onToggle} />
          </span>
        </header>
        <div className="dock-actions">
          <Button icon={Lightbulb} tip="Next hint for what you are working on: the open problem, or what you are discussing with the coach" tipKbd={SHORTCUTS.hint} disabled={!status.available} onClick={() => void ask('hint')}>Hint</Button>
          <Button icon={ScanSearch} tip="Review my last submission" disabled={!status.available} onClick={() => void ask('review')}>Review</Button>
          {open && <Popover {...newProps} align="end" tip="New problem">{newPanel}</Popover>}
        </div>
        {current !== 'coach' ? null : !status.available ? (
          <div className="dock-off">
            <BlockError icon={Unplug} title="The coach is unavailable" detail={status.reason}
              action={<Button size="sm" onClick={() => void ask('external')}>Open in a terminal</Button>} />
          </div>
        ) : !status.running && (
          <div className="dock-off">
            <BlockError icon={Unplug} title="The coach is not running" detail="Claude Code did not start."
              action={<Button size="sm" icon={RotateCw} onClick={() => void ask('restart')}>Restart</Button>} />
          </div>
        )}
        <div className="term-stack">
          {status.available && (
            <>
              <Term open={open} shown={current === 'coach' && coachView === 'term'} onTerm={onTerm} />
              {tabs.map((t) => <Term key={t.id} tab={t.id} open={open} shown={current === t.id} onTerm={onTerm} />)}
            </>
          )}
          <Chat ref={chat} shown={current === 'coach' && coachView === 'chat'} status={status} onTerminal={() => setView('term')} onCoaches={onCoaches} beside={beside} onCard={showCard} onSupport={setChatOk} />
          <Advice shown={adviceShown} beside={beside} problem={problem} onLatest={setAdviceLatest} onCoach={() => pick('coach')} />
          <Visuals shown={visualsShown} beside={beside} problem={problem} onLatest={onVisual} off={!status.available} onDraw={(what) => void ask('visual', { text: what })} />
        </div>
        <footer className="dock-foot">
          <Switch checked={reviews} onChange={onReviews} tip="The coach reviews every submission">Auto-review</Switch>
          {current === 'coach' && status.keyed && <CoachModel {...status.keyed} busy={status.busy} />}
          {current === 'coach' && status.available && (
            <div className="seg dock-view" role="group" aria-label="How the coach is shown">
              <button type="button" className={coachView === 'chat' ? 'is-on' : ''} aria-pressed={coachView === 'chat'} disabled={!chatOk} data-action="coach-view-chat"
                data-tip={chatOk ? 'Talk to the coach in a chat' : 'The chat can follow Claude Code, Codex and Gemini CLI: this agent talks in its terminal'} onClick={() => setView('chat')}>
                <MessageSquare aria-hidden="true" />Chat
              </button>
              <button type="button" className={coachView === 'term' ? 'is-on' : ''} aria-pressed={coachView === 'term'} data-action="coach-view-term"
                data-tip="The same conversation in the coach's own terminal" onClick={() => setView('term')}>
                <SquareTerminal aria-hidden="true" />Terminal
              </button>
            </div>
          )}
        </footer>
      </div>
      {!open && (
        <>
          <IconButton icon={left ? PanelLeftOpen : PanelRightOpen} label="Open the coach" kbd={SHORTCUTS.dock} data-action="dock-open" onClick={onToggle} />
          {all.map((id, i) => {
            const claude = tabs.find((t) => t.id === id);
            const tab = { type: 'button' as const, className: `dock-tab${current === id ? ' is-on' : ''}`, 'data-kbd': id === 'coach' ? SHORTCUTS.dock : `Ctrl+${i + 1}`, onClick: () => openOn(id) };
            if (claude) return <button key={id} {...tab} data-tab={id} data-tip={`${claude.title} · open`} aria-label={`${claude.title}: open`}><span>{claude.title}</span></button>;
            if (id === 'coach') return <button key={id} {...tab} data-tip={`Coach · ${word}${queued} · open`} aria-label={`Coach, ${word}: open`}><Mark state={state} /><span>Coach</span></button>;
            const [name, Icon, fresh, tip] = id === 'advice' ? ['Advice', Sparkles, adviceNew, adviceTip] as const : ['Visuals', Shapes, visualsNew, visualsTip] as const;
            return (
              <button key={id} {...tab} data-action={`rail-${id}`} data-tip={`${tip} · open`} aria-label={`${name}${fresh ? ', something new' : ''}: open`}>
                <Icon aria-hidden="true" /><span>{name}{fresh && <> · <b className="advice-rail-new">new</b></>}</span>
              </button>
            );
          })}
          <IconButton icon={Plus} label={tabs.length >= MAX_TABS ? `At most ${MAX_TABS} Claude tabs` : 'New Claude tab: Claude Code on the app'} data-action="rail-tab-new"
            disabled={!status.available || tabs.length >= MAX_TABS} onClick={() => { onToggle(); newTab(); }} />
          <span className="dock-rail-sep" />
          <IconButton icon={Lightbulb} label="Hint" kbd={SHORTCUTS.hint} disabled={!status.available} onClick={() => void ask('hint')} />
          <IconButton icon={ScanSearch} label="Review my last submission" disabled={!status.available} onClick={() => void ask('review')} />
          <Popover {...newProps} iconOnly>{newPanel}</Popover>
        </>
      )}
    </aside>
  );
}
