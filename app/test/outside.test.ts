import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  type Outside, type Pull, loadOutside, parseCodeChefDays, parseCodeChefRecent, parseCodeforces, parseHackerRank, parseLeetCode,
  parseSmartInterviews, syncOutside,
} from '../shared/outside';
import { P, localDay, writeJson } from '../shared/store';

// local noon on a local day, in seconds: the parsers file by local day, so the tests must not depend on the time zone
const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime() / 1000;

test('codeforces: every submission is counted on its local day, verdict OK is accepted', () => {
  const r = parseCodeforces({
    status: 'OK',
    result: [
      { id: 11, creationTimeSeconds: noon(2026, 12, 11), verdict: 'OK', problem: { contestId: 4, index: 'A' } },
      { id: 10, creationTimeSeconds: noon(2026, 12, 11) - 600, verdict: 'WRONG_ANSWER' },
      { id: 9, creationTimeSeconds: noon(2026, 12, 9), verdict: 'OK', problem: { contestId: 100001, index: 'B' } },
    ],
  });
  assert.deepEqual(r.links, {
    11: { day: '2026-12-11', url: 'https://codeforces.com/problemset/problem/4/A' },
    9: { day: '2026-12-09', url: 'https://codeforces.com/gym/100001/problem/B' },
  });
  assert.deepEqual(r.days, { '2026-12-11': 2, '2026-12-09': 1 });
  assert.deepEqual(r.ac, { 11: '2026-12-11', 9: '2026-12-09' });
  assert.throws(() => parseCodeforces({ status: 'FAILED', comment: 'handle: User with handle x not found' }), /not found/);
});

test('leetcode: the calendar is filed under UTC days, and so are the accepted ones among its newest submissions', () => {
  const r = parseLeetCode(
    ['{"1768348800": 2, "1768780800": 8}', '{"1735689600": 3}'], // 14 and 19 Jan 2026, 1 Jan 2025, each at 00:00 UTC
    [ // 19 Jan 23:59:59 UTC, 14 Jan 01:00 UTC, 14 Jan 00:50 UTC
      { id: '2066248000', titleSlug: 'two-sum', timestamp: '1768867199', statusDisplay: 'Accepted' },
      { id: '2066248494', titleSlug: 'powx-n', timestamp: '1768352400', statusDisplay: 'Accepted' },
      { id: '2066248111', titleSlug: 'subsets', timestamp: '1768351800', statusDisplay: 'Wrong Answer' },
    ],
  );
  assert.deepEqual(r.days, { '2026-01-14': 2, '2026-01-19': 8, '2025-01-01': 3 });
  assert.deepEqual(r.ac, { 2066248494: '2026-01-14', 2066248000: '2026-01-19' });
  assert.deepEqual(r.links![2066248000], { day: localDay(new Date(1768867199 * 1000)), url: 'https://leetcode.com/problems/two-sum/' }); // his own day, not the UTC one
  assert.equal(r.cut, undefined); // fewer than 20 rows: the list holds every submission
  // 20 rows (the most it gives): the verdicts are whole from the day after the oldest row's UTC day
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: String(i), titleSlug: 'two-sum', timestamp: String(1768867199 - i * 3600), statusDisplay: 'Accepted' }));
  assert.deepEqual(parseLeetCode(['{"1768780800": 30}'], rows).cut, { at: (1768867199 - 19 * 3600) * 1000, from: '2026-01-20' });
  // submissions on the calendar and no list: no verdict is known, on any day
  assert.deepEqual(parseLeetCode(['{"1768780800": 30}'], null).cut, { at: Infinity, from: '9999-12-31' });
  assert.deepEqual(parseLeetCode(['{"1768780800": 30}'], []).cut, { at: Infinity, from: '9999-12-31' });
  assert.equal(parseLeetCode(['{}'], []).cut, undefined); // no submissions at all
});

const CC_ROW = (time: string, code: string, verdict: string, link: string) =>
  `<tr ><td title='${time}'> <span class='tooltips'> <i class='fa fa-clock-o'></i> <span class='tooltiptext'>${time}</span> </span> </td>` +
  `<td title='${code}'><a href='/problems/${code}' title='' target='_blank'>${code}</a></td>` +
  `<td title='(100)'><span title='${verdict}'style='display: flex;'><img src='https://cdn.codechef.com/misc/tick-icon.gif' alt='status icon'></span></td>` +
  `<td title='C++'>C++</td><td class="centered" title='View'>${link}</td></tr>`;

test('codechef: daily counts from the profile script, accepted rows from the recent table', () => {
  assert.deepEqual(
    parseCodeChefDays('<script>var userDailySubmissionsStats = [{"date":"2026-12-3","value":61}, {"date":"2026-12-9","value":7}];\nvar x = [1];</script>'),
    { '2026-12-03': 61, '2026-12-09': 7 },
  );
  assert.deepEqual(parseCodeChefDays('var userDailySubmissionsStats = [];'), {});
  assert.throws(() => parseCodeChefDays('<html>home page</html>'), /no such user/);

  const html = `<table class="dataTable"><thead> <tr> <th >Time</th><th >Problem</th><th >Result</th> </tr> </thead> <tbody> ` +
    CC_ROW('09:25 PM 09/12/26', 'CAKEQUEUE', 'time limit exceeded', `<a class = 'centered' href='/viewsolution/1407411830' target='_blank'>View</a>`) +
    CC_ROW('09:17 PM 09/12/26', 'CAKEQUEUE', 'accepted', `<a class = 'centered' href='/viewsolution/1407403590' target='_blank'>View</a>`) +
    CC_ROW('08:06 PM 03/12/26', 'SUBGCD', 'accepted', `<a class='disabled'>View</a>`) + // a practice problem: no link to the solution
    CC_ROW('08:01 PM 03/12/26', 'SUBGCD', 'partially accepted', `<a class='disabled'>View</a>`) +
    `</tbody></table><table class="problems"><tbody><tr><td><a onclick="next">next</a></td></tr></tbody></table>`;
  assert.deepEqual(parseCodeChefRecent(html), [
    { key: '09:25 PM 09/12/26 CAKEQUEUE', day: '2026-12-09', ok: false },
    { key: '09:17 PM 09/12/26 CAKEQUEUE', day: '2026-12-09', ok: true },
    { key: '08:06 PM 03/12/26 SUBGCD', day: '2026-12-03', ok: true },
    { key: '08:01 PM 03/12/26 SUBGCD', day: '2026-12-03', ok: false },
  ]);
});

test('hackerrank: day counts as given, solved challenges on the local day they were solved', () => {
  const at = new Date(2026, 11, 8, 7, 55).toISOString();
  const r = parseHackerRank({ '2026-01-23': 2, '2026-12-08': '3' }, [{ ch_slug: 'simple-array-sum', con_slug: 'master', created_at: at }]);
  assert.deepEqual(r.days, { '2026-01-23': 2, '2026-12-08': 3 });
  assert.deepEqual(r.ac, { 'master/simple-array-sum': '2026-12-08' });
});

test('smartinterviews: the heat map keys are dates in words; only Accepted counts as accepted', () => {
  const at = new Date(2026, 11, 12, 16, 44).toISOString();
  const r = parseSmartInterviews({
    userSubmissionsHeatMapData: { 'Thu Nov 12 2026': 13, 'Wed Dec 2 2026': 8, 'not a day': 4 },
    recentSubmissions: [
      { submittedAt: at, problemId: 'p1', verdict: 'Accepted', contestSlug: 'primary', problemSlug: 'tower-of-hanoi' },
      { submittedAt: at, problemId: 'p2', verdict: 'Partially Accepted' },
      { submittedAt: at, problemId: 'p3', verdict: 'Wrong' },
    ],
  });
  assert.deepEqual(r.days, { '2026-11-12': 13, '2026-12-02': 8 });
  assert.deepEqual(r.ac, { [`p1@${at}`]: '2026-12-12' });
  assert.deepEqual(r.links, { [`p1@${at}`]: { day: '2026-12-12', url: 'https://hive.smartinterviews.in/contests/primary/problems/tower-of-hanoi' } });
  assert.equal(r.cut, undefined); // fewer than 10 rows: every submission
  // 10 rows (the most it gives): the verdicts are whole from the day after the oldest row's local day
  const ten = parseSmartInterviews({
    userSubmissionsHeatMapData: { 'Sat Dec 12 2026': 12 },
    recentSubmissions: Array.from({ length: 10 }, (_, i) => ({ submittedAt: new Date(2026, 11, 12, 10, 30 - i).toISOString(), problemId: `p${i}`, verdict: 'Wrong' })),
  });
  assert.deepEqual(ten.cut, { at: new Date(2026, 11, 12, 10, 21).getTime(), from: '2026-12-13' });
});

test('sync: merges into the file, keeps old days when a platform fails, starts over on a new handle, drops an unlinked platform', async () => {
  const config = (platforms: object) => writeJson(P.config(), { platforms });
  const pulls: Record<string, (handle: string, since: string | null) => Promise<Pull>> = {
    codeforces: async () => ({ days: { '2026-12-10': 3, '2026-12-11': 1 }, ac: { 5: '2026-12-11' }, links: { 5: { day: '2026-12-11', url: 'u5' } } }),
    leetcode: async () => { throw new Error('HTTP 403'); },
    codechef: async () => { throw new Error('never asked'); },
  };
  const before: Outside = {
    codeforces: { handle: 'someone', at: '2026-12-10T09:00:00+05:30', error: null, days: { '2026-12-01': 2, '2026-12-10': 1 }, ac: { 4: '2026-12-01' }, acFrom: null, links: { 4: { day: '2026-12-01', url: 'u4' } } },
    leetcode: { handle: 'someone', at: '2026-12-10T09:00:00+05:30', error: null, days: { '2026-07-13': 1 }, ac: {}, acFrom: '2026-06-21' },
    codechef: { handle: 'gone', at: '2026-12-10T09:00:00+05:30', error: null, days: { '2026-12-03': 61 }, ac: {}, acFrom: null },
  };
  config({ codeforces: 'someone', leetcode: ' someone ', hackerrank: '' });
  writeJson(P.data('outside.json'), before);

  const seen: [string, string | null][] = [];
  const out = await syncOutside({ ...pulls, codeforces: async (h: string, since: string | null) => { seen.push([h, since]); return pulls.codeforces(h, since); } } as never);
  assert.deepEqual(seen, [['someone', localDay('2026-12-10T09:00:00+05:30')]]); // the fetcher is told the day of the last good sync
  assert.deepEqual(Object.keys(out), ['codeforces', 'leetcode']); // codechef has no handle now, hackerrank an empty one
  assert.deepEqual(out.codeforces!.days, { '2026-12-01': 2, '2026-12-10': 3, '2026-12-11': 1 }); // old day kept, a re-read day replaced
  assert.deepEqual(out.codeforces!.ac, { 4: '2026-12-01', 5: '2026-12-11' });
  assert.deepEqual(Object.keys(out.codeforces!.links!), ['4', '5']); // known pages are kept
  assert.equal(out.codeforces!.error, null);
  assert.notEqual(out.codeforces!.at, before.codeforces!.at);
  assert.equal(out.codeforces!.acFrom, null); // the whole list was read
  assert.deepEqual(out.leetcode, { ...before.leetcode, error: 'HTTP 403' }); // its days, its last good time and what is known of its accepted stay
  assert.deepEqual(loadOutside(), out);

  // a new handle: none of the old account's days may stay
  config({ codeforces: 'other' });
  const next = await syncOutside({ ...pulls, codeforces: async () => ({ days: { '2026-12-12': 1 }, ac: {} }) } as never);
  assert.deepEqual(next.codeforces!.days, { '2026-12-12': 1 });
  assert.deepEqual(next.codeforces!.ac, {});
  assert.equal(next.codeforces!.handle, 'other');

  // no platform linked: the file empties, and nothing is fetched
  config({});
  assert.deepEqual(await syncOutside(pulls as never), {});
  fs.rmSync(P.config());
  fs.rmSync(P.data('outside.json'));
});

test('sync: a short list of verdicts is whole from its oldest day, stays so while each list reaches back to the sync before, and starts again after a gap', async () => {
  writeJson(P.config(), { platforms: { leetcode: 'someone' } });
  let cut: Pull['cut'];
  const pulls = { leetcode: async () => ({ days: { '2026-12-01': 5 }, ac: {}, cut }) } as never;

  cut = { at: Date.now() - 3 * 864e5, from: '2026-12-10' }; // the first sync
  let out = await syncOutside(pulls);
  assert.equal(out.leetcode!.acFrom, '2026-12-10');

  cut = { at: Date.parse(out.leetcode!.at!), from: '2026-12-12' }; // its oldest row was made when the last sync began: no gap
  out = await syncOutside(pulls);
  assert.equal(out.leetcode!.acFrom, '2026-12-10');

  cut = { at: Date.parse(out.leetcode!.at!) + 1, from: '2026-12-13' }; // its oldest row is newer than the last sync: rows between may be lost
  out = await syncOutside(pulls);
  assert.equal(out.leetcode!.acFrom, '2026-12-13');

  cut = { at: Infinity, from: '9999-12-31' }; // the platform gave no list
  out = await syncOutside(pulls);
  assert.equal(out.leetcode!.acFrom, '9999-12-31');

  cut = undefined; // the list holds every submission
  out = await syncOutside(pulls);
  assert.equal(out.leetcode!.acFrom, null);
  fs.rmSync(P.config());
  fs.rmSync(P.data('outside.json'));
});
