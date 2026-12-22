// YouTube without an account or a key: its own search pages carry their results as JSON. The coach searches with
// `gym videos`, first in the channel he likes (`gym channel`). Every video listed was checked to exist and to be allowed
// to play outside YouTube. data/youtube.json keeps the channel and the videos found, so a week plan needs no second read.
import { SiteError, get } from './outside';
import { P, readJson, writeJson } from './store';

export interface Video { id: string; title: string; by: string; len: string }
export interface Channel { id: string; name: string }
interface Shelf { channel: Channel | null; videos: Record<string, Video> }

const file = () => P.data('youtube.json');
/** A broken file counts as an empty one: boot reads it. */
export function loadShelf(): Shelf {
  try {
    const s = readJson<Partial<Shelf>>(file(), {});
    return { channel: s.channel ?? null, videos: s.videos ?? {} };
  } catch {
    return { channel: null, videos: {} };
  }
}

/** The id in a YouTube link, or a bare id. */
export function videoId(ref: string): string | null {
  return /^[\w-]{11}$/.exec(ref)?.[0]
    ?? /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(ref)?.[1] ?? null;
}

// ---- reading its pages ----

const HEADERS = { 'accept-language': 'en', cookie: 'SOCS=CAI' }; // English, and past the consent page
function pageData(html: string): unknown {
  const m = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html);
  if (!m) throw new SiteError('its page has changed, so the search cannot be read', 'down');
  return JSON.parse(m[1]);
}
/** Every value under `key`, however deep, in the page's order. */
function under(o: unknown, key: string, out: any[] = []): any[] {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) k === key ? out.push(v) : under(v, key, out);
  return out;
}
const words = (t: any) => String(t?.simpleText ?? t?.runs?.map((r: any) => r.text).join('') ?? '');

/** The videos of a search page. One without a length is live or announced: left out. */
export function parseVideos(html: string, by = ''): Video[] {
  return under(pageData(html), 'videoRenderer')
    .map((v) => ({ id: String(v.videoId), title: words(v.title), by: words(v.ownerText) || by, len: words(v.lengthText) }))
    .filter((v) => videoId(v.id) && v.title && v.len);
}
export function parseChannel(html: string): Channel | null {
  const c = under(pageData(html), 'channelRenderer')[0];
  return c?.channelId ? { id: String(c.channelId), name: words(c.title) } : null;
}

const page = async (url: string) => (await get(url, { headers: HEADERS })).text();
export async function findChannel(name: string): Promise<Channel> {
  const c = parseChannel(await page(`https://www.youtube.com/results?search_query=${encodeURIComponent(name)}&sp=EgIQAg%3D%3D`));
  if (!c) throw new Error(`YouTube shows no channel for "${name}" (or its page has changed)`);
  return c;
}
export async function setChannel(name: string): Promise<Channel> {
  const channel = await findChannel(name);
  writeJson(file(), { ...loadShelf(), channel });
  return channel;
}

/** What YouTube says of a video, or null: it is gone, private, or may not be played on another page. */
async function embeddable(id: string): Promise<{ title: string; by: string } | null> {
  try {
    const j: any = await (await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)).json();
    return { title: String(j.title), by: String(j.author_name) };
  } catch (e) {
    if (e instanceof SiteError && e.kind === 'refused') return null;
    throw e;
  }
}

/** Searches in `channel` (a name), else in the one he likes, else in all of YouTube. A link instead of words: that video. */
export async function findVideos(q: string, channel?: string): Promise<{ where: Channel | null; videos: Video[] }> {
  const shelf = loadShelf();
  const id = /^https?:/.test(q) ? videoId(q) : null;
  let where: Channel | null = null;
  let found: Video[];
  if (id) found = [{ id, title: '', by: '', len: '' }];
  else {
    where = channel ? await findChannel(channel) : shelf.channel;
    found = parseVideos(await page(where
      ? `https://www.youtube.com/channel/${where.id}/search?query=${encodeURIComponent(q)}`
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`), where?.name).slice(0, 8);
  }
  const seen = await Promise.allSettled(found.map((v) => embeddable(v.id)));
  const failed = seen.find((r) => r.status === 'rejected');
  if (failed && !seen.some((r) => r.status === 'fulfilled')) throw failed.reason;
  const videos = found.flatMap((v, i) => {
    const r = seen[i], s = r.status === 'fulfilled' && r.value; // one that could not be checked is left out
    return s ? [{ ...v, title: v.title || s.title, by: v.by || s.by }] : [];
  }).slice(0, 6);
  if (videos.length) {
    const now = loadShelf(); // read again: the search took a second
    writeJson(file(), { ...now, videos: { ...now.videos, ...Object.fromEntries(videos.map((v) => [v.id, v])) } });
  }
  return { where, videos };
}
