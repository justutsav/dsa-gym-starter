// The `gym` CLI: the coach's only way to change data. Every command validates its input and
// exits non-zero with a clear message on failure (except `context`, which must never break a prompt).
import fs from 'node:fs';
import path from 'node:path';
import { loadDetail, findSubmission, giveUp, isSolved, solutionViewed } from './actions';
import { chatBeforeLines, chatIndex, logAnswer, logQuestion, recall } from './chats';
import { compile, runBinary } from './judge';
import { learningsDigest } from './learnings';
import { checkLearnings } from './learnings-check';
import { importLeetCode, lcCompileText, lcProgram, splitAnswer, unsupported } from './leetcode';
import { clearPlan, formatPlan, planLine, planView, setPlan } from './plan';
import { BuildError, buildProblem, newProblem } from './problems';
import { formatStats, loadStats } from './stats';
import { clearWeek, contestsAhead, formatWeek, setWeek, viewWeek, weekLine } from './week';
import { findVideos, loadShelf, setChannel } from './youtube';
import {
  GYM_DIR, Mistake, P, PROBLEM_ID, allTopics, appendJsonl, isoLocal, loadCoachState, loadConfig, loadMeta,
  Lang, codeLang, loadEvents, loadMistakes, loadState, loadSubmissions, loadTaxonomy, logEvent, readCode, saveCoachState, writeJson,
  plantedBug,
} from './store';

class UsageError extends Error {}
const usage = (msg: string): never => {
  throw new UsageError(msg);
};

/** Split argv into positionals and --flag value pairs. */
function parse(argv: string[], valueFlags: string[], boolFlags: string[] = []) {
  const pos: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a.length > 2) {
      const name = a.slice(2);
      if (boolFlags.includes(name)) flags[name] = 'true';
      else if (valueFlags.includes(name)) {
        if (i + 1 >= argv.length) usage(`--${name} needs a value`);
        flags[name] = argv[++i];
      } else usage(`unknown option ${a}`);
    } else pos.push(a);
  }
  return { pos, flags };
}

const rel = (p: string) => path.relative(GYM_DIR, p);

function subNumber(s: string): number {
  const n = Number(s.replace(/^#/, ''));
  if (!Number.isInteger(n) || n < 1) usage(`"${s}" is not a submission number`);
  return n;
}

// ---- context / idle (hooks) ------------------------------------------------

/** What Claude Code hands a hook on its standard input (JSON). A terminal, nothing, or anything unreadable gives {}. */
function hookInput(): Record<string, unknown> {
  try {
    if (process.stdin.isTTY) return {};
    const v = JSON.parse(fs.readFileSync(0, 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** The hook's own word on where this conversation is kept. */
const transcriptOf = (input: Record<string, unknown>) => (typeof input.transcript_path === 'string' ? { transcript: input.transcript_path } : {});

/** For the coach, with every message, `gym state` and `gym show`: a gym made before the weekly set has no rule about it in its CLAUDE.md. */
const plantedLine = (id: string) => `This is a fix-the-bug problem: the code he starts from has one planted bug (problems/${id}/ref/bug.md). It is not his mistake: never gym log-mistake it. Until he solves it, where it is and what kind it is come only through hints.`;

function contextLines(input: Record<string, unknown> = {}): string[] {
  const state = loadState();
  const coach = loadCoachState();
  const lines: string[] = [];
  if (state.scratch) lines.push(`[gym] He is in the Code view, on his own file code/${state.scratch} (read it before you answer). It is his free practice, not a problem: no hints to log, no score. The problem below is not on his screen.`);
  if (!state.currentProblem) {
    lines.push('[gym] No problem is open in the app.');
  } else {
    const meta = loadMeta(state.currentProblem);
    lines.push(meta.origin
      ? `[gym] On screen: ${meta.id} "${meta.title}", a problem he brought from ${meta.origin.site} (${meta.origin.url}). The gym has that page's sample tests only (problems/${meta.id}/tests) and no statement: ask him for the statement if you need it. A pass here is not a verdict and is not scored: he submits on the site.`
      : `[gym] On screen: ${meta.id} "${meta.title}" (${meta.topics[0]}, level ${meta.level}). Statement: problems/${meta.id}/problem.md`);
    if (plantedBug(meta.id)) lines.push(`[gym] ${plantedLine(meta.id)}`);
    const lcWhy = meta.checker === 'leetcode' ? unsupported(meta) : null;
    if (meta.source) {
      lines.push(`[gym] LeetCode ${meta.source.num}: his code is a LeetCode class Solution; Submit sends it to LeetCode. ` + (lcWhy
        ? `Run on this laptop is not built for it (${lcWhy}): tell him trees, graphs and linked lists still have to be built in the app.`
        : 'Run judges the examples on this laptop.'));
    }
    lines.push(
      fs.existsSync(P.workspace(meta.id, codeLang(meta.id)))
        ? `[gym] His current code: ${state.codePath} (read it before commenting on it)`
        : '[gym] His current code: none yet. He has not typed anything for this problem; the editor shows the starter program.' + (codeLang(meta.id) === 'java' ? ' He codes in Java.' : ''),
    );
    if (state.lastRun) {
      const r = state.lastRun;
      const fresh = r.ts !== coach.seenRunTs ? ' (new since you last looked)' : '';
      if (!r.compiled) lines.push(`[gym] Last Run ${r.ts}${fresh}: compile error. ${(r.errors ?? [])[0] ?? ''}`);
      else {
        const pass = r.samples.filter((s) => s.pass).length;
        lines.push(`[gym] Last Run ${r.ts}${fresh}: samples ${pass}/${r.samples.length} passed, ${r.warnings.length} compiler warning(s).`);
        if (r.warnings[0]) lines.push(`[gym]   warning: ${r.warnings[0]}`);
      }
    }
  }
  const { problems } = loadStats();
  lines.push(planLine(planView(problems)));
  const week = weekLine(viewWeek(new Date(), problems));
  if (week) lines.push(week);
  const subs = loadSubmissions();
  const fresh = subs.filter((s) => s.n > coach.seenSubmission);
  const last = subs[subs.length - 1];
  if (fresh.length) {
    for (const s of fresh.slice(-3)) {
      lines.push(
        `[gym] New submission #${s.n} on ${s.problem}: ${s.verdict}, passed ${s.passed}/${s.total}` +
          (s.firstFail ? `, first failing test ${s.firstFail}` : '') + `. Details: gym show ${s.n}`,
      );
    }
    if (fresh.length > 3) lines.push(`[gym] (${fresh.length - 3} earlier new submissions not listed)`);
  } else if (last) {
    lines.push(`[gym] Latest submission: #${last.n} ${last.verdict} on ${last.problem} (already seen).`);
  }
  if (coach.seenProblem && state.currentProblem && coach.seenProblem !== state.currentProblem) {
    lines.push(`[gym] He switched problems since you last looked (was ${coach.seenProblem}).`);
  }
  saveCoachState({
    busy: true,
    ts: isoLocal(),
    seenSubmission: last ? last.n : coach.seenSubmission,
    seenRunTs: state.lastRun?.ts ?? coach.seenRunTs,
    seenProblem: state.currentProblem,
    ...(coach.transcript ? { transcript: coach.transcript } : {}),
    ...transcriptOf(input),
  });
  // server/printer.ts has the recording done after the answer, in a copy of the conversation
  const out = [...lines.slice(0, 13), ...chatBeforeLines()];
  if (process.env.GYM_ANSWER_ONLY) out.push('[gym] He is waiting: only answer him now. No gym log-mistake, no gym log-review, no edit of learnings.md, student.md or Advice in this turn, and do not say that it is still to do: right after your answer the app asks you for it, where he does not see it. gym log-hint, gym log-solution, gym plan set and gym week set stay in this turn.');
  return out;
}

/** Compiles `code` and runs it on `input` under the judge's limits (a problem's own, when given); prints what it printed. */
async function runAndPrint(code: string, input: string, noCompile: string, meta?: { timeLimitMs?: number; memoryLimitMb?: number }, lang: Lang = 'cpp') {
  const c = compile(code, 'release', lang);
  for (const d of c.diagnostics) console.error(d.text);
  if (!c.ok) {
    console.error(c.stderr);
    throw new Error(noCompile);
  }
  const lim = loadConfig().limits;
  const r = await runBinary(c.bin, input, { timeLimitMs: meta?.timeLimitMs || lim.timeLimitMs, memoryLimitMb: meta?.memoryLimitMb || lim.memoryLimitMb, outputLimitBytes: lim.outputLimitBytes });
  process.stdout.write(r.stdout);
  if (r.status !== 'ok') {
    throw new Error(r.status === 'tle' ? 'time limit exceeded' : r.status === 'ole' ? 'output limit exceeded' : `crashed (${r.signal ?? `exit code ${r.exitCode}`})`);
  }
}

/** shared/visual.ts, loaded only by the commands that need it (the hooks run this file on every message). It brings
 *  OpenUI's parser, whose usage telemetry is off unless an environment variable asks for it: this makes it off for good. */
const visual = () => {
  process.env.OPENUI_TELEMETRY_DISABLED = '1';
  return import('./visual.js');
};

// ---- commands --------------------------------------------------------------

const commands: Record<string, (argv: string[]) => Promise<void> | void> = {
  context() {
    // Hook output. On any error: print nothing, exit 0.
    if (process.env.GYM_QUIET) return; // a run he does not see (server/printer.ts): not his message, not the coach's state
    const input = hookInput();
    try {
      process.stdout.write(contextLines(input).join('\n') + '\n');
    } catch {
      try {
        saveCoachState({ ...loadCoachState(), busy: true, ts: isoLocal(), ...transcriptOf(input) });
      } catch {
        /* never break a prompt */
      }
    }
    try {
      // his message, for the day's chat log (shared/chats.ts)
      const { prompt } = input;
      if (typeof prompt === 'string') logQuestion(prompt, loadState().currentProblem ?? null);
    } catch {
      /* the log must never break a prompt either */
    }
  },

  'coach-idle'() {
    const input = hookInput();
    const quiet = !!process.env.GYM_QUIET;
    try {
      if (!quiet) saveCoachState({ ...loadCoachState(), busy: false, ts: isoLocal(), ...transcriptOf(input) });
    } catch {
      /* a hook must not fail */
    }
    try {
      // The Stop hook carries the turn's last message; SessionStart runs this command too, with none.
      if (!quiet && input.hook_event_name === 'Stop' && typeof input.last_assistant_message === 'string') logAnswer(input.last_assistant_message);
      // a conversation that begins, or was just summarised; every `claude -p` fires this event, as "resume"
      if (input.hook_event_name === 'SessionStart' && ['startup', 'clear', 'compact'].includes(String(input.source))) process.stdout.write(learningsDigest(fs.readFileSync(P.learnings(), 'utf8')));
    } catch {
      /* nor may the log fail it */
    }
  },

  recall(argv) {
    const { pos } = parse(argv, []);
    console.log(pos.length ? recall(pos) : chatIndex());
  },

  state() {
    const s = loadState();
    if (!s.currentProblem) return console.log('No problem is open in the app.');
    const meta = loadMeta(s.currentProblem);
    console.log(`Problem: ${meta.id} "${meta.title}" (${meta.topics.join(', ')}, level ${meta.level})`);
    console.log(`Statement: problems/${meta.id}/problem.md`);
    if (plantedBug(meta.id)) console.log(plantedLine(meta.id));
    console.log(`Code: ${s.codePath}`);
    console.log(`Opened: ${s.openedAt}`);
    if (s.lastRun) {
      console.log(`\nLast Run (${s.lastRun.ts}): ${s.lastRun.compiled ? 'compiled' : 'COMPILE ERROR'}`);
      for (const e of s.lastRun.errors ?? []) console.log(`  error: ${e}`);
      for (const w of s.lastRun.warnings) console.log(`  warning: ${w}`);
      for (const t of s.lastRun.samples) console.log(`  ${t.name}: ${t.status}${t.pass ? '' : `, printed: ${JSON.stringify(t.got)}`}`);
    } else console.log('\nLast Run: none');
    if (s.lastSubmission) console.log(`\nLast submission: #${s.lastSubmission} (gym show ${s.lastSubmission})`);
    else console.log('\nLast submission: none');
  },

  stats(argv) {
    const { flags } = parse(argv, ['topic'], ['json']);
    if (flags.topic && !allTopics(loadTaxonomy()).includes(flags.topic)) usage(`unknown topic "${flags.topic}"`);
    const s = loadStats();
    if (flags.json) {
      const out = flags.topic
        ? { ...s, topics: s.topics.filter((t) => t.topic === flags.topic), problems: s.problems.filter((p) => p.topics.includes(flags.topic)) }
        : s;
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log(formatStats(s, flags.topic));
      const v = !flags.topic && planView(s.problems);
      if (v) console.log('\n' + formatPlan(v));
    }
  },

  // What he does next, in order. The app shows it on top of Problems, on the Dashboard, on the clock and as the roadmap.
  plan(argv) {
    const { pos, flags } = parse(argv, ['why']);
    const [what, ...stages] = pos;
    if (what === 'clear') {
      clearPlan();
      return console.log('plan removed: the app goes back to its own suggestion');
    }
    if (what && what !== 'set') usage("usage: gym plan | gym plan set --why '<one sentence>' 'Recursion: p0007 p0023' 'Prefix sums' ... | gym plan clear");
    if (what === 'set') setPlan(flags.why ?? '', stages);
    const v = planView(loadStats().problems);
    console.log(v ? formatPlan(v) : "No plan is set. gym plan set --why '<one sentence>' 'Recursion: p0007 p0023' 'Prefix sums'");
  },

  // His next seven days: things to watch, solve and do. The app shows them as the trail on top of Weekly.
  week(argv) {
    const [what, ...things] = argv;
    if (what === 'clear') {
      clearWeek();
      return console.log('week plan removed');
    }
    if (what && what !== 'set') usage("usage: gym week | gym week set 'sun watch <video id>' 'sun solve p0023' 'wed contest <name>' 'fri set' 'sat note <what to write>' | gym week clear");
    const { problems } = loadStats();
    if (what === 'set') setWeek(things, new Date(), problems);
    const v = viewWeek(new Date(), problems);
    console.log(v ? formatWeek(v) : 'No week is planned. The gym-week skill says how to plan one.');
    if (!what) console.log(contestsAhead(new Date()));
  },

  // YouTube videos that exist and play inside the app, from the channel he likes unless another one is named.
  async videos(argv) {
    const { pos, flags } = parse(argv, ['channel']);
    if (pos.length !== 1 || !pos[0].trim()) usage("usage: gym videos '<topic, or a YouTube link>' [--channel '<name>']");
    const { where, videos } = await findVideos(pos[0].trim(), flags.channel);
    const liked = loadShelf().channel;
    console.log(where ? `In the channel ${where.name}${where.id === liked?.id ? ' (the one he likes)' : ''}:` : liked ? 'From the link:' : 'In all of YouTube (you do not know yet whose videos he likes: ask him, then gym channel):');
    for (const v of videos) console.log(`  ${v.id}  ${v.len || '?'}  "${v.title}"  ${v.by}`);
    if (!videos.length) console.log('  nothing that can be played in the app (if every search says so, YouTube has changed its page)');
    else console.log("In chat or in a note, one line of its own makes a player of it: [<title>](https://youtu.be/<id>) · <channel>, <length>");
  },

  async channel(argv) {
    const { pos } = parse(argv, []);
    if (pos.length > 1) usage("usage: gym channel ['<name>']");
    const c = pos.length ? await setChannel(pos[0]) : loadShelf().channel;
    console.log(c ? `${pos.length ? 'remembered: h' : 'H'}e likes the videos of ${c.name} (https://www.youtube.com/channel/${c.id})` : 'Not known yet: ask him whose videos he likes, then gym channel \'<name>\'');
  },

  tags() {
    const t = loadTaxonomy();
    console.log('TOPICS (fixed list)');
    for (const g of t.topicGroups) console.log(`  ${g.group}: ${g.topics.join(', ')}`);
    console.log('\nMISTAKE TAGS');
    for (const m of t.mistakeTags) console.log(`  ${m.tag}: ${m.meaning}`);
  },

  show(argv) {
    const { pos } = parse(argv, []);
    if (pos.length !== 1) usage('usage: gym show <n>');
    const s = findSubmission(subNumber(pos[0]));
    const d = loadDetail(s.problem, s.n);
    console.log(`Submission #${s.n} on ${s.problem} at ${s.ts}`);
    console.log(`Verdict: ${s.verdict}, passed ${s.passed}/${s.total}, slowest test ${s.maxTimeMs} ms, ${s.secondsSinceOpen}s after opening`);
    console.log(`Code: ${s.code}`);
    if (plantedBug(s.problem)) console.log(plantedLine(s.problem));
    const review = loadEvents().filter((e) => e.type === 'review' && e.submission === s.n).pop();
    if (review?.type === 'review') console.log(`Your review note (he sees it): ${review.note}`);
    if (d?.leetcode) {
      // judged by LeetCode: its failing test is shown to him in the app as well (no reveal), so it may be discussed
      const l = d.leetcode;
      console.log(`Judged by LeetCode (submission ${l.id}): ${l.status}${l.runtime ? `, runtime ${l.runtime}` : ''}${l.runtimePercentile !== undefined ? ` (beats ${l.runtimePercentile}%)` : ''}${l.memory ? `, memory ${l.memory}` : ''}`);
      if (l.input !== undefined) console.log(`LeetCode's failing test (he sees it):\n  input: ${JSON.stringify(l.input)}\n  expected: ${JSON.stringify(l.expected ?? '')}\n  his output: ${JSON.stringify(l.output ?? '')}`);
      if (l.error) console.log(`LeetCode's error text:\n${l.error.split('\n').slice(0, 15).map((x) => '  ' + x).join('\n')}`);
    } else if (d) {
      for (const x of d.diagnostics) console.log(`  ${x.text}`);
      const failing = d.tests.filter((t) => t.status !== 'pass' && t.status !== 'skipped');
      if (failing.length) {
        // The app reveals only the first failing test, and only when he pays for it (a reveal event).
        const revealed = loadEvents().some((e) => e.type === 'reveal' && e.submission === s.n);
        console.log('Failing tests (a hidden one is for you only: never name its input, its size or its case to him, in chat or in a review note):');
        for (const t of failing) {
          const seen = t.sample ? 'sample, he sees it' : revealed && t.name === s.firstFail ? 'hidden, revealed to him' : 'HIDDEN, not revealed';
          console.log(`  ${t.name} [${seen}]: ${t.status.toUpperCase()}${t.detail ? ` (${t.detail})` : ''}  input: problems/${s.problem}/tests/${t.name}.in  expected: problems/${s.problem}/tests/${t.name}.out`);
        }
        const first = failing.find((t) => t.name === s.firstFail);
        if (first?.got !== undefined) console.log(`His output on ${first.name}: ${JSON.stringify(first.got.slice(0, 600))}`);
        // a Java crash has no sanitizer report: its exception and stack trace (with the line) are here
        if (first?.status === 're' && first.stderr?.trim()) console.log(`His program's stderr on ${first.name}:\n${first.stderr.trim().split('\n').slice(0, 8).map((l) => '  ' + l).join('\n')}`);
      }
      if (d.sanitizer) console.log(`Sanitizer report:\n${d.sanitizer.split('\n').map((l) => '  ' + l).join('\n')}`);
    }
  },

  async run(argv) {
    const { pos, flags } = parse(argv, ['input']);
    if (pos.length !== 1 || !flags.input) usage('usage: gym run <problem> --input <file|->');
    const meta = loadMeta(pos[0]);
    const input = flags.input === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(flags.input), 'utf8');
    if (meta.checker !== 'leetcode') return runAndPrint(readCode(meta.id), input, 'his code does not compile', meta, codeLang(meta.id));
    // a LeetCode class Solution: the app's generated main() runs it; his prints and the answer are shown apart
    const lang = codeLang(meta.id);
    const c = compile(lcProgram(meta, readCode(meta.id), lang), 'release', lang);
    if (!c.ok) {
      console.error(lcCompileText(c.stderr, lang));
      throw new Error('his code does not compile');
    }
    const lim = loadConfig().limits;
    const r = await runBinary(c.bin, input, { timeLimitMs: meta.timeLimitMs || lim.timeLimitMs, memoryLimitMb: meta.memoryLimitMb || lim.memoryLimitMb, outputLimitBytes: lim.outputLimitBytes });
    const { answer, prints } = splitAnswer(r.stdout, r.stderr);
    if (prints) console.log(`his prints:\n${prints.replace(/\n?$/, '\n')}`);
    if (answer !== null) process.stdout.write(`answer: ${answer}`);
    if (r.status !== 'ok' || answer === null) throw new Error(r.status === 'tle' ? 'time limit exceeded' : `crashed (${r.signal ?? `exit code ${r.exitCode}`})`);
  },

  // A drawing's numbers come from a run, not from the coach's head: one C++ file of the gym, compiled and run as the judge does.
  async trace(argv) {
    const { pos, flags } = parse(argv, ['input']);
    if (pos.length !== 1) usage('usage: gym trace <file.cpp> [--input <file|->]');
    const file = path.resolve(pos[0]);
    if (!file.startsWith(GYM_DIR + path.sep) || !file.endsWith('.cpp')) usage('trace runs a .cpp file inside the gym, for example visuals/src/binary-search.cpp');
    const input = !flags.input ? '' : flags.input === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(flags.input), 'utf8');
    await runAndPrint(fs.readFileSync(file, 'utf8'), input, `${rel(file)} does not compile`);
  },

  async 'visual-help'() {
    console.log((await visual()).visualHelp());
  },

  async 'check-visual'(argv) {
    const { pos } = parse(argv, []);
    const { checkVisualFile } = await visual();
    // no file named: every drawing of the Visuals tab and of the Advice cards (how the coach finds one he says is broken)
    const all = !pos.length;
    const md = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => path.join(dir, f)) : []);
    let bad = 0, seen = 0;
    for (const f of all ? [...md(P.visuals()), ...md(P.advice())] : pos.map((p) => path.resolve(p))) {
      const r = checkVisualFile(fs.readFileSync(f, 'utf8'));
      if (all && !r.blocks) continue;
      seen++;
      if (r.blocks && !r.problems.length) console.log(`${rel(f)}: OK, ${r.blocks} drawing${r.blocks === 1 ? '' : 's'}`);
      else {
        bad++;
        console.error(r.blocks ? `${rel(f)}:\n- ${r.problems.join('\n- ')}` : `${rel(f)}: no \`\`\`visual block in this file`);
      }
    }
    if (all && !seen) console.log('no drawing in visuals/ or advice/');
    if (bad) throw new Error('fix these, then run it again: a drawing with a mistake is not drawn (gym visual-help lists the components)');
  },

  // A LeetCode problem into the gym (no link): statement, examples, his C++ template. The same one again refreshes it in place.
  async 'add-leetcode'(argv) {
    const { pos, flags } = parse(argv, ['why', 'topic', 'set']);
    if (pos.length !== 1) usage("usage: gym add-leetcode <slug|number|url> [--why '<reason>'] [--topic T] [--set YYYY-MM-DD]");
    const r = await importLeetCode(pos[0], { why: flags.why, topic: flags.topic, set: flags.set });
    console.log(`${r.id}${r.refreshed ? ' (refreshed in place)' : ''}`);
    console.log(r.unsupported
      ? `Run on this laptop: not built for ${r.unsupported} (trees, graphs, linked lists); Submit works`
      : 'Run on this laptop: ready');
  },

  'new-problem'(argv) {
    const { pos, flags } = parse(argv, ['topic', 'level', 'set']);
    if (pos.length !== 1 || !flags.topic || !flags.level) usage('usage: gym new-problem <slug> --topic T --level N [--set YYYY-MM-DD]');
    const dir = newProblem(pos[0], flags.topic, Number(flags.level), flags.set);
    console.log(rel(dir));
    console.log('Draft created. Write problem.md, editorial.md, tests/*.in, ref/solution.cpp (and ref/naive.cpp), then: gym build-problem ' + path.basename(dir));
  },

  async 'build-problem'(argv) {
    const { pos } = parse(argv, []);
    if (pos.length !== 1) usage('usage: gym build-problem <id>');
    const report = await buildProblem(pos[0]);
    for (const l of report.lines) console.log(l);
  },

  'log-hint'(argv) {
    const { pos } = parse(argv, []);
    if (pos.length !== 2) usage('usage: gym log-hint <problem> <1|2|3>');
    const meta = loadMeta(pos[0]);
    if (!['1', '2', '3'].includes(pos[1])) usage('hint level must be 1, 2 or 3');
    logEvent({ ts: isoLocal(), type: 'hint', problem: meta.id, level: Number(pos[1]) });
    console.log(`logged hint level ${pos[1]} on ${meta.id}`);
  },

  // A full solution shown in chat counts like the app's "Give up and view": the problem becomes studied.
  'log-solution'(argv) {
    const { pos } = parse(argv, []);
    if (pos.length !== 1) usage('usage: gym log-solution <problem>');
    if (!PROBLEM_ID.test(pos[0])) usage(`"${pos[0]}" is not a problem id`);
    const meta = loadMeta(pos[0]);
    if (meta.status === 'draft') usage(`${meta.id} is still a draft: he cannot be working on it`);
    if (isSolved(meta.id)) return console.log(`${meta.id} is already solved: the score stays as it is, nothing logged`);
    if (solutionViewed(meta.id)) return console.log(`${meta.id} already counts as studied: nothing more to log`);
    giveUp(meta.id);
    console.log(`logged: full solution shown for ${meta.id}. It now counts as studied (score 0, no mastery credit).`);
  },

  'check-learnings'() {
    const problems = checkLearnings(fs.readFileSync(P.learnings(), 'utf8'));
    if (problems.length) throw new Error(`learnings.md breaks its contract. Fix these, then run it again:\n- ${problems.join('\n- ')}`);
    console.log('learnings.md follows the contract');
  },

  'log-mistake'(argv) {
    const { pos, flags } = parse(argv, ['kind', 'note']);
    if (pos.length !== 2 || !flags.kind || !flags.note) usage('usage: gym log-mistake <submission|problem|outside> <tag> --kind bug|concept|style --note "…"');
    const tags = loadTaxonomy().mistakeTags.map((t) => t.tag);
    if (!tags.includes(pos[1])) usage(`unknown mistake tag "${pos[1]}". Run \`gym tags\`, or add one with \`gym add-tag mistake\`.`);
    if (!['bug', 'concept', 'style'].includes(flags.kind)) usage('--kind must be bug, concept or style');
    if (!flags.note.trim()) usage('--note is empty');
    let problem: string | null;
    let submission: number | null = null;
    // "outside": a problem he brought into the chat from another site. No score is touched, but the mistake counts.
    if (pos[0] === 'outside') problem = null;
    else if (PROBLEM_ID.test(pos[0])) problem = loadMeta(pos[0]).id;
    else {
      const s = findSubmission(subNumber(pos[0]));
      problem = s.problem;
      submission = s.n;
      // a second review of the same submission must not count one bug twice
      if (loadMistakes().some((x) => x.submission === s.n && x.tag === pos[1])) {
        return console.log(`${pos[1]} is already logged for #${s.n}: nothing added. Do not add 1 to Seen in learnings.md for it.`);
      }
    }
    const m: Mistake = { ts: isoLocal(), problem, submission, tag: pos[1], kind: flags.kind as Mistake['kind'], note: flags.note.trim() };
    appendJsonl(P.data('mistakes.jsonl'), m);
    console.log(`logged ${m.tag} on ${problem ?? 'a problem from outside the app'}${submission ? ` (#${submission})` : ''}`);
  },

  'log-review'(argv) {
    const { pos, flags } = parse(argv, ['note']);
    if (pos.length !== 1 || !flags.note) usage('usage: gym log-review <n> --note "…"');
    const s = findSubmission(subNumber(pos[0]));
    const note = flags.note.trim();
    if (!note) usage('--note is empty');
    if (note.length > 400) usage('--note is too long (max 400 characters): keep it to one or two lines');
    logEvent({ ts: isoLocal(), type: 'review', submission: s.n, note });
    console.log(`review note stored for #${s.n}`);
  },

  'add-tag'(argv) {
    const { pos } = parse(argv, []);
    if (pos.length !== 3 || pos[0] !== 'mistake') usage('usage: gym add-tag mistake <tag> "<description>"  (the topic list is fixed)');
    if (!/^[a-z0-9_]+(-[a-z0-9_]+)*$/.test(pos[1])) usage('tag must be lower-case words joined by dashes');
    if (!pos[2].trim()) usage('description is empty');
    const t = loadTaxonomy();
    if (t.mistakeTags.some((m) => m.tag === pos[1])) usage(`tag "${pos[1]}" already exists`);
    t.mistakeTags.push({ tag: pos[1], meaning: pos[2].trim() });
    writeJson(P.data('taxonomy.json'), t);
    console.log(`added mistake tag ${pos[1]}`);
  },
};

async function main() {
  const [cmd, ...argv] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log('gym commands: ' + Object.keys(commands).join(', '));
    process.exit(cmd ? 0 : 1);
  }
  const fn = commands[cmd];
  if (!fn) {
    console.error(`gym: unknown command "${cmd}". Commands: ${Object.keys(commands).join(', ')}`);
    process.exit(2);
  }
  try {
    await fn(argv);
  } catch (e: any) {
    if (cmd === 'context' || cmd === 'coach-idle') process.exit(0);
    console.error(`gym ${cmd}: ${e instanceof UsageError || e instanceof BuildError ? e.message : e.message || e}`);
    if (e instanceof BuildError) console.error('BUILD FAILED. The problem stays a draft. Fix the problem; do not work around the check.');
    process.exit(e instanceof UsageError ? 2 : 1);
  }
}

main();
