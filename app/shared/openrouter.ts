// The one API key he may paste: a Claude key (claudeKeyArgs below; his ask, 2026-12-20) or an OpenRouter key. Saving one
// replaces the other; without one, or with it switched off (config.json `keyOn`), the agents use their own login.
// An OpenRouter API key lets Claude Code and Codex in the dock run on OpenRouter (the owner, 2026-12-13: "the open router
// api key pasting so that they can even use open router for their bots ... handle the api key's very carefully").
// The key lives in a file of its own, readable by this user only, outside gym/ (a git repo the backups commit) and outside
// the app folder (a git clone the updates move). It is never sent to the window, never logged, and never written
// anywhere else; only the dock's agents get it, in their environment (server/coach.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './store';

const dir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'dsa-gym');
export const keyFile = () => path.join(dir(), 'openrouter.key');

/** An OpenRouter key: "sk-or-" then letters, digits, - and _ (theirs read "sk-or-v1-<64 hex>"); a Claude API key: "sk-ant-" then
 *  anything without a space (a tighter guess refused his real key, 2026-12-20). */
export const KEY_SHAPE = /^sk-(or-[A-Za-z0-9_-]{16,200}|ant-(?!oat|admin)[\x21-\x7e]{16,400})$/;
/** Why a key is refused, without repeating it. */
export function keyProblem(key: string): string | null {
  if (KEY_SHAPE.test(key)) return null;
  if (key.startsWith('sk-ant-oat')) return 'that is a Claude login token (sk-ant-oat…), which uses your plan, not API credit. Make an API key at platform.claude.com';
  if (key.startsWith('sk-ant-admin')) return 'that is an admin key (sk-ant-admin…), which cannot chat. Make a normal API key at platform.claude.com';
  if (/[^\x21-\x7e]/.test(key)) return 'there is a space or a hidden character inside it. Copy it again';
  return 'that is not a Claude key (sk-ant-…) or an OpenRouter key (sk-or-…)';
}
/** What he can pick for a Claude key: Claude Code's own names for the newest model of each kind. */
export const CLAUDE_MODELS = ['fable', 'opus', 'sonnet', 'haiku'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']; // claude --effort
/** A model slug as OpenRouter names them: "openai/gpt-...", "~anthropic/claude-sonnet-latest", "x/y:free". */
export const MODEL_SHAPE = /^~?[a-z0-9][\w.-]*\/[\w.:~[\]-]{1,100}$/;

function readKey(): string | null {
  try {
    const key = fs.readFileSync(keyFile(), 'utf8').trim();
    return KEY_SHAPE.test(key) ? key : null;
  } catch {
    return null;
  }
}

const isClaude = (key: string | null): key is string => !!key?.startsWith('sk-ant-');
/** The key the agents run on: none while it is switched off. */
const usedKey = () => (loadConfig().keyOn ? readKey() : null);
export function readOpenRouterKey(): string | null {
  const key = usedKey();
  return isClaude(key) ? null : key;
}
export const hasClaudeKey = (): boolean => isClaude(usedKey());

/** Saves the key (mode 600 in a mode 700 folder), or deletes it when `key` is null. */
export function saveOpenRouterKey(key: string | null): void {
  if (key === null) return fs.rmSync(keyFile(), { force: true });
  if (!KEY_SHAPE.test(key)) throw new Error('not a Claude or an OpenRouter key');
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  fs.chmodSync(dir(), 0o700);
  const tmp = `${keyFile()}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, key + '\n', { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, keyFile());
}

/** What the window may know of the key: that it is there, its last four characters, and whether it is in use. */
export function keyHint(): { set: boolean; hint: string; claude: boolean; on: boolean } {
  const key = readKey();
  const on = loadConfig().keyOn;
  return key ? { set: true, hint: `…${key.slice(-4)}`, claude: isClaude(key), on } : { set: false, hint: '', claude: false, on };
}

/** The variables that send the dock's agents to OpenRouter (their docs, read 2026-12-13): Claude Code reads
 *  ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN with ANTHROPIC_API_KEY empty; Codex reads OPENROUTER_API_KEY. */
export function openRouterEnv(key: string, model: string): Record<string, string> {
  const env: Record<string, string> = {
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: key,
    ANTHROPIC_API_KEY: '',
    OPENROUTER_API_KEY: key,
  };
  if (model.includes('/')) env.ANTHROPIC_MODEL = model; // not a name left from a Claude key
  return env;
}

/** The flags that make the coach's Claude Code use a saved Claude key, billed to it; the Claude tabs stay on his plan. Through its key helper, not ANTHROPIC_API_KEY: that
 *  variable opens a "Do you want to use this API key?" menu, and what the app types would answer it (seen with 2.1.353). */
export function claudeKeyArgs(model = '', effort = ''): string[] {
  if (!hasClaudeKey()) return [];
  const settings = JSON.stringify({ apiKeyHelper: `cat '${keyFile().replace(/'/g, `'\\''`)}'` });
  return ['--settings', settings, ...(CLAUDE_MODELS.includes(model) ? ['--model', model] : []), ...(EFFORTS.includes(effort) ? ['--effort', effort] : [])];
}

/** Codex's settings for OpenRouter, as -c overrides (its config.toml keys; the key itself comes from the environment). */
export function codexOpenRouterArgs(model: string): string[] {
  return [
    '-c', 'model_provider="openrouter"',
    '-c', 'model_providers.openrouter.name="openrouter"',
    '-c', 'model_providers.openrouter.base_url="https://openrouter.ai/api/v1"',
    '-c', 'model_providers.openrouter.env_key="OPENROUTER_API_KEY"',
    '-c', `model="${model.includes('/') ? model : '~openai/gpt-sol-latest'}"`,
  ];
}
