// The score sheet: one row per problem he has touched, sortable, exportable as CSV. Folded until asked for.
import { useMemo, useState } from 'react';
import { Button, Chip, Level, Score, toast, topicName, Verdict } from '../../ui';
import { ArrowUpDown, ChevronRight, Download } from '../../ui/icons';
import { dm, dur, localDay, plural, type Stats } from './heat';

type Row = Stats['problems'][number];
type Key = 'lastActivity' | 'title' | 'topic' | 'level' | 'verdict' | 'wrong' | 'hints' | 'reveals' | 'timeToAcSec' | 'score';
const COLS: [Key, string, boolean][] = [
  ['lastActivity', 'Date', false], ['title', 'Problem', false], ['topic', 'Topic', false], ['level', 'Level', false], ['verdict', 'Verdict', false],
  ['wrong', 'Wrong', true], ['hints', 'Hints', true], ['reveals', 'Reveals', true], ['timeToAcSec', 'Time to AC', true], ['score', 'Score', true],
];

/** A CSV field. A leading = + - @ would run as a formula in a spreadsheet, so text gets a quote mark in front. */
const field = (v: unknown, text = false) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
export const csvOf = (rows: Row[]) => [
  ['id', 'title', 'topic', 'level', 'status', 'verdict', 'wrong', 'hints', 'reveals', 'time_to_ac_seconds', 'score', 'last_activity'].join(','),
  ...rows.map((p) => [field(p.id, true), field(p.title, true), field(p.topic, true), field(p.level), field(p.status), field(p.verdict), field(p.wrong), field(p.hints), field(p.reveals), field(p.timeToAcSec), field(p.score), field(p.lastActivity)].join(',')),
].join('\n') + '\n';

export function ScoreSheet({ stats, onOpen }: { stats: Stats; onOpen(id: string): void }) {
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: 'lastActivity', dir: -1 });
  const rows = useMemo(() => stats.problems.filter((p) => p.status !== 'new').sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    if (x === y) return 0;
    if (x === null) return 1; // blanks last either way
    if (y === null) return -1;
    return (x < y ? -1 : 1) * sort.dir;
  }), [stats, sort]);
  const exportCsv = (e: React.MouseEvent) => {
    e.preventDefault(); // the button sits in the summary: it must not fold or unfold the sheet
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csvOf(rows)], { type: 'text/csv' }));
    a.download = 'dsa-gym-score-sheet.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    toast({ tone: 'ok', message: <>Saved <b>{plural(rows.length, 'row')}</b> as dsa-gym-score-sheet.csv</> });
  };
  return (
    <details className="sheet panel fold">
      <summary>
        <ChevronRight className="fold-arrow" aria-hidden="true" /><h2 className="panel-title">Score sheet</h2><span className="panel-sub num" data-tip={`${rows.length} of the ${plural(stats.problems.length, 'problem')} tried; new ones are not listed`}>{rows.length} tried</span>
        <span className="space" />
        <Button size="sm" icon={Download} disabled={!rows.length} onClick={exportCsv} data-action="csv">CSV</Button>
      </summary>
      {rows.length === 0 ? <div className="sheet-empty"><span className="chip chip-empty">no problem attempted yet</span></div> : (
        <div className="sheet-scroll"><table className="table">
          <thead>
            <tr>
              {COLS.map(([key, label, num]) => (
                <th key={key} className={num ? 't-num' : undefined} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="th-btn" data-sort={key} onClick={() => setSort({ key, dir: sort.key === key && sort.dir === 1 ? -1 : 1 })}>{label}<ArrowUpDown aria-hidden="true" /></button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} data-id={p.id}>
                <td className="t-when num">{p.lastActivity ? dm(localDay(p.lastActivity)) : '–'}</td>
                <td><button type="button" className="t-title" data-tip="Open in Practice" onClick={() => onOpen(p.id)}>{p.title}</button>{p.set && <> <Chip className="chip-weekly">Weekly</Chip></>}</td>
                <td>{p.origin ? p.origin.site : topicName(p.topic)}</td>
                <td>{p.origin ? <span className="dash">–</span> : <Level n={p.level} />}</td>
                <td>{p.status === 'studied' || p.verdict ? <Verdict v={p.status === 'studied' ? 'studied' : p.verdict!}>{p.origin && p.verdict === 'AC' ? 'Samples pass' : undefined}</Verdict> : <span className="dash">–</span>}</td>
                <td className="t-num num">{p.wrong}</td>
                <td className="t-num num">{p.hints}</td>
                <td className="t-num num">{p.reveals}</td>
                <td className="t-num num">{dur(p.timeToAcSec)}</td>
                <td className="t-num"><Score value={p.score} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </details>
  );
}
