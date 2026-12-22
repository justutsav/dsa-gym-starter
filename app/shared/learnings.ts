// gym/learnings.md is written by the coach and shown by the Learnings page. This is the one place
// that knows its shape, so the page never has to guess. Sections it does not know are passed through.
//
//   # Learnings — <name>
//   Last updated: YYYY-MM-DD
//   ## Next focus                 numbered list
//   ## Active mistakes            table: Tag | Seen | Last seen | What happened | The fix
//   ## Fixed                      table: Tag | Fixed on | The fix      (or "(none yet)")
//   ## Concepts so far            table: Concept | Status | Note       (older files: bullets "Name: note")
//   ## Going well                 bullets
//   ## How he wants to be taught  bullets
import { NoteNode, parseNotes } from './notes';

export const CONCEPT_STATUSES = ['introduced', 'explained', 'practised', 'solid'] as const;
export type ConceptStatus = (typeof CONCEPT_STATUSES)[number];

export interface Learnings {
  title: string;
  updated: string | null; // YYYY-MM-DD
  focus: string[];
  mistakes: { tag: string; seen: number | null; lastSeen: string; what: string; fix: string }[];
  fixed: { tag: string; fixedOn: string; fix: string }[];
  /** `status` is null when the file does not say (the older bullet form). */
  concepts: { name: string; status: ConceptStatus | null; note: string }[];
  goingWell: string[];
  teaching: string[];
  other: { title: string; markdown: string }[];
}

/** Cells of one table row. A `|` inside a code span is text, not a column break. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let code = false;
  for (const ch of line.trim().replace(/^\||\|$/g, '')) {
    if (ch === '`') code = !code;
    if (ch === '|' && !code) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  return [...out, cur.trim()];
}

/** Rows of the first markdown table in `body`, keyed by lower-cased header. */
function table(body: string): Record<string, string>[] {
  const lines = body.split('\n').filter((l) => l.trim().startsWith('|'));
  if (lines.length < 2 || !/^[\s|:-]+$/.test(lines[1])) return [];
  const head = cells(lines[0]).map((h) => h.toLowerCase());
  return lines.slice(2).map((l) => {
    const c = cells(l);
    return Object.fromEntries(head.map((h, i) => [h, c[i] ?? '']));
  });
}

/** Items of a bullet or numbered list; a wrapped line belongs to the item above it. */
function list(body: string): string[] {
  const items: string[] = [];
  for (const line of body.split('\n')) {
    const m = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (m) items.push(m[1].trim());
    else if (items.length && line.trim() && !line.trim().startsWith('|')) items[items.length - 1] += ' ' + line.trim();
  }
  return items;
}

const pick = (row: Record<string, string>, ...keys: string[]) => keys.map((k) => row[k]).find((v) => v !== undefined) ?? '';

export function parseLearnings(markdown: string): Learnings {
  const doc = parseNotes(markdown);
  const root: NoteNode | null = doc.children.length === 1 && doc.children[0].children.length ? doc.children[0] : null;
  const sections = root ? root.children : doc.children;
  const out: Learnings = {
    title: root?.title ?? 'Learnings',
    updated: /Last updated:\s*(\d{4}-\d{2}-\d{2})/i.exec(markdown)?.[1] ?? null,
    focus: [], mistakes: [], fixed: [], concepts: [], goingWell: [], teaching: [], other: [],
  };
  for (const s of sections) {
    const name = s.title.trim().toLowerCase();
    // a sub-heading inside a section is part of that section's text
    const body = [s.body, ...s.children.map((c) => `### ${c.title}\n\n${c.body}`)].filter(Boolean).join('\n\n');
    if (name.startsWith('next focus')) out.focus = list(body);
    else if (name.startsWith('active mistakes')) {
      out.mistakes = table(body).map((r) => {
        const seen = Number(pick(r, 'seen'));
        return { tag: pick(r, 'tag', 'mistake'), seen: Number.isFinite(seen) && pick(r, 'seen') !== '' ? seen : null, lastSeen: pick(r, 'last seen'), what: pick(r, 'what happened'), fix: pick(r, 'the fix', 'fix') };
      }).filter((m) => m.tag);
    } else if (name.startsWith('fixed')) {
      out.fixed = table(body).map((r) => ({ tag: pick(r, 'tag', 'mistake'), fixedOn: pick(r, 'fixed on', 'fixed'), fix: pick(r, 'the fix', 'fix') })).filter((m) => m.tag);
    } else if (name.startsWith('concepts')) {
      const rows = table(body);
      out.concepts = rows.length
        ? rows.map((r) => {
            const status = pick(r, 'status').toLowerCase() as ConceptStatus;
            return { name: pick(r, 'concept'), status: CONCEPT_STATUSES.includes(status) ? status : null, note: pick(r, 'note') };
          }).filter((c) => c.name)
        : list(body).map((item) => {
            const i = item.indexOf(':');
            return i > 0 && i <= 80 ? { name: item.slice(0, i).trim(), status: null, note: item.slice(i + 1).trim() } : { name: item, status: null, note: '' };
          });
    } else if (name.startsWith('going well')) out.goingWell = list(body);
    else if (name.startsWith('how ')) out.teaching = list(body);
    else out.other.push({ title: s.title, markdown: body });
  }
  return out;
}

/** What the coach is given of learnings.md when a conversation begins. The whole file is long (22,965 characters on 2026-12-20)
 *  and was sent again after each change, so its tables come as names with the line to open, and the outside problems not at all. */
export function learningsDigest(markdown: string): string {
  const out = ['[gym] learnings.md in short. Open a row with Read (offset: its line, limit: 1) when you need what happened, the fix or the note.'];
  let section = '';
  let rows = 0;
  markdown.split('\n').forEach((l, i) => {
    if (l.startsWith('## ')) {
      section = l.slice(3).trim().toLowerCase();
      rows = 0;
      out.push(section.startsWith('problems done') ? `${l} (from line ${i + 1}, not shown)` : l);
    } else if (!l.trim() || section.startsWith('problems done')) return;
    else if (l.trim().startsWith('|') && /^(active mistakes|concepts)/.test(section)) {
      if (++rows <= 2) return; // the table's head
      const c = cells(l);
      out.push(section.startsWith('active') ? `- ${c[0]}: seen ${c[1]}, last ${c[2]} (line ${i + 1})` : `- ${c[0]}: ${c[1]} (line ${i + 1})`);
    } else out.push(l);
  });
  return `${out.join('\n')}\n`;
}
