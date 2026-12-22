// Problems: pick what to solve next. Every problem as a row (status, topic, level, score, wrong, last activity),
// filtered by status, topic and title, sorted by any column. A click opens it in Practice.
// The "New problem" flow lives in the coach dock (Ctrl+N); this page only reaches it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import type { Boot, ProblemRow } from '../../App';
import { PlanPanel } from '../../shell/PlanPanel';
import { ViewHeader } from '../../shell/ViewHeader';
import { Button, Chip, clock, dayTime, EmptyState, Icons, Keys, LcMark, Level, Menu, PlatformIcon, Score, Status, ToggleChip, topicName, Verdict } from '../../ui';
import './problems.css';

const STATUSES = ['new', 'attempted', 'solved', 'studied'] as const;
const SPARSE = 12; // problems or fewer: the page is mostly empty, so show what is covered and what is not
const STATUS_WORD: Record<string, string> = { new: 'New', attempted: 'Attempted', solved: 'Solved', studied: 'Studied' };
type SortKey = 'plan' | 'status' | 'title' | 'topic' | 'level' | 'score' | 'wrong' | 'hints' | 'time' | 'last';
type Sort = { key: SortKey; dir: 1 | -1 };
const COLUMNS: { key: SortKey; label: string; num?: boolean }[] = [
  { key: 'status', label: 'Status' }, { key: 'title', label: 'Problem' }, { key: 'topic', label: 'Topic' }, { key: 'level', label: 'Level' },
  { key: 'score', label: 'Score', num: true }, { key: 'wrong', label: 'Wrong', num: true },
  { key: 'hints', label: 'Hints', num: true }, { key: 'time', label: 'Time to AC', num: true }, // wide windows only (CSS)
  { key: 'last', label: 'Last', num: true },
];

// a problem with no submission has no score and no wrong count; one never opened has no "last" and sorts after the rest either way
const value = (p: ProblemRow, key: Exclude<SortKey, 'plan'>): string | number | null => ({
  status: STATUSES.indexOf(p.status as (typeof STATUSES)[number]), title: p.title.toLowerCase(), topic: (p.origin?.site ?? topicName(p.topic)).toLowerCase(), level: p.level,
  score: p.score ?? -1, wrong: p.submissions === 0 ? -1 : p.wrong, hints: p.submissions === 0 ? -1 : p.hints, time: p.timeToAcSec ?? -1, last: p.lastActivity ? Date.parse(p.lastActivity) : null,
})[key];

const localDay = (ts: string | number) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
function ago(ts: string): string {
  const n = Math.round((localDay(Date.now()) - localDay(ts)) / 86400000);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} d ago`;
}

const askNewProblem = () => // shortcut: no handle to the dock's popover from a page, so press the Ctrl+N the shell already listens for; from the focused element, so a page-level handler sees a real target
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', ctrlKey: true, bubbles: true, cancelable: true }));

/** The problem to pick up: the most recently touched attempted one, else the first new one. */
function Resume({ boot, current, onOpen }: { boot: Boot; current: string | null; onOpen(id: string): void }) {
  const ps = boot.problems.filter((p) => !p.set);
  const attempted = ps.filter((p) => p.status === 'attempted').sort((a, b) => String(b.lastActivity).localeCompare(String(a.lastActivity)));
  const fresh = ps.filter((p) => p.status === 'new');
  const cur = attempted[0] ?? fresh[0];
  const [last, setLast] = useState<{ passed: number; total: number } | null>(null);
  const key = cur ? `${cur.id}:${cur.submissions}` : '';
  useEffect(() => {
    setLast(null);
    if (!cur || cur.status !== 'attempted') return;
    let live = true;
    api<{ submissions: { passed: number; total: number }[] }>('GET', `problem/${cur.id}`).then((r) => live && setLast(r.submissions[0] ?? null), () => {});
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is the id and its submission count
  const solved = (n: number) => ps.filter((p) => p.level === n && p.status === 'solved').length;
  const total = (n: number) => ps.filter((p) => p.level === n).length;
  const also = [...attempted, ...fresh].filter((p) => p.id !== cur?.id).slice(0, 3);
  return (
    <div className={`resume-row${cur ? '' : ' is-solo'}`}>
      {cur && (
        <section className="resume panel" aria-label="Next problem">
          <div className="resume-main">
            <span className="eyebrow">{cur.status === 'attempted' ? <Icons.History aria-hidden="true" /> : <Icons.Sprout aria-hidden="true" />}{cur.status === 'attempted' ? 'Pick up where you stopped' : 'Start with'}</span>
            <h2 className="resume-title" data-tip={cur.title}>{cur.title}</h2>
            <div className="resume-meta">
              {cur.source && <LcMark num={cur.source.num} difficulty={cur.source.difficulty} />}
              {cur.origin ? <span className="chip">{cur.origin.site}</span> : <>
                <span className="chip">{topicName(cur.topic)}</span>
                <span className="chip"><Level n={cur.level} show="word" /></span>
              </>}
              {cur.verdict && <Verdict v={cur.verdict}>{cur.origin && cur.verdict === 'AC' ? 'Samples pass' : undefined}</Verdict>}
              {cur.status === 'attempted' && <span className="chip num">{cur.wrong} wrong</span>}
            </div>
            {last && last.total > 0 && (
              <div className="resume-tests" data-tip={`Last submission: ${last.passed} of ${last.total} tests`}>
                <span className="segbar" aria-hidden="true">{Array.from({ length: last.total }, (_, i) => <i key={i} className={i < last.passed ? 'on' : undefined} />)}</span>
                <span className="num">{last.passed} of {last.total} tests</span>
              </div>
            )}
          </div>
          <div className="resume-side">
            <Button variant="primary" size="lg" icon={Icons.Play} onClick={() => onOpen(cur.id)}>{cur.status === 'attempted' || cur.id === current ? 'Continue' : 'Start'}</Button>{/* submitted before, or the open problem (the timer chip): Continue */}
            {also.length > 0 && (
              <div className="also"><span>{cur.status === 'attempted' ? 'Also unsolved' : 'Next up'}</span>
                {also.map((p) => (
                  <button key={p.id} type="button" className="chip chip-problem" data-tip={`${STATUS_WORD[p.status]} · level ${p.level}`} onClick={() => onOpen(p.id)}>
                    {p.source && <LcMark num={p.source.num} />}{p.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}
      <section className="bylevel panel" aria-label="Solved by level">
        <h2 className="panel-title">Solved by level</h2>
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="bylevel-row">
            <span className="num">L{n}</span>
            <span className="meter" role="img" aria-label={`Level ${n}: ${solved(n)} of ${total(n)} solved`}><i style={{ width: `${total(n) ? (100 * solved(n)) / total(n) : 0}%` }} /></span>
            <span className="num">{total(n) ? `${solved(n)}/${total(n)}` : <span className="dash">–</span>}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

export function Problems({ boot, current, onOpen }: { boot: Boot; current: string | null; onOpen(id: string): void }) {
  const [status, setStatus] = useState('');
  const [topic, setTopic] = useState('');
  const [src, setSrc] = useState<'' | 'gym' | 'leetcode'>(''); // preview: where a problem comes from
  const [query, setQuery] = useState('');
  const [picked, setSort] = useState<Sort | null>(null); // null: the plan's order when there is one, else the last touched first
  const sort: Sort = picked ?? (boot.plan ? { key: 'plan', dir: 1 } : { key: 'last', dir: -1 });
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const ps = useMemo(() => boot.problems.filter((p) => !p.set), [boot]); // a weekly set's are in their own view
  // the plan's open problems in its order, then the rest by last activity
  const order = new Map(boot.plan?.stages.flatMap((s) => s.problems).filter((p) => !p.done).map((p, i) => [p.id, i + 1]));

  useEffect(() => { // "/" focuses the search, only while this view is the one on screen
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || t.closest('.xterm, .monaco-editor')) return;
      if (!root.current || root.current.closest('[hidden]')) return;
      e.preventDefault();
      search.current?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const topics = useMemo(() => boot.taxonomy.topicGroups.flatMap((g) => g.topics).filter((t) => ps.some((p) => p.topics.includes(t))), [boot, ps]);
  const q = query.trim().toLowerCase();
  const fromSrc = (p: ProblemRow, s: string) => !s || (s === 'leetcode') === !!p.source;
  const inScope = ps.filter((p) => fromSrc(p, src) && (!topic || p.topics.includes(topic)) && (!q || p.title.toLowerCase().includes(q))); // the status chips count within topic and search
  const rows = useMemo(() => inScope.filter((p) => !status || p.status === status).sort((a, b) => {
    const key = sort.key === 'plan' ? 'last' : sort.key, dir = sort.key === 'plan' ? -1 : sort.dir;
    const i = sort.key === 'plan' ? (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99) : 0;
    if (i) return i;
    const x = value(a, key), y = value(b, key);
    if (x === null || y === null) return Number(x === null) - Number(y === null) || a.title.localeCompare(b.title); // blanks last in both directions
    return (x < y ? -1 : x > y ? 1 : 0) * dir || a.title.localeCompare(b.title);
  }), [inScope, status, sort, order]); // eslint-disable-line react-hooks/exhaustive-deps -- inScope is derived from the deps below
  const count = (s: string) => inScope.filter((p) => !s || p.status === s).length;
  const filtered = !!(status || topic || q || src);
  const clear = () => { setStatus(''); setTopic(''); setQuery(''); setSrc(''); };
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: (-s.dir) as 1 | -1 } : { key, dir: key === 'title' || key === 'topic' || key === 'status' ? 1 : -1 }));

  return (
    <div className="view-problems" ref={root}>
      <ViewHeader view="problems">
        <label className="search">
          <Icons.Search aria-hidden="true" />
          <input ref={search} value={query} placeholder="Search" aria-label="Search problems by title" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); e.currentTarget.blur(); } }} />
          {query ? <button type="button" className="icon-btn icon-btn-sm" aria-label="Clear search" onClick={() => { setQuery(''); search.current?.focus(); }}><Icons.X aria-hidden="true" /></button> : <Keys combo="/" />}
        </label>
      </ViewHeader>

      {ps.length === 0 ? (
        <section className="panel">
          <EmptyState icon={Icons.ListChecks} title="No problems yet" actions={<Button variant="primary" icon={Icons.Plus} onClick={askNewProblem}>New problem<Keys combo="Ctrl+N" /></Button>}>
            Ask the coach for the first one.
          </EmptyState>
        </section>
      ) : (
        <>
          {boot.plan ? <PlanPanel plan={boot.plan} boot={boot} current={current} onOpen={onOpen} /> : <Resume boot={boot} current={current} onOpen={onOpen} />}
          <div className="filters">
            <div className="statuschips" role="group" aria-label="Filter by status">
              <ToggleChip className="fchip" pressed={!status} onChange={() => setStatus('')}>All<span className="num">{count('')}</span></ToggleChip>
              {STATUSES.map((s) => (
                <ToggleChip key={s} className="fchip" pressed={status === s} disabled={count(s) === 0 && status !== s} onChange={() => setStatus(status === s ? '' : s)}>
                  <Status status={s} word={false} />{STATUS_WORD[s]}<span className="num">{count(s)}</span>
                </ToggleChip>
              ))}
            </div>
            <div className="statuschips" role="group" aria-label="Filter by where it comes from">
              <ToggleChip className="fchip" pressed={src === 'gym'} disabled={!ps.some((p) => !p.source) && src !== 'gym'} onChange={() => setSrc(src === 'gym' ? '' : 'gym')}>Gym<span className="num">{ps.filter((p) => !p.source).length}</span></ToggleChip>
              <ToggleChip className="fchip" pressed={src === 'leetcode'} disabled={!ps.some((p) => !!p.source) && src !== 'leetcode'} onChange={() => setSrc(src === 'leetcode' ? '' : 'leetcode')}><PlatformIcon id="leetcode" />LeetCode<span className="num">{ps.filter((p) => !!p.source).length}</span></ToggleChip>
            </div>
            <span className="space" />
            {filtered && <span className="panel-sub num" role="status">{rows.length} of {ps.length}</span>}
            <Menu label={topic ? topicName(topic) : 'All topics'} size="sm" align="end" items={[
              { label: 'All topics', icon: topic ? undefined : Icons.Check, note: <span className="num">{ps.length}</span>, onSelect: () => setTopic('') },
              ...topics.map((t) => ({ label: topicName(t), icon: topic === t ? Icons.Check : undefined, note: <span className="num">{ps.filter((p) => p.topics.includes(t)).length}</span>, onSelect: () => setTopic(t) })),
            ]} />
          </div>
          <section className="panel table-panel">
            {rows.length === 0 ? (
              <EmptyState icon={Icons.ListChecks} title="No problem matches" actions={<div className="empty-actions">
                <Button icon={Icons.X} onClick={clear}>Clear filters</Button>
                <Button icon={Icons.Plus} onClick={askNewProblem}>New problem<Keys combo="Ctrl+N" /></Button>
              </div>}>Clear the filters or ask for a new one.</EmptyState>
            ) : (
              <table className="table problems-table">
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th key={c.key} className={c.num ? 't-num' : undefined} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`th-sort${sort.key === c.key ? ' sorted' : ''}`} onClick={() => sortBy(c.key)} data-tip={`Sort by ${c.label.toLowerCase()}`}>
                          {c.label}{sort.key === c.key && (sort.dir === 1 ? <Icons.ArrowDown className="flip" aria-hidden="true" /> : <Icons.ArrowDown aria-hidden="true" />)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} className={`clickable${p.id === current ? ' is-current' : ''}`} data-problem={p.id} onClick={() => onOpen(p.id)}>
                      <td data-col="status"><Status status={p.status} /></td>
                      <td data-col="title" className="t-title t-problem">{p.source && <LcMark num={p.source.num} />}<button type="button" className="row-open" aria-current={p.id === current ? 'true' : undefined}>{p.title}</button>{p.id === boot.plan?.now && <Chip className="row-now">Now</Chip>}</td>
                      <td data-col="topic">{p.origin ? p.origin.site : topicName(p.topic)}</td>
                      <td data-col="level">{p.origin ? <span className="dash" data-tip="From another site: not levelled, not scored">–</span> : <Level n={p.level} />}</td>
                      <td data-col="score" className="t-num"><Score value={p.score} /></td>
                      <td data-col="wrong" className="t-num num">{p.submissions === 0 ? <span className="dash">–</span> : p.wrong}</td>
                      <td data-col="hints" className="t-num num">{p.submissions === 0 ? <span className="dash">–</span> : p.hints}</td>
                      <td data-col="time" className="t-num num">{p.timeToAcSec === null ? <span className="dash">–</span> : clock(p.timeToAcSec)}</td>
                      <td data-col="last" className="t-num t-when">{p.lastActivity ? <span data-tip={dayTime(p.lastActivity)}>{ago(p.lastActivity)}</span> : <span className="dash">–</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {ps.length <= SPARSE && ( // shortcut: shown only while the gym is small; a big gym is covered and the table is the page
            <section className="panel coverage" aria-label="Topics covered">
              <div className="coverage-head">
                <h2 className="panel-title">Topics covered</h2>
              </div>
              {boot.taxonomy.topicGroups.map((g) => (
                <div key={g.group} className="coverage-group">
                  <span className="coverage-name">{g.group}</span>
                  <div className="coverage-chips">
                    {g.topics.map((t) => {
                      const n = ps.filter((p) => p.topics.includes(t)).length;
                      return n ? (
                        <ToggleChip key={t} pressed={topic === t} onChange={() => setTopic(topic === t ? '' : t)}>{topicName(t)}<span className="num">{n}</span></ToggleChip>
                      ) : <Chip key={t} kind="empty">{topicName(t)}</Chip>;
                    })}
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
