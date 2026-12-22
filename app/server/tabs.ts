// Claude tabs beside the coach (owner, 2026-11-29: "like chrome tabs on the right, as in HQ"). Each tab is his own full
// Claude Code setup (no coachArgs) working in the project folder, so he can change the app without leaving it. The coach
// stays the first tab and lives in coach.ts. A tab is a pty owned by this server, like the coach's; an update restart
// hands the tabs to the next server, which resumes each chat by its session id.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import type { IPty } from 'node-pty';
import { APP_DIR, loadConfig } from '../shared/store';
import { coachEnv, nodePty, resizePty } from './coach';

export const MAX_TABS = 3; // plus the coach: four, as in HQ
const REPLAY_MAX = 200 * 1024;
const DIR = path.dirname(APP_DIR); // the folder that holds app/ and gym/

interface Size { cols: number; rows: number }
interface Tab { id: string; title: string; sessionId: string; size: Size; term: IPty | null; replay: string }
/** What a restarting server hands the next one (GYM_TABS), so every tab comes back. */
export type Handover = { id: string; title: string; sessionId: string; size: Size }[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const okSize = (s: any): s is Size => Number.isInteger(s?.cols) && Number.isInteger(s?.rows) && s.cols > 1 && s.rows > 1;
const clamp = (s: Size): Size => ({ cols: Math.min(s.cols, 500), rows: Math.min(s.rows, 300) });

/** Reads GYM_TABS; anything malformed is dropped (the variable only ever comes from the previous server). */
export function parseHandover(raw: string | undefined): Handover {
  try {
    const list = JSON.parse(raw || '[]');
    if (!Array.isArray(list)) return [];
    return list
      .filter((t) => /^t\d+$/.test(t?.id) && typeof t.title === 'string' && UUID.test(t.sessionId) && okSize(t.size))
      .slice(0, MAX_TABS)
      .map((t) => ({ id: t.id, title: t.title.slice(0, 40), sessionId: t.sessionId, size: clamp(t.size) }));
  } catch {
    return [];
  }
}

/** Claude Code keeps a chat in <config dir>/projects/<folder path with dashes>/<session id>.jsonl once it has a message. */
function hasChat(sessionId: string): boolean {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  try {
    return fs.existsSync(path.join(base, 'projects', fs.realpathSync(DIR).replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`));
  } catch {
    return false;
  }
}

export function startTabs(opts: { broadcast(msg: object): void; handover: Handover }) {
  const pty = nodePty(); // throws if the native module is missing
  const tabs = new Map<string, Tab>();
  let seq = 0;

  const list = () => [...tabs.values()].map((t) => ({ id: t.id, title: t.title, live: !!t.term }));
  const announce = () => opts.broadcast({ t: 'tabs', list: list() });
  const output = (tab: Tab, d: string) => {
    tab.replay = (tab.replay + d).slice(-REPLAY_MAX);
    opts.broadcast({ t: 'term', tab: tab.id, d });
  };
  const command = () => loadConfig().paths.claude || loadConfig().coachCommand;

  /** Starts the tab's Claude Code (on his plan: a saved Claude key is the coach's alone, his call, 2026-12-20): a new chat with a known id, or that chat again once it has one. */
  function spawn(tab: Tab) {
    const id = hasChat(tab.sessionId) ? ['--resume', tab.sessionId] : ['--session-id', tab.sessionId];
    try {
      tab.term = pty.spawn(command(), [...loadConfig().tabArgs, ...id], { name: 'xterm-256color', ...tab.size, cwd: DIR, env: coachEnv() });
    } catch (e: any) {
      tab.term = null;
      output(tab, `\r\nCould not start "${command()}": ${e.message}\r\n`);
      return;
    }
    const mine = tab.term;
    mine.onData((d) => output(tab, d));
    mine.onExit(() => {
      if (tab.term !== mine) return; // killed on purpose
      tab.term = null;
      output(tab, '\r\n[Claude Code ended. Press Enter to open this chat again, or close the tab.]\r\n');
      announce();
    });
  }

  for (const h of opts.handover) {
    const tab: Tab = { ...h, term: null, replay: '' };
    tabs.set(tab.id, tab);
    seq = Math.max(seq, Number(h.id.slice(1)));
    spawn(tab);
  }

  return {
    list,
    /** A new tab at the pane's size, or null when MAX_TABS are open. */
    open(size: unknown): { id: string; title: string } | null {
      if (tabs.size >= MAX_TABS) return null;
      const used = new Set([...tabs.values()].map((t) => t.title));
      let n = 1;
      while (used.has(`Claude ${n}`)) n++;
      const tab: Tab = { id: `t${++seq}`, title: `Claude ${n}`, sessionId: crypto.randomUUID(), size: okSize(size) ? clamp(size) : { cols: 100, rows: 30 }, term: null, replay: '' };
      tabs.set(tab.id, tab);
      spawn(tab);
      announce();
      return { id: tab.id, title: tab.title };
    },
    close(id: string) {
      const tab = tabs.get(id);
      if (!tab) return;
      tabs.delete(id);
      const t = tab.term;
      tab.term = null;
      try {
        t?.kill();
      } catch {
        /* already gone */
      }
      announce();
    },
    onClientMessage(ws: WebSocket, msg: any) {
      const tab = tabs.get(msg.tab);
      if (!tab) return;
      if (msg.t === 'attach') {
        ws.send(JSON.stringify({ t: 'term-reset', tab: tab.id }));
        if (tab.replay) ws.send(JSON.stringify({ t: 'term', tab: tab.id, d: tab.replay }));
      }
      if (msg.t === 'input' && typeof msg.d === 'string') {
        if (tab.term) tab.term.write(msg.d);
        else if (msg.d.includes('\r')) {
          spawn(tab);
          announce();
        }
      }
      if (msg.t === 'resize' && okSize(msg)) {
        tab.size = clamp(msg);
        try {
          if (tab.term) resizePty(tab.term, tab.size.cols, tab.size.rows);
        } catch {
          /* the pty just exited */
        }
      }
    },
    /** True when no tab's Claude is working. `claude agents --json` reads session state from outside, as coach.ts does;
     *  a tab it does not list as idle (or an error) counts as working, so an update never cuts a tab off mid-task. */
    allIdle(): Promise<boolean> {
      const live = [...tabs.values()].filter((t) => t.term);
      if (!live.length) return Promise.resolve(true);
      return new Promise((resolve) => {
        execFile(command(), ['agents', '--json'], { env: coachEnv(), timeout: 5000 }, (err, stdout) => {
          if (err) return resolve(false);
          try {
            const agents = JSON.parse(stdout) as any[];
            resolve(live.every((t) => agents.some((a) => a.sessionId === t.sessionId && a.status === 'idle')));
          } catch {
            resolve(false);
          }
        });
      });
    },
    handover: (): Handover => [...tabs.values()].map(({ id, title, sessionId, size }) => ({ id, title, sessionId, size })),
    stop() {
      for (const tab of tabs.values()) {
        const t = tab.term;
        tab.term = null;
        try {
          t?.kill();
        } catch {
          /* already gone */
        }
      }
    },
  };
}

export type TabsApi = ReturnType<typeof startTabs>;
