// The problems solved on one day as a numbered list of links, with a button that copies it.
import { useState } from 'react';
import { Button, IconButton, PlatformIcon, toast } from '../../ui';
import { ChevronLeft, ChevronRight, Copy } from '../../ui/icons';
import { ago, dm, plural, type Stats } from './heat';

/** "https://www.codechef.com/problems/X" -> "codechef", the id of its icon. */
const siteOf = (url: string) => new URL(url).hostname.split('.').at(-2)!;

export function SolvedLinks({ stats, today }: { stats: Stats; today: string }) {
  const solved = stats.calendar.solved ?? {}; // after an update the new page can meet the old server for a moment
  const [picked, setPicked] = useState<string | null>(null); // null: today, also when the date changes under an open page
  const day = picked ?? today;
  const days = Object.keys(solved).sort();
  const prev = days.filter((d) => d < day).pop(), next = days.find((d) => d > day && d < today) ?? (day < today ? today : undefined);
  const { links, more } = solved[day] ?? { links: [], more: [] };
  const copy = () => navigator.clipboard.writeText(links.map((l, i) => `${i + 1}. ${l}`).join('\n')).then(
    () => toast({ tone: 'ok', message: <>Copied <b>{plural(links.length, 'link')}</b></> }),
    (e) => toast({ tone: 'error', message: `Could not copy: ${e.message}` }),
  );
  return (
    <section className="solved panel" aria-label="Solved problems as links">
      <header className="panel-head">
        <h2 className="panel-title">Solved links</h2>
        <IconButton icon={ChevronLeft} size="sm" label="The day before with a solve" disabled={!prev} onClick={() => setPicked(prev!)} />
        <span className="solved-day num" aria-live="polite">{day === today ? 'Today' : `${dm(day)} · ${ago(day, today)}`}</span>
        <IconButton icon={ChevronRight} size="sm" label="The next day with a solve" disabled={!next} onClick={() => setPicked(next === today ? null : next!)} />
        <span className="space" />
        <Button size="sm" icon={Copy} disabled={!links.length} onClick={() => void copy()} data-action="copy-solved">Copy list</Button>
      </header>
      {links.length > 0 && (
        <ol className="solved-list">
          {links.map((l) => <li key={l}><PlatformIcon id={siteOf(l)} /><a href={l} target="_blank" rel="noreferrer">{l.replace(/^https:\/\/(www\.)?|\/$/g, '')}</a></li>)}
        </ol>
      )}
      {more.length > 0 ? <p className="solved-more">Left out, no link: {more.join(', ')}</p> : !links.length && <span className="chip chip-empty">nothing solved yet</span>}
    </section>
  );
}
