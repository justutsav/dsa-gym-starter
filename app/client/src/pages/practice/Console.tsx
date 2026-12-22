// The console under the editor: a verdict band, per-test chips, and input / expected / his output for the selected test
// (a line diff), or the custom input box. It shrinks to its bar: the verdict and one mark per test.
import type React from 'react';
import { useEffect, useState } from 'react';
import { Button, IconButton, toast, Verdict } from '../../ui';
import { AlarmClock, ArrowRight, Check, ChevronDown, ChevronUp, CircleAlert, ExternalLink, Eye, Info, Loader, Lock, Minus, PanelBottom, PanelRight, Play, SquareCode, TriangleAlert, X } from '../../ui/icons';
import { api } from '../../api';
import type { SignIn } from '../../../../shared/leetcode';
import type { Diagnostic } from './Editor';
import type { Sample } from './ProblemPanel';

export interface TestRow { name: string; sample: boolean; status: string; timeMs: number; detail?: string; got?: string; stderr?: string; input?: string; prints?: string }
export interface Result {
  kind: 'run' | 'submit';
  verdict: string; compiled: boolean; diagnostics: Diagnostic[]; compileOutput: string; passed: number; total: number;
  maxTimeMs: number; sanitizer?: string; tests: TestRow[]; n?: number; took?: number; // a Submit: its number, and the seconds since he opened the problem
  inputs?: Record<string, { input: string; expected: string }>;
  custom?: TestRow & { expected?: string; lcError?: string; lcSignIn?: SignIn }; // a LeetCode problem: LeetCode's own answer for the custom input
  notice?: string; // a LeetCode problem Run on this laptop cannot judge yet
  lc?: { id: string; runtime?: string; runtimePercentile?: number; memory?: string; memoryPercentile?: number }; // a LeetCode Submit
}
export interface Reveal { name: string; status: string; detail?: string; input: string; expected: string; got: string; sanitizer?: string }
export type ConsoleTab = 'tests' | 'custom' | 'debug';

const STATUS: Record<string, string> = { pass: 'passed', wa: 'wrong answer', tle: 'time limit', re: 'runtime error', skipped: 'not run' };
const MARK = { pass: Check, wa: X, tle: AlarmClock, re: TriangleAlert, skipped: Minus } as Record<string, typeof Check>;
/** "hidden 3" (the server's name for a hidden test) is drawn as "03"; samples keep their names. */
const chipName = (t: TestRow) => t.name.replace(/^hidden (\d+)$/, (_m, n: string) => n.padStart(2, '0'));
const describe = (t: TestRow) => `${t.sample ? t.name : `hidden test ${chipName(t)}`}: ${STATUS[t.status] ?? t.status}${t.detail ? ` (${t.detail})` : ''}${t.status !== 'skipped' ? `, ${t.timeMs} ms` : ''}`;
const lines = (s: string) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
const norm = (s: string) => s.trim().split(/\s+/).join(' ');
const tone = (v: string) => ({ AC: 'ac', WA: 'wa', TLE: 'tle', RE: 're', CE: 'ce' })[v] ?? 'neutral';

/** A LeetCode input (one value per line) as `name = value` lines, the way LeetCode shows it. */
export const lcInput = (input: string, params?: string[]) =>
  params ? lines(input).map((l, i) => (params[i] ? `${params[i]} = ${l}` : l)).join('\n') : input;

/** Expected and his output side by side as a line diff: a differing expected line is tinted green, his line red with a cross. */
function Diff({ expected, got, failed, label = 'Expected' }: { expected: string; got: string; failed: boolean; label?: string }) {
  const e = lines(expected), g = lines(got);
  const same = (i: number) => i < e.length && i < g.length && norm(e[i]) === norm(g[i]);
  return (
    <>
      <div><span className="io-label">{label}</span>
        <div className="diff">{e.map((l, i) => <div key={i} className={`diff-line ${failed && !same(i) ? 'is-exp' : ''}`}><span className="diff-n">{i + 1}</span><span>{l}</span></div>)}</div>
      </div>
      <div><span className="io-label">Your output</span>
        <div className="diff">
          {g.length === 0 && <div className="diff-line"><span className="diff-n" /><span className="dash">no output</span></div>}
          {g.map((l, i) => {
            const bad = failed && !same(i);
            return (
              <div key={i} className={`diff-line ${bad ? 'is-got' : ''}`}><span className="diff-n">{i + 1}</span><span>{l}</span>
                {bad ? <X className="diff-bad" aria-label="differs" /> : <Check className="diff-ok" aria-label="matches" />}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Opens LeetCode's sign-in page in the browser the gym reads the login from. */
export const OpenLeetCode = ({ to }: { to: SignIn }) => (
  <Button variant="primary" icon={ExternalLink} data-action="lc-login" onClick={() => void api('POST', 'leetcode-login', to).catch((e) => toast({ tone: 'error', message: e.message }))}>{to.name ? `Sign in to LeetCode in ${to.name}` : 'Sign in to LeetCode'}</Button>
);

function Extra({ label, text, wrap }: { label: string; text?: string; wrap?: boolean }) {
  if (!text) return null;
  return <div className="io-extra"><span className="io-label">{label}</span><pre className={wrap ? 'io-wrap' : undefined}>{text}</pre></div>;
}

interface Props {
  result: Result | null; busy: '' | 'run' | 'submit'; error: string; signIn?: SignIn; reveal: Reveal | null; revealCost: number; samples: Sample[];
  open: boolean; onOpen(open: boolean): void; right: boolean; roomy: boolean; onRight(right: boolean): void; tab: ConsoleTab; onTab(t: ConsoleTab): void;
  custom: string; onCustom(text: string): void; onReveal(): void;
  samplesOf?: string; // a problem from another site (its name): the gym has that page's samples only, so Submit is no verdict
  params?: string[]; // a LeetCode problem: its parameter names (inputs read `name = value`; Run is local, Submit goes to LeetCode)
  debug: React.ReactNode; // the Debug tab (DebugPane)
  title: string;
  before: string[]; // the verdicts of his submissions before this result
  next?: { title: string; open(): void } | null; // the problem to go on with; null: not known yet
}

export function Console({ result, busy, error, signIn, reveal, revealCost, samples, open, onOpen, right, roomy, onRight, tab, onTab, custom, onCustom, onReveal, params, samplesOf, debug, title, before, next }: Props) {
  const tests = result?.compiled ? result.tests : [];
  const failing = tests.find((t) => t.status !== 'pass');
  const [sel, setSel] = useState<string | null>(null);
  // a new result selects the first failing sample (its data is visible), else the first failing test, else the first
  useEffect(() => {
    setSel((tests.find((t) => t.sample && t.status !== 'pass') ?? failing ?? tests[0])?.name ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  useEffect(() => { if (reveal && failing) setSel(failing.name); }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  // a reveal only helps when the first failing test is hidden: a failing sample already shows its input and output
  const canReveal = result?.kind === 'submit' && !!result.n && !!failing && !failing.sample && !reveal;
  const warnings = result?.diagnostics.filter((d) => d.severity === 'warning') ?? [];
  const t = tests.find((x) => x.name === sel) ?? null;

  const [errorHead, ...more] = error.split('\n');
  const errorRest = more.join('\n');
  let band: React.ReactNode;
  let bandTone = 'neutral';
  if (busy) {
    band = <span className="vband-busy"><Loader className="spin" aria-hidden="true" />{busy === 'run' ? (params ? 'Running the examples on this laptop' : 'Running the samples') : params ? 'Waiting for LeetCode' : 'Judging every test'}</span>;
  } else if (error) {
    // more than one line: the first says what is wrong (LeetCode is down, say), so it stands in the band, in amber: red is for his code
    bandTone = errorRest ? 'tle' : 'wa';
    band = <><span className={`verdict verdict-${bandTone}`}><CircleAlert aria-hidden="true" />Could not judge</span>{errorRest && <span className="vband-count vband-why">{errorHead}</span>}</>;
  } else if (result?.notice) {
    band = <span className="vband-idle"><Info aria-hidden="true" />Run on this laptop is not built for this problem</span>;
  } else if (!result) {
    // nothing to show yet: the console is its band, saying so, with the way to the custom input box (Run and Submit sit above)
    band = <span className="vband-idle"><Play aria-hidden="true" />No run yet</span>;
  } else {
    bandTone = tone(result.verdict);
    const errors = result.diagnostics.filter((d) => d.severity === 'error').length;
    band = (
      <>
        <Verdict v={result.verdict}>{(result.kind === 'run' || samplesOf) && result.verdict === 'AC' ? 'Samples pass' : undefined}</Verdict>
        {result.compiled
          ? <span className="vband-count num">{result.passed} of {result.total} {result.kind === 'run' || samplesOf ? 'samples ' : ''}passed</span>
          : <span className="vband-count num">{errors} error{errors === 1 ? '' : 's'}</span>}
        {samplesOf && result.kind !== 'run' && result.verdict === 'AC' && <span className="vband-count" data-samples-only data-tip="The gym has only the samples of that page: this is not counted as solved">Submit on {samplesOf} for the verdict</span>}
        {result.lc?.runtime && !(open && result.verdict === 'AC') && <span className="vband-count num" data-tip="LeetCode's runtime for this submission">{result.lc.runtime}{result.lc.runtimePercentile !== undefined ? ` · beats ${result.lc.runtimePercentile}%` : ''}</span>}
        {!open && tests.length > 0 && (
          <span className="tmarks">{tests.map((x) => {
            const Icon = MARK[x.status] ?? X;
            return <i key={x.name} className={`tmark tmark-${x.status === 'pass' ? 'pass' : x.status}`} data-tip={describe(x)} role="img" aria-label={describe(x)}><Icon aria-hidden="true" /></i>;
          })}</span>
        )}
      </>
    );
  }

  const body = open && !!(result || busy || error || tab === 'custom' || tab === 'debug'); // before the first run the console is its band
  const ticket = body && tab === 'tests' && !error && result?.verdict === 'AC' && result.lc?.runtime ? result.lc : null;
  return (
    <>
    <section className={`console panel ${body ? '' : 'console-bar'}`} aria-label="Console">
      <div className={`vband vband-${bandTone}`} role="status">
        {band}
        <span className="space" />
        {open && warnings.length > 0 && (
          <span className="chip chip-warn" tabIndex={0} data-tip={warnings.map((w) => w.text).join('\n')}>
            <TriangleAlert aria-hidden="true" />{warnings.length} warning{warnings.length > 1 ? 's' : ''}
          </span>
        )}
        {open && !result && !busy && !error && tab === 'tests' && (
          <Button size="sm" variant="ghost" icon={SquareCode} onClick={() => onTab('custom')}>Custom input</Button>
        )}
        {/* the hidden-test card below carries the same button when the failing test is the one shown: never both */}
        {open && canReveal && t !== failing && (
          <Button size="sm" icon={Eye} tip={`Shows the first failing hidden test. Logged as a reveal: −${revealCost} points.`} onClick={onReveal}>
            Show failing test<span className="cost">−{revealCost}</span>
          </Button>
        )}
        <IconButton icon={right ? PanelBottom : PanelRight} label={right ? 'Move the console under the editor' : roomy ? 'Move the console beside the editor' : 'Beside the editor needs a wider window or the dock collapsed'}
          disabled={!right && !roomy} data-action="console-place" onClick={() => onRight(!right)} />
        <IconButton icon={open ? ChevronDown : ChevronUp} label={open ? 'Shrink the console to its bar' : 'Open the console'} data-action="console-toggle" onClick={() => onOpen(!open)} />
      </div>
      {body && (
        <>
          <div className="console-tools">
            <div className="seg" role="tablist" aria-label="Console">
              <button type="button" role="tab" aria-selected={tab === 'tests'} className={tab === 'tests' ? 'is-on' : ''} onClick={() => onTab('tests')}>Tests</button>
              <button type="button" role="tab" aria-selected={tab === 'custom'} className={tab === 'custom' ? 'is-on' : ''} onClick={() => onTab('custom')}>Custom input</button>
              <button type="button" role="tab" aria-selected={tab === 'debug'} className={tab === 'debug' ? 'is-on' : ''} onClick={() => onTab('debug')}>Debug</button>
            </div>
            {tab === 'tests' && tests.length > 0 && (
              <div className="tchips" aria-label="Test results">
                {tests.map((x) => {
                  const Icon = MARK[x.status] ?? X;
                  return (
                    <button key={x.name} type="button" className={`tchip tchip-${x.status === 'pass' ? 'pass' : x.status === 'skipped' ? 'skip' : x.status === 'wa' ? 'fail' : x.status} ${x.name === sel ? 'is-selected' : ''}`}
                      aria-pressed={x.name === sel} data-test={x.name} data-tip={describe(x)} aria-label={describe(x)} onClick={() => setSel(x.name)}>
                      <Icon aria-hidden="true" />{chipName(x)}
                    </button>
                  );
                })}
              </div>
            )}
            {ticket && <a className="console-link" href={`https://leetcode.com/submissions/detail/${ticket.id}/`}>Chart on LeetCode<ExternalLink aria-hidden="true" /></a>}
          </div>
          {tab === 'debug' ? debug : tab === 'custom' ? (
            <div className={`io ${result?.custom?.expected !== undefined ? 'io-3' : 'io-2'}`}>
              <div>
                <label className="io-label" htmlFor="custom-input">Input · runs with Run{params ? ' · LeetCode answers it too' : ''}</label>
                <textarea id="custom-input" className="custom-input" value={custom} onChange={(e) => onCustom(e.target.value)} spellCheck={false}
                  placeholder={params ? `One line per parameter: ${params.join(', ')}` : 'Type an input'} />
              </div>
              {result?.custom?.expected !== undefined ? (
                <Diff label="Expected · from LeetCode" expected={result.custom.expected} got={result.custom.got ?? ''} failed={result.custom.status !== 'pass'} />
              ) : (
                <div>
                  <span className="io-label">Your output{result?.custom ? ` · ${result.custom.status === 'pass' ? 'ran' : STATUS[result.custom.status]}, ${result.custom.timeMs} ms` : ''}</span>
                  {/* the server runs the custom input only when it has text: say so after a Run with an empty box */}
                  {result?.custom ? <pre>{result.custom.got || ' '}</pre> : <pre className="dash">{result?.kind === 'run' && !custom.trim() ? 'Empty input: samples only' : '–'}</pre>}
                </div>
              )}
              <Extra label="LeetCode" text={result?.custom?.lcError} wrap />
              {result?.custom?.lcSignIn && <OpenLeetCode to={result.custom.lcSignIn} />}
              <Extra label="Your prints" text={result?.custom?.prints} />
              <Extra label="stderr" text={result?.custom?.stderr} />
            </div>
          ) : result?.notice ? (
            <div className="io io-1"><div><span className="io-label">Run on this laptop</span><pre className="io-wrap">{result.notice}</pre></div></div>
          ) : error ? (
            <div className="io io-1"><div><span className="io-label">{errorRest ? 'What to do' : 'Error'}</span><pre className="io-wrap">{errorRest || error}</pre>{signIn && <OpenLeetCode to={signIn} />}</div></div>
          ) : result && !result.compiled ? (
            <div className="io io-1"><div><span className="io-label">Compiler</span><pre>{result.compileOutput}</pre></div></div>
          ) : ticket ? <Ticket key={result!.n} title={title} result={result!} before={before} next={next} /> : t ? (
            <TestIo t={t} result={result!} reveal={reveal} samples={samples} canReveal={canReveal && t === failing} revealCost={revealCost} onReveal={onReveal} params={params} />
          ) : null}
        </>
      )}
    </section>
    {/* Next sits at the console's bottom right, away from Run and Submit (he clicked Next for Run when it stood before Run,
        2026-12-13). One chalk button on a screen: with a next problem to open, Submit hands the chalk over; a ticket has it on its stub */}
    {next && !ticket && (
      <Button variant="primary" icon={ArrowRight} tip={next.title} aria-label={`Next: ${next.title}`} onClick={next.open} data-action="next" className="pr-next">
        <span className="pr-next-label">Next<span className="pr-next-title">: {next.title}</span></span>
      </Button>
    )}
    </>
  );
}

/** How long since he opened the problem, in the largest unit that says it. */
const span = (s: number) => {
  const [n, unit] = s < 60 ? [s, 's'] : s < 3600 ? [s / 60, 'min'] : s < 86400 ? [s / 3600, 'h'] : [s / 86400, s < 129600 ? 'day' : 'days'];
  return `${Math.round(n)} ${unit}`;
};
const nth = (n: number) => `${n}${(n % 100 > 10 && n % 100 < 14 ? '' : ['', 'st', 'nd', 'rd'][n % 10]) || 'th'}`;

const played = new WeakSet<Result>(); // the ticket comes in once for a result, not each time he is back on Tests

/** An accepted LeetCode answer, as a ticket (his pick of four looks, 2026-12-19): the problem stamped, LeetCode's runtime and
 *  memory, his try, and the next problem on the stub, which is the Next button. Only what LeetCode sends with the verdict is
 *  printed: the gym asks it for nothing more (its terms forbid scraping, and robots.txt closes /submissions). */
function Ticket({ title, result, before, next }: { title: string; result: Result; before: string[]; next: Props['next'] }) {
  const [fresh] = useState(() => !played.has(result));
  useEffect(() => void played.add(result), [result]);
  const lc = result.lc!;
  const solved = before.filter((v) => v === 'AC').length;
  const fact = (value: string | undefined, small: React.ReactNode) => value && <div className="ticket-fact"><b className="num">{value}</b><span>{small}</span></div>;
  const beats = (word: string, share?: number) => (share === undefined ? 'no ranking' : <>{word} than <i className="num">{share}%</i></>);
  return (
    <div className="ticket-at">
      <div className={`ticket ${fresh ? 'is-new' : ''} ${next === undefined ? 'is-last' : ''}`}>
        <div className="ticket-body">
          <h3 className={`ticket-title ${title.length > 48 ? 'is-long' : ''}`}>{title}</h3>
          <div className="ticket-stamp" aria-hidden="true">
            <svg viewBox="0 0 210 74">
              {/* worn ink: the edges wander and flecks of paper show through */}
              <filter id="ticket-ink" x="-5%" y="-10%" width="110%" height="120%">
                <feTurbulence type="fractalNoise" baseFrequency=".055 .5" numOctaves="3" seed="11" result="noise" />
                <feColorMatrix in="noise" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -6 4.3" result="flecks" />
                <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.4" result="edge" />
                <feComposite in="edge" in2="flecks" operator="in" />
              </filter>
              <g filter="url(#ticket-ink)">
                <rect x="5" y="5" width="200" height="64" rx="9" strokeWidth="5" />
                <rect x="13" y="13" width="184" height="48" rx="4" strokeWidth="1.6" />
                <text x="105" y="47" textAnchor="middle">ACCEPTED</text>
              </g>
            </svg>
          </div>
          <div className="ticket-facts">
            {fact(lc.runtime, beats('faster', lc.runtimePercentile))}
            {fact(lc.memory, beats('lighter', lc.memoryPercentile))}
            {solved ? fact(nth(solved + 1), 'time solved') : fact(span(result.took ?? 0), before.length ? `${nth(before.length + 1)} try` : 'first try')}
          </div>
          <i className="ticket-code" aria-hidden="true" />
        </div>
        {next ? (
          <button type="button" className="ticket-stub" data-action="next" data-tip={next.title} aria-label={`Next: ${next.title}`} onClick={next.open}>
            <small>Next</small><b>{next.title}</b><em><ArrowRight aria-hidden="true" /></em>
          </button>
        ) : next === null && <span className="ticket-stub" aria-hidden="true" />}
      </div>
    </div>
  );
}

function TestIo({ t, result, reveal, samples, canReveal, revealCost, onReveal, params }: {
  t: TestRow; result: Result; reveal: Reveal | null; samples: Sample[]; canReveal: boolean; revealCost: number; onReveal(): void; params?: string[];
}) {
  const sample = samples.find((s) => s.name === t.name);
  const shown = t.sample
    ? { input: result.inputs?.[t.name]?.input ?? sample?.input ?? '', expected: result.inputs?.[t.name]?.expected ?? sample?.output ?? '', got: t.got ?? '' }
    : reveal && t.status !== 'pass' && !result.tests.slice(0, result.tests.indexOf(t)).some((x) => x.status !== 'pass')
      ? { input: reveal.input, expected: reveal.expected, got: reveal.got } // the reveal is the first failing test
      : null;
  if (!shown) {
    return (
      <div className="io io-1">
        <div className="io-hidden">
          <Lock aria-hidden="true" />
          <span>Hidden test {chipName(t)} · {STATUS[t.status] ?? t.status}</span>
          {canReveal && <Button size="sm" icon={Eye} onClick={onReveal}>Show failing test<span className="cost">−{revealCost}</span></Button>}
        </div>
      </div>
    );
  }
  const failed = t.status !== 'pass';
  return (
    <div className="io io-3">
      <div><span className="io-label">Input</span><pre>{lcInput(shown.input, params) || ' '}</pre></div>
      {t.status === 'skipped'
        ? <div><span className="io-label">Expected</span><pre>{shown.expected}</pre></div>
        : <Diff expected={shown.expected} got={shown.got} failed={failed} />}
      <Extra label={`Your prints · ${t.name}`} text={t.prints} />
      <Extra label={`stderr · ${t.name}`} text={t.stderr} />
      <Extra label="Why it crashed (sanitizer)" text={t.status === 're' ? (reveal?.sanitizer ?? result.sanitizer) : undefined} />
    </div>
  );
}
