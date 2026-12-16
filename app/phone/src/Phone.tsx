// DSA Gym on the phone: the contests coming up, and the two reminders each one gets (an alarm and a notification, each with
// its own switch and time). The page holds the header, the warnings, the list (Home), the About block; the sheets (Options,
// a reminder, the update) come up over it.
import { CalendarX2, CircleAlert, ExternalLink, Laptop, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type AlarmState, Alarms, type Prefs } from './alarms';
import { Home, pageOf } from './Home';
import { Options, ReminderSheet } from './Options';
import { Logo, NAMES, PLATFORMS, Sheet } from './Sheet';
import { clock, hhmm } from './time';
import { Mark, UpdateSheet, useUpdate } from './Update';

declare const __APP_VERSION__: string; // versionName in android/app/build.gradle (vite.config.mts)

// the platforms' own contest pages (About)
const PAGES: Record<string, string> = {
  codechef: 'https://www.codechef.com/contests', codeforces: 'https://codeforces.com/contests',
  hackerrank: 'https://www.hackerrank.com/contests', leetcode: 'https://leetcode.com/contest/',
};
const LAPTOP_APP = 'https://github.com/justutsav/dsa-gym-starter';

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function Phone() {
  const now = useNow(30000);
  const [s, setS] = useState<AlarmState | null>(null);
  const [reading, setReading] = useState(false);
  const [options, setOptions] = useState(false);
  const [reminder, setReminder] = useState<'notif' | 'alarm' | null>(null);
  const update = useUpdate();
  const asked = useRef(0);

  // the phone's clock setting decides every time on the page: set before the state renders
  const got = (st: AlarmState) => { clock.h12 = st.h12; setS(st); return st; };
  const read = () => {
    setReading(true);
    Alarms.refresh().then(got).finally(() => setReading(false));
  };
  useEffect(() => {
    // on open and on coming back (from Settings, or after a while): read what the phone holds; read the lists again
    // when they are over an hour old
    const look = () => Alarms.state().then((st) => {
      got(st);
      if (!st.at || Date.now() - st.at > 3600000) read();
    });
    look();
    const back = () => { if (document.visibilityState === 'visible') look(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  if (!s) return <main className="ph" aria-busy="true"><p className="ph-empty">Reading…</p></main>;
  // a tap shows at once: an iPhone answers only when every reminder is booked again. Of several, the last answer counts.
  const set = (prefs: Prefs) => {
    const n = ++asked.current;
    setS({ ...s, ...prefs });
    Alarms.set(prefs).then((st) => { if (n === asked.current) got(st); });
  };
  const allow = () => Alarms.allowNotify().then(got);
  const shown = pageOf(s, now).shown;
  const failed = Object.keys(s.errors).map((p) => NAMES[p] ?? p);
  const platforms = PLATFORMS.length - s.off.length;
  const askAlarm = !!s.ios?.alarms && s.on; // an iPhone asks for alarms apart from notifications

  return (
    <main className="ph">
      <header className="ph-head">
        <Mark size={28} />
        <span className="ph-title">
          <h1>Contests</h1>
          <span className="ph-stamp">
            {failed.length > 0 && <span className="ph-err"><CircleAlert aria-hidden="true" />{failed.length === PLATFORMS.length ? 'Lists' : failed.join(', ')} not read</span>}
            {platforms < PLATFORMS.length && <span className="num">{platforms} of {PLATFORMS.length} platforms</span>}
            {s.ratedOnly && <span>rated only</span>}
            {platforms === PLATFORMS.length && !s.ratedOnly && s.at && <span className="num">synced {hhmm(s.at)}</span>}
          </span>
        </span>
        <button type="button" className="ph-icon" aria-label="Read the lists again" disabled={reading} onClick={read}>
          <RefreshCw className={reading ? 'ph-spin' : undefined} aria-hidden="true" />
        </button>
        <button type="button" className="ph-icon ph-open-options" aria-label="Options" onClick={() => setOptions(true)}>
          <SlidersHorizontal aria-hidden="true" />
        </button>
      </header>

      {!s.perms.notify && (s.on || s.notif || s.morningOn) && (
        <div className="ph-warn" role="alert">
          <p>{askAlarm ? 'No alarm can ring: alarms are not allowed.' : 'No reminder can come: notifications are off.'}</p>
          <button type="button" className="ph-btn ph-btn-primary" onClick={allow}>Allow</button>
        </div>
      )}
      {s.perms.notify && s.ios && !s.ios.notes && (s.notif || s.morningOn) && (
        <div className="ph-warn">
          <p>Alarms ring, but notifications are off.</p>
          <button type="button" className="ph-btn" onClick={allow}>Allow</button>
        </div>
      )}
      {s.perms.notify && !s.perms.fullScreen && s.on && (
        <div className="ph-warn">
          <p>Alarms ring, but do not show over the lock screen.</p>
          <button type="button" className="ph-btn" onClick={() => Alarms.allowFullScreen().then(got)}>Allow</button>
        </div>
      )}

      {shown.length > 0 ? (
        <Home s={s} now={now} set={set} openOptions={() => setOptions(true)} openReminder={setReminder} allow={allow} />
      ) : (
        <div className="ph-empty">
          <span className="ph-empty-mark" aria-hidden="true"><CalendarX2 /></span>
          <p>{reading ? 'Reading the contest lists…' : s.list.length ? 'No contest on these platforms.' : failed.length ? 'Could not read the lists.' : 'No contest listed.'}</p>
          {!reading && !s.list.length && failed.length > 0 && <button type="button" className="ph-btn" onClick={read}>Try again</button>}
        </div>
      )}

      <footer className="ph-about" aria-label="About">
        <div className="ph-about-head">
          <Mark size={28} />
          <span className="ph-grow"><b>DSA Gym</b><small className="num">Phone {__APP_VERSION__}</small></span>
          <a className="ph-btn" href={LAPTOP_APP}><Laptop aria-hidden="true" />Laptop app</a>
        </div>
        <nav className="ph-links" aria-label="Contest pages">
          {PLATFORMS.map((p) => <a key={p} className="ph-link" href={PAGES[p]} data-platform={p}><Logo id={p} size={16} />{NAMES[p]}<ExternalLink aria-hidden="true" /></a>)}
        </nav>
      </footer>

      {options && <Sheet label="Options" onClose={() => setOptions(false)}><Options s={s} set={set} update={update} /></Sheet>}
      {reminder && (
        <Sheet label={reminder === 'alarm' ? 'Alarm' : 'Notification'} onClose={() => setReminder(null)}>
          <ReminderSheet kind={reminder} s={s} set={set} />
        </Sheet>
      )}
      {update.sheet && update.rel && <UpdateSheet u={update} rel={update.rel} />}
    </main>
  );
}
