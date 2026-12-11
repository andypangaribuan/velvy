#!/usr/bin/env node
/**
 * Checks Velvy Dual-Host parity & Chromium sync ledger status:
 * 1. Verifies every IPC channel in `src/shared/ipc.ts` is wired in BOTH:
 *    - `electron/preload/ui-preload.ts`
 *    - `chromium/bridge/velvy-chromium-bridge.ts`
 * 2. Parses `md/chromium-sync.md` for unchecked `- [ ]` (pending) vs checked `- [x]` (synced) items.
 * 3. Supports `--json` (used by `./.taskfile build`) or human-readable CLI output.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const ipcFile = path.join(rootDir, 'src/shared/ipc.ts');
const electronPreloadFile = path.join(rootDir, 'electron/preload/ui-preload.ts');
const chromiumBridgeFile = path.join(rootDir, 'chromium/bridge/velvy-chromium-bridge.ts');
const syncDocFile = path.join(rootDir, 'md/chromium-sync.md');

const ipcSrc = fs.readFileSync(ipcFile, 'utf8');
const electronPreloadSrc = fs.readFileSync(electronPreloadFile, 'utf8');
const chromiumBridgeSrc = fs.readFileSync(chromiumBridgeFile, 'utf8');

// Extract all IPC constant keys from `export const IPC = { ... } as const;`
const ipcKeys = [];
const keyRegex = /^\s+([A-Z0-9_]+):\s+'([^']+)'/gm;
let m;
while ((m = keyRegex.exec(ipcSrc)) !== null) {
  ipcKeys.push({ key: m[1], channel: m[2] });
}

const missingInElectronBridge = [];
const missingInChromiumBridge = [];
for (const entry of ipcKeys) {
  const token = `IPC.${entry.key}`;
  if (!electronPreloadSrc.includes(token)) missingInElectronBridge.push(entry.key);
  if (!chromiumBridgeSrc.includes(token)) missingInChromiumBridge.push(entry.key);
}

// Parse `md/chromium-sync.md` checklist items
const pendingItems = [];
const syncedItems = [];
if (fs.existsSync(syncDocFile)) {
  const lines = fs.readFileSync(syncDocFile, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const pendingMatch = /^\s*-\s+\[\s\]\s+(.+)$/.exec(line);
    if (pendingMatch) {
      pendingItems.push(pendingMatch[1].trim());
      continue;
    }
    const syncedMatch = /^\s*-\s+\[[xX]\]\s+(.+)$/.exec(line);
    if (syncedMatch) {
      syncedItems.push(syncedMatch[1].trim());
    }
  }
}

const result = {
  totalIpcChannels: ipcKeys.length,
  missingInElectronBridge,
  missingInChromiumBridge,
  bridgeParityOk: missingInElectronBridge.length === 0 && missingInChromiumBridge.length === 0,
  syncedCount: syncedItems.length,
  pendingCount: pendingItems.length,
  pendingItems
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.bridgeParityOk ? 0 : 1);
}

console.log('Velvy Dual-Host Sync Status');
console.log('------------------------------------------------------------');
console.log(`  Shared UI         : src/renderer/ + src/shared/ (auto-shared, zero sync needed)`);
console.log(`  IPC channels      : ${result.totalIpcChannels}`);
console.log(
  `  Bridge parity     : ${result.bridgeParityOk ? 'OK (Electron & Chromium bridges match 100%)' : 'MISMATCH'}`
);
if (missingInElectronBridge.length > 0) {
  console.log(`    Missing in electron/preload/ui-preload.ts: ${missingInElectronBridge.join(', ')}`);
}
if (missingInChromiumBridge.length > 0) {
  console.log(
    `    Missing in chromium/bridge/velvy-chromium-bridge.ts: ${missingInChromiumBridge.join(', ')}`
  );
}
console.log(`  C++ host synced   : ${result.syncedCount} item(s)`);
console.log(`  C++ host pending  : ${result.pendingCount} item(s) (see md/chromium-sync.md)`);

if (pendingItems.length > 0) {
  console.log('\nPending Chromium host items:');
  for (const item of pendingItems.slice(0, 12)) {
    console.log(`  [ ] ${item}`);
  }
  if (pendingItems.length > 12) {
    console.log(`  ... and ${pendingItems.length - 12} more in md/chromium-sync.md`);
  }
}

process.exit(result.bridgeParityOk ? 0 : 1);
