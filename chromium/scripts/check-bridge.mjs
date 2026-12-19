#!/usr/bin/env node
/**
 * Verifies every IPC channel defined in `src/shared/ipc.ts` is wired in
 * `chromium/bridge/velvy-chromium-bridge.ts` AND handled/emitted in the native
 * Chromium C++ host (`chromium/src/velvy/velvy_browser_host.cc` or
 * `chromium/src/velvy/velvy_webui_handler.cc`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const ipcFile = path.join(rootDir, 'src/shared/ipc.ts');
const chromiumBridgeFile = path.join(rootDir, 'chromium/bridge/velvy-chromium-bridge.ts');
const hostCppFile = path.join(rootDir, 'chromium/src/velvy/velvy_browser_host.cc');
const handlerCppFile = path.join(rootDir, 'chromium/src/velvy/velvy_webui_handler.cc');

const ipcSrc = fs.readFileSync(ipcFile, 'utf8');
const chromiumBridgeSrc = fs.readFileSync(chromiumBridgeFile, 'utf8');
const hostCppSrc = fs.readFileSync(hostCppFile, 'utf8');
const handlerCppSrc = fs.readFileSync(handlerCppFile, 'utf8');

const ipcKeys = [];
const keyRegex = /^\s+([A-Z0-9_]+):\s+'([^']+)'/gm;
let m;
while ((m = keyRegex.exec(ipcSrc)) !== null) {
  ipcKeys.push({ key: m[1], channel: m[2] });
}

const missingInBridge = [];
const missingInCpp = [];
for (const entry of ipcKeys) {
  const token = `IPC.${entry.key}`;
  if (!chromiumBridgeSrc.includes(token)) {
    missingInBridge.push(entry.key);
  }
  const cppLiteral = `"${entry.channel}"`;
  const inHost = hostCppSrc.includes(cppLiteral);
  const inHandler = handlerCppSrc.includes(cppLiteral);
  if (!inHost && !inHandler) {
    missingInCpp.push(`${entry.key} (${entry.channel})`);
  }
}

const ok = missingInBridge.length === 0 && missingInCpp.length === 0;
const result = {
  totalIpcChannels: ipcKeys.length,
  missingInBridge,
  missingInCpp,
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
  `  TS bridge    : ${missingInBridge.length === 0 ? 'OK (100% wired in chromium/bridge/velvy-chromium-bridge.ts)' : 'MISSING CHANNELS'}`
);
if (missingInBridge.length > 0) {
  console.log(`    Missing TS : ${missingInBridge.join(', ')}`);
}
console.log(
  `  C++ host     : ${missingInCpp.length === 0 ? 'OK (100% handled/emitted in chromium/src/velvy/)' : 'MISSING HANDLERS'}`
);
if (missingInCpp.length > 0) {
  console.log(`    Missing C++: ${missingInCpp.join(', ')}`);
}

process.exit(ok ? 0 : 1);
