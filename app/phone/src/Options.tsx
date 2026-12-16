// The Options sheet (approved sketch: Options C) and the reminder sheets: a row or a stop opens its own sheet on top, with
// its own switch and time. Choosing a time switches that reminder on; a switch never forgets its time.
import { AlarmClock, Bell, Check, ChevronRight, Download, type LucideIcon, Sun, Trophy } from 'lucide-react';
import { useState } from 'react';
import { type AlarmState, HEADS, LEADS, MORNINGS, type Prefs, RINGS, SNOOZES } from './alarms';
import { Logo, NAMES, PLATFORMS, Seg, Sheet, Switch } from './Sheet';
import { hourOf, lead, span } from './time';
import type { Update } from './Update';

declare const __APP_VERSION__: string; // versionName in android/app/build.gradle (vite.config.mts)

type Sub = 'notif' | 'alarm' | 'morning' | 'contests';

/** One row: opens its sheet; a switch (where the row has one) turns its reminder on or off */
function Item({ open, Icon, title, value, on, flip }: { open(): void; Icon: LucideIcon; title: string; value: string; on?: boolean; flip?(v: boolean): void }) {
  return (
    <li className={on === false ? 'is-off' : undefined}>
      <button type="button" className="ph-item" onClick={open}>
        <span className="ph-tile"><Icon aria-hidden="true" /></span>
        <span className="ph-item-text"><b>{title}</b><small className="num">{on === false ? 'Off' : value}</small></span>
        {!flip && <ChevronRight aria-hidden="true" />}
      </button>
      {flip && <Switch on={!!on} set={flip} label={title} />}
    </li>
  );
}

/** A list of choices: the chosen one ticked */
function Choices<T extends number>({ title, value, options, label, set }: { title: string; value: T; options: readonly T[]; label(v: T): string; set(v: T): void }) {
  return (
    <section className="ph-choices" role="radiogroup" aria-label={title}>
      <h3>{title}</h3>
      {options.map((o) => (
        <button key={o} type="button" role="radio" aria-checked={o === value} onClick={() => set(o)}>
          {label(o)}{o === value && <Check aria-hidden="true" />}
        </button>
      ))}
    </section>
  );
}

function Platforms({ s, set }: { s: AlarmState; set(p: Prefs): void }) {
  return (
    <div className="ph-chips" role="group" aria-label="Contests that show and ring">
      {PLATFORMS.map((id) => {
        const on = !s.off.includes(id);
        return (
          <button key={id} type="button" className="ph-chip" aria-pressed={on} aria-label={NAMES[id]} data-platform={id}
            onClick={() => set({ off: on ? [...s.off, id] : s.off.filter((x) => x !== id) })}>
            <Logo id={id} size={22} /><small>{NAMES[id]}</small>{on && <Check aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

/** The sheet of one reminder: its switch, when it comes, and for the alarm what it does once it rings */
export function ReminderSheet({ kind, s, set }: { kind: 'notif' | 'alarm'; s: AlarmState; set(p: Prefs): void }) {
  const alarm = kind === 'alarm';
  const title = alarm ? 'Alarm' : 'Notification';
  const noAlarm = !!s.ios && !s.ios.alarms; // before iOS 26: a notification, which Silent mode mutes
  return (
    <div className="ph-opts">
      <div className="ph-line-row ph-sheet-title">
        <h2>{title}</h2>
        <Switch on={alarm ? s.on : s.notif} set={(v) => set(alarm ? { on: v } : { notif: v })} label={title} />
      </div>
      {alarm ? (
        <Choices title="Before each contest" value={s.lead} options={LEADS} label={lead} set={(x) => set({ lead: x, on: true })} />
      ) : (
        <Choices title="Before each contest" value={s.heads} options={HEADS} label={lead} set={(x) => set({ heads: x, notif: true })} />
      )}
      {alarm && (
        <div className="ph-more">
          {!noAlarm && <div className="ph-more-row"><b>Snooze for</b><Seg name="Snooze for" value={s.snooze} options={SNOOZES} label={(n) => span(n * 60000)} set={(snooze) => set({ snooze })} small /></div>}
          {!s.ios && <div className="ph-more-row"><b>Rings for</b><Seg name="Rings for" value={s.ringFor} options={RINGS} label={(n) => span(n * 60000)} set={(ringFor) => set({ ringFor })} small /></div>}
          {noAlarm && <p className="ph-note">This iPhone shows a notification, which Silent mode mutes. Real alarms need iOS 26.</p>}
        </div>
      )}
    </div>
  );
}

export function Options({ s, set, update }: { s: AlarmState; set(p: Prefs): void; update: Update }) {
  const [sub, setSub] = useState<Sub | null>(null);
  const close = () => setSub(null);
  const platforms = PLATFORMS.length - s.off.length;
  const checked = { idle: `You have ${__APP_VERSION__}`, checking: 'Checking', latest: `You have the latest, ${__APP_VERSION__}`, failed: 'Could not check' }[update.check];
  return (
    <div className="ph-opts">
      <h2 className="ph-sheet-title">Options</h2>
      <ul className="ph-items">
        <Item open={() => setSub('notif')} Icon={Bell} title="Notification" value={`${lead(s.heads)} before`} on={s.notif} flip={(notif) => set({ notif })} />
        <Item open={() => setSub('alarm')} Icon={AlarmClock} title="Alarm" value={`${lead(s.lead)} before`} on={s.on} flip={(on) => set({ on })} />
        <Item open={() => setSub('morning')} Icon={Sun} title="Morning list" value={hourOf(s.morning)} on={s.morningOn} flip={(morningOn) => set({ morningOn })} />
        <Item open={() => setSub('contests')} Icon={Trophy} title="Contests" value={`${platforms === PLATFORMS.length ? 'All 4' : `${platforms} of 4`} platforms${s.ratedOnly ? ', rated only' : ''}`} />
        <Item open={update.look} Icon={Download} title="Check for updates" value={checked} />
      </ul>
      {sub === 'notif' && <Sheet label="Notification" onClose={close}><ReminderSheet kind="notif" s={s} set={set} /></Sheet>}
      {sub === 'alarm' && <Sheet label="Alarm" onClose={close}><ReminderSheet kind="alarm" s={s} set={set} /></Sheet>}
      {sub === 'morning' && (
        <Sheet label="Morning list" onClose={close}>
          <div className="ph-opts">
            <div className="ph-line-row ph-sheet-title">
              <h2>Morning list</h2>
              <Switch on={s.morningOn} set={(morningOn) => set({ morningOn })} label="Morning list" />
            </div>
            <Choices title="On days with a contest" value={s.morning} options={MORNINGS} label={hourOf} set={(morning) => set({ morning, morningOn: true })} />
          </div>
        </Sheet>
      )}
      {sub === 'contests' && (
        <Sheet label="Contests" onClose={close}>
          <div className="ph-opts">
            <h2 className="ph-sheet-title">Contests</h2>
            <Platforms s={s} set={set} />
            <div className="ph-line-row"><b>Rated only</b><Switch on={s.ratedOnly} set={(ratedOnly) => set({ ratedOnly })} label="Rated only" /></div>
          </div>
        </Sheet>
      )}
    </div>
  );
}
