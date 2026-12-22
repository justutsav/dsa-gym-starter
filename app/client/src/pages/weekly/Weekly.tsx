// Weekly: the week the coach planned with him as a trail (Week.tsx), then the revision set it makes from Friday 18:00, kept
// apart from Problems (his ask, 2026-12-13). This week's items on top, earlier weeks folded below. Why nothing is there yet comes from boot's `weekly` (server/weekly.ts).
import { useEffect, useState } from 'react';
import { api, onMessage } from '../../api';
import type { Boot, ProblemRow } from '../../App';
import { Button, Chip, EmptyState, Icons, PlatformIcon, Section, Status, Switch, toast, weekDay } from '../../ui';
import { Week } from './Week';
import './weekly.css';

const ITEMS = 5; // what the coach makes (templates/gym/.claude/skills/gym-weekly/SKILL.md)
const isDone = (p: ProblemRow) => p.status === 'solved' || p.status === 'studied';
/** What the rail's badge counts: this week's items still to do. */
export const weeklyLeft = (boot: Boot) => boot.problems.filter((p) => p.set === boot.weekly.key && !isDone(p)).length;

/** No topic or level on a row: they would give the approach away, as on Practice. */
function Rows({ list, current, onOpen, missing = 0 }: { list: ProblemRow[]; current: string | null; onOpen(id: string): void; missing?: number }) {
  return (
    <ul className="wk-list">
      {list.map((p) => (
        <li key={p.id}>
          <button type="button" className="wk-row" data-problem={p.id} aria-current={p.id === current ? 'true' : undefined} onClick={() => onOpen(p.id)}>
            <Status status={p.status} />
            <span className="wk-what">
              <span className="wk-name"><b>{p.title}</b>{p.bug && <Chip icon={Icons.Bug}>Fix the bug</Chip>}{p.source && <Chip><PlatformIcon id="leetcode" />LeetCode</Chip>}</span>
              <small>{p.why}</small>
            </span>
            <Icons.ArrowRight className="wk-go" aria-hidden="true" />
          </button>
        </li>
      ))}
      {Array.from({ length: missing }, (_, i) => <li key={`slot${i}`} className="wk-slot" aria-hidden="true" />)}
    </ul>
  );
}

export function Weekly({ boot, current, onOpen, onSwitch }: { boot: Boot; current: string | null; onOpen(id: string): void; onSwitch(on: boolean): void }) {
  const { key, code, asked, auto } = boot.weekly;
  const on = boot.settings.weeklySet;
  const [busy, setBusy] = useState(boot.coach.busy);
  useEffect(() => onMessage((m) => { if (m.t === 'coach') setBusy(!!m.busy); }), []);

  const sets = new Map<string, ProblemRow[]>();
  for (const p of boot.problems) if (p.set) sets.set(p.set, [...(sets.get(p.set) ?? []), p]);
  const now = sets.get(key) ?? [];
  const earlier = [...sets.keys()].filter((k) => k !== key).sort().reverse();
  const done = now.filter(isDone).length;
  // busy with it, not with something else later in the week
  const making = on && !!asked && now.length < ITEMS && (code === 'wait' || (busy && Date.now() - Date.parse(asked) < 3600000));
  const go = making ? undefined : now.find((p) => p.status === 'attempted') ?? now.find((p) => !isDone(p)); // what he has begun comes first

  const tell = (path: string, body: object, said: string) =>
    api('POST', path, body).then(() => { toast({ message: said }); return true; }, (e) => { toast({ tone: 'error', message: e.message }); return false; });
  // no chalk in this panel: the week above always has the page's one
  const make = (label: string) => <Button icon={Icons.Sparkles} data-action="weekly-make" onClick={() => tell('weekly/make', {}, 'Asked the coach for this week\'s set')}>{label}</Button>;
  // `made` with items missing: the coach stopped half-way (a draft counts as made). The server never asks for that week again.
  const finish = <Button icon={Icons.Sparkles} data-action="weekly-finish" onClick={() => tell('coach/ask', { text: `Finish this week's revision set (the gym-weekly skill, week ${key}): make only what is missing.` }, 'Asked the coach to finish the set')}>Ask the coach to finish it</Button>;

  const empty: Record<typeof code, [title: string, text: string, action?: React.ReactNode]> = {
    off: ['The weekly set is off', 'Switched on, the coach makes five revision problems every Friday evening.', <Button key="on" onClick={() => onSwitch(true)}>Switch it on</Button>],
    few: ['Solve three problems first', 'A set is made from what you have practised. After that, one comes every Friday at 18:00.'],
    due: auto ? ['This week\'s set is on its way', 'The coach starts when it is free. A message you have typed and not sent holds it back.', make('Make it now')] : ['This week\'s set is not made yet', 'Five problems on what you have practised.', make('Make this week\'s set')],
    wait: ['This week\'s set is on its way', 'The coach has been asked.'], // not shown: asked under 30 minutes ago counts as making
    capped: ['No set this week yet', 'The coach was asked three times and made nothing.', make('Ask again')],
    made: ['The coach stopped before the set was ready', 'Nothing is lost: it goes on from what is there.', finish],
  };

  return (
    <div className="view-weekly">
      <Week week={boot.week} onOpen={onOpen} onPlan={() => tell('coach/ask', { text: 'Plan my week' }, 'Asked the coach to plan your week')} />

      <section className="panel wk-now" aria-label="Revision set">
        <header className="wk-head">
          <h2 className="panel-title">Revision set</h2>
          <Chip icon={Icons.CalendarCheck}>{weekDay(key)}</Chip>
          {(now.length > 0 || making) && <>
            {making ? <Icons.Loader className="spin" aria-hidden="true" /> : <span className="wk-bar" aria-hidden="true">{now.map((p) => <i key={p.id} className={isDone(p) ? 'on' : undefined} />)}</span>}
            <span className="panel-sub num" role="status">
              {making ? `The coach is making this week's set: ${now.length} of ${ITEMS} ready` : done >= ITEMS && done === now.length ? `All done. Next set ${weekDay(key, 7)}, 18:00` : `${done} of ${now.length} done`}
            </span>
          </>}
          <span className="wk-switch" data-action="weekly-switch"><Switch checked={on} onChange={onSwitch} tip="From 18:00 on Friday the coach makes five problems on what you have practised">Every Friday</Switch></span>
          {go && <Button icon={Icons.Play} data-action="weekly-go" onClick={() => onOpen(go.id)}>{go.status === 'attempted' ? 'Continue' : 'Start'}: {go.title}</Button>}
        </header>
        {now.length === 0 && !making ? (
          <EmptyState icon={Icons.CalendarCheck} title={empty[code][0]} actions={empty[code][2]}>{empty[code][1]}</EmptyState>
        ) : (
          <>
            <Rows list={now} current={current} onOpen={onOpen} missing={making ? ITEMS - now.length : 0} />
            {!making && now.length < ITEMS && asked && <footer className="wk-foot">{finish}</footer>}
          </>
        )}
      </section>

      {earlier.map((k) => {
        const list = sets.get(k)!;
        return <Section key={k} id={`weekly-${k}`} title={weekDay(k)} count={`${list.filter(isDone).length} of ${list.length} done`} defaultOpen={false}><Rows list={list} current={current} onOpen={onOpen} /></Section>;
      })}
    </div>
  );
}
