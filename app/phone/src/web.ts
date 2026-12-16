// A stand-in for the Android plugin in a browser (vite dev, test/ui/check-phone.js): made-up contests around now.
// localStorage 'phone.fixture' (JSON) replaces any field of AlarmState; his choices (set) are kept in 'phone.prefs', as the
// phone keeps them, so they outlive a reload. localStorage 'phone.slow' (ms) is how long set takes to answer: an iPhone
// books every reminder again first. It never rings and never notifies.
import { type AlarmState, type ContestAlarms, type Prefs, type PhoneContest } from './alarms';

const M = 60000;
const PREFS = 'phone.prefs';
const KEPT = ['on', 'off', 'muted', 'ratedOnly', 'lead', 'snooze', 'ringFor', 'notif', 'heads', 'morningOn', 'morning'] as const;

function made(): AlarmState {
  const now = Date.now();
  const c = (platform: string, id: string, name: string, inMin: number, minutes: number, rated: boolean | null): PhoneContest =>
    ({ platform, id, name, start: now + inMin * M, minutes, url: `https://example.com/${id}`, rated });
  const base: AlarmState = {
    at: now - 5 * M, errors: {}, on: true, off: [], muted: [], ratedOnly: false, lead: 15, snooze: 5, ringFor: 10,
    notif: true, heads: 60, morningOn: true, morning: 8, h12: false, perms: { notify: false, fullScreen: true },
    list: [
      c('hackerrank', 'rl-gym', 'RL Gym Hackathon', -3000, 19200, null),
      c('leetcode', 'weekly-contest-532', 'Weekly Contest 532', 10, 90, true),
      c('codechef', 'START269', 'Starters 269 (Rated till 5 stars)', 50, 120, true),
      c('codeforces', '2100', 'Codeforces Round 990 (Div. 2)', 1440 + 120, 120, true),
      c('codeforces', '2101', 'Northern Eurasia Finals (Unrated, Online Mirror)', 2 * 1440 + 300, 300, false),
      c('codechef', 'DSAMONDAY033', 'Monday Munch - DSA Challenge 033', 3 * 1440, 180, null),
      c('leetcode', 'biweekly-contest-198', 'Biweekly Contest 198', 6 * 1440, 90, true),
    ],
  };
  const read = (k: string) => {
    try {
      return JSON.parse(localStorage.getItem(k) ?? '{}');
    } catch {
      return {};
    }
  };
  return { ...base, ...read('phone.fixture'), ...read(PREFS) };
}

let s: AlarmState | null = null;
const listeners = new Set<(p: { part: number }) => void>();
const now = () => (s ??= made());

function set(prefs: Prefs) {
  s = { ...now(), ...prefs };
  const kept: Partial<AlarmState> = {};
  for (const k of KEPT) (kept as any)[k] = s[k];
  localStorage.setItem(PREFS, JSON.stringify(kept));
  return now();
}

export const web: ContestAlarms = {
  state: async () => now(),
  refresh: async () => (s = { ...now(), at: Date.now() }, now()),
  set: async (prefs) => {
    const st = set(prefs);
    await new Promise((r) => setTimeout(r, Number(localStorage.getItem('phone.slow'))));
    return st;
  },
  allowNotify: async () => (s = { ...now(), perms: { ...now().perms, notify: true }, ...(now().ios && { ios: { ...now().ios!, notes: true } }) }, now()),
  allowFullScreen: async () => (s = { ...now(), perms: { ...now().perms, fullScreen: true } }, now()),
  // the real install asks Android's installer; here the download is only pretended, in two steps
  install: ({ url }) => new Promise<void>((resolve, reject) => {
    const k = url.includes('slow') ? 10 : 1; // 'slow' in the url: a download that is still running when the sheet is reopened
    if (url.includes('fail')) return setTimeout(() => reject(new Error('no internet')), 300);
    setTimeout(() => listeners.forEach((f) => f({ part: 0.4 })), 100 * k);
    setTimeout(() => { listeners.forEach((f) => f({ part: 1 })); resolve(); }, 400 * k);
  }),
  addListener: async (_event, f) => {
    listeners.add(f);
    return { remove: async () => { listeners.delete(f); } };
  },
};
