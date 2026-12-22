import './env';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { chatDays, chatIndex, isoWeek, logAnswer, logQuestion, readDay, recall, weekText, weeksToSummarize, writeWeek } from '../shared/chats';
import { APP_DIR, GYM_DIR, P } from '../shared/store';

const at = (iso: string) => new Date(iso); // local time: the log is kept by local day

test('chats: nothing stored reads as nothing', () => {
  assert.deepEqual(chatDays(), []);
  assert.deepEqual(readDay('2026-12-01'), []);
  assert.match(chatIndex(), /No earlier chats/);
  assert.match(recall(['mid']), /^Nothing in chats\/ has "mid"/);
  assert.deepEqual(weeksToSummarize('2026-12-11'), []);
});

test('chats: a message and its answer make one exchange; images are not stored', () => {
  logQuestion('why does  my loop skip the last one? [Image #3]\r\n\r\n\r\n\r\nfor (int i = 0; i < n - 1; i++)   \n', 'p0001-find-in-sorted', at('2026-12-01T21:14:30'));
  logAnswer('Image: his loop with `i < n - 1`.\nIt stops one early: use `i < n`.', at('2026-12-01T21:15:00'));
  logQuestion('ok', null, at('2026-12-01T21:20:00'));
  const text = fs.readFileSync(P.chats('2026-12-01.md'), 'utf8');
  assert.equal(text, [
    '# 2026-12-01', '', '## 21:14 p0001-find-in-sorted', '> why does  my loop skip the last one? [image]', '>', '> for (int i = 0; i < n - 1; i++)', '',
    'Image: his loop with `i < n - 1`.', 'It stops one early: use `i < n`.', '', '## 21:20', '> ok', '',
  ].join('\n'));
  assert.deepEqual(readDay('2026-12-01'), [
    { day: '2026-12-01', time: '21:14', problem: 'p0001-find-in-sorted', q: 'why does  my loop skip the last one? [image]\n\nfor (int i = 0; i < n - 1; i++)', a: 'Image: his loop with `i < n - 1`.\nIt stops one early: use `i < n`.' },
    { day: '2026-12-01', time: '21:20', problem: '', q: 'ok', a: '' },
  ]);
});

test('chats: an answer stays with its question over midnight, and never reads as a new exchange', () => {
  logQuestion('late one', null, at('2026-12-02T23:59:00'));
  logAnswer('> a quote first\n## 10:30 looks like a heading\nend', at('2026-12-03T00:01:00'));
  assert.deepEqual(chatDays(), ['2026-12-01', '2026-12-02'], 'no file for the day the answer came');
  const [e] = readDay('2026-12-02');
  assert.equal(e.q, 'late one');
  assert.equal(e.a, '> a quote first\n ## 10:30 looks like a heading\nend');
  assert.equal(readDay('2026-12-02').length, 1);
});

test('chats: long texts are cut, empty ones are not logged', () => {
  logQuestion('   \n ', null, at('2026-12-04T10:00:00'));
  logAnswer('', at('2026-12-04T10:00:00'));
  assert.ok(!chatDays().includes('2026-12-04'));
  logQuestion('x'.repeat(3500), null, at('2026-12-04T10:00:00'));
  logAnswer('y'.repeat(7000), at('2026-12-04T10:01:00'));
  const [e] = readDay('2026-12-04');
  assert.equal(e.q, `${'x'.repeat(3000)} [cut: 500 more characters]`);
  assert.equal(e.a, `${'y'.repeat(6000)} [cut: 1000 more characters]`);
});

test('chats: recall finds every word, newest first, inside its limit', () => {
  logQuestion('binary search: which mid avoids overflow?', 'p0002-first-and-last-sorted', at('2026-12-08T09:00:00'));
  logAnswer('Use lo + (hi - lo) / 2.', at('2026-12-08T09:01:00'));
  logQuestion('again the MID thing in binary search', 'p0003-count-in-sorted', at('2026-12-09T09:00:00'));
  logAnswer('Same rule as yesterday.', at('2026-12-09T09:01:00'));
  const r = recall(['Binary', 'mid']);
  assert.match(r, /^2 exchange\(s\) with "Binary mid", newest first\./);
  assert.ok(r.indexOf('## 2026-12-09 09:00 p0003-count-in-sorted') < r.indexOf('## 2026-12-08 09:00 p0002-first-and-last-sorted'), r);
  assert.ok(r.includes('> again the MID thing in binary search\nSame rule as yesterday.'));
  assert.match(recall(['p0003-count']), /^1 exchange\(s\)/, 'the problem id is searched too');
  assert.match(recall(['binary', 'nosuchword']), /^Nothing in chats\/ has "binary nosuchword"/);
  const small = recall(['binary'], 150);
  assert.match(small, /^2 exchange\(s\) with "binary", newest first\. 1 older one\(s\) not shown/);
  assert.ok(!small.includes('2026-12-08'));
  const long = recall(['x'.repeat(40)]); // the 3,000-character question and its 6,000-character answer
  assert.ok(long.length < 1500 && long.includes('[...]'), `${long.length} characters`);
});

test('chats: weeks are ISO weeks; only a finished week without a summary is due', () => {
  assert.equal(isoWeek('2026-12-06'), '2026-W49'); // a Sunday ends its week
  assert.equal(isoWeek('2026-12-07'), '2026-W50');
  assert.equal(isoWeek('2026-11-20'), '2026-W47');
  assert.equal(isoWeek('2027-01-01'), '2026-W53'); // 1 January 2027 is a Friday: still the old year's last week
  assert.equal(isoWeek('2025-12-29'), '2026-W01');
  assert.deepEqual(weeksToSummarize('2026-12-11'), ['2026-W49'], 'days of 1 to 4 December; 8 and 9 December are in the running week');
  assert.deepEqual(weeksToSummarize('2026-12-14'), ['2026-W49', '2026-W50']);
  assert.deepEqual(weeksToSummarize('2026-12-05'), []);
  const text = weekText('2026-W49');
  assert.ok(text.startsWith('# 2026-12-01\n') && text.includes('# 2026-12-02\n') && text.includes('# 2026-12-04\n') && !text.includes('# 2026-12-08'));
  assert.ok(text.includes('\n## 2026-12-01 21:14 p0001-find-in-sorted\n> why does') && text.includes('\n## 2026-12-01 21:20\n> ok'), 'each exchange carries its date');
  assert.ok(text.includes('\n ## 10:30 looks like a heading\n'), 'a line of an answer is left alone');
  writeWeek('2026-W49', '# Week of 2026-12-01 to 2026-12-04\n\n- overflow-safe mid came up\n\n');
  assert.deepEqual(weeksToSummarize('2026-12-11'), []);
  assert.equal(fs.readFileSync(P.chats('weeks', '2026-W49.md'), 'utf8'), '# Week of 2026-12-01 to 2026-12-04\n\n- overflow-safe mid came up\n');
  assert.match(recall(['overflow-safe']), /^No exchange has "overflow-safe"\.\nWeek summaries that have it: chats\/weeks\/2026-W49\.md$/);
  const index = chatIndex('2026-12-11');
  assert.match(index, /\nLast day before today, chats\/2026-12-09\.md, his messages: 09:00 again the MID thing in binary search\n/);
  assert.match(chatIndex('2026-12-09'), /\nLast day before today, chats\/2026-12-08\.md, his messages: 09:00 binary search: which mid avoids overflow\?\n/, 'today itself is not "last time"');
  assert.match(chatIndex('2026-12-05'), /his messages: 10:00 x{70} \[\.\.\.\]\n/, 'a long message is cut');
  assert.match(index, /^Week summaries \(read the one that covers the time\): chats\/weeks\/2026-W49\.md\n/);
  assert.match(index, /Days with no summary yet: chats\/2026-12-08\.md \(1\), chats\/2026-12-09\.md \(1\)\n/);
  assert.match(index, /Older days: 3 file\(s\), chats\/2026-12-01\.md onwards/);
});

test('chats: the hooks log through the gym command, whatever they are handed', () => {
  const gym = (args: string[], input?: string) =>
    execFileSync(process.execPath, [path.join(APP_DIR, 'dist', 'shared', 'cli.js'), ...args], { encoding: 'utf8', input, env: { ...process.env, GYM_DIR } });
  const today = () => { const days = chatDays(); return readDay(days[days.length - 1]); };
  const before = chatDays().length;
  assert.match(gym(['context'], JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'from the hook [Image #12]' })), /^\[gym\] No problem is open in the app\.\n\[gym\] No plan is set,.*\n$/);
  assert.equal(chatDays().length, before + 1);
  assert.equal(today().at(-1)!.q, 'from the hook [image]');
  assert.equal(gym(['coach-idle'], JSON.stringify({ hook_event_name: 'SessionStart', last_assistant_message: 'not an answer' })), '');
  assert.equal(today().at(-1)!.a, '', 'only the Stop hook carries an answer');
  assert.equal(gym(['coach-idle'], JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: 'the answer' })), '');
  assert.equal(today().at(-1)!.a, 'the answer');
  fs.writeFileSync(P.learnings(), '# Learnings\n');
  assert.match(gym(['coach-idle'], JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' })), /^\[gym\] learnings\.md in short/);
  assert.equal(gym(['coach-idle'], JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume' })), '', 'it has that already');
  const size = today().length;
  for (const input of [undefined, '', 'not json', '[1]', '{"prompt": 5}', 'null']) {
    assert.match(gym(['context'], input), /^\[gym\] /, `context with ${input}`);
    assert.equal(gym(['coach-idle'], input), '');
  }
  assert.equal(today().length, size, 'nothing unreadable is logged');
  assert.match(gym(['recall', 'hook']), /^1 exchange\(s\) with "hook"/);
  assert.match(gym(['recall']), /Search every day: gym recall <words>/);
});
