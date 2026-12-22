// Practice (the home screen): problem panel | editor over console. The top bar carries the title, the problem's facts
// (topic, level, limits) and Save to notes; the shell adds the timer. Pane sizes go through usePane, so Reset restores them.
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { SignIn } from '../../../../shared/leetcode';
import type { Boot } from '../../App';
import { usePane } from '../../shell/layout';
import { ViewHeader } from '../../shell/ViewHeader';
import { BlockError, Button, Chip, EmptyState, IconButton, Keys, LcMark, Level, Menu, Skeleton, toast, topicName, weekDay } from '../../ui';
import { Bug, Check, Clock, Dumbbell, ExternalLink, Eye, FileCode, ListChecks, PanelLeftOpen, Play, Send } from '../../ui/icons';
import { Divider } from '../../util';
import { Console, type ConsoleTab, type Result, type Reveal } from './Console';
import { DebugPane, type Debug, type DebugState, type DebugVar } from './DebugPane';
import { DEBUG_KEYS, Editor, type DebugKey, type EditorHandle } from './Editor';
import { type Lang, type PanelTab, type Problem, ProblemPanel } from './ProblemPanel';
import { SaveToNotes } from './SaveToNotes';
import './practice.css';

interface Props {
  boot: Boot;
  problemId: string | null;
  visible: boolean;
  dataVersion: number;
  onOpened(openedAt: string | null): void;
  onChanged(): void;
  onOpen(id: string): void;
  onBrowse(): void;
}

type SaveState = 'saved' | 'dirty' | 'error';
const putCode = (id: string, code: string, lang: Lang, keepalive = false) =>
  fetch(`/api/code/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, lang }), keepalive })
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); });
// a data refresh keeps the editor's own text and language
const keepCode = (old: Problem | null, d: Problem) => (old && old.meta.id === d.meta.id ? { ...d, lang: old.lang, code: old.code, codes: old.codes } : old);
const seconds = (ms: number) => `${Number((ms / 1000).toFixed(2))} s`;

export function Practice({ boot, problemId, visible, dataVersion, onOpened, onChanged, onOpen, onBrowse }: Props) {
  const [p, setP] = useState<Problem | null>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<PanelTab>('statement');
  const [result, setResult] = useState<Result | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  // topics and difficulty give the approach away, so they stay behind a click; the id makes a new problem start hidden
  const [tagsFor, setTagsFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'run' | 'submit'>('');
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState<SignIn>();
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('tests');
  const [custom, setCustom] = useState('');
  const [saved, setSaved] = useState<SaveState>('saved');
  const [bps, setBps] = useState<Record<string, number[]>>({}); // breakpoint lines per problem and language
  const [debug, setDebug] = useState<Debug>({ state: null, running: false, error: '', compileOutput: '', input: '' });
  // null = the design's default size (CSS); a number once he drags
  const [problemW, setProblemW] = usePane<number | null>('practice.problemW', null);
  const [problemOpen, setProblemOpen] = usePane('practice.problemOpen', true); // false: the panel is a rail with one button
  const [consoleH, setConsoleH] = usePane<number | null>('practice.consoleH', null);
  const [consoleOpen, setConsoleOpen] = usePane('practice.consoleOpen', true);
  const [consoleW, setConsoleW] = usePane<number | null>('practice.consoleW', null); // beside the editor, in a wide work area
  // under the editor or beside it, his pick (2026-12-13: "I like it down there, sometimes I like it right side"); it used to
  // go beside on its own from 1200px of work width, so closing the dock moved it
  const [consoleRight, setConsoleRight] = usePane('practice.consoleRight', false);
  // beside needs room: under 900px of work width the editor would be squeezed past its Run and Submit, so the console
  // stays under it (his pick is kept and applies again once the window or the dock gives the room back)
  const [roomy, setRoomy] = useState(true);
  const observer = useRef<ResizeObserver | null>(null);
  const workRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    observer.current = new ResizeObserver(([e]) => setRoomy(e.contentRect.width >= 900));
    observer.current.observe(el);
  }, []);
  const problemRef = useRef<HTMLDivElement>(null);
  const consoleRef = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorHandle>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const pending = useRef<{ id: string; code: string; lang: Lang } | null>(null); // typed but not yet saved
  const idRef = useRef<string | null>(null);
  const langRef = useRef<Lang>('cpp');
  langRef.current = p?.lang ?? 'cpp';

  const flush = useCallback((keepalive = false) => {
    window.clearTimeout(saveTimer.current);
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    putCode(job.id, job.code, job.lang, keepalive).then(
      () => { if (idRef.current === job.id && !pending.current) setSaved('saved'); },
      (e) => {
        // kept for the next save: typed while the server restarts for an update, it goes out with the reload's pagehide flush
        if (!pending.current) pending.current = job;
        if (idRef.current === job.id) setSaved('error');
        toast({ tone: 'error', message: `Code not saved: ${e.message}` });
      },
    );
  }, []);

  // closing the window or reloading must not lose the last half second of typing
  useEffect(() => {
    const onHide = () => flush(true);
    addEventListener('pagehide', onHide);
    return () => removeEventListener('pagehide', onHide);
  }, [flush]);

  const load = useCallback(() => {
    if (!problemId) return;
    let stale = false;
    flush(); // the previous problem's unsaved typing is saved, not dropped
    setLoadError('');
    api<Problem>('POST', `open/${problemId}`).then((d) => {
      if (stale) return;
      idRef.current = problemId;
      setP(d);
      setResult(null);
      setReveal(null);
      setError('');
      setTab('statement');
      endDebug();
      setSaved('saved');
      onOpened(d.openedAt);
    }, (e) => { if (!stale) setLoadError(e.message); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problemId]);
  useEffect(load, [load]); // open the problem (also records it in state.json for the coach)

  // coach notes and other data changes: refresh everything except the code
  useEffect(() => {
    if (!idRef.current || !dataVersion) return;
    api<Problem>('GET', `problem/${idRef.current}`).then((d) => setP((old) => keepCode(old, d)), () => {});
  }, [dataVersion]);

  const onChange = useCallback((code: string) => {
    const id = idRef.current;
    if (!id) return;
    pending.current = { id, code, lang: langRef.current };
    setSaved('dirty');
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => flush(), 500);
  }, [flush]);

  // C++ and Java each keep their own file; `code` given (a restore): the editor gets it, saved in `lang`
  const switchLang = useCallback((lang: Lang, code?: string) => {
    if (!p || !idRef.current) return;
    flush();
    const codes = { ...p.codes, [p.lang]: editor.current?.getValue() ?? p.code };
    if (code !== undefined) codes[lang] = code;
    langRef.current = lang;
    setP({ ...p, lang, codes, code: codes[lang] });
    setResult(null);
    if (code !== undefined) onChange(code);
  }, [p, flush, onChange]);

  const judge = useCallback((kind: 'run' | 'submit') => {
    const id = idRef.current;
    if (!id || !editor.current || busy) return;
    window.clearTimeout(saveTimer.current);
    pending.current = null; // Run and Submit save the code themselves
    const code = editor.current.getValue();
    setBusy(kind);
    setConsoleOpen(true); // a result nobody can see is no use
    setError('');
    setReveal(null);
    const lang = langRef.current;
    const body = kind === 'run' ? { code, lang, customInput: consoleTab === 'custom' ? custom : '' } : { code, lang };
    api<Result>('POST', `${kind}/${id}`, body).then(
      (r) => {
        if (idRef.current !== id) return;
        setResult({ ...r, kind });
        setSaved('saved');
        if (kind === 'submit') {
          api<Problem>('GET', `problem/${id}`).then((d) => setP((old) => keepCode(old, d)), () => {});
          onChanged();
        }
      },
      (e) => { setError(e.message); setSignIn(e.signIn); },
    ).finally(() => setBusy(''));
  }, [busy, consoleTab, custom, onChanged, setConsoleOpen]);

  const run = useCallback(() => judge('run'), [judge]);
  const submit = useCallback(() => judge('submit'), [judge]);

  // ---- the debugger (shared/debug.ts on the server: gdb for C++, jdb for Java) ----
  const docKey = p ? `${p.meta.id}:${p.lang}` : '';
  const breakpoints = bps[docKey] ?? [];
  const bpRef = useRef(breakpoints);
  bpRef.current = breakpoints;
  const debugRef = useRef(debug);
  debugRef.current = debug;
  const onBreakpoints = useCallback((lines: number[]) => setBps((b) => ({ ...b, [docKey]: lines })), [docKey]);
  const failDebug = (e: Error) => setDebug((d) => ({ ...d, running: false, error: e.message }));
  const endDebug = useCallback(() => {
    if (debugRef.current.state?.status === 'paused' || debugRef.current.running) void api('POST', 'debug/stop').catch(() => {});
    setDebug({ state: null, running: false, error: '', compileOutput: '', input: '' });
  }, []);
  const debugAction = useCallback((a: DebugKey | 'pause') => {
    const id = idRef.current;
    const d = debugRef.current;
    if (!id || !editor.current) return;
    if (a === 'pause') { if (d.running) void api('POST', 'debug/pause').catch(failDebug); return; }
    if (a === 'stop') { endDebug(); return; }
    const paused = d.state?.status === 'paused' && !d.running;
    if (a === 'debug' || (a === 'continue' && !paused && !d.running)) {
      if (d.running || paused || busy) return;
      window.clearTimeout(saveTimer.current);
      pending.current = null; // Debug saves the code itself
      const useCustom = custom.trim() !== '';
      const input = useCustom ? custom : p?.samples[0]?.input ?? '';
      setDebug({ state: null, running: true, error: '', compileOutput: '', input: useCustom ? 'custom input' : p?.samples[0] ? p.samples[0].name : 'empty input' });
      setConsoleOpen(true);
      setConsoleTab('debug');
      api<{ compiled: boolean; compileOutput?: string; state?: DebugState }>('POST', `debug/start/${id}`, { code: editor.current.getValue(), lang: langRef.current, input, breakpoints: bpRef.current }).then(
        (r) => {
          if (idRef.current !== id) return;
          setSaved('saved');
          setDebug((x) => ({ ...x, running: false, state: r.state ?? null, compileOutput: r.compiled ? '' : r.compileOutput ?? '' }));
        },
        failDebug,
      );
      return;
    }
    if (!paused) return;
    setDebug((x) => ({ ...x, running: true, error: '' }));
    api<DebugState>('POST', 'debug/step', { action: a, breakpoints: bpRef.current }).then(
      (state) => setDebug((x) => ({ ...x, running: false, state })),
      // a refused step (Step out of main(), say) leaves it paused where it was
      (e) => setDebug((x) => ({ ...x, running: false, error: e.message })),
    );
  }, [busy, custom, p, endDebug, setConsoleOpen]);
  const debugFrame = useCallback((level: number) => {
    api<{ vars: DebugVar[] }>('POST', 'debug/frame', { frame: level }).then(
      ({ vars }) => setDebug((x) => (x.state ? { ...x, state: { ...x.state, frame: level, vars, returned: undefined } } : x)),
      failDebug,
    );
  }, []);
  const debugEval = useCallback((expr: string) =>
    api<{ value: string }>('POST', 'debug/eval', { expr, frame: debugRef.current.state?.frame ?? 0 }).then((r) => r.value), []);
  const debugging = debug.running || debug.state?.status === 'paused';
  const shown = debug.state?.status === 'paused' ? debug.state.frames[debug.state.frame] : undefined;
  const debugLine = shown?.mine ? shown.line : null;

  // the debugger's keys also work when the editor does not have focus
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      const hit = DEBUG_KEYS.find(([key, shift, ctrl]) => e.key === key && e.shiftKey === shift && (e.ctrlKey || e.metaKey) === ctrl);
      if (!hit || (e.target as HTMLElement).closest('.editor-host, .xterm, dialog')) return;
      e.preventDefault();
      debugAction(hit[3]);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [visible, debugAction]);
  // a session never outlives the page
  useEffect(() => () => { if (debugRef.current.state?.status === 'paused' || debugRef.current.running) void api('POST', 'debug/stop').catch(() => {}); }, []);

  // Ctrl+Enter / Ctrl+Shift+Enter also work when the editor does not have focus
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return;
      const el = e.target as HTMLElement;
      if (el.closest('.editor-host, .xterm, dialog, .popover')) return; // the editor has its own binding; the terminal, dialogs and popovers keep their keys
      if (el.matches('input, textarea, select, [contenteditable]') && el.id !== 'custom-input') return; // a text field keeps them too, except the custom input (it runs with Run)
      e.preventDefault();
      (e.shiftKey ? submit : run)();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [visible, run, submit]);

  const doReveal = () => {
    if (!result?.n) return;
    api<Reveal>('POST', `reveal/${result.n}`).then((r) => { setReveal(r); onChanged(); }, (e) => toast({ tone: 'error', message: `Could not show the test: ${e.message}` }));
  };

  if (!problemId) {
    return (
      <div className="practice practice-empty">
        <div className="panel">
          <EmptyState icon={Dumbbell} title="No problem open"
            actions={<Button variant="primary" icon={ListChecks} onClick={onBrowse}>Browse problems</Button>}>
            Ask the coach for one: New problem <Keys combo="Ctrl+N" />
          </EmptyState>
        </div>
      </div>
    );
  }
  if (!p) {
    return (
      <div className="practice">
        <section className="problem panel">{loadError ? <BlockError title="Could not open the problem" detail={loadError} onRetry={load} /> : <Skeleton widths={[40, 92, 86, 70, 0, 60, 88]} />}</section>
        <span />
        <div className="work"><section className="editor panel"><Skeleton widths={[30, 50, 45]} /></section></div>
      </div>
    );
  }

  const { meta } = p;
  const total = p.submissions[0]?.total;
  // Next, once this problem is solved or given up: the first problem after it that he has still to solve, else the nearest one before it
  const toSolve = (r: Boot['problems'][number]) => r.status === 'new' || r.status === 'attempted';
  // a weekly set's problem leads to the rest of its set; any other never leads into one
  const me = boot.problems.find((r) => r.id === meta.id);
  const set = me?.set ?? null;
  const group = boot.problems.filter((r) => r.set === set);
  const at = group.findIndex((r) => r.id === meta.id);
  // the plan first: its problem to do now, once this one is done (a problem he was shown and has to do again is not)
  const redo = boot.plan?.stages.some((s) => s.problems.some((x) => x.id === meta.id && !x.done));
  const next = at < 0 || toSolve(group[at]) || redo ? undefined
    : (set ? undefined : boot.problems.find((r) => r.id === boot.plan?.now)) ?? group.slice(at + 1).find(toSolve) ?? group.slice(0, at).reverse().find(toSolve);
  const dragProblem = (d: number) => { setProblemOpen(true); setProblemW((w) => Math.round((w ?? problemRef.current?.getBoundingClientRect().width ?? 400) + d)); };
  // the pointer: the panel's edge follows it; dragged to under half of the panel's floor (220px) the panel hides, and comes back the same way
  const dragProblemTo = (x: number) => {
    const w = Math.round(x - 5 - (problemRef.current?.getBoundingClientRect().left ?? 0)); // the divider is 10px wide: its centre line is 5px past the panel
    setProblemOpen(w >= 110);
    if (w >= 110) setProblemW(w);
  };
  const side = consoleRight && consoleOpen && roomy;
  const dragSide = (d: number) => setConsoleW((w) => Math.round((w ?? consoleRef.current?.getBoundingClientRect().width ?? 420) - d));
  const dragConsole = (d: number) => {
    if (!consoleOpen) setConsoleOpen(true);
    setConsoleH((h) => Math.round((h ?? consoleRef.current?.getBoundingClientRect().height ?? 260) - d));
  };
  // the pointer, console under the editor: dragged down to the height of its bar the console shuts; dragged up from there it opens
  const dragConsoleTo = (y: number) => {
    const h = Math.round((consoleRef.current?.getBoundingClientRect().bottom ?? 0) - y - 5);
    setConsoleOpen(h >= 56);
    if (h >= 56) setConsoleH(h);
  };

  return (
    <div className={`practice ${!problemOpen ? 'is-problem-shut' : problemW !== null ? 'has-w' : ''}`} style={problemW !== null ? { '--problem-w': `${problemW}px` } as React.CSSProperties : undefined}>
      <ViewHeader view="practice" title={meta.title}
        meta={<>
          {set && <a className="chip chip-problem chip-weekly" href="#/weekly" data-action="to-weekly" data-tip="Back to the weekly set">Weekly · {weekDay(set)}</a>}
          {me?.bug && <Chip icon={Bug}>Fix the bug</Chip>}
          {meta.source && <LcMark num={meta.source.num} difficulty={tagsFor === meta.id ? meta.source.difficulty : undefined} />}
          {meta.origin ? <a className="chip chip-problem" href={meta.origin.url} data-action="open-origin" data-tip={`Opens the statement on ${meta.origin.site}`}><ExternalLink aria-hidden="true" />Open on {meta.origin.site}</a>
            : tagsFor === meta.id ? meta.topics.map((t) => <Chip key={t}>{topicName(t)}</Chip>)
            : <button type="button" className="chip chip-act pr-tags" data-action="show-tags" data-tip="Topic and difficulty are hidden so they don't give the approach away" onClick={() => setTagsFor(meta.id)}><Eye aria-hidden="true" />Tags &amp; level</button>}
          {meta.source ? <a className="chip chip-problem" href={meta.source.url} data-tip="Opens the problem on leetcode.com"><ExternalLink aria-hidden="true" />Open on LeetCode</a> : <>
            {tagsFor === meta.id && <Chip className="pr-fact"><Level n={meta.level} show="word" /></Chip>}
            <Chip icon={Clock} data-tip="Time limit"><span className="num">{seconds(meta.timeLimitMs)}</span></Chip>
            <Chip data-tip="Memory limit"><span className="num">{meta.memoryLimitMb} MB</span></Chip>
          </>}
        </>}>
        <SaveToNotes id={meta.id} title={meta.title} topics={meta.topics} />
      </ViewHeader>
      <div className="problem-col" ref={problemRef}>
        {!problemOpen && (
          <div className="pane-rail panel">
            <IconButton icon={PanelLeftOpen} label="Show the problem" data-action="problem-show" onClick={() => setProblemOpen(true)} />
            <button type="button" className="dock-tab" data-tip="Show the problem" aria-label="Problem: show" onClick={() => setProblemOpen(true)}><span>Problem</span></button>
          </div>
        )}
        {/* hidden, not unmounted: an opened nudge, an open submission and the scroll position are still there when it comes back */}
        <ProblemPanel p={p} tab={tab} onTab={setTab} cost={boot.settings.scoring?.hintPenalty?.[1] ?? 0} hidden={!problemOpen} onHide={() => setProblemOpen(false)}
          onRestore={(code, lang) => (lang === p.lang ? editor.current?.setValue(code) : switchLang(lang, code))}
          onHint={() => { setP({ ...p, hintLevel: Math.max(1, p.hintLevel) }); onChanged(); }}
          onUnlocked={() => { setP({ ...p, solutionViewed: true }); onChanged(); }} />
      </div>
      <Divider label="Resize the problem panel" onDrag={dragProblem} onDragTo={dragProblemTo} />
      <div ref={workRef} className={`work ${side ? `is-side ${consoleW !== null ? 'has-w' : ''}` : !consoleOpen ? 'is-shut' : consoleH !== null ? 'has-h' : ''}`}
        style={side ? (consoleW !== null ? { '--console-w': `${consoleW}px` } as React.CSSProperties : undefined)
          : consoleOpen && consoleH !== null ? { '--console-h': `${consoleH}px` } as React.CSSProperties : undefined}>
        <section className="editor panel" aria-label="Editor">
          <div className="editor-bar">
            <FileCode aria-hidden="true" />
            <Menu label={p.lang === 'java' ? 'Main.java' : 'main.cpp'} variant="ghost" size="sm" tip="Language: C++ and Java each keep their own file" items={[
              { label: 'C++', icon: p.lang === 'cpp' ? Check : undefined, note: 'main.cpp', disabled: !!busy || debugging, onSelect: () => p.lang !== 'cpp' && switchLang('cpp') },
              { label: 'Java', icon: p.lang === 'java' ? Check : undefined, note: 'Main.java', disabled: !!busy || debugging, onSelect: () => p.lang !== 'java' && switchLang('java') },
            ]} />
            <span className={`saved is-${saved}`} role="status" data-tip={saved === 'error' ? 'Saving failed: it retries on the next change' : 'Saved as you type'}>
              <i className={`dot ${saved === 'saved' ? 'dot-ok' : saved === 'dirty' ? 'dot-dirty' : 'dot-off'}`} />
              {saved === 'saved' ? 'Saved' : saved === 'dirty' ? 'Unsaved' : 'Not saved'}
            </span>
            <span className="space" />
            <Button icon={Bug} tipKbd="Shift+F9" tip="Debug: stops at your breakpoints (click the gutter to set one), on the custom input if it has text, else on the first sample"
              busy={debug.running && !debug.state} disabled={!!busy || debugging} onClick={() => debugAction('debug')} data-action="debug">Debug</Button>
            <Button icon={Play} kbd="Ctrl+Enter" tipKbd="Ctrl+Enter" tip={meta.source ? 'Run the examples on this laptop' : 'Run on the samples'} busy={busy === 'run'} disabled={!!busy} onClick={run} data-action="run">Run</Button>
            <Button variant={next ? undefined : 'primary'} icon={Send} kbd="Ctrl+Shift+Enter" tipKbd="Ctrl+Shift+Enter" tip={meta.source ? `Send to LeetCode. Your ${p.lang === 'java' ? 'System.out' : 'cout and printf'} lines are switched off in what is sent: keep them` : meta.origin ? `Check against the page's samples: the verdict is ${meta.origin.site}'s` : total ? `Judge on all ${total} tests` : 'Judge on every test'} busy={busy === 'submit'} disabled={!!busy} onClick={submit} data-action="submit">Submit</Button>
          </div>
          {p.planted[p.lang] && me && toSolve(me) && <p className="editor-given"><Bug aria-hidden="true" />This code was given to you. It has one bug: find it and fix it.</p>}
          <div className="editor-wrap">
            <Editor ref={editor} code={p.code} lang={p.lang} docKey={`${meta.id}:${p.lang}`} diagnostics={result?.diagnostics ?? []} onChange={onChange} onRun={run} onSubmit={submit}
              breakpoints={breakpoints} onBreakpoints={onBreakpoints} debugLine={debugLine} readOnly={debugging} onDebugKey={debugAction} />
          </div>
        </section>
        <Divider vertical={!side} label="Resize the console" onDrag={side ? dragSide : dragConsole} onDragTo={side ? undefined : dragConsoleTo} />
        <div className="console-slot" ref={consoleRef}>
          <Console result={result} busy={busy} error={error} signIn={signIn} reveal={reveal} revealCost={boot.settings.scoring?.revealPenalty ?? 5} samples={p.samples}
            open={consoleOpen} onOpen={setConsoleOpen} right={side} roomy={roomy} onRight={(r) => { setConsoleRight(r); if (r) setConsoleOpen(true); }} tab={consoleTab} onTab={setConsoleTab} custom={custom} onCustom={setCustom} onReveal={doReveal}
            params={meta.source ? meta.source.fn?.params.map((x) => x.name) ?? [] : undefined} samplesOf={meta.origin?.site}
            title={meta.title} before={p.submissions.filter((s) => s.n < (result?.n ?? 0)).map((s) => s.verdict)}
            next={next ? { title: next.title, open: () => onOpen(next.id) } : me && toSolve(me) ? null : undefined}
            debug={<DebugPane debug={debug} hasBreakpoints={breakpoints.length > 0} onAction={debugAction} onFrame={debugFrame} onEval={debugEval} />} />
        </div>
      </div>
    </div>
  );
}
