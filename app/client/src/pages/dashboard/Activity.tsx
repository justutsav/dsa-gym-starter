// The activity calendar and "work on next".
import { useState } from 'react';
import { api } from '../../api';
import type { PlanView } from '../../../../shared/plan';
import { Chip, dayTime, HoverCard, IconButton, PlatformIcon, toast, ToggleChip, topicName, Verdict } from '../../ui';
import { Bug, Check, CircleAlert, RefreshCw, Route, Sprout, Target } from '../../ui/icons';
import { isStringList, useStored } from '../../util';
import { addDays, cBin, dm, Legend, localDay, mBin, monthLabels, plural, type Stats, WD } from './heat';

const MONTH_STEPS: [string, string][] = [['h2', ''], ['h3', ''], ['h4', ''], ['h5', '']];
const WEEKS = 52; // drawn in full: 26 shown, 40 when the panel has the whole row (view 1000px or less), 52 from a 1400px view (dashboard.css)

export function Activity({ stats, today, monday }: { stats: Stats; today: string; monday: string }) {
  const [mode, setMode] = useState<'days' | 'accepted'>('days');
  // One calendar for the gym and every linked platform (shared/outside.ts); a chip takes a source out of it.
  // `?? []`: after an update the new page can meet the old server for a moment.
  const outside = stats.calendar.outside ?? [];
  const sources = [{ id: 'gym', name: 'Gym', days: stats.calendar.days, accepted: stats.calendar.accepted, acceptedFrom: null as string | null }, ...outside];
  const [hidden, setHidden] = useStored<string[]>('dash.srcOff', [], isStringList);
  const shown = outside.length ? sources.filter((s) => !hidden.includes(s.id)) : sources; // no chips: nothing can be hidden
  const sum = (k: 'days' | 'accepted') => {
    const t: Record<string, number> = {};
    for (const s of shown) for (const [d, n] of Object.entries(s[k])) t[d] = (t[d] ?? 0) + n;
    return t;
  };
  const days = sum('days'), accepted = sum('accepted'), series = mode === 'days' ? days : accepted;
  // Each month is shaded against its own busiest day (his ask, 2026-12-13: "relative, month wise"): a day's shade is its
  // share of that month's top, in quarters, so a quiet month still shows its better days. The exact count is in the card.
  const top: Record<string, number> = {};
  for (const [d, n] of Object.entries(series)) if (d <= today) top[d.slice(0, 7)] = Math.max(top[d.slice(0, 7)] ?? 0, n);
  const rBin = (day: string, n: number) => (n === 0 ? 'h0' : 'h' + (1 + Math.ceil((4 * n) / top[day.slice(0, 7)])));
  // A platform shows the verdicts of only its newest submissions: before its `acceptedFrom`, the accepted of a day it
  // had submissions on are "at least" what is listed, and "not known" when none is. Never drawn or counted as a plain 0.
  const partial = (s: (typeof sources)[number], day: string) => !!s.acceptedFrom && day < s.acceptedFrom && s.days[day] > 0;
  const open = new Set(shown.flatMap((s) => Object.keys(s.days).filter((d) => d <= today && partial(s, d))));
  const bad = outside.filter((o) => o.error);
  const synced = outside.flatMap((o) => (o.at ? [o.at] : [])).sort((a, b) => Date.parse(a) - Date.parse(b)).pop(); // the newest read that worked
  const [syncing, setSyncing] = useState(false);
  const sync = () => {
    setSyncing(true);
    api<{ id: string; error: string | null }[]>('POST', 'outside/sync').then(
      (r) => { // the new days come with the server's `changed` message; only a failure needs a word here
        const failed = outside.flatMap((o) => { const e = r.find((x) => x.id === o.id)?.error; return e ? [`${o.name} (${e})`] : []; });
        if (failed.length) toast({ tone: 'error', message: `Could not read ${failed.join(', ')}. The days from the last sync stay.` });
      },
      (e) => toast({ tone: 'error', message: `Could not sync: ${e.message}` }),
    ).finally(() => setSyncing(false));
  };
  const start = addDays(monday, -(WEEKS - 1) * 7);
  const weeks = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
  const m52 = monthLabels(weeks.map((w) => w[0])), m26 = monthLabels(weeks.slice(26).map((w) => w[0]));
  const win = (n: number) => {
    const from = weeks[WEEKS - n][0], inside = Object.entries(series).filter(([d]) => d >= from && d <= today);
    const plus = mode === 'accepted' && [...open].some((d) => d >= from) ? '+' : ''; // "at least"
    return `${inside.reduce((a, [, c]) => a + c, 0)}${plus} ${mode === 'days' ? 'submissions' : 'accepted'} · ${inside.length}${plus} day${inside.length === 1 && !plus ? '' : 's'} · ${n} weeks`;
  };
  // one tab stop with arrow keys (chronological), instead of a stop on every day in weekday-major DOM order
  const latest = Object.keys(days).filter((d) => d <= today).sort().pop();
  const [stop, setStop] = useState<string | null>(null);
  const tabDay = stop ?? (latest && latest >= weeks[WEEKS - 26][0] ? latest : today);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[e.key], day = (e.target as HTMLElement).dataset.day;
    if (!step || !day) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-day="${addDays(day, step)}"]`)?.focus();
  };
  const card = (day: string) => {
    const n = days[day] ?? 0, ac = accepted[day] ?? 0, d = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const split = outside.length ? shown.filter((s) => s[mode][day] || (mode === 'accepted' && partial(s, day))) : [];
    return <>{WD[d]} {dm(day)} · {plural(n, 'submission')} · {!open.has(day) ? `${ac} accepted` : ac ? `${ac}+ accepted` : 'accepted not known'}{split.length > 0 && (
      <span className="cal-split">{split.map((s) => {
        const v = s[mode][day] ?? 0, least = mode === 'accepted' && partial(s, day);
        return <span key={s.id}><i className={`cell cell-mini ${least && !v ? 'h0 is-unknown' : cBin(v)}`}>{least ? (v ? `${v}+` : '') : v}</i>{s.name}</span>;
      })}</span>
    )}</>;
  };
  return (
    <section className="activity panel" aria-label="Activity calendar" data-mode={mode}>
      <header className="panel-head">
        <h2 className="panel-title">Activity</h2>
        <span className="panel-sub num" data-tip={mode === 'accepted' && open.size ? 'A + means at least: a platform shows the verdicts of only its newest submissions' : undefined}><span className="only-26">{win(26)}</span><span className="only-40">{win(40)}</span><span className="only-52">{win(52)}</span></span>
        <span className="space" />
        <div className="seg seg-sm" role="group" aria-label="Colour the grid by" data-tip="Colour the grid by all submissions or by accepted ones">
          <button type="button" className={mode === 'days' ? 'is-on' : ''} aria-pressed={mode === 'days'} onClick={() => setMode('days')}>Submissions</button>
          <button type="button" className={mode === 'accepted' ? 'is-on' : ''} aria-pressed={mode === 'accepted'} onClick={() => setMode('accepted')}>Accepted</button>
        </div>
      </header>
      {outside.length > 0 && (
        <div className="cal-src" role="group" aria-label="What the calendar counts">
          {sources.map((s) => {
            const o = outside.find((x) => x.id === s.id);
            const tip = !o ? 'Problems of this app' : [
              `${o.name} · ${o.handle}`,
              o.error ? `Could not be read: ${o.error}` : null,
              o.error ? (o.at ? `Showing the days read ${dayTime(o.at)}` : 'Nothing read yet') : null,
              o.note,
              o.acceptedFrom ? (o.acceptedFrom > today ? 'Accepted is not complete for any day yet.' : `Accepted is complete from ${dm(o.acceptedFrom)}.`) : null,
            ].filter(Boolean).join('\n');
            return (
              <ToggleChip key={s.id} pressed={!hidden.includes(s.id)} icon={Check} data-src={s.id} data-tip={tip}
                onChange={(on) => setHidden((h) => (on ? h.filter((x) => x !== s.id) : [...h, s.id]))}><PlatformIcon id={s.id} />{s.name}{o?.error && <><CircleAlert className="src-bad" aria-hidden="true" /><span className="sr-only"> (not read)</span></>}</ToggleChip>
            );
          })}
          <span className="stamp num" data-tip="The platforms are read when the app starts and every 30 minutes">
            {bad.length > 0 && <Verdict v="active" data-tip={`${bad.map((o) => `${o.name}: ${o.error}`).join('\n')}\nThe days read before stay.`}>{bad.length === 1 ? bad[0].name : bad.length} not read</Verdict>}
            {synced ? `synced ${localDay(synced) === today ? dayTime(synced).slice(-5) : dayTime(synced)}` : 'not synced yet'}</span>
          <IconButton icon={RefreshCw} size="sm" label="Sync the platforms now" data-action="sync" disabled={syncing} onClick={sync} />
        </div>
      )}
      <HoverCard render={(k) => (k > today ? null : card(k))}>
        <div className="cal" onKeyDown={move}>
          <div className="cal-months"><span />{weeks.map((_, i) => (i < 26
            ? <span key={i} className={i < 12 ? 'wk-old' : 'wk-old wk-mid'}>{m52[i]}</span>
            : <span key={i}>{m26[i - 26] === m52[i] ? m26[i - 26] : <><i className="only-26">{m26[i - 26]}</i><i className="only-52 only-40">{m52[i]}</i></>}</span>))}
          </div>
          {WD.map((d, di) => (
            <div key={d} className="cal-row">
              <span className="cal-wd">{di % 2 === 0 ? d : ''}</span>
              {weeks.map((w, wi) => {
                const day = w[di], old = wi < 12 ? ' wk-old' : wi < 26 ? ' wk-old wk-mid' : '';
                if (day > today) return <i key={wi} className={`cell is-future${old}`} />;
                const n = series[day] ?? 0, least = mode === 'accepted' && open.has(day);
                return <i key={wi} className={`cell ${least && !n ? 'h0 is-unknown' : rBin(day, n)}${day === today ? ' is-today' : ''}${old}`} data-card={day} data-day={day} data-n={n} data-least={least || undefined}
                  role="img" aria-label={`${d} ${dm(day)}: ${least ? (n ? `at least ${n} accepted` : 'accepted not known') : plural(n, mode === 'days' ? 'submission' : 'accepted submission')}`}
                  tabIndex={day === tabDay ? 0 : -1} onFocus={() => setStop(day)} />;
              })}
            </div>
          ))}
        </div>
      </HoverCard>
      <div className="cal-foot">
        {mode === 'accepted' && [26, 40, 52].map((n) => [...open].some((d) => d >= weeks[WEEKS - n][0] && !accepted[d]) && (
          <span key={n} className={`only-${n}`}><span className="legend" data-legend="unknown"><i className="cell h0 is-unknown" />not known</span></span>
        ))}
        <span data-tip="Each month is shaded against its own busiest day. Hover a day for its count."><Legend pre="less" steps={MONTH_STEPS} post="more, per month" /></span>
      </div>
    </section>
  );
}

/** The three `lacking` lines of `gym stats`, as chips that act. Only the text of the lines is read here. */
export function parseLacking(line: string): { none: boolean; items: { name: string; n: number | null }[]; more: number } {
  const body = line.slice(line.indexOf(':') + 1).trim();
  if (/^(none|nothing)/.test(body)) return { none: true, items: [], more: 0 };
  let more = 0;
  const items = body.replace(/\.$/, '').split(/,\s*(?:and\s+)?/).filter((x) => {
    const m = /^(\d+) more$/.exec(x);
    if (m) more = +m[1];
    return !m;
  }).map((x) => {
    const m = /^(.*?)(?: \((\d+)\))?$/.exec(x)!;
    return { name: m[1], n: m[2] === undefined ? null : +m[2] };
  });
  return { none: false, items, more };
}

const NO_COACH = 'The coach is unavailable';

/** The coach's plan in two rows: the problem to do now, then the ones after it. It replaces the two guesses from the numbers. */
function PlanRows({ plan, onOpen }: { plan: PlanView; onOpen(id: string): void }) {
  const left = plan.stages.slice(plan.at).flatMap((s) => s.problems).filter((p) => !p.done);
  const now = left.find((p) => p.id === plan.now), then = left.filter((p) => p !== now);
  const chip = (p: { id: string; title: string }) => <button key={p.id} type="button" className="chip chip-problem" onClick={() => onOpen(p.id)}>{p.title}</button>;
  return (
    <>
      <div className="next-row" data-group="now">
        <span className="next-label"><Target aria-hidden="true" />Now<small>{plan.stages[plan.at].name}</small></span>
        <div className="next-chips">{now ? chip(now) : <a className="chip chip-problem" href="#/problems">Ask the coach for the first one</a>}</div>
      </div>
      <div className="next-row" data-group="then">
        <span className="next-label"><Route aria-hidden="true" />Then</span>
        <div className="next-chips">
          {then.length ? then.slice(0, 3).map(chip) : <Chip kind="empty">nothing yet</Chip>}
          {then.length > 3 && <a className="chip chip-problem num" href="#/problems" data-tip="The whole plan is on Problems">+{then.length - 3} more</a>}
        </div>
      </div>
    </>
  );
}

export function WorkNext({ stats, plan, off, onOpen, onTopic, onMistake }: { stats: Stats; plan: PlanView | null; off: boolean; onOpen(id: string): void; onTopic(topic: string): void; onMistake(tag: string): void }) {
  const [weak, never, miss] = stats.lacking.map(parseLacking);
  const topic = new Map(stats.topics.map((t) => [t.topic, t]));
  const tag = new Map(stats.mistakes.map((m) => [m.tag, m]));
  const moreMiss = stats.mistakes.filter((m) => m.status === 'active').length - miss.items.length; // gym stats lists the top three
  return (
    <section className="next panel" aria-label="Work on next">
      <header className="panel-head"><h2 className="panel-title">Work on next</h2></header>
      <div className="next-rows">
      {plan && plan.at < plan.stages.length ? <PlanRows plan={plan} onOpen={onOpen} /> : <>
      <div className="next-row" data-group="weak">
        <span className="next-label"><Target aria-hidden="true" />Weakest<small>by mastery</small></span>
        <div className="next-chips">
          {weak.none ? <Chip kind="empty">nothing practised yet</Chip> : weak.items.map((x) => {
            const t = topic.get(x.name);
            return t && (
              <button key={x.name} type="button" className="chip chip-act" disabled={off} data-topic={x.name} data-tip={off ? NO_COACH : `Ask for a ${topicName(x.name)} problem · mastery ${t.mastery} of 100`} onClick={() => onTopic(x.name)}>
                <i className={`cell cell-mini ${mBin(t)}`}>{t.mastery}</i>{topicName(x.name)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="next-row" data-group="never">
        <span className="next-label"><Sprout aria-hidden="true" />Never tried</span>
        <div className="next-chips">
          {never.none ? <Chip kind="empty">every topic tried</Chip> : never.items.map((x) => (
            <button key={x.name} type="button" className="chip chip-act" disabled={off} data-topic={x.name} data-tip={off ? NO_COACH : `Ask for a ${topicName(x.name)} problem`} onClick={() => onTopic(x.name)}>
              <i className="cell cell-mini is-never" />{topicName(x.name)}
            </button>
          ))}
          {never.more > 0 && <Chip className="num" data-tip="Pick any topic on the progress map">+{never.more} more</Chip>}
        </div>
      </div>
      </>}
      <div className="next-row" data-group="mistakes">
        <span className="next-label"><Bug aria-hidden="true" />Mistakes<small>active, last 14 d</small></span>
        <div className="next-chips">
          {miss.none ? <Chip kind="empty">none in the last 14 days</Chip> : [...miss.items].sort((a, b) => (tag.get(b.name)?.total ?? 0) - (tag.get(a.name)?.total ?? 0)).map((x) => { // in the order of the ×n they print
            const m = tag.get(x.name);
            return (
              <button key={x.name} type="button" className="chip chip-act" disabled={off} data-tag={x.name} onClick={() => onMistake(x.name)}
                data-tip={off ? NO_COACH : `${m ? `${m.meaning}\nseen ${m.total} times, ${m.last14} in the last 14 days\n` : ''}Ask for a problem that avoids it`}>
                <code>{x.name}</code><b className="seen num">×{m ? m.total : x.n}</b>
              </button>
            );
          })}
          {moreMiss > 0 && <a className="chip chip-problem num" href="#/learnings" data-tip="Every mistake is on Learnings">+{moreMiss} more</a>}
        </div>
      </div>
      </div>
    </section>
  );
}
