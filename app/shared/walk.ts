// What his program did, line by line, in words and values: shared/steps.ts records a real run (steps.py, inside gdb) and
// this turns the record into steps the Visuals tab draws. Nothing here guesses: a sentence is said only when the record
// or an expression worked out from recorded values shows it; otherwise the step shows the line and the values alone.

/** A value as steps.py writes it. `n`: how many items there really are (at most 40 are kept). */
export type Val =
  | { k: 'int' | 'dbl' | 'char' | 'bool'; v: string }
  | { k: 'str'; n: number; v: string }
  | { k: 'arr' | 'stack' | 'queue' | 'heap' | 'set' | 'pair'; n: number; v: (Val | null)[] }
  | { k: 'map'; n: number; v: [Val | null, Val | null][] }
  | { k: 'obj'; v: [string, Val][] }
  | { k: 'ptr'; v: Val | null }
  | { k: 'it'; at: number };
export type Seen = [name: string, line: number, value: Val];
export type Rec =
  | { t: 'in'; id: number; up: number; fn: string; a: string[] }
  | { t: 'at'; id: number; l: number; v: Seen[]; g: Seen[]; out: number }
  | { t: 'ret'; id: number; v: Val | null }
  | { t: 'end'; why: 'exit' | 'signal' | 'steps' | 'time'; code?: number | null; signal?: string; l?: number; index?: string };

export interface WalkVar { name: string; v: Val; changed: boolean; was?: string; unset?: boolean; at?: Record<string, number>; read?: number[]; cells?: [number, number][] }
export interface WalkCall { name: string; depth: number; ret?: string; open: boolean; now?: boolean } // now: the one this step is in, also while it gives back its value
export interface WalkStep { line: number; say: string; tone?: 'yes' | 'no' | 'bad'; vars: WalkVar[]; calls: WalkCall[]; out: number }
export interface Walk { steps: WalkStep[]; main: number[]; stopped?: 'steps' | 'time' }

const ROOM = 12; // an array up to this long is always shown whole
/** Most of a big array is never touched (int memo[1001][1001]). Every step keeps as much of it as the whole run used: the
 *  picture stays small and does not change its size. `n` still says how many there are. */
function trim(steps: WalkStep[]) {
  type List = Extract<Val, { v: (Val | null)[] }>;
  const big = steps.flatMap((s) => s.vars.filter((x): x is WalkVar & { v: List } => x.v.k === 'arr' && x.v.n > ROOM));
  const used = (cells: (Val | null)[]) => { const end = key(cells.at(-1)); let i = cells.length; while (i && key(cells[i - 1]) === end) i--; return i; };
  const need = new Map<string, [number, number]>(), seen = new Map<List, [number, number]>(), cut = new Map<List, List>();
  for (const x of big) {
    if (!seen.has(x.v)) seen.set(x.v, [used(x.v.v), Math.max(0, ...x.v.v.map((r) => (r?.k === 'arr' ? used(r.v) : 0)))]);
    const [rows, cols] = seen.get(x.v)!, n = need.get(x.name) ?? [0, 0];
    const at = [...Object.values(x.at ?? {}), ...(x.read ?? []), ...(x.cells ?? []).map(([r]) => r)], across = (x.cells ?? []).map(([, c]) => c);
    need.set(x.name, [Math.max(n[0], rows + 1, ...at.map((i) => i + 1)), Math.max(n[1], cols + 1, ...across.map((i) => i + 1))]);
  }
  for (const x of big) {
    const [rows, cols] = need.get(x.name)!, short = (v: List, n: number) => v.v.slice(0, v.n > ROOM ? n : v.n);
    if (!cut.has(x.v)) cut.set(x.v, { ...x.v, v: short(x.v, rows).map((r) => (r?.k === 'arr' ? { ...r, v: short(r, cols) } : r)) });
    x.v = cut.get(x.v)!;
  }
}

// ---- values in words ---------------------------------------------------------

const quoted = (c: string) => (c === '\n' ? "'\\n'" : c === '\0' ? "'\\0'" : `'${c}'`);
/** A value the way he would write it. */
export function show(v: Val | null | undefined, deep = 0): string {
  if (!v) return '?';
  switch (v.k) {
    case 'int': return v.v === '2147483647' ? 'INT_MAX' : v.v === '-2147483648' ? 'INT_MIN' : v.v;
    case 'dbl': return v.v;
    case 'bool': return v.v === '1' ? 'true' : 'false';
    case 'char': return quoted(String.fromCharCode(Number(v.v) & 255));
    case 'str': return `"${v.v}${v.n > v.v.length ? '…' : ''}"`;
    case 'ptr': return v.v ? `→ ${show(v.v, deep + 1)}` : 'null';
    case 'it': return 'a position';
    case 'pair': return `(${v.v.map((x) => show(x, deep + 1)).join(', ')})`;
    case 'obj': return `{${v.v.map(([n, x]) => `${n}: ${show(x, deep + 1)}`).join(', ')}}`;
    case 'map': return `{${v.v.slice(0, 6).map(([a, b]) => `${show(a, deep + 1)}: ${show(b, deep + 1)}`).join(', ')}${v.n > 6 ? ', …' : ''}}`;
    default: return `[${v.v.slice(0, 12).map((x) => show(x, deep + 1)).join(', ')}${v.n > 12 ? ', …' : ''}]`;
  }
}
const key = (v: Val | null | undefined) => JSON.stringify(v);
const key2 = (r: { v: Seen[]; g: Seen[] }) => JSON.stringify([r.v, r.g]);
const isList = (v: Val): v is Extract<Val, { n: number; v: (Val | null)[] }> => ['arr', 'stack', 'queue', 'heap', 'set'].includes(v.k);

/** The one value that every cell of an array or a table holds. */
const fill = (v: Val | null | undefined): Val | null => (v?.k !== 'arr' ? v ?? null : new Set(v.v.map(key)).size === 1 ? fill(v.v[0]) : null);
/** What happened to one variable, in a few words. */
function change(name: string, a: Val | undefined, b: Val): string {
  const all = b.k === 'arr' && b.n > 3 ? fill(b) : null;
  if (all && (!a || key(fill(a)) !== key(all))) return `Every cell of ${name} is ${show(all)}`;
  if (!a) return isList(b) || b.k === 'map' ? (b.n ? `${name} is ${show(b)}` : `${name} starts empty`) : `${name} starts at ${show(b)}`;
  if (b.k === 'map' && a.k === 'map') {
    const old = new Map(a.v.map(([k, v]) => [key(k), v]));
    const diff = b.v.filter(([k, v]) => key(old.get(key(k))) !== key(v));
    if (diff.length === 1) return `${name}[${show(diff[0][0])}] ${old.has(key(diff[0][0])) ? 'becomes' : 'is new:'} ${show(diff[0][1])}`;
    if (b.n < a.n) return `${name} loses ${a.n - b.n === 1 ? 'an entry' : `${a.n - b.n} entries`}`;
  } else if (isList(b) && isList(a)) {
    const x = a.v.map(key), y = b.v.map(key);
    if (b.k === 'set') {
      const more = b.v.filter((v) => !x.includes(key(v)));
      if (b.n === a.n + 1 && more.length === 1) return `${show(more[0])} goes into ${name}`;
      if (b.n === a.n - 1) return `${name} loses ${show(a.v.find((v) => !y.includes(key(v))))}`;
    } else if (b.k === 'heap') {
      if (b.n === a.n + 1) return `${name} gets one more, its top is ${show(b.v[0])}`;
      if (b.n === a.n - 1) return `${name} gives away its top, ${show(a.v[0])}`;
    } else if (b.n === a.n + 1 && b.n <= b.v.length && x.every((k, i) => k === y[i])) {
      return b.k === 'stack' ? `${show(b.v[b.n - 1])} goes on top of ${name}` : `${show(b.v[b.n - 1])} joins the end of ${name}`;
    } else if (b.n === a.n - 1 && a.n <= a.v.length && y.every((k, i) => k === x[i])) {
      return b.k === 'stack' ? `${show(a.v[a.n - 1])} leaves the top of ${name}` : `${show(a.v[a.n - 1])} leaves the end of ${name}`;
    } else if (b.n === a.n - 1 && y.every((k, i) => k === x[i + 1])) {
      return `${show(a.v[0])} leaves the front of ${name}`;
    } else if (a.n === b.n) {
      const at = y.flatMap((k, i) => (k !== x[i] ? [i] : []));
      if (at.length === 1) {
        const p = a.v[at[0]], q = b.v[at[0]];
        if (p && q && isList(p) && isList(q)) return change(`${name}[${at[0]}]`, p, q);
        return `${name}[${at[0]}] becomes ${show(q)}`;
      }
      if (at.length && [...x].sort().join() === [...y].sort().join()) return at.length === 2 ? `${name}[${at[0]}] and ${name}[${at[1]}] swap` : `${name} is put in order: ${show(b)}`;
    }
  }
  if (b.k === 'str' && a.k === 'str' && b.n === a.n + 1 && b.v.startsWith(a.v)) return `${name} grows to ${show(b)}`;
  return `${name} becomes ${show(b)}`;
}

// ---- a condition, worked out ---------------------------------------------------

type Num = { n: number; s: string }; // its value, and how it reads with the values filled in
class Unknown extends Error {}
/**
 * Works out a C++ condition from recorded values: numbers, variables, a[i], s.size(), + - * / %, comparisons, && || !.
 * Anything else (a call, a cast, a value past 2^31, a size that would go below zero) throws, and the step then says nothing.
 */
export function work(expr: string, get: (name: string) => Val | undefined): Num {
  expr = expr.replace(/\(\s*(?:int|long long|long)\s*\)(?=\s*[A-Za-z_]\w*\s*[.[]|\s*[A-Za-z_]\w*\s*(?:$|[-+*<>=!&|)]))/g, ''); // a cast to a whole number, on one name
  const toks = expr.match(/\d+\.\d+|\d+(?:LL|ll|L|l|u|U)?\b|[A-Za-z_]\w*|'(?:\\.|[^'])'|&&|\|\||[<>=!]=|<<|>>|[-+*/%<>!()[\].&|^~?:,=]/g) ?? [];
  if (toks.join('') !== expr.replace(/\s+/g, '')) throw new Unknown();
  let i = 0;
  const eat = (t: string) => { if (toks[i] !== t) throw new Unknown(); i++; };
  const num = (n: number, s: string): Num => { if (!Number.isFinite(n) || Math.abs(n) > 2147483648) throw new Unknown(); return { n, s }; };
  const scalar = (v: Val | null | undefined): Num => {
    if (!v || !['int', 'dbl', 'bool', 'char'].includes(v.k)) throw new Unknown();
    return num(Number((v as { v: string }).v), show(v));
  };
  const atom = (): Num => {
    const t = toks[i++];
    if (t === '(') { const x = or(); eat(')'); return { n: x.n, s: `(${x.s})` }; }
    if (t === '!') { const x = atom(); return { n: x.n ? 0 : 1, s: `!${x.s}` }; }
    if (t === '-') { const x = atom(); return num(-x.n, `-${x.s}`); }
    if (/^\d/.test(t ?? '')) return num(parseFloat(t), t.replace(/[a-zA-Z]+$/, ''));
    if (/^'.'$/.test(t ?? '')) return num(t.charCodeAt(1), t);
    if (t === 'true' || t === 'false') return num(t === 'true' ? 1 : 0, t);
    if (t === 'INT_MAX') return num(2147483647, t);
    if (t === 'INT_MIN') return num(-2147483648, t);
    if (!/^[A-Za-z_]/.test(t ?? '')) throw new Unknown();
    let v: Val | null | undefined = get(t), name = t;
    for (;;) {
      if (toks[i] === '[') {
        i++;
        const at = or();
        eat(']');
        const k = Math.trunc(at.n);
        if (!v || k < 0) throw new Unknown();
        if (v.k === 'str') v = k < v.v.length ? { k: 'char', v: String(v.v.charCodeAt(k)) } : undefined;
        else if (v.k === 'arr') v = v.v[k];
        else throw new Unknown(); // a map's [] may add the key
        name += '[]';
      } else if (toks[i] === '.' && ['size', 'length', 'empty'].includes(toks[i + 1]) && toks[i + 2] === '(' && toks[i + 3] === ')') {
        if (!v || !('n' in v)) throw new Unknown();
        const empty = toks[i + 1] === 'empty';
        i += 4;
        // an unsigned size: what is taken from it may wrap round, so a minus after it is left alone
        if (!empty && toks[i] === '-') throw new Unknown();
        return empty ? num(v.n ? 0 : 1, v.n ? 'false' : 'true') : num(v.n, String(v.n));
      } else if (toks[i] === '.' && /^\w+$/.test(toks[i + 1] ?? '') && toks[i + 2] !== '(') {
        const f: string = toks[i + 1];
        i += 2;
        v = v?.k === 'pair' ? v.v[f === 'first' ? 0 : 1] : v?.k === 'obj' ? v.v.find(([n]) => n === f)?.[1] : undefined;
      } else break;
    }
    if (toks[i] === '(') throw new Unknown();
    return scalar(v);
  };
  const level = (next: () => Num, ops: Record<string, (a: number, b: number, s: [string, string]) => number>) => () => {
    let a = next();
    while (toks[i] in ops) {
      const op = toks[i++], b = next();
      a = num(ops[op](a.n, b.n, [a.s, b.s]), `${a.s} ${op} ${b.s}`);
    }
    return a;
  };
  const whole = (a: number, b: number) => { if (!b) throw new Unknown(); return Number.isInteger(a) && Number.isInteger(b) ? Math.trunc(a / b) : a / b; };
  const mul = level(atom, { '*': (a, b) => a * b, '/': whole, '%': (a, b) => { if (!b) throw new Unknown(); return a % b; } });
  const add = level(mul, { '+': (a, b) => a + b, '-': (a, b) => a - b });
  const cmp = level(add, { '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b) });
  const eq = level(cmp, { '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b) });
  const bit = level(eq, { '&': (a, b) => a & b });
  // && and || stop early, as C++ does: what stands after may not be readable (arr[i] with i past the end)
  const early = (next: () => Num, op: string, stops: (n: number) => boolean) => () => {
    let a = next();
    while (toks[i] === op) {
      i++;
      if (stops(a.n)) { // skip the rest of this && or || chain
        for (let d = 0; i < toks.length; i++) {
          if (toks[i] === '(' || toks[i] === '[') d++;
          else if (toks[i] === ')' || toks[i] === ']') { if (!d) break; d--; } else if (!d && op === '&&' && toks[i] === '||') break;
        }
        return { n: a.n ? 1 : 0, s: a.s };
      }
      const b = next();
      a = { n: b.n ? 1 : 0, s: `${a.s} ${op} ${b.s}` };
    }
    return a;
  };
  const and = early(bit, '&&', (n) => !n);
  const or: () => Num = early(and, '||', (n) => !!n);
  const x = or();
  if (i !== toks.length) throw new Unknown();
  return x;
}

// ---- his code ------------------------------------------------------------------

/** The text between the bracket that opens at or after `from` and its match. */
function inside(s: string, from: number): string | null {
  const a = s.indexOf('(', from);
  if (a < 0) return null;
  let d = 0;
  for (let i = a; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')' && !--d) return s.slice(a + 1, i);
  }
  return null;
}
const clean = (l: string) => l.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/\/\/.*$/, ''); // no comments, no text inside quotes
const READS = /\bcin\s*>>|\bscanf\s*\(|\bgetline\s*\(/;

/** The lines that only take in the input: reads, and loops with nothing but reads in them. */
export function inputLines(code: string[]): Set<number> {
  const out = new Set<number>();
  code.forEach((l, i) => { if (READS.test(clean(l)) && !/^\s*(while|if)\b/.test(l)) out.add(i + 1); });
  for (let pass = 0; pass < 3; pass++) code.forEach((raw, i) => { // a loop round a loop of reads
    const l = clean(raw);
    if (!/^\s*for\s*\(/.test(l) || out.has(i + 1)) return;
    const rest = l.slice(l.indexOf(inside(l, 0) ?? '') + (inside(l, 0)?.length ?? 0) + 1);
    let d = (rest.match(/\{/g) ?? []).length, j = i + 1;
    const body: number[] = [];
    if (!d && !/\S/.test(rest)) body.push(++j); // no braces: the next line is the body
    else for (; d > 0 && j < code.length; j++) {
      const c = clean(code[j]);
      d += (c.match(/\{/g) ?? []).length - (c.match(/\}/g) ?? []).length;
      if (/[^\s{};]/.test(c)) body.push(j + 1);
    }
    if (body.length && body.every((n) => out.has(n) || /^\s*(int|long long|string|char|double|auto|vector<.*>)\s+[\w\s,]+;\s*$/.test(clean(code[n - 1]))) && body.some((n) => out.has(n))) {
      out.add(i + 1);
      body.forEach((n) => out.add(n));
    }
  });
  return out;
}

// ---- the record -> steps -------------------------------------------------------

const SCALAR = new Set(['int', 'dbl', 'char', 'bool', 'ptr']);
export function tell(source: string, recs: Rec[], output: string): Walk {
  const code = source.split('\n'), line = (n: number) => clean(code[n - 1] ?? '');
  const reads = inputLines(code);
  const calls = new Map<number, { fn: string; up: number; name: string; ret?: string; depth: number; declared: Set<string>; given: Set<string>; last?: Extract<Rec, { t: 'at' }>; owed?: Extract<Rec, { t: 'at' }>; kids: number[]; onLine: number[] }>(); // owed: a line whose effect shows only at the next record; onLine: the calls that line has made
  const steps: WalkStep[] = [];
  const open: number[] = [];
  let shown = new Map<string, string>(); // name -> value as the last step left it
  let seenIn = 0; // the call the last step was in
  let globals: Seen[] = [];
  // a number or array of his class (line -1) holds whatever was in memory: out of sight until he gives it a value
  const raw = new Map<string, string>();
  const begins = (n: string) => code.some((l) => new RegExp(`^\\s*(?:(?:int|long|double|float|char|bool|unsigned|size_t)\\b\\s*)+[^;()]*\\b${n}\\b[^,;()]*[={]`).test(clean(l)));
  recs = recs.map((r) => (r.t !== 'at' ? r : { ...r, g: r.g.filter(([n, l, v]) => {
    if (l !== -1) return true;
    if (!raw.has(n)) raw.set(n, begins(n) ? '' : key(v));
    if (raw.get(n) !== key(v)) raw.set(n, '');
    return raw.get(n) === '';
  }) }));

  /** The variables that exist and hold something he gave them, at this record. */
  const values = (r: Extract<Rec, { t: 'at' }>) => {
    const c = calls.get(r.id)!;
    const here = new Set(r.v.map(([n, l]) => `${n}@${l}`));
    for (const d of c.declared) if (!here.has(d)) { c.declared.delete(d); c.given.delete(d); } // its block is over
    const order = [...r.v].sort((a, b) => a[1] - b[1]);
    return [...r.g.map((x) => ({ x, unset: false })), ...order.filter(([n, l]) => c.declared.has(`${n}@${l}`)).map((x) => ({ x, unset: !c.given.has(`${x[0]}@${x[1]}`) }))];
  };
  /** After line `l` ran: which variables now exist, and which got a value. */
  const ran = (r: Extract<Rec, { t: 'at' }>, next: Extract<Rec, { t: 'at' }>) => {
    const c = calls.get(r.id)!, text = line(r.l), old = new Map(r.v.map(([n, l, v]) => [`${n}@${l}`, key(v)]));
    for (const [n, l, v] of next.v) {
      const k = `${n}@${l}`;
      if (!c.declared.has(k)) {
        if (l > next.l || (l === next.l && l !== r.l)) continue; // its own line comes next
        c.declared.add(k);
        if (!SCALAR.has(v.k) || new RegExp(`\\b${n}\\s*(=|\\(|\\{|\\[|:)`).test(line(l))) c.given.add(k);
      }
      if (!c.given.has(k) && (old.get(k) !== undefined && old.get(k) !== key(v) || new RegExp(`(>>\\s*${n}\\b|\\b${n}\\s*=[^=])`).test(text))) c.given.add(k);
    }
  };
  const view = (r: Extract<Rec, { t: 'at' }>, l: number): WalkVar[] => {
    const all = values(r), ints = new Map(all.flatMap(({ x: [n, , v], unset }) => (v.k === 'int' && !unset ? [[n, Number(v.v)] as const] : [])));
    return all.filter(({ x: [, , v] }) => v.k !== 'it').map(({ x: [name, , v], unset }) => {
      const was = shown.get(name), now = key(v);
      const out: WalkVar = { name, v, changed: was !== now };
      if (was !== undefined && was !== now && SCALAR.has(v.k)) out.was = show(JSON.parse(was));
      if (unset) out.unset = true;
      if ((v.k === 'arr' || v.k === 'str') && ints.size) {
        const at: Record<string, number> = {}, read = new Set<number>();
        // every variable his code uses to point into this one stands under its cell
        code.forEach((raw, i) => {
          for (const m of clean(raw).matchAll(new RegExp(`\\b${name}\\s*\\[([^\\[\\]]*)\\]`, 'g'))) {
            for (const id of m[1].match(/[A-Za-z_]\w*/g) ?? []) { const k = ints.get(id); if (k !== undefined && k >= -1 && k <= v.n) at[id] = k; }
            if (i + 1 === l) try { const k = work(m[1], (n) => all.find(({ x }) => x[0] === n)?.x[2]).n; if (k >= 0 && k < v.n) read.add(k); } catch { /* not one it can work out */ }
          }
        });
        if (Object.keys(at).length) out.at = at;
        if (read.size) out.read = [...read];
        const cells = [...line(l).matchAll(new RegExp(`\\b${name}\\s*\\[([^\\[\\]]*)\\]\\s*\\[([^\\[\\]]*)\\]`, 'g'))].flatMap((m): [number, number][] => {
          const of = (e: string) => work(e, (n) => all.find(({ x }) => x[0] === n)?.x[2]).n;
          try { return [[of(m[1]), of(m[2])]]; } catch { return []; }
        });
        if (cells.length) out.cells = cells;
      }
      return out;
    });
  };
  const tree = (now?: number): WalkCall[] => { // the calls that are open, and what their finished children gave back
    const out: WalkCall[] = [];
    const add = (id: number) => {
      const c = calls.get(id)!, isOpen = open.includes(id);
      out.push({ name: c.name, depth: c.depth, ret: c.ret, open: isOpen, now: id === now || undefined });
      if (isOpen) c.kids.forEach(add);
    };
    if (open.length) add(open[0]);
    if (recs.filter((x) => x.t === 'in').length < 2) return []; // one function and nothing calls anything: no picture
    return out[0]?.name === 'main' ? out.slice(1).map((x) => ({ ...x, depth: x.depth - 1 })) : out;
  };
  const push = (l: number, say: string, r: Extract<Rec, { t: 'at' }> | undefined, out: number, tone?: WalkStep['tone'], now = open.at(-1)) => {
    const vars = r ? view(r, l) : [];
    if (r && seenIn !== r.id) for (const v of vars) { v.changed = false; delete v.was; } // another call's variables: nothing changed, they are different ones
    shown = new Map(vars.map((v) => [v.name, key(v.v)]));
    seenIn = r?.id ?? 0;
    steps.push({ line: l, say, tone, vars, calls: tree(now), out });
  };

  /** What a call gave back, with the sum worked out when its return line is one: "3 * 2 = 6". */
  const sum = (c: { last?: Extract<Rec, { t: 'at' }>; onLine: number[] }, v: Val): string => {
    const was = show(v);
    let e: string | undefined = c.last && /\breturn\b([^;]*);/.exec(line(c.last.l))?.[1]?.trim();
    if (!e || !c.last) return was;
    const get = (n: string) => c.last!.v.find(([m]) => m === n)?.[2] ?? c.last!.g.find(([m]) => m === n)?.[2];
    try {
      for (let k = 0; k < 4; k++) { // each call in it becomes what that call gave back
        const m: RegExpExecArray | null = /\b([A-Za-z_]\w*)\s*\(/.exec(e);
        if (!m) break;
        const args: string = inside(e, m.index)!;
        const name: string = `${m[1]}(${args.split(',').filter(Boolean).map((a) => work(a.trim(), get).n).join(', ')})`;
        const kid = c.onLine.map((id) => calls.get(id)!).find((x) => x.name === name);
        if (!kid?.ret || !/^-?\d+$/.test(kid.ret)) return was;
        e = `${e.slice(0, m.index)}${kid.ret.startsWith('-') ? `(${kid.ret})` : kid.ret}${e.slice(e.indexOf(args, m.index) + args.length + 1)}`;
      }
      const w = work(e, get);
      return String(w.n) === was && w.s !== was ? `${w.s} = ${was}` : was;
    } catch { return was; }
  };
  /** What line `o` stored once its calls came back, read from the next record of the same call: "memo[2] becomes 1". */
  const keeps = (o: Extract<Rec, { t: 'at' }>, r: Extract<Rec, { t: 'at' }>): string => {
    const text = line(o.l).trim(), m = /^(?:[\w:<>,\s]+[\s&*])?(\w+)\s*((?:\[[^\[\]]*\]\s*)*)[-+*\/%&|^]?=[^=]/.exec(text);
    if (!m || /^(if|for|while|else|return|cout)\b/.test(text)) return '';
    const of = (x: Extract<Rec, { t: 'at' }>) => (n: string) => x.v.filter(([k]) => k === n).at(-1)?.[2] ?? x.g.find(([k]) => k === n)?.[2];
    const v = of(r)(m[1]), old = of(o)(m[1]);
    if (!v || v.k === 'it') return '';
    const begins = new RegExp(`^[\\w:<>,\\s]+[\\s&*]${m[1]}\\s*=`).test(text);
    if (!m[2]) return begins ? change(m[1], undefined, v) : key(old) === key(v) ? `${m[1]} stays ${show(v)}` : change(m[1], old, v);
    try {
      const at = [...m[2].matchAll(/\[([^\[\]]*)\]/g)].map((x) => work(x[1], of(r)).n);
      const cell = (x?: Val | null) => at.reduce((y: Val | null | undefined, i) => (y?.k === 'arr' ? y.v[i] : undefined), x);
      const now = cell(v);
      return now ? `${m[1]}[${at.join('][')}] ${key(cell(old)) === key(now) ? 'stays' : 'becomes'} ${show(now)}` : '';
    } catch { return ''; }
  };
  /** The lines of the block an if or a loop on line `l` opens. */
  const block = (l: number): [number, number] => {
    let d = 0, opened = false;
    for (let n = l; n <= code.length; n++) {
      for (const ch of line(n)) { if (ch === '{') { d++; opened = true; } else if (ch === '}') d--; }
      if (opened && d <= 0) return [l + 1, n];
      if (!opened && n > l && line(n).trim()) return [n, n];
    }
    return [l + 1, l + 1];
  };

  let reading = 0; // the line of the input being read, 0 when not
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.t === 'in') {
      const up = calls.get(r.up);
      calls.set(r.id, { fn: r.fn, up: r.up, name: r.fn, depth: up ? up.depth + 1 : 0, declared: new Set(), given: new Set(), kids: [], onLine: [] });
      up?.kids.push(r.id);
      up?.onLine.push(r.id);
      open.push(r.id);
      const first = recs[i + 1];
      if (first?.t !== 'at') continue;
      const c = calls.get(r.id)!;
      const args = r.a.flatMap((a) => first.v.filter(([n]) => n === a).slice(0, 1));
      for (const [n, l] of args) { c.declared.add(`${n}@${l}`); c.given.add(`${n}@${l}`); }
      if (r.fn !== 'main') c.name = `${r.fn}(${args.map(([, , v]) => show(v)).join(', ')})`;
      continue;
    }
    if (r.t === 'ret') {
      const c = calls.get(r.id)!;
      c.ret = r.v ? show(r.v) : '';
      while (open.length && open[open.length - 1] !== r.id) open.pop();
      open.pop();
      const up = calls.get(c.up);
      if (up || c.fn !== 'main') { // in the frame that returns, on the line that did it
        const at = c.last ? { ...c.last, g: globals } : undefined;
        push(c.last?.l ?? 1, r.v ? `${c.name} gives back ${sum(c, r.v)}` : `${c.name} is done`, at, recs[i + 1]?.t === 'at' ? (recs[i + 1] as { out: number }).out : c.last?.out ?? 0, undefined, r.id);
      }
      continue;
    }
    if (r.t === 'end') break;
    const c = calls.get(r.id)!;
    globals = r.g;
    if (c.owed) {
      const o = c.owed, kept = keeps(o, r);
      ran(o, r);
      c.owed = undefined;
      if (kept) push(o.l, kept, r, r.out);
    }
    const brace = /^\s*\}/.test(line(r.l)) && !/\b(else|while)\b/.test(line(r.l));
    if (!brace || !c.last) { c.last = r; c.onLine = []; }
    if (brace && recs[i + 1]?.t === 'ret') continue;
    const next = recs[i + 1], text = line(r.l).trim();
    let after: Extract<Rec, { t: 'at' }> | undefined; // the next record of this same call
    for (let j = i + 1; j < recs.length && !after; j++) {
      const x = recs[j];
      if (x.t === 'at' && x.id === r.id) after = x;
      else if (x.t === 'ret' && x.id === r.id) break;
    }
    const before = new Map(values(r).map(({ x, unset }) => [x[0], { v: x[2], unset }]));
    const get = (n: string) => { const x = before.get(n); return x && !x.unset ? x.v : undefined; };
    const empty = [...before].find(([n, x]) => x.unset && new RegExp(`\\b${n}\\b`).test(text) && !new RegExp(`>>\\s*${n}\\b|\\b${n}\\s*=[^=]|&\\s*${n}\\b|\\b(int|long|char|double|bool|float)\\b[^;]*\\b${n}\\s*[,;]`).test(text));
    if (next?.t === 'in') c.owed = r;
    else if (after) ran(r, after);

    if (reads.has(r.l)) { // the whole reading of the input is one step
      const on = next?.t === 'at' && next.id === r.id && (reads.has(next.l) || (/^(vector|string|int|long|char|double)\b/.test(line(next.l).trim()) && recs[i + 2]?.t === 'at' && reads.has((recs[i + 2] as { l: number }).l)));
      if (on) { reading ||= r.l; continue; }
      const got = after ? values(after).filter(({ x, unset }) => !unset && !r.g.some(([n]) => n === x[0])).map(({ x }) => x).filter(([n, , v]) => !shown.has(n) || shown.get(n) !== key(v)) : [];
      push(r.l, got.length ? `Reads ${got.slice(0, 3).map(([n, , v]) => `${n} = ${show(v)}`).join(', ')}` : 'Reads the input', after ?? r, r.out);
      reading = 0;
      continue;
    }
    if (reading) continue; // a declaration between two reads

    if (empty) { push(r.l, `${empty[0]} never got a starting value: it holds whatever was in memory`, after ?? r, r.out, 'bad'); continue; }
    if (next?.t === 'in') {
      const first = recs[i + 2];
      const args = first?.t === 'at' ? next.a.flatMap((a) => first.v.filter(([n]) => n === a).slice(0, 1).map(([, , v]) => show(v))) : [];
      push(r.l, `Calls ${next.fn}(${args.join(', ')})`, r, r.out);
      continue;
    }
    if (/^(std::)?(ios(_base)?|cin|cout)(::|\.)(sync_with_stdio|tie)/.test(text)) continue;
    const said: string[] = [];
    let tone: WalkStep['tone'];
    // a condition: worked out with the values it was asked with
    const test = /^(?:\}?\s*else\s+)?if\b/.test(text) || /^while\b/.test(text) ? inside(text, 0)
      : /^for\b/.test(text) ? inside(text, 0)?.split(';')[1]?.trim() ?? null : null;
    if (test && !/\+\+|--|[^=<>!]=[^=]/.test(test)) {
      const state = /^for\b/.test(text) && after ? (n: string) => { const x = after!.v.find(([m]) => m === n) ?? after!.g.find(([m]) => m === n); return x?.[2]; } : get;
      try {
        const w = work(test, state);
        tone = w.n ? 'yes' : 'no';
        said.push(`${w.s}: ${w.n ? 'yes' : 'no'}`);
      } catch { // not one it can work out: where the program went next tells
        const over = /^for\b/.test(text) && after && (after.l < r.l || after.l > block(r.l)[1]);
        if (over) { said.push(`${test} is no longer true: the loop ends`); tone = 'no'; }
        else if (/^(\}?\s*else\s+)?if\b/.test(text) && after && after.l !== r.l) {
          const [a, b] = block(r.l), yes = after.l >= a && after.l <= b;
          if (!/;\s*\}?\s*$/.test(text)) { said.push(`${test}: ${yes ? 'yes' : 'no'}`); tone = yes ? 'yes' : 'no'; }
        }
      }
    } else if (/^for\b/.test(text) && after && (after.l < r.l || after.l > block(r.l)[1])) { said.push('Nothing left to go through: the loop ends'); tone = 'no'; }
    if (after) {
      const moved = values(after).flatMap(({ x: [n, , v], unset }) => {
        const old = before.get(n);
        return !unset && v.k !== 'it' && (old === undefined || old.unset || key(old.v) !== key(v)) ? [change(n, old && !old.unset ? old.v : undefined, v)] : [];
      });
      if (/^for\b/.test(text)) said.unshift(...moved); else said.push(...moved); // a for steps first, then asks
    }
    if (next?.t === 'at' && next.id === r.id && next.l === r.l && next.out === r.out && key2(next) === key2(r)) continue; // the same line, not run yet: gdb stops twice at a loop's first test
    const printed = next?.t === 'at' || next?.t === 'end' ? output.slice(r.out, next.t === 'at' ? next.out : undefined) : '';
    if (printed) said.push(printed.trim() ? `Prints ${printed.trim().length > 40 ? `${printed.trim().slice(0, 40)}…` : printed.trim()}` : 'Ends the line');
    const gone = !after && (next?.t === 'end' || !next);
    if (gone && /^(return\s+0\s*;|\})/.test(text)) { if (steps.length) continue; }
    if (!said.length && (brace || /^\s*return\b/.test(text) || (next?.t === 'at' && next.id === r.id && next.l === r.l))) continue; // a return says its value when the call ends
    if (!said.length) {
      const kept = /^(\w+)\s*(?:[-+*\/%&|^]|<<|>>)?=[^=]/.exec(text)?.[1], v = kept && get(kept);
      const same = /^(?:std::)?(?:memset|fill|sort|reverse)\s*\(\s*(\w+)/.exec(text)?.[1]; // the record shows it: nothing in it moved
      said.push(v ? `${kept} stays ${show(v)}` : same && get(same) ? `${same} was like that already` : /\.insert\s*\(/.test(text) ? 'It is in there already: nothing changes'
        : /^break\b/.test(text) ? 'Leaves the loop' : /^continue\b/.test(text) ? 'Skips to the next round' : '');
    }
    push(r.l, said.slice(0, 2).join('. '), after ?? r, next?.t === 'at' ? next.out : next?.t === 'end' ? output.length : r.out, tone);
  }

  const end = recs.at(-1);
  if (end?.t === 'end' && end.why === 'signal') {
    const last = steps.at(-1), at = end.l ?? last?.line ?? 1;
    const why = end.index !== undefined ? `It crashed here: index ${BigInt(end.index) > 2n ** 40n ? 'below 0' : end.index} does not exist`
      : /SEGV/.test(end.signal ?? '') ? 'It crashed here: it touched memory that is not yours (an index out of range, or a recursion with no end)'
        : /FPE/.test(end.signal ?? '') ? 'It crashed here: a division or % by zero' : `It crashed here (${end.signal})`;
    if (last && last.line === at) { last.say = why; last.tone = 'bad'; } else steps.push({ line: at, say: why, tone: 'bad', vars: last?.vars ?? [], calls: last?.calls ?? [], out: output.length });
  }
  trim(steps);
  const worked = steps.filter((s) => !reads.has(s.line) && !/^\s*(return\s+0\s*;|\}\s*;?\s*$|int main\b|ios\b|cin\.tie|(vector|string|map|set|unordered_\w+|stack|queue|priority_queue)\b[^=]*;\s*$)/.test(code[s.line - 1] ?? ''));
  return {
    steps, main: [...new Set(worked.map((s) => s.line))].sort((a, b) => a - b),
    ...(end?.t === 'end' && (end.why === 'steps' || end.why === 'time') ? { stopped: end.why } : {}),
  };
}
