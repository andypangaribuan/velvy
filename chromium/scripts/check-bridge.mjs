#!/usr/bin/env node
/**
 * Verifies every IPC channel defined in `src/shared/ipc.ts` is wired in
 * `chromium/bridge/velvy-chromium-bridge.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const ipcFile = path.join(rootDir, 'src/shared/ipc.ts');
const chromiumBridgeFile = path.join(rootDir, 'chromium/bridge/velvy-chromium-bridge.ts');

const ipcSrc = fs.readFileSync(ipcFile, 'utf8');
const chromiumBridgeSrc = fs.readFileSync(chromiumBridgeFile, 'utf8');

const ipcKeys = [];
const keyRegex = /^\s+([A-Z0-9_]+):\s+'([^']+)'/gm;
let m;
while ((m = keyRegex.exec(ipcSrc)) !== null) {
  ipcKeys.push({ key: m[1], channel: m[2] });
}

const missingInBridge = [];
for (const entry of ipcKeys) {
  const token = `IPC.${entry.key}`;
  if (!chromiumBridgeSrc.includes(token)) {
    missingInBridge.push(entry.key);
  }
}

const ok = missingInBridge.length === 0;
const result = {
  totalIpcChannels: ipcKeys.length,
  missingInBridge,
  bridgeOk: ok
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(ok ? 0 : 1);
}

console.log('Velvy Chromium WebUI Bridge Check');
console.log('------------------------------------------------------------');
console.log(`  IPC channels : ${result.totalIpcChannels}`);
console.log(
  `  Bridge check : ${ok ? 'OK (100% wired in chromium/bridge/velvy-chromium-bridge.ts)' : 'MISSING CHANNELS'}`
);
if (!ok) {
  console.log(`    Missing: ${missingInBridge.join(', ')}`);
}

process.exit(ok ? 0 : 1);
