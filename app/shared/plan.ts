// The coach's plan: stages in order, each with its problems (data/plan.json, written by `gym plan set` only).
// The app reads what to do now from it, so Problems, the Dashboard, the clock and the map never disagree with the coach.
import fs from 'node:fs';
import { P, allTopics, isoLocal, listProblems, loadSubmissions, loadTaxonomy, readJson, writeJson } from './store';
import type { ProblemRow } from './stats';

export interface Plan {
  ts: string; // set or last changed
  why: string; // the coach's one line: why this order now
  stages: { name: string; problems: string[] }[];
  since: Record<string, string>; // problem -> when it came into the plan: one he was shown the answer to counts as done once he solves it after this
}
/** What the window draws. `now`: the first problem not done, or null when the stage he is in has no problem yet. */
export interface PlanView {
  ts: string; why: string;
  stages: { name: string; topic: string | null; done: boolean; problems: { id: string; title: string; done: boolean }[] }[];
  at: number; // the stage he is in; stages.length when all are done
  now: string | null;
}

const file = () => P.data('plan.json');
export const loadPlan = () => readJson<Plan | null>(file(), null);
export const clearPlan = () => fs.rmSync(file(), { force: true });

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** 'Recursion: p0023 p0007' -> a stage. A problem is named by its id or its p-number. Throws with every mistake named. */
export function setPlan(why: string, args: string[]): Plan {
  const bad: string[] = [];
  const all = listProblems().filter((m) => m.status === 'ready');
  const seen = new Set<string>();
  const stages = args.map((a) => {
    const [, name, rest = ''] = /^([^:]*)(?::([\s\S]*))?$/.exec(a)!;
    if (!name.trim() || name.trim().length > 32) bad.push(`"${name.trim()}": a stage needs a name of at most 32 characters, then a colon and its problems`);
    if (/\bp\d{4}/.test(name)) bad.push(`"${name.trim()}": problem ids go after a colon, as in 'Recursion: p0023 p0007'`);
    const problems = rest.split(/[\s,]+/).filter(Boolean).flatMap((ref) => {
      const m = all.find((x) => x.id === ref || x.id.slice(0, 5) === ref);
      if (!m) bad.push(`no ready problem "${ref}" (gym stats lists them)`);
      else if (m.set) bad.push(`${m.id} is in a weekly set: those stay in Weekly, never in the plan`);
      else if (seen.has(m.id)) bad.push(`${m.id} is in the plan twice`);
      else {
        seen.add(m.id);
        return [m.id];
      }
      return [];
    });
    return { name: name.trim(), problems };
  });
  if (!stages.length || stages.length > 14) bad.push('a plan has 1 to 14 stages');
  if (!why.trim() || why.trim().length > 140) bad.push('--why is one sentence of at most 140 characters: why this order now');
  if (/\bp\d{4}/.test(why)) bad.push('--why is read by him: name problems by title, not by id');
  if (bad.length) throw new Error(bad.join('\n- '));
  const ts = isoLocal();
  const old = loadPlan()?.since ?? {};
  const plan: Plan = { ts, why: why.trim(), stages, since: Object.fromEntries([...seen].map((id) => [id, old[id] ?? ts])) };
  writeJson(file(), plan);
  return plan;
}

export function viewPlan(plan: Plan | null, problems: Pick<ProblemRow, 'id' | 'title' | 'status'>[], accepted: { problem: string; ts: string }[], topics: string[]): PlanView | null {
  if (!plan) return null;
  const row = new Map(problems.map((p) => [p.id, p]));
  const stages = plan.stages.map((s) => {
    const ps = s.problems.flatMap((id) => { // a problem deleted or archived since is left out
      const p = row.get(id);
      return p ? [{ id, title: p.title, done: p.status === 'solved' || accepted.some((a) => a.problem === id && Date.parse(a.ts) >= Date.parse(plan.since[id] ?? plan.ts)) }] : [];
    });
    return { name: s.name, topic: topics.includes(slug(s.name)) ? slug(s.name) : null, done: ps.length > 0 && ps.every((p) => p.done), problems: ps };
  });
  const open = stages.findIndex((s) => !s.done);
  const at = open < 0 ? stages.length : open;
  return { ts: plan.ts, why: plan.why, stages, at, now: stages[at]?.problems.find((p) => !p.done)?.id ?? null };
}

/** The plan as it stands. A file that cannot be read is no plan: the window must open. */
export function planView(problems: Pick<ProblemRow, 'id' | 'title' | 'status'>[]): PlanView | null {
  try {
    return viewPlan(loadPlan(), problems, loadSubmissions().filter((s) => s.verdict === 'AC'), allTopics(loadTaxonomy()));
  } catch {
    return null;
  }
}

/** For the coach: the whole plan (`gym plan`), or one line of it (every message's context). */
export function formatPlan(v: PlanView): string {
  const out = [`THE PLAN (he sees it on top of Problems). Set ${v.ts}. Why: ${v.why}`];
  v.stages.forEach((s, i) => {
    out.push(`${i + 1}. ${s.name}${s.done ? ' (done)' : i === v.at ? ' (he is here)' : ''}${s.problems.length ? '' : ': no problem yet'}`);
    for (const p of s.problems) out.push(`   ${p.done ? 'done' : p.id === v.now ? 'NOW ' : '    '} ${p.id} "${p.title}"`);
  });
  return out.join('\n');
}
export function planLine(v: PlanView | null): string {
  if (!v) return "[gym] No plan is set, so the app cannot tell him what to do now. Once you two agree what comes next: gym plan set (gym-plan skill).";
  const s = v.stages[v.at];
  const now = !s ? 'every stage is done: agree on a new one' : v.now ? `${s.name}, "${s.problems.find((p) => p.id === v.now)!.title}"` : `${s.name}, which has no open problem: add one to it`;
  return `[gym] The plan he sees in the app: ${now}. If what comes next changes in this turn, run gym plan set in this turn (gym plan shows it).`;
}
