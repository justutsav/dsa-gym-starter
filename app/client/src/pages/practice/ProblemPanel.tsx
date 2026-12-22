// The left panel of Practice: Statement | Submissions | Approach (nudges, then the solution).
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { BlockError, Button, confirmDialog, EmptyState, IconButton, Keys, Markdown, Skeleton, Tabs, toast, Verdict, dayTime } from '../../ui';
import { BotMessageSquare, ChevronRight, History, Lightbulb, Lock, PanelLeftClose, ScanSearch, Target, Undo2 } from '../../ui/icons';
import { lcInput } from './Console';

export interface Sample { name: string; input: string; output: string }
export interface SubmissionRow {
  n: number; ts: string; verdict: string; passed: number; total: number; hasFail: boolean; firstFail: string | null;
  warnings: number; maxTimeMs: number; secondsSinceOpen: number; note: string | null;
}
export interface Problem {
  meta: { id: string; title: string; topics: string[]; level: number; timeLimitMs: number; memoryLimitMb: number; why: string; targets?: string[];
    source?: { num: string; difficulty: string; url: string; fn?: { params: { name: string }[] } };
    origin?: { site: string; url: string; group: string } };
  statement: string; samples: Sample[]; openedAt: string | null; solved: boolean; solutionViewed: boolean;
  hasApproach: boolean; hintLevel: number;
  submissions: SubmissionRow[];
  lang: Lang; code: string; codes: Record<Lang, string>; // code: the editor's text in `lang`
  planted: Record<Lang, boolean>; // the program with the planted bug is still what the editor opened on
}
export type Lang = 'cpp' | 'java';
export type PanelTab = 'statement' | 'submissions' | 'approach';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Code as a fenced block for the kit's Markdown (highlighted, never wrapped). ~~~~ so a ``` inside the code cannot end it. */
const fence = (code: string, lang: Lang) => `~~~~${lang}\n${code.replace(/\n$/, '')}\n~~~~`;

/** The statement as the design draws it: "## Input Format" becomes "Input", a constraint written only in symbols becomes a
 *  one-line code chip (one with words stays a prose line), and "## Explanation" is cut off to sit in a fold after the examples. */
export function shapeStatement(md: string): { body: string; explanation: string } {
  const text = md.replace(/\r/g, '');
  const cut = text.search(/^##\s+Explanation\b/m);
  const head = cut < 0 ? text : text.slice(0, cut);
  const explanation = cut < 0 ? '' : text.slice(cut).replace(/^##\s+Explanation[^\n]*\n?/, '').trim();
  const out: string[] = [];
  let at = -1; // where the chips of the current Constraints section go
  const chips: string[] = [];
  const flush = () => {
    if (chips.length) out.splice(at, 0, '', `<div class="constraints">${chips.map((c) => `<code>${esc(c)}</code>`).join('')}</div>`, '');
    chips.length = 0;
    at = -1;
  };
  for (const line of head.split('\n')) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push(`### ${h[1].replace(/\s+format\s*$/i, '').trim()}`);
      if (/^constraints$/i.test(h[1].trim())) at = out.length;
      continue;
    }
    const item = at >= 0 ? /^\s*[-*]\s+(.*)$/.exec(line) : null;
    if (item && !/[A-Za-z]{2,}/.test(item[1])) {
      chips.push(item[1].replace(/`/g, '').trim());
      continue;
    }
    out.push(line);
  }
  flush();
  return { body: out.join('\n'), explanation };
}

function Statement({ p }: { p: Problem }) {
  const { body, explanation } = shapeStatement(p.statement);
  return (
    <>
      {p.meta.why && <p className="why" data-tip="Why the coach picked this problem"><Target aria-hidden="true" /><span>{p.meta.why}</span></p>}
      <Markdown text={body} />
      {p.samples.map((s, i) => (
        <div key={s.name} className="example">
          <h4>Example{p.samples.length > 1 ? ` ${i + 1}` : ''}</h4>
          <div className="io">
            <div><span className="io-label">Input</span><pre>{lcInput(s.input, p.meta.source?.fn?.params.map((x) => x.name)) || ' '}</pre></div>
            <div><span className="io-label">Output</span><pre>{s.output || ' '}</pre></div>
          </div>
        </div>
      ))}
      {explanation && (
        <details className="fold fold-quiet">
          <summary><ChevronRight className="fold-arrow" aria-hidden="true" />Explanation</summary>
          <Markdown text={explanation} />
        </details>
      )}
    </>
  );
}

function Submissions({ p, onRestore }: { p: Problem; onRestore(code: string, lang: Lang): void }) {
  const [open, setOpen] = useState<{ n: number; code: string; lang: Lang } | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  useEffect(() => setOpen(null), [p.meta.id]);
  const show = (n: number) => {
    if (open?.n === n) return setOpen(null);
    setFailed(null);
    api<{ code: string; lang: Lang }>('GET', `submission/${n}`).then((d) => setOpen({ n, code: d.code, lang: d.lang }), () => setFailed(n));
  };
  const restore = async (code: string, lang: Lang, n: number) => {
    const ok = await confirmDialog({
      title: `Restore submission #${n}?`, icon: Undo2, confirmLabel: 'Replace code',
      body: 'The code in the editor is replaced with this submission.',
    });
    if (ok) onRestore(code, lang);
  };
  const review = (n: number) => api('POST', 'coach/review', { n }).then(
    () => toast({ tone: 'info', message: <>Coach asked to review <b>#{n}</b></> }),
    (e) => toast({ tone: 'error', message: `Could not ask the coach: ${e.message}` }),
  );
  if (!p.submissions.length) {
    return <EmptyState icon={History} title="No submissions yet"><Keys combo="Ctrl+Shift+Enter" /> judges every test</EmptyState>;
  }
  return (
    <div className="subs">
      {p.submissions.map((s) => (
        <div key={s.n} className={`sub ${open?.n === s.n ? 'is-open' : ''}`}>
          <button type="button" className="sub-row" aria-expanded={open?.n === s.n} onClick={() => show(s.n)}>
            <span className="sub-n num">#{s.n}</span>
            <Verdict v={s.verdict}>{p.meta.origin && s.verdict === 'AC' ? 'Samples pass' : undefined}</Verdict>
            <span className="sub-pass num" data-tip="Tests passed">{s.passed}/{s.total}</span>
            <span className="space" />
            <span className="t-when num">{dayTime(s.ts)}</span>
            <ChevronRight className="fold-arrow" aria-hidden="true" />
          </button>
          {s.note && <p className="sub-note"><BotMessageSquare aria-hidden="true" /><span>{s.note}</span></p>}
          {failed === s.n && <BlockError title={`Could not read submission #${s.n}`} onRetry={() => show(s.n)} />}
          {open?.n === s.n && (
            <div className="sub-code">
              <div className="sub-actions">
                <Button size="sm" icon={Undo2} onClick={() => void restore(open.code, open.lang, s.n)}>Restore to editor</Button>
                <Button size="sm" variant="ghost" icon={ScanSearch} onClick={() => void review(s.n)}>Ask for review</Button>
              </div>
              <Markdown text={fence(open.code, open.lang)} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Nudges from approach.md: questions, never the answer. They open one at a time; the first open before solving costs points once. */
function Nudges({ p, cost, onHint }: { p: Problem; cost: number; onHint(): void }) {
  const [nudges, setNudges] = useState<{ title: string; body: string }[] | null>(null);
  const [opened, setOpened] = useState<boolean[]>([]); // which are open now
  const [seen, setSeen] = useState(0); // how many have been opened so far, in order
  const [busy, setBusy] = useState(false);
  const free = p.solved || p.solutionViewed || p.hintLevel >= 1; // already paid, or nothing left to pay for
  const loadedFor = useRef(''); // the problem whose nudges are on screen
  const load = () => {
    const id = p.meta.id;
    return api<{ nudges: { title: string; body: string }[] }>('POST', `approach/${id}`).then((d) => { loadedFor.current = id; setNudges(d.nudges); return d.nudges; });
  };
  useEffect(() => {
    if (loadedFor.current === p.meta.id) return; // opening the first nudge makes it free: keep what is open
    setNudges(null);
    setOpened([]);
    setSeen(0);
    if (free) load().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.meta.id, free]);
  const first = () => {
    setBusy(true);
    load().then(() => { setOpened([true]); setSeen(1); if (!free) onHint(); },
      (e) => toast({ tone: 'error', message: `Could not open the nudges: ${e.message}` })).finally(() => setBusy(false));
  };
  const toggle = (i: number, open: boolean) => {
    setOpened((old) => { const next = [...old]; next[i] = open; return next; });
    if (open) setSeen((s) => Math.max(s, i + 1));
  };
  const reach = nudges ? Math.min(nudges.length, seen + 1) : 0; // the next one is always one click away
  return (
    <div className="nudges">
      <div className="nudges-head">
        <Lightbulb aria-hidden="true" /><b>Nudges</b>
        {nudges && <span className="count num">{seen} / {nudges.length}</span>}
        {!p.solved && !p.solutionViewed && cost > 0 && (p.hintLevel >= 1
          // a coach hint above level 1 costs more than the nudges: then only "paid" is true
          ? <span className="cost is-paid" data-tip="Nudges are paid for: opening more costs nothing">{p.hintLevel === 1 ? `−${cost} taken` : 'Paid'}</span>
          : <span className="cost" data-tip={`Opening a nudge before Accepted costs ${cost} points, once`}>−{cost} once</span>)}
      </div>
      {!nudges ? (
        <button type="button" className="nudge-start" onClick={first} disabled={busy} aria-busy={busy || undefined}>
          <span className="nudge-n num">1</span><span className="nudge-q">Open the first nudge</span><ChevronRight aria-hidden="true" />
        </button>
      ) : (
        <>
          {nudges.slice(0, reach).map((n, i) => (
            <details key={i} className="nudge" open={!!opened[i]}
              onToggle={(e) => toggle(i, e.currentTarget.open)}>
              <summary><span className="nudge-n num">{i + 1}</span><span className="nudge-q">{n.title}</span><ChevronRight className="fold-arrow" aria-hidden="true" /></summary>
              <Markdown text={n.body} />
            </details>
          ))}
          {reach < nudges.length && (
            <div className="nudge-locked" data-tip="Each nudge opens after the one before it">
              {nudges.slice(reach).map((_, i) => <span key={i} className="nudge-n num">{reach + i + 1}</span>)}
              <Lock aria-hidden="true" /><span className="sr-only">locked</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Solution({ p, onUnlocked }: { p: Problem; onUnlocked(): void }) {
  const [data, setData] = useState<{ solution: string; editorial: string; targets: string[] } | null>(null);
  const [error, setError] = useState('');
  const unlocked = p.solved || p.solutionViewed;
  const load = () => { setError(''); api('GET', `solution/${p.meta.id}`).then(setData, (e) => setError(e.message)); };
  useEffect(() => {
    setData(null);
    if (unlocked) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.meta.id, unlocked]);
  const giveUp = async () => {
    const ok = await confirmDialog({
      title: 'Give up and view the solution?', danger: true, confirmLabel: 'Give up and view',
      body: 'This problem then counts as studied, not solved: score 0.',
    });
    if (!ok) return;
    api('POST', `giveup/${p.meta.id}`).then((d) => { setData(d); onUnlocked(); }, (e) => toast({ tone: 'error', message: `Could not open the solution: ${e.message}` }));
  };
  if (!unlocked) {
    return (
      <div className="locked">
        <Lock aria-hidden="true" />
        <div><b>Solution</b><span>Opens on Accepted</span></div>
        <Button size="sm" tip="Counts as studied: score 0 for this problem" onClick={() => void giveUp()}>Give up and view</Button>
      </div>
    );
  }
  if (error) return <BlockError title="Could not read the solution" detail={error} onRetry={load} />;
  if (!data) return <Skeleton />;
  return (
    <div className="solution">
      <div className="nudges-head"><b>Solution</b>{p.solutionViewed && !p.solved && <Verdict v="studied">Studied</Verdict>}</div>
      <Markdown text={fence(data.solution, 'cpp')} />
      {data.targets?.length > 0 && (
        <div className="targets" aria-label="What the hidden tests aim at">
          <span className="field-label">Tests aim at</span>
          {data.targets.map((t) => <code key={t} className="chip">{t}</code>)}
        </div>
      )}
      {data.editorial && <Markdown text={data.editorial} />}
    </div>
  );
}

export function ProblemPanel({ p, tab, onTab, cost, hidden, onHide, onRestore, onHint, onUnlocked }: {
  p: Problem; tab: PanelTab; onTab(t: PanelTab): void; cost: number; hidden: boolean; onHide(): void;
  onRestore(code: string, lang: Lang): void; onHint(): void; onUnlocked(): void;
}) {
  return (
    <section className="problem panel" aria-label="Problem" hidden={hidden}>
      <Tabs label="Problem" value={tab} onChange={onTab} items={[
        { id: 'statement', label: 'Statement' },
        { id: 'submissions', label: <>Submissions<span className="count num">{p.submissions.length}</span></> },
        // a problem from another site has neither: its statement and editorial are on that site
        ...(p.meta.origin ? [] : [{ id: 'approach' as const, label: 'Approach', tip: 'Approach and solution' }]),
      ]} />
      <IconButton icon={PanelLeftClose} label="Hide the problem" className="problem-hide" data-action="problem-hide" onClick={onHide} />
      <div className="problem-body">
        {/* all three stay mounted (hidden when not shown): opened nudges and an open submission survive a tab switch */}
        <div hidden={tab !== 'statement'}><Statement p={p} /></div>
        <div hidden={tab !== 'submissions'}><Submissions p={p} onRestore={onRestore} /></div>
        <div hidden={tab !== 'approach'}>
          {p.hasApproach && <Nudges p={p} cost={cost} onHint={onHint} />}
          <Solution p={p} onUnlocked={onUnlocked} />
        </div>
      </div>
    </section>
  );
}
