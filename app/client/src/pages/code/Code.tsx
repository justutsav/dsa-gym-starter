// Code: his own files beside VS Code's editor, with the input he types and what the program prints. No problem, no score.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScratchRun } from '../../../../shared/scratch';
import { api } from '../../api';
import { usePane } from '../../shell/layout';
import { ViewHeader } from '../../shell/ViewHeader';
import { Button, confirmDialog, EmptyState, IconButton, promptDialog, toast } from '../../ui';
import { ChevronDown, FileCode, Folder, FolderPlus, Pencil, Play, Plus, SquareCode, Trash2 } from '../../ui/icons';
import { Divider, useStored } from '../../util';
import { Editor, type EditorHandle } from '../practice/Editor';
import '../practice/practice.css';
import './code.css';

type Entry = { name: string; dir: boolean };
const SHAPE = /^([A-Za-z0-9_][\w-]{0,59}\/){0,6}[A-Za-z0-9_][\w-]{0,59}(\.(cpp|java))?$/; // as shared/scratch.ts
const base = (n: string) => n.slice(n.lastIndexOf('/') + 1);
const NONE: never[] = [];
const nothing = () => {};
const WORD: Record<ScratchRun['status'], string> = { ok: 'Finished', ce: 'Does not compile', tle: 'Stopped after 10 s', re: 'Crashed', ole: 'Printed too much' };
const fail = (what: string) => (e: Error) => void toast({ tone: 'error', message: `${what}: ${e.message}` });

export function Code({ visible }: { visible: boolean }) {
  const [files, setFiles] = useState<Entry[] | null>(null);
  const [shut, setShut] = useStored<string[]>('code.shut', []); // the folders he closed
  const [name, setName] = useStored<string | null>('code.file', null);
  const [open, setOpen] = useState<{ name: string; code: string } | null>(null);
  const [saved, setSaved] = useState<'saved' | 'dirty' | 'error'>('saved');
  const [input, setInput] = useStored('code.input', '');
  const [result, setResult] = useState<ScratchRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [ioH, setIoH] = usePane('code.ioH', 220);
  const editor = useRef<EditorHandle>(null);
  const pending = useRef<{ name: string; code: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [drag, setDrag] = useState<{ from: Entry; to: string | null } | null>(null); // a row being dragged; `to`: the folder under it, '' the top, null nowhere
  const want = useRef(''); // the file he asked for last: an answer about another one is late

  const refresh = useCallback(() => api<Entry[]>('GET', 'scratch').then((f) => { setFiles(f); return f; }), []);
  /** Saves what is typed and not yet saved. A failed save keeps it for the next one. */
  const flush = useCallback(async (keepalive = false) => {
    window.clearTimeout(timer.current);
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    try {
      const r = await fetch(`/api/scratch/${job.name}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: job.code }), keepalive });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (!pending.current) setSaved('saved');
    } catch (e) {
      pending.current ??= job;
      setSaved('error');
      throw e;
    }
  }, []);
  const show = useCallback(async (n: string) => {
    want.current = n;
    try {
      await flush();
      const { code } = await api<{ code: string }>('GET', `scratch/${n}`);
      if (want.current !== n) return;
      setOpen({ name: n, code });
      setName(n);
      setResult(null);
      setSaved('saved');
    } catch (e) { fail('Could not open the file')(e as Error); }
  }, [flush, setName]);

  useEffect(() => {
    refresh().then((f) => { const first = f.find((x) => x.name === name) ?? f.find((x) => !x.dir); if (first) void show(first.name); }, fail('Could not read your files'));
    const onHide = () => void flush(true).catch(nothing);
    addEventListener('pagehide', onHide);
    return () => removeEventListener('pagehide', onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // the coach is told which file he is looking at, and that he left
  const shown = visible ? open?.name ?? null : null;
  useEffect(() => { void api('POST', 'scratch-shown', { name: shown }).catch(nothing); }, [shown]);

  const onChange = (code: string) => {
    if (!open) return;
    pending.current = { name: open.name, code };
    setSaved('dirty');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush().catch(fail('Code not saved')), 500);
  };
  const run = () => {
    if (!open || busy || !editor.current) return;
    window.clearTimeout(timer.current);
    pending.current = null; // Run saves the code itself
    const { name: n } = open;
    const code = editor.current.getValue();
    setBusy(true);
    api<ScratchRun>('POST', `scratch/${n}/run`, { code, input }).then((r) => { if (want.current === n) setResult(r); if (!pending.current) setSaved('saved'); },
      (e) => { pending.current ??= { name: n, code }; setSaved('error'); fail('Could not run it')(e); }).finally(() => setBusy(false));
  };
  // "two sum" -> two-sum.cpp; .java when he types it
  const clean = (v: string, dir: boolean) => { const t = v.trim().replace(/\s+/g, '-'); return dir || /\.(cpp|java)$/.test(t) ? t : `${t}.cpp`; };
  const ask = async (title: string, confirmLabel: string, dir: boolean, initial = '') => {
    const v = await promptDialog({
      title, label: dir ? 'Folder name' : 'File name', initial, confirmLabel, icon: dir ? Folder : FileCode, placeholder: dir ? 'graphs' : 'two-pointers',
      hint: dir ? undefined : 'C++ unless the name ends in .java. folder/name puts it in a folder.',
      validate: (x) => (!SHAPE.test(clean(x, dir)) || (dir && x.includes('.')) ? 'Use letters, digits, - and _'
        : clean(x, dir) !== initial && files?.some((f) => f.name === clean(x, dir)) ? 'That name is taken' : null),
    });
    return v === null ? null : clean(v, dir);
  };
  const create = async (folder = '') => {
    const n = await ask('New file', 'Create', false, folder && `${folder}/`);
    if (n === null) return;
    try {
      const { code } = await api<{ code: string }>('GET', `scratch/${n}`);
      await api('PUT', `scratch/${n}`, { code });
      setShut((x) => x.filter((d) => !n.startsWith(`${d}/`)));
      await refresh();
      await show(n);
      editor.current?.focus();
    } catch (e) { fail('Could not make the file')(e as Error); }
  };
  const createFolder = async () => {
    const n = await ask('New folder', 'Create', true);
    if (n !== null) await api('POST', 'scratch-folder', { name: n }).then(refresh).catch(fail('Could not make the folder'));
  };
  /** Is the open file `f`, or inside it? */
  const holdsOpen = (f: Entry) => !!open && (open.name === f.name || (f.dir && open.name.startsWith(`${f.name}/`)));
  const rename = async (f: Entry) => {
    const to = await ask(f.dir ? 'Rename folder' : 'Rename file', 'Rename', f.dir, f.name);
    if (to !== null && to !== f.name) await move(f, to, 'Could not rename it');
  };
  const move = async (f: Entry, to: string, failed: string) => {
    try {
      await flush();
      await api('POST', `scratch/${f.name}/rename`, { to });
      await refresh();
      if (holdsOpen(f)) await show(to + open!.name.slice(f.name.length));
    } catch (e) { fail(failed)(e as Error); }
  };
  /** The folder a dragged row would land in: the one under the pointer, the one of the file under it, or the top. */
  const landing = (e: React.DragEvent, from: Entry): string | null => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('li');
    const to = row?.dataset.in ?? '';
    const here = from.name.slice(0, Math.max(0, from.name.lastIndexOf('/')));
    return to === here || (from.dir && `${to}/`.startsWith(`${from.name}/`)) ? null : to;
  };
  const drop = (from: Entry, to: string) => {
    const name = to ? `${to}/${base(from.name)}` : base(from.name);
    if (files?.some((f) => f.name === name)) return void toast({ tone: 'error', message: `${to || 'The top level'} already has ${base(from.name)}. Rename one of them first.` });
    setShut((x) => x.filter((d) => d !== to));
    void move(from, name, 'Could not move it');
  };
  const remove = async (f: Entry) => {
    const n = files?.filter((x) => !x.dir && x.name.startsWith(`${f.name}/`)).length ?? 0;
    const body = !f.dir ? 'The file is removed from this laptop.' : n ? `The ${n === 1 ? 'file' : `${n} files`} in it will be removed from this laptop.` : 'The folder is empty.';
    if (!(await confirmDialog({ title: `Delete ${f.name}?`, body, confirmLabel: 'Delete', danger: true, icon: Trash2 }))) return;
    try {
      if (holdsOpen(f)) { window.clearTimeout(timer.current); pending.current = null; }
      await api('DELETE', `scratch/${f.name}`);
      const next = (await refresh()).find((x) => !x.dir);
      if (!holdsOpen(f)) return;
      if (next) await show(next.name);
      else setOpen(null);
    } catch (e) { fail('Could not delete it')(e as Error); }
  };

  return (
    <div className="codev">
      <ViewHeader view="code" title={open?.name ?? 'Code'} />
      <section className="panel codev-files" aria-label="Your files">
        <div className="codev-bar"><b>Files</b><span className="space" /><IconButton icon={FolderPlus} label="New folder" data-action="code-folder" onClick={() => void createFolder()} /><IconButton icon={Plus} label="New file" data-action="code-new" onClick={() => void create()} /></div>
        <ul className={drag?.to === '' ? 'is-drop' : ''}
          onDragOver={(e) => { if (!drag) return; const to = landing(e, drag.from); if (to !== null) e.preventDefault(); if (to !== drag.to) setDrag({ ...drag, to }); }}
          onDragLeave={(e) => { if (drag && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag({ ...drag, to: null }); }}
          onDrop={(e) => { if (!drag) return; e.preventDefault(); const to = landing(e, drag.from); setDrag(null); if (to !== null) drop(drag.from, to); }}>
          {files?.filter((f) => !shut.some((d) => f.name.startsWith(`${d}/`))).map((f) => {
            const closed = shut.includes(f.name);
            return (
              <li key={f.name} className={[f.name === open?.name && 'is-on', drag?.from.name === f.name && 'is-dragged', f.dir && drag?.to === f.name && 'is-drop'].filter(Boolean).join(' ')}
                data-in={f.dir ? f.name : f.name.slice(0, Math.max(0, f.name.lastIndexOf('/')))} draggable
                onDragStart={(e) => { e.dataTransfer.setData('application/x-gym-file', f.name); e.dataTransfer.effectAllowed = 'move'; setDrag({ from: f, to: null }); }} onDragEnd={() => setDrag(null)}
                style={{ '--depth': f.name.split('/').length - 1 } as React.CSSProperties}>
                {f.dir ? (
                  <button type="button" className="codev-file" data-folder={f.name} aria-expanded={!closed} onClick={() => setShut((x) => (closed ? x.filter((d) => d !== f.name) : [...x, f.name]))}><ChevronDown className={closed ? 'is-shut' : ''} aria-hidden="true" /><span>{base(f.name)}</span></button>
                ) : (
                  <button type="button" className="codev-file" data-file={f.name} aria-current={f.name === open?.name || undefined} onClick={() => f.name !== open?.name && void show(f.name)}><FileCode aria-hidden="true" /><span>{base(f.name)}</span></button>
                )}
                {f.dir && <IconButton icon={Plus} size="sm" label={`New file in ${f.name}`} data-action="code-new-in" onClick={() => void create(f.name)} />}
                <IconButton icon={Pencil} size="sm" label={`Rename ${f.name}`} onClick={() => void rename(f)} />
                <IconButton icon={Trash2} size="sm" label={`Delete ${f.name}`} onClick={() => void remove(f)} />
              </li>
            );
          })}
        </ul>
      </section>
      {!open ? (
        <section className="panel codev-empty">{files && <EmptyState icon={SquareCode} title="Your own code goes here" actions={<Button variant="primary" icon={Plus} onClick={() => void create()}>New file</Button>}>Try anything. Nothing is scored.</EmptyState>}</section>
      ) : (
        <div className="codev-work" style={{ '--io-h': `${ioH}px` } as React.CSSProperties}>
          <section className="editor panel" aria-label="Editor">
            <div className="editor-bar">
              <FileCode aria-hidden="true" /><span>{open.name}</span>
              <span className={`saved is-${saved}`} role="status"><i className={`dot ${saved === 'saved' ? 'dot-ok' : saved === 'dirty' ? 'dot-dirty' : 'dot-off'}`} />{saved === 'saved' ? 'Saved' : saved === 'dirty' ? 'Unsaved' : 'Not saved'}</span>
              <span className="space" />
              <Button variant="primary" icon={Play} kbd="Ctrl+Enter" tip="Compile and run on the input below" tipKbd="Ctrl+Enter" busy={busy} onClick={run} data-action="code-run">Run</Button>
            </div>
            <div className="editor-wrap">
              <Editor ref={editor} code={open.code} lang={open.name.endsWith('.java') ? 'java' : 'cpp'} docKey={open.name} diagnostics={result?.diagnostics ?? NONE} onChange={onChange} onRun={run} onSubmit={run}
                breakpoints={NONE} onBreakpoints={nothing} debugLine={null} readOnly={false} onDebugKey={nothing} />
            </div>
          </section>
          <Divider vertical label="Resize input and output" onDrag={(d) => setIoH((h) => Math.max(90, Math.round(h - d)))} />
          <div className="codev-io">
            <label className="panel"><span className="codev-bar">Input</span>
              <textarea id="code-input" value={input} spellCheck={false} placeholder="What your program reads with cin" onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); } }} /></label>
            <section className="panel" aria-label="Output" aria-live="polite">
              <div className="codev-bar">Output<span className="space" />{result && <span className={`codev-state ${result.status === 'ok' ? 'is-ok' : 'is-bad'}`}>{WORD[result.status]}{result.status === 're' && result.exit ? `, ${result.exit}` : ''}{result.compiled && <span className="num"> · {Math.round(result.timeMs)} ms</span>}</span>}</div>
              <pre className="codev-out">{result ? <>{result.stdout}{result.stderr && <span className="codev-err">{result.stderr}</span>}{!result.stdout && !result.stderr && <span className="muted">It printed nothing.</span>}</> : <span className="muted">Press Run.</span>}</pre>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
