// The phone's own side (Android: android/app/src/main/java/com/dsagym/phone/ContestAlarmsPlugin.java; iPhone:
// ios/App/App/ContestAlarmsPlugin.swift): it reads the contest lists, keeps them, and books two reminders per contest, an
// alarm and a notification, each with its own switch and time. In a browser, web.ts stands in.
import { registerPlugin } from '@capacitor/core';

export interface PhoneContest {
  platform: string;
  id: string;
  name: string;
  start: number; // ms
  minutes: number;
  url: string;
  rated?: boolean | null; // as on the laptop (Rated.java = shared/contests.ts): null or missing = the list does not say
}

export interface AlarmState {
  at: number | null; // last read of the lists, ms
  errors: Record<string, string>; // platform: why its list was not read (its earlier contests are kept)
  list: PhoneContest[]; // not over yet, soonest first
  on: boolean; // the alarm
  off: string[]; // platforms switched off: not listed, no alarm
  muted: string[]; // keyOf() of contests he turned the bell off for: neither reminder
  ratedOnly: boolean; // only contests known to be rated: listed and ringing
  lead: number; // the alarm's minutes before the start: one of LEADS
  snooze: number; // minutes: SNOOZES
  ringFor: number; // minutes it keeps ringing: RINGS
  notif: boolean; // the notification before each contest
  heads: number; // its minutes before the start: HEADS
  morningOn: boolean; // the morning list, on days with a contest
  morning: number; // its hour: MORNINGS
  h12: boolean; // the phone's clock setting: 8:00 PM, not 20:00
  perms: { notify: boolean; fullScreen: boolean }; // notify: what is switched on can come (an iPhone with the alarm on: alarms are allowed)
  /** an iPhone only. alarms: it has real ones (iOS 26); notes: notifications are allowed */
  ios?: { alarms: boolean; notes: boolean };
}

// the choices Contests.java and Contests.swift accept (anything else is ignored there): keep all three in step
export const LEADS = [5, 10, 15, 30, 60];
export const SNOOZES = [5, 10, 15];
export const RINGS = [1, 5, 10];
export const MORNINGS = [7, 8, 9];
export const HEADS = [15, 30, 60, 120];

export type Prefs = Partial<Pick<AlarmState, 'on' | 'off' | 'muted' | 'ratedOnly' | 'lead' | 'snooze' | 'ringFor' | 'notif' | 'heads' | 'morningOn' | 'morning'>>;

export interface ContestAlarms {
  state(): Promise<AlarmState>;
  refresh(): Promise<AlarmState>;
  set(prefs: Prefs): Promise<AlarmState>;
  allowNotify(): Promise<AlarmState>;
  allowFullScreen(): Promise<AlarmState>;
  /** Android: downloads the release's .apk inside the app and opens Android's installer. Rejects with the reason. */
  install(o: { url: string }): Promise<void>;
  addListener(event: 'install', f: (p: { part: number }) => void): Promise<{ remove(): Promise<void> }>; // 0 to 1
}

export const keyOf = (c: PhoneContest) => `${c.platform}:${c.id}`;
/** "Rated only" keeps a contest known to be rated; unknown goes with unrated, as on the laptop's Contests page */
export const keeps = (s: Pick<AlarmState, 'off' | 'ratedOnly'>, c: PhoneContest) => !s.off.includes(c.platform) && (!s.ratedOnly || c.rated === true);

export const Alarms = registerPlugin<ContestAlarms>('ContestAlarms', { web: () => import('./web').then((m) => m.web) });
