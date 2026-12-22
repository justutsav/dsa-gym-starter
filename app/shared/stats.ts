// Every number on the dashboard and in `gym stats` comes from computeStats, so they cannot disagree.
import { Outside, PLATFORMS, loadOutside } from './outside';
import { type SolvedDay, solvedByDay } from './solved';
import {
  Config, GymEvent, Meta, Mistake, Submission, Taxonomy, allTopics, localDay,
  listProblems, loadConfig, loadEvents, loadMistakes, loadSubmissions, loadTaxonomy,
} from './store';

export type ProblemStatus = 'new' | 'attempted' | 'solved' | 'studied';

export interface ProblemRow {
  id: string;
  title: string;
  topic: string;
  topics: string[];
  level: number;
  status: ProblemStatus;
  verdict: string | null; // latest verdict
  score: number | null; // fixed at the first AC; 0 when studied
  wrong: number; // failed submissions before the first AC (CE not counted)
  submissions: number;
  hints: number; // highest hint level used before the first AC
  reveals: number;
  firstAcTs: string | null;
  timeToAcSec: number | null;
  firstActivity: string | null;
  lastActivity: string | null;
  source: Meta['source'] | null;
  origin: Meta['origin'] | null;
  set: string | null; // a weekly set's key (shared/weekly.ts); null for a problem of the Problems list
}

export interface TopicRow {
  topic: string;
  group: string;
  mastery: number;
  practised: boolean;
  solved: number;
  attempted: number;
  problems: number; // every problem in this topic, opened or not
  firstTryRate: number | null; // share of solved problems with no wrong submission
  avgWrong: number | null;
  lastPractised: string | null;
  stale: boolean;
  byLevel: number[]; // solved at level 1..5
  byLevelTotal: number[]; // problems at level 1..5
}

export interface MistakeRow {
  tag: string;
  meaning: string;
  total: number;
  last14: number;
  prev14: number;
  lastSeen: string | null;
  trend: 'up' | 'down' | 'flat';
  status: 'active' | 'fading' | 'fixed';
}

export interface Stats {
  generatedAt: string;
  problems: ProblemRow[];
  topics: TopicRow[];
  /** `days`: the gym's submissions per local day. `accepted`: its Accepted submissions per local day.
   *  `outside`: the same two for each linked platform (shared/outside.ts), on the days that platform counts by.
   *  The streaks and `lastAccepted` count the gym and every platform.
   *  `acceptedFrom`: a platform's `accepted` is whole from this day on (null: on every day); before it, a day with
   *  submissions has at least the accepted listed, and none listed means not known, never 0. */
  calendar: {
    days: Record<string, number>; accepted: Record<string, number>; lastAccepted: string | null; currentStreak: number; longestStreak: number;
    outside: { id: string; name: string; note: string | null; handle: string; at: string | null; error: string | null; days: Record<string, number>; accepted: Record<string, number>; acceptedFrom: string | null }[];
    /** The SmartInterviews problems solved on each day (shared/solved.ts). */
    solved: Record<string, SolvedDay>;
  };
  /** Mean score of the solved problems, rounded; null when nothing is solved. */
  avgScoreSolved: number | null;
  mistakes: MistakeRow[];
  /** Mistakes per calendar week (weeks start on Monday), oldest week first. */
  mistakeWeeks: { weekStarts: string[]; rows: { tag: string; counts: number[]; older: number }[] }; // older: before the first week
  lacking: string[];
}

export interface StatsInput {
  problems: Meta[];
  submissions: Submission[];
  events: GymEvent[];
  mistakes: Mistake[];
  taxonomy: Taxonomy;
  config: Config;
  outside?: Outside;
  now?: Date;
}

const DAY = 86400000;
const daysBetween = (a: string | Date, b: Date) => (b.getTime() - new Date(a).getTime()) / DAY;

function dayShift(day: string, delta: number): string {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function computeStats(input: StatsInput): Stats {
  const { submissions, events, mistakes, taxonomy, config } = input;
  const now = input.now ?? new Date();
  const sc = config.scoring;

  // ---- per problem ----
  const rows: ProblemRow[] = input.problems
    .filter((m) => m.status !== 'draft')
    .map((m) => {
      const subs = submissions.filter((s) => s.problem === m.id).sort((a, b) => a.n - b.n);
      const evs = events.filter((e) => 'problem' in e && e.problem === m.id);
      // a problem from another site has that page's samples only (shared/companion.ts): a pass on them is not a solve
      const firstAc = m.origin ? null : subs.find((s) => s.verdict === 'AC') ?? null;
      const before = (ts: string) => !firstAc || ts <= firstAc.ts;
      const viewed = evs.find((e) => e.type === 'solution-viewed' && before(e.ts)) ?? null;
      const gaveUp = !!viewed && (!firstAc || viewed.ts < firstAc.ts);
      const wrong = subs.filter((s) => s.verdict !== 'AC' && s.verdict !== 'CE' && (!firstAc || s.n < firstAc.n)).length;
      const hints = Math.max(0, ...evs.filter((e) => e.type === 'hint' && before(e.ts)).map((e) => (e as any).level as number));
      const reveals = evs.filter((e) => e.type === 'reveal' && before(e.ts)).length;

      let status: ProblemStatus = 'new';
      if (gaveUp) status = 'studied';
      else if (firstAc) status = 'solved';
      else if (subs.length) status = 'attempted';

      let score: number | null = null;
      if (status === 'studied') score = 0;
      else if (firstAc) {
        const hintCost = sc.hintPenalty[Math.min(hints, sc.hintPenalty.length - 1)] ?? 0;
        score = Math.max(sc.minScore, 100 - sc.wrongPenalty * wrong - hintCost - sc.revealPenalty * reveals);
      }
      const times = [...subs.map((s) => s.ts), ...evs.map((e) => e.ts)].sort();
      return {
        id: m.id,
        title: m.title,
        topic: m.topics[0] ?? '', // none on a problem from another site
        topics: m.topics,
        level: m.level,
        status,
        verdict: subs.length ? subs[subs.length - 1].verdict : null,
        score,
        wrong,
        submissions: subs.length,
        hints,
        reveals,
        firstAcTs: firstAc?.ts ?? null,
        timeToAcSec: firstAc ? firstAc.secondsSinceOpen : null,
        firstActivity: times[0] ?? null,
        lastActivity: times[times.length - 1] ?? null,
        source: m.source ?? null,
        origin: m.origin ?? null,
        set: m.set ?? null,
      };
    });

  // ---- per topic ----
  const topics: TopicRow[] = taxonomy.topicGroups.flatMap((g) =>
    g.topics.map((topic) => {
      const mine = rows.filter((r) => r.topics.includes(topic));
      const touched = mine.filter((r) => r.status !== 'new');
      const solved = mine.filter((r) => r.status === 'solved');
      let credit = 0;
      for (const r of solved) {
        const decay = Math.pow(0.5, Math.max(0, daysBetween(r.firstAcTs!, now)) / sc.halfLifeDays);
        credit += r.level * (r.score! / 100) * decay * (r.topic === topic ? 1 : 0.5);
      }
      const last = touched.map((r) => r.lastActivity!).sort().pop() ?? null;
      const byLevel = [1, 2, 3, 4, 5].map((lv) => solved.filter((r) => r.level === lv).length);
      return {
        topic,
        group: g.group,
        mastery: Math.round(100 * (1 - Math.exp(-credit / sc.masteryScale))),
        practised: touched.length > 0,
        solved: solved.length,
        attempted: touched.length,
        problems: mine.length,
        firstTryRate: solved.length ? solved.filter((r) => r.wrong === 0).length / solved.length : null,
        avgWrong: solved.length ? solved.reduce((a, r) => a + r.wrong, 0) / solved.length : null,
        lastPractised: last,
        stale: !!last && daysBetween(last, now) > sc.staleDays,
        byLevel,
        byLevelTotal: [1, 2, 3, 4, 5].map((lv) => mine.filter((r) => r.level === lv).length),
      };
    }),
  );

  // ---- calendar ----
  const days: Record<string, number> = {};
  for (const s of submissions) days[localDay(s.ts)] = (days[localDay(s.ts)] ?? 0) + 1;
  const accepted: Record<string, number> = {};
  const samplesOnly = new Set(input.problems.filter((m) => m.origin).map((m) => m.id));
  for (const s of submissions) if (s.verdict === 'AC' && !samplesOnly.has(s.problem)) accepted[localDay(s.ts)] = (accepted[localDay(s.ts)] ?? 0) + 1;
  const outside = PLATFORMS.flatMap(({ id, name, note }) => {
    const p = input.outside?.[id];
    if (!p) return [];
    const ok: Record<string, number> = {};
    for (const day of Object.values(p.ac)) ok[day] = (ok[day] ?? 0) + 1;
    return [{ id, name, note, handle: p.handle, at: p.at, error: p.error, days: p.days, accepted: ok, acceptedFrom: p.acFrom ?? null }];
  });
  // a day with a submission anywhere keeps the streak (owner, 2026-12-12); mastery and scores stay the gym's own
  const anyDay = new Set([days, ...outside.map((o) => o.days)].flatMap((d) => Object.keys(d)));
  const sorted = [...anyDay].sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev && dayShift(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  const today = localDay(now);
  let cursor = anyDay.has(today) ? today : dayShift(today, -1); // today not yet practised does not break the streak
  let current = 0;
  while (anyDay.has(cursor)) {
    current++;
    cursor = dayShift(cursor, -1);
  }

  // ---- mistakes ----
  const solvedTimes = rows.filter((r) => r.status === 'solved').map((r) => r.firstAcTs!).sort();
  const mistakeRows: MistakeRow[] = taxonomy.mistakeTags
    .map(({ tag, meaning }) => {
      const mine = mistakes.filter((m) => m.tag === tag);
      const age = (m: Mistake) => daysBetween(m.ts, now);
      const last14 = mine.filter((m) => age(m) <= 14).length;
      const prev14 = mine.filter((m) => age(m) > 14 && age(m) <= 28).length;
      const lastSeen = mine.map((m) => m.ts).sort().pop() ?? null;
      // fixed: his last 5 solved problems all came after the last time this was seen
      const solvedSince = lastSeen ? solvedTimes.filter((t) => new Date(t) > new Date(lastSeen)).length : 0;
      const status: MistakeRow['status'] = solvedSince >= 5 ? 'fixed' : last14 > 0 ? 'active' : 'fading';
      const trend: MistakeRow['trend'] = last14 > prev14 ? 'up' : last14 < prev14 ? 'down' : 'flat';
      return { tag, meaning, total: mine.length, last14, prev14, lastSeen, trend, status };
    })
    .filter((m) => m.total > 0)
    .sort((a, b) => b.last14 - a.last14 || b.total - a.total || a.tag.localeCompare(b.tag));

  // ---- mistakes per week, for the last 12 calendar weeks ----
  const monday = (day: string) => dayShift(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const thisWeek = monday(localDay(now));
  const weekStarts = Array.from({ length: 12 }, (_, i) => dayShift(thisWeek, 7 * (i - 11)));
  const mistakeWeeks = {
    weekStarts,
    rows: mistakeRows.map((r) => {
      const counts = weekStarts.map(() => 0);
      let older = 0;
      for (const m of mistakes) {
        if (m.tag !== r.tag) continue;
        const i = weekStarts.indexOf(monday(localDay(m.ts)));
        if (i >= 0) counts[i]++;
        else if (localDay(m.ts) < weekStarts[0]) older++;
      }
      return { tag: r.tag, counts, older };
    }),
  };

  const solvedScores = rows.filter((r) => r.status === 'solved').map((r) => r.score!);

  // ---- where you lack: three plain lines, no AI ----
  const practised = topics.filter((t) => t.practised).sort((a, b) => a.mastery - b.mastery);
  const never = topics.filter((t) => !t.practised);
  const active = mistakeRows.filter((m) => m.status === 'active');
  const lacking = [
    practised.length
      ? `Weakest practised topics: ${practised.slice(0, 3).map((t) => `${t.topic} (${t.mastery})`).join(', ')}.`
      : 'Weakest practised topics: none practised yet.',
    never.length
      ? `Never tried: ${never.slice(0, 6).map((t) => t.topic).join(', ')}${never.length > 6 ? `, and ${never.length - 6} more` : ''}.`
      : 'Never tried: nothing. Every topic has been attempted.',
    active.length
      ? `Top active mistakes: ${active.slice(0, 3).map((m) => `${m.tag} (${m.total})`).join(', ')}.`
      : 'Top active mistakes: none in the last 14 days.',
  ];

  return {
    generatedAt: now.toISOString(),
    problems: rows,
    topics,
    calendar: {
      days, accepted, lastAccepted: [accepted, ...outside.map((o) => o.accepted)].flatMap((d) => Object.keys(d)).sort().pop() ?? null,
      currentStreak: current, longestStreak: longest, outside,
      solved: solvedByDay(input.outside?.smartinterviews),
    },
    avgScoreSolved: solvedScores.length ? Math.round(solvedScores.reduce((a, b) => a + b, 0) / solvedScores.length) : null,
    mistakes: mistakeRows,
    mistakeWeeks,
    lacking,
  };
}

export function loadStats(now?: Date): Stats {
  return computeStats({
    problems: listProblems(),
    submissions: loadSubmissions(),
    events: loadEvents(),
    mistakes: loadMistakes(),
    taxonomy: loadTaxonomy(),
    config: loadConfig(),
    outside: loadOutside(),
    now,
  });
}

/** Text form for the coach (`gym stats`). */
export function formatStats(s: Stats, topic?: string): string {
  const out: string[] = [];
  const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 100)}%`);
  const topics = topic ? s.topics.filter((t) => t.topic === topic) : s.topics;
  out.push('TOPICS (mastery 0-100)');
  for (const t of topics.filter((x) => x.practised)) {
    out.push(
      `  ${t.topic}: mastery ${t.mastery}, solved ${t.solved}/${t.attempted} attempted, first-try ${pct(t.firstTryRate)}, ` +
        `avg wrong ${t.avgWrong === null ? '-' : t.avgWrong.toFixed(1)}, by level ${t.byLevel.join('/')}, ` +
        `last ${t.lastPractised ? localDay(t.lastPractised) : '-'}${t.stale ? ' (stale)' : ''}`,
    );
  }
  const never = topics.filter((x) => !x.practised).map((x) => x.topic);
  if (never.length) out.push(`  never practised: ${never.join(', ')}`);

  const probs = topic ? s.problems.filter((p) => p.topics.includes(topic)) : s.problems;
  out.push('', 'PROBLEMS');
  for (const p of probs) {
    out.push(
      `  ${p.id} [${p.origin ? `from ${p.origin.site}, samples only, not scored` : `${p.topic} L${p.level}`}] ${p.status}` +
        (p.score !== null ? `, score ${p.score}` : '') +
        `, wrong ${p.wrong}, hints ${p.hints}, reveals ${p.reveals}` +
        (p.lastActivity ? `, last ${localDay(p.lastActivity)}` : '') +
        `, title "${p.title}"` +
        (p.set ? ` [weekly ${p.set}]` : ''),
    );
  }
  if (!probs.length) out.push('  (none)');

  if (!topic) {
    out.push('', 'MISTAKES (total / last 14 days / status)');
    for (const m of s.mistakes) {
      out.push(`  ${m.tag}: ${m.total} / ${m.last14} / ${m.status}, last ${m.lastSeen ? localDay(m.lastSeen) : '-'}, trend ${m.trend}`);
    }
    if (!s.mistakes.length) out.push('  (none)');
    out.push('', `STREAK current ${s.calendar.currentStreak}, longest ${s.calendar.longestStreak}, last accepted ${s.calendar.lastAccepted ?? '-'}`);
    out.push(`AVERAGE SCORE of solved problems ${s.avgScoreSolved ?? '-'}`);
    out.push('', 'WHERE YOU LACK', ...s.lacking.map((l) => '  ' + l));
  }
  return out.join('\n');
}

export { allTopics };
