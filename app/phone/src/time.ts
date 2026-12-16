// Times and day words, spelled by hand so they follow the phone's own clock setting (clock.h12), not the locale.
export const clock = { h12: false }; // set from AlarmState.h12 before each render

const M = 60000;
const DAY = 86400000;
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
/** calendar days from today's midnight to that day's midnight: 0 today, 1 tomorrow */
export const daysTo = (ms: number, now: number) => Math.round((midnight(ms) - midnight(now)) / DAY);

/** "20:00" or "8:00 PM" */
export function hhmm(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return clock.h12 ? `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}` : `${String(h).padStart(2, '0')}:${mm}`;
}
/** a morning hour (7, 8, 9) as the phone shows a clock time */
export const hourOf = (h: number) => hhmm(new Date(2026, 0, 1, h).getTime());
/** "8:00 to 10:00 PM": AM or PM once when both ends share it; a run of more than a day ends on its date: "8:00 PM to Mon 22 Dec" */
export function range(a: number, b: number): string {
  if (b - a > 1440 * M) return `${hhmm(a)} to ${fullDay(b)}`;
  const [x, y] = [hhmm(a), hhmm(b)];
  return clock.h12 && x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)} to ${y}` : `${x} to ${y}`;
}
/** "44 min", "17 h 44 min", "2 d 22 h" */
export function span(ms: number): string {
  const m = Math.max(0, Math.ceil(ms / M));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  const h = Math.floor((m % 1440) / 60);
  return `${Math.floor(m / 1440)} d${h ? ` ${h} h` : ''}`;
}
/** a reminder's distance before the start: "15 min", "1 h" */
export const lead = (min: number) => (min < 60 ? `${min} min` : `${min / 60} h`);

export const dateOf = (ms: number) => `${new Date(ms).getDate()} ${MON[new Date(ms).getMonth()]}`;
export const fullDay = (ms: number) => `${WD[new Date(ms).getDay()]} ${dateOf(ms)}`;
/** "Today", "Tomorrow", "Saturday" within a week, then the date */
export function dayWord(ms: number, now: number): string {
  const d = daysTo(ms, now);
  return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d < 7 ? WDL[new Date(ms).getDay()] : fullDay(ms);
}
export const inDays = (ms: number, now: number) => `in ${daysTo(ms, now)} days`;
