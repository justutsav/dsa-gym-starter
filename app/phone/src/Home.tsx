// The page's list, as the approved sketch's Home B: the next contest opened, with the line of what will remind him and
// when; the others under their days; a running contest in amber above; the ones that run for days last.
import { AlarmClock, Bell, BellOff, Check, type LucideIcon, Play } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { type AlarmState, keeps, keyOf, type PhoneContest, type Prefs } from './alarms';
import { Logo, NAMES } from './Sheet';
import { dayWord, daysTo, fullDay, hhmm, inDays, midnight, range, span } from './time';

const M = 60000;
const LONG = 1440; // minutes: a contest that runs for days is no news at the top
const endOf = (c: PhoneContest) => c.start + c.minutes * M;

export const ratedWord = (c: PhoneContest) => (c.rated === true ? 'Rated' : c.rated === false ? 'Unrated'
  : /div\. ?1/i.test(c.name) ? 'Rated for Div. 1' : 'Rating not listed');

/** What the page shows of the list: the next start, the ones after it by day, the running ones, the ones that run for days */
export function pageOf(s: AlarmState, now: number) {
  const shown = s.list.filter((c) => keeps(s, c) && endOf(c) > now);
  const ahead = shown.filter((c) => c.start > now);
  const days: [number, PhoneContest[]][] = [];
  for (const c of ahead.slice(1)) {
    const d = midnight(c.start);
    const g = days.find(([x]) => x === d);
    if (g) g[1].push(c);
    else days.push([d, [c]]);
  }
  return { shown, next: ahead[0] as PhoneContest | undefined, days, live: shown.filter((c) => c.start <= now) };
}

/** One reminder of a contest. It will come when it is switched on, the bell is on and the phone allows it. */
interface Stop { kind: 'notif' | 'alarm'; word: string; Icon: LucideIcon; at: number; switched: boolean; allowed: boolean; on: boolean; passed: boolean }
function stopsOf(c: PhoneContest, s: AlarmState, now: number): Stop[] {
  const muted = s.muted.includes(keyOf(c));
  const base = [
    { kind: 'notif' as const, word: 'Notification', Icon: Bell, at: c.start - s.heads * M, switched: s.notif, allowed: s.ios ? s.ios.notes : s.perms.notify },
    { kind: 'alarm' as const, word: 'Alarm', Icon: AlarmClock, at: c.start - s.lead * M, switched: s.on, allowed: s.perms.notify },
  ];
  return base.map((x) => ({ ...x, on: x.switched && x.allowed && !muted, passed: x.at <= now })).sort((a, b) => a.at - b.at);
}

interface HomeProps {
  s: AlarmState;
  now: number;
  set(p: Prefs): void;
  openOptions(): void;
  openReminder(kind: 'notif' | 'alarm'): void;
  allow(): void;
}

/** The bell of a contest: filled when a reminder will come, a tap turns it off or on */
function BellButton({ c, s, now, set, openOptions, allow }: { c: PhoneContest; s: AlarmState; now: number; set(p: Prefs): void; openOptions(): void; allow(): void }) {
  if (c.start <= now) return <span />; // running: nothing to remind of
  const key = keyOf(c);
  const muted = s.muted.includes(key);
  const label = `Reminders for ${c.name}`;
  const toggle = () => set({ muted: muted ? s.muted.filter((k) => k !== key) : [...s.muted, key] });
  if (!s.notif && !s.on) return <button type="button" className="ph-bell" aria-label={label} aria-pressed={false} onClick={openOptions}><BellOff aria-hidden="true" /></button>;
  if (muted) return <button type="button" className="ph-bell" aria-label={label} aria-pressed={false} onClick={toggle}><BellOff aria-hidden="true" /></button>;
  const stops = stopsOf(c, s, now);
  if (stops.some((x) => x.on && !x.passed)) return <button type="button" className="ph-bell" aria-label={label} aria-pressed onClick={toggle}><Bell fill="currentColor" aria-hidden="true" /></button>;
  // every reminder that is on has passed
  if (stops.some((x) => x.switched && x.allowed)) return <span className="ph-bell is-late" role="img" aria-label="Too late to remind"><BellOff aria-hidden="true" /></span>;
  // the phone does not allow reminders: a tap asks, as a stop does
  return <button type="button" className="ph-bell" aria-label={label} aria-pressed={false} onClick={allow}><BellOff aria-hidden="true" /></button>;
}

/** The line of stops up to the start: Now (only on the contest's day), each reminder, the start as a link to the contest */
function Rail({ c, s, now, set, allow, openReminder }: { c: PhoneContest; s: AlarmState; now: number; set(p: Prefs): void; allow(): void; openReminder(kind: 'notif' | 'alarm'): void }) {
  const key = keyOf(c);
  const muted = s.muted.includes(key);
  const tap = (x: Stop) => {
    if (!x.allowed) return allow();
    if (muted) return set({ muted: s.muted.filter((k) => k !== key) });
    openReminder(x.kind);
  };
  const parts: [number, ReactNode][] = stopsOf(c, s, now).map((x) => [x.at, (
    <li key={x.kind} className={!x.on ? 'is-off' : x.passed ? 'is-past' : undefined}>
      <button type="button" aria-label={`${x.word}, ${x.on ? hhmm(x.at) : 'off'}`} onClick={() => tap(x)}>
        <i>{x.on && x.passed ? <Check aria-hidden="true" /> : <x.Icon aria-hidden="true" />}</i>
        <b>{x.on ? hhmm(x.at) : 'Off'}</b>
        <small>{x.word}</small>
      </button>
    </li>
  )]);
  if (daysTo(c.start, now) === 0) parts.push([now, (
    <li key="now" className="is-now"><div><i /><b>Now</b><small>{hhmm(now)}</small></div></li>
  )]);
  parts.sort((a, b) => a[0] - b[0]);
  return (
    <ol className="ph-rail num" style={{ gridTemplateColumns: `repeat(${parts.length + 1}, minmax(0, 1fr))` }}>
      {parts.map(([, el]) => el)}
      <li className="is-start"><a href={c.url} aria-label={`Open ${c.name}`}><i><Play fill="currentColor" aria-hidden="true" /></i><b>{hhmm(c.start)}</b><small>Starts</small></a></li>
    </ol>
  );
}

const Meta = ({ c }: { c: PhoneContest }) => (
  <span className="ph-meta num"><Logo id={c.platform} size={14} />{NAMES[c.platform] ?? c.platform}<span className={c.rated === true ? 'is-rated' : undefined}>{ratedWord(c)}</span></span>
);

export function Home(p: HomeProps) {
  const { s, now } = p;
  const { next, days, live } = pageOf(s, now);
  const longRun = live.filter((c) => c.minutes > LONG);
  const bell = (c: PhoneContest) => <BellButton c={c} s={s} now={now} set={p.set} openOptions={p.openOptions} allow={p.allow} />;
  return (
    <>
      {live.filter((c) => c.minutes <= LONG).map((c) => (
        <p key={keyOf(c)} className="ph-running num" data-contest={keyOf(c)}>
          <Logo id={c.platform} size={16} />
          <span className="ph-running-body"><a href={c.url}><span>{c.name}</span></a><small>running, ends {hhmm(endOf(c))} · {ratedWord(c)}</small></span>
        </p>
      ))}
      <ol className="ph-line">
        {next && (
          <li className="ph-next" data-hero={keyOf(next)}>
            <span className="ph-node is-next"><Logo id={next.platform} size={22} /></span>
            <div className="ph-body">
              <div className="ph-card-top"><b className="ph-tag">Next contest</b>{bell(next)}</div>
              <h2><a href={next.url}><span>{next.name}</span></a></h2>
              <p className="ph-when num"><b>{dayWord(next.start, now)}</b>, {range(next.start, endOf(next))}</p>
              <Meta c={next} />
              <p className="ph-left num">{span(next.start - now)}</p>
              <Rail c={next} s={s} now={now} set={p.set} allow={p.allow} openReminder={p.openReminder} />
            </div>
          </li>
        )}
        {days.map(([d, items]) => (
          <Fragment key={d}>
            <li className="ph-day-head" data-day={d}>
              <h3><span>{daysTo(d, now) < 2 ? dayWord(d, now) : fullDay(d)}</span>{daysTo(d, now) >= 2 && <small>{inDays(d, now)}</small>}</h3>
            </li>
            {items.map((c) => (
              <li key={keyOf(c)} className="ph-stop" data-contest={keyOf(c)}>
                <span className="ph-node"><Logo id={c.platform} size={16} /></span>
                <div className="ph-body"><a className="ph-name" href={c.url}><span>{c.name}</span></a><small className="num">{range(c.start, endOf(c))} · {ratedWord(c)}</small></div>
                {bell(c)}
              </li>
            ))}
          </Fragment>
        ))}
        {longRun.length > 0 && (
          <li className="ph-day-head" data-day="open">
            <h3><span>Open for days</span></h3>
          </li>
        )}
        {longRun.map((c) => (
          <li key={keyOf(c)} className="ph-stop is-live" data-contest={keyOf(c)}>
            <span className="ph-node"><Logo id={c.platform} size={16} /></span>
            <div className="ph-body"><a className="ph-name" href={c.url}><span>{c.name}</span></a><small className="num">{NAMES[c.platform] ?? c.platform}, to {fullDay(endOf(c))} · {ratedWord(c)}</small></div>
          </li>
        ))}
      </ol>
    </>
  );
}
