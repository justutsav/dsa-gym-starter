// A YouTube video in the app: a picture (through our own server) that plays in place from www.youtube-nocookie.com, the one
// outside site the page policy lets into a frame. Weekly draws it with React; Markdown.tsx turns a YouTube link that has a
// line to itself into a card of plain HTML (videoCards) and plays it on a click (playCard).
import { Play } from './icons';
import './video.css';

const frame = (id: string, title: string, from = '') => ({
  src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&enablejsapi=1${from && `&start=${parseInt(from)}`}`,
  title,
  allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
  allowFullscreen: true,
  referrerPolicy: 'strict-origin-when-cross-origin' as const, // YouTube plays nothing for a page that does not say who it is
});
/** Views stay mounted while they are hidden: a video he cannot see must not go on talking. */
function pauseWhenHidden(f: HTMLIFrameElement) {
  const o = new ResizeObserver(([e]) => {
    if (!e.contentRect.width) f.contentWindow?.postMessage('{"event":"command","func":"pauseVideo","args":""}', 'https://www.youtube-nocookie.com');
  });
  o.observe(f);
  return () => o.disconnect();
}

export const VideoFrame = ({ id, title }: { id: string; title: string }) => <iframe className="vid-frame" ref={pauseWhenHidden} {...frame(id, title)} />;
export function VideoPic({ id, len }: { id: string; len?: string }) {
  return (
    <span className="vid-pic">
      <img src={`/api/yt/${id}`} alt="" draggable="false" loading="lazy" />
      <span className="vid-play" aria-hidden="true"><Play /></span>
      {len && <span className="vid-len num">{len}</span>}
    </span>
  );
}

// ---- in Markdown ----

const YT = 'https?://(?:www\\.|m\\.)?(?:youtu\\.be/|youtube\\.com/(?:watch\\?(?:[^"#]*&amp;)?v=|shorts/|live/))([\\w-]{11})(?![\\w-])[^"]*';
// the link, then nothing or "· channel, length": a sentence that only begins with a link stays a sentence
const ALONE = new RegExp(`(?<=^|\\n|<p>|<li>|<br>)<a href="(${YT})"[^>]*>([^\\n]*?)</a>[ \\t]*(?:[·•|–—-][ \\t]*([^<\\n]*))?(?=\\n|</p>|</li>|<br>|$)`, 'g');
const quoted = (s: string) => s.replace(/"/g, '&quot;');
/** Takes and gives sanitised HTML: every part it reuses is escaped already. */
export const videoCards = (html: string) => html.replace(ALONE, (_m, href: string, id: string, text: string, by = '') => {
  const words = text.replace(/<[^>]+>/g, '').trim();
  const title = !words || /^https?:/.test(words) ? 'YouTube video' : words;
  const from = /[?;]t=(\d+)s?(?![\dhm])/.exec(href)?.[1] ?? ''; // a link into the middle of a video
  return `<span class="vid-card" data-yt="${id}" data-from="${from}"><button type="button" aria-label="Play: ${quoted(title)}">`
    + `<span class="vid-pic"><img src="/api/yt/${id}" alt="" draggable="false"><span class="vid-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 4v16l14-8z"/></svg></span></span>`
    + `<span class="vid-what"><b>${title}</b>${by.trim() ? `<small>${by.trim()}</small>` : ''}</span></button></span>`;
});
/** A click inside a card: the player takes the place of its picture. */
export function playCard(target: Element): boolean {
  const card = target.closest<HTMLElement>('.vid-card'), button = target.closest('.vid-card > button');
  if (!card || !button) return false;
  const what = button.querySelector('.vid-what')!;
  const { yt = '', from = '' } = card.dataset;
  const f = Object.assign(document.createElement('iframe'), { className: 'vid-frame', ...frame(yt, what.querySelector('b')!.textContent!, from) });
  const foot = what.cloneNode(true) as HTMLElement;
  const out = Object.assign(document.createElement('a'), { href: `https://youtu.be/${encodeURIComponent(yt)}`, textContent: 'On YouTube' }); // the way out when YouTube refuses to play it here
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-sm', textContent: 'Close' });
  close.onclick = () => { card.classList.remove('is-playing'); card.replaceChildren(button); (button as HTMLElement).focus({ preventScroll: true }); };
  foot.append(out, close);
  card.replaceChildren(f, foot);
  card.classList.add('is-playing');
  pauseWhenHidden(f);
  f.focus();
  return true;
}
