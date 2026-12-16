import './env';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openCommand } from '../shared/browsers';
import { loginError } from '../shared/leetcode';

const HELPER = path.join(__dirname, '..', '..', 'server', 'lc-cookies.py');

// A cookie file written the way Chromium browsers write one on Linux: cookie db version 24 (a sha256 of the host before
// the value), AES-128-CBC. v10 uses the fixed "peanuts" key a browser falls back to with no desktop keyring (WSL);
// v11 needs the keyring, which the tests never reach.
const MAKE_DB = `
import hashlib, os, sqlite3, sys
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
db, tag, made, rows = sys.argv[1], sys.argv[2].encode(), sys.argv[3], sys.argv[4:]
os.makedirs(os.path.dirname(db), exist_ok=True)
key = hashlib.pbkdf2_hmac('sha1', b'peanuts' if tag == b'v10' else b'not-the-keyring', b'saltysalt', 1, 16)
con = sqlite3.connect(db)
con.execute('create table meta (key text, value text)')
con.execute("insert into meta values ('version', '24')")
con.execute('create table cookies (host_key text, name text, encrypted_value blob, creation_utc integer, expires_utc integer)')
for r in rows:
    host, name, value = r.split('|')
    plain = hashlib.sha256(host.encode()).digest() + value.encode()
    pad = 16 - len(plain) % 16
    plain += bytes([pad]) * pad
    e = Cipher(algorithms.AES(key), modes.CBC(b' ' * 16)).encryptor()
    con.execute('insert into cookies values (?, ?, ?, ?, ?)', (host, name, tag + e.update(plain) + e.finalize(), int(made), 0))
con.commit()
`;

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lc-cookies-'));
// macOS keeps the key in the login keychain, which a test must not touch: test/mac/smoke.mjs checks it on a CI Mac
const LINUX_ONLY = process.platform === 'darwin' && 'macOS reads the keychain';

function makeDb(h: string, browser: string, tag: string, rows: string[], made = 1, profile = 'Default') {
  const db = path.join(h, '.config', browser, profile, 'Cookies');
  const r = spawnSync('python3', ['-I', '-c', MAKE_DB, db, tag, String(made), ...rows], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

/** Runs the helper with a made-up home and no reachable keyring (no session bus). */
function run(h: string, ...args: string[]) {
  const r = spawnSync('python3', ['-I', HELPER, ...args], { env: { PATH: process.env.PATH, HOME: h, XDG_RUNTIME_DIR: h }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr.trim() };
}

test('lc-cookies: a browser with no keyring (v10, as in WSL) is read', { skip: LINUX_ONLY }, () => {
  const h = home();
  makeDb(h, 'google-chrome', 'v10', [
    '.leetcode.com|LEETCODE_SESSION|sess-made-up',
    'leetcode.com|csrftoken|csrf-made-up',
    '.example.com|LEETCODE_SESSION|another-site',
  ]);
  const r = run(h);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), { LEETCODE_SESSION: 'sess-made-up', csrftoken: 'csrf-made-up', browser: 'chrome' });
});

const MAKE_FIREFOX = `
import os, sqlite3, sys, time
os.makedirs(os.path.dirname(sys.argv[1]), exist_ok=True)
con = sqlite3.connect(sys.argv[1])
con.execute('pragma journal_mode=wal')
con.execute('create table moz_cookies (host text, name text, value text, creationTime integer, expiry integer)')
for n, v in (('LEETCODE_SESSION', 'from-firefox'), ('csrftoken', 'f')):
    con.execute('insert into moz_cookies values (?, ?, ?, ?, ?)', ('.leetcode.com', n, v, int(sys.argv[2]), int(time.time()) + int(sys.argv[3])))
con.commit()
os._exit(0)
`; // it leaves with the rows still in the -wal file, as a running Firefox has them

test('lc-cookies: the login he made last wins, in any browser and any profile', { skip: LINUX_ONLY }, () => {
  const h = home(), lc = (v: string) => [`.leetcode.com|LEETCODE_SESSION|${v}`, '.leetcode.com|csrftoken|c'];
  makeDb(h, 'BraveSoftware/Brave-Browser', 'v10', lc('old-brave'), 5);
  makeDb(h, 'microsoft-edge', 'v10', lc('new-edge'), 9, 'Profile 2');
  assert.deepEqual(JSON.parse(run(h).out), { LEETCODE_SESSION: 'new-edge', csrftoken: 'c', browser: 'edge' });
  const ff = (at: number, lives: number) => {
    const r = spawnSync('python3', ['-I', '-c', MAKE_FIREFOX, path.join(h, 'snap/firefox/common/.mozilla/firefox', `${at}.default/cookies.sqlite`), String(at), String(lives)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  ff(Date.now() * 1000, -60); // ended
  assert.equal(JSON.parse(run(h).out).browser, 'edge');
  ff(Date.now() * 1000 + 1, 3600);
  assert.equal(JSON.parse(run(h).out).LEETCODE_SESSION, 'from-firefox');
  assert.equal(run(h, '--check').out.trim(), '{"browser": "firefox"}'); // no cookie value in it
});

test('lc-cookies: a Brave with no LeetCode login falls through to Chrome', { skip: LINUX_ONLY }, () => {
  const h = home();
  makeDb(h, 'BraveSoftware/Brave-Browser', 'v10', ['.example.com|a|b']);
  makeDb(h, 'google-chrome', 'v10', ['.leetcode.com|LEETCODE_SESSION|from-chrome', '.leetcode.com|csrftoken|c']);
  const r = run(h);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).LEETCODE_SESSION, 'from-chrome');
});

test('lc-cookies: keyring cookies with no keyring, no browser, and signed out each say so in one word', { skip: LINUX_ONLY }, () => {
  const k = home();
  makeDb(k, 'chromium', 'v11', ['.leetcode.com|LEETCODE_SESSION|s', '.leetcode.com|csrftoken|c']);
  assert.deepEqual([run(k).code, run(k).err, run(k).out], [1, 'keyring-locked\nchromium', '']);
  assert.deepEqual([run(home()).code, run(home()).err], [1, 'no-browser']);
  const s = home();
  makeDb(s, 'google-chrome', 'v10', ['.example.com|a|b']);
  assert.deepEqual([run(s).code, run(s).err], [1, 'signed-out\nchrome']);
});

test('a login error names the browser the gym reads, and the button opens the page there', () => {
  assert.deepEqual(loginError('signed-out', ['firefox']).signIn, { browser: 'firefox', name: 'Firefox' });
  assert.match(loginError('signed-out', ['brave', 'edge', 'firefox']).message, /Looked in Brave, Edge and Firefox\./);
  assert.equal(loginError('keyring-locked', ['brave']).signIn, undefined); // signing in again would not help
  const bin = home();
  fs.writeFileSync(path.join(bin, 'microsoft-edge'), '');
  const url = 'https://leetcode.com/accounts/login/';
  assert.deepEqual(openCommand(url, 'edge', 'linux', bin), ['microsoft-edge', [url]]);
  assert.deepEqual(openCommand(url, 'brave', 'linux', bin), ['xdg-open', [url]]);
  assert.deepEqual(openCommand(url, 'brave', 'darwin'), ['open', ['-a', 'Brave Browser', url]]);
});
