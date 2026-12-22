#!/usr/bin/env node
// Makes a release of DSA Gym for the public repo (package.json `repository`), which users clone and the app updates from.
//
//   npm run release                     dry run: next version, the copy in a temp folder, its leak check, the notes
//   npm run release -- --minor|--major  bump that part instead of the patch
//   npm run release -- --build          dry run that also builds and tests the app and builds and checks the APK
//   npm run release -- --publish        bump, build, test, APK, copy into the share folder, commit, tag, push, gh release
//                                       (the iPhone's .ipa is built on GitHub's Mac first: main must be pushed)
//   … --publish --no-ios                the same without the .ipa: iPhones ignore a release that has none (phone/src/Update.tsx)
//
// Options: --share <dir> (the public repo's local clone, default ../../dsa-gym-share), --gym <dir> (where config.json
// names the handles to look for; default $GYM_DIR, else ../gym), --target <dir> (dry run: copy here, not a temp folder),
// --notes <file> (the release notes; default: the commit subjects since the last release).
// The leak check reads what to look for at run time (git config, the gym) and never writes it anywhere.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);

/** Never copied: the owner's notes and data, build outputs, secrets. A path matches an entry equal to it or under it
 *  (entries ending in /), or by name for the entries in KEEP_OUT_NAMES. */
export const KEEP_OUT = [
  'SPEC.md', 'CLAUDE.md', 'README.md', // his build spec and dev notes; the share has its own README one level up
  '.claude/', 'docs/', 'test/ui/', 'test/coach-eval/', // they name him or hold his data
  '.github/', 'test/mac/', // the macOS check runs in the private repo; the public repo's root is one level up
  'test/fixtures/appendix-d1.cpp', 'test/fixtures/appendix-d2.cpp', // his programs; the share ships uninit-1/2.cpp
  'node_modules/', 'dist/', 'phone/node_modules/', 'phone/dist/',
  'phone/android/app/build/', 'phone/android/build/', 'phone/android/.gradle/', 'phone/android/app/src/main/assets/public/',
];
export const KEEP_OUT_NAMES = [/^local\.properties$/, /^google-services\.json$/, /^\.env(\..*)?$/, /\.(jks|keystore|apk|aab|ipa|mobileprovision|p12)$/];
/** Files the public repo keeps as its own (a blank learnings.md, fixtures with no data of his, the tests that read them). */
export const SHARE_OWN = [
  '.gitignore', 'templates/gym/learnings.md', 'test/fixtures/learnings-sample.md', 'test/fixtures/uninit-1.cpp', 'test/fixtures/uninit-2.cpp',
  'test/learnings.test.ts', 'test/learnings-check.test.ts',
  'templates/gym/data/mistakes.jsonl', // his mistakes, seeded from chat; the share's is empty
  'templates/gym/problems/p0001-find-in-sorted/meta.json', 'templates/gym/problems/p0002-first-and-last-sorted/meta.json', // "why" lines about him
];

const sh = (cmd, a, cwd = APP, opts = {}) => (execFileSync(cmd, a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }) ?? '').trim();
const quiet = (fn, fallback = '') => { try { return fn(); } catch { return fallback; } };
const kept = (f) => KEEP_OUT.some((k) => (k.endsWith('/') ? f.startsWith(k) : f === k)) || KEEP_OUT_NAMES.some((re) => re.test(path.basename(f)));

export function nextVersion(v, part) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new Error(`package.json version is not X.Y.Z: ${v}`);
  const [a, b, c] = m.slice(1).map(Number);
  return part === 'major' ? `${a + 1}.0.0` : part === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

/** Android's versionCode must grow with every release: X.Y.Z as X*10000 + Y*100 + Z (Y and Z stay under 100). */
export function versionCode(v) {
  const [a, b, c] = v.split('.').map(Number);
  if (b > 99 || c > 99) throw new Error(`versionCode needs minor and patch under 100: ${v}`);
  return a * 10000 + b * 100 + c;
}

/** Writes the version into package.json, package-lock.json, the phone's build.gradle and its Xcode project under `dir`. */
export function setVersion(dir, v) {
  const json = (f, edit) => { const p = path.join(dir, f); const j = JSON.parse(fs.readFileSync(p, 'utf8')); edit(j); fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n'); };
  json('package.json', (j) => { j.version = v; });
  json('package-lock.json', (j) => { j.version = v; if (j.packages?.['']) j.packages[''].version = v; });
  const g = path.join(dir, 'phone/android/app/build.gradle');
  const text = fs.readFileSync(g, 'utf8');
  const out = text.replace(/versionCode \d+/, `versionCode ${versionCode(v)}`).replace(/versionName "[^"]*"/, `versionName "${v}"`);
  if (out === text) throw new Error('build.gradle: versionCode/versionName not found');
  fs.writeFileSync(g, out);
  const x = path.join(dir, 'phone/ios/App/App.xcodeproj/project.pbxproj');
  const proj = fs.readFileSync(x, 'utf8');
  const set = proj.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${v};`).replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${versionCode(v)};`);
  if (set === proj) throw new Error('project.pbxproj: MARKETING_VERSION/CURRENT_PROJECT_VERSION not found');
  fs.writeFileSync(x, set);
}

// ---- leak check ---------------------------------------------------------------

/** What must never be published, read now: his git email, his first name, his platform handles. */
export function secrets(gymDir) {
  const out = [];
  const add = (label, value) => { const v = String(value ?? '').trim(); if (v.length >= 3) out.push({ label, value: v }); };
  add('git email', quiet(() => sh('git', ['config', 'user.email'])));
  add('name (git user.name)', quiet(() => sh('git', ['config', 'user.name'])).split(/\s+/)[0]);
  const config = quiet(() => JSON.parse(fs.readFileSync(path.join(gymDir, 'config.json'), 'utf8')), {});
  for (const [platform, handle] of Object.entries(config.platforms ?? {})) if (typeof handle === 'string') add(`handle (${platform})`, handle);
  if (typeof config.name === 'string') add('name (gym config)', config.name.split(/\s+/)[0]);
  // the coach writes his name into line 1 of learnings.md ("# Learnings — <name>")
  const title = /^# Learnings — (\S+)/.exec(quiet(() => fs.readFileSync(path.join(gymDir, 'learnings.md'), 'utf8')))?.[1];
  if (title && title !== 'New') add('name (gym learnings.md)', title);
  return out;
}

const PATTERNS = [
  { label: 'home path', re: /(?:\/home\/|\/Users\/)[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\[^\\\s]+\\/ },
  { label: 'private folder name', re: new RegExp(['Personal', 'Work'].join('_')) },
  { label: 'JWT / session token', re: /eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/ },
  { label: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { label: 'Anthropic key', re: /\bsk-ant-[\w-]{20,}/ },
  { label: 'OpenRouter key', re: /\bsk-or-[\w-]{20,}/ },
];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every hit in `text` as { label, line }. The repo's own public slug ("owner/name") is allowed, so it is cut out first. */
export function leaksIn(text, found, allow = []) {
  let t = text;
  for (const a of allow) t = t.replace(new RegExp(escape(a), 'gi'), '');
  const hits = [];
  const lines = t.split('\n');
  const checks = [...found.map((s) => ({ label: s.label, re: new RegExp(escape(s.value), 'i') })), ...PATTERNS];
  lines.forEach((l, i) => { for (const c of checks) if (c.re.test(l)) hits.push({ label: c.label, line: i + 1 }); });
  return hits;
}

/** Checks `files` (paths under `dir`; default: every file under it but .git). Returns [{ file, label, line }]. */
export function leakCheck(dir, found, allow, files = null) {
  const all = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      if (e.isDirectory()) walk(path.join(d, e.name));
      else all.push(path.relative(dir, path.join(d, e.name)));
    }
  };
  if (!files) walk(dir);
  return (files ?? all).flatMap((f) => leaksIn(fs.readFileSync(path.join(dir, f), 'latin1'), found, allow).map((h) => ({ file: f, ...h })));
}

// ---- the copy -------------------------------------------------------------------

/** Copies the app's tracked files (minus KEEP_OUT) and the share's own files into `<target>/app`. Returns the file list. */
function copyApp(target, share, { prune = false } = {}) {
  const files = sh('git', ['ls-files', '-z']).split('\0').filter(Boolean).filter((f) => !kept(f) && !SHARE_OWN.includes(f) && fs.existsSync(path.join(APP, f)));
  const dest = path.join(target, 'app');
  if (prune) { // publish: a file the app no longer has leaves the share too (only tracked ones; its node_modules stay)
    const keep = new Set([...files, ...SHARE_OWN]);
    for (const f of sh('git', ['ls-files', '-z', 'app'], target).split('\0').filter(Boolean)) {
      if (!keep.has(f.slice(4))) fs.rmSync(path.join(target, f));
    }
  }
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true });
    fs.copyFileSync(path.join(APP, f), path.join(dest, f));
  }
  for (const f of SHARE_OWN) {
    const from = path.join(share, 'app', f);
    if (!fs.existsSync(from)) throw new Error(`the share folder has no ${f}: it must keep its own copy`);
    if (path.resolve(from) !== path.resolve(dest, f)) { fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true }); fs.copyFileSync(from, path.join(dest, f)); }
  }
  return [...files, ...SHARE_OWN];
}

/** The public repo's own files outside app/ (README, docs, pictures). They are not copied from here, but they are pushed too. */
const rootFiles = (share) => sh('git', ['ls-files', '-z'], share).split('\0').filter((f) => f && !f.startsWith('app/'));

/** Commit subjects since the last release tag; with no tag yet, since the share's last commit. */
function releaseNotes(share) {
  const tag = quiet(() => sh('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']));
  const since = tag ? [`${tag}..HEAD`] : [`--since=${quiet(() => sh('git', ['log', '-1', '--format=%cI'], share), '1970-01-01')}`];
  return sh('git', ['log', '--no-merges', '--format=- %s', ...since]).split('\n').filter((l) => l && !/^- Release v\d/.test(l)).join('\n');
}

// ---- build and the APK ------------------------------------------------------------

function sdkDir() {
  const props = quiet(() => fs.readFileSync(path.join(APP, 'phone/android/local.properties'), 'utf8'));
  return /^sdk\.dir=(.+)$/m.exec(props)?.[1]?.trim() || process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
}

/** SHA-256 of the certificate that signed `apk`, and of the debug keystore every APK so far was signed with. They must be
 *  equal: Android refuses an update signed with another key. */
export function apkSigner(apk) {
  const sdk = sdkDir();
  const tools = quiet(() => fs.readdirSync(path.join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), []);
  if (!tools.length) throw new Error('no Android build-tools found (phone/android/local.properties sdk.dir)');
  const signer = /SHA-256 digest: ([0-9a-f]+)/.exec(sh(path.join(sdk, 'build-tools', tools.at(-1), 'apksigner'), ['verify', '--print-certs', apk]))?.[1];
  const ks = path.join(os.homedir(), '.android', 'debug.keystore');
  const key = /SHA256: ([0-9A-F:]+)/.exec(sh('keytool', ['-list', '-v', '-keystore', ks, '-storepass', 'android', '-alias', 'androiddebugkey']))?.[1]?.replaceAll(':', '').toLowerCase();
  return { signer, key, same: !!signer && signer === key };
}

function buildAll() {
  const env = { ...process.env };
  delete env.GYM_DIR; // npm test makes its own gym; never the real one
  console.log('building and testing the app…');
  sh('npm', ['run', 'build'], APP, { env, stdio: 'inherit' });
  sh('npm', ['test'], APP, { env, stdio: 'inherit' });
  console.log('building the APK…');
  sh('npm', ['run', 'apk'], path.join(APP, 'phone'), { env, stdio: 'inherit' });
  const apk = path.join(APP, 'phone/android/app/build/outputs/apk/debug/app-debug.apk');
  const sig = apkSigner(apk);
  if (!sig.same) throw new Error(`the APK is signed with another key than ~/.android/debug.keystore (${sig.signer} vs ${sig.key}): phones would refuse it as an update`);
  console.log('APK signed with the debug keystore, as every earlier APK');
  return apk;
}

/** The iPhone app as `version`, unsigned (whoever installs it signs it): only a Mac can build it, so .github/workflows/ios.yml
 *  does, from the pushed main. Run before anything is bumped, so a failure here leaves nothing behind. */
async function buildIpa(version) {
  const repo = /github\.com[/:]([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(sh('git', ['remote', 'get-url', 'origin']))?.[1];
  const head = sh('git', ['rev-parse', 'HEAD']);
  if (sh('gh', ['api', `repos/${repo}/commits/main`, '--jq', '.sha']) !== head) throw new Error('push main first: GitHub builds the iPhone app from it');
  const since = new Date(Date.now() - 60000).toISOString(); // a minute of slack between the two clocks
  sh('gh', ['workflow', 'run', 'ios.yml', '--repo', repo, '--ref', 'main', '-f', `version=${version}`]);
  console.log(`building the iPhone app ${version} on GitHub…`);
  const runs = () => JSON.parse(sh('gh', ['api', `repos/${repo}/actions/workflows/ios.yml/runs?event=workflow_dispatch&head_sha=${head}&created=%3E${since}`])).workflow_runs;
  for (let i = 0; i < 120; i++) { // 30 minutes
    await new Promise((r) => setTimeout(r, 15000));
    const run = quiet(runs, [])[0];
    if (run?.status !== 'completed') continue;
    if (run.conclusion !== 'success') throw new Error(`the iPhone build failed: ${run.html_url}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsa-gym-ipa-'));
    sh('gh', ['run', 'download', String(run.id), '--repo', repo, '--name', 'ipa', '--dir', dir]);
    return path.join(dir, `dsa-gym-${version}.ipa`);
  }
  throw new Error('the iPhone build did not finish in 30 minutes');
}

// ---- main -------------------------------------------------------------------------

async function main() {
  const part = flag('--major') ? 'major' : flag('--minor') ? 'minor' : 'patch';
  const publish = flag('--publish');
  const share = path.resolve(opt('--share') ?? path.join(APP, '..', '..', 'dsa-gym-share'));
  const gymDir = path.resolve(opt('--gym') ?? process.env.GYM_DIR ?? path.join(APP, '..', 'gym'));
  const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  const slug = /^github:([\w.-]+\/[\w.-]+)$/.exec(pkg.repository ?? '')?.[1];
  if (!slug) throw new Error('package.json repository must be "github:owner/name"');
  if (!fs.existsSync(path.join(share, 'app'))) throw new Error(`no share folder at ${share} (--share <dir>)`);
  const version = nextVersion(pkg.version, part);
  const found = secrets(gymDir);
  if (!found.some((s) => s.label === 'git email')) throw new Error('git config user.email is empty: the leak check needs it');
  if (!found.some((s) => s.label.startsWith('handle'))) console.warn(`warning: no platform handles found in ${gymDir}/config.json`);
  const allow = [slug, `${slug}.git`];
  const notes = (opt('--notes') ? fs.readFileSync(path.resolve(opt('--notes')), 'utf8').trim() : releaseNotes(share)) || '- Small fixes';
  const noteLeaks = leaksIn(notes, found, allow);

  if (!publish) {
    const target = path.resolve(opt('--target') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dsa-gym-release-')));
    if (target === share || target.startsWith(share + path.sep)) throw new Error('a dry run never writes into the share folder');
    const files = copyApp(target, share);
    for (const f of rootFiles(share)) { fs.mkdirSync(path.dirname(path.join(target, f)), { recursive: true }); fs.copyFileSync(path.join(share, f), path.join(target, f)); }
    setVersion(path.join(target, 'app'), version);
    const apk = flag('--build') ? buildAll() : null;
    const hits = leakCheck(target, found, allow);
    console.log(`DRY RUN (nothing published)\n  version   ${pkg.version} -> ${version} (versionCode ${versionCode(version)})\n  copy      ${target} (${files.length} app files)`);
    console.log(`  checked   ${found.length} personal strings (${found.map((s) => s.label).join(', ')}) and ${PATTERNS.length} patterns`);
    console.log(`  leaks     ${hits.length + noteLeaks.length}`);
    for (const h of hits) console.log(`    ${h.file}:${h.line}  ${h.label}`);
    for (const h of noteLeaks) console.log(`    release notes:${h.line}  ${h.label}`);
    if (apk) console.log(`  apk       ${apk}`);
    console.log(`  notes\n${notes.split('\n').map((l) => `    ${l}`).join('\n')}`);
    process.exit(hits.length + noteLeaks.length ? 1 : 0);
  }

  // ---- publish ----
  const dirty = (dir) => sh('git', ['status', '--porcelain', '--untracked-files=no'], dir);
  if (dirty(APP)) throw new Error('the app has uncommitted changes: commit them first');
  if (dirty(share)) throw new Error('the share folder has uncommitted changes');
  if (noteLeaks.length) throw new Error(`the release notes hold personal strings (${noteLeaks.map((h) => h.label).join(', ')}): reword those commit subjects or pass none`);
  const tag = `v${version}`;
  const ipa = flag('--no-ios') ? null : await buildIpa(version);
  if (ipa && !fs.existsSync(ipa)) throw new Error(`no ${path.basename(ipa)} in GitHub's build`);
  setVersion(APP, version);
  const built = buildAll();
  const published = [...rootFiles(share), ...copyApp(share, share, { prune: true }).map((f) => `app/${f}`)];
  const hits = leakCheck(share, found, allow, published); // what will be committed, not the share's own node_modules
  if (hits.length) {
    for (const h of hits) console.log(`  ${h.file}:${h.line}  ${h.label}`);
    throw new Error(`${hits.length} leak(s) in the share folder: nothing was committed or pushed (undo there with git checkout -- . and git clean)`);
  }
  sh('git', ['commit', '-qam', `Release ${tag}`]);
  sh('git', ['tag', tag]);
  const user = JSON.parse(sh('gh', ['api', 'user']));
  const email = `${user.id}+${user.login}@users.noreply.github.com`;
  sh('git', ['add', '-u', 'app'], share); // files the app no longer has
  execFileSync('git', ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: share, input: published.join('\0') });
  sh('git', ['-c', `user.name=${user.login}`, '-c', `user.email=${email}`, 'commit', '-qm', `DSA Gym ${tag}`], share);
  sh('git', ['tag', tag], share);
  sh('git', ['push', 'origin', 'HEAD', tag], share, { stdio: 'inherit' });
  const apk = path.join(os.tmpdir(), `dsa-gym-${version}.apk`);
  fs.copyFileSync(built, apk);
  sh('gh', ['release', 'create', tag, apk, ...(ipa ? [ipa] : []), '--repo', slug, '--title', `DSA Gym ${version}`, '--notes', notes], share, { stdio: 'inherit' });
  fs.rmSync(apk, { force: true }); // uploaded: the copy is a leftover (shared/cleanup.ts takes older ones)
  console.log(`published ${tag}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`release: ${e.message}`); process.exit(1); });
}
