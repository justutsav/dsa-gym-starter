// LeetCode problems inside the gym: import (LeetCode's public GraphQL, no login), the hidden main() that feeds
// LeetCode-format input into his `class Solution`, LeetCode's answer comparator, and Run / Submit on leetcode.com
// with his browser login (server/lc-cookies.py reads the two cookies fresh each time; they are never stored or printed).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { BROWSERS, browserName } from './browsers';
import { type Contest, endsAt, liveContest, loadContests } from './contests';
import { SiteError, getJson, why } from './outside';
import { APP_DIR, Lang, LcFn, Meta, P, PROBLEM_ID, Source, allTopics, isoLocal, javaType, listProblems, loadConfig, loadTaxonomy, starterFile, writeJson } from './store';

/** Where the window's button opens leetcode.com's sign-in page: the browser the gym reads the login from, or '' for his default one. */
export interface SignIn { browser: string; name: string }
export class LcError extends Error {
  signIn?: SignIn; // set when signing in is the cure
  constructor(msg: string, browser?: string) {
    super(msg);
    if (browser !== undefined) this.signIn = { browser, name: browser && browserName(browser) };
  }
}
const fail = (msg: string): never => {
  throw new LcError(msg);
};

// ---- what Run on this laptop can feed --------------------------------------

const SCALAR: Record<string, string> = { integer: 'int', long: 'long long', double: 'double', boolean: 'bool', string: 'string', character: 'char' };

/** LeetCode's type name -> C++ type, or null when Run on this laptop cannot build that value yet. */
export function cppType(t: string): string | null {
  if (SCALAR[t]) return SCALAR[t];
  const m = /^(.+)\[\]$/.exec(t) ?? /^list<(.+)>$/.exec(t);
  const inner = m && cppType(m[1]);
  return inner ? `vector<${inner}>` : null;
}

/** Why Run on this laptop cannot judge this problem (the LeetCode types it lacks), or null when it can. */
export function unsupported(meta: Pick<Meta, 'source'>): string | null {
  const fn = meta.source?.fn;
  if (!fn) return 'a problem imported without its function details (run gym add-leetcode on it again)';
  if (fn.systemdesign || fn.classname) return 'class design';
  const types = [...fn.params.map((p) => p.type), ...(fn.return.type === 'void' ? [] : [fn.return.type])];
  const bad = [...new Set(types.filter((t) => !cppType(t)))];
  if (bad.length) return bad.join(', ');
  if (fn.return.type === 'void' && fn.output?.paramindex === undefined) return 'a function that returns nothing';
  return null;
}

/** The one plain sentence he sees when Run cannot judge a LeetCode problem here. */
export const notBuilt = (why: string) =>
  `Run on this laptop is not built for ${why} yet: trees, graphs and linked lists still have to be built. Submit still works.`;

// ---- the hidden main() -----------------------------------------------------

// Reads LeetCode's input format (one JSON-like value per line) and prints LeetCode's output format.
const LIB = String.raw`namespace gym_lc {
struct Reader {
  const string& s;
  size_t i = 0;
  explicit Reader(const string& text) : s(text) {}
  void ws() { while (i < s.size() && isspace((unsigned char)s[i])) i++; }
  [[noreturn]] void bad(const char* what) { fprintf(stderr, "gym: expected %s at character %zu of the input line: %s\n", what, i + 1, s.c_str()); exit(3); }
  bool lit(const char* w) { ws(); size_t n = strlen(w); if (s.compare(i, n, w) == 0) { i += n; return true; } return false; }
  string number() { ws(); size_t j = i; while (i < s.size() && (isdigit((unsigned char)s[i]) || strchr("+-.eE", s[i]))) i++; if (j == i) bad("a number"); return s.substr(j, i - j); }
  void read(int& x) { x = (int)stoll(number()); }
  void read(long long& x) { x = stoll(number()); }
  void read(double& x) { x = stod(number()); }
  void read(bool& x) { if (lit("true")) x = true; else if (lit("false")) x = false; else bad("true or false"); }
  void read(string& x) {
    ws();
    if (i >= s.size() || s[i] != '"') bad("a string in double quotes");
    x.clear();
    for (i++; i < s.size() && s[i] != '"'; i++) {
      if (s[i] == '\\' && i + 1 < s.size()) { char c = s[++i]; x += c == 'n' ? '\n' : c == 't' ? '\t' : c; }
      else x += s[i];
    }
    if (i >= s.size()) bad("the closing quote");
    i++;
  }
  void read(char& x) { string t; read(t); if (t.size() != 1) bad("one character"); x = t[0]; }
  template <class T> void read(vector<T>& v) {
    v.clear();
    if (!lit("[")) bad("[");
    if (lit("]")) return;
    do { T x; read(x); v.push_back(x); } while (lit(","));
    if (!lit("]")) bad("]");
  }
};
inline void put(int x) { printf("%d", x); }
inline void put(long long x) { printf("%lld", x); }
inline void put(double x) { printf("%.5f", x); }
inline void put(bool x) { fputs(x ? "true" : "false", stdout); }
inline void put(const string& x) { putchar('"'); for (char c : x) { if (c == '"' || c == '\\') putchar('\\'); putchar(c); } putchar('"'); }
inline void put(char c) { put(string(1, c)); }
template <class T> void put(const vector<T>& v) { putchar('['); for (size_t k = 0; k < v.size(); k++) { if (k) putchar(','); put(v[k]); } putchar(']'); }
// his prints (cout, printf, cerr) go anywhere; the answer is the line after the last marker line
template <class T> void answer(const T& x) { cout.flush(); fflush(stdout); fputs("\n\x1eLCANSWER\x1e\n", stdout); put(x); putchar('\n'); }
vector<string> lines() {
  vector<string> out;
  string line;
  while (getline(cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.find_first_not_of(" \t") != string::npos) out.push_back(line);
  }
  return out;
}
}
`;

/** His code (a LeetCode `class Solution`) plus a generated main() that runs it on one LeetCode-format input. */
export function lcProgram(meta: Pick<Meta, 'source'>, code: string, lang: Lang = 'cpp'): string {
  const why = unsupported(meta);
  if (why) fail(notBuilt(why));
  const fn = meta.source!.fn!;
  if (lang === 'java') return javaBody(code) + LC_JAVA_DRIVER + javaDriver(fn);
  const n = fn.params.length;
  const names = fn.params.map((p) => p.name).join(', ');
  const main = [
    'int main() {',
    // unbuffered cout: his prints reach the pipe at once, so a crash or a time-out kill cannot lose them
    // (measured 2026-12-13: 100,000 lines of `cout << "i=" << i << '\n'` took 0.15 s, against 0.007 s buffered)
    '  cout << unitbuf;',
    '  vector<string> gym_in = gym_lc::lines();',
    `  if (gym_in.size() < ${n}) { fprintf(stderr, "gym: the input needs ${n} line${n === 1 ? '' : 's'}, one per parameter (${names}); it has %zu\\n", gym_in.size()); return 3; }`,
    ...fn.params.map((p, i) => `  ${cppType(p.type)} gym_p${i}; { gym_lc::Reader r(gym_in[${i}]); r.read(gym_p${i}); }`),
    '  Solution gym_s;',
    `  ${fn.return.type === 'void' ? '' : `${cppType(fn.return.type)} gym_r = `}gym_s.${fn.name}(${fn.params.map((_, i) => `gym_p${i}`).join(', ')});`,
    `  gym_lc::answer(${fn.return.type === 'void' ? `gym_p${fn.output!.paramindex}` : 'gym_r'});`,
    '  return 0;',
    '}',
  ];
  // the include stays first, so the judge's precompiled header applies; #line keeps compiler messages on his line numbers
  // a second #include <bits/stdc++.h> breaks the judge's precompiled header (GCC then finds no header in its folder):
  // it is included already, so his own one becomes an empty line and his line numbers stay
  const body = code.replace(/^[ \t]*#[ \t]*include[ \t]*<bits\/stdc\+\+\.h>.*$/gm, '');
  return ['#include <bits/stdc++.h>', 'using namespace std;', '#line 1 "gym-lib.cpp"', LIB, '#line 1 "main.cpp"', body, '#line 1 "gym-main.cpp"', ...main, ''].join('\n');
}

// ---- the same in Java ------------------------------------------------------

/** What LeetCode imports for him. All on his line 1, so his line numbers stay; the judge takes it out of javac's messages. */
export const LC_JAVA_IMPORTS = ['java.io', 'java.math', 'java.util', 'java.util.concurrent', 'java.util.function', 'java.util.regex', 'java.util.stream'].map((p) => `import ${p}.*; `).join('');
/** Between his code and the generated class Main: the judge writes what follows to a file of its own, so an error, a stack
 *  trace or a breakpoint in Main.java is always on his own line. */
export const LC_JAVA_DRIVER = '\n// ---- GymMain.java ----\n';

/** `public class Solution` may only stand in Solution.java: blanked, so the columns stay. */
const javaBody = (code: string) =>
  (code.startsWith(LC_JAVA_IMPORTS) ? '' : LC_JAVA_IMPORTS) + code.replace(/^([ \t]*)public(?=\s+(?:final\s+)?class\s+Solution\b)/m, '$1      ');

/** The Java that reads one value of LeetCode's type `t` from the reader `r`. */
function javaRead(t: string, r: string): string {
  const list = /^list<(.+)>$/.exec(t);
  if (list) return `${r}.list(() -> ${javaRead(list[1], r)})`;
  if (!t.endsWith('[]')) return `${r}._${t}()`;
  const inner = t.slice(0, -2);
  return `(${javaType(t)}) ${r}.array(${javaType(inner).replace(/<.*>/, '')}.class, () -> ${javaRead(inner, r)})`;
}

const javaDriver = (fn: LcFn) => {
  const n = fn.params.length;
  const call = `new Solution().${fn.name}(${fn.params.map((_, i) => `p${i}`).join(', ')})`;
  const needs = `gym: the input needs ${n} line${n === 1 ? '' : 's'}, one per parameter (${fn.params.map((p) => p.name).join(', ')}); it has `;
  return String.raw`import java.io.*;
import java.lang.reflect.Array;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.function.Supplier;

@SuppressWarnings("unchecked")
class Main {
  static final class In {
    final String s;
    int i = 0;
    In(String text) { s = text; }
    void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
    void bad(String what) { System.err.println("gym: expected " + what + " at character " + (i + 1) + " of the input line: " + s); System.exit(3); }
    boolean lit(String w) { ws(); if (!s.startsWith(w, i)) return false; i += w.length(); return true; }
    String number() { ws(); int j = i; while (i < s.length() && (Character.isDigit(s.charAt(i)) || "+-.eE".indexOf(s.charAt(i)) >= 0)) i++; if (j == i) bad("a number"); return s.substring(j, i); }
    int _integer() { return (int) Long.parseLong(number()); }
    long _long() { return Long.parseLong(number()); }
    double _double() { return Double.parseDouble(number()); }
    boolean _boolean() { if (lit("true")) return true; if (!lit("false")) bad("true or false"); return false; }
    String _string() {
      if (!lit("\"")) bad("a string in double quotes");
      StringBuilder x = new StringBuilder();
      for (; i < s.length() && s.charAt(i) != '"'; i++) {
        char c = s.charAt(i);
        if (c == '\\' && i + 1 < s.length()) { c = s.charAt(++i); c = c == 'n' ? '\n' : c == 't' ? '\t' : c; }
        x.append(c);
      }
      if (!lit("\"")) bad("the closing quote");
      return x.toString();
    }
    char _character() { String t = _string(); if (t.length() != 1) bad("one character"); return t.charAt(0); }
    <T> List<T> list(Supplier<T> read) {
      List<T> v = new ArrayList<>();
      if (!lit("[")) bad("[");
      if (lit("]")) return v;
      do v.add(read.get()); while (lit(","));
      if (!lit("]")) bad("]");
      return v;
    }
    Object array(Class<?> of, Supplier<?> read) {
      List<?> v = list(read);
      Object a = Array.newInstance(of, v.size());
      for (int k = 0; k < v.size(); k++) Array.set(a, k, v.get(k));
      return a;
    }
  }
  static void put(StringBuilder b, Object x) {
    if (x instanceof String || x instanceof Character) {
      b.append('"');
      for (char c : x.toString().toCharArray()) { if (c == '"' || c == '\\') b.append('\\'); b.append(c); }
      b.append('"');
    } else if (x instanceof Double) b.append(String.format(Locale.ROOT, "%.5f", x));
    else if (x instanceof Iterable) {
      b.append('[');
      String sep = "";
      for (Object y : (Iterable<?>) x) { b.append(sep); put(b, y); sep = ","; }
      b.append(']');
    } else if (x != null && x.getClass().isArray()) {
      b.append('[');
      for (int k = 0; k < Array.getLength(x); k++) { if (k > 0) b.append(','); put(b, Array.get(x, k)); }
      b.append(']');
    } else b.append(x);
  }
  public static void main(String[] args) throws Exception {
    List<String> in = new ArrayList<>();
    BufferedReader lines = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    for (String l; (l = lines.readLine()) != null; ) if (!l.trim().isEmpty()) in.add(l);
` + [
    `    if (in.size() < ${n}) { System.err.println(${JSON.stringify(needs)} + in.size()); System.exit(3); }`,
    ...fn.params.map((p, i) => `    In r${i} = new In(in.get(${i})); ${javaType(p.type)} p${i} = ${javaRead(p.type, `r${i}`)};`),
    ...(fn.return.type === 'void' ? [`    ${call};`, `    Object out = p${fn.output!.paramindex};`] : [`    Object out = ${call};`]),
    '    StringBuilder b = new StringBuilder("\\n\\036LCANSWER\\036\\n");', // LC_MARK: his prints go anywhere, the answer follows it
    '    put(b, out);',
    '    System.out.flush();',
    '    OutputStream to = new FileOutputStream(FileDescriptor.out); // not System.out: his code may have replaced it',
    '    to.write(b.append(\'\\n\').toString().getBytes(StandardCharsets.UTF_8));',
    '    System.exit(0); // a thread pool he left open must not hold the answer back',
    '  }',
    '}',
    '',
  ].join('\n');
};

export const LC_MARK = '\n\x1eLCANSWER\x1e\n';

/** A driver run's stdout -> the answer (after the last marker) and his prints (before it, plus stderr). No marker: no answer. */
export function splitAnswer(stdout: string, stderr: string): { answer: string | null; prints: string } {
  const at = stdout.lastIndexOf(LC_MARK);
  const before = at < 0 ? stdout : stdout.slice(0, at);
  const join = before && stderr && !before.endsWith('\n') ? '\n' : ''; // "21" then a crash message: two lines, not "21***"
  return { answer: at < 0 ? null : stdout.slice(at + LC_MARK.length), prints: before + join + stderr };
}

/**
 * His code as sent to LeetCode: his prints switched off, so debug `cout` lines never slow or break LeetCode's judging.
 * `if (true) {} else std::cout` keeps if/else pairing (`if (a) cout << x; else y;`). The headers come first so the
 * macros never touch their declarations; #undef at the end because LeetCode appends its own main() after his code.
 */
export function lcWrap(code: string, lang: Lang = 'cpp'): string {
  // Java has no macros: his System.out and System.err become a stream that drops everything. GymOut is as long as System,
  // so the columns in an error stay right.
  if (lang === 'java') return `${javaBody(code.replace(/(?<![\w.])System(\s*\.\s*(?:out|err)\b)/g, 'GymOut$1'))}
class GymOut { static final java.io.PrintStream out = new java.io.PrintStream(java.io.OutputStream.nullOutputStream()), err = out; }
`;
  return [
    '#include <bits/stdc++.h>', 'using namespace std;',
    '#define cout if (true) {} else std::cout', '#define cerr if (true) {} else std::cerr', '#define printf(...) ((void)0)',
    '#line 1', code.replace(/\bstd\s*::\s*(cout|cerr|printf)\b/g, '$1'),
    '#undef cout', '#undef cerr', '#undef printf', '',
  ].join('\n');
}

/** The compiler's text for a LeetCode program. GCC quotes source lines from the file on disk, which holds the hidden
 *  main() as well, so a quote would show the wrong line: they are dropped (the message and his line number stay). */
export const lcCompileText = (stderr: string, lang: Lang = 'cpp') =>
  lang === 'java' ? unwrapJava(stderr) : stderr.split('\n').filter((l) => !/^\s*\d*\s*\|/.test(l)).join('\n');
/** An error text about what lcWrap sent, with his own words back in it. */
const unwrapJava = (text: string) => text.replaceAll(LC_JAVA_IMPORTS, '').replace(/\bGymOut(?=\s*\.)/g, 'System');

// ---- comparing like LeetCode -----------------------------------------------

const json = (s: string): unknown => {
  try {
    return JSON.parse(s.trim());
  } catch {
    return undefined;
  }
};
function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-5;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return a === b;
}
const sorted = (x: unknown) => (Array.isArray(x) ? [...x].sort((p, q) => (JSON.stringify(p) < JSON.stringify(q) ? -1 : 1)) : x);

/** LeetCode's answer check: JSON deep-equal, numbers within 1e-5, top-level order ignored when the statement says "any order". */
export function lcMatch(expected: string, got: string, anyOrder = false): boolean {
  const a = json(expected), b = json(got);
  if (a !== undefined && b !== undefined) return anyOrder ? same(sorted(a), sorted(b)) : same(a, b);
  return expected.replace(/\s+/g, '') === got.replace(/\s+/g, '');
}

// ---- import ----------------------------------------------------------------

export interface LcQuestion {
  questionId: string; questionFrontendId: string; title: string; titleSlug: string; difficulty: string; content: string | null;
  isPaidOnly: boolean; topicTags: { slug: string }[]; codeSnippets: { langSlug: string; code: string }[] | null;
  metaData: string; exampleTestcaseList: string[];
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const text = (html: string) => decode(html.replace(/<sup>(.*?)<\/sup>/g, '^$1').replace(/<[^>]+>/g, '')).replace(/[ \t]+\n/g, '\n').trim();

/** LeetCode's statement HTML -> the gym's problem.md (description, follow-up, constraints, explanations) and the examples' outputs. */
export function shapeStatement(content: string) {
  // three shapes seen: <strong class="example">Example 1:</strong> with <pre> or example-block divs, and plain <strong>Example 1:</strong>
  const ex1 = content.search(/<strong[^>]*>\s*Example 1:/);
  if (ex1 < 0) fail('the statement has no "Example 1" in the shape the importer knows');
  const desc = content.slice(0, content.lastIndexOf('<p', ex1)).replace(/(<p>&nbsp;<\/p>\s*)+$/, '').trim();
  const cAt = content.search(/<strong>Constraints:<\/strong>/);
  const exHtml = cAt < 0 ? content.slice(ex1) : content.slice(ex1, content.lastIndexOf('<p', cAt));
  const examples = exHtml.split(/<strong[^>]*>\s*Example \d+:\s*<\/strong>/).slice(1).map((chunk) => {
    const m = /Input:\s*([\s\S]*?)\s*Output:\s*([\s\S]*?)(?:\s*Explanation:\s*([\s\S]*))?$/.exec(text(chunk));
    if (!m) fail('an example is not in the shape the importer knows: ' + text(chunk).slice(0, 80));
    return { output: m![2].trim(), explanation: (m![3] ?? '').trim() };
  });
  let constraints: string[] = [];
  let rest = '';
  if (cAt >= 0) {
    const after = content.slice(cAt);
    const ul = /<ul>([\s\S]*?)<\/ul>/.exec(after);
    constraints = ul ? [...ul[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => text(x[1])) : [];
    rest = (ul ? after.slice(ul.index + ul[0].length) : '').replace(/<p>&nbsp;<\/p>/g, '').trim();
  }
  const md = [desc, '', rest, '', '## Constraints', '', ...constraints.map((c) => `- ${c}`), ''];
  const expl = examples.map((e, i) => (e.explanation ? `**Example ${i + 1}:** ${e.explanation}` : '')).filter(Boolean);
  if (expl.length) md.push('## Explanation', '', expl.join('\n\n'), '');
  return { markdown: md.join('\n'), outputs: examples.map((e) => e.output), anyOrder: /any order/i.test(text(content)) };
}

// LeetCode's topic tags -> the gym's fixed topics (`gym tags`); the rest are dropped.
const TAGS: Record<string, string> = {
  array: 'arrays', string: 'strings', math: 'math-basics', sorting: 'sorting', recursion: 'recursion', 'hash-table': 'hashing',
  counting: 'hashing', 'two-pointers': 'two-pointers', 'sliding-window': 'sliding-window', 'prefix-sum': 'prefix-sums',
  'binary-search': 'binary-search', greedy: 'greedy', 'bit-manipulation': 'bit-manipulation', backtracking: 'backtracking',
  stack: 'stack', queue: 'queue-deque', 'linked-list': 'linked-list', 'heap-priority-queue': 'heap', tree: 'trees',
  'binary-tree': 'trees', 'binary-search-tree': 'bst', trie: 'tries', graph: 'graph-traversal', 'breadth-first-search': 'graph-traversal',
  'depth-first-search': 'graph-traversal', 'shortest-path': 'shortest-paths', 'union-find': 'dsu', 'dynamic-programming': 'dp-1d',
};
const LEVEL: Record<string, number> = { Easy: 2, Medium: 3, Hard: 5 };

/** Writes (or refreshes in place: same slug, same id) a LeetCode question as a gym problem. His workspace code is kept. */
export function writeLeetCodeProblem(q: LcQuestion, opts: { why?: string; topic?: string } = {}) {
  if (q.isPaidOnly) fail(`LeetCode ${q.questionFrontendId} "${q.title}" is a premium problem: the gym imports free problems only`);
  const snippetOf = (lang: Lang) => q.codeSnippets?.find((c) => c.langSlug === lang)?.code;
  const snippet = snippetOf('cpp');
  if (!q.content || !snippet) fail(`LeetCode ${q.questionFrontendId} has no C++ version`);
  const fn = JSON.parse(q.metaData) as LcFn;
  const s = shapeStatement(q.content!);
  const n = Math.min(s.outputs.length, q.exampleTestcaseList.length);
  if (!n) fail(`LeetCode ${q.questionFrontendId}: no examples found`);

  const known = allTopics(loadTaxonomy());
  if (opts.topic && !known.includes(opts.topic)) fail(`unknown topic "${opts.topic}". Run \`gym tags\` for the list.`);
  const old = listProblems().find((m) => m.source?.slug === q.titleSlug);
  const mapped = q.topicTags.map((t) => TAGS[t.slug]).filter((t) => t && known.includes(t));
  const topics = [...new Set([...(opts.topic ? [opts.topic] : old?.topics ?? []), ...mapped])];
  if (!topics.length) fail(`none of LeetCode's tags for this problem is a gym topic: pass --topic (see \`gym tags\`)`);

  let id = old?.id;
  if (!id) {
    fs.mkdirSync(P.problems(), { recursive: true });
    const ids = fs.readdirSync(P.problems()).filter((x) => PROBLEM_ID.test(x));
    id = `p${String(Math.max(0, ...ids.map((x) => Number(x.slice(1, 5)))) + 1).padStart(4, '0')}-${q.titleSlug}`;
    if (!PROBLEM_ID.test(id)) fail(`cannot make a problem id from the slug "${q.titleSlug}"`);
  }
  const dir = P.problem(id);
  const limits = loadConfig().limits;
  const source: Source = {
    platform: 'leetcode', num: q.questionFrontendId, slug: q.titleSlug, difficulty: q.difficulty,
    url: `https://leetcode.com/problems/${q.titleSlug}/`, questionId: q.questionId, fn, anyOrder: s.anyOrder,
  };
  const meta: Meta = {
    id, title: q.title, topics, level: LEVEL[q.difficulty] ?? 3,
    timeLimitMs: old?.timeLimitMs ?? limits.timeLimitMs, memoryLimitMb: old?.memoryLimitMb ?? limits.memoryLimitMb,
    checker: 'leetcode', targets: [], why: opts.why?.trim() || old?.why || `LeetCode ${q.questionFrontendId}`,
    createdAt: old?.createdAt ?? isoLocal(), status: 'ready', source,
  };
  const tests = path.join(dir, 'tests');
  fs.mkdirSync(tests, { recursive: true });
  for (const f of fs.readdirSync(tests)) if (/^sample-\d+\.(in|out)$/.test(f)) fs.rmSync(path.join(tests, f)); // a refresh may have fewer examples
  for (let i = 0; i < n; i++) {
    fs.writeFileSync(path.join(tests, `sample-${i + 1}.in`), q.exampleTestcaseList[i].trim() + '\n');
    fs.writeFileSync(path.join(tests, `sample-${i + 1}.out`), s.outputs[i] + '\n');
  }
  fs.writeFileSync(path.join(dir, 'problem.md'), s.markdown);
  for (const lang of ['cpp', 'java'] as const) if (snippetOf(lang)) fs.writeFileSync(starterFile(id, lang), snippetOf(lang) + '\n');
  writeJson(path.join(dir, 'meta.json'), meta); // last: the problem shows up only once its files are there
  return { id, refreshed: !!old, unsupported: unsupported(meta) };
}

// ---- talking to leetcode.com -----------------------------------------------

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const noSync = () => {
  if (process.env.GYM_NO_SYNC === '1') fail('LeetCode calls are switched off here (GYM_NO_SYNC=1).');
};

const TODO: Record<SiteError['kind'], string> = {
  offline: 'Check the internet connection, then try again.',
  maintenance: 'It is not your code or this app. Try again when leetcode.com opens in your browser.',
  down: 'It is not your code or this app. Try again when leetcode.com opens in your browser.',
  busy: 'Wait a minute, then try again.',
  blocked: 'Open leetcode.com in your browser, see that it loads and that you are signed in there, then try again.',
  refused: 'If it stays like this, the gym may need an update.',
};

let loginFrom = ''; // the browser the last login came from

/** What he reads when LeetCode did not do its part. The first line says what is wrong and whose side it is on (the console's
 *  band shows it alone), the second what to do. `signedIn`: the call carried his login. */
export function lcTrouble(e: unknown, signedIn = false): LcError {
  if (!(e instanceof SiteError)) return new LcError(`LeetCode: ${why(e, 'leetcode')}`);
  // an ended login gets 499 with a "403 Forbidden" page (seen 2026-12-16)
  if (signedIn && e.kind === 'refused' && [401, 403, 499].includes(e.status)) return new LcError(`LeetCode: your login has ended\nSign in to leetcode.com again in ${browserName(loginFrom)}, then try again. The gym reads your login from there.`, loginFrom);
  return new LcError(`LeetCode: ${why(e, 'leetcode')}\n${TODO[e.kind]}`, signedIn && e.kind === 'blocked' ? loginFrom : undefined);
}

const ask = (method: string, url: string, headers: Record<string, string>, body?: unknown) => {
  noSync();
  return getJson(url, { method, headers: { 'user-agent': UA, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }, 30);
};
const http = (...a: Parameters<typeof ask>) => ask(...a).catch((e) => { throw lcTrouble(e, 'cookie' in a[2]); });

/** GraphQL answers 200 even when LeetCode's own servers fail behind it: that is not "no such problem". */
export function gqlData(j: any) {
  const said = j?.errors?.[0]?.message;
  if (!j?.data || (said && Object.values(j.data).every((v) => v == null))) throw lcTrouble(new SiteError(said ? `trouble on its side (${said})` : 'an empty answer', 'down'));
  return j.data;
}
const gql = async (query: string, variables: Record<string, unknown>) =>
  gqlData(await http('POST', 'https://leetcode.com/graphql', { referer: 'https://leetcode.com/problemset/' }, { query, variables }));

/** slug, number or problem URL -> slug. A number is looked up with LeetCode's public problem search. */
export async function resolveSlug(ref: string): Promise<string> {
  const url = /leetcode\.com\/problems\/([a-z0-9-]+)/.exec(ref);
  if (url) return url[1];
  if (/^\d+$/.test(ref)) {
    const list = await gql('query q($f:QuestionListFilterInput){questionList(categorySlug:"",limit:50,skip:0,filters:$f){data{questionFrontendId titleSlug}}}', { f: { searchKeywords: ref } });
    const hit = list?.questionList?.data?.find((x: { questionFrontendId: string }) => x.questionFrontendId === ref);
    return hit ? hit.titleSlug : fail(`LeetCode has no problem number ${ref}`);
  }
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(ref)) return ref;
  return fail(`"${ref}" is not a LeetCode problem: give its slug (two-sum), number (1) or link`);
}

export async function importLeetCode(ref: string, opts: { why?: string; topic?: string } = {}) {
  const slug = await resolveSlug(ref.trim());
  const d = await gql('query q($s:String!){question(titleSlug:$s){questionId questionFrontendId title titleSlug difficulty content isPaidOnly topicTags{slug} codeSnippets{langSlug code} metaData exampleTestcaseList}}', { s: slug });
  if (!d?.question) fail(`LeetCode has no problem "${slug}"`);
  return writeLeetCodeProblem(d.question, opts);
}

/** Why there is no login, in his words; `seen`: the browsers found on this computer. */
export function loginError(code: string, seen: string[]): LcError {
  const names = seen.map(browserName), found = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  switch (code) {
    case 'no-browser': return new LcError(`LeetCode: no browser the gym can read was found\nSign in to leetcode.com in ${BROWSERS.slice(0, 4).map((b) => b.name).join(', ')} or another one built on them, then try again.`, '');
    case 'signed-out': return new LcError(`LeetCode: you are not signed in\nLooked in ${found}. Sign in to leetcode.com in one of them, then try again.`, seen.length === 1 ? seen[0] : '');
    case 'keyring-locked': return new LcError(`LeetCode: the desktop keyring is locked\nThe login in ${found} cannot be read until you unlock it. Then try again.`);
    case 'no-module': return new LcError('LeetCode: python3 lacks a module needed to read the login\nsudo apt install python3-cryptography python3-secretstorage');
    case 'keychain': return new LcError(`LeetCode: macOS did not give out the key of ${found}\nTry again and enter your Mac password when macOS asks about "Safe Storage": Allow asks again next time; Always Allow stops asking, for any program that asks the same way.`);
    default: return new LcError(`LeetCode: the login could not be read${found ? `\nLooked in ${found}. Sign in to leetcode.com again there, then try again.` : ''}`, seen[0] ?? '');
  }
}

async function readLogin(...args: string[]) {
  noSync();
  let stdout: string;
  try {
    // macOS asks for the Mac password before it gives out the browser's key (once, with Always Allow): time to type it
    ({ stdout } = await promisify(execFile)('python3', ['-I', path.join(APP_DIR, 'server', 'lc-cookies.py'), ...args], { timeout: process.platform === 'darwin' ? 120000 : 20000 }));
  } catch (e: any) {
    const [code, seen = ''] = String(e?.stderr ?? '').split('\n'); // a code word and browser ids, never a cookie
    throw loginError(code.trim(), seen.split(' ').filter(Boolean));
  }
  return JSON.parse(stdout) as { LEETCODE_SESSION: string; csrftoken: string; browser: string };
}

/** His two LeetCode cookies, read from his browser now. Kept in memory for one request; never stored, logged or printed. */
async function login() {
  const c = await readLogin();
  loginFrom = c.browser;
  return c;
}

/** Is there a login, and in which browser? Reads no cookie value and asks LeetCode nothing. */
export const loginStatus = () => readLogin('--check').then(({ browser }) => ({ browser, name: browserName(browser) }), (e: LcError) => ({ error: e.message, signIn: e.signIn }));

// ---- no submissions to a live contest ---------------------------------------

const contestSlugs = new Map<string, string[]>(); // a contest's problem slugs, once read
async function readContestProblems(contest: string): Promise<string[]> {
  const info = await http('GET', `https://leetcode.com/contest/api/info/${contest}/`, { referer: `https://leetcode.com/contest/${contest}/` });
  if (!Array.isArray(info?.questions)) fail('no problem list');
  return info.questions.map((q: { title_slug?: string }) => String(q.title_slug));
}

/**
 * The live LeetCode contest that has this problem, else null. The gym never sends code for a contest problem while its
 * contest runs, Run's custom input included (lcSubmit refuses every problem then). Fails closed: a live contest whose problem list cannot
 * be read blocks every LeetCode problem until it ends.
 */
export async function liveContestOf(slug: string, now = Date.now(), contests: Contest[] = loadContests().list,
  problemsOf: (contest: string) => Promise<string[]> = readContestProblems): Promise<string | null> {
  for (const c of contests) {
    if (c.platform !== 'leetcode' || Date.parse(c.start) > now || endsAt(c) <= now) continue;
    let slugs = contestSlugs.get(c.id);
    if (!slugs) {
      try {
        slugs = await problemsOf(c.id);
        contestSlugs.set(c.id, slugs);
      } catch {
        return c.name; // unreadable: treat it as this problem's contest
      }
    }
    if (slugs.includes(slug)) return c.name;
  }
  return null;
}

/** Sends `path` with his login, then polls LeetCode's check endpoint until the verdict is in. */
async function judgeOnLeetCode(source: Source, lang: Lang, endpoint: 'interpret_solution' | 'submit', body: Record<string, unknown>) {
  if (!source.questionId) fail('This problem was imported before LeetCode Run existed: run `gym add-leetcode ' + source.slug + '` again.');
  const contest = await liveContestOf(source.slug);
  if (contest) fail(`${contest} is live and this may be one of its problems: the gym sends no code to LeetCode for it until the contest ends. Submit it on leetcode.com yourself.`);
  const c = await login();
  const h = {
    cookie: `LEETCODE_SESSION=${c.LEETCODE_SESSION}; csrftoken=${c.csrftoken}`, 'x-csrftoken': c.csrftoken,
    referer: `https://leetcode.com/problems/${source.slug}/`, origin: 'https://leetcode.com',
  };
  const start = await http('POST', `https://leetcode.com/problems/${source.slug}/${endpoint}/`, h, { lang, question_id: source.questionId, ...body });
  const id = start?.interpret_id ?? start?.submission_id;
  if (!id) fail(`LeetCode: it did not take the code${start?.error ? ` ("${String(start.error).slice(0, 200)}")` : ''}\nTry again in a minute.`);
  const r = await waitForVerdict(() => ask('GET', `https://leetcode.com/submissions/detail/${id}/check/`, h));
  return { ...r, id: String(id) };
}

/** Asks for the verdict once a second, for 90 seconds. One failed answer is no verdict, so it asks on; five in a row end it. */
export async function waitForVerdict(check: () => Promise<any>, pause = 1000): Promise<any> {
  let failed = 0, last = 'none in 90 seconds';
  for (let i = 0; i < 90 && failed < 5; i++) {
    await new Promise((ok) => setTimeout(ok, pause));
    try {
      const r = await check();
      if (r?.state === 'SUCCESS') return r;
      failed = 0;
    } catch (e) {
      failed++;
      last = why(e, 'leetcode');
    }
  }
  return fail(`LeetCode: no verdict came (${last})\nIt did take your code: look at your submissions on leetcode.com before you send it again.`);
}

/** LeetCode's Run on one custom input: its own expected answer, and what his code printed there. */
export async function lcRun(source: Source, code: string, input: string, lang: Lang = 'cpp') {
  const r = await judgeOnLeetCode(source, lang, 'interpret_solution', { typed_code: lcWrap(code, lang), data_input: input.trim() });
  return {
    expected: (r.expected_code_answer ?? []).filter((x: string) => x !== '').join('\n'),
    got: (r.code_answer ?? []).filter((x: string) => x !== '').join('\n'),
    status: String(r.status_msg ?? ''),
    error: unwrapJava(String(r.full_compile_error || r.compile_error || r.full_runtime_error || r.runtime_error || '')),
  };
}

export interface LcVerdict {
  verdict: 'AC' | 'WA' | 'TLE' | 'RE' | 'CE';
  detail?: string; // what LeetCode called it when the gym's verdict is coarser (memory / output limit)
  id: string; status: string; passed: number; total: number;
  runtime?: string; runtimePercentile?: number; memory?: string; memoryPercentile?: number;
  input?: string; expected?: string; output?: string; stdout?: string; error?: string;
}

/** LeetCode's Submit. Status codes from its check endpoint: 10 AC, 11 WA, 12 MLE, 13 OLE, 14 TLE, 15 RE, 20 CE. */
export async function lcSubmit(source: Source, code: string, lang: Lang = 'cpp'): Promise<LcVerdict> {
  // his call (2026-12-14): during a contest, code sent from outside LeetCode's editor can be flagged as a violation
  const live = liveContest('leetcode');
  if (live) fail(`Submit to LeetCode is off while "${live.name}" runs (until ${new Date(endsAt(live)).toTimeString().slice(0, 5)}): during a contest, code sent from outside LeetCode's editor can be flagged. Submit after it ends, or on leetcode.com.`);
  const r = await judgeOnLeetCode(source, lang, 'submit', { typed_code: lcWrap(code, lang) });
  const map: Record<number, [LcVerdict['verdict'], string?]> = { 10: ['AC'], 11: ['WA'], 12: ['RE', 'memory limit exceeded'], 13: ['RE', 'output limit exceeded'], 14: ['TLE'], 15: ['RE'], 20: ['CE'] };
  const v = map[r.status_code];
  if (!v) fail(`LeetCode: it could not judge the code ("${r.status_msg ?? 'unknown'}")\nTry Submit again.`);
  const num = (x: unknown) => (typeof x === 'number' ? Math.round(x * 100) / 100 : undefined);
  const str = (x: unknown) => (typeof x === 'string' && x !== '' ? x : undefined);
  return {
    verdict: v[0], detail: v[1], id: r.id, status: String(r.status_msg), passed: Number(r.total_correct) || 0, total: Number(r.total_testcases) || 0,
    runtime: str(r.status_runtime), runtimePercentile: num(r.runtime_percentile), memory: str(r.status_memory), memoryPercentile: num(r.memory_percentile),
    input: str(r.last_testcase), expected: str(r.expected_output), output: str(r.code_output), stdout: str(r.std_output),
    error: str(unwrapJava(String(r.full_compile_error || r.compile_error || r.full_runtime_error || r.runtime_error || ''))),
  };
}
