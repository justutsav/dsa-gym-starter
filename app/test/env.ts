// Imported first by every test: points the app at a throwaway gym folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TEST_GYM = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-test-'));
process.env.GYM_DIR = TEST_GYM;
// The OpenRouter key file (shared/openrouter.ts) lives under XDG_CONFIG_HOME: never the real one in a test.
export const TEST_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-test-config-'));
process.env.XDG_CONFIG_HOME = TEST_CONFIG_HOME;
// Nor his Codex, Gemini CLI and Antigravity CLI conversations (server/chat.ts).
process.env.CODEX_HOME = path.join(TEST_CONFIG_HOME, 'codex');
process.env.GYM_ANTIGRAVITY_DIR = path.join(TEST_CONFIG_HOME, 'antigravity-cli');
process.env.GEMINI_CLI_HOME = TEST_CONFIG_HOME;
// No test may reach leetcode.com: Submit reads his real browser login (2026-12-14, a test sent two submissions to his account).
process.env.GYM_NO_SYNC = '1';
process.on('exit', () => { fs.rmSync(TEST_GYM, { recursive: true, force: true }); fs.rmSync(TEST_CONFIG_HOME, { recursive: true, force: true }); });
