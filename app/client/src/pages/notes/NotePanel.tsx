// The note panel beside the graph: the open node rendered (breadcrumb, title, actions, markdown, file path, Ask the coach),
// or its editor (title, toolbar, Write | Preview, markdown source with line numbers, Unsaved, Cancel / Save).
import type React from 'react';
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BlockError, Button, IconButton, Markdown, Menu, openDialog, Popover, ProblemRefs, toast } from '../../ui';
import { setNoteImage, setNoteTask } from '../../ui/Markdown';
import {
  ArrowLeft, ArrowRight, Bold, BookmarkPlus, BotMessageSquare, ChevronRight, Code, Eye, FileText, GitBranchPlus, ImagePlus, Link, List, ListChecks, Move, Pencil, RefreshCw, SquareCode, TextAlignStart, Trash2, WrapText,
} from '../../ui/icons';
import { useStored } from '../../util';
import { savedGlyph } from './Graph';
import { hasCode, hasProse, slug, type TNode } from './tree';

export interface Edit {
  topic: string;
  /** the node being edited; null for a new branch */
  id: string | null;
  /** a new branch goes into this parent at `index` */
  parentId: string | null; index: number;
  /** where the node sat in its file when the edit started: finds its place again if it is renamed on disk */
  path: number[];
  title: string; body: string; origTitle: string; origBody: string;
  /** the file version the text was started from: saving sends it, so a change on disk gives 409 instead of being overwritten */
  base: string | null;
  preview: boolean; conflict: boolean; saving: boolean;
  /** the file on disk changed this very branch while he wrote (or `gone`: renamed or removed, `id` = the node now at its place).
   *  Save waits until he picks a version. */
  theirs: { title: string; body: string; gone?: boolean; id?: string | null } | null;
}
export type Pick = 'mine' | 'theirs' | 'new' | 'replace';
const short = (s: string) => (s.length > 28 ? `${s.slice(0, 27)}…` : s);
export const isDirty = (e: Edit) => e.title !== e.origTitle || e.body !== e.origBody;

function Crumbs({ trail }: { trail: string[] }) {
  return (
    <nav className="crumbs" aria-label="Path">
      <FileText aria-hidden="true" />
      {(trail.length ? trail : ['notes/']).map((t, i) => <span key={i} className="crumb">{i > 0 && <ChevronRight aria-hidden="true" />}{t}</span>)}
    </nav>
  );
}

type OnBody = (n: TNode, body: string, what: string) => void;

/** A note's text. An image is changed where it is read: its corner drags to a new width, the bar on it picks where the text goes. */
function NoteText({ node, onBody }: { node: TNode; onBody: OnBody }) {
  // an image being resized by its grip: where the drag began and how wide it was (a right-hand image grows leftwards)
  const grip = useRef<{ box: HTMLElement; src: string; k: number; x: number; w: number; dir: number; was: string } | null>(null);
  const imgOf = (t: EventTarget) => {
    const box = (t as Element).closest?.<HTMLElement>('.md-img');
    if (!box) return null;
    const src = box.dataset.src!;
    const k = [...box.closest('.md')!.querySelectorAll<HTMLElement>('.md-img')].filter((b) => b.dataset.src === src).indexOf(box);
    return { box, src, k };
  };
  const body = node.body.trim();
  // An image set beside the text takes the line for itself when its width leaves the text under 190px (ui.css, .md-img-left).
  // Its bar then says what is on screen: own line filled, the chosen side kept as a ring (a bar that still lit "text beside
  // it" read as a broken wrap: learner critic, 2026-12-11). The same test as the CSS, on the same widths.
  const pics = useRef<HTMLDivElement>(null);
  const mark = () => pics.current?.querySelectorAll<HTMLElement>('.md-img-left, .md-img-right').forEach((b) => {
    const line = b.closest<HTMLElement>('p, li, td, th, blockquote, div')!, cs = getComputedStyle(line);
    const alone = parseFloat(b.style.getPropertyValue('--w')) + 190 > line.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    b.toggleAttribute('data-alone', alone);
    const side = b.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (side) side.dataset.tip = `${side.getAttribute('aria-label')}${alone ? ': no room at this width' : ''}`;
  });
  useLayoutEffect(() => {
    if (!pics.current) return;
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(pics.current);
    return () => ro.disconnect();
  }, [body]);
  return (
    <div className="img-edit" ref={pics}
      onPointerDown={(e) => {
        const im = (e.target as Element).closest('.md-img-grip') && imgOf(e.target);
        if (!im) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        im.box.classList.add('is-sizing');
        grip.current = { ...im, x: e.clientX, w: im.box.offsetWidth, dir: im.box.classList.contains('md-img-right') ? -1 : 1, was: im.box.style.getPropertyValue('--w') };
      }}
      onPointerMove={(e) => { const g = grip.current; if (!g) return; g.box.style.setProperty('--w', `${Math.max(64, Math.round(g.w + g.dir * (e.clientX - g.x)))}px`); mark(); }}
      onPointerUp={() => {
        const g = grip.current;
        grip.current = null;
        if (!g) return;
        g.box.classList.remove('is-sizing');
        if (Math.abs(g.box.offsetWidth - g.w) > 3) onBody(node, setNoteImage(node.body, g.src, g.k, { w: g.box.offsetWidth }), 'resized an image'); // offsetWidth: what the pane let it be
        else { g.box.style.setProperty('--w', g.was); mark(); } // a touch, not a drag: no width is left behind ('' takes the property away)
      }}
      onPointerCancel={() => { const g = grip.current; grip.current = null; g?.box.classList.remove('is-sizing'); g?.box.style.setProperty('--w', g.was); mark(); }}
      onClick={(e) => {
        const t = e.target as Element, im = imgOf(e.target);
        const side = t.closest<HTMLElement>('[data-wrap]:not([aria-pressed="true"])')?.dataset.wrap; // the side it has already: nothing to write
        if (side && im) onBody(node, setNoteImage(node.body, im.src, im.k, { align: side === 'block' ? null : side as 'left' | 'right' }), 'moved an image');
        // a picture in a narrow note is too small to read: a click on it, or the bar's last button, shows it large
        const pic = t.closest('[data-larger]') || t.matches('.md-img > img') ? im?.box.querySelector('img') : null;
        if (pic) void openDialog({ title: pic.alt && pic.alt !== 'image' ? pic.alt : 'Picture', render: (close) => <><img className="img-view" src={pic.src} alt={pic.alt} /><div className="buttons"><Button kbd="Esc" onClick={() => close(null)}>Close</Button></div></> });
      }}>
      <Markdown text={body} inlineColors onTask={(k, on) => onBody(node, setNoteTask(node.body, k, on), on ? 'ticked an item' : 'cleared an item')} />
    </div>
  );
}

/** The branches under a note, one row each: its facts as marks, or a place to start writing when it is empty. A click opens
 *  the row in place, like a dropdown (his ask, 2026-12-20); the arrow at its end opens the branch as a page of its own. */
function Kids({ nodes, ...p }: {
  nodes: TNode[]; open: string[]; came: string | null; onToggle(id: string): void; onEnter(id: string): void; onWrite(n: TNode): void; onBody: OnBody;
}) {
  return (
    <div className="note-kids" aria-label="Branches">
      {nodes.map((c) => {
        const b = c.body.trim(), open = p.open.includes(c.id), empty = !b && !c.children.length;
        const solved = c.problems.filter((x) => x.status === 'solved').length;
        return (
          <Fragment key={c.id}>
            <div className="note-kid" data-kid={c.id}>
              <button type="button" className="note-kid-title" aria-expanded={open} autoFocus={c.id === p.came} onClick={() => p.onToggle(c.id)}>
                <ChevronRight className="fold-arrow" aria-hidden="true" />{c.title}
                {hasProse(b) && !c.problems.length && <TextAlignStart className="node-mark" aria-label="has prose" />}
                {hasCode(b) && <Code className="node-mark" aria-label="has code" />}
                {c.problems.length > 0 && <span className="node-fig num" aria-label={`${solved} of ${c.problems.length} saved problems solved`}><i className={`glyph glyph-${savedGlyph(solved, c.problems.length)}`} aria-hidden="true" />{solved}/{c.problems.length}</span>}
                {c.children.length > 0 && <span className="ol-count num" aria-label={`${c.children.length} branches`}>{c.children.length}</span>}
              </button>
              {empty && !open && <button type="button" className="note-blank note-write" onClick={() => p.onWrite(c)}><Pencil aria-hidden="true" />Write</button>}
              <IconButton icon={ArrowRight} label="Open as a page" aria-label={`Open ${c.title} as a page`} onClick={() => p.onEnter(c.id)} />
            </div>
            {open && (
              <div className="note-kid-in">
                {b && <NoteText node={c} onBody={p.onBody} />}
                {empty && <button type="button" className="note-blank" onClick={() => p.onWrite(c)}><Pencil aria-hidden="true" />Empty · write here</button>}
                {c.children.length > 0 && <Kids {...p} nodes={c.children} />}
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

export function NoteView({ node, trail, onEdit, onAddChild, onAddBelow, onMove, onOut, onDelete, onWrite, onAsk, onBody, open, onToggle, back, onBack, onEnter }: {
  node: TNode; trail: string[]; onEdit(): void; onAddChild(): void; onAddBelow(): void; onMove(d: -1 | 1): void; onOut(): void; onDelete(): void;
  onWrite(n: TNode): void; onAsk(): void;
  /** The text of this note, or of a branch open in place under it, with one image link or checklist box changed: saved at once. */
  onBody: OnBody;
  /** The rows open in place, by id. */
  open: string[]; onToggle(id: string): void;
  /** The page Back comes out on (none on a topic); `onEnter` opens a row as a page. */
  back: TNode | null; onBack(): void; onEnter(id: string): void;
}) {
  const came = useRef<string | null>(null); // the page Back came out of: its row takes the focus, so he is where he left
  useEffect(() => { came.current = null; }, [node.id]);
  const siblings = node.parent ? node.parent.children.length : 0;
  const i = node.path[node.path.length - 1] ?? 0;
  const body = node.body.trim();
  return (
    <section className="note panel" aria-label="Note">
      <header className="note-head">
        <div className="note-up">
          {back && <Button size="sm" icon={ArrowLeft} tip={`Back to ${back.title}`} data-action="note-back" onClick={() => { came.current = node.id; onBack(); }}>Back</Button>}
          <Crumbs trail={trail} />
        </div>
        <div className="note-title-row">
          <h2 className="note-title" data-tip={node.title.length > 60 ? node.title : undefined}>{node.title}</h2>
          <Button size="sm" icon={Pencil} kbd="E" onClick={onEdit}>Edit</Button>
          {node.depth === 0
            ? <IconButton icon={GitBranchPlus} label="Add a branch" kbd="Tab" onClick={onAddChild} />
            : <Menu iconOnly icon={GitBranchPlus} label="Add a branch" align="end" items={[
                { label: 'Child of this', icon: GitBranchPlus, note: 'Tab', disabled: node.depth >= 6, onSelect: onAddChild },
                { label: 'Below this', icon: List, onSelect: onAddBelow },
              ]} />}
          {node.depth > 0 && <Menu iconOnly icon={Move} label="Move" align="end" items={[
            { label: 'Move up', note: 'Alt ↑', disabled: i === 0, onSelect: () => onMove(-1) },
            { label: 'Move down', note: 'Alt ↓', disabled: i >= siblings - 1, onSelect: () => onMove(1) },
            { label: 'Out as its own topic', onSelect: onOut }, // what a drop on empty space of the map does, without the mouse
          ]} />}
          <IconButton icon={Trash2} label={node.depth ? 'Delete' : 'Delete topic'} kbd="Del" onClick={onDelete} />
        </div>
      </header>
      <div className="note-body" key={node.id /* a page starts at its top */}>
        {body ? (
          <NoteText node={node} onBody={onBody} />
        ) : !node.children.length && (
          <button type="button" className="note-blank" onClick={onEdit}><Pencil aria-hidden="true" />Empty · write here<kbd className="kbd">E</kbd></button>
        )}
        {node.children.length > 0 && (
          <Kids nodes={node.children} open={open} came={came.current} onToggle={onToggle} onEnter={onEnter} onWrite={onWrite} onBody={onBody} />
        )}
      </div>
      <footer className="note-foot">
        <code className="path" data-tip={`gym/notes/${node.topic}.md`}>notes/{node.topic}.md</code>
        <span className="space" />
        <Button size="sm" variant="ghost" icon={BotMessageSquare} tip="Send this note to the coach to teach from" onClick={onAsk}>Ask the coach</Button>
      </footer>
    </section>
  );
}

const TOOLS = [
  { icon: Bold, label: 'Bold', kbd: 'Ctrl+B', wrap: ['**', '**'] },
  { icon: Code, label: 'Inline code', wrap: ['`', '`'] },
  { icon: SquareCode, label: 'Code block', wrap: ['\n```cpp\n', '\n```\n'] },
  { icon: List, label: 'List item', wrap: ['- ', ''] },
  { icon: ListChecks, label: 'Checklist item', wrap: ['- [ ] ', ''] },
  { icon: Link, label: 'Link', wrap: ['[', '](https://)'] },
] as const;

/** Sends an image to notes/img/ and gives the markdown that shows it. */
async function upload(file: Blob): Promise<string> {
  const res = await fetch('/api/notes-img', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
  // a page newer than its server (an update waits for every Claude tab to be idle before the app restarts itself)
  if (res.status === 404) throw new Error('the app has to restart once before it takes pictures; it does that by itself when no Claude tab is busy');
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return `![image](img/${data.name})`;
}

/** Types into the textarea through the browser's own edit command, so Ctrl+Z still undoes it. */
function insert(t: HTMLTextAreaElement, before: string, after = '') {
  const sel = t.value.slice(t.selectionStart, t.selectionEnd);
  t.focus();
  if (!document.execCommand('insertText', false, before + sel + after)) t.setRangeText(before + sel + after, t.selectionStart, t.selectionEnd, 'end');
  if (!sel && after) t.selectionStart = t.selectionEnd = t.selectionEnd - after.length; // caret between the marks
}

export function NoteEditor({ edit, trail, isTopic, topics, onChange, onSave, onCancel, onReload, onResolve }: {
  edit: Edit; trail: string[]; isTopic: boolean; topics: string[]; onChange(patch: Partial<Edit>): void; onSave(): void; onCancel(): void; onReload(): void;
  onResolve(pick: Pick): void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const { problems } = useContext(ProblemRefs);
  const [find, setFind] = useState('');
  const [wrap, setWrap] = useStored('notes.wrap', true); // word wrap in the write area: on unless he turns it off (owner, 2026-12-10)
  const lines = edit.body.split('\n');
  const dirty = isDirty(edit);
  const matches = problems.filter((p) => `${p.title} ${p.id}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8);

  // A wrapped line takes several rows, so each line number gets the height its line has in .md-mirror, a hidden copy of
  // the text with the text area's width and wrapping. Measured again when the text or the pane's width changes.
  useLayoutEffect(() => {
    const g = gutter.current, m = mirror.current, t = area.current;
    if (!g || !t) return; // preview
    const fit = () => {
      // the exact width, not clientWidth: the pane's share gives the text area a fraction of a pixel (417.6), and a copy
      // rounded up to 418 kept a 52-character row that the text area had to break: every number below sat one row too high
      if (m) m.style.width = `${t.getBoundingClientRect().width - (t.offsetWidth - t.clientWidth)}px`;
      Array.from(g.children).forEach((n, i) => { (n as HTMLElement).style.height = m ? `${(m.children[i] as HTMLElement).offsetHeight}px` : ''; });
    };
    fit();
    if (!m) return;
    const ro = new ResizeObserver(fit);
    ro.observe(t);
    return () => ro.disconnect();
  }, [wrap, edit.body, edit.preview]);

  // images come in three ways: pasted, dropped on the text, or picked with the toolbar's button
  const picker = useRef<HTMLInputElement>(null);
  const addImages = async (list: FileList | null | undefined) => {
    for (const f of [...(list ?? [])].filter((x) => x.type.startsWith('image/'))) {
      try {
        const md = await upload(f);
        if (area.current) insert(area.current, `${md}\n`);
      } catch (e: any) {
        toast({ tone: 'error', message: <>The image was not added: {e.message}</> });
      }
    }
  };
  const hasImage = (d: DataTransfer | null) => [...(d?.items ?? [])].some((i) => i.kind === 'file' && i.type.startsWith('image/'));
  const keys = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); onSave(); }
    else if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onCancel(); }
    else if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); onChange({ preview: !edit.preview }); }
    else if (mod && e.key.toLowerCase() === 'b' && area.current && e.target === area.current) { e.preventDefault(); insert(area.current, '**', '**'); }
    else return;
    e.stopPropagation();
  };

  // a topic is its file: a new name renames it, and the line under the name says so before Save (both critics, 2026-12-14)
  const name = isTopic ? slug(edit.title) : edit.topic;
  const renaming = isTopic && !!name && name !== edit.topic;
  const taken = renaming && topics.includes(name);
  const file = renaming && !taken ? name : edit.topic;
  return (
    <section className="note note-edit panel" aria-label="Note editor" onKeyDown={keys}>
      <header className="note-head">
        <div className="note-crumb-row">
          <Crumbs trail={trail} />
          <div className="seg seg-sm" data-tip="Write or preview" data-kbd="Ctrl+P">
            <button type="button" className={edit.preview ? '' : 'is-on'} aria-pressed={!edit.preview} onClick={() => onChange({ preview: false })}><Pencil aria-hidden="true" />Write</button>
            <button type="button" className={edit.preview ? 'is-on' : ''} aria-pressed={edit.preview} onClick={() => onChange({ preview: true })}><Eye aria-hidden="true" />Preview</button>
          </div>
        </div>
        <input className="field note-title-field" value={edit.title} aria-label={isTopic ? 'Topic (the file name)' : 'Branch title'} placeholder={isTopic ? 'Topic name' : 'Branch title'}
          maxLength={isTopic ? 80 : 200} data-tip={isTopic ? 'The topic is the file name: spaces become dashes' : undefined} autoFocus={!isTopic && !edit.title}
          onChange={(e) => onChange({ title: e.target.value })} />
        {renaming && (taken
          ? <span className="field-error note-rename" role="alert">notes/{name}.md already exists.</span>
          : <span className="field-hint note-rename">Renames <code>notes/{edit.topic}.md</code> to <code>notes/{name}.md</code>, with its branches</span>)}
      </header>
      {edit.conflict && !edit.theirs && (
        <BlockError title="Changed on disk, not saved" detail="Your text stays here."
          action={<Button size="sm" icon={RefreshCw} onClick={onReload}>Reload file</Button>} />
      )}
      {edit.theirs && (edit.theirs.gone ? (
        <BlockError title="Renamed or removed on disk" detail={edit.theirs.id ? <>In its place now: <b>{edit.theirs.title}</b></> : 'Your text stays here.'}
          action={<span className="pick">
            {edit.theirs.id && <Button size="sm" onClick={() => onResolve('replace')}>Replace "{short(edit.theirs.title)}"</Button>}
            <Button size="sm" onClick={() => onResolve('new')}>Save as new branch</Button>
          </span>} />
      ) : (
        <BlockError title="Changed on disk too" detail={<code className="theirs">{edit.theirs.body || '(empty)'}</code>}
          action={<span className="pick">
            <Button size="sm" onClick={() => onResolve('mine')} tip="Your text replaces the copy on disk">Keep mine</Button>
            <Button size="sm" onClick={() => onResolve('theirs')} tip="The copy on disk replaces your text">Take theirs</Button>
          </span>} />
      ))}
      <div className="md-tools">
        {TOOLS.map((t) => (
          <IconButton key={t.label} icon={t.icon} label={t.label} kbd={'kbd' in t ? t.kbd : undefined} disabled={edit.preview}
            onClick={() => area.current && insert(area.current, t.wrap[0], t.wrap[1])} />
        ))}
        <span className="md-tools-sep" />
        <Popover label="Link a problem" icon={BookmarkPlus} size="sm" tip="Insert a problem chip" panelLabel="Link a problem">
          {(close) => (
            <div className="link-problem">
              <input className="field" data-autofocus autoFocus placeholder="Find a problem" aria-label="Find a problem" value={find} onChange={(e) => setFind(e.target.value)} />
              <div className="menu">
                {matches.map((p) => (
                  <button key={p.id} type="button" className="menu-item" onClick={() => { close(); setFind(''); requestAnimationFrame(() => area.current && insert(area.current, `\`${p.id}\``)); }}>
                    <i className={`glyph glyph-${p.status}`} aria-hidden="true" /><span>{p.title}</span><span className="menu-note num">L{p.level}</span>
                  </button>
                ))}
                {!matches.length && <span className="chip chip-empty">No match</span>}
              </div>
            </div>
          )}
        </Popover>
        <IconButton icon={ImagePlus} label="Image: choose, paste or drop" data-action="note-image" disabled={edit.preview} onClick={() => picker.current?.click()} />
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { void addImages(e.target.files); e.target.value = ''; }} />
        <span className="md-tools-sep" />
        <IconButton icon={WrapText} label="Word wrap" data-action="note-wrap" aria-pressed={wrap} disabled={edit.preview} onClick={() => { setWrap(!wrap); area.current?.focus(); }} />
        <span className="space" />
        {dirty && <span className="dirty"><i className="dot dot-dirty" aria-hidden="true" />Unsaved</span>}
      </div>
      {edit.preview ? (
        <div className="note-body note-preview">{edit.body.trim() ? <Markdown text={edit.body} inlineColors /> : <span className="chip chip-empty">Nothing yet</span>}</div>
      ) : (
        <div className="md-source">
          <div className="md-gutter num" ref={gutter} aria-hidden="true">{lines.map((_, i) => <span key={i}>{i + 1}</span>)}</div>
          {wrap && <div className="md-mirror" ref={mirror} aria-hidden="true">{lines.map((l, i) => <div key={i}>{l || ' '}</div>)}</div>}
          {/* shortcut: one textarea, so word wrap is all or nothing (code lines fold with the prose; the toggle turns it off); a wrap-prose / no-wrap-code source needs a real editor (Monaco) here */}
          <textarea ref={area} className={`md-area${wrap ? ' is-wrap' : ''}`} value={edit.body} wrap={wrap ? undefined : 'off'} spellCheck={false} aria-label="Markdown" autoFocus={!!edit.title || isTopic}
            placeholder={'Write in markdown.\n```cpp\ncode here\n```'}
            onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
            onChange={(e) => onChange({ body: e.target.value })}
            onPaste={(e) => { if (hasImage(e.clipboardData)) { e.preventDefault(); void addImages(e.clipboardData.files); } }}
            onDragOver={(e) => { if (hasImage(e.dataTransfer)) e.preventDefault(); }}
            onDrop={(e) => { if (hasImage(e.dataTransfer)) { e.preventDefault(); void addImages(e.dataTransfer.files); } }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
                // Enter in a list or checklist item starts the next one; on an empty item it ends the list
                const t = e.currentTarget, start = t.value.lastIndexOf('\n', t.selectionStart - 1) + 1;
                const m = /^(\s*[-*+] (?:\[[ xX]\] )?)(.*)/.exec(t.value.slice(start, t.selectionStart));
                if (!m) return;
                e.preventDefault();
                if (m[2]) return insert(t, `\n${m[1].replace(/\[[xX]\]/, '[ ]')}`);
                t.setSelectionRange(start, t.selectionStart);
                if (!document.execCommand('delete')) t.setRangeText(''); // insert() would type the selected marker back
                return;
              }
              if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
              e.preventDefault(); // Tab indents, so code can be typed here; Shift+Tab takes one level off the line
              const t = e.currentTarget;
              if (!e.shiftKey) return insert(t, '    ');
              const start = t.value.lastIndexOf('\n', t.selectionStart - 1) + 1;
              const n = /^ {1,4}|^\t/.exec(t.value.slice(start))?.[0].length ?? 0;
              if (!n) return;
              const caret = t.selectionStart;
              t.setSelectionRange(start, start + n);
              insert(t, '');
              t.setSelectionRange(Math.max(start, caret - n), Math.max(start, caret - n));
            }} />
        </div>
      )}
      <footer className="note-foot">
        <code className="path" data-tip={`gym/notes/${file}.md`}>notes/{file}.md</code>
        <span className="space" />
        <Button size="sm" variant="ghost" kbd="Esc" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" kbd="Ctrl+Enter" busy={edit.saving} disabled={!!edit.theirs} onClick={onSave}>Save</Button>
      </footer>
    </section>
  );
}
