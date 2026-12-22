// First run (once per gym) and the "Profile, handles and agent" dialog in Settings: a name, the language he codes in, a handle for each outside
// platform (blank = not linked), the agent that runs in the coach dock, an optional OpenRouter key, and on the first run the
// extras (the phone app, two browser extensions; afterwards they are tabs in Settings). One form: steps with a progress bar
// on the first run, two tabs in the dialog (You with the language and the handles, Coach). Every section stays mounted, so one Save sends
// them all. Saving goes to POST /api/setup
// (shared/setup.ts). The key is sent once and never comes back: only its last four.
import { useEffect, useState } from 'react';
import type React from 'react';
import { api } from '../api';
import { Button, Chip, IconButton, PlatformIcon, Switch, Tabs, toast } from '../ui';
import { ArrowRight, AtSign, BotMessageSquare, Check, ChevronRight, ChevronLeft, CircleAlert, CircleCheck, Code, Copy, Lock, Smartphone, Trash2, UserRound, type LucideIcon } from '../ui/icons';
import { Extensions } from './Extensions';
import { MARK } from './Mark';
import { PhoneApp } from './PhoneApp';
import './setup.css';

export const CLAUDE_MODELS = ['fable', 'opus', 'sonnet', 'haiku']; // both as shared/openrouter.ts
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface SetupInfo {
  done: boolean; name: string; language: string; agent: string; agentCommand: string; opencodeModel: string;
  languages: { id: string; name: string; installed: boolean; install: string }[];
  platforms: { id: string; name: string; handle: string }[];
  agents: { id: string; name: string; installed: boolean | null; install: string | null; note: string | null }[];
  openrouter: { set: boolean; hint: string; claude: boolean; on: boolean }; openrouterModel: string; coachEffort: string;
  phoneUrl: string | null; phoneFiles: { version: string; apk: string; ipa: string };
}

/** One row of choices, one picked; '' is Claude Code's default. */
function PickRow({ name, label, value, items, onPick }: { name: string; label: string; value: string; items: string[]; onPick(v: string): void }) {
  return (
    <div className="setup-pick">
      <span className="field-label">{label}</span>
      <div className="setup-models" role="radiogroup" aria-label={label}>
        {['', ...items].map((m) => (
          <label key={m} className={`setup-model${value === m ? ' is-on' : ''}`}>
            <input type="radio" name={name} value={m} checked={value === m} onChange={() => onPick(m)} />{m ? m[0].toUpperCase() + m.slice(1) : 'Default'}
          </label>
        ))}
      </div>
    </div>
  );
}

function Copyable({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="setup-cmd">
      <code>{text}</code>
      <IconButton icon={copied ? Check : Copy} label={copied ? 'Copied' : 'Copy the command'} size="sm" onClick={() => {
        void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
      }} />
    </span>
  );
}

type Sec = 'you' | 'language' | 'handles' | 'coach' | 'phone';
const SECTIONS: { id: Sec; label: string; icon: LucideIcon; title: string; soft: string }[] = [
  { id: 'you', label: 'You', icon: UserRound, title: 'Who is practising?', soft: 'The coach calls you by this name.' },
  { id: 'language', label: 'Language', icon: Code, title: 'What do you code in?', soft: 'New problems open in it, and the coach uses it. You can switch on any problem.' },
  { id: 'handles', label: 'Handles', icon: AtSign, title: 'Where else do you solve?', soft: 'Solves there join your calendar. Leave a site blank to skip it.' },
  { id: 'coach', label: 'Coach', icon: BotMessageSquare, title: 'Pick your coach', soft: 'The agent that runs in the dock beside your code.' },
  { id: 'phone', label: 'Phone', icon: Smartphone, title: 'Extras', soft: 'Optional. Both are in Settings too.' },
];

/** checkSetup's messages start with what they are about: show the section that has it. */
function sectionOf(message: string, info: SetupInfo): Sec {
  if (/^The name/.test(message)) return 'you';
  if (info.platforms.some((p) => message.startsWith(`${p.name}:`))) return 'handles';
  return 'coach'; // the agent, its command, the OpenRouter key and model
}

/** The form. `first`: the first-run steps (Back, Next or Skip, Start); otherwise the Settings dialog's tabs (Save and Cancel), open on `start`. */
export function SetupForm({ info, first, start = 'you', onSaved, onCancel }: { info: SetupInfo; first?: boolean; start?: Sec; onSaved(info: SetupInfo): void; onCancel?(): void }) {
  const [name, setName] = useState(info.name);
  const [language, setLanguage] = useState(info.language);
  const [handles, setHandles] = useState(() => Object.fromEntries(info.platforms.map((p) => [p.id, p.handle])));
  // the first run starts on an agent this computer has, when there is one
  const [agent, setAgent] = useState(() => (first && info.agents.find((a) => a.id === info.agent)?.installed === false && info.agents.find((a) => a.installed)?.id) || info.agent);
  const [command, setCommand] = useState(info.agentCommand);
  const [ocModel, setOcModel] = useState(info.opencodeModel);
  const [orKey, setOrKey] = useState('');
  const [orRemove, setOrRemove] = useState(false);
  const [keyOn, setKeyOn] = useState(info.openrouter.on);
  const [orModel, setOrModel] = useState(info.openrouterModel);
  const [effort, setEffort] = useState(info.coachEffort);
  const claudeKey = orKey.trim() ? orKey.trim().startsWith('sk-ant-') : info.openrouter.claude && !orRemove;
  // a model of the other kind of key is not carried over
  const model = (claudeKey ? orModel.includes('/') : CLAUDE_MODELS.includes(orModel)) ? '' : orModel;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // the dialog shows the handles under the name; the first run asks for them one step at a time and ends on Extras
  const secs = SECTIONS.filter((s) => first || s.id === 'you' || s.id === 'coach');
  const [sec, setSec] = useState<Sec>(start);
  const at = secs.findIndex((s) => s.id === sec);
  const last = at === secs.length - 1;

  const save = () => {
    setBusy(true);
    setError('');
    api<SetupInfo>('POST', 'setup', { name, language, platforms: handles, agent, agentCommand: command, opencodeModel: ocModel, openrouterKey: orKey, openrouterRemove: orRemove, openrouterModel: model, coachEffort: effort, keyOn }).then(
      (saved) => { setBusy(false); setOrKey(''); setOrRemove(false); onSaved(saved); },
      (err) => { setBusy(false); setError(err.message); const s = sectionOf(err.message, info); setSec(!first && s === 'handles' ? 'you' : s); },
    );
  };
  // Enter in a field: the next step on the first run, Save in the dialog
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (first && !last) setSec(secs[at + 1].id);
    else save();
  };
  const empty = sec === 'you' ? !name.trim() : sec === 'handles' ? !Object.values(handles).some((h) => h.trim()) : false;
  const picked = info.agents.find((a) => a.id === agent);
  const coding = info.languages.find((l) => l.id === language);
  const head = (id: Sec) => {
    const s = SECTIONS.find((x) => x.id === id)!;
    return first ? <div className="setup-sec-head"><h2>{s.title}</h2><span className="setup-soft">{s.soft}</span></div> : null;
  };

  return (
    <form className={`setup-form ${first ? 'is-first' : 'is-dialog'}`} onSubmit={submit} noValidate data-step={sec}>
      {first ? (
        <ol className="setup-progress" aria-label="Setup steps">
          {secs.map((s, i) => (
            <li key={s.id} className={i < at ? 'is-done' : i === at ? 'is-on' : ''}>
              <button type="button" data-step-go={s.id} aria-current={i === at ? 'step' : undefined} onClick={() => setSec(s.id)}>
                <span className="setup-progress-dot">{i < at ? <Check aria-hidden="true" /> : <span className="num">{i + 1}</span>}</span>
                {s.id === 'phone' ? 'Extras' : s.label}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <Tabs<Sec> value={sec} onChange={setSec} label="Profile sections" items={secs.map((s) => ({ id: s.id, label: <><s.icon aria-hidden="true" />{s.label}</> }))} />
      )}

      <div className="setup-body">
        <section className="setup-sec" data-section="you" hidden={sec !== 'you'}>
          {head('you')}
          <div className="setup-you">
            <span className="setup-avatar" aria-hidden="true">{name.trim() ? name.trim()[0].toUpperCase() : <UserRound />}</span>
            <label className="field-stack">
              <span className="field-label">Your name</span>
              <input className="field" name="name" value={name} maxLength={60} placeholder="Optional" autoComplete="off" data-autofocus autoFocus={first}
                onChange={(e) => setName(e.target.value)} />
            </label>
          </div>
        </section>

        <section className="setup-sec" data-section="language" hidden={sec !== (first ? 'language' : 'you')}>
          {head('language')}
          {!first && <div className="setup-sec-head"><b>Language</b><span className="setup-soft">New problems open in it. You can switch on any problem.</span></div>}
          <div className="setup-agents" role="radiogroup" aria-label="Programming language">
            {info.languages.map((l) => (
              <label key={l.id} className={`setup-agent${language === l.id ? ' is-on' : ''}`}>
                <input type="radio" name="language" value={l.id} checked={language === l.id} onChange={() => setLanguage(l.id)} />
                <span className="setup-agent-name">{l.name}</span>
                {l.installed ? <Chip icon={CircleCheck} className="setup-ok" data-state="installed">Installed</Chip> : <Chip icon={CircleAlert} data-state="missing">Not installed</Chip>}
              </label>
            ))}
          </div>
          {coding && !coding.installed && (
            <div className="setup-agent-detail" data-detail="install-language"><span className="field-label">To run {coding.name} here, install it in a terminal:</span><Copyable text={coding.install} /></div>
          )}
        </section>

        <section className="setup-sec" data-section="handles" hidden={sec !== (first ? 'handles' : 'you')}>
          {head('handles')}
          {!first && <div className="setup-sec-head"><b>Handles</b><span className="setup-soft">Solves there join your calendar. Leave a site blank to skip it.</span></div>}
          <div className="setup-handles">
            {info.platforms.map((p) => (
              <label key={p.id} className={`setup-handle${handles[p.id]?.trim() ? ' is-set' : ''}`}>
                <span className="setup-site"><PlatformIcon id={p.id} /></span>
                <span className="setup-handle-in">
                  <span className="field-label">{p.name}</span>
                  <input className="field" name={`handle-${p.id}`} value={handles[p.id] ?? ''} maxLength={64} spellCheck={false} autoComplete="off" aria-label={`${p.name} handle`}
                    placeholder="handle" onChange={(e) => setHandles((h) => ({ ...h, [p.id]: e.target.value }))} />
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="setup-sec" data-section="coach" hidden={sec !== 'coach'}>
          {head('coach')}
          <div className="setup-agents" role="radiogroup" aria-label="Coach agent">
            {info.agents.map((a) => (
              <label key={a.id} className={`setup-agent${agent === a.id ? ' is-on' : ''}`}>
                <input type="radio" name="agent" value={a.id} checked={agent === a.id} onChange={() => setAgent(a.id)} />
                <span className="setup-agent-name">{a.name}</span>
                {a.installed === true && <Chip icon={CircleCheck} className="setup-ok" data-state="installed">Installed</Chip>}
                {a.installed === false && <Chip icon={CircleAlert} data-state="missing">Not installed</Chip>}
                {a.installed === null && <Chip kind="empty">Your command</Chip>}
              </label>
            ))}
          </div>
          {picked?.note && <span className="setup-soft" data-detail="note">{picked.note}</span>}
          {picked?.installed === false && picked.install && (
            <div className="setup-agent-detail" data-detail="install"><span className="field-label">Install {picked.name} first, in a terminal:</span><Copyable text={picked.install} /></div>
          )}
          {agent === 'opencode' && picked?.installed !== false && (
            <details className="setup-or" data-section="opencode-model" open={!!info.opencodeModel || undefined}>
              <summary><ChevronRight className="fold-arrow" aria-hidden="true" />Model<span className="setup-soft">its free ones, unless you name another</span></summary>
              <div className="setup-or-body">
                <input className="field setup-other" name="opencode-model" value={ocModel} placeholder="For example: anthropic/claude-sonnet-5-5" maxLength={110} spellCheck={false} autoComplete="off"
                  aria-label="OpenCode model" onChange={(e) => setOcModel(e.target.value)} />
                <span className="setup-soft">From a provider you connected in OpenCode, or openrouter/… with an OpenRouter key saved below.</span>
              </div>
            </details>
          )}
          {agent === 'other' && (
            <label className="setup-agent-detail field-stack">
              <span className="field-label">Command</span>
              <input className="field setup-other" name="agent-command" value={command} placeholder="For example: aider --model gpt-4o" spellCheck={false} autoComplete="off"
                aria-label="Agent command" onChange={(e) => setCommand(e.target.value)} />
            </label>
          )}

          <details className="setup-or" data-section="openrouter" open={info.openrouter.set || undefined}>
            <summary><ChevronRight className="fold-arrow" aria-hidden="true" />API key<span className="setup-soft">optional</span>{info.openrouter.set && <Lock className="setup-or-lock" aria-label="A key is saved" />}</summary>
            <div className="setup-or-body">
              <span className="setup-soft setup-note">With a Claude key, the coach is billed to it (a plan's monthly API credit counts) and its chat goes along to that account; the Claude tabs stay on your plan. With an OpenRouter key, Claude Code and Codex run there, and OpenCode for a model that starts with openrouter/. Switch the key off to go back to your login: it stays saved.</span>
              {info.openrouter.set && !orRemove ? (
                <div className="setup-key-saved">
                  <Lock aria-hidden="true" /><span>Key saved, ends in <code>{info.openrouter.hint}</code>. Paste a new one below to replace it.</span>
                  <Switch checked={keyOn} onChange={setKeyOn} tip="Off: the key stays saved, and the coach runs on your own login">Use it</Switch>
                  <IconButton icon={Trash2} label="Remove the key" size="sm" data-action="openrouter-remove" onClick={() => { setOrRemove(true); setOrKey(''); }} />
                </div>
              ) : orRemove ? (
                <div className="setup-key-saved"><span>The key will be deleted when you save.</span><Button onClick={() => setOrRemove(false)}>Keep it</Button></div>
              ) : null}
              {!orRemove && (
                <input className="field" type="password" name="openrouter-key" value={orKey} placeholder={info.openrouter.set ? 'New key (optional)' : 'sk-ant-… or sk-or-… (optional)'}
                  autoComplete="off" spellCheck={false} aria-label="API key" onChange={(e) => setOrKey(e.target.value)} />
              )}
              {claudeKey ? (
                <>
                  <PickRow name="claude-model" label="Model" value={model} items={CLAUDE_MODELS} onPick={setOrModel} />
                  <PickRow name="claude-effort" label="Effort" value={effort} items={EFFORTS} onPick={setEffort} />
                </>
              ) : (
                <input className="field" name="openrouter-model" value={model} maxLength={110} spellCheck={false} autoComplete="off" aria-label="OpenRouter model"
                  placeholder="Model, blank for the default (e.g. ~anthropic/claude-sonnet-latest)" onChange={(e) => setOrModel(e.target.value)} />
              )}
              <span className="setup-soft setup-note">
                Get a key at <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">platform.claude.com</a> or <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">openrouter.ai/settings/keys</a>. It is kept in a file only
                your user can read, outside the gym folder, and is never shown again.
              </span>
            </div>
          </details>
        </section>

        {secs.some((s) => s.id === 'phone') && (
          <section className="setup-sec" data-section="phone" hidden={sec !== 'phone'}>
            {head('phone')}
            {info.phoneUrl && <PhoneApp url={info.phoneUrl} files={info.phoneFiles} fold />}
            <b className="setup-sub">Browser extensions</b><Extensions />
          </section>
        )}
      </div>

      {error && <span className="field-error" role="alert"><CircleAlert aria-hidden="true" />{error}</span>}
      <div className="dialog-foot">
        {first ? (
          <>
            {at > 0 && <Button variant="ghost" icon={ChevronLeft} data-action="setup-back" onClick={() => setSec(secs[at - 1].id)}>Back</Button>}
            <span className="setup-count num">{at + 1} of {secs.length}</span>
            {last ? (
              <Button type="submit" variant="primary" busy={busy} data-action="setup-save">Start DSA Gym</Button>
            ) : (
              <Button type="submit" variant={empty ? undefined : 'primary'} data-action="setup-next">{empty ? 'Skip' : 'Next'}<ArrowRight aria-hidden="true" /></Button>
            )}
          </>
        ) : (
          <>
            {onCancel && <Button onClick={onCancel}>Cancel</Button>}
            <Button type="submit" variant="primary" busy={busy} data-action="setup-save">Save</Button>
          </>
        )}
      </div>
    </form>
  );
}

/** The first-run screen: shown instead of the app until the answers are saved. The mark and name are the launch splash's. */
export function Setup({ info, onDone }: { info: SetupInfo; onDone(): void }) {
  return (
    <div className="setup" data-view="setup">
      <div className="setup-shell">
        <header className="setup-brand">{MARK}<h1 id="setup-title">DSA Gym</h1></header>
        <section className="setup-panel" aria-labelledby="setup-title">
          <SetupForm info={info} first onSaved={() => { toast({ tone: 'ok', message: 'Saved. The coach is starting.' }); onDone(); }} />
        </section>
      </div>
    </div>
  );
}

export function SetupGate({ onDone }: { onDone(): void }) {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<SetupInfo>('GET', 'setup').then(setInfo, (e) => setError(e.message)); }, []);
  if (error) return <div className="fatal">Cannot load the setup: {error}</div>;
  return info ? <Setup info={info} onDone={onDone} /> : null;
}
