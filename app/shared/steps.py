# Runs inside gdb (shared/steps.ts starts it): plays his program once and writes down every line of main.cpp it passes,
# with the variables in sight, one JSON record a line in trace.jsonl. Only what the program really did: nothing is guessed.
#
#   {"t":"in","id":3,"up":1,"fn":"fact","a":["n"]}                                                        a call begins, with its arguments' names
#   {"t":"at","id":3,"l":7,"v":[["n",4,{"k":"int","v":"3"}],...],"g":[...],"out":12}                       about to run line 7
#   {"t":"ret","id":3,"v":{...}|null}                                                                     that call gave back v
#   {"t":"end","why":"exit"|"signal"|"steps"|"time", ...}
#
# It stops at the first address of each stretch of one line (a for line is passed again for its i++), never inside the
# standard library. A value has a kind `k`; a container shows at most ITEMS items and says its real size in `n`.
import json
import os
import time

import gdb

STEPS = int(os.environ.get('GYM_STEPS', '500'))
SECONDS = float(os.environ.get('GYM_STEPS_SECONDS', '10'))
ITEMS = 40  # of one container
DEPTH = 3  # a vector of vectors of vectors
HIS = 'main.cpp'

out = open('trace.jsonl', 'w')
last = {}


def once(seen):
    """A value that is still what was written last under its name stays out (0): a big table would fill the file with
    every line. steps.ts puts it back."""
    got = []
    for name, line, v in seen:
        text = json.dumps(v)
        got.append([name, line, 0 if last.get((name, line)) == text else v])
        last[(name, line)] = text
    return got


def say(record):
    out.write(json.dumps(record) + '\n')


for setting in ('pagination off', 'confirm off', 'print address off', 'breakpoint always-inserted on', 'print inferior-events off'):
    gdb.execute('set ' + setting, to_string=True)


def is_his(frame):
    sal = frame.find_sal()
    return bool(sal.symtab) and os.path.basename(sal.symtab.filename) == HIS


# ---- values ------------------------------------------------------------------

INTS = (gdb.TYPE_CODE_INT, gdb.TYPE_CODE_ENUM)


def scalar(v, t):
    if t.code == gdb.TYPE_CODE_BOOL:
        return {'k': 'bool', 'v': '1' if int(v) else '0'}
    if t.code == gdb.TYPE_CODE_CHAR or (t.code == gdb.TYPE_CODE_INT and t.sizeof == 1):
        return {'k': 'char', 'v': str(int(v))}
    if t.code in INTS:
        return {'k': 'int', 'v': str(int(v))}
    if t.code == gdb.TYPE_CODE_FLT:
        return {'k': 'dbl', 'v': '%.6g' % float(v)}
    return None


def items(kind, values, size, depth):
    """`values` yields gdb values; `size` is how many there really are."""
    got = []
    for v in values:
        if len(got) == ITEMS:
            break
        got.append(encode(v, depth + 1))
    return {'k': kind, 'n': size, 'v': got}


def children(v):
    return gdb.default_visualizer(v).children()


def pairs_of(v):
    """A map's printer yields key, value, key, value."""
    it = iter(children(v))
    for _, key in it:
        yield key, next(it)[1]


def text(v):
    """A std::string, read from its own fields."""
    n = int(v['_M_string_length'])
    if not 0 <= n <= 10_000_000:
        return None
    raw = gdb.selected_inferior().read_memory(int(v['_M_dataplus']['_M_p']), min(n, 400)).tobytes() if n else b''
    return {'k': 'str', 'n': n, 'v': raw.decode('latin-1')}


def vector(v, kind, depth):
    start, finish = v['_M_impl']['_M_start'], v['_M_impl']['_M_finish']
    if start.type.strip_typedefs().code != gdb.TYPE_CODE_PTR:  # vector<bool> keeps bits
        size = (int(finish['_M_p']) - int(start['_M_p'])) * 8 + int(finish['_M_offset'])
        if not 0 <= size <= 100_000_000:
            return None
        return items(kind, (c for _, c in children(v)), size, depth)
    wide = start.type.strip_typedefs().target().sizeof
    size = (int(finish) - int(start)) // wide
    if not 0 <= size <= 100_000_000:
        return None  # not built yet: whatever the memory held before
    return items(kind, ((start + i).dereference() for i in range(min(size, ITEMS))), size, depth)


def encode(v, depth=0):
    """His value as JSON, or None for one that cannot be shown (a stream, a lambda, memory that is not set up yet)."""
    try:
        t = v.type.strip_typedefs()
        if t.code in (gdb.TYPE_CODE_REF, gdb.TYPE_CODE_RVALUE_REF):
            v = v.referenced_value()
            t = v.type.strip_typedefs()
        s = scalar(v, t)
        if s:
            return s
        if t.code == gdb.TYPE_CODE_PTR:
            if int(v) == 0:
                return {'k': 'ptr', 'v': None}
            to = t.target().strip_typedefs()
            if to.code == gdb.TYPE_CODE_STRUCT and depth < DEPTH:
                return {'k': 'ptr', 'v': encode(v.dereference(), depth + 1)}
            return {'k': 'ptr', 'v': scalar(v.dereference(), to)}
        if depth > DEPTH:
            return None
        if t.code == gdb.TYPE_CODE_ARRAY:
            low, high = t.range()
            return items('arr', (v[i] for i in range(low, min(high, low + ITEMS) + 1)), high - low + 1, depth)
        if t.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
            return None
        name = (t.name or '').replace('__cxx11::', '').replace('std::', '', 1) if (t.name or '').startswith('std::') else None
        if name is None:
            if (t.name or '').startswith('__gnu_cxx::__normal_iterator'):
                return {'k': 'it', 'at': int(v['_M_current'])}
            if '{lambda' in (t.name or '') or '<lambda' in (t.name or ''):
                return None
            fields = [(f.name, encode(v[f], depth + 1)) for f in t.fields() if f.name and not f.is_base_class and not hasattr(f, 'enumval') and hasattr(f, 'bitpos')]
            return {'k': 'obj', 'v': [[n, x] for n, x in fields[:12] if x]}
        kind = name.split('<', 1)[0]
        if kind in ('basic_string', 'string'):
            return text(v)
        if kind == 'vector':
            return vector(v, 'arr', depth)
        if kind == 'array':
            return encode(v['_M_elems'], depth)
        if kind == 'pair':
            return {'k': 'pair', 'v': [encode(v['first'], depth + 1), encode(v['second'], depth + 1)]}
        if kind in ('stack', 'queue', 'priority_queue'):
            inner = encode(v['c'], depth)
            return inner and {**inner, 'k': {'stack': 'stack', 'queue': 'queue', 'priority_queue': 'heap'}[kind]}
        if kind in ('deque', 'list', 'forward_list'):
            all_ = [c for _, c in zip(range(ITEMS + 1), (c for _, c in children(v)))]
            size = len(all_)
            if size > ITEMS and kind == 'deque':
                a, b = v['_M_impl']['_M_start'], v['_M_impl']['_M_finish']
                per = 512 // a['_M_cur'].type.strip_typedefs().target().sizeof or 1
                size = (int(b['_M_node'] - a['_M_node']) - 1) * per + int(b['_M_cur'] - b['_M_first']) + int(a['_M_last'] - a['_M_cur'])
            return items('arr', all_, size, depth)
        if kind in ('map', 'multimap', 'unordered_map', 'unordered_multimap', 'set', 'multiset', 'unordered_set', 'unordered_multiset'):
            size = int(v['_M_h']['_M_element_count'] if kind.startswith('unordered') else v['_M_t']['_M_impl']['_M_node_count'])
            if not 0 <= size <= 100_000_000:
                return None
            if 'map' in kind:
                got = []
                for key, val in pairs_of(v) if size else ():
                    if len(got) == ITEMS:
                        break
                    got.append([encode(key, depth + 1), encode(val, depth + 1)])
                return {'k': 'map', 'n': size, 'v': got}
            return items('set', (c for _, c in children(v)) if size else (), size, depth)
        if kind == 'tuple':
            return items('pair', (c for _, c in children(v)), 0, depth)
        if kind == 'bitset':
            return None
        return None
    except (gdb.error, gdb.MemoryError, RuntimeError, OverflowError, StopIteration, TypeError, AttributeError, ValueError):
        return None


# ---- where it stops ----------------------------------------------------------

class Returned(gdb.FinishBreakpoint):
    """Notes what a call gave back, and lets the program go on."""

    def __init__(self, frame, ident):
        super().__init__(frame, internal=True)
        self.silent = True
        self.ident = ident

    def stop(self):
        calls.remove(self.ident)
        v = self.return_value
        say({'t': 'ret', 'id': self.ident, 'v': None if v is None else encode(v)})
        return False

    def out_of_scope(self):  # an exception went through it
        if self.ident in calls:
            calls.remove(self.ident)


calls = []  # his calls that are running now, outermost first (their ids)
places = {}  # a stop's address -> its line


def place_stops(symtab):
    """The first address of every stretch of one line; not a function's entry, where its arguments are not in place yet."""
    before = None
    for e in sorted(symtab.linetable(), key=lambda e: e.pc):
        line, pc = e.line, e.pc
        if line and line != before:
            block = gdb.block_for_pc(pc)
            while block and not block.function and block.superblock:
                block = block.superblock
            if block and block.function and block.start != pc:
                gdb.Breakpoint('*%d' % pc, internal=True).silent = True
                places[pc] = line
        before = line


def his_frames(frame):
    """How deep in his own code this is, or None when the standard library called it (a comparator inside sort)."""
    depth, f, between = 0, frame, False
    while f:
        if f.is_valid() and is_his(f):
            if between:
                return None
            depth += 1
        elif f.name() != 'main' and not f.older():
            break
        else:
            between = f.name() != 'main' and f.older() is not None and any_his(f.older())
        f = f.older()
    return depth


def any_his(f):
    while f:
        if is_his(f):
            return True
        f = f.older()
    return False


def in_sight(frame, line):
    """The variables declared before `line` in the blocks around it, outermost first: [name, its line, value]."""
    got, names = [], set()
    block = frame.block()
    while block and not (block.is_global or block.is_static):
        here = []
        for s in block:
            if (s.is_variable or s.is_argument) and s.name not in names and (s.is_argument or s.line <= line) and not s.name.startswith('__') and s.name != 'this':
                names.add(s.name)
                v = encode(s.value(frame))
                if v:
                    here.append([s.name, s.line, v])
        got = here + got
        if block.function:
            break
        block = block.superblock
    return got


def body_of(frame):
    """The function's outermost block: it holds the arguments."""
    block = frame.block()
    while not block.function and block.superblock:
        block = block.superblock
    return block


def members(frame):
    """What the object a method works on holds: a LeetCode class keeps its answer there. In place of a line: 0, or -1 for a
    plain number or array, which holds whatever was in memory until he sets it."""
    try:
        me = frame.read_var('this').dereference()
        return [[f.name, 0 if f.type.strip_typedefs().code == gdb.TYPE_CODE_STRUCT else -1, v] for f in me.type.strip_typedefs().fields()
                if f.name and not f.is_base_class and hasattr(f, 'bitpos') for v in [encode(me[f])] if v]
    except (gdb.error, ValueError, RuntimeError):  # not in a method
        return []


globals_ = []


def find_globals(symtab):
    for block in (symtab.static_block(), symtab.global_block()):
        for s in block:
            if s.is_variable and s.symtab and os.path.basename(s.symtab.filename) == HIS and not s.name.startswith('_') and 'gym_' not in s.name and s.line:
                globals_.append(s)


def printed():
    try:
        return os.stat('out.txt').st_size
    except OSError:
        return 0


def crash(event):
    """Where in his code it died, and the index that was out of range when the library noticed one."""
    rec = {'t': 'end', 'why': 'signal', 'signal': event}
    f, inner = gdb.newest_frame(), None
    while f and not is_his(f):
        if f.name() and ('operator[]' in f.name() or '::at' in f.name()):
            inner = f
        f = f.older()
    if f:
        rec['l'] = f.find_sal().line
        if inner:
            try:
                rec['index'] = str(int(inner.read_var('__n')))
            except (gdb.error, ValueError):
                pass
    return rec


signalled = []
ended = []
gdb.events.stop.connect(lambda e: signalled.append(e.stop_signal) if isinstance(e, gdb.SignalEvent) else None)
gdb.events.exited.connect(lambda e: ended.append(getattr(e, 'exit_code', None)))

began = time.time()
gdb.execute('tbreak main', to_string=True)
gdb.execute('run < in.txt > out.txt 2> err.txt', to_string=True)
symtab = gdb.decode_line(HIS + ':1')[1][0].symtab
place_stops(symtab)
find_globals(symtab)

count = 0
ids = 0
end = None
while not end:
    frame = gdb.newest_frame() if gdb.selected_inferior().pid else None
    if frame and frame.pc() in places and not signalled:
        depth = his_frames(frame)
        if depth is not None:
            line = places[frame.pc()]
            if depth > len(calls):
                ids += 1
                calls.append(ids)
                fn = frame.function()
                say({'t': 'in', 'id': ids, 'up': calls[-2] if len(calls) > 1 else 0, 'fn': fn.name.split('(')[0].split('::')[-1],
                     'a': [s.name for s in body_of(frame) if s.is_argument and s.name != 'this']})
                if frame.older() and frame.name() != 'main':
                    try:
                        Returned(frame, ids)
                    except (ValueError, gdb.error):
                        pass
            say({
                't': 'at', 'id': calls[-1], 'l': line, 'v': once(in_sight(frame, line)), 'g': once([[s.name, 0, v] for s in globals_ for v in [encode(s.value())] if v] + members(frame)), 'out': printed(),
            })
            count += 1
    if count >= STEPS:
        end = {'t': 'end', 'why': 'steps'}
    elif time.time() - began > SECONDS:
        end = {'t': 'end', 'why': 'time'}
    else:
        try:
            gdb.execute('continue', to_string=True)
        except gdb.error as e:
            if not ended and not signalled:
                end = {'t': 'end', 'why': 'signal', 'signal': str(e)}
        if signalled:
            end = crash(signalled[0])
        elif ended:
            end = {'t': 'end', 'why': 'exit', 'code': ended[0]}
say(end)
out.close()
gdb.execute('kill', to_string=True) if gdb.selected_inferior().pid else None
gdb.execute('quit')
