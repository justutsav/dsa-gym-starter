// A newer DSA Gym on GitHub (the laptop app's releases, tags vX.Y.Z) with an .apk (iPhone: an .ipa) attached. The sheet
// opens by itself once per version (closing it, however, keeps that version closed); "Check for updates" opens it again.
// Android downloads the .apk inside the app and asks Android's installer (Alarms.install); an iPhone installs no app from a
// link, so its button opens the release page. In a browser (vite dev, test/ui/check-phone.js) GitHub is never asked:
// localStorage 'phone.release' stands in for its answer.
import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alarms } from './alarms';
import { Sheet } from './Sheet';

declare const __APP_VERSION__: string; // versionName in android/app/build.gradle (vite.config.mts)
declare const __REPO__: string; // "owner/name" from the laptop app's package.json repository

export interface Rel { version: string; url: string; page: string; notes: string } // url: the .apk (iPhone: the release page)
export type Check = 'idle' | 'checking' | 'latest' | 'failed';
/** the download's state lives here, so a sheet closed during it shows the running one when it opens again */
export interface Update {
  rel: Rel | null; sheet: boolean; check: Check;
  look(): void; // Check for updates: opens the sheet even for a version closed before
  dismiss(): void;
  part: number | null; // the download's share, 0 to 1; null when not downloading
  failure: { reason: string } | null;
  go(): void; // Update now
}

const IOS = Capacitor.getPlatform() === 'ios';
const DAY = 86400000;
const LATER = 'phone.updateLater';

/** -1, 0 or 1, part by part as numbers (shared/updates.ts compareVersions on the laptop). */
export function compareVersions(a: string, b: string): number {
  const p = (v: string) => v.replace(/^v/, '').split('.').slice(0, 3).map((n) => parseInt(n, 10) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

/** The "- " or "* " lines under "## Phone" (any case) up to the next heading: at most four */
export function news(notes: string): string[] {
  const out: string[] = [];
  let on = false;
  for (const raw of notes.split('\n')) {
    const l = raw.trim();
    if (/^#+\s/.test(l)) { on = /^#+\s*phone\s*$/i.test(l); continue; }
    const m = /^[-*]\s+(.*\S)/.exec(l);
    if (on && m) out.push(m[1].replace(/\*\*|`/g, ''));
  }
  return out.slice(0, 4);
}

function parse(j: any): Rel | null {
  const tag = String(j?.tag_name ?? '');
  const file = (j?.assets ?? []).find((a: any) => (IOS ? /\.ipa$/i : /\.apk$/i).test(a?.name ?? '') && /^https:\/\//.test(a?.browser_download_url ?? ''));
  const page = String(j?.html_url || (__REPO__ ? `https://github.com/${__REPO__}/releases/tag/${tag}` : ''));
  return /^v\d+\.\d+\.\d+$/.test(tag) && file
    ? { version: tag.slice(1), url: IOS ? page : file.browser_download_url, page, notes: String(j.body ?? '') }
    : null;
}

async function latest(): Promise<Rel | null> {
  if (!Capacitor.isNativePlatform()) return parse(JSON.parse(localStorage.getItem('phone.release') ?? 'null'));
  if (!__REPO__) return null;
  const r = await fetch(`https://api.github.com/repos/${__REPO__}/releases/latest`, { headers: { accept: 'application/vnd.github+json' } });
  if (r.status === 404) return null; // no release yet
  if (!r.ok) throw new Error(`HTTP ${r.status}`); // 403: rate limited
  return parse(await r.json());
}

/** Looks at GitHub when the app opens and when it comes back after a day; look() checks now (Check for updates). */
export function useUpdate(): Update {
  const [rel, setRel] = useState<Rel | null>(null);
  const [sheet, setSheet] = useState(false);
  const [check, setCheck] = useState<Check>('idle');
  /** a release newer than this app: remember it, and open the sheet unless its version was closed (or asked for) */
  const found = useCallback((r: Rel | null, asked: boolean): boolean => {
    setRel(r);
    const newer = !!r && compareVersions(r.version, __APP_VERSION__) > 0;
    if (r && newer && (asked || localStorage.getItem(LATER) !== r.version)) setSheet(true);
    return newer;
  }, []);
  const look = useCallback(() => {
    setCheck('checking');
    latest().then((r) => setCheck(found(r, true) ? 'idle' : 'latest'), () => setCheck('failed'));
  }, [found]);

  useEffect(() => {
    let at = 0;
    const auto = () => {
      if (Date.now() - at < DAY) return;
      at = Date.now();
      latest().then((r) => found(r, false), () => {}); // offline: quiet, asked again next time
    };
    auto();
    const back = () => { if (document.visibilityState === 'visible') auto(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [found]);

  const dismiss = useCallback(() => {
    if (rel) localStorage.setItem(LATER, rel.version);
    setSheet(false);
  }, [rel]);

  const [part, setPart] = useState<number | null>(null);
  const [failure, setFailure] = useState<{ reason: string } | null>(null);
  const busy = useRef(false); // one download at a time, however often the button is tapped
  const go = useCallback(() => {
    if (!rel || busy.current) return;
    busy.current = true;
    setFailure(null);
    setPart(0);
    const listening = Alarms.addListener('install', (p) => setPart(p.part));
    Alarms.install({ url: rel.url })
      .then(() => setPart(null), (e) => { setPart(null); setFailure({ reason: String(e?.message ?? '') }); })
      .finally(() => { busy.current = false; listening.then((l) => l.remove()); });
  }, [rel]);
  return { rel, sheet, check, look, dismiss, part, failure, go };
}

export const Mark = ({ size = 28 }: { size?: number }) => (
  <svg className="ph-mark" style={{ width: size, height: size }} viewBox="0 0 32 32" aria-hidden="true">
    <rect className="ph-mark-out" x="4" y="14.5" width="24" height="3" rx="1.5" /><rect className="ph-mark-out" x="5" y="10" width="4" height="12" rx="1.5" />
    <rect className="ph-mark-out" x="23" y="10" width="4" height="12" rx="1.5" />
    <rect className="ph-mark-in" x="10.5" y="6" width="4.5" height="20" rx="1.5" /><rect className="ph-mark-in" x="17" y="6" width="4.5" height="20" rx="1.5" />
  </svg>
);

/** Update A: the mark, the version, Update now; Later and What's new side by side; What's new unfolds above the buttons */
export function UpdateSheet({ u, rel }: { u: Update; rel: Rel }) {
  const [more, setMore] = useState(false);
  const lines = news(rel.notes);
  const { part, failure, go } = u;
  const pct = part === null ? 0 : Math.round(part * 100);
  return (
    <Sheet label="Update available" onClose={u.dismiss}>
      {(close) => (
        <div className="ph-up">
          <span className="ph-up-tile"><Mark size={36} /></span>
          <h2 className="ph-sheet-title">Update available</h2>
          <p>Version {rel.version} is ready.</p>
          {more && <ul className="ph-news">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}
          {IOS ? (
            <a className="ph-btn ph-btn-primary ph-up-go" href={rel.page}>Open the release page</a>
          ) : (
            <>
              {failure && <p className="ph-up-alert" role="alert">{failure.reason ? `Download failed: ${failure.reason}.` : 'Download failed.'}</p>}
              <button type="button" className={`ph-btn ph-btn-primary ph-up-go${part !== null ? ' is-loading' : ''}`} disabled={part !== null} onClick={go}>
                {part !== null && <i style={{ transform: `scaleX(${part})` }} />}
                <span>{part !== null ? `Downloading ${pct}%` : failure ? 'Try again' : 'Update now'}</span>
              </button>
              {/* not inside the button: Android reads a button that holds a live region as one without a name */}
              <p className="ph-sr" role="status">{part !== null ? 'Downloading' : ''}</p>
              {failure && <a className="ph-up-link" href={rel.page}>Open the release page</a>}
            </>
          )}
          <div className="ph-up-foot">
            <button type="button" className="ph-btn" onClick={close}>Later</button>
            {lines.length > 0 && <button type="button" className="ph-btn" aria-expanded={more} onClick={() => setMore(!more)}>What&apos;s new</button>}
          </div>
        </div>
      )}
    </Sheet>
  );
}
