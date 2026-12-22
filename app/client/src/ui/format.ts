// Text forms shared by every view (the same as the final design's build.js).
const TOPIC_NAME: Record<string, string> = { 'queue-deque': 'Queue, deque', bst: 'BST', dsu: 'DSU', 'dp-1d': 'DP 1D', 'dp-2d': 'DP 2D' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "binary-search" -> "Binary search"; a few fixed names (BST, DSU, DP 1D...). */
export const topicName = (t: string) => TOPIC_NAME[t] ?? (t ? t[0].toUpperCase() + t.slice(1).replace(/-/g, ' ') : t);

/** A running counter: m:ss under an hour, then h:mm:ss. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** "21 Sep 19:03" in local time. */
export function dayTime(ts: string | number | Date): string {
  const d = new Date(ts);
  return `${d.getDate()} ${MON[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "Fri 18 Dec" from a local date "2026-12-18" (a weekly set's key), `plus` days later. */
export function weekDay(key: string, plus = 0): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(y, m - 1, d + plus);
  return `${DAY[t.getDay()]} ${t.getDate()} ${MON[t.getMonth()]}`;
}
