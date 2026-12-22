// First run: who the gym is for, which outside platforms to read, which agent runs in the dock. One screen, once per
// gym; the answers live in config.json (`setupDone`, `profile`, `language`, `platforms`, `agent`, `agentCommand`, `opencodeModel`).
import { AGENTS, isAgentId, onPath, splitArgv } from './agent';
import { CLAUDE_MODELS, EFFORTS, MODEL_SHAPE, keyHint, keyProblem, saveOpenRouterKey } from './openrouter';
import { INSTALL, hasCompiler } from './judge';
import { OPENCODE_MODEL } from './opencode';
import { PLATFORMS } from './outside';
import { phoneFiles, repoSlug } from './updates';
import { asLang, loadConfig, P, readJson, writeJson, type AgentId, type Lang } from './store';

const HANDLE = /^[\w.\-@]{1,64}$/;

const patch = (change: object) => writeJson(P.config(), { ...readJson<object>(P.config(), {}), ...change });

/**
 * On every start: a gym an older version marked as set up without asking (no `profile` in config.json; the answers
 * always write one) gets the first-run screen after all, filled in with what it already has.
 * The owner, 2026-12-13: a friend updated and "the app didn't asked any of his username or ... claude or codex or gemini".
 */
export function reopenUnansweredSetup(): boolean {
  const raw = readJson<any>(P.config(), {});
  if (raw.setupDone !== true || 'profile' in raw) return false;
  patch({ setupDone: false });
  return true;
}

/** `openrouterKey`: a new key, null to delete the saved one, undefined to leave it as it is. `keyOn`: use the saved key or not. */
export interface SetupAnswers {
  name: string; language: Lang; platforms: Record<string, string>; agent: AgentId; agentCommand: string; opencodeModel: string;
  openrouterKey?: string | null; openrouterModel: string; coachEffort: string; keyOn?: boolean;
}

/** Checks what the screen sent; throws a message fit for the screen. A platform with no handle is left out (not linked). */
export function checkSetup(body: any, pathVar: string): SetupAnswers {
  const name = String(body?.name ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length > 60) throw new Error('The name is longer than 60 characters');
  const platforms: Record<string, string> = {};
  for (const { id, name: label } of PLATFORMS) {
    const raw = body?.platforms?.[id];
    let handle = typeof raw === 'string' ? raw.trim() : '';
    if (!handle) continue;
    // A pasted profile link (codeforces.com/profile/<handle>/, leetcode.com/u/<handle>/...) gives the handle in it; any other link is refused below.
    handle = /^(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]+\/(?:profile|u|users)\/([^/?#]+)/i.exec(handle)?.[1] ?? handle;
    if (!HANDLE.test(handle)) throw new Error(`${label}: a handle is letters, digits and . _ - @, up to 64`);
    platforms[id] = handle;
  }
  if (!isAgentId(body?.agent)) throw new Error('Pick an agent');
  let agentCommand = '';
  if (body.agent === 'other') {
    agentCommand = String(body.agentCommand ?? '').trim();
    let argv: string[];
    try {
      argv = splitArgv(agentCommand);
    } catch (e: any) {
      throw new Error(`Command: ${e.message}`);
    }
    if (!onPath(argv[0], pathVar)) throw new Error(`Command: "${argv[0]}" was not found on this computer`);
  }
  const opencodeModel = String(body.opencodeModel ?? '').trim();
  if (opencodeModel && !OPENCODE_MODEL.test(opencodeModel)) throw new Error('OpenCode model: its provider, a slash and its name, such as anthropic/claude-sonnet-5-5');
  // The key is never put in a message: a mistyped one must not land in a toast or a log.
  let openrouterKey: string | null | undefined;
  if (body?.openrouterRemove === true) openrouterKey = null;
  else {
    const key = typeof body?.openrouterKey === 'string' ? body.openrouterKey.trim() : '';
    const wrong = key && keyProblem(key);
    if (wrong) throw new Error(`API key: ${wrong}`);
    if (key) openrouterKey = key;
  }
  const keyOn = openrouterKey ? true : typeof body?.keyOn === 'boolean' ? body.keyOn : undefined; // a new key is there to be used
  const openrouterModel = String(body?.openrouterModel ?? '').trim();
  if (openrouterModel && !CLAUDE_MODELS.includes(openrouterModel) && !MODEL_SHAPE.test(openrouterModel)) throw new Error('OpenRouter model: a slug such as openai/gpt-5 or ~anthropic/claude-sonnet-latest');
  const coachEffort = String(body?.coachEffort ?? '');
  if (coachEffort && !EFFORTS.includes(coachEffort)) throw new Error(`Effort: one of ${EFFORTS.join(', ')}`);
  return { name, language: asLang(body.language), platforms, agent: body.agent, agentCommand, opencodeModel, openrouterModel, coachEffort, ...(openrouterKey !== undefined && { openrouterKey }), ...(keyOn !== undefined && { keyOn }) };
}

/** Writes the answers and marks the gym set up. A handle left out is removed from config.json. */
export function saveSetup(a: SetupAnswers): void {
  if (a.openrouterKey !== undefined) saveOpenRouterKey(a.openrouterKey);
  patch({ setupDone: true, profile: { name: a.name }, language: a.language, platforms: a.platforms, agent: a.agent, agentCommand: a.agentCommand, opencodeModel: a.opencodeModel, openrouterModel: a.openrouterModel, coachEffort: a.coachEffort, ...(a.keyOn !== undefined && { keyOn: a.keyOn }) });
}

/** The dock's model button: the same two settings as the screen's rows. */
export function saveCoachModel(model: unknown, effort: unknown): void {
  if (model !== '' && !CLAUDE_MODELS.includes(String(model))) throw new Error(`Model: one of ${CLAUDE_MODELS.join(', ')}`);
  if (effort !== '' && !EFFORTS.includes(String(effort))) throw new Error(`Effort: one of ${EFFORTS.join(', ')}`);
  patch({ openrouterModel: model, coachEffort: effort });
}

/** The dock's switch between his own login and the saved key, which stays saved. */
export function saveKeyOn(on: unknown): void {
  if (typeof on !== 'boolean') throw new Error('on must be true or false');
  patch({ keyOn: on });
}

/** What the screen needs: the answers so far, the platforms the app reads, and which agents are installed. */
export function setupInfo(pathVar: string) {
  const c = loadConfig();
  return {
    done: c.setupDone,
    name: c.profile.name,
    language: asLang(c.language),
    languages: ([['cpp', 'C++'], ['java', 'Java']] as const).map(([id, name]) => ({ id, name, installed: hasCompiler(id), install: INSTALL[id] })),
    agent: c.agent,
    agentCommand: c.agentCommand,
    opencodeModel: c.opencodeModel,
    openrouter: keyHint(), // never the key itself
    openrouterModel: c.openrouterModel,
    coachEffort: c.coachEffort,
    phoneUrl: repoSlug() ? `https://github.com/${repoSlug()}/releases/latest` : null, // the phone app's page, when its files are not known
    phoneFiles: phoneFiles(),
    platforms: PLATFORMS.map(({ id, name }) => ({ id, name, handle: typeof c.platforms[id] === 'string' ? c.platforms[id] : '' })),
    agents: AGENTS.map((a) => ({
      id: a.id,
      name: a.name,
      installed: a.command ? !!(a.id === 'claude' && c.paths.claude ? onPath(c.paths.claude, pathVar) : onPath(a.command, pathVar)) : null,
      install: a.install || null,
      note: a.note ?? null,
    })),
  };
}

/** The first message the new agent gets: the rest of the setup is a conversation, in the agent's own words. */
export function firstSessionText(name: string, language: Lang): string {
  return `I just installed DSA Gym and finished its setup screen.${name ? ` My name is ${name}.` : ''} I code in ${language === 'java' ? 'Java' : 'C++'}. Read CLAUDE.md, then ask me, one question at a time, my level and the language I like to be taught in. Write my answers, and the language I code in, into learnings.md (line 1 must read "# Learnings — <my name>"), then run gym check-learnings.`;
}
