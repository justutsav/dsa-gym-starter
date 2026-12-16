// The Visuals tab of the coach dock (owner, 2026-12-12): what the coach drew for him, one read-only card per subject,
// pinned first, then newest first. The coach writes gym/visuals/<key>.md (a title, a line or two, ```visual blocks);
// <Markdown> draws them. He talks about a drawing in the coach chat, or with the buttons the coach put into it. He can pin
// a card, and remove one: the file goes to visuals/.trash, never away, and the toast's Undo puts it back.
import { useEffect, useRef, useState } from 'react';
import { api, onMessage } from '../api';
import { BlockError, Button, Chip, dayTime, EmptyState, IconButton, Markdown, toast } from '../ui';
import { ChevronRight, Code, Eye, Lightbulb, Route, Trash2, Undo2 } from '../ui/icons';
import { useStored } from '../util';
import { newestOf, PinButton, setPinned } from './CardTools';
import { WalkCard } from './WalkCard';

export interface VisualCard { key: string; title: string; updated: string; pinned: boolean; text: string }

const FILTER_OVER = 6; // more drawings than this get a filter field

// What the empty tab shows: a real drawing he can step through, marked as an example.
const EXAMPLE = `\`\`\`visual
root = Visual("Binary search for 7", [steps])
a = [1, 3, 4, 5, 7, 8, 9]
steps = Steps([s0, s1, s2, s3])
s0 = Step("Start: the whole array is in play", [Arr(a, {lo: 0, hi: 6}, null, "x = 7")])
s1 = Step("a[3] is 5, smaller than 7: lo = mid + 1", [Arr(a, {lo: 4, mid: 3, hi: 6}, {now: [3], off: [0, 1, 2, 3]}, "x = 7")])
s2 = Step("a[5] is 8, bigger than 7: hi = mid - 1", [Arr(a, {lo: 4, mid: 5, hi: 4}, {now: [5], off: [0, 1, 2, 3, 5, 6]}, "x = 7")])
s3 = Step("a[4] is 7: found, return 4", [Arr(a, {lo: 4, mid: 4, hi: 4}, {good: [4], off: [0, 1, 2, 3, 5, 6]}, "x = 7")])
\`\`\``;

/** What he can have drawn with one click: the coach's gym-visual skill gets `what`. */
const DRAW = [
  { label: 'My code', icon: Code, tip: 'See what your code does to the things in the problem', what: 'what my code for the problem on screen does on its first sample: the things in the problem, moved by my code step by step' },
  { label: 'The idea', icon: Lightbulb, tip: 'This problem\'s idea as a hint, without the answer', what: 'the idea behind the problem on screen, as a hint and without the answer' },
  { label: 'My roadmap', icon: Route, tip: 'Where you are and what comes next', what: 'my roadmap: where I am and what comes next' },
];
const Draw = ({ off, onDraw }: { off: boolean; onDraw(what: string): void }) => (
  <div className="visuals-draw" role="group" aria-label="Ask the coach to draw">
    <span aria-hidden="true">Draw</span>
    {DRAW.map((d) => <Button key={d.label} size="sm" icon={d.icon} tip={d.tip} disabled={off} onClick={() => onDraw(d.what)}>{d.label}</Button>)}
  </div>
);

/** A card folds to its head. His own click is remembered; until then the newest card is open. */
function Card({ card, startOpen, draw, changed }: { card: VisualCard; startOpen: boolean; draw: boolean; changed(): void }) {
  const [choice, setChoice] = useStored<boolean | null>(`visuals.open.${card.key}`, null, (v) => typeof v === 'boolean');
  const open = choice ?? startOpen;
  const remove = () => api<{ mtime: number }>('POST', `visuals/${card.key}/delete`, {}).then(({ mtime }) => {
    changed();
    toast({
      tone: 'info', icon: Trash2, timeout: 10000, message: <>Removed <b>{card.title}</b></>,
      action: { label: 'Undo', icon: Undo2, run: () => void api('POST', `visuals/${card.key}/undo`, { mtime }).then(changed, (e) => toast({ tone: 'error', message: e.message })) },
    });
  }, (e) => toast({ tone: 'error', message: e.message }));
  return (
    // the browser fires toggle for the open it was rendered with too: only his own clicks are remembered
    <details className={`visuals-card ${card.pinned ? 'is-pinned' : ''}`} data-key={card.key} aria-label={card.title} open={open} onToggle={(e) => { if (e.currentTarget.open !== open) setChoice(e.currentTarget.open); }}>
      <summary className="visuals-head">
        <ChevronRight className="fold-arrow" aria-hidden="true" /><h3 className="visuals-title" data-tip={card.title}>{card.title}</h3>
        <time className="visuals-time num" dateTime={card.updated} data-tip={dayTime(card.updated)}>{dayTime(card.updated).replace(/ \d\d:\d\d$/, '')}</time>
        <span className="visuals-tools">
          <PinButton pinned={card.pinned} onPin={() => void setPinned('visuals', card.key, !card.pinned).then(changed)} />
          <IconButton size="sm" icon={Trash2} label="Remove drawing" onClick={(e) => { e.preventDefault(); void remove(); }} />
        </span>
      </summary>
      {draw && open && <Markdown className="visuals-doc" text={card.text.replace(/^# .*\n?/m, '')} />}
    </details>
  );
}

/** Always mounted (it keeps the tab's "New" mark current); `onLatest` gets the newest card. Nothing is drawn until the
 *  tab has been shown once, so the drawing code is not loaded for a tab he never opens. */
export function Visuals({ shown, beside, problem, onLatest, off, onDraw }: { shown: boolean; /** Beside the chat, which keeps the keyboard. */ beside: boolean; /** The problem on screen: its code is played line by line. */ problem: string | null; onLatest(card: VisualCard | null): void; /** No coach to ask. */ off: boolean; onDraw(what: string): void }) {
  const [cards, setCards] = useState<VisualCard[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [draw, setDraw] = useState(shown);
  const [filter, setFilter] = useState(''); // not remembered: a stale filter would hide the coach's next drawing
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef(new Set<string>()); // a card that started open stays open: nothing folds while he reads it
  const wasShown = useRef(shown);
  const latest = useRef(onLatest);
  latest.current = onLatest;

  const load = () => api<{ cards: VisualCard[] }>('GET', 'visuals').then((d) => {
    setCards(d.cards);
    setFailed(null);
    latest.current(newestOf(d.cards));
  }, (e) => setFailed(e.message));
  useEffect(() => {
    void load();
    return onMessage((msg) => { if (msg.t === 'ws-open' || (msg.t === 'changed' && msg.what?.includes('visuals'))) void load(); });
  }, []);

  useEffect(() => { // the keyboard follows a switch to this tab (not at launch)
    if (shown) setDraw(true);
    if (shown && !beside && !wasShown.current) box.current?.focus({ preventScroll: true });
    wasShown.current = shown;
  }, [shown]);

  const newest = cards && newestOf(cards);
  if (newest) opened.current.add(newest.key);
  const needle = cards && cards.length > FILTER_OVER ? filter.trim().toLowerCase() : '';
  const shownCards = cards?.filter((c) => c.title.toLowerCase().includes(needle));
  return (
    <div ref={box} id="visuals-panel" role="tabpanel" className="visuals" hidden={!shown} tabIndex={-1} aria-label="Visuals">
      {draw && problem && <WalkCard key={problem} id={problem} shown={shown} />}
      {failed ? <BlockError title="Could not load the drawings" detail={failed} onRetry={() => void load()} />
        : cards && !cards.length ? (
          <>
            <EmptyState title="No drawings yet" actions={<Draw off={off} onDraw={onDraw} />}>The coach draws, you step through it.</EmptyState>
            <article className="visuals-card is-ghost" aria-label="Example, not saved">
              <header className="visuals-head"><h3 className="visuals-title">What a drawing looks like</h3><Chip icon={Eye}>Example, not saved</Chip></header>
              {draw && <Markdown className="visuals-doc" text={EXAMPLE} />}
            </article>
          </>
        ) : cards && (
          <>
            <div className="visuals-bar">
              <Draw off={off} onDraw={onDraw} />
              {cards.length > FILTER_OVER && <span className="visuals-count num">{cards.length} drawings</span>}
              {cards.length > FILTER_OVER && <input className="field visuals-filter" type="text" value={filter} placeholder="Filter by title" aria-label="Filter drawings by title" onChange={(e) => setFilter(e.target.value)} />}
            </div>
            {shownCards?.map((c) => <Card key={c.key} card={c} startOpen={opened.current.has(c.key)} draw={draw} changed={() => void load()} />)}
            {!shownCards?.length && <p className="visuals-none">No drawing has "{filter.trim()}" in its title.</p>}
          </>
        )}
    </div>
  );
}
