// Which command-line agent runs in the coach dock: Antigravity CLI (what a new gym starts on), Claude Code, Codex, Gemini CLI,
// OpenCode, or any command.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentId, Config } from './store';
import { claudeKeyArgs, codexOpenRouterArgs } from './openrouter';

/** `install`: each npm name checked with `npm view <pkg> version` (2026-12-13); Antigravity has no npm package, the line is
 *  from antigravity.google/docs/getting-started. `note`: who can use it, shown when it is picked (2026-12-15, from
 *  Google's plans page, FAQ and the Gemini CLI README). The order counts: the first run starts on the first one installed. */
export const AGENTS: readonly { id: AgentId; name: string; command: string; install: string; note?: string }[] = [
  { id: 'antigravity', name: 'Antigravity CLI', command: 'agy', install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', note: 'Free with a personal Google account, up to a weekly limit. Google asks for age 18 or over.' },
  { id: 'claude', name: 'Claude Code', command: 'claude', install: 'npm install -g @anthropic-ai/claude-code' },
  { id: 'codex', name: 'Codex', command: 'codex', install: 'npm install -g @openai/codex' },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', install: 'npm install -g @google/gemini-cli', note: 'Needs a paid Gemini API key or a company licence. Google moved personal accounts to Antigravity CLI on 18 June 2026.' },
  // its installer, not npm: `npm install` brought four builds of it, 1.1 GB (measured on 2.6.6, 2026-12-22)
  { id: 'opencode', name: 'OpenCode', command: 'opencode', install: 'curl -fsSL https://opencode.ai/v2/install | bash', note: 'Free, no account. The limit is not published and can stop you at the first message.\nOpenCode may use free chats to improve its service.\nUnder legal age: its terms ask for a parent\'s permission.' },
  { id: 'other', name: 'Other', command: '', install: '' },
];
export const isAgentId = (x: unknown): x is AgentId => AGENTS.some((a) => a.id === x);

/** A command line as an argument list, the way a shell reads quotes (no expansion, no pipes: it is never run by one).
 *  Throws on an empty line, an unclosed quote, a trailing backslash or a control character. */
export function splitArgv(line: string): string[] {
  if (typeof line !== 'string' || line.length > 500) throw new Error('the command is missing or too long');
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(line)) throw new Error('the command has a control character');
  const argv: string[] = [];
  let cur = '';
  let has = false; // an empty quoted argument ("") still counts
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") quote = '';
      else cur += ch;
    } else if (ch === '\\' && quote !== "'") {
      if (i + 1 >= line.length) throw new Error('the command ends with a backslash');
      cur += line[++i];
      has = true;
    } else if (quote === '"') {
      if (ch === '"') quote = '';
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (ch === ' ' || ch === '\t') {
      if (has || cur) argv.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (quote) throw new Error(`the command has an unclosed ${quote}`);
  if (has || cur) argv.push(cur);
  if (!argv.length || !argv[0]) throw new Error('the command is empty');
  return argv;
}

/** What to spawn for the dock. Claude Code: exactly what the app always ran (the command and `coachArgs` of config.json;
 *  the caller adds --model, --continue and the greeting). The others run in the gym folder with their own defaults. */
export function agentLaunch(config: Pick<Config, 'agent' | 'agentCommand' | 'coachCommand' | 'coachArgs' | 'paths' | 'openrouterModel' | 'coachEffort'>, openrouter = false): { command: string; args: string[]; claude: boolean } {
  // Codex opens on an "Update available" menu when there is one, and what the app types then picks from that menu
  // (it started an update, 2026-12-15): the menu is switched off for the dock's Codex (the key is in Codex CLI 0.162.1).
  if (config.agent === 'codex') return { command: 'codex', args: ['-c', 'check_for_update_on_startup=false', ...(openrouter ? codexOpenRouterArgs(config.openrouterModel) : [])], claude: false };
  if (config.agent === 'gemini') return { command: 'gemini', args: [], claude: false }; // Gemini CLI has no OpenRouter setting
  if (config.agent === 'antigravity') return { command: 'agy', args: [], claude: false }; // nor has Antigravity CLI
  if (config.agent === 'opencode') return { command: 'opencode', args: [], claude: false }; // the dock runs it through server/opencode.ts
  if (config.agent === 'other') {
    const [command, ...args] = splitArgv(config.agentCommand);
    return { command, args, claude: false };
  }
  return { command: config.paths.claude || config.coachCommand, args: [...config.coachArgs, ...claudeKeyArgs(config.openrouterModel, config.coachEffort)], claude: true };
}

/** Claude Code runs "/gym-hint" as a skill. Another agent has no slash commands: say the same in words, pointing at the
 *  skill file the gym already holds. Anything else is already plain text. */
export function plainText(text: string): string {
  const m = /^\/(gym-[a-z]+)(?:\s+([\s\S]*))?$/.exec(text);
  if (!m) return text;
  return `Follow .claude/skills/${m[1]}/SKILL.md.${m[2]?.trim() ? ` Arguments: ${m[2].trim()}` : ''}`;
}

/** The first executable called `cmd` on `pathVar` (or `cmd` itself when it has a slash), else null. */
export function onPath(cmd: string, pathVar: string): string | null {
  const ok = (f: string) => {
    try {
      return fs.statSync(f).isFile() && (fs.accessSync(f, fs.constants.X_OK), true);
    } catch {
      return false;
    }
  };
  if (cmd.includes('/')) return ok(cmd) ? cmd : null;
  for (const dir of pathVar.split(':')) if (dir && ok(path.join(dir, cmd))) return path.join(dir, cmd);
  return null;
}
