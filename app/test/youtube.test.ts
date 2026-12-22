import './env';
import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { initGym } from '../launcher/init';
import { findVideos, loadShelf, parseChannel, parseVideos, setChannel, videoId } from '../shared/youtube';

before(() => { initGym(); });
const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

const html = (data: object) => `<script>var ytInitialData = ${JSON.stringify(data)};</script><script>var other = {};</script>`;
const video = (id: string, title: string, len?: string, by?: string) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, ...(len && { lengthText: { simpleText: len } }), ...(by && { ownerText: { runs: [{ text: by }] } }) } });
const A = 'DKCbsiDBN6c', B = 'kyLxTdsT8ws', LIVE = 'aaaaaaaaaaa';
/** YouTube as the app reads it: [part of the address, status, body]. */
const youtube = (...answers: [string, number, string][]) => {
  const asked: string[] = [];
  globalThis.fetch = (async (u: any) => {
    asked.push(String(u));
    const a = answers.find(([part]) => String(u).includes(part));
    if (!a) throw new Error(`unexpected request: ${u}`);
    return new Response(a[2], { status: a[1] });
  }) as typeof fetch;
  return asked;
};

test('the id of a video is read from every kind of link, and from nothing else', () => {
  for (const ref of [A, `https://youtu.be/${A}?t=30`, `https://www.youtube.com/watch?v=${A}`, `https://www.youtube.com/watch?list=PL1&v=${A}&t=4`, `https://m.youtube.com/shorts/${A}`]) assert.equal(videoId(ref), A, ref);
  for (const ref of ['backtracking', `https://evil.example/watch?v=${A}`, `https://www.youtube.com/watch?v=${A}x`, `x ${A}`, '']) assert.equal(videoId(ref), null, ref);
});

test('a search page gives its videos in order; a live one, which has no length, is left out', () => {
  const page = html({ a: [{ b: video(A, 'Introduction to Backtracking', '8:15', 'Abdul Bari') }, video(LIVE, 'Live now'), video(B, 'Sum of Subsets', '12:19')] });
  assert.deepEqual(parseVideos(page, 'Channel'), [{ id: A, title: 'Introduction to Backtracking', by: 'Abdul Bari', len: '8:15' }, { id: B, title: 'Sum of Subsets', by: 'Channel', len: '12:19' }]);
  assert.throws(() => parseVideos('<html>something else</html>'), /page has changed/);
  assert.equal(parseChannel(html({})), null);
});

test('the channel he likes is remembered and searched; a video that is gone or may not be embedded is not listed', async () => {
  const CH = 'UCZCFT11CWBi3MHNlGf019nw';
  const asked = youtube(
    ['&sp=', 200, html({ channelRenderer: { channelId: CH, title: { simpleText: 'Abdul Bari' } } })],
    [`/channel/${CH}/search`, 200, html({ x: [video(A, 'Introduction to Backtracking', '8:15'), video(B, 'Gone', '1:00')] })],
    [`oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${A}`)}`, 200, JSON.stringify({ title: 'x', author_name: 'Abdul Bari' })],
    ['oembed', 401, 'Unauthorized'],
  );
  assert.deepEqual(await setChannel('abdul bari'), { id: CH, name: 'Abdul Bari' });
  const r = await findVideos('backtracking & more');
  assert.deepEqual(r, { where: { id: CH, name: 'Abdul Bari' }, videos: [{ id: A, title: 'Introduction to Backtracking', by: 'Abdul Bari', len: '8:15' }] });
  assert.ok(asked.some((u) => u.endsWith('/search?query=backtracking%20%26%20more')));
  assert.deepEqual(Object.keys(loadShelf().videos), [A]);
  assert.equal(loadShelf().channel?.name, 'Abdul Bari');
});

test('a link gives that one video; YouTube being down is an error, not "no videos"', async () => {
  youtube(['oembed', 200, JSON.stringify({ title: 'Ordered Set', author_name: 'Priyansh' })]);
  assert.deepEqual((await findVideos(`https://youtu.be/${B}`)).videos, [{ id: B, title: 'Ordered Set', by: 'Priyansh', len: '' }]);
  youtube(['oembed', 503, 'busy']);
  await assert.rejects(findVideos(`https://youtu.be/${B}`), /trouble on its side/);
});

test('one video that cannot be checked is left out; the others are listed', async () => {
  youtube(
    ['/search?query=', 200, html({ x: [video(A, 'Good', '8:15'), video(B, 'Not checked', '1:00')] })],
    [`oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${A}`)}`, 200, JSON.stringify({ title: 'x', author_name: 'y' })],
    ['oembed', 503, 'busy'],
  );
  assert.deepEqual((await findVideos('anything')).videos.map((v) => v.id), [A]);
});
