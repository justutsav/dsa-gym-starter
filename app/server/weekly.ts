// The weekly set's server side (docs/superpowers/specs/2026-12-13-weekly-set-design.md): what the page is told about
// this week, the minute tick that asks the coach from Friday 18:00, and the page's button. Asking is typing
// `/gym-weekly <key>` into the coach, the way Hint and Review reach it (coach.request).
import { loadStats } from '../shared/stats';
import { listProblems, loadConfig } from '../shared/store';
import { type WeeklyCode, loadWeekly, recordRequest, weekKey, weeklyDue } from '../shared/weekly';

const QUIET_MS = Number(process.env.GYM_UPDATE_QUIET_MS) || 45000; // the update restart's rule: not while he types or clicks

/** The part of the coach this file needs (CoachApi in server/index.ts). */
export interface WeeklyCoach {
  status(): { available: boolean; busy: boolean; running?: boolean; ready?: boolean; draft?: boolean; pending?: string[] };
  request(kind: string, text: string): void;
}

/** The button's request cannot be met; the message is for him. */
export class WeeklyRefused extends Error {}

/** This week for the page: its key, whether its set is due or why not, when the coach was last asked for it, and whether
 *  the app asks by itself. Only Claude Code's hooks say when the coach is busy: for another agent the command could land
 *  in a running turn, so nothing is sent unasked and the page shows a button. */
export function weeklyState(now: Date, rows: { status: string }[] = loadStats().problems): { key: string; code: WeeklyCode; asked: string | null; auto: boolean } {
  const cfg = loadConfig();
  const requests = loadWeekly().requests[weekKey(now)] ?? [];
  const { key, code } = weeklyDue({
    now, enabled: cfg.weeklySet, requests,
    solved: rows.filter((p) => p.status === 'solved').length,
    keys: listProblems().flatMap((m) => m.set ?? []), // a draft counts: the coach is at work on the set
  });
  return { key, code, asked: requests[requests.length - 1] ?? null, auto: cfg.agent === 'claude' };
}

function ask(now: Date, key: string, coach: WeeklyCoach): string {
  recordRequest(key, now);
  coach.request('weekly', `/gym-weekly ${key}`);
  return key;
}

/** Once a minute: asks for this week's set when it is due and nothing would be disturbed. `his.draft`: a message stands
 *  unsent in a chat box; the terminal's is the coach's to know. Returns the key asked for. */
export function weeklyTick(now: Date, coach: WeeklyCoach, his: { idleMs: number; draft: boolean }): string | null {
  const w = weeklyState(now);
  if (w.code !== 'due' || !w.auto) return null;
  const c = coach.status();
  if (!c.available || c.running === false || !c.ready || c.busy || c.pending?.length) return null;
  if (his.idleMs < QUIET_MS || his.draft || c.draft) return null; // never into a message he is writing
  return ask(now, w.key, coach);
}

/** The page's button: asks now, whatever the agent and however often the tick has asked. */
export function weeklyMake(now: Date, coach: WeeklyCoach): string {
  const w = weeklyState(now);
  if (w.code === 'off') throw new WeeklyRefused('The weekly set is switched off.');
  if (w.code === 'made') throw new WeeklyRefused('This week already has its set.');
  if (w.code === 'few') throw new WeeklyRefused('A set is made from what you have practised: solve three problems first.');
  if (!coach.status().available) throw new WeeklyRefused('The coach is not running.');
  return ask(now, w.key, coach);
}
