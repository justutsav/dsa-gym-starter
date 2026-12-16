// The SmartInterviews problems solved on each day as page links, for the dashboard's list to copy (owner, 2026-12-16).
import type { PlatformData } from './outside';

/** One day's solves, each problem once. `noLink`: how many more were read before their page was kept. */
export interface SolvedDay { links: string[]; noLink: number }

export function solvedByDay(si: PlatformData | undefined): Record<string, SolvedDay> {
  const days: Record<string, Map<string, string | undefined>> = {}; // problem -> its page
  for (const [key, day] of Object.entries(si?.ac ?? {})) {
    const problem = key.split('@')[0], of = (days[day] ??= new Map()); // the key is "<problem>@<time>"
    of.set(problem, si!.links?.[key]?.url ?? of.get(problem));
  }
  return Object.fromEntries(Object.entries(days).map(([day, of]) => {
    const links = [...of.values()].filter((u) => u !== undefined);
    return [day, { links, noLink: of.size - links.length }];
  }));
}
