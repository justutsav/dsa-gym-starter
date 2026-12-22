// The frame: navigation rail, top bar (view title, view chips and actions, the timer), the five views, and the global coach dock.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, onMessage } from './api';
import { Code } from './pages/code/Code';
import { Dashboard } from './pages/dashboard/Dashboard';
import { type ContestData, ContestBar, Contests } from './pages/contests/Contests';
import { Learnings } from './pages/learnings/Learnings';
import { Notes } from './pages/notes/Notes';
import { Practice } from './pages/practice/Practice';
import { Problems } from './pages/problems/Problems';
import { Weekly, weeklyLeft } from './pages/weekly/Weekly';
import { CoachDock, type DockHandle } from './shell/CoachDock';
import { MARK } from './shell/Mark';
import { SettingsBody } from './shell/Settings';
import { SetupForm, SetupGate, type SetupInfo } from './shell/Setup';
import { clamp, DOCK, dockAt, dockMax, isSide, isSize, resetLayout, type Side, usePane } from './shell/layout';
import { SHORTCUTS, useShortcuts } from './shell/shortcuts';
import { splashLoaded } from './shell/splash';
import { ViewBoundary } from './shell/ViewBoundary';
import { UpdateCard } from './shell/UpdateCard';
import { HeaderSlots } from './shell/ViewHeader';
import { Chip, clock, dayTime, DialogHost, Level, openDialog, ProblemRefs, toast, ToastHost, TooltipHost, topicName } from './ui';
import { ArrowRight, CalendarCheck, Dumbbell, Grid3x3, LayoutPanelLeft, ListChecks, Network, NotebookPen, Puzzle, Route, Settings2, SquareCode, Timer as TimerIcon, Trophy, UserRound } from './ui/icons';
import type { PlanView } from '../../shared/plan';
import type { WeekView } from '../../shared/week';
import type { WeeklyCode } from '../../shared/weekly';
import { useNow } from './util';

export interface ProblemRow {
  id: string; title: string; topic: string; topics: string[]; level: number; status: string; verdict: string | null;
  score: number | null; wrong: number; submissions: number; hints: number; reveals: number; firstAcTs: string | null;
  timeToAcSec: number | null; firstActivity: string | null; lastActivity: string | null; why: string;
  source: { platform: string; num: string; difficulty: string; url: string } | null;
  origin: { site: string; url: string; group: string } | null; // sent by the Competitive Companion extension: samples only, never scored
  set: string | null; // a weekly set's key: listed under Weekly, never in Problems
  bug: boolean; // a fix-the-bug problem: he starts from code with one planted bug
}
export interface Boot {
  problems: ProblemRow[];
  state: { currentProblem: string | null; shownAt?: string };
  plan: PlanView | null; // the coach's newest decision (shared/plan.ts): Problems, the Dashboard, the clock and Next follow it
  taxonomy: { topicGroups: { group: string; topics: string[] }[]; mistakeTags: { tag: string; meaning: string }[] };
  settings: { coachReviews: boolean; weeklySet: boolean; scoring: any };
  week: WeekView | null; // the coach's seven days, the trail on top of Weekly (shared/week.ts)
  weekly: { key: string; code: WeeklyCode; asked: string | null; auto: boolean }; // this week's set (server/weekly.ts)
  setupDone: boolean;
  coach: { available: boolean; busy: boolean; reason?: string };
  tabs: { id: string; title: string; live: boolean }[];
}

export const VIEWS = [
  { id: 'dashboard', label: 'Dashboard', icon: Grid3x3 },
  { id: 'practice', label: 'Practice', icon: Dumbbell },
  { id: 'problems', label: 'Problems', icon: ListChecks },
  { id: 'notes', label: 'Notes', icon: Network },
  { id: 'learnings', label: 'Learnings', icon: NotebookPen },
  { id: 'contests', label: 'Contests', icon: Trophy },
  { id: 'weekly', label: 'Weekly', icon: CalendarCheck },
  { id: 'code', label: 'Code', icon: SquareCode },
] as const;
export type View = (typeof VIEWS)[number]['id'];
const viewFromHash = (): View => VIEWS.find((v) => location.hash === `#/${v.id}`)?.id ?? 'practice';

/** One chip, one place, always last in the top bar. On Practice: the counter since the problem was first opened.
 *  Elsewhere: the open problem's name, a link back to Practice, with the counter while under 24 h. Nothing open: a dashed slot.
 *  Over 24 h, Practice too drops the counter and says how many days ago it was opened.
 *  `next`: the plan's problem, when it is another one. It takes the chip once the open problem is done or a day old. */
function Timer({ onPractice, title, openedAt, done, next, onNext }: { onPractice: boolean; title: string | null; openedAt: string | null; done: boolean; next: string | null; onNext(): void }) {
  const now = useNow(1000);
  if (next && (!title || !openedAt || done || now - Date.parse(openedAt) > 86400000)) {
    return <button type="button" className="timer" data-next onClick={onNext} data-tip={`Your plan: ${next} is next`}><ArrowRight aria-hidden="true" /><span className="timer-name">Now: {next}</span></button>;
  }
  if (!title || !openedAt) {
    return <div className="timer is-empty" data-tip="No problem open" role="img" aria-label="No problem open"><TimerIcon aria-hidden="true" /><span className="dash">–</span></div>;
  }
  const sec = Math.max(0, (now - Date.parse(openedAt)) / 1000);
  const days = Math.floor(sec / 86400);
  const tip = `${title} · opened ${dayTime(openedAt)}${days ? ` · ${days} d ago` : ''}`;
  const count = <span className="num">{clock(sec)}</span>;
  // over 24 h a counter is no use (a 493-hour count reads as broken): say when it was opened, as the other views do
  if (onPractice) return <div className="timer" data-tip={tip} role="timer" aria-label={`Time on ${title}`}><TimerIcon aria-hidden="true" />{days ? <span className="num">opened {days} d ago</span> : count}</div>;
  return <a className="timer" href="#/practice" data-tip={tip} aria-label={`${title}: back to Practice`}><TimerIcon aria-hidden="true" /><span className="timer-name">{title}</span>{!days && count}</a>;
}

export function App() {
  const [view, setView] = useState<View>(viewFromHash());
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<string | null>(null);
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [contests, setContests] = useState<ContestData | null>(null);
  useEffect(() => { api<ContestData>('GET', 'contests').then(setContests, () => {}); }, [dataVersion]); // the server reads the lists; `changed` says when
  const [dockOpen, setDockOpen] = useState(true); // session-only on purpose: the coach is open on every launch
  const [dockFull, setDockFull] = useState(false); // the coach has the whole window (the main view is closed); session-only too
  const [dockW, setDockW] = usePane<number | null>(DOCK.key, null, isSize); // null: the design's --dock-w
  const [side, setSide] = usePane<Side>('gym.dockSide', 'right', isSide); // remembered; Reset puts the dock back on the right
  // the dock's limit depends on the window's width: render again when the window is resized (maximised after launch, snapped to half the screen)
  const [, setWinW] = useState(innerWidth);
  useEffect(() => {
    const on = () => setWinW(innerWidth);
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  const dock = useRef<DockHandle>(null);
  const dragFrom = useRef<number | null | undefined>(undefined); // the dock's stored width when the drag in progress began
  const [slots, setSlots] = useState<Partial<Record<string, HTMLElement>>>({});  const visited = useRef(new Set<View>()).current;
  visited.add(view); // in render on purpose: idempotent, and the view mounts in the same render that shows it

  const refresh = useCallback(() => {
    api<Boot>('GET', 'boot').then(setBoot, (e) => setError(e.message));
  }, []);

  const go = useCallback((v: View) => {
    location.hash = `#/${v}`;
    setView(v);
    setDockFull(false); // going to a view needs the main view back
  }, []);
  const open = useCallback((id: string) => {
    setCurrent(id);
    go('practice');
  }, [go]);

  useEffect(() => {
    api<Boot>('GET', 'boot').then((b) => {
      splashLoaded(3);
      setBoot(b);
      // home screen: the problem he was on, else the first one not yet solved
      const known = b.problems.find((p) => p.id === b.state.currentProblem);
      // a plan made since that one came on screen wins, and so does one whose problem is not the solved one left open
      const planned = b.plan?.now && (!known || known.status === 'solved' || Date.parse(b.plan.ts) > Date.parse(b.state.shownAt ?? '1970')) ? b.plan.now : null;
      setCurrent(planned ?? (known ?? b.problems.find((p) => p.status !== 'solved' && !p.set) ?? b.problems[0])?.id ?? null);
    }, (e) => setError(e.message));
    const onHash = () => setView(viewFromHash());
    addEventListener('hashchange', onHash);
    const off = onMessage((msg) => {
      if (msg.t === 'changed' && !msg.what?.every((w: string) => w === 'advice' || w === 'visuals' || w === 'code')) { // the Advice and Visuals tabs load their own cards
        refresh();
        setDataVersion((v) => v + 1);
      }
      if (msg.t === 'changed' && msg.what?.includes('plan')) {
        api<Boot>('GET', 'boot').then((b) => {
          const p = b.problems.find((x) => x.id === b.plan?.now);
          if (p) toast({ tone: 'info', icon: Route, message: <>Plan updated. Now: <b>{p.title}</b></>, action: { label: 'Open', run: () => open(p.id) } });
        }, () => {});
      }
      if (msg.t === 'new-problem' && !msg.set) { // a weekly set's five items show on the rail, not as five toasts
        // topic and level come with the message since 2026-11-21; an older server sends neither
        toast({
          tone: 'info', icon: msg.from ? Puzzle : undefined, // a page of his browser sent it, not the coach
          message: msg.from ? <>{msg.again ? 'Samples updated' : `From ${msg.from}`} <b>{msg.title}</b></>
            : <>New from the coach <b>{msg.title}</b>{msg.topic && <> <Chip>{topicName(msg.topic)}</Chip></>}{msg.level && <> <Level n={msg.level} show="word" /></>}</>,
          action: { label: 'Open now', run: () => open(msg.id) },
        });
      }
      if (msg.t === 'ws-open') refresh();
    });
    return () => {
      removeEventListener('hashchange', onHash);
      off();
    };
  }, [refresh, open]);

  useEffect(() => { if (boot || error) splashLoaded(4); }, [boot, error]); // the launch splash waits for the first full frame, or for "Cannot reach the DSA Gym server"

  const setReviews = (on: boolean) => api<{ coachReviews: boolean }>('POST', 'settings', { coachReviews: on }).then(
    (r) => setBoot((b) => b && { ...b, settings: { ...b.settings, coachReviews: r.coachReviews } }),
    (e) => toast({ tone: 'error', message: `Could not save the setting: ${e.message}` }),
  );
  const setWeekly = (on: boolean) => api('POST', 'settings', { weeklySet: on }).then(refresh, (e) => toast({ tone: 'error', message: `Could not save the setting: ${e.message}` }));
  const settings = () => {
    if (!boot) return;
    void openDialog({ title: 'Settings', icon: Settings2, render: (close) => <SettingsBody reviews={boot.settings.coachReviews} onReviews={setReviews} side={side} onSide={setSide} views={VIEWS.map((v) => v.label)} close={() => close(null)} onProfile={() => { close(null); profile(); }} /> });
  };
  // handles and agent, after the first run: the same form as the first-run screen, in a dialog (another agent restarts the dock)
  const profile = (start?: 'coach') => api<SetupInfo>('GET', 'setup').then(
    (info) => void openDialog({ title: 'Profile, handles and agent', icon: UserRound, render: (close) => <SetupForm info={info} start={start} onCancel={() => close(null)} onSaved={() => { close(null); toast({ tone: 'ok', message: 'Saved' }); refresh(); }} /> }),
    (e) => toast({ tone: 'error', message: `Could not load the profile: ${e.message}` }),
  );
  useShortcuts({
    view: (i) => go(VIEWS[i].id), toggleDock: () => { setDockOpen((o) => !o); setDockFull(false); }, settings,
    side: setSide,
    dock: (to) => {
      if (to === 'grow' && dockOpen) return setDockFull(true);
      setDockOpen(to !== 'shut');
      setDockFull(false);
    },
    hint: () => dock.current?.hint(), newProblem: () => dock.current?.newProblem(), // from the collapsed rail too
  });
  const refs = useMemo(() => ({ problems: boot?.problems ?? [], open }), [boot, open]);
  const here = boot?.problems.find((p) => p.id === current) ?? null;
  const left = boot ? weeklyLeft(boot) : 0;
  const planned = boot?.plan?.now && boot.plan.now !== current ? boot.problems.find((p) => p.id === boot.plan!.now) ?? null : null;

  const reset = () => {
    resetLayout(); // every usePane value, the dock width included, goes back to its default
    setDockOpen(true);
    setDockFull(false);
  };
  const slotRef = (id: string) => (el: HTMLElement | null) => {
    if (el) setSlots((s) => (s[id] === el ? s : { ...s, [id]: el }));
  };

  if (error && !boot) return <div className="fatal">Cannot reach the DSA Gym server: {error}</div>;
  if (boot && !boot.setupDone) return <><SetupGate onDone={refresh} /><DialogHost /><ToastHost /><TooltipHost /></>; // first run: the app waits for the answers

  return (
    <div className={`app${boot && dockOpen && dockFull ? ' is-coach-full' : ''}${side === 'left' ? ' is-dock-left' : ''}`}>
      <nav className="rail" aria-label="Views">
        <span className="rail-brand" data-tip="DSA Gym">{MARK}</span>
        {VIEWS.map((v, i) => (
          <button key={v.id} type="button" className={`rail-item${v.id === 'weekly' ? ' rail-weekly' : ''}`} data-nav={v.id} aria-current={view === v.id ? 'page' : undefined}
            data-tip={v.label} data-kbd={SHORTCUTS.views[i]} onClick={() => go(v.id)}>
            <v.icon aria-hidden="true" /><span>{v.label}</span>
            {v.id === 'weekly' && left > 0 && <span className="rail-badge num" aria-label={`${left} to do`}>{left}</span>}
          </button>
        ))}
        <span className="rail-space" />
        <button type="button" className="rail-item" data-action="reset-layout" data-tip="Reset layout: pane sizes back to default" onClick={reset}>
          <LayoutPanelLeft aria-hidden="true" /><span>Reset</span>
        </button>
        <button type="button" className="rail-item" data-action="settings" data-tip="Settings" data-kbd={SHORTCUTS.settings} onClick={settings}>
          <Settings2 aria-hidden="true" /><span>Settings</span>
        </button>
      </nav>
      <main className="main">
        <header className="topbar">
          <h1 className="topbar-title vh-default">{VIEWS.find((v) => v.id === view)!.label}</h1>
          {VIEWS.map((v) => <div key={v.id} className="vh-slot" hidden={view !== v.id} ref={slotRef(v.id)} />)}
          <Timer onPractice={view === 'practice'} title={here?.title ?? null} openedAt={openedAt} done={here?.status === 'solved' || here?.status === 'studied'} next={planned?.title ?? null} onNext={() => planned && open(planned.id)} />
        </header>
        {/* keyed: it reads his filters when it mounts, so it mounts again when he leaves the page that changes them; quiet there, the notices go on */}
        <ContestBar key={view === 'contests' ? 'page' : 'bar'} quiet={view === 'contests'} data={contests} onOpen={() => go('contests')} />
        <HeaderSlots.Provider value={slots}>
          <ProblemRefs.Provider value={refs}>
            {!boot ? <div className="views"><div className="view pad muted">Loading…</div></div> : (
              <div className="views">
                {/* Practice is always mounted; every other view mounts on its first visit and then stays mounted (hidden),
                    so a view switch (Alt+1..8 works from inside text fields too) never throws away a draft, a filter or a sort .
                    Each view sits in its own boundary: one that throws shows an error block, and the rail, top bar and coach dock stay */}
                <div className="view" data-view="practice" hidden={view !== 'practice'}>
                  <ViewBoundary name="Practice"><Practice boot={boot} problemId={current} visible={view === 'practice'} dataVersion={dataVersion} onOpened={setOpenedAt} onChanged={refresh} onOpen={open} onBrowse={() => go('problems')} /></ViewBoundary>
                </div>
                {visited.has('problems') && <div className="view" data-view="problems" hidden={view !== 'problems'}><ViewBoundary name="Problems"><Problems boot={boot} current={current} onOpen={open} /></ViewBoundary></div>}
                {visited.has('notes') && <div className="view" data-view="notes" hidden={view !== 'notes'}><ViewBoundary name="Notes"><Notes dataVersion={dataVersion} /></ViewBoundary></div>}
                {visited.has('dashboard') && <div className="view" data-view="dashboard" hidden={view !== 'dashboard'}><ViewBoundary name="Dashboard"><Dashboard dataVersion={dataVersion} current={current} plan={boot.plan} /></ViewBoundary></div>}
                {visited.has('learnings') && <div className="view" data-view="learnings" hidden={view !== 'learnings'}><ViewBoundary name="Learnings"><Learnings dataVersion={dataVersion} /></ViewBoundary></div>}
                {visited.has('contests') && <div className="view" data-view="contests" hidden={view !== 'contests'}><ViewBoundary name="Contests"><Contests data={contests} onSynced={setContests} /></ViewBoundary></div>}
                {visited.has('weekly') && <div className="view" data-view="weekly" hidden={view !== 'weekly'}><ViewBoundary name="Weekly"><Weekly boot={boot} current={current} onOpen={open} onSwitch={setWeekly} /></ViewBoundary></div>}
                {visited.has('code') && <div className="view" data-view="code" hidden={view !== 'code'}><ViewBoundary name="Code"><Code visible={view === 'code'} /></ViewBoundary></div>}
              </div>
            )}
          </ProblemRefs.Provider>
        </HeaderSlots.Provider>
      </main>
      {boot && (
        <ProblemRefs.Provider value={refs}>{/* problem ids in the Advice tab render as chips */}
        <CoachDock ref={dock} boot={boot} problem={current} side={side} open={dockOpen} full={dockOpen && dockFull} width={dockW === null ? null : Math.min(dockW, dockMax())} reviews={boot.settings.coachReviews}
          onToggle={() => { setDockOpen((o) => !o); setDockFull(false); }} onFull={() => setDockFull((f) => !f)} onReviews={(on) => void setReviews(on)} onCoaches={() => profile('coach')}
          onResize={(d) => { setDockFull(false); setDockW((w) => clamp((w ?? document.querySelector('.dock')?.getBoundingClientRect().width ?? DOCK.min) + d, DOCK.min, dockMax())); }}
          onResizeTo={(x) => {
            if (dragFrom.current === undefined) dragFrom.current = dockW; // a drag begins
            const to = dockAt(x, side);
            setDockFull(to === 'full');
            if (typeof to === 'number') return setDockW(to);
            setDockW(dragFrom.current); // closed or collapsed by this drag: the width from before it is the one to come back to
            if (to === 'collapsed') { setDockOpen(false); dragFrom.current = undefined; } // the divider goes with the open dock, so the drag ends here
          }}
          onResizeEnd={() => { dragFrom.current = undefined; }} />
        </ProblemRefs.Provider>
      )}
      <DialogHost />
      <UpdateCard />
      <ToastHost />
      <TooltipHost />
    </div>
  );
}
