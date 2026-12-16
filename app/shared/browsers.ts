// The browsers the gym can read a LeetCode login from (server/lc-cookies.py finds them by these ids), and how to open a page
// in one of them: after an ended login, "sign in again" only helps in the browser the gym reads (owner, 2026-12-16).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const BROWSERS: { id: string; name: string; bins: string[]; mac: string }[] = [
  { id: 'brave', name: 'Brave', bins: ['brave-browser', 'brave'], mac: 'Brave Browser' },
  { id: 'chrome', name: 'Chrome', bins: ['google-chrome', 'google-chrome-stable'], mac: 'Google Chrome' },
  { id: 'edge', name: 'Edge', bins: ['microsoft-edge', 'microsoft-edge-stable'], mac: 'Microsoft Edge' },
  { id: 'firefox', name: 'Firefox', bins: ['firefox'], mac: 'Firefox' },
  { id: 'vivaldi', name: 'Vivaldi', bins: ['vivaldi', 'vivaldi-stable'], mac: 'Vivaldi' },
  { id: 'opera', name: 'Opera', bins: ['opera'], mac: 'Opera' },
  { id: 'arc', name: 'Arc', bins: [], mac: 'Arc' },
  { id: 'zen', name: 'Zen', bins: ['zen-browser', 'zen'], mac: 'Zen' },
  { id: 'librewolf', name: 'LibreWolf', bins: ['librewolf'], mac: 'LibreWolf' },
  { id: 'chromium', name: 'Chromium', bins: ['chromium', 'chromium-browser'], mac: 'Chromium' },
];
export const browserName = (id: string) => BROWSERS.find((b) => b.id === id)?.name ?? 'your browser';

/** The command that opens `url` in that browser, or in the default one when it is not known or not on the PATH. */
export function openCommand(url: string, id?: string, platform = process.platform, PATH = process.env.PATH ?? ''): [string, string[]] {
  const b = BROWSERS.find((x) => x.id === id);
  if (platform === 'darwin') return ['open', b ? ['-a', b.mac, url] : [url]];
  const bin = b?.bins.find((x) => PATH.split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, x))));
  return bin ? [bin, [url]] : ['xdg-open', [url]];
}

export function openInBrowser(url: string, id?: string) {
  const [cmd, args] = openCommand(url, id);
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
