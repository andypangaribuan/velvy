import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveAppBin } from './helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appBin = resolveAppBin();
const offlineFlag = process.argv.includes('--offline');
const childEnv = offlineFlag ? { ...process.env, VELVY_OFFLINE: '1' } : process.env;

if (!fs.existsSync(appBin)) {
  console.error(`Error: Velvy Chromium app binary not found at:\n  ${appBin}`);
  console.error('Build it first with: npm run chromium:build');
  process.exit(1);
}

const suites = [
  { name: 'Shortcuts, Hover-to-Peek, Live Find & Adoption', file: 'test-shortcuts-and-peek.mjs' },
  { name: 'Core Engine, Security, Vault, AdBlocker & Session E2E', file: 'test-core-e2e.mjs' },
  { name: 'Ctrl+Tab, Collapse, Split Picker & Pinned UI Behaviors', file: 'test-ui-behaviors.mjs' }
];

const startedAt = Date.now();
console.log(`Velvy Chromium Regression Test Suite${childEnv.VELVY_OFFLINE === '1' ? ' (offline mode)' : ''}`);
console.log(`Target binary: ${appBin}`);
console.log('------------------------------------------------------------');

let passedSuites = 0;
for (let i = 0; i < suites.length; i++) {
  const s = suites[i];
  const suiteStart = Date.now();
  console.log(`\n[${i + 1}/${suites.length}] ${s.name} (${s.file})`);
  const res = spawnSync(process.execPath, [path.join(__dirname, s.file)], {
    stdio: 'inherit',
    env: childEnv
  });
  const sec = ((Date.now() - suiteStart) / 1000).toFixed(1);
  if (res.status !== 0) {
    console.error(`\nFAILED: ${s.name} exited with code ${res.status} (${sec}s)`);
    process.exit(res.status || 1);
  }
  passedSuites++;
  console.log(`  Suite passed in ${sec}s`);
}

const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log('\n------------------------------------------------------------');
console.log(`ALL ${passedSuites}/${suites.length} CHROMIUM REGRESSION SUITES PASSED (${totalSec}s)!`);
