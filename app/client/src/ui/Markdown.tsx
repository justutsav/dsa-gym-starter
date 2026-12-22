// Markdown from gym/ files (notes, statements, learnings), sanitised before it touches the page.
//   <Markdown text={note.body} />
// - Fenced code is highlighted with Monaco's colorize (loaded on first use); a fence without a language is read as C++.
// - An inline-code problem id (`p0001-find-in-sorted`) becomes a chip with that problem's status, title and level that
//   opens it in Practice; so does the short form (`p0001`) a coach may write. The problem
//   list and the open callback come from <ProblemRefs.Provider> (the shell sets it).
// - Links go through the shell's desktop handler (http opens in his default browser).
// - A YouTube link with a line to itself becomes a card that plays in place (video.tsx).
// - A ```visual fence is a drawing from the coach (shared/visual.ts): it is drawn in place of its source. The drawing
//   code (./visual, with OpenUI's renderer) loads the first time a page shows one.
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Skeleton } from './EmptyState';
import { loadMonaco } from './monaco';
import { playCard, videoCards } from './video';

export interface ProblemRef { id: string; title: string; level: number; status: string }
export const ProblemRefs = createContext<{ problems: ProblemRef[]; open(id: string): void }>({ problems: [], open: () => {} });

const ID = 'p\\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*'; // = PROBLEM_ID in shared/store.ts (that module needs node, so it is repeated here)
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const WORD: Record<string, string> = { new: 'New', attempted: 'Attempted', solved: 'Solved', studied: 'Studied' };

function chip(p: ProblemRef) {
  const bars = [4, 6, 8, 10, 12].map((h, i) => `<i${i < p.level ? ' class="on"' : ''} style="height:${h}px"></i>`).join('');
  const status = WORD[p.status] ?? p.status;
  return `<button type="button" class="chip chip-problem" data-problem="${esc(p.id)}" data-tip="${esc(`${status} · level ${p.level} · open in Practice`)}"`
    + ` aria-label="${esc(`${p.title}, ${status}, level ${p.level}: open in Practice`)}">`
    + `<i class="glyph glyph-${esc(p.status)}" aria-hidden="true"></i><span>${esc(p.title)}</span><span class="lvl" aria-hidden="true">${bars}</span></button>`;
}

const inRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `p0007` alone means nothing to a reader: it becomes the problem's chip, and takes in the name written beside it
 *  ("`p0007` Power Tower Mod", "**Letter Shift** (`p0012`)": the title, or the words of the id), so it is not said twice. */
function chipShortIds(html: string, problems: ProblemRef[]): string {
  for (const p of problems) {
    const code = `<code>${p.id.slice(0, 5)}</code>`;
    if (!html.includes(code)) continue;
    const words = `(?:${[esc(p.title), p.id.slice(6).replace(/-/g, ' ')].map(inRegex).join('|')})`;
    const name = `(?:<strong>${words}</strong>|${words}(?!\\w))`;
    html = html.replace(new RegExp(`${name} \\(${code}\\)|${code}(?: ${name})?`, 'gi'), () => chip(p));
  }
  return html;
}

/** The sanitised HTML with code blocks wrapped and known problem ids turned into chips. Exported for the check script. */
export function renderMarkdown(text: string, problems: ProblemRef[]): string {
  const byId = new Map(problems.map((p) => [p.id, p]));
  return chipShortIds(videoCards(DOMPurify.sanitize(marked.parse(text, { async: false }) as string)), problems)
    .replace(new RegExp(`(<pre>)?<code>(${ID})</code>`, 'g'), (m, pre, id) => (!pre && byId.has(id) ? chip(byId.get(id)!) : m))
    .replace(/<pre><code(?: class="language-([\w+#-]+)")?>/g, (_m, lang) =>
      `<div class="codeblock"><div class="codeblock-bar">${esc(lang ?? 'cpp')}</div><pre><code data-lang="${esc(lang ?? 'cpp')}">`)
    .replace(/<\/code><\/pre>/g, '</code></pre></div>');
}

// ---- images of the notes: `![alt|320|left](img/<name>)`, the way Obsidian writes a width (other readers show plain alt text).
// alt | width in px | left or right (the text flows round it; neither: it stands on its own line).
const NOTE_IMG = /^img\/([a-f0-9]{16}\.(?:png|jpg|gif|webp))$/;
export interface ImgSpec { alt: string; w: number | null; align: 'left' | 'right' | null }
export function parseImg(text: string): ImgSpec {
  const [alt, ...rest] = text.split('|');
  const w = rest.find((r) => /^\d{2,4}$/.test(r.trim()));
  const align = rest.map((r) => r.trim()).find((r) => r === 'left' || r === 'right') as ImgSpec['align'] | undefined;
  return { alt: alt.trim(), w: w ? Number(w) : null, align: align ?? null };
}
const IMG_LINK = /!\[([^\]\n]*)\]\((img\/[a-f0-9]{16}\.(?:png|jpg|gif|webp))\)/g;
/** The note's text with the `k`-th link to image `src` given a new width or side. */
export function setNoteImage(body: string, src: string, k: number, patch: Partial<ImgSpec>): string {
  let seen = -1;
  // shortcut: a link inside a code fence is counted too, so an image shown twice with one copy quoted in code could change the wrong one
  return body.replace(IMG_LINK, (m, text: string, href: string) => {
    if (href !== src || ++seen !== k) return m;
    const s = { ...parseImg(text), ...patch };
    return `![${[s.alt || 'image', s.w, s.align].filter(Boolean).join('|')}](${href})`;
  });
}
// ---- checklists: `- [ ] item`, ticked where the note is read.
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)[ xX](\]\s)/;
/** The note's text with its `k`-th checklist item ticked or cleared. */
export function setNoteTask(body: string, k: number, on: boolean): string {
  let seen = -1, fence = false;
  // shortcut: counts `- [ ]` lines outside code fences, the page counts checkboxes; a checkbox typed as raw HTML, or a `- [ ]` line inside an indented code block, shifts the count: parse with marked's lexer if that ever shows
  return body.split('\n').map((l) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    return !fence && TASK.test(l) && ++seen === k ? l.replace(TASK, `$1${on ? 'x' : ' '}$2`) : l;
  }).join('\n');
}
const ICON = { // 14 px marks for the bar on an image: on its own line (text above and below it: a box over one line read as a monitor), text to its right, text to its left
  block: '<path d="M2 2h10M2 12h10"/><rect x="3" y="4.5" width="8" height="5" rx="1"/>',
  left: '<rect x="2" y="2" width="5" height="6" rx="1"/><path d="M9 3h3M9 7h3M2 11h10"/>',
  right: '<rect x="7" y="2" width="5" height="6" rx="1"/><path d="M2 3h3M2 7h3M2 11h10"/>',
};
const SIDE = { block: 'On its own line', left: 'Left, text beside it', right: 'Right, text beside it' };
marked.use({ renderer: { image({ href, text }) {
  const name = NOTE_IMG.exec(href)?.[1];
  if (!name) return false; // any other image: as marked writes it (the page's policy loads only its own)
  const s = parseImg(text), side = s.align ?? 'block';
  const bar = (Object.keys(ICON) as (keyof typeof ICON)[]).map((k) =>
    `<button type="button" data-wrap="${k}" aria-pressed="${k === side}" aria-label="${SIDE[k]}" data-tip="${SIDE[k]}"><svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">${ICON[k]}</svg></button>`).join('');
  return `<span class="md-img md-img-${side}" data-src="${esc(href)}"${s.w ? ` style="--w:${s.w}px"` : ''}><img src="/api/notes-img/${name}" alt="${esc(s.alt)}" draggable="false"><span class="md-img-bar">${bar}<button type="button" data-larger aria-label="View larger" data-tip="View larger"><svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 2.5h3v3M11.5 2.5 8 6M5.5 11.5h-3v-3M2.5 11.5 6 8"/></svg></button></span><span class="md-img-grip" data-tip="Drag to resize"></span></span>`;
} } });

const LANG: Record<string, string> = { 'c++': 'cpp', cc: 'cpp', h: 'cpp', hpp: 'cpp' };

// `host` is the element made for one drawing; while it has `is-drawn`, the source block after it is hidden.
// Only if the drawing code cannot load (the app was rebuilt under an open page) does the block show its source.
function NoDrawing({ host }: { source: string; host: HTMLElement }) {
  useLayoutEffect(() => { host.classList.remove('is-drawn'); }, [host]);
  return <></>;
}
const Drawing = lazy(() => import('./visual').catch(() => ({ default: NoDrawing })));

export function Markdown({ text, className, onTask, inlineColors }: {
  text: string; className?: string;
  /** Given: the checklist boxes can be ticked; called with the box's place among the boxes and its new state. */
  onTask?(k: number, on: boolean): void;
  /** Inline code is coloured as C++ too, in the editor's font: the notes, where he studies (his ask, 2026-12-14). */
  inlineColors?: boolean;
}) {
  const { problems, open } = useContext(ProblemRefs);
  const canTick = !!onTask;
  const html = useMemo(() => {
    const h = renderMarkdown(text, problems);
    return canTick ? h.replace(/(<input\b[^>]*?) disabled(?:="")?/g, '$1') : h; // marked writes the boxes disabled
  }, [text, problems, canTick]);
  const host = useRef<HTMLDivElement>(null);

  // each ```visual block gets an element before it, and its drawing is rendered into that element
  const [drawings, setDrawings] = useState<{ host: HTMLElement; source: string }[]>([]);
  useLayoutEffect(() => {
    const found = [...host.current!.querySelectorAll<HTMLElement>('code[data-lang="visual"]')].map((code) => {
      const el = document.createElement('div');
      el.className = 'md-visual is-drawn';
      code.closest('.codeblock')!.before(el);
      return { host: el, source: code.textContent ?? '' };
    });
    setDrawings((d) => (found.length || d.length ? found : d));
    return () => found.forEach((f) => f.host.remove());
  }, [html]);

  useEffect(() => {
    const blocks = [...host.current!.querySelectorAll<HTMLElement>(`code[data-lang]:not([data-lang="visual"])${inlineColors ? ', :not(pre) > code' : ''}`)];
    if (!blocks.length) return;
    let gone = false;
    loadMonaco().then((monaco) => Promise.all(blocks.map(async (code) => {
      const src = code.textContent ?? '';
      const lang = (code.dataset.lang ?? 'cpp').toLowerCase();
      // it writes spaces as no-break ones: a line that has to wrap would break inside a word
      let out = (await monaco.editor.colorize(src.replace(/\n$/, ''), LANG[lang] ?? lang, { tabSize: 4 })).replace(/\u00a0|&nbsp;|&#160;/g, ' ');
      if (!code.dataset.lang) out = out.replace(/<br\/>$/, ''); // inline: one line
      else { // each line knows how far in it starts: where code wraps (the chat), it goes on under its own start
        const lines = src.split('\n');
        let k = 0;
        out = out.replace(/(.*?)<br\/>/g, (all) => `<span class="md-line" style="--in:${/^\s*/.exec((lines[k++] ?? '').replace(/\t/g, '    '))![0].length}">${all}</span>`);
      }
      if (!gone && code.isConnected && code.textContent === src) { code.innerHTML = out; code.dataset.highlighted = ''; }
    }))).catch(() => { /* highlighting is a nicety: the code stays readable as plain text */ });
    return () => { gone = true; };
  }, [html, inlineColors]);

  return (
    <>
      <div ref={host} className={`md ${inlineColors ? 'md-inline-colors ' : ''}${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }}
        onClick={(e) => {
          const box = e.target as HTMLInputElement;
          if (onTask && box.matches?.('input[type="checkbox"]')) return onTask([...host.current!.querySelectorAll('input[type="checkbox"]')].indexOf(box), box.checked);
          if (playCard(e.target as Element)) return;
          const id = (e.target as Element).closest?.<HTMLElement>('[data-problem]')?.dataset.problem;
          if (id) open(id);
        }} />
      {drawings.map((d, k) => createPortal(<Suspense fallback={<Skeleton />}><Drawing source={d.source} host={d.host} /></Suspense>, d.host, String(k)))}
    </>
  );
}
