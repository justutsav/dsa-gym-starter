// The weekly set (docs/superpowers/specs/2026-12-13-weekly-set-design.md): from Friday 18:00 the coach makes a few
// problems from what he has studied, shown in their own view and never in Problems. This file decides which week it
// is and whether a set is due; the server asks the coach (server/index.ts) and the coach writes the problems with
// `--set <key>` (shared/cli.ts).
import { isoLocal, P, readJson, writeJson } from './store';

const MIN_SOLVED = 3; // a set is made from what he has practised
const MAX_ASKS = 3; // per week: a coach that fails three times is not asked again until next Friday
const ASK_GAP_MS = 30 * 60000;

/** The week's key: the local date of the Friday whose 18:00 began it ("show me after 6pm from friday itself", 2026-12-13). */
export function weekKey(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let back = (d.getDay() + 2) % 7; // days since Friday (getDay: 5)
  if (back === 0 && now.getHours() < 18) back = 7;
  d.setDate(d.getDate() - back);
  return isoLocal(d).slice(0, 10);
}

/** Whether to ask the coach for this week's set now. `keys`: the set keys his problems carry (a draft counts);
 *  `requests`: when the coach was asked for this week's set. */
export function weeklyDue(i: { now: Date; enabled: boolean; solved: number; keys: string[]; requests: string[] }): { due: boolean; key: string; code: WeeklyCode; why: string } {
  const key = weekKey(i.now);
  const no = (code: WeeklyCode, why: string) => ({ due: false, key, code, why });
  if (!i.enabled) return no('off', 'switched off');
  if (i.solved < MIN_SOLVED) return no('few', `fewer than ${MIN_SOLVED} problems solved`);
  if (i.keys.includes(key)) return no('made', 'this week has its set');
  if (i.requests.length >= MAX_ASKS) return no('capped', `asked ${MAX_ASKS} times this week`);
  const last = i.requests.length ? new Date(i.requests[i.requests.length - 1]).getTime() : -Infinity;
  if (i.now.getTime() - last < ASK_GAP_MS) return no('wait', 'asked less than 30 minutes ago');
  return { due: true, key, code: 'due', why: 'due' };
}
/** Why a set is or is not due, for the page: it picks what the Weekly view shows from it. */
export type WeeklyCode = 'due' | 'off' | 'few' | 'made' | 'capped' | 'wait';

/** A set key from the coach (`--set`): the Friday's date. */
export function checkSetKey(set: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(set)) throw new Error(`set must be a date YYYY-MM-DD (the week's Friday), got "${set}"`);
  return set;
}

export interface WeeklyState { requests: Record<string, string[]> }

/** A broken file counts as no asks: boot reads it, and at worst the coach is asked once more. */
export function loadWeekly(): WeeklyState {
  let s: Partial<WeeklyState> | null = null;
  try {
    s = readJson<Partial<WeeklyState> | null>(P.data('weekly.json'), null);
  } catch {
    /* the next ask writes a good one */
  }
  return { requests: s && typeof s.requests === 'object' && s.requests ? s.requests : {} };
}

export function recordRequest(key: string, at: Date): void {
  const s = loadWeekly();
  s.requests[key] = [...(s.requests[key] ?? []), isoLocal(at)];
  writeJson(P.data('weekly.json'), s);
}
