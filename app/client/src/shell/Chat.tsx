// The coach as a chat (owner, 2026-12-15: "the toggle to cli mode or the chat mode, with the same chats"). It is the
// Terminal view's conversation, read from the coach's own record of it (server/chat.ts); what he types here goes into
// the same prompt. A drawing or an Advice card the coach makes in a turn shows under its answer. What only a terminal
// can show (a login, a question with choices, a slash command) sends him to the Terminal view.
import type React from 'react';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChatItem } from '../../../shared/transcript';
import { api, onMessage, send } from '../api';
import { BlockError, Button, clock, dayTime, EmptyState, IconButton, Markdown, openDialog, toast } from '../ui';
import {
  ArrowDown, ArrowUp, BotMessageSquare, Check, ChevronRight, CircleAlert, ImagePlus, Loader, Shapes, Sparkles,
  Square, SquareTerminal, X,
} from '../ui/icons';
import type { Status } from './CoachDock';

export interface ChatHandle { focus(): void }
interface Card { kind: 'visual' | 'advice'; key: string; title: string; updated: string; text?: string }
interface Payload { agent: string; supported: boolean; images: boolean; items: ChatItem[]; earlier: number; cards: Card[] }
interface Shot { name: string; url: string }
/** Sent from the box and not in the conversation yet. `after`: the last message there was when he sent it. */
interface Out { id: number; text: string; shots: Shot[]; at: number; after: string | null }

const MAX_SHOTS = 4; // = CHAT_IMAGES in server/index.ts
/** What a button of the app sent for him, in the words he would have typed. */
const KIND: Record<string, string> = {
  hint: 'Give me a hint', review: 'Review my code', new: 'Give me a new problem', teach: 'Teach me', plan: 'What should I do next?', visual: 'Draw this', setup: 'Set me up', weekly: "Make this week's revision set",
};
const WITH_TEXT = ['new', 'teach', 'visual', 'command']; // the kinds whose argument is his own choice of words (a review's is a number of the app's)
const SUGGEST = ['What should I work on today?', 'Give me a problem at my level', 'Show me binary search as a drawing'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const day = (ts: string | number) => new Date(ts).toDateString();
function dayLabel(ts: string, now: number): string {
  const d = new Date(ts);
  if (day(ts) === day(now)) return 'Today';
  if (day(ts) === day(now - 24 * 3600 * 1000)) return 'Yesterday';
  return `${d.getDate()} ${MON[d.getMonth()]}`;
}
const took = (ms: number) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

/** An image of a message: a click shows it whole. */
function Picture({ src, alt }: { src: string; alt: string }) {
  return (
    <button type="button" className="chat-shot-open" aria-label={`${alt}: open it`}
      onClick={() => void openDialog({ title: 'Image', render: () => <img className="chat-shot-full" src={src} alt={alt} /> })}>
      <img className="chat-shot" src={src} alt="" loading="lazy" draggable={false} />
    </button>
  );
}

/** A message he sent. Every one looks the same: words, pasted code, what a button sent for him, an image. */
function Sent({ text, pictures, children, ...rest }: { text: string; pictures: string[]; children?: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={children ? 'chat-you is-waiting' : 'chat-you'}>
      {!!pictures.length && <div className="chat-shots">{pictures.map((src) => <Picture key={src} src={src} alt="An image you sent" />)}</div>}
      {text && <div className="chat-you-text">{text}</div>}
      {children}
    </div>
  );
}

function You({ item }: { item: ChatItem }) {
  if (item.kind === 'greet') return null; // the app's own "greet me": the greeting it gets says enough
  const own = !item.kind || WITH_TEXT.includes(item.kind) ? item.text : '';
  const text = [item.kind && KIND[item.kind], own].filter(Boolean).join(': ');
  return <Sent data-id={item.id} data-tip={item.at ? dayTime(item.at) : undefined} text={text} pictures={Array.from({ length: item.images ?? 0 }, (_, i) => `/api/chat/image/${item.id}/${i}`)} />;
}

function Coach({ item, cards, live, fresh, beside, onCard }: { item: ChatItem; cards: Card[]; live: boolean; fresh: boolean; beside: boolean; onCard(id: 'advice' | 'visuals', key: string): void }) {
  const steps = item.steps ?? [];
  if (!item.text && !cards.length && (live || !steps.length)) return null; // nothing said yet: the live row below says what it is doing
  return (
    <div className="chat-coach" data-id={item.id}>
      {!live && !!steps.length && (
        <details className="chat-steps">
          <summary data-tip={item.at ? dayTime(item.at) : undefined}>
            <ChevronRight className="fold-arrow" aria-hidden="true" /><span>{steps.length} {steps.length === 1 ? 'step' : 'steps'}{item.ms ? <> · <span className="num">{took(item.ms)}</span></> : null}</span>
          </summary>
          <ol>{steps.map((s, i) => <li key={i}><Check aria-hidden="true" />{s}</li>)}</ol>
        </details>
      )}
      {item.text && <Markdown className="chat-md" text={item.text} />}
      {cards.map((c) => c.kind === 'visual' && !beside ? <Drawing key={`v${c.key}`} card={c} startOpen={fresh} /> : (
        <button key={`${c.kind}${c.key}`} type="button" className="chat-card chat-card-link" data-card={c.key} onClick={() => onCard(c.kind === 'visual' ? 'visuals' : 'advice', c.key)}>
          {c.kind === 'visual' ? <Shapes aria-hidden="true" /> : <Sparkles aria-hidden="true" />}<b>{c.title}</b><span className="chat-card-kind">{c.kind === 'visual' ? 'Drawing' : 'Advice'} · open</span>
        </button>
      ))}
    </div>
  );
}

/** A drawing the coach made in this turn. Folded ones are not built: a long chat would draw every one of them. */
function Drawing({ card, startOpen }: { card: Card; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <details className="chat-card" open={open} data-card={card.key} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><ChevronRight className="fold-arrow" aria-hidden="true" /><Shapes aria-hidden="true" /><b>{card.title}</b><span className="chat-card-kind">Drawing</span></summary>
      {open && <Markdown className="visuals-doc" text={(card.text ?? '').replace(/^# .*\n?/m, '')} />}
    </details>
  );
}

export function Chat({ ref, shown, status, beside, onTerminal, onCoaches, onCard, onSupport }: {
  ref?: React.Ref<ChatHandle>; shown: boolean; status: Status;
  /** The drawings and the advice stand beside the chat: a drawing is a way there, not a second copy. */
  beside: boolean;
  onTerminal(): void; onCoaches(): void; onCard(id: 'advice' | 'visuals', key: string): void; onSupport(ok: boolean): void;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [outbox, setOutbox] = useState<Out[]>([]);
  const [text, setText] = useState('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [uploading, setUploading] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [below, setBelow] = useState(false); // new content under the fold while he reads further up
  const area = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pinned = useRef(true); // the list follows its end until he scrolls up
  const seq = useRef(0);
  const wantAll = useRef(false);
  const busySince = useRef(0);
  const changedAt = useRef(Date.now());
  const support = useRef(onSupport);
  support.current = onSupport;
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus({ preventScroll: true }) }));

  // ---- the conversation
  const loading = useRef(false);
  const again = useRef(false);
  const load = () => {
    if (loading.current) { again.current = true; return; }
    loading.current = true;
    api<Payload>('GET', wantAll.current ? 'chat/all' : 'chat').then((d) => {
      setData(d);
      setFailed(null);
      changedAt.current = Date.now();
      support.current(d.supported);
    }, (e) => setFailed(e.message)).finally(() => {
      loading.current = false;
      if (again.current) { again.current = false; load(); }
    });
  };
  useEffect(() => {
    load();
    return onMessage((msg) => {
      if (msg.t === 'ws-open' || (msg.t === 'changed' && ['chat', 'visuals', 'advice'].some((w) => msg.what?.includes(w)))) load();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const items = data?.items ?? [];

  // a message he sent leaves the outbox when the conversation has it: the oldest waiting one takes the first message of
  // his that came after the ones it was sent after (what he types in the terminal is his too, and takes none)
  const taken = useRef(new Set<string>());
  useEffect(() => {
    if (!outbox.length) return;
    let left = outbox;
    for (let i = 0; i < items.length && left.length; i++) {
      const it = items[i];
      if (it.role !== 'you' || it.kind || taken.current.has(it.id)) continue;
      if (i <= items.findIndex((x) => x.id === left[0].after) || Date.parse(it.at) < left[0].at - 5000) continue;
      taken.current.add(it.id);
      left = left.slice(1);
    }
    if (left !== outbox) setOutbox(left);
  }, [items, outbox]);

  // ---- time: the running turn's clock, and how long a sent message has waited
  const busy = status.busy;
  if (busy && !busySince.current) busySince.current = Date.now();
  if (!busy) busySince.current = 0;
  const ticking = busy || outbox.length > 0 || (!!status.running && !status.ready);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  const startedAt = useRef(Date.now());
  useEffect(() => { if (!status.ready) startedAt.current = Date.now(); }, [status.ready]);

  // ---- the list follows its end
  const size = useRef(''); // the list's height and its content's, when it was last put at its end
  const toEnd = () => { const el = list.current; if (el) { el.scrollTop = el.scrollHeight; size.current = `${el.clientHeight} ${el.scrollHeight}`; } };
  useLayoutEffect(() => {
    if (pinned.current) toEnd();
    else setBelow(true);
  }, [items.length, outbox.length, items[items.length - 1]?.text, busy]);
  useEffect(() => { // a drawing or highlighted code grows after it is first painted
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (pinned.current) toEnd(); });
    ro.observe(el); // the window or the message box changed size: the newest line stays in view
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [items.length, outbox.length, shown]);
  useEffect(() => { if (shown) { pinned.current = true; toEnd(); setBelow(false); } }, [shown]);
  const onScroll = () => {
    const el = list.current!;
    // a scroll the layout made is not his (a smaller window wraps the text again, and the browser holds the line at the top
    // in place): the list stays at its end. Without this, moving to a smaller screen left the chat in the middle for good
    if (pinned.current && size.current !== `${el.clientHeight} ${el.scrollHeight}`) return toEnd();
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (pinned.current) setBelow(false);
  };

  // ---- sending
  const off = !status.available || !status.running;
  const say = (body: string, pics: Shot[]) => {
    const clean = body.trim();
    if (!clean && !pics.length) return;
    if (clean.startsWith('/')) {
      toast({ icon: SquareTerminal, message: 'A line that starts with / is a command: it runs in the Terminal view', action: { label: 'Open terminal', run: onTerminal } });
      return;
    }
    const out: Out = { id: ++seq.current, text: clean, shots: pics, at: Date.now(), after: items[items.length - 1]?.id ?? null };
    setOutbox((o) => [...o, out]);
    setText('');
    setShots([]);
    pinned.current = true;
    api('POST', 'coach/say', { text: clean, images: pics.map((p) => p.name) }).catch((e: Error) => {
      setOutbox((o) => o.filter((x) => x.id !== out.id));
      setText((t) => t || clean); // his words go back into the box
      setShots((s) => (s.length ? s : pics));
      toast({ tone: 'error', message: `Not sent: ${e.message}` });
    });
  };
  // while it stands unsent the app asks the coach for nothing by itself (the weekly set); every change counts as typing
  const draft = !!text.trim() || shots.length > 0;
  useEffect(() => {
    const tell = () => send({ t: 'draft', on: draft });
    tell();
    return onMessage((m) => { if (m.t === 'ws-open') tell(); }); // a new connection knows of no message
  }, [text, draft]);
  const takesImages = data?.images !== false; // Gemini CLI takes none from its prompt
  const attach = (files: Iterable<File>) => {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      if (!takesImages) return void toast({ message: 'This coach takes no images here: describe the picture, or paste its text' });
      setUploading((n) => n + 1);
      // its small picture is a data: address: the page's policy lets an image come from the app or from data, not from a blob
      const url = new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => fail(new Error('could not read it')); r.readAsDataURL(file); });
      fetch('/api/chat/image', { method: 'POST', body: file })
        .then(async (r) => {
          const d = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
          if (!r.ok) throw new Error(d.error);
          const shot = { name: d.name as string, url: await url };
          setShots((s) => (s.length >= MAX_SHOTS || s.some((x) => x.name === shot.name) ? s : [...s, shot]));
        })
        .catch((e: Error) => toast({ tone: 'error', message: `Image not attached: ${e.message}` }))
        .finally(() => setUploading((n) => n - 1));
    }
  };
  // Claude Code records nothing for an answer stopped before its first word (measured on 2.1.347): the chat says it itself,
  // until the conversation moves on
  const [stopped, setStopped] = useState<string | null>(null);
  const stoppedAt = useRef(0);
  const stop = () => {
    if (Date.now() - stoppedAt.current < 1500) return; // the first one is on its way: a second Esc at an idle Claude Code opens its list of old messages
    stoppedAt.current = Date.now();
    setStopped(items[items.length - 1]?.id ?? '');
    void api('POST', 'coach/stop').catch(() => {});
  };
  useEffect(() => { // Esc stops it, as in Claude Code: from anywhere in the dock, or when nothing has the keyboard; in the code editor Esc is the editor's
    if (!shown || !busy) return;
    const onKey = (e: KeyboardEvent) => {
      const a = document.activeElement;
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]') || (a && a !== document.body && !a.closest('.dock'))) return;
      e.preventDefault();
      stop();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // ---- what to show
  const cardsOf = useMemo(() => {
    const by = new Map<string, Card[]>();
    const turns = items.filter((i) => i.role === 'coach');
    for (const c of data?.cards ?? []) {
      const at = Date.parse(c.updated);
      const owner = [...turns].reverse().find((t) => Date.parse(t.at) <= at + 1000); // made during that turn
      if (owner) by.set(owner.id, [...(by.get(owner.id) ?? []), c]);
    }
    return by;
  }, [data]);
  const last = items[items.length - 1];
  const running = busy && last?.role === 'coach' && !last.done ? last : null;
  const doing = running?.steps?.length ? running.steps[running.steps.length - 1] : 'Thinking';
  const lastCoach = [...items].reverse().find((i) => i.role === 'coach');
  const starting = !!status.running && !status.ready;
  const waited = (now - startedAt.current) / 1000;
  const quiet = busy && now - changedAt.current > 30000 && now - busySince.current > 30000; // nothing new for a while: it may be waiting for a yes or no
  const canSend = !off && (!!text.trim() || shots.length > 0) && !uploading;

  if (data && !data.supported) return null; // the dock shows this agent's terminal instead (onSupport)
  return (
    <div className="chat" hidden={!shown} data-chat={busy ? 'busy' : starting ? 'starting' : 'idle'}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); attach(e.dataTransfer.files); } }}>
      <div ref={list} className="chat-list" role="log" aria-label="Conversation with the coach" aria-live="polite" tabIndex={-1} onScroll={onScroll}>
        {failed && <BlockError title="Could not load the conversation" detail={failed} onRetry={load} />}
        {!!data?.earlier && !all && (
          <Button size="sm" variant="ghost" className="chat-earlier" onClick={() => { wantAll.current = true; setAll(true); pinned.current = false; load(); }}>
            Show {data.earlier} earlier {data.earlier === 1 ? 'message' : 'messages'}
          </Button>
        )}
        {data && !off && !items.length && !outbox.length && !busy && !starting && (
          <div className="chat-empty">
            <EmptyState icon={BotMessageSquare} title="Ask your coach">{takesImages ? 'A doubt, your code, a picture of an error: it answers here.' : 'A doubt, your code, an error message: it answers here.'}</EmptyState>
            <div className="chat-suggest">
              {SUGGEST.map((s) => <button key={s} type="button" className="chip chip-pick" disabled={off} onClick={() => say(s, [])}>{s}</button>)}
            </div>
          </div>
        )}
        {items.map((it, i) => {
          const prev = items[i - 1];
          const newDay = it.at && (prev ? prev.at && day(prev.at) !== day(it.at) : day(it.at) !== day(now));
          return (
            <FragmentRow key={it.id} label={newDay ? dayLabel(it.at, now) : null}>
              {it.role === 'you' ? <You item={it} />
                : it.unanswered ? (
                  <div className="chat-hold">
                    <CircleAlert aria-hidden="true" /><div><b>Not answered</b><span>{it.text}</span></div>
                    {it === last && <Button size="sm" data-action="pick-coach" onClick={onCoaches}>Pick another coach</Button>}
                  </div>
                ) : it.role === 'note' ? <div className="chat-note">{it.text}</div>
                  : <Coach item={it} cards={cardsOf.get(it.id) ?? []} live={it === running} fresh={it === lastCoach} beside={beside} onCard={onCard} />}
            </FragmentRow>
          );
        })}
        {outbox.map((o) => {
          const stuck = !busy && !status.pending?.length && now - o.at > 8000;
          return (
            <Sent key={`o${o.id}`} data-out={o.id} text={o.text} pictures={o.shots.map((x) => x.url)}>
              {stuck ? (
                <span className="chat-wait is-stuck" role="alert">
                  Not delivered: the coach may be waiting for you in its terminal
                  <Button size="sm" icon={SquareTerminal} onClick={onTerminal}>Open terminal</Button>
                  <IconButton size="sm" icon={X} label="Remove this message from the chat" onClick={() => setOutbox((x) => x.filter((y) => y.id !== o.id))} />
                </span>
              ) : <span className="chat-wait">{starting ? 'Waits for the coach to start' : busy || status.pending?.length ? 'Waits for the coach to finish' : 'Sending'}</span>}
            </Sent>
          );
        })}
        {stopped !== null && !busy && stopped === (last?.id ?? '') && last?.role !== 'note' && <div className="chat-note">You stopped the coach.</div>}
        {starting && (waited < 8 && !status.asks ? (
          <div className="chat-live" role="status"><Loader className="spin" aria-hidden="true" /><span>Starting the coach</span></div>
        ) : (
          // a new folder or a new login: the coach's program asks before it starts, and only its terminal shows the question
          <div className="chat-hold" role="status">
            {status.asks ? <CircleAlert aria-hidden="true" /> : <Loader className="spin" aria-hidden="true" />}
            {status.asks === 'account' ? <div><b>Bring this chat along?</b><span>It began on your other login (plan or API key). In the terminal: <b>↓ Enter</b> for Copy, then <b>↑ Enter</b> for Continue. That account then holds this chat's history. Asked once per chat.</span></div>
              : status.asks ? <div><b>One question first</b><span>The coach's program asks to trust this folder, or to log in. Answer it in its terminal.</span></div>
              : <div><b>Still starting</b><span>The coach's program may be asking something first: to trust this folder, or to log in.</span></div>}
            <Button size="sm" icon={SquareTerminal} data-action="chat-to-terminal" onClick={onTerminal}>Open the terminal</Button>
          </div>
        ))}
        {busy && !starting && (
          <div className="chat-live" role="status">
            <Loader className="spin" aria-hidden="true" /><span className="chat-doing">{running?.ask ? 'Asking you something' : doing}</span>
            <span className="num chat-live-time">{clock((now - (busySince.current || now)) / 1000)}</span>
            {running?.ask || quiet
              ? <Button size="sm" icon={SquareTerminal} onClick={onTerminal} data-tip={running?.ask ? 'Its question shows in the terminal' : 'If it waits for an answer, the terminal shows it'}>{running?.ask ? 'Answer in the terminal' : 'Look in the terminal'}</Button>
              : null}
            <Button size="sm" variant="ghost" icon={Square} data-action="chat-stop" onClick={stop} data-tip="Stop this answer" data-kbd="Esc">Stop</Button>
          </div>
        )}
      </div>
      <div className="chat-below-at">
        {below && <button type="button" className="chat-below" onClick={() => { pinned.current = true; toEnd(); setBelow(false); }}><ArrowDown aria-hidden="true" />New below</button>}
      </div>
      <form className="chat-box" onSubmit={(e) => { e.preventDefault(); if (canSend) say(text, shots); }}>
        {(!!shots.length || uploading > 0) && (
          <div className="chat-shots">
            {shots.map((s) => (
              <span key={s.name} className="chat-shot-pick">
                <img className="chat-shot" src={s.url} alt="Attached image" draggable={false} />
                <IconButton size="sm" icon={X} label="Remove the image" onClick={() => setShots((x) => x.filter((y) => y.name !== s.name))} />
              </span>
            ))}
            {uploading > 0 && <span className="chat-shot chat-shot-loading" role="status" aria-label="Attaching"><Loader className="spin" aria-hidden="true" /></span>}
          </div>
        )}
        <textarea ref={area} className="chat-input" rows={1} value={text} placeholder={off ? 'The coach is not running' : 'Message the coach'} aria-label="Message the coach" disabled={off}
          maxLength={12000 /* = CHAT_MAX in server/chat.ts */}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (canSend) say(text, shots); }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
            if (files.length) { e.preventDefault(); attach(files); }
          }} />
        <div className="chat-box-row">
          {takesImages && (
            <>
              <input ref={picker} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { attach(e.target.files ?? []); e.target.value = ''; }} />
              <IconButton icon={ImagePlus} label={shots.length >= MAX_SHOTS ? `At most ${MAX_SHOTS} images` : 'Attach an image (or paste one)'} disabled={off || shots.length >= MAX_SHOTS} onClick={() => picker.current?.click()} />
            </>
          )}
          <span className="chat-keys"><span><kbd className="kbd">↵</kbd> send</span><span><kbd className="kbd">⇧</kbd><kbd className="kbd">↵</kbd> new line</span></span>
          <Button type="submit" size="sm" icon={ArrowUp} disabled={!canSend} data-action="chat-send">Send</Button>
        </div>
      </form>
    </div>
  );
}

/** One row of the conversation, with the day above it where the day changes. */
function FragmentRow({ label, children }: { label: string | null; children: React.ReactNode }) {
  return <>{label && <div className="chat-day" role="separator"><span>{label}</span></div>}{children}</>;
}
