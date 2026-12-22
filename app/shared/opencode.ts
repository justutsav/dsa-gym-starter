// OpenCode as the coach (owner, 2026-12-19: "since it gives free tokens and things users might even use that"). The dock runs
// server/opencode.ts, which answers each message with one `opencode run`, all in one OpenCode session. This file holds what
// such a run may do, the free models it asks, and the record of the conversation, which the chat view reads.
// Measured on OpenCode 2.6.6 (2026-12-22).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GYM_DIR, P, localDay } from './store';

/** OpenCode's free models whose makers do not train on what he writes (opencode.ai/docs/zen, read 2026-12-22), in the order they
 *  are asked. Its other free ones may: read that page before adding one. */
export const FREE_MODELS: readonly { id: string; name: string }[] = [
  { id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash' },
  { id: 'opencode/hy4-flash-free', name: 'Hy4 Flash' },
  { id: 'opencode/muse-ember-1.1-free', name: 'Muse Ember 1.1' },
  { id: 'opencode/subq-savant-1.4-free', name: 'SubQ Savant 1.4' },
];
export const modelName = (id: string) => FREE_MODELS.find((m) => m.id === id)?.name ?? id;
/** A model as OpenCode names them: "<provider>/<model>", the model with slashes of its own on some providers. */
export const OPENCODE_MODEL = /^[a-z0-9][\w.-]*(\/[\w.:~@-]+)+$/i;

const rule = (effect: 'allow' | 'deny', action: string, ...resources: string[]) => (resources.length ? resources : ['*']).map((resource) => ({ action, resource, effect }));
/** The last rule that fits decides. `opencode run --auto` asks nobody, so what is not allowed here does not happen: the edits of the
 *  gym's .claude/settings.json, and of the shell only `gym` and `graphify` (a second command behind ; && | or in $() is refused as
 *  well; a redirect is not, hence its own rule). */
export const PERMISSIONS = [
  ...rule('deny', '*'),
  ...['read', 'glob', 'grep', 'skill'].flatMap((a) => rule('allow', a)),
  ...rule('allow', 'edit', 'problems/*', 'learnings.md', 'student.md', 'notes/*', 'advice/*', 'visuals/*'),
  ...rule('allow', 'shell', 'gym', 'gym *', 'bin/gym *', './bin/gym *', 'graphify *'),
  ...rule('deny', 'shell', '*>*/*'),
  ...rule('deny', 'external_directory'),
];

/** The gym's own rules and skills only: not his ~/.config/opencode and ~/.claude, which are for his other work, and not the gym's
 *  AGENTS.md, which tells an agent without hooks to run them itself. */
export const openCodeEnv = (): Record<string, string> => ({
  OPENCODE_CONFIG_DIR: P.data('opencode'),
  OPENCODE_DISABLE_CLAUDE_CODE: '1',
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  OPENCODE_CONFIG_CONTENT: JSON.stringify({
    share: 'disabled',
    instructions: ['CLAUDE.md', 'student.md', 'OPENCODE.md'].map((f) => path.join(GYM_DIR, f)),
    skills: [path.join(GYM_DIR, '.claude', 'skills')],
    permissions: PERMISSIONS,
  }),
});

// ---- the record: one JSON object a line, for the chat view (openCodeReader in shared/transcript.ts) ----

export const recordFile = () => P.data('opencode', 'chat.jsonl');
/** One line more: { t: 'you' | 'step' | 'said' | 'end' | 'note', ... }. */
export function record(o: { t: string; [k: string]: unknown }): void {
  fs.appendFileSync(recordFile(), `${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`);
}
/** A new conversation: an empty record, whose first line names its OpenCode session (`run -s` makes one of that name). */
export function newRecord(): void {
  fs.mkdirSync(path.dirname(recordFile()), { recursive: true });
  fs.writeFileSync(recordFile(), '');
  record({ t: 'session', id: `ses_gym${crypto.randomBytes(10).toString('hex')}` });
}
/** The session of the conversation on record, or null. */
export function recordSession(): string | null {
  try {
    const id = JSON.parse(fs.readFileSync(recordFile(), 'utf8').split('\n', 1)[0]).id;
    return typeof id === 'string' && /^ses_\w+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
/** Has a model answered in it yet? Until then OpenCode's session may not even exist. */
export function recordAnswered(): boolean {
  try {
    return /"t":"(said|step)"/.test(fs.readFileSync(recordFile(), 'utf8'));
  } catch {
    return false;
  }
}
/** Is there a conversation of today to go on with? (Claude Code's: chatFromToday in server/coach.ts.) */
export const recordFromToday = (today: string = localDay(new Date())): boolean => !!recordSession() && localDay(fs.statSync(recordFile()).mtime) === today;
