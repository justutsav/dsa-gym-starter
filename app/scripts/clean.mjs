#!/usr/bin/env node
// Deletes dev leftovers on this laptop (shared/cleanup.ts, cleanDev): UI-check fixture gyms idle for 3 hours, coach-eval
// and release temp folders, release APK copies, the Claude Code folders of finished probes. Needs a build (dist/).
//   npm run clean            delete them and say how much was freed
//   npm run clean -- --dry   list them, delete nothing
//   --quiet                  print only when something was removed (the dev sessions' SessionEnd hook)
import { createRequire } from 'node:module';

const { cleanDev } = createRequire(import.meta.url)('../dist/shared/cleanup.js');
const dry = process.argv.includes('--dry');
const f = cleanDev({ dry });
const mb = `${(f.bytes / 1e6).toFixed(1)} MB`;
if (dry) {
  for (const p of f.paths) console.log(`  ${p}`);
  console.log(`would remove ${f.removed} items, ${mb}`);
} else if (f.removed || !process.argv.includes('--quiet')) {
  console.log(`removed ${f.removed} items, ${mb}`);
}
