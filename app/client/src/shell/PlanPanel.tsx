// The coach's newest decision, on top of Problems and on the Dashboard (owner, 2026-12-16: "the user should know what they
// have to do now, so that they aren't lost in the questions"): the one problem to do now, why, and the whole way on a map.
import { useState } from 'react';
import { api } from '../api';
import type { Boot } from '../App';
import type { PlanView } from '../../../shared/plan';
import { Button, Chip, LcMark, Level, toast } from '../ui';
import { BotMessageSquare, Check, Play } from '../ui/icons';
import { PlanMap } from '../ui/PlanMap';

/** Asks the coach to fill a stage that has no problem yet. */
export const askForStage = (s: PlanView['stages'][number]) =>
  api<{ available: boolean; reason?: string }>('POST', s.topic ? 'coach/new' : 'coach/focus', s.topic ? { topic: s.topic } : { text: `the "${s.name}" stage of my plan` }).then(
    (r) => toast(r.available ? { tone: 'info', message: <>Asked the coach for a problem for <b>{s.name}</b></> } : { tone: 'error', message: `The coach is unavailable: ${r.reason ?? 'not running'}` }),
    (e) => toast({ tone: 'error', message: `The coach could not be asked: ${e.message}` }),
  );

export function PlanPanel({ plan, boot, current, onOpen }: { plan: PlanView; boot: Boot; current: string | null; onOpen(id: string): void }) {
  const last = plan.stages.length - 1;
  const [picked, setPicked] = useState<{ i: number; ts: string; at: number } | null>(null); // his click holds until the plan moves on
  const i = picked && picked.ts === plan.ts && picked.at === plan.at ? picked.i : Math.min(plan.at, last);
  const stage = plan.stages[Math.min(plan.at, last)], shown = plan.stages[i];
  const now = boot.problems.find((p) => p.id === plan.now);
  const started = now && (now.id === current || now.status === 'attempted');
  return (
    <section className="panel planp" aria-label="What to do now">
      <div className="planp-now">
        <span className="eyebrow">{plan.at > last ? 'Plan finished' : `Now · ${stage.name}`}</span>
        <h2>{plan.at > last ? 'Every stage is done' : now ? now.title : 'No problem here yet'}</h2>
        {now && <div className="resume-meta">{now.source && <LcMark num={now.source.num} difficulty={now.source.difficulty} />}<Chip><Level n={now.level} show="word" /></Chip></div>}
        <p className="planp-why">{plan.why}</p>
        {now ? <Button variant="primary" size="lg" icon={Play} onClick={() => onOpen(now.id)} data-action="plan-now">{started ? 'Continue' : 'Start'}</Button>
          : plan.at <= last && <Button variant="primary" size="lg" icon={BotMessageSquare} onClick={() => void askForStage(stage)} data-action="plan-ask">Ask the coach for one</Button>}
      </div>
      <div>
        <PlanMap stages={plan.stages.map((s) => ({ name: s.name, done: s.done, stops: s.problems.map((p) => ({ id: p.id, label: p.title, done: p.done })) }))} at={plan.at} picked={i} onPick={(k) => setPicked({ i: k, ts: plan.ts, at: plan.at })} />
        <div className="planp-stage" role="group" aria-label={`Problems of ${shown.name}`}>
          <b>{shown.name}</b>
          {shown.problems.map((p) => (
            <button key={p.id} type="button" className={`chip chip-problem${p.done ? ' is-done' : ''}`} onClick={() => onOpen(p.id)}>{p.done && <Check aria-label="done" />}{p.title}</button>
          ))}
          {!shown.problems.length && <>No problem yet. <Button size="sm" onClick={() => void askForStage(shown)}>Ask the coach</Button></>}
        </div>
      </div>
    </section>
  );
}
