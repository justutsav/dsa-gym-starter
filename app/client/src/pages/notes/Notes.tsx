// Notes: his own knowledge base. gym/notes/<topic>.md files (headings are branches) drawn as a tree graph he manages,
// or as an outline (the same tree as a foldable document). The note panel shows and edits the selected branch.
// The coach edits the same files; a change on disk reloads the graph and never touches text being edited.
import type React from 'react';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { ViewHeader } from '../../shell/ViewHeader';
import { usePane } from '../../shell/layout';
import { BlockError, Button, Chip, confirmDialog, EmptyState, IconButton, Keys, openDialog, ProblemRefs, Skeleton, toast } from '../../ui';
import { Eye, FileText, Layers, List, Maximize, Minus, Network, Pencil, Plus, Search, X } from '../../ui/icons';
import { Divider, isStringOrNull, useStored } from '../../util';
import { Graph } from './Graph';
import { type Edit, isDirty, NoteEditor, NoteView, type Pick } from './NotePanel';
import { Outline } from './Outline';
import { ancestors, at, buildTree, countBranches, editDoc, findNode, layout, moveNode, type NoteDoc, type NoteFile, slug, STARTER, type TNode, TOPIC, walk } from './tree';
import './notes.css';

const DEPTHS = [1, 2, 3, 99] as const; // 99 = All
const KEYS: [string, string][] = [['Space', 'fold'], ['Enter', 'open'], ['E', 'edit'], ['Tab', 'add branch'], ['Del', 'delete']];
const EDIT_KEYS: [string, string][] = [['Ctrl+Enter', 'save'], ['Esc', 'cancel'], ['Tab', 'indent'], ['Ctrl+P', 'preview']];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const starter = (): NoteDoc => ({ body: '', children: STARTER.map((title) => ({ title, body: '', children: [] })) });

function KeyHints({ keys }: { keys: [string, string][] }) {
  return <span className="keyhints">{keys.map(([k, l]) => <span key={k}><Keys combo={k} />{l}</span>)}</span>;
}

function NewTopicForm({ existing, close }: { existing: string[]; close(v: string | null): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const s = slug(name);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!s || !TOPIC.test(s)) return setError('Use letters or digits.');
    if (existing.includes(s)) return setError(`notes/${s}.md already exists.`);
    close(s);
  };
  return (
    <form className="new-topic" onSubmit={submit} noValidate>
      <label className="field-stack">
        <span className="field-label">Name</span>
        <input data-autofocus className={`field${error ? ' is-error' : ''}`} value={name} placeholder="sliding-window" spellCheck={false} maxLength={80}
          aria-invalid={!!error} onChange={(e) => { setName(e.target.value); setError(''); }} />
        {error && <span className="field-error" role="alert">{error}</span>}
      </label>
      <div className="hint-line"><FileText aria-hidden="true" /><code>notes/{s || '…'}.md</code>{STARTER.map((b) => <Chip key={b}>{b}</Chip>)}</div>
      <div className="dialog-foot">
        <Button variant="ghost" kbd="Esc" onClick={() => close(null)}>Cancel</Button>
        <Button type="submit" variant="primary" kbd="Enter">Create</Button>
      </div>
    </form>
  );
}

/** A stored edit has the fields this page reads (guard for useStored). */
type Writes = (readonly [string, NoteDoc | null])[]; // whole files to save, in order; null: the file goes away
/** A change made on the map and how to take it back: the files as they were, and (as text) as the change left them. */
interface Undo { what: string; before: Writes; after: (readonly [string, string | null])[]; select: string; close?(): void } // close: takes its toast (with the Undo button) off the screen // select: the node it was done to
const asText = (doc?: NoteDoc | null) => (doc ? JSON.stringify(doc) : null);
const isShare = (v: unknown) => v === null || (typeof v === 'number' && v >= 0.2 && v <= 0.8); // a stored share of the height
const isEdit = (v: unknown) => v === null || (typeof v === 'object' && Array.isArray((v as Edit).path)
  && (['topic', 'title', 'body', 'origTitle', 'origBody'] as const).every((k) => typeof (v as Edit)[k] === 'string'));

export function Notes({ dataVersion }: { dataVersion: number }) {
  const { problems, open: openProblem } = useContext(ProblemRefs);
  const [files, setFiles] = useState<NoteFile[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [openIds, setOpenIds] = useStored<string[] | null>('notes.open', null, (v) => v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'))); // null: every topic open, nothing deeper
  const [sel, setSel] = useStored<string | null>('notes.sel', null, isStringOrNull);
  const [rows, setRows] = useStored<string[]>('notes.kids', [], (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')); // the branches open in place in the note panel, by id
  const cameFrom = useRef<Record<string, string>>({}); // a page -> the page whose row he opened it from: Back comes out there
  const [mode, setMode] = useStored<'graph' | 'outline'>('notes.mode', 'graph', (v) => v === 'graph' || v === 'outline');
  const [dir, setDir] = useStored<'lr' | 'tb'>('notes.dir', 'lr', (v) => v === 'lr' || v === 'tb'); // the graph grows left to right, or top down with notes/ on top
  const [q, setQ] = useState('');
  // the edit is stored, so typed text survives a page reload (F5 in the app window); it is rebased on the file when it loads
  const [edit, setEdit] = useStored<Edit | null>('notes.edit', null, isEdit);
  const editRef = useRef(edit);
  const waits = useRef<(() => void) | null>(null); // closes the "not saved" toast of leave()
  editRef.current = edit;
  useEffect(() => { if (!edit) waits.current?.(); }, [edit]); // saved or cancelled: nothing waits any more
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null); // null: fitted to the pane
  const [panelW, setPanelW] = usePane('notes.panel', 0.42);
  // In a narrow view the note sits under the graph (notes.css, the 900 px container query): its handle then sets the
  // note's share of the height, one share for reading and one for writing. null: the design's 38% and 58%.
  const [sheet, setSheet] = usePane<number | null>('notes.sheet', null, isShare);
  const [sheetEdit, setSheetEdit] = usePane<number | null>('notes.sheetEdit', null, isShare);
  const [stacked, setStacked] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const split = useRef<HTMLDivElement>(null);
  const some = !!files?.length; // the split exists once there is a note
  useLayoutEffect(() => {
    const el = split.current;
    if (!el) return;
    const see = () => setStacked(getComputedStyle(el).getPropertyValue('--stacked').trim() === '1'); // set by the container query itself
    see();
    const ro = new ResizeObserver(see);
    ro.observe(el);
    return () => ro.disconnect();
  }, [some]);
  const search = useRef<HTMLInputElement>(null);
  const focusSel = useRef(false);

  const hasFiles = useRef(false);
  hasFiles.current = !!files;
  const load = useCallback(() => api<{ notes: NoteFile[] }>('GET', 'notes').then(
    (d) => { setFiles(d.notes); setLoadError(''); return d.notes; },
    (e) => {
      setLoadError(e.message);
      if (hasFiles.current) toast({ tone: 'error', message: <>Could not read the notes: {e.message}</> }); // the page keeps the last good copy
      return null;
    },
  ), []);
  // a change on disk (the coach, or this page's own save) reloads the files; the editor keeps its own copy of the text
  useEffect(() => { void load(); }, [dataVersion, load]);

  const patch = useCallback((p: Partial<Edit>) => setEdit((e) => (e ? { ...e, ...p } : e)), [setEdit]);
  useEffect(() => patch({ saving: false }), [patch]); // a stored draft never comes back mid-save

  /** Moves the editor onto the newest copy of its file. If this very branch changed or went away on disk, Save waits for his pick. */
  useEffect(() => {
    if (files) setEdit((e) => {
      const f = files.find((x) => x.topic === e?.topic);
      if (!e || e.saving || (f?.version ?? null) === e.base) return e;
      const next: Edit = { ...e, base: f?.version ?? null, conflict: false, theirs: null };
      if (f && e.id) {
        const nodes = walk(buildTree([f], []));
        const now = nodes.find((n) => n.id === e.id);
        if (!now) {
          const c = nodes.find((n) => n.depth > 0 && n.path.join() === e.path.join());
          next.theirs = { gone: true, id: c?.id ?? null, title: c?.title ?? '', body: c?.body ?? '' };
        } else if (now.title !== e.origTitle || now.body !== e.origBody) next.theirs = { title: now.title, body: now.body };
      }
      return next;
    });
  }, [files, setEdit]);

  // ---- the tree, with a new branch being written drawn in place ----
  const base = useMemo(() => buildTree(files ?? [], problems), [files, problems]);
  const { topics, draftId } = useMemo(() => {
    if (!files || !edit || edit.id !== null) return { topics: base, draftId: null };
    const parent = findNode(base, edit.parentId);
    if (!parent) return { topics: base, draftId: null };
    const path = [...parent.path, edit.index];
    const withDraft = files.map((f) => (f.topic !== parent.topic ? f
      : { ...f, doc: editDoc(f.doc, path, (l, i) => l.splice(i, 0, { title: edit.title.trim() || 'New branch', body: '', children: [] })) }));
    const t = buildTree(withDraft, problems);
    return { topics: t, draftId: walk(t).find((n) => n.topic === parent.topic && n.path.join() === path.join())?.id ?? null };
  }, [base, files, edit, problems]);

  const query = q.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return null;
    const hit = new Set<string>();
    for (const n of walk(topics)) {
      if (`${n.title}\n${n.body}`.toLowerCase().includes(query)) for (let p: TNode | null = n; p; p = p.parent) hit.add(p.id);
    }
    return hit;
  }, [topics, query]);
  const openSet = useMemo(() => new Set(openIds ?? topics.map((t) => t.id)), [openIds, topics]);
  const show = useCallback((n: TNode) => !matches || matches.has(n.id), [matches]);
  const isOpen = useCallback((id: string) => (matches ? matches.has(id) : openSet.has(id)) || id === findNode(topics, draftId)?.parent?.id, [matches, openSet, topics, draftId]);
  const { items, bottom } = useMemo(() => layout(topics, isOpen, show), [topics, isOpen, show]);

  const editing = !!edit;
  const waiting = !!edit && (edit.saving || isDirty(edit)); // typed text: the map dims and waits for Save or Cancel
  // the panel always shows a note: the selection, else the first topic
  const node = edit ? findNode(topics, edit.id ?? draftId) : findNode(topics, sel) ?? topics[0] ?? null;
  const lit = useMemo(() => new Set([...ancestors(node), ...(node ? [node] : [])].map((n) => n.id)), [node]);
  const trail = node ? ancestors(node).map((n) => n.title) : [];
  const back = node && (ancestors(node).find((a) => a.id === cameFrom.current[node.id]) ?? node.parent); // a row inside an open row skips a level
  const fileOf = (topic: string) => files?.find((f) => f.topic === topic) ?? null;

  const setOpen = (change: (s: Set<string>) => void) => setOpenIds((prev) => {
    const s = new Set(prev ?? topics.map((t) => t.id));
    change(s);
    return [...s];
  });
  const toggle = (id: string) => { setZoom(null); setOpen((s) => (s.has(id) ? s.delete(id) : s.add(id))); };
  /** The map stays his while the editor is open ("you made the clicking or anything in the graph not possible", 2026-12-11:
   *  an editor with nothing typed had come back at each reload, and every action on the map was dropped without a word).
   *  Nothing typed: the editor closes and the action goes on. Typed text: the action waits, and a toast says for what. */
  const leave = () => {
    const e = editRef.current;
    if (!e) return true;
    if (e.saving) return false;
    if (isDirty(e)) {
      waits.current?.(); // one such toast at a time
      waits.current = toast({ tone: 'info', icon: Pencil, message: <><b>{e.title || 'The new branch'}</b> is not saved yet.</>, action: { label: 'Save', run: () => void save() } });
      return false;
    }
    editRef.current = null; // what runs next in this same tick must find no editor
    setEdit(null);
    return true;
  };
  const select = (id: string | null) => {
    if (editRef.current && id === node?.id) return; // the note in the editor: the panel shows it already
    if (!leave()) return;
    setSel(id);
    const n = findNode(topics, id);
    if (n && n.parent && ancestors(n).some((a) => !openSet.has(a.id))) setOpen((s) => ancestors(n).forEach((a) => s.add(a.id)));
  };
  const setDepth = (d: number) => {
    setZoom(null);
    setOpenIds(walk(base).filter((n) => n.depth <= d - 2).map((n) => n.id));
  };
  const foldable = walk(base).filter((n) => n.children.length || n.problems.length);
  const depthOn = DEPTHS.find((d) => foldable.every((n) => openSet.has(n.id) === (n.depth <= d - 2))) ?? null;

  // ---- writes ----
  const put = (topic: string, doc: NoteDoc, version: string | null) => api<{ version: string }>('PUT', `notes/${topic}`, { doc, base: version });
  /** Saves trees in order, each on the version `list` has of it. */
  const writeAll = async (writes: Writes, list: NoteFile[]) => {
    for (const [t, doc] of writes) {
      const v = list.find((f) => f.topic === t)?.version ?? null;
      if (doc) await put(t, doc, v);
      else if (v !== null) await api('DELETE', `notes/${t}`);
    }
  };
  /** A change to the tree made on the map (a move, a new order, a delete): saved, and remembered so that Ctrl+Z takes
   *  it back (owner, 2026-12-11: "add ctrl+z to the maps"). Gives the files after it; throws when a save fails (a
   *  change on disk in between gives 409). */
  const undos = useRef<Undo[]>([]);
  const remember = (what: string, select: string, before: Writes, now: NoteFile[] | null) => {
    if (now) undos.current = [...undos.current.slice(-19), { what, before, after: before.map(([t]) => [t, asText(now.find((f) => f.topic === t)?.doc)] as const), select }];
  };
  const commit = async (what: string, select: string, writes: Writes) => {
    const list = files ?? [];
    const before = writes.map(([t]) => [t, list.find((f) => f.topic === t)?.doc ?? null] as const).reverse(); // taken back in the opposite order
    await writeAll(writes, list);
    const now = await load();
    remember(what, select, before, now);
    return now;
  };
  /** Takes back a change of the map: the last one, or `u`. Whole files are written back, so only while they are still
   *  as that change left them. Text typed in the editor is never undone from here: it has its own Ctrl+Z. */
  const undo = async (u: Undo | undefined = undos.current[undos.current.length - 1]) => {
    if (!u || !undos.current.includes(u) || !leave()) return;
    undos.current = undos.current.filter((x) => x !== u);
    u.close?.(); // its "Moved ... Undo" toast would offer an undo that is already done
    const cur = await load();
    if (!cur) return;
    if (u.after.some(([t, a]) => asText(cur.find((f) => f.topic === t)?.doc) !== a)) {
      undos.current.forEach((x) => x.close?.());
      undos.current = [];
      return void toast({ tone: 'error', message: <>The notes changed after that, so <b>{u.what}</b> was not undone.</> });
    }
    try {
      await writeAll(u.before, cur);
    } catch (e: any) {
      toast({ tone: 'error', message: <>Could not undo: {e.message}</> });
      return void await load();
    }
    await load();
    setSel(u.select);
    toast({ message: <>Undone: {u.what}</>, timeout: 4000 });
  };
  /** `page`: where Ctrl+Z goes back to, when the change was made in a row open on another node's page. */
  const mutate = async (what: string, n: TNode, change: (doc: NoteDoc) => NoteDoc, page = n) => {
    const f = fileOf(n.topic), topic = n.topic;
    if (!f) return;
    const next = change(f.doc);
    if (asText(next) === asText(f.doc)) return; // the first branch moved up: nothing to save, nothing to undo
    try {
      await commit(what, page.id, [[topic, next]]);
    } catch (e: any) {
      toast({ tone: 'error', message: <>Could not save <code>notes/{topic}.md</code>: {e.message}</> });
      await load();
    }
  };

  const startEdit = (n: TNode) => {
    const f = fileOf(n.topic);
    if (!f) return;
    setEdit({ topic: n.topic, id: n.id, parentId: null, index: 0, path: n.path, title: n.title, body: n.body, origTitle: n.title, origBody: n.body, base: f.version, preview: false, conflict: false, saving: false, theirs: null });
  };
  const startNew = (parent: TNode, index: number) => {
    const f = fileOf(parent.topic);
    if (!f || parent.depth >= 6 || !leave()) return;
    setSel(parent.id);
    setEdit({ topic: parent.topic, id: null, parentId: parent.id, index, path: [], title: '', body: '', origTitle: '', origBody: '', base: f.version, preview: false, conflict: false, saving: false, theirs: null });
  };
  const addChild = (n: TNode) => startNew(n, n.children.length);
  const addBelow = (n: TNode) => (n.parent ? startNew(n.parent, n.path[n.path.length - 1] + 1) : addChild(n));

  const save = async () => {
    const e = editRef.current;
    if (!e || e.saving) return;
    if (e.theirs) return toast({ tone: 'error', message: 'Pick a version first.' });
    const title = e.title.replace(/\s+/g, ' ').trim();
    if (!title) return toast({ tone: 'error', message: 'Give the branch a title.' });
    const f = files?.find((x) => x.topic === e.topic) ?? null;
    const doc0: NoteDoc = f?.doc ?? { body: '', children: [] }; // the file was deleted on disk: saving makes it again
    const tree = buildTree([{ topic: e.topic, doc: doc0, version: '' }], problems)[0];
    let doc: NoteDoc;
    let path: number[];
    const target = e.id === null ? null : findNode([tree], e.id);
    if (target && target.depth === 0) { doc = { ...doc0, body: e.body }; path = []; }
    else if (target) { doc = editDoc(doc0, target.path, (l, i) => { l[i] = { ...l[i], title, body: e.body }; }); path = target.path; }
    else {
      // a new branch, or one that was renamed or removed on disk since: it goes back in at its place, or at the end
      const parent = findNode([tree], e.parentId ?? findNode(base, e.id)?.parent?.id ?? e.topic) ?? tree;
      const list = at(doc0, parent.path).children;
      path = [...parent.path, Math.min(e.id === null ? e.index : list.length, list.length)];
      doc = editDoc(doc0, path, (l, i) => l.splice(i, 0, { title, body: e.body, children: [] }));
    }
    // a topic is its file: a new name renames notes/<topic>.md, branches and all, as one step for Ctrl+Z (his ask,
    // 2026-12-14: "unable to change the heading which should be bit manipulation")
    const name = target?.depth === 0 ? slug(title) : e.topic;
    if (name !== e.topic) {
      if (!TOPIC.test(name)) return toast({ tone: 'error', message: 'Use letters or digits.' });
      if (files?.some((x) => x.topic === name)) return toast({ tone: 'error', message: `notes/${name}.md already exists.` });
      if ((f?.version ?? null) !== e.base) return patch({ conflict: true }); // changed on disk since it was opened: Reload file first
      patch({ saving: true });
      let now: NoteFile[] | null;
      try {
        now = await commit(`renamed ${e.topic} to ${name}`, e.topic, [[name, doc], [e.topic, null]]);
      } catch (err: any) {
        patch({ saving: false });
        return toast({ tone: 'error', message: <>Could not rename: {err.message}</> });
      }
      // the new name is open where the old one was; the old ids stay, so Ctrl+Z brings the topic back as it was
      setOpenIds((prev) => prev && [...prev, ...prev.filter((id) => id === e.topic || id.startsWith(`${e.topic}/`)).map((id) => name + id.slice(e.topic.length))]);
      setSel(name);
      setEdit(null);
      const mine = now && undos.current[undos.current.length - 1]; // as after a move: the toast offers Undo (craft critic, 2026-12-14)
      const close = toast({ tone: 'ok', message: <>Renamed <b>{e.topic}</b> to <b>{name}</b></>, action: mine ? { label: 'Undo', run: () => void undo(mine) } : undefined });
      if (mine) mine.close = close;
      return;
    }
    const page = findNode(base, sel) ?? base[0], inRow = !!target && ancestors(target).some((a) => a.id === page?.id); // opened from a row of that page: he goes back there
    patch({ saving: true });
    try {
      await put(e.topic, doc, e.base);
    } catch (err: any) {
      const conflict = /changed on disk/i.test(err.message);
      patch({ saving: false, conflict });
      if (!conflict) toast({ tone: 'error', message: <>Could not save: {err.message}</> }); // a conflict is shown in the editor, with Reload file
      return;
    }
    const saved = walk(buildTree([{ topic: e.topic, doc, version: '' }], problems)).find((n) => n.path.join() === path.join());
    if (saved && e.id && saved.id !== e.id) setOpenIds((prev) => prev && prev.map((id) => (id === e.id || id.startsWith(`${e.id}/`) ? saved.id + id.slice(e.id!.length) : id)));
    if (saved) setOpen((s) => ancestors(saved).forEach((a) => s.add(a.id))); // the saved branch stays in sight
    setSel(inRow ? page.id : saved?.id ?? e.topic);
    if (inRow && saved) setRows((o) => [...o.filter((id) => id !== e.id), saved.id]);
    setEdit(null);
    // a saved branch or edit is one step for Ctrl+Z too ("you didn't gave me ctrl+z", 2026-12-11: he had added a branch)
    remember(e.id === null ? `added ${title}` : `edited ${title}`, inRow ? page.id : e.id ?? e.parentId ?? e.topic, [[e.topic, f?.doc ?? null]], await load());
  };
  const cancel = async () => {
    const e = editRef.current;
    if (!e) return;
    if (isDirty(e) && !await confirmDialog({ title: 'Discard your changes?', body: <>The text you typed is not saved to <code>notes/{e.topic}.md</code>.</>, confirmLabel: 'Discard', danger: true })) return;
    setEdit(null);
  };
  /** After a 409: read the file again (the effect above rebases the editor on it) and keep the typed text. */
  const reload = async () => {
    if (await load()) patch({ conflict: false });
  };
  /** His answer to a change on disk of the branch he is editing. */
  const resolve = (pick: Pick) => setEdit((e) => {
    const t = e?.theirs;
    if (!e || !t) return e;
    if (pick === 'mine') return { ...e, origTitle: t.title, origBody: t.body, theirs: null };
    if (pick === 'theirs') return { ...e, title: t.title, body: t.body, origTitle: t.title, origBody: t.body, theirs: null };
    if (pick === 'replace' && t.id) return { ...e, id: t.id, origTitle: t.title, origBody: t.body, theirs: null };
    // a new branch at its old place, under the same parent when that is still there
    const up = e.path.slice(0, -1).join();
    const parent = walk(base).find((n) => n.topic === e.topic && n.path.join() === up);
    return { ...e, id: null, parentId: parent?.id ?? e.topic, index: e.path[e.path.length - 1] ?? 0, origTitle: '', origBody: '', theirs: null };
  });

  const remove = async (n: TNode, page = n) => {
    if (!leave()) return;
    const count = walk([n]).length - 1;
    const what = count ? ` and ${count} branch${count === 1 ? '' : 'es'} under it` : '';
    if (n.depth === 0) {
      if (!await confirmDialog({ title: `Delete topic "${n.title}"?`, body: <>Deletes <code>notes/{n.topic}.md</code>{what}.</>, confirmLabel: 'Delete topic', danger: true })) return;
      try { await commit(`deleted topic ${n.title}`, n.id, [[n.topic, null]]); } catch (e: any) { toast({ tone: 'error', message: e.message }); await load(); }
      setSel(null);
      return;
    }
    if (!await confirmDialog({ title: `Delete "${n.title}"?`, body: <>Removes the branch{what} from <code>notes/{n.topic}.md</code>.</>, confirmLabel: 'Delete', danger: true })) return;
    await mutate(`deleted ${n.title}`, n, (doc) => editDoc(doc, n.path, (l, i) => l.splice(i, 1)), page);
    setSel(page === n ? n.parent!.id : page.id);
  };
  const move = (n: TNode, d: -1 | 1, page = n) => leave() && mutate(`moved ${n.title} ${d < 0 ? 'up' : 'down'}`, n, (doc) => editDoc(doc, n.path, (l, i) => {
    if (i + d >= 0 && i + d < l.length) l.splice(i + d, 0, l.splice(i, 1)[0]);
  }), page);

  /** A node dropped on another in the graph: it hangs there with everything under it (`to` null: under `notes/`, as a
   *  topic of its own). Nothing is asked first; Ctrl+Z or the toast's Undo puts every file back as it was. */
  const relink = async (id: string, to: string | null) => {
    // read from `base`: a branch not yet saved sits in `topics`, and it shifts the paths of the branches after it
    const src = findNode(base, id), dst = to === null ? null : findNode(base, to);
    if (!files || !src || (to !== null && !dst) || !leave()) return;
    const plan = moveNode(files, src, dst);
    if (typeof plan === 'string') return void (plan && toast({ tone: 'error', message: plan }));
    let now: NoteFile[] | null;
    try {
      now = await commit(`moved ${src.title}`, src.id, plan.writes); // where it goes is saved first, so a failure half-way leaves a copy, never a loss
    } catch (e: any) {
      toast({ tone: 'error', message: <>The move did not finish: {e.message} Look at both notes: nothing is lost, the branch may be in both.</> });
      return void await load();
    }
    const mine = now && undos.current[undos.current.length - 1]; // no entry when the files could not be read back
    const f = now?.find((x) => x.topic === plan.at.topic);
    const moved = f && walk(buildTree([f], problems)).find((n) => n.path.join() === plan.at.path.join());
    if (moved) {
      setOpenIds((prev) => prev && prev.map((x) => (x === src.id || x.startsWith(`${src.id}/`) ? moved.id + x.slice(src.id.length) : x)));
      setOpen((s) => ancestors(moved).forEach((a) => s.add(a.id)));
      setSel(moved.id);
    }
    const close = toast({
      tone: 'ok', message: <>Moved <b>{src.title}</b> {dst ? <>under <b>{dst.title}</b></> : <>out as its own topic</>}</>,
      action: mine ? { label: 'Undo', run: () => void undo(mine) } : undefined, // `undo` reads only refs and the server: a toast of an older render may call it
    });
    if (mine) mine.close = close;
  };

  const newTopic = async () => {
    if (!leave()) return;
    const name = await openDialog<string>({ title: 'New topic', icon: Plus, render: (close) => <NewTopicForm existing={(files ?? []).map((f) => f.topic)} close={close} /> });
    if (!name) return;
    try {
      await put(name, starter(), null);
    } catch (e: any) {
      return toast({ tone: 'error', message: <>Could not create <code>notes/{name}.md</code>: {e.message}</> });
    }
    remember(`new topic ${name}`, latest.current.node?.id ?? name, [[name, null]], await load());
    setOpen((s) => s.add(name));
    setSel(name);
    setZoom(null);
  };
  const ask = (n: TNode) => api('POST', 'coach/teach', { text: `my note "${n.title}" in notes/${n.topic}.md` }).then(
    () => toast({ tone: 'ok', message: <>Sent <b>{n.title}</b> to the coach</> }),
    (e) => toast({ tone: 'error', message: `The coach did not get it: ${e.message}` }),
  );

  // ---- keys (only while this view is on screen and nothing is being typed) ----
  const tb = mode === 'graph' && dir === 'tb';
  const latest = useRef({ items, node, topics, q, tb });
  latest.current = { items, node, topics, q, tb };
  const actions = useRef({ toggle, select, startEdit, remove, addChild, move, newTopic, setDepth, setMode, setZoom, save, cancel, patch, undo });
  actions.current = { toggle, select, startEdit, remove, addChild, move, newTopic, setDepth, setMode, setZoom, save, cancel, patch, undo };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      const t = e.target as HTMLElement;
      if (!el?.checkVisibility() || document.querySelector('dialog[open]')) return;
      // the dock and the rail keep their keys; this view's own controls (search, Graph | Outline, New topic) sit in the top bar
      if ((t !== document.body && !el.contains(t) && !t.closest('.topbar')) || t.closest('.popover')) return;
      const a = actions.current;
      const ed = editRef.current;
      // typed text keeps the map's keys, and so does a branch that is not in the file yet (it is the selection, and no key can act on it)
      const lock = !!ed && (ed.id === null || ed.saving || isDirty(ed));
      const { items: its, topics: tps } = latest.current;
      const onNode = t.dataset.select !== undefined;
      // keys act on the node with the focus ring (it becomes the selection), else on the selection
      const target = onNode ? findNode(tps, t.dataset.select!) : null;
      const n = target ?? latest.current.node;
      const row = findNode(tps, t.closest<HTMLElement>('[data-kid]')?.dataset.kid ?? null) ?? n; // the panel: a branch's row with the focus is the node, and the page stays
      if (target && !lock && target.id !== latest.current.node?.id) a.select(target.id);
      const mod = e.ctrlKey || e.metaKey;
      let done = true;
      if (e.key === 'Escape' && t === search.current) { setQ(''); t.blur(); }
      // the editor's keys work wherever focus is on the page (inside the editor, its own handler takes them first)
      else if (ed && mod && e.key === 'Enter') void a.save();
      else if (ed && mod && (e.key === 'p' || e.key === 'P')) a.patch({ preview: !ed.preview });
      else if (ed && e.key === 'Escape') void a.cancel();
      // the map's own undo; in a field Ctrl+Z stays the field's
      else if (mod && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z') && !lock && !t.closest('input, textarea, select, [contenteditable="true"]')) void a.undo();
      else if (mod) done = false;
      else if (t.closest('input, textarea, select, [contenteditable="true"]')) done = false;
      else if (e.key === '/') search.current?.focus();
      else if (lock) done = false;
      else if (e.key === 'Escape' && latest.current.q) setQ('');
      else if (e.key === 'n' || e.key === 'N') void a.newTopic();
      else if (e.key === 'f' || e.key === 'F') a.setZoom(null);
      else if (e.key === 'g' || e.key === 'o') a.setMode(e.key === 'g' ? 'graph' : 'outline');
      else if (['1', '2', '3', '4'].includes(e.key)) a.setDepth(DEPTHS[Number(e.key) - 1]);
      else if (!n || !row) done = false;
      else if (e.key === ' ' && (onNode || t === document.body)) a.toggle(n.id);
      else if (e.key === 'Enter' && !onNode && t === document.body) { if (!openSet.has(n.id)) a.toggle(n.id); }
      else if (e.key === 'e' || e.key === 'E') a.startEdit(row);
      else if (e.key === 'Delete') void a.remove(row, n);
      else if (e.key === 'Tab' && !e.shiftKey && onNode) a.addChild(n);
      else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && row.depth > 0) void a.move(row, e.key === 'ArrowUp' ? -1 : 1, n);
      else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown' || (latest.current.tb && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) && (onNode || t === document.body)) {
        // Up and Down step through the rows; top down each topic is a column, and Left and Right step from topic to topic
        const side = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
        const nodes = its.filter((i) => i.node && (!side || i.depth === 0));
        const i = nodes.findIndex((x) => (side ? x.node!.topic === n.topic : x.id === n.id)) + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1);
        if (nodes[i]) { focusSel.current = true; a.select(nodes[i].id); }
      } else done = false;
      if (done) { e.preventDefault(); e.stopPropagation(); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [openSet]);
  useEffect(() => {
    if (!focusSel.current) return;
    focusSel.current = false;
    root.current?.querySelector<HTMLElement>(`[data-select="${CSS.escape(sel ?? '')}"]`)?.focus();
  }, [sel]);

  // ---- render ----
  const z = zoom ?? fit;
  const share = editing ? sheetEdit : sheet;
  /** The handle of the note under the graph: puts the border between them at a height (client y). Each keeps a fifth. */
  const sheetTo = (y: number) => {
    const r = split.current!.getBoundingClientRect();
    (editing ? setSheetEdit : setSheet)(Math.round(Math.max(0.2, Math.min(0.8, (r.bottom - y - 5) / (r.height - 10))) * 1000) / 1000);
  };
  const header = (
    <ViewHeader view="notes">
      {!!files?.length && <div className="seg" role="group" aria-label="Notes view">
        <button type="button" className={mode === 'graph' ? 'is-on' : ''} aria-pressed={mode === 'graph'} data-tip="Graph" data-kbd="G" onClick={() => setMode('graph')}><Network aria-hidden="true" />Graph</button>
        <button type="button" className={mode === 'outline' ? 'is-on' : ''} aria-pressed={mode === 'outline'} data-tip="Outline" data-kbd="O" onClick={() => setMode('outline')}><List aria-hidden="true" />Outline</button>
      </div>}
      <label className="search">
        <Search aria-hidden="true" />
        <input ref={search} value={q} placeholder="Search notes" aria-label="Search notes" onChange={(e) => setQ(e.target.value)} />
        {q ? <IconButton size="sm" icon={X} label="Clear the search" kbd="Esc" className="search-clear" onClick={() => { setQ(''); search.current?.focus(); }} /> : <kbd className="kbd">/</kbd>}
      </label>
      <Button icon={Plus} tip="New topic" tipKbd="N" onClick={() => void newTopic()} disabled={waiting}><span className="btn-label">New topic</span></Button>
    </ViewHeader>
  );

  if (!files) {
    return (
      <div className="view-notes" ref={root}>
        {header}
        <section className="graph panel" aria-label="Notes graph">
          {loadError ? <BlockError title="Could not read the notes" detail={loadError} onRetry={() => void load()} /> : <div className="notes-loading"><Skeleton /></div>}
        </section>
        <footer className="notes-foot" />
      </div>
    );
  }

  if (!files.length) {
    const ghostTopic = (problems[0] as { topic?: string } | undefined)?.topic || 'binary-search'; // his first topic is most likely his first problem's
    const ghost = buildTree([{ topic: ghostTopic, doc: starter(), version: '' }], []);
    const g = layout(ghost, () => true, () => true);
    return (
      <div className="view-notes" ref={root}>
        {header}
        <section className="graph panel" aria-label="Notes graph">
          <div className="notes-empty">
            <div className="ghost" aria-label="Example, not saved"><Chip icon={Eye}>Example, not saved</Chip><Graph ghost items={g.items} bottom={g.bottom} /></div>
            <EmptyState title="Your notes, as a graph" actions={<Button variant="primary" icon={Plus} kbd="N" onClick={() => void newTopic()}>New topic</Button>}>
              One file per topic. Headings become branches.
            </EmptyState>
          </div>
        </section>
        <footer className="notes-foot">
          <span className="notes-count num">0 topics · 0 branches</span>
          <span className="space" />
          <KeyHints keys={[['N', 'new topic'], ['/', 'search']]} />
        </footer>
      </div>
    );
  }

  const panel = edit ? (
    <NoteEditor edit={edit} trail={trail} isTopic={node?.depth === 0} topics={(files ?? []).map((f) => f.topic)}
      onChange={patch} onSave={() => void save()} onCancel={() => void cancel()} onReload={() => void reload()} onResolve={resolve} />
  ) : node ? (
    <NoteView node={node} trail={trail} onEdit={() => startEdit(node)} onAddChild={() => addChild(node)} onAddBelow={() => addBelow(node)}
      onMove={(d) => void move(node, d)} onOut={() => void relink(node.id, null)}
      onBody={(n, body, what) => void mutate(what, n, (doc) => (n.depth === 0 ? { ...doc, body } : editDoc(doc, n.path, (l, i) => { l[i] = { ...l[i], body }; })), node)} onDelete={() => void remove(node)} onWrite={startEdit}
      open={rows} onToggle={(id) => setRows((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]))}
      back={back} onBack={() => select(back!.id)} onEnter={(id) => { cameFrom.current[id] = node.id; select(id); }} onAsk={() => void ask(node)} />
  ) : null;
  const found = matches ? walk(topics).filter((n) => `${n.title}\n${n.body}`.toLowerCase().includes(query)).length : 0;

  return (
    <div className="view-notes" ref={root}>
      {header}
      <div className={`notes-split${panel ? '' : ' is-solo'}${editing ? ' is-editing' : ''}`} ref={split}
        style={{ '--note-w': `${Math.round(panelW * 100)}%`, ...(share === null ? null : { '--note-fr': `${share}fr`, '--graph-fr': `${1 - share}fr` }) } as React.CSSProperties}>
        {matches && !found ? (
          <section className="graph panel" aria-label="Notes graph">
            <EmptyState icon={Search} title="No match" actions={<Button icon={X} kbd="Esc" onClick={() => setQ('')}>Clear the search</Button>} />
          </section>
        ) : mode === 'graph' ? (
          <Graph items={items} bottom={bottom} selected={node?.id ?? null} lit={lit} editing={waiting} dirty={!!edit && isDirty(edit)} zoom={z} fitted={zoom === null} dir={dir}
            onFit={setFit} onZoom={(f) => setZoom((v) => Math.max(0.4, Math.min(2, (v ?? fit) * f)))}
            onSelect={select} onToggle={toggle} onOpenProblem={openProblem} onNewTopic={() => void newTopic()}
            onAdd={(id) => { const n = findNode(topics, id); if (n) addChild(n); }} onMove={(id, to) => void relink(id, to)} />
        ) : (
          <Outline topics={topics} isOpen={isOpen} show={show} selected={node?.id ?? null} onToggle={toggle} onSelect={select} />
        )}
        {panel && (stacked
          ? <Divider vertical label="Resize the note panel" onDragTo={sheetTo}
              onDrag={(d) => { const v = split.current!.querySelector(':scope > .divider')!.getBoundingClientRect(); sheetTo(v.top + v.height / 2 + d); }} />
          : <Divider label="Resize the note panel" onDrag={(d) => setPanelW((w) => Math.max(0.25, Math.min(0.7, w - d / (split.current?.clientWidth || 1000))))} />)}
        {panel}
      </div>
      <footer className="notes-foot">
        <span className="notes-count num">{plural(topics.length, 'topic')} · {plural(countBranches(base), 'branch', 'branches')}{matches && <> · <b>{found}</b> found</>}</span>
        {mode === 'graph' && (
          <span className="zoom">
            <IconButton size="sm" icon={Minus} label="Zoom out" onClick={() => setZoom(Math.max(0.4, z / 1.15))} />
            <span className="num zoom-pct" aria-label="Zoom">{Math.round(z * 100)}%</span>
            <IconButton size="sm" icon={Plus} label="Zoom in" onClick={() => setZoom(Math.min(2, z * 1.15))} />
            <IconButton size="sm" icon={Maximize} label="Fit to view" kbd="F" onClick={() => setZoom(null)} />
          </span>
        )}
        {mode === 'graph' && (
          <span className="seg seg-sm" role="group" aria-label="Layout">
            <button type="button" className={dir === 'lr' ? 'is-on' : ''} aria-pressed={dir === 'lr'} data-action="notes-dir-lr" data-tip="Left to right" aria-label="Left to right" onClick={() => { setDir('lr'); setZoom(null); }}><Network className="dir-lr" aria-hidden="true" /></button>
            <button type="button" className={dir === 'tb' ? 'is-on' : ''} aria-pressed={dir === 'tb'} data-action="notes-dir-tb" data-tip="Top down: notes/ on top" aria-label="Top down: notes/ on top" onClick={() => { setDir('tb'); setZoom(null); }}><Network aria-hidden="true" /></button>
          </span>
        )}
        <span className="depth" data-tip="How deep the tree opens" data-kbd="1-4">
          <Layers aria-hidden="true" />Depth
          <span className="seg seg-sm" role="group" aria-label="Depth">
            {DEPTHS.map((d) => <button key={d} type="button" className={depthOn === d ? 'is-on' : ''} aria-pressed={depthOn === d} onClick={() => setDepth(d)}>{d === 99 ? 'All' : d}</button>)}
          </span>
        </span>
        <span className="space" />
        <KeyHints keys={editing ? EDIT_KEYS : KEYS} />
      </footer>
    </div>
  );
}
