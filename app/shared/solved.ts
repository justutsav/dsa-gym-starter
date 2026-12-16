// The problems solved on each day as page links, for the dashboard's list to copy (owner, 2026-12-16).
import { PLATFORMS, type Outside, type PlatformId } from './outside';
import { type Meta, type Submission, localDay } from './store';

/** One day's solves. `links`: each problem once. `more`: the solves with no known page, in words. */
export interface SolvedDay { links: string[]; more: string[] }

/** Where an accepted submission's problem is. CodeChef's and HackerRank's keys name the problem; the others
 *  give it with the submission (`links`), and one synced before the links were kept has none. */
function urlOf(id: PlatformId, key: string): string | null {
  if (id === 'codechef') return `https://www.codechef.com/problems/${key.slice(key.lastIndexOf(' ') + 1)}`;
  if (id === 'hackerrank') {
    const [contest, slug] = key.split('/');
    return `https://www.hackerrank.com/${contest === 'master' ? '' : `contests/${contest}/`}challenges/${slug}${contest === 'master' ? '/problem' : ''}`;
  }
  return null;
}

export function solvedByDay(problems: Meta[], submissions: Submission[], outside: Outside = {}): Record<string, SolvedDay> {
  const days: Record<string, { links: Set<string>; more: Set<string> }> = {};
  const on = (day: string) => (days[day] ??= { links: new Set(), more: new Set() });
  const metas = new Map(problems.map((m) => [m.id, m]));
  for (const s of submissions) {
    const m = metas.get(s.problem);
    if (s.verdict !== 'AC' || !m || m.origin) continue; // origin: that page's samples only, a pass is not a solve
    if (m.source) on(localDay(s.ts)).links.add(m.source.url);
    else on(localDay(s.ts)).more.add(m.title);
  }
  for (const { id, name } of PLATFORMS) {
    const p = outside[id];
    if (!p) continue;
    const unknown: Record<string, Set<string>> = {};
    for (const [key, acDay] of Object.entries(p.ac)) {
      const url = p.links?.[key]?.url ?? urlOf(id, key);
      if (url) on(p.links?.[key]?.day ?? acDay).links.add(url);
      else (unknown[acDay] ??= new Set()).add(key.split('@')[0]); // SmartInterviews: "<problem>@<time>"
    }
    for (const [day, keys] of Object.entries(unknown)) on(day).more.add(`${keys.size} accepted on ${name}`);
  }
  return Object.fromEntries(Object.entries(days).map(([d, x]) => [d, { links: [...x.links], more: [...x.more] }]));
}
