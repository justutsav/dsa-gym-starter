import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { parseLeetCodeContests, parseMaintenance, syncContests } from '../shared/contests';
import { gqlData, lcTrouble, waitForVerdict } from '../shared/leetcode';
import { getJson, lcMaintenance, loadOutside, syncOutside } from '../shared/outside';
import { APP_DIR, P, writeJson } from '../shared/store';

// No request leaves this file: fetch is replaced in every test that needs an answer.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; writeJson(P.data('contests.json'), { at: null, errors: {}, list: [] }); });
const answer = (body: string, status = 200, headers: Record<string, string> = {}, url = '') => {
  globalThis.fetch = (async () => Object.defineProperty(new Response(body, { status, headers }), 'url', { value: url })) as typeof fetch;
};
const noAnswer = (code: string) => { globalThis.fetch = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code } }); }) as typeof fetch; };
const said = async (signedIn = false) => getJson('https://leetcode.com/x').then(() => 'fine', (e) => lcTrouble(e, signedIn).message);
const page = (title: string, body = '') => `<!DOCTYPE html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const DOWN = /\nIt is not your code or this app\. /;

test('each LeetCode failure names its own cause first, then what to do', async () => {
  noAnswer('ENOTFOUND');
  assert.match(await said(), /^LeetCode: this computer is offline\nCheck the internet/);
  noAnswer('ECONNRESET');
  assert.match(await said(), /^LeetCode: could not connect \(ECONNRESET\)\nIt is not your code/);
  globalThis.fetch = (async () => { throw new DOMException('timed out', 'TimeoutError'); }) as typeof fetch;
  assert.match(await said(), /^LeetCode: no answer in 20 s\n/);

  answer(page('502 Bad Gateway'), 502);
  assert.match(await said(), /^LeetCode: trouble on its side \(HTTP 502\)\n/);
  assert.match(await said(), DOWN);
  answer(page('Down', '<p>We are under scheduled maintenance.</p>'), 503);
  assert.match(await said(), /^LeetCode: down for maintenance\n/);
  answer(page('LeetCode - Maintenance'));
  assert.match(await said(), /^LeetCode: down for maintenance\n/);
  answer(page('LeetCode'), 200, {}, 'https://leetcode.com/maintenance/');
  assert.match(await said(), /^LeetCode: down for maintenance\n/);
  answer(page('Log in', '<p>LeetCode will undergo scheduled maintenance tomorrow</p>')); // an ordinary page that only announces one
  assert.match(await said(), /^LeetCode: a web page came instead of data\n/);

  // 403 twice, two causes: the bot check, and an ended login (499 is what LeetCode sends for that one)
  answer(page('Just a moment...'), 403, { 'cf-mitigated': 'challenge' });
  assert.match(await said(true), /^LeetCode: its bot check stopped the request \(HTTP 403\)\nOpen leetcode\.com/);
  answer(page('403 Forbidden'), 499);
  assert.match(await said(true), /^LeetCode: your login has ended\nSign in/);
  assert.match(await said(false), /^LeetCode: it refused the request \(HTTP 499\)\n/); // an import carries no login
  answer('{}', 429);
  assert.match(await said(), /^LeetCode: too many requests for now \(HTTP 429\)\nWait a minute/);
  answer('{"errors":[{"message":"Cannot query field \\"x\\"."}]}', 400);
  assert.match(await said(), /^LeetCode: Cannot query field "x"\. \(HTTP 400\)\n/);
});

test('an empty GraphQL answer is LeetCode failing, not a missing problem', () => {
  assert.deepEqual(gqlData({ data: { question: null } }), { question: null }); // really no such problem
  assert.throws(() => gqlData({ data: null }), /^Error: LeetCode: an empty answer\n/);
  assert.throws(() => gqlData({ errors: [{ message: 'upstream timed out' }], data: { question: null } }), /trouble on its side \(upstream timed out\)/);
});

test("LeetCode's own notice: read from its banner, and named in an error while it covers the moment", async () => {
  const notice = parseMaintenance(JSON.parse(fs.readFileSync(path.join(APP_DIR, 'test', 'fixtures', 'leetcode-notice.json'), 'utf8')));
  assert.deepEqual(notice, { start: '2026-12-16T22:00:00.000Z', minutes: 30 });
  assert.equal(parseMaintenance({ data: { siteAnnouncements: [{ title: 'Maintenance', content: 'soon' }] } }), null);
  assert.equal(parseMaintenance({}), null);

  const start = Date.parse(notice!.start), M = 60000;
  writeJson(P.data('contests.json'), { at: null, errors: {}, list: [], maintenance: notice });
  assert.deepEqual([start - 11 * M, start, start + 100 * M, start + 151 * M].map((t) => !!lcMaintenance(t)), [false, true, true, false]);

  writeJson(P.data('contests.json'), { at: null, errors: {}, list: [], maintenance: { start: new Date(Date.now() - 5 * M).toISOString(), minutes: 30 } });
  answer(page('503'), 503);
  assert.match(await said(), /^LeetCode: down for maintenance \(its notice: \d+ [A-Z][a-z]{2} \d\d:\d\d, about 30 minutes\)\n/);
  noAnswer('ENOTFOUND');
  assert.match(await said(), /this computer is offline/); // his own connection is not their maintenance
});

test('a sync keeps the notice and the contests when LeetCode fails, and says why', async () => {
  const later = { platform: 'leetcode', id: 'w', name: 'Weekly', start: new Date(Date.now() + 3600000).toISOString(), minutes: 90, rated: true, url: '' };
  const notice = { start: new Date(Date.now() - 60000).toISOString(), minutes: 30 };
  const lists = { leetcode: async () => parseLeetCodeContests({ data: null }) };
  const first = await syncContests({ leetcode: async () => [later] }, Date.now(), async () => notice);
  assert.deepEqual(first.maintenance, notice);
  const down = await syncContests(lists, Date.now(), async () => { throw new Error('down'); });
  assert.deepEqual(down.list.map((c) => c.id), ['w']);
  assert.deepEqual(down.maintenance, notice);
  assert.match(down.errors.leetcode, /^down for maintenance \(its notice/);

  // the profile sync: an empty answer is not "no such user"
  writeJson(P.config(), { platforms: { leetcode: 'someone' } });
  answer('{"data":null}');
  await syncOutside();
  assert.match(loadOutside().leetcode!.error!, /^down for maintenance/);
  answer('{"errors":[{"message":"That user does not exist."}],"data":{"matchedUser":null}}');
  await syncOutside();
  assert.equal(loadOutside().leetcode!.error, 'That user does not exist.');
});

test('waiting for a verdict survives a failed answer; five in a row end it and say the code did arrive', async () => {
  let n = 0;
  const r = await waitForVerdict(async () => { if (++n === 2) throw new Error('HTTP 502'); return n < 4 ? { state: 'PENDING' } : { state: 'SUCCESS', status_code: 10 }; }, 1);
  assert.equal(r.status_code, 10);
  n = 0;
  await assert.rejects(waitForVerdict(async () => { n++; throw new Error('HTTP 502'); }, 1), /^Error: LeetCode: no verdict came \(HTTP 502\)\nIt did take your code/);
  assert.equal(n, 5);
});

test('a private SmartInterviews profile: the sync says which switch opens it, and keeps the days', async () => {
  const held = { handle: 'someone', at: '2026-12-14T15:26:54+05:30', error: null, days: { '2026-12-14': 3 }, ac: {}, acFrom: null };
  writeJson(P.config(), { platforms: { smartinterviews: 'someone' } });
  writeJson(P.data('outside.json'), { smartinterviews: held });
  answer('{"status":false,"message":"This profile is private and cannot be accessed.","data":{}}', 404); // its answer on 2026-12-16
  assert.deepEqual((await syncOutside()).smartinterviews, { ...held, error: 'your profile there is private; turn on "Public Profile" at hive.smartinterviews.in/profile' });
  answer('{"status":false,"message":"User someone does not exist.","data":{}}', 400);
  assert.equal((await syncOutside()).smartinterviews!.error, 'User someone does not exist. (HTTP 400)');
});
