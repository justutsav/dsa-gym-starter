// A bottom sheet over the page, and the parts the sheets and the page share (Switch, Seg, Logo). The scrim, a pull, Escape
// and Android's back button close it, the top one only. Look and drag from the approved sketch (parts.tsx).
import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PLATFORM_PATHS } from '../../client/src/ui/platform-paths';

const MS = 260; // the slide, as the CSS transition
const DISMISS = 110; // px pulled down before the sheet goes; less springs it back
const GRAB = 76; // a pull starts in the sheet's top 76 px: the handle and the title row

const layers: (() => void)[] = []; // open sheets, bottom first: how to close each
let locks = 0; // sheets open: the page does not scroll under them
let overflow = '';
// the page under the sheets is inert while one is open (TalkBack does not walk into it)
const rootEl = () => document.getElementById('root');

// Android's back button (MainActivity.java): closes the top sheet, false when none is open. Not through the page's history:
// a WebView skips an entry made without a tap, and the update sheet opens by itself.
(window as any).phoneBack = () => {
  const close = layers.at(-1);
  close?.();
  return !!close;
};

export function Sheet({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode | ((close: () => void) => ReactNode) }) {
  const [phase, setPhase] = useState<'enter' | 'open' | 'closing'>('enter');
  const [held, setHeld] = useState(false);
  const [pull, setPull] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const done = useRef(onClose);
  done.current = onClose;
  const gone = useRef(false);
  const y0 = useRef<number | null>(null);
  const close = useCallback(() => { // slide out, then tell the parent to unmount
    if (gone.current) return;
    gone.current = true;
    layers.splice(layers.indexOf(close), 1);
    setPhase('closing');
    setTimeout(() => done.current(), MS);
  }, []);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && layers.at(-1) === close) close(); };
    layers.push(close);
    if (!locks++) { overflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; rootEl()!.inert = true; }
    document.addEventListener('keydown', esc);
    ref.current?.focus();
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setPhase((p) => (p === 'enter' ? 'open' : p))));
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', esc);
      const i = layers.indexOf(close);
      if (i >= 0) layers.splice(i, 1);
      if (!--locks) { rootEl()!.inert = false; document.body.style.overflow = overflow; }
      if (opener?.isConnected) opener.focus();
    };
  }, [close]);

  // the pull is read on the sheet itself: it starts in the top GRAB px, never on a button or link
  const drag = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.clientY - e.currentTarget.getBoundingClientRect().top > GRAB) return;
      if ((e.target as HTMLElement).closest('button, a, input')) return;
      y0.current = e.clientY;
      setHeld(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => { if (y0.current !== null) setPull(Math.max(0, e.clientY - y0.current)); },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (y0.current === null) return;
      const moved = e.clientY - y0.current;
      y0.current = null;
      setHeld(false);
      if (moved > DISMISS) close();
      else setPull(0);
    },
    onPointerCancel: () => { y0.current = null; setHeld(false); setPull(0); },
  };

  return createPortal(
    <div className="ph-layer">
      <div className="ph-scrim" style={{ opacity: phase === 'open' ? 1 : 0 }} onClick={close} />
      <section ref={ref} className="ph-sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} {...drag}
        style={{ transform: phase === 'open' ? `translateY(${pull}px)` : 'translateY(100%)', transition: held ? 'none' : undefined }}>
        <div className="ph-grab"><i /></div>
        {typeof children === 'function' ? children(close) : children}
      </section>
    </div>,
    document.body,
  );
}

export const NAMES: Record<string, string> = { codeforces: 'Codeforces', leetcode: 'LeetCode', codechef: 'CodeChef', hackerrank: 'HackerRank' };
export const PLATFORMS = ['codechef', 'codeforces', 'hackerrank', 'leetcode'];

/** A switch: 52 x 44 px, chalk when on */
export function Switch({ on, set, label }: { on: boolean; set(v: boolean): void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className="ph-switch" onClick={() => set(!on)}><i /></button>;
}

/** One choice out of a few: the chosen one raised, with an outline */
export function Seg<T extends number>({ name, value, options, label, set, small }:
  { name: string; value: T; options: readonly T[]; label(v: T): string; set(v: T): void; small?: boolean }) {
  return (
    <div className={`ph-seg${small ? ' is-small' : ''}`} role="radiogroup" aria-label={name}>
      {options.map((v) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => set(v)}>{label(v)}</button>)}
    </div>
  );
}

/** A platform's logo (Simple Icons, the laptop's PLATFORM_PATHS) in its own colour */
export function Logo({ id, size = 16 }: { id: string; size?: number }) {
  const d = PLATFORM_PATHS[id];
  return d ? <svg className="ph-logo" style={{ width: size, height: size, color: `var(--pf-${id})` }} viewBox="0 0 24 24" aria-hidden="true"><path d={d} fill="currentColor" /></svg> : null;
}
