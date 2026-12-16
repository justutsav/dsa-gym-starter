import type React from 'react';
import {
  AlarmClock, ArrowDown, CircleAlert, CircleCheck, CircleX, FileX, type LucideIcon, TriangleAlert,
} from './icons';
import { PLATFORM_PATHS } from './platform-paths';

/** A fact (22px): a topic, a limit, a count. `kind`: `empty` = dashed "nothing here yet", `act` = a 26px chip you can press
 *  (put it on a <button> with className="chip chip-act" instead when it acts). Never carries a status colour: see Verdict. */
export function Chip({ kind, icon: Icon, className, children, ...rest }: React.ComponentProps<'span'> & {
  kind?: 'empty' | 'act'; icon?: LucideIcon;
}) {
  return (
    <span className={['chip', kind && `chip-${kind}`, className].filter(Boolean).join(' ')} {...rest}>
      {Icon && <Icon aria-hidden="true" />}{children}
    </span>
  );
}

/** A chip that toggles (filters, pickers): a real button with aria-pressed. Selected = chalk fill (the calendar's
 *  source chips restyle it as tick boxes: `.cal-src` in dashboard.css). */
export function ToggleChip({ pressed, onChange, icon: Icon, className, children, ...rest }: Omit<React.ComponentProps<'button'>, 'onChange'> & {
  pressed: boolean; onChange(pressed: boolean): void; icon?: LucideIcon;
}) {
  return (
    <button type="button" className={['chip', 'chip-pick', pressed && 'is-on', className].filter(Boolean).join(' ')} aria-pressed={pressed} onClick={() => onChange(!pressed)} {...rest}>
      {Icon && <Icon aria-hidden="true" />}{children}
    </button>
  );
}

const VERDICTS: Record<string, [cls: string, icon: LucideIcon | null, word: string]> = {
  AC: ['ac', CircleCheck, 'Accepted'], WA: ['wa', CircleX, 'Wrong answer'], TLE: ['tle', AlarmClock, 'Time limit'],
  RE: ['re', TriangleAlert, 'Runtime error'], CE: ['ce', FileX, 'Compile error'],
  active: ['wa', CircleAlert, 'active'], fading: ['neutral', ArrowDown, 'fading'], fixed: ['ac', CircleCheck, 'fixed'],
};

/** A status: a judge verdict (AC WA TLE RE CE) or a mistake state (active fading fixed). Always icon + word on its own tint.
 *  `children` replaces the word (e.g. "Wrong answer · 2 of 12"). Unknown values render neutral with the value as the word. */
export function Verdict({ v, children, className, ...rest }: React.ComponentProps<'span'> & { v: string }) {
  const [cls, Icon, word] = VERDICTS[v] ?? ['neutral', null, v];
  return (
    <span className={['verdict', `verdict-${cls}`, className].filter(Boolean).join(' ')} {...rest}>
      {Icon && <Icon aria-hidden="true" />}{children ?? word}
    </span>
  );
}

const STATUS_WORD: Record<string, string> = { new: 'New', attempted: 'Attempted', solved: 'Solved', studied: 'Studied' };

/** Problem status glyph, the same in every view (new = outline, attempted = bottom third, solved = filled, studied = hatched).
 *  `word` (default true) follows it with the word; without the word the glyph gets an aria-label. */
export function Status({ status, word = true }: { status: string; word?: boolean }) {
  const w = STATUS_WORD[status] ?? status;
  return word
    ? <span className="status"><i className={`glyph glyph-${status}`} aria-hidden="true" />{w}</span>
    : <i className={`glyph glyph-${status}`} role="img" aria-label={w} />;
}

/** Level 1-5 as five rising bars. `show`: 'digit' (default, tables and lists), 'word' ("Level 3", headers), 'bars' (bars only). */
export function Level({ n, show = 'digit' }: { n: number; show?: 'digit' | 'word' | 'bars' }) {
  return (
    <span className="level" data-tip={`Level ${n} of 5`} aria-label={show === 'bars' ? `Level ${n} of 5` : undefined}>
      <span className="lvl" aria-hidden="true">{[4, 6, 8, 10, 12].map((h, i) => <i key={h} className={i < n ? 'on' : undefined} style={{ height: h }} />)}</span>
      {show === 'digit' && <b className="num">{n}</b>}
      {show === 'word' && <>Level {n}</>}
    </span>
  );
}

/** A thin progress meter (4px, blue ramp step 3), `value` out of `max`. `label` is its accessible name. */
export function Meter({ value, max = 1, label, className }: { value: number; max?: number; label: string; className?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <span className={['meter', className].filter(Boolean).join(' ')} role="img" aria-label={label}><i style={{ width: `${pct}%` }} /></span>;
}

/** A score cell: a 48px track that starts at the same x in every row, then the number right-aligned. null = grey dash. */
export function Score({ value }: { value: number | null }) {
  return (
    <span className="score">
      <span className="meter" aria-hidden="true">{value !== null && <i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />}</span>
      <b className="num">{value === null ? <span className="dash">–</span> : value}</b>
    </span>
  );
}

/** Marks a problem that comes from LeetCode, with its difficulty when asked; its number is in the tooltip only (owner, 2026-12-16: only names matter). */
export function LcMark({ num, difficulty }: { num: string; difficulty?: string }) {
  return (
    <span className="lc-mark" data-tip={`LeetCode ${num}${difficulty ? ` · ${difficulty}` : ''}`}>
      <PlatformIcon id="leetcode" />{difficulty && <span className={`lc-diff lc-${difficulty.toLowerCase()}`}>{difficulty}</span>}
    </span>
  );
}

/** Preview: a platform's logo (Simple Icons, CC0) in its own colour; SmartInterviews has no logo there, so a monogram. */
export function PlatformIcon({ id }: { id: string }) {
  const d = PLATFORM_PATHS[id];
  if (!d) return id === 'smartinterviews' ? <span className="pf-icon pf-mono pf-smartinterviews" aria-hidden="true">SI</span> : null;
  return <svg className={`pf-icon pf-${id}`} viewBox="0 0 24 24" aria-hidden="true"><path d={d} fill="currentColor" /></svg>;
}
