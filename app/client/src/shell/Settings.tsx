// The Settings dialog (rail button, Ctrl+,): five tabs. General: the coach switches, the launch animation, the profile,
// the version and "Check for updates". Editor: font size and cursor. Extensions: two browser extensions. Phone: the phone
// app's link (no tab when there is no release to link to). Shortcuts.
// Every choice here is client side (useStored) except Auto-review, which the server keeps.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button, Chip, IconButton, Keys, Switch, Tabs, toast } from '../ui';
import { ChevronRight, CircleCheck, Download, Keyboard, Minus, Plus, Puzzle, RefreshCw, Settings2, Smartphone, SquareCode, UserRound } from '../ui/icons';
import { useStored } from '../util';
import { CURSORS, type Cursor, EDITOR_PREFS, FONT_DEFAULT, FONT_SIZES, isCursor, isFontSize, KEYS } from '../pages/practice/editorPrefs';
import { type CompanionStatus, Extensions } from './Extensions';
import type { Side } from './layout';
import { PhoneApp } from './PhoneApp';
import type { SetupInfo } from './Setup';
import type { SignIn } from '../../../shared/leetcode';
import { SHORTCUTS } from './shortcuts';
import { SPLASH_OFF } from './splash';
import { UPDATE_CHECKED, type UpdateState } from './UpdateCard';

type Tab = 'general' | 'editor' | 'extensions' | 'phone' | 'keys';
const TABS: { id: Tab; label: string; icon: typeof Settings2 }[] = [
  { id: 'general', label: 'General', icon: Settings2 },
  { id: 'editor', label: 'Editor', icon: SquareCode },
  { id: 'extensions', label: 'Extensions', icon: Puzzle },
  { id: 'phone', label: 'Phone', icon: Smartphone },
  { id: 'keys', label: 'Shortcuts', icon: Keyboard },
];

/** The version, and a check for a newer release now (the server otherwise looks every 6 hours). A newer one shows the update card. */
function About() {
  const [current, setCurrent] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'none' | 'error' | string>('idle'); // a version string: that one is out
  useEffect(() => { api<UpdateState>('GET', 'update').then((s) => setCurrent(s.current), () => {}); }, []);
  const check = () => {
    setState('busy');
    api<UpdateState>('POST', 'update/check').then((s) => {
      setCurrent(s.current);
      setState(s.latest ? s.latest.version : 'none');
      if (s.latest) dispatchEvent(new CustomEvent(UPDATE_CHECKED, { detail: s }));
    }, () => setState('error'));
  };
  return (
    <div className="set-row set-about" data-section="about">
      <span className="set-row-label">DSA Gym <span className="num" data-version>{current || '–'}</span></span>
      {state === 'none' && <Chip icon={CircleCheck} className="set-ok" data-update-result="none">No newer release</Chip>}
      {state === 'error' && <Chip data-update-result="error">Could not check</Chip>}
      {state !== 'idle' && state !== 'busy' && state !== 'none' && state !== 'error' && <Chip icon={Download} data-update-result="newer">{state} is out</Chip>}
      <Button size="sm" icon={RefreshCw} busy={state === 'busy'} data-action="update-check" onClick={check}>Check for updates</Button>
    </div>
  );
}

function EditorPrefs() {
  const [size, setSize] = useStored(KEYS.font, FONT_DEFAULT, isFontSize);
  const [cursor, setCursor] = useStored<Cursor>(KEYS.cursor, 'line', isCursor);
  const tell = () => dispatchEvent(new Event(EDITOR_PREFS)); // the open editor reads the stored values again
  const i = FONT_SIZES.indexOf(size);
  const step = (d: number) => { setSize(FONT_SIZES[i + d]); tell(); };
  return (
    <>
      <div className="set-row">
        <span className="set-row-label" id="set-font">Font size</span>
        <div className="set-stepper" role="group" aria-labelledby="set-font">
          <IconButton icon={Minus} label="Smaller" size="sm" disabled={i <= 0} data-action="font-smaller" onClick={() => step(-1)} />
          <output className="num" data-font-size aria-live="polite">{size}</output>
          <IconButton icon={Plus} label="Larger" size="sm" disabled={i >= FONT_SIZES.length - 1} data-action="font-larger" onClick={() => step(1)} />
        </div>
        {size !== FONT_DEFAULT && <Button size="sm" variant="ghost" onClick={() => { setSize(FONT_DEFAULT); tell(); }}>Default</Button>}
      </div>
      <pre className="set-code-sample" style={{ fontSize: size }} aria-hidden="true">for (int i = 0; i &lt;= n; ++i)</pre>
      <fieldset className="set-row set-seg-row">
        <legend className="set-row-label">Cursor</legend>
        <div className="set-seg">
          {CURSORS.map((c) => (
            <label key={c} className="set-seg-item">
              <input type="radio" name="editor-cursor" value={c} checked={cursor === c} onChange={() => { setCursor(c); tell(); }} />
              <span className={`set-cursor is-${c}`} aria-hidden="true">a<i /></span>
              {c[0].toUpperCase() + c.slice(1)}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

/** The check Submit needs: which browser holds his LeetCode login. Looks on this computer only; LeetCode is not asked. */
function LeetCodeLogin() {
  const [s, setS] = useState<{ name?: string; error?: string; signIn?: SignIn } | null>(null);
  const look = () => { setS(null); api('GET', 'leetcode-login').then(setS, (e) => setS({ error: e.message })); };
  useEffect(look, []);
  return (
    <div className="set-row" data-section="leetcode-login">
      <span className="set-row-label">LeetCode login</span>
      {!s ? <span className="set-meta">Looking</span> : s.name ? <span className="set-meta">Found in {s.name}</span> : <span className="set-meta">{s.error!.replace(/^LeetCode: /, '').replace('\n', '. ')}</span>}
      {s?.signIn && <Button size="sm" variant="ghost" onClick={() => void api('POST', 'leetcode-login', s.signIn)}>Sign in</Button>}
      {s && <IconButton size="sm" icon={RefreshCw} label="Look again" onClick={look} />}
    </div>
  );
}

export function SettingsBody({ reviews, onReviews, side, onSide, close, onProfile, views, companion }: {
  reviews: boolean; onReviews(on: boolean): void; side: Side; onSide(to: Side): void; close(): void; onProfile(): void;
  views: string[]; companion?: CompanionStatus;
}) {
  const [tab, setTab] = useState<Tab>('general');
  // whether the app hears the Competitive Companion extension, asked each time the tab is opened
  const [heard, setHeard] = useState<CompanionStatus | undefined>(companion);
  useEffect(() => { if (tab === 'extensions') api<CompanionStatus>('GET', 'companion').then(setHeard, () => {}); }, [tab]);
  const [setup, setSetup] = useState<SetupInfo>(); // undefined until asked: the Phone tab is there from the start
  useEffect(() => { api<SetupInfo>('GET', 'setup').then(setSetup, () => {}); }, []);
  const [on, setOn] = useState(reviews);
  const [left, setLeft] = useState(side === 'left'); // a copy, as `on` is: the dialog keeps the props it opened with
  const [noSplash, setNoSplash] = useStored(SPLASH_OFF, false, (v) => typeof v === 'boolean');
  const keys: [string, string][] = [
    ...views.map((v, i): [string, string] => [v, SHORTCUTS.views[i]]), ['Coach dock', SHORTCUTS.dock], ['Grow dock', left ? SHORTCUTS.dockShut : SHORTCUTS.dockGrow], ['Collapse dock', left ? SHORTCUTS.dockGrow : SHORTCUTS.dockShut], ['Dock normal size', SHORTCUTS.dockNormal], ['Dock to the left', SHORTCUTS.dockLeft], ['Dock to the right', SHORTCUTS.dockRight], ['Next dock tab', SHORTCUTS.tabs], ['Previous dock tab', SHORTCUTS.tabsBack], ['New Claude tab', SHORTCUTS.newTab], ['Close Claude tab', SHORTCUTS.closeTab], ['Dock tab by number', SHORTCUTS.tabN], ['Last dock tab', SHORTCUTS.tabLast], ['Move the dock tab', SHORTCUTS.tabMove], ['Stop the coach', 'Esc'], ['Hint', SHORTCUTS.hint],
    ['New problem', SHORTCUTS.newProblem], ['Run', 'Ctrl+Enter'], ['Submit', 'Ctrl+Shift+Enter'], ['Settings', SHORTCUTS.settings],
  ];
  return (
    <div className="set-body">
      <Tabs<Tab> value={tab} onChange={setTab} label="Settings sections" items={TABS.filter((t) => t.id !== 'phone' || setup?.phoneUrl !== null).map((t) => ({ id: t.id, label: <><t.icon aria-hidden="true" />{t.label}</> }))} />
      <div className="set-pane" data-tab="general" hidden={tab !== 'general'}>
        <h3 className="set-h">Coach</h3>
        <Switch checked={on} onChange={(v) => { setOn(v); onReviews(v); }} tip="The coach reviews every submission">Auto-review</Switch>
        {/* in Settings, not the dock's header: a sixth button there cut the Advice tab's "new" off at the dock's default width */}
        <Switch checked={left} onChange={(v) => { setLeft(v); onSide(v ? 'left' : 'right'); }} tip="Left of the page, next to the rail">Coach dock on the left</Switch>
        <h3 className="set-h">Window</h3>
        <Switch checked={noSplash} onChange={setNoSplash} tip="Open straight to the app">Skip the launch animation</Switch>
        <h3 className="set-h">You</h3>
        <button type="button" className="set-card" data-action="profile" onClick={onProfile}>
          <UserRound aria-hidden="true" /><span><b>Profile, handles and agent</b><span className="set-meta">Name, platform handles, the coach agent</span></span><ChevronRight className="set-card-go" aria-hidden="true" />
        </button>
        <LeetCodeLogin />
        <h3 className="set-h">About</h3>
        <About />
      </div>
      <div className="set-pane" data-tab="editor" hidden={tab !== 'editor'}><EditorPrefs /></div>
      <div className="set-pane" data-tab="extensions" hidden={tab !== 'extensions'}><Extensions companion={heard} onCompanion={(on) => {
        setHeard((h) => h && { ...h, off: !on });
        api('POST', 'settings', { companion: on }).then(() => {}, (e) => { setHeard((h) => h && { ...h, off: on }); toast({ tone: 'error', message: `Could not change that: ${e.message}` }); });
      }} /></div>
      <div className="set-pane" data-tab="phone" hidden={tab !== 'phone'}>{setup?.phoneUrl && <PhoneApp url={setup.phoneUrl} files={setup.phoneFiles} />}</div>
      <div className="set-pane" data-tab="keys" hidden={tab !== 'keys'}>
        <dl className="keys-list">{keys.map(([what, combo]) => <div key={what}><dt>{what}</dt><dd><Keys combo={combo} /></dd></div>)}</dl>
      </div>
      <div className="dialog-foot"><Button variant="primary" data-autofocus onClick={close}>Done<Keys combo="Esc" /></Button></div>
    </div>
  );
}
