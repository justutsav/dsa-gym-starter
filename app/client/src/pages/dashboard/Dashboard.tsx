// The Dashboard: where he stands, on one scrolling view. Every figure comes from GET /api/stats (shared/stats.ts, the same module
// behind `gym stats`); this file only draws it, and counts statuses for the tiles.
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, onMessage } from '../../api';
import type { PlanView } from '../../../../shared/plan';
import { ViewHeader } from '../../shell/ViewHeader';
import { BlockError, Button, Chip, EmptyState, IconButton, Level, openDialog, ProblemRefs, Skeleton, toast, topicName, Verdict } from '../../ui';
import { Check, Grid3x3, Info, Play } from '../../ui/icons';
import { dayTime } from '../../ui/format';
import { isStringOrNull, useStored } from '../../util';
import { Activity, parseLacking, WorkNext } from './Activity';
import './dashboard.css';
import { addDays, ago, lowerFirst, dm, localDay, plural, Ring, type Stats, type TopicRow, WD } from './heat';
import { LevelMatrix, MistakesMatrix } from './Matrices';
import { ProgressMap } from './ProgressMap';
import { ScoreSheet } from './ScoreSheet';
import { SolvedLinks } from './SolvedLinks';

type CoachState = { available: boolean; pending?: string[]; reason?: string };

/** How mastery and scores are computed, with the numbers this gym is configured with. */
function HowBody({ close }: { close(): void }) {
  const [sc, setSc] = useState<{ wrongPenalty: number; hintPenalty: number[]; revealPenalty: number; minScore: number; halfLifeDays: number; masteryScale: number; staleDays: number } | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api('GET', 'boot').then((b) => setSc(b.settings.scoring), (e) => setErr(e.message)); }, []);
  useEffect(load, [load]);
  return (
    <>
      {err ? <BlockError title="Could not read the scoring settings" detail={err} onRetry={load} /> : !sc ? <Skeleton /> : (
        <dl className="how">
          <div><dt>Score</dt><dd>100 − {sc.wrongPenalty} per wrong answer − hint cost ({sc.hintPenalty.join(', ')} for hint level 0 to {sc.hintPenalty.length - 1}) − {sc.revealPenalty} per revealed test, never below {sc.minScore}. Fixed at the first Accepted. Giving up gives 0.</dd></div>
          <div><dt>Mastery</dt><dd>Each solved problem adds level × score/100, halved every {sc.halfLifeDays} days, and halved again in a secondary topic. Mastery = 100 × (1 − e^(−credit / {sc.masteryScale})).</dd></div>
          <div><dt>Stale</dt><dd>Not practised for more than {sc.staleDays} days: the tile shows a clock.</dd></div>
        </dl>
      )}
      <div className="dialog-foot"><Button variant="primary" data-autofocus onClick={close}>Done</Button></div>
    </>
  );
}

export function Dashboard({ dataVersion, current, plan }: { dataVersion: number; current: string | null; plan: PlanView | null }) {
  const { open } = useContext(ProblemRefs);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [picked, setPicked] = useStored<string | null>('dash.topic', null, isStringOrNull);

  const load = useCallback(() => api<Stats>('GET', 'stats').then((s) => { setStats(s); setError(''); setLastOk(Date.now()); }, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load, dataVersion]);

  // the coach, as the dock sees it: GET /api/boot once, then its live messages
  const [coach, setCoach] = useState<CoachState | null>(null);
  const coachNow = useRef(coach);
  coachNow.current = coach;
  useEffect(() => {
    api('GET', 'boot').then((b) => setCoach(b.coach), () => undefined);
    return onMessage((m) => { if (m.t === 'coach') setCoach(m); });
  }, []);
  const off = coach?.available === false;

  const ask = useCallback(async (kind: 'new' | 'focus', body: object, what: string) => {
    const waiting = coachNow.current?.pending?.includes('new'); // the server keeps one waiting request per kind, and both kinds here are 'new'
    try {
      const res = await api<CoachState>('POST', `coach/${kind}`, body);
      setCoach(res);
      if (!res.available) toast({ tone: 'error', message: `The coach is unavailable: ${res.reason ?? 'not running'}` });
      else toast({ tone: 'info', message: waiting ? <>Replaced the waiting request with <b>{what}</b></> : <>Asked the coach for a problem on <b>{what}</b></> });
    } catch (e) {
      toast({ tone: 'error', message: `The coach could not be asked: ${(e as Error).message}` });
    }
  }, []);
  const askTopic = useCallback((topic: string) => ask('new', { topic }, topicName(topic)), [ask]);
  const askMistake = useCallback((tag: string) => {
    const m = stats?.mistakes.find((x) => x.tag === tag);
    return ask('focus', { text: `avoid the mistake "${tag}"${m ? ` (${m.meaning})` : ''}` }, tag);
  }, [ask, stats]);

  const today = localDay();
  const view = useMemo(() => {
    if (!stats) return null;
    const empty = Object.keys(stats.calendar.days).length === 0; // nothing done in the gym itself: the first-rep screen
    // the streak's week dots count the gym and every linked platform, as the streak does (shared/stats.ts)
    const sum = (k: 'days' | 'accepted') => {
      const t = { ...stats.calendar[k] };
      for (const o of stats.calendar.outside ?? []) for (const [d, n] of Object.entries(o[k])) t[d] = (t[d] ?? 0) + n;
      return t;
    };
    const days = sum('days'), accepted = sum('accepted');
    const first = stats.problems[0] ?? null;
    const practised = stats.topics.filter((t) => t.practised);
    // the selected topic: his last pick, else the one practised most recently, else the first problem's topic
    const latest = [...practised].sort((a, b) => (b.lastPractised ?? '').localeCompare(a.lastPractised ?? ''))[0];
    const fallback = (empty && first ? first.topic : latest?.topic) ?? stats.topics[0]?.topic ?? '';
    const selected = stats.topics.some((t) => t.topic === picked) ? picked! : fallback;
    const count = (s: string) => stats.problems.filter((p) => p.status === s).length;
    return {
      empty, first, selected, days, accepted,
      monday: stats.mistakeWeeks.weekStarts[stats.mistakeWeeks.weekStarts.length - 1] ?? addDays(today, -((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7)),
      solved: count('solved'), attempted: count('attempted'), studied: count('studied'), fresh: count('new'),
      active: stats.mistakes.filter((m) => m.status === 'active').length, fixed: stats.mistakes.filter((m) => m.status === 'fixed').length,
      weakest: parseLacking(stats.lacking[0]).items[0]?.name ?? null,
    };
  }, [stats, picked, today]);

  if (!stats || !view) {
    return (
      <div className="view-dashboard">
        {error ? <section className="panel"><BlockError title="Could not read gym stats" detail={error} onRetry={() => void load()} /></section> : <section className="panel"><Skeleton widths={[24, 70, 56, 40]} /></section>}
      </div>
    );
  }
  const { empty, first, selected, monday } = view;
  const now = stats.problems.find((p) => p.id === plan?.now);
  const total = stats.problems.length;
  const { currentStreak, longestStreak, lastAccepted } = stats.calendar;
  const week = WD.map((d, i) => { const day = addDays(monday, i); return { d, day, n: view.days[day] ?? 0, ac: view.accepted[day] ?? 0 }; });
  const practise = (t: TopicRow) => void askTopic(t.topic);
  const how = () => void openDialog({ title: 'How mastery and scores are computed', icon: Info, render: (close) => <HowBody close={() => close(null)} /> });

  return (
    <div className="view-dashboard" data-empty={empty}>
      <ViewHeader view="dashboard" title="Dashboard"
        meta={<><span className="stamp num" data-tip={`Same numbers as gym stats, read ${dayTime(stats.generatedAt)}`}>updated {dayTime(stats.generatedAt).slice(-5)}</span><IconButton icon={Info} label="How mastery and scores are computed" onClick={how} /></>}>
        {/* the coach's plan says what is next; without one, the weakest topic */}
        {now ? <Button variant="primary" icon={Play} tip={`Next in your plan: ${now.title}`} onClick={() => open(now.id)} data-action="plan-now"><span className="dash-now">Now: {now.title}</span></Button>
          : !empty && view.weakest && <Button variant="primary" icon={Play} disabled={off} tip={off ? 'The coach is unavailable' : `${topicName(view.weakest)} is your weakest practised topic`} onClick={() => void askTopic(view.weakest!)}>Practise {lowerFirst(topicName(view.weakest))}</Button>}
      </ViewHeader>

      {error && <section className="panel"><BlockError title="Could not refresh gym stats" last={lastOk ? new Date(lastOk).toLocaleTimeString() : undefined} onRetry={() => void load()} /></section>}

      {empty && first && (
        <section className="hero panel" aria-label="First problem">
          <div>
            <b className="hero-title">Your first rep</b>
            <div className="hero-meta">{first.origin ? <Chip>{first.origin.site}</Chip> : <><Chip>{topicName(first.topic)}</Chip><Chip><Level n={first.level} show="word" /></Chip></>}<Chip className="num">{plural(total, 'problem')} ready</Chip></div>
          </div>
          <span className="space" />
          <Button variant="primary" size="lg" icon={Play} data-action="start" onClick={() => open(first.id)}>{first.id === current ? 'Continue' : 'Start'}: {first.title}</Button>{/* Continue only for the open problem, the one in the timer chip */}
        </section>
      )}

      <section className="kpis panel" aria-label="Headline figures">
        <div className="kpi" data-kpi="solved">
          <Ring frac={total ? view.solved / total : 0} />
          <div><div className="kpi-fig"><b className="num">{view.solved}</b><span className="num">/ {total}</span></div><div className="kpi-label">solved</div></div>
          <div className="kpi-side">
            {(['attempted', 'studied', 'new'] as const).map((s) => <span key={s} data-status={s}><i className={`glyph glyph-${s}`} aria-hidden="true" /><b className="num">{s === 'new' ? view.fresh : view[s]}</b>{s}</span>)}
          </div>
        </div>
        <div className="kpi" data-kpi="avg" data-tip="Mean score of the solved problems">
          <div>
            <div className="kpi-fig">{stats.avgScoreSolved === null ? <b className="dash">–</b> : <><b className="num">{stats.avgScoreSolved}</b><span className="num">/ 100</span></>}</div>
            <div className="kpi-label">avg score of solved</div>
          </div>
          <span className="meter meter-kpi" role="img" aria-label={`Average score ${stats.avgScoreSolved ?? 'none'}`}><i style={{ width: `${stats.avgScoreSolved ?? 0}%` }} /></span>
        </div>
        <div className="kpi" data-kpi="streak" data-tip={stats.calendar.outside?.length
          ? 'Days in a row with at least one submission, here or on a linked platform, whatever the calendar shows.\nA check marks a day with a known Accepted.'
          : 'Days in a row with at least one submission.\nA check marks a day with an Accepted.'}>
          <div>
            <div className="kpi-fig"><b className="num" data-f="current">{currentStreak}</b><span>days in a row</span></div>
            <div className="kpi-label">
              {longestStreak ? <>best <b className="num" data-f="longest">{longestStreak}</b></> : 'none yet'}
              {lastAccepted && <span data-f="lastAccepted">· last accepted {ago(lastAccepted, today)}</span>}
            </div>
          </div>
          <div className="daydots">
            {week.map((w) => (
              <span key={w.d} className={`daydot${w.n ? ' is-on' : ''}${w.day === today ? ' is-today' : ''}`} data-day={w.day} data-n={w.n} data-ac={w.ac}
                data-tip={`${w.d} ${dm(w.day)} · ${plural(w.n, 'submission')} · ${w.ac} accepted`}>
                <i>{w.ac > 0 && <Check aria-hidden="true" />}</i>{w.d[0]}
              </span>
            ))}
          </div>
        </div>
        <div className="kpi" data-kpi="mistakes">
          <div>
            <div className="kpi-fig"><b className="num">{view.active}</b><span>active mistakes</span></div>
            <div className="kpi-label"><Verdict v="fixed" /><b className="num">{view.fixed}</b></div>
          </div>
        </div>
      </section>

      {stats.topics.length === 0 ? (
        <section className="panel"><EmptyState icon={Grid3x3} title="No topics in the taxonomy">Add topics to data/taxonomy.json.</EmptyState></section>
      ) : (
        <ProgressMap stats={stats} today={today} selected={selected} onSelect={setPicked} startTopic={empty && first ? first.topic : null} onStart={() => first && open(first.id)} off={off} onPractise={practise} onOpen={open} />
      )}

      <div className="dash-row dash-row-a">
        <Activity stats={stats} today={today} monday={monday} />
        <WorkNext stats={stats} plan={plan} off={off} onOpen={open} onTopic={(t) => void askTopic(t)} onMistake={(t) => void askMistake(t)} />
      </div>
      <div className="dash-row dash-row-b">
        <LevelMatrix stats={stats} />
        <MistakesMatrix stats={stats} />
      </div>
      {stats.calendar.outside?.some((o) => o.id === 'smartinterviews') && <SolvedLinks stats={stats} today={today} />}
      <ScoreSheet stats={stats} onOpen={open} />
    </div>
  );
}
