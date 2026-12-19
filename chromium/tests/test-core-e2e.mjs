import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  CdpClient,
  createIsolatedEnv,
  createRecorder,
  dispatchMacKey,
  fetchTargets,
  getPackageVersion,
  launchVelvy,
  resolveAppBin,
  sleep,
  terminateProcess,
  waitForTargets
} from './helpers.mjs';

const APP_BIN = resolveAppBin();
const PKG_VERSION = getPackageVersion();
const CDP_PORT = 9237;
const OFFLINE = process.env.VELVY_OFFLINE === '1';
const { results, record } = createRecorder();

const env = createIsolatedEnv('velvy-core-e2e-');

// Throwaway self-signed TLS cert for Custom TLS Pinning test
const certKeyPath = path.join(env.tmpRoot, 'tls.key');
const certCrtPath = path.join(env.tmpRoot, 'tls.crt');
execFileSync(
  'openssl',
  [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', certKeyPath, '-out', certCrtPath,
    '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1'
  ],
  { stdio: 'ignore' }
);

const server = http.createServer((req, res) => {
  if (req.url === '/basic-auth') {
    const expected = 'Basic ' + Buffer.from('admin:s3cr3t').toString('base64');
    if (req.headers.authorization !== expected) {
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Velvy Internal"',
        'Content-Type': 'text/plain'
      });
      res.end('Auth required');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Velvy Auth OK</title></head><body><h1>Authenticated!</h1></body></html>');
    return;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.url === '/login') {
    res.end(`<!doctype html><html><head><title>Velvy Login Test</title></head>
      <body style="background:#111;color:#eee;font-family:system-ui;padding:40px">
        <h1>Internal App Login</h1>
        <form id="f" onsubmit="event.preventDefault(); window.__submitted = true;">
          <input id="u" type="text" name="username" placeholder="Username"/>
          <input id="p" type="password" name="password" placeholder="Password"/>
          <button id="submit-btn" type="submit">Sign In</button>
        </form>
      </body></html>`);
    return;
  }
  if (req.url === '/ide') {
    res.end(`<!doctype html><html><head><title>code-server IDE Test</title></head>
      <body style="background:#1e1e1e;color:#d4d4d4;font-family:monospace;padding:40px">
        <h1>Mock code-server</h1>
        <script>
          window.__ideKeys = [];
          window.addEventListener('keydown', (e) => {
            window.__ideKeys.push({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
            e.preventDefault();
          });
        </script>
      </body></html>`);
    return;
  }
  if (req.url === '/popup') {
    res.end(`<!doctype html><html><head><title>Popup Test</title></head>
      <body style="background:#18181b;color:#fff;padding:40px">
        <button id="pop" onclick="window.__popResult = Boolean(window.open('/page-c', '_blank'))">Open Ad Tab</button>
      </body></html>`);
    return;
  }
  if (req.url === '/routed-target') {
    res.end(`<!doctype html><html><head><title>Routed Space Target</title></head>
      <body style="background:#111;color:#fff;padding:40px"><h1>Routed OK</h1></body></html>`);
    return;
  }
  if (req.url && req.url.startsWith('/session-check')) {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    const setVal = parsed.searchParams.get('set') || '';
    const tag = parsed.searchParams.get('tag') || 'default';
    if (parsed.searchParams.get('coop') === '1') {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    }
    if (setVal) {
      res.setHeader('Set-Cookie', `velvy_acct=${encodeURIComponent(setVal)}; Path=/; Max-Age=86400`);
    }
    const serverCookie = String(req.headers.cookie || '');
    res.end(`<!doctype html><html><head><title>Session ${tag}</title></head>
      <body style="background:#111;color:#fff;padding:24px;font-family:monospace">
        <div id="server-cookie">${serverCookie.replace(/</g, '&lt;')}</div>
        <a id="noopener-link" href="/session-check?tag=noopener" target="_blank" rel="noopener" style="display:inline-block;padding:8px 14px;background:#4f46e5;color:#fff">Open Noopener</a>
        <a id="blank-noopener-link" href="about:blank" target="_blank" rel="noopener" style="display:inline-block;padding:8px 14px;background:#0ea5e9;color:#fff">Open Blank Noopener</a>
        <button id="oauth-popup-btn" onclick="window.open('/session-check?tag=oauth-popup','velvy_oauth','width=480,height=560')" style="display:inline-block;padding:8px 14px;background:#10b981;color:#fff">OAuth Popup</button>
        <script>
          const setVal = ${JSON.stringify(setVal)};
          if (setVal) localStorage.setItem('velvy_ls', setVal);
          window.__velvySession = {
            serverCookie: ${JSON.stringify(serverCookie)},
            docCookie: document.cookie,
            ls: localStorage.getItem('velvy_ls')
          };
        </script>
      </body></html>`);
    return;
  }
  const title = req.url === '/page-a' ? 'Page Alpha' : req.url === '/page-b' ? 'Page Beta' : 'Page Gamma';
  res.end(`<!doctype html><html><head><title>${title}</title></head>
    <body style="background:#0f172a;color:#f8fafc;font-family:system-ui;padding:0;margin:0;height:2000px">
      <a id="hover-link" href="/page-b" style="position:fixed;top:12px;left:12px;width:220px;height:40px;display:block;background:#334155;color:#fff;line-height:40px;text-align:center">Hover Link</a>
      <div id="zappable-banner" style="position:fixed;top:80px;left:12px;width:260px;height:60px;background:#ef4444;color:#fff;line-height:60px;text-align:center">Annoying Banner</div>
      <div style="padding:170px 40px 40px">
        <h1>${title}</h1>
        <p>Velvy Chromium E2E test content (${req.url}).</p>
      </div>
    </body></html>`);
});

const httpsServer = https.createServer(
  { key: fs.readFileSync(certKeyPath), cert: fs.readFileSync(certCrtPath) },
  (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Velvy TLS Pinned OK</title></head><body><h1>Self-Signed TLS Trusted!</h1></body></html>');
  }
);

await new Promise((r) => server.listen(0, '127.0.0.1', r));
await new Promise((r) => httpsServer.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const httpsBaseUrl = `https://127.0.0.1:${httpsServer.address().port}`;

// Build a minimal valid Velvy.app .zip archive inside env.tmpRoot to test the
// hidden 3-click Local Velvy Updater end-to-end without touching GitHub or source files.
const mockLocalAppDir = path.join(env.tmpRoot, 'local-pkg-src', 'Velvy.app');
fs.mkdirSync(path.join(mockLocalAppDir, 'Contents', 'MacOS'), { recursive: true });
fs.writeFileSync(
  path.join(mockLocalAppDir, 'Contents', 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>studio.supervise.velvy</string>
  <key>CFBundleShortVersionString</key><string>0.1.99</string>
  <key>CFBundleExecutable</key><string>Chromium</string>
</dict></plist>`
);
fs.writeFileSync(path.join(mockLocalAppDir, 'Contents', 'MacOS', 'Chromium'), '#!/bin/sh\nexit 0\n', {
  mode: 0o755
});
const mockLocalZipPath = path.join(env.tmpRoot, 'Velvy-0.1.99-arm64.zip');
execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', mockLocalAppDir, mockLocalZipPath]);

let proc = null;

try {
  let launched = launchVelvy({
    appBin: APP_BIN,
    userDataDir: env.userDataDir,
    fakeHome: env.fakeHome,
    cdpPort: CDP_PORT,
    extraEnv: { VELVY_TEST_LOCAL_UPDATE_PATH: mockLocalZipPath }
  });
  proc = launched.proc;

  const targets = await waitForTargets(
    CDP_PORT,
    (list) =>
      list.some((t) => t.url.includes('chrome://velvy/shell/')) &&
      list.some((t) => t.url.includes('chrome://velvy/overlay/'))
  );
  const shell = new CdpClient(targets.find((t) => t.url.includes('chrome://velvy/shell/')).webSocketDebuggerUrl);
  const overlay = new CdpClient(targets.find((t) => t.url.includes('chrome://velvy/overlay/')).webSocketDebuggerUrl);
  await shell.connect();
  await overlay.connect();
  await sleep(600);

  // 1. Clean boot, zero WebUI exceptions & dynamic Info.plist version
  const snap0 = await shell.eval('window.velvy.getSnapshot()');
  record(
    '1. Clean boot, zero WebUI exceptions & dynamic Info.plist version',
    Boolean(
      snap0?.config &&
        typeof snap0.versions?.chrome === 'string' &&
        snap0.versions.chrome.length > 0 &&
        snap0.versions?.app === PKG_VERSION &&
        shell.exceptions.length === 0 &&
        overlay.exceptions.length === 0 &&
        !launched.getStderr().includes('Incorrect scheme')
    ),
    `Velvy v${snap0.versions?.app}, Chromium ${snap0.versions?.chrome}`
  );

  const spaceId = snap0.activeSpaceId;

  // Setup Favorite, Pinned, sleeping Today, awake Login tab
  await shell.eval(`window.velvy.saveFavorite({
    spaceId: ${JSON.stringify(spaceId)},
    title: 'E2E Fav Alpha',
    url: ${JSON.stringify(baseUrl + '/page-a')},
    appMode: false,
    keepAlive: true
  })`);
  await sleep(150);
  let snap = await shell.eval('window.velvy.getSnapshot()');
  const favEntry = snap.config.spaces.find((s) => s.id === spaceId).favorites.find((f) => f.title === 'E2E Fav Alpha');
  assert(favEntry, 'Favorite saved');

  await shell.eval(`window.velvy.openFavorite(${JSON.stringify(spaceId)}, ${JSON.stringify(favEntry.id)})`);
  await sleep(350);
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/page-b')}, 'new-tab')`);
  await sleep(350);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const tabBId = snap.activeTabId;
  await shell.eval(`window.velvy.pinTab(${JSON.stringify(tabBId)})`);
  await sleep(200);

  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/page-c')}, 'new-tab')`);
  await sleep(350);
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/login')}, 'new-tab')`);
  await sleep(450);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const loginTabId = snap.activeTabId;
  const pageCTab = snap.tabs.find((t) => t.url.includes('/page-c'));
  assert(pageCTab, 'Page C tab exists');
  await shell.eval(`window.velvy.sleepTab(${JSON.stringify(pageCTab.id)})`);
  await sleep(250);

  const loginTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/login'));
  assert(loginTarget, 'Login page target exists');
  const loginCdp = new CdpClient(loginTarget.webSocketDebuggerUrl);
  await loginCdp.connect();

  // 2. Web tab security isolation
  const hasVelvyInWeb = await loginCdp.eval('typeof window.velvy !== "undefined"');
  record('2. Web tab security isolation (window.velvy undefined)', !hasVelvyInWeb);

  // 3-4. Ctrl+Tab Switcher order, live RAM, ArrowDown + Enter commit
  dispatchMacKey(loginCdp, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const swEntries = snap.overlay?.type === 'tab-switcher' ? snap.overlay.entries : [];
  const swKinds = swEntries.map((e) => e.kind);
  const awakeSwEntries = swEntries.filter((e) => !e.isSleeping);
  const allHaveRam =
    awakeSwEntries.length >= 3 &&
    awakeSwEntries.every((e) => typeof e.memoryKb === 'number' && e.memoryKb > 0);
  const excludesSleepingToday = !swEntries.some((e) => e.tabId === pageCTab.id);
  const kindRank = { favorite: 0, pinned: 1, today: 2 };
  const inOrder = swKinds.every((k, i) => i === 0 || kindRank[k] >= kindRank[swKinds[i - 1]]);
  record(
    '3. Ctrl+Tab Space Page Switcher (sidebar order + live RAM + excludes sleeping Today)',
    snap.overlay?.type === 'tab-switcher' && allHaveRam && excludesSleepingToday && inOrder,
    `entries=${swEntries.length}, kinds=[${swKinds.join(',')}]`
  );

  const idxBefore = snap.overlay.selectedIndex;
  dispatchMacKey(overlay, { key: 'ArrowDown', code: 'ArrowDown', vk: 40 });
  await sleep(200);
  const snapAfterArrow = await shell.eval('window.velvy.getSnapshot()');
  const idxAfter = snapAfterArrow.overlay?.selectedIndex;
  const expectedTargetId = snapAfterArrow.overlay?.entries?.[idxAfter]?.tabId;
  dispatchMacKey(overlay, { key: 'Enter', code: 'Enter', vk: 13 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  record(
    '4. Tab Switcher ArrowDown step + Enter commit switches active tab',
    idxAfter !== idxBefore && snap.overlay === null && snap.activeTabId === expectedTargetId
  );

  // 5-6. AES-256-GCM Password Vault + 0o600 + Autofill + Lock/Unlock + Inline Popover + Auto-Save + Edit Return
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(loginTabId)})`);
  await sleep(350);
  const savePwRes = await shell.eval(`window.velvy.savePassword({
    urlOrHost: ${JSON.stringify(baseUrl + '/login')},
    username: 'alice@velvy.test',
    password: 'SuperSecret!2026',
    note: 'E2E vault test'
  })`);
  await sleep(250);
  const vaultPath = path.join(env.fakeHome, '.config', 'velvy', 'passwords-chromium.enc.json');
  const vaultStat = fs.statSync(vaultPath);
  const vaultRaw = fs.readFileSync(vaultPath, 'utf8');
  const vaultModeOk = (vaultStat.mode & 0o777) === 0o600;
  const noPlaintext = !vaultRaw.includes('SuperSecret!2026') && vaultRaw.includes('aes-256-gcm');

  snap = await shell.eval('window.velvy.getSnapshot()');
  const savedPw = snap.savedPasswords[0];
  const loginTabSnap = snap.tabs.find((t) => t.id === loginTabId);
  const revealed = await shell.eval(`window.velvy.revealPassword(${JSON.stringify(savedPw.id)})`);
  const copied = await shell.eval(`window.velvy.copyPassword(${JSON.stringify(savedPw.id)})`);
  const autofilled = await shell.eval(`window.velvy.autofillPassword(${JSON.stringify(savedPw.id)})`);
  await sleep(200);
  const filledVals = await loginCdp.eval(`({ u: document.getElementById('u').value, p: document.getElementById('p').value })`);
  await loginCdp.eval(`document.getElementById('p').focus()`);
  await sleep(250);
  const hasInlinePopover = await loginCdp.eval(`Boolean(document.getElementById('__velvy_pw_popover__'))`);

  await shell.eval('window.velvy.lockPasswordVault()');
  await sleep(150);
  const snapLocked = await shell.eval('window.velvy.getSnapshot()');
  const revealWhileLocked = await shell.eval(`window.velvy.revealPassword(${JSON.stringify(savedPw.id)})`);
  const unlockRes = await shell.eval('window.velvy.unlockPasswordVault()');
  await sleep(200);
  const snapUnlocked = await shell.eval('window.velvy.getSnapshot()');

  record(
    '5. AES-256-GCM Password Vault + 0o600 + Autofill + Lock/Unlock + Inline Popover',
    savePwRes.ok &&
      vaultModeOk &&
      noPlaintext &&
      loginTabSnap?.hasPasswordForm === true &&
      hasInlinePopover &&
      revealed?.password === 'SuperSecret!2026' &&
      copied === true &&
      autofilled === true &&
      filledVals.u === 'alice@velvy.test' &&
      filledVals.p === 'SuperSecret!2026' &&
      snapLocked.passwordVaultLocked === true &&
      snapLocked.savedPasswords.length === 0 &&
      revealWhileLocked === null &&
      unlockRes?.ok === true &&
      snapUnlocked.passwordVaultLocked === false &&
      snapUnlocked.savedPasswords.length === 1
  );

  await loginCdp.eval(`(() => {
    document.getElementById('u').value = 'bob@velvy.test';
    document.getElementById('p').value = 'NewCapturedPass!99';
    document.getElementById('f').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);
  let savePromptOv = null;
  for (let i = 0; i < 15; i++) {
    await sleep(200);
    const s = await shell.eval('window.velvy.getSnapshot()');
    if (s.overlay?.type === 'password-save-prompt') {
      savePromptOv = s.overlay;
      break;
    }
  }
  let autoSavedOk = false;
  if (savePromptOv) {
    const resp = await shell.eval(
      `window.velvy.respondPasswordSavePrompt(${JSON.stringify(savePromptOv.requestId)}, { action: 'save', username: 'bob@velvy.test' })`
    );
    await sleep(200);
    const sAfter = await shell.eval('window.velvy.getSnapshot()');
    autoSavedOk = resp?.ok === true && sAfter.savedPasswords.some((x) => x.username === 'bob@velvy.test');
    const bob = sAfter.savedPasswords.find((x) => x.username === 'bob@velvy.test');
    if (bob) await shell.eval(`window.velvy.deletePassword(${JSON.stringify(bob.id)})`);
  }
  record(
    '6. Automatic Password Capture triggers password-save-prompt & saves into vault',
    Boolean(savePromptOv && savePromptOv.username === 'bob@velvy.test' && autoSavedOk)
  );

  await shell.eval(
    `window.velvy.showOverlay({ type: 'password-editor', passwordId: ${JSON.stringify(savedPw.id)}, returnToSettingsTab: 'passwords' })`
  );
  await sleep(150);
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);
  snap = await shell.eval('window.velvy.getSnapshot()');
  record(
    '7. Edit Password close returns to Settings → Passwords',
    snap.overlay?.type === 'settings' && snap.overlay?.initialTab === 'passwords'
  );
  await shell.eval('window.velvy.hideOverlay()');
  await shell.eval(`window.velvy.deletePassword(${JSON.stringify(savedPw.id)})`);
  await sleep(150);

  // 8. 2-Pane Split View (open, ratio=0.62, double swap, Arc-style park/restore on tab click, replace selected pane, close)
  await shell.eval(`window.velvy.openSplitView(${JSON.stringify(tabBId)})`);
  await sleep(300);
  await shell.eval('window.velvy.setSplitRatio(0.62)');
  await sleep(150);
  const snapSplit = await shell.eval('window.velvy.getSnapshot()');
  const leftBefore = snapSplit.activeTabId;
  const rightBefore = snapSplit.splitRightTabId;
  const favAlphaTab = snapSplit.tabs.find((t) => t.url.includes('/page-a'));
  const splitTargets = await fetchTargets(CDP_PORT);
  const splitTargetA = splitTargets.find((t) => t.url === baseUrl + '/page-a');
  const splitTargetB = splitTargets.find((t) => t.url === baseUrl + '/page-b');
  const cdpA = splitTargetA ? new CdpClient(splitTargetA.webSocketDebuggerUrl) : null;
  const cdpB = splitTargetB ? new CdpClient(splitTargetB.webSocketDebuggerUrl) : null;
  if (cdpA) await cdpA.connect();
  if (cdpB) await cdpB.connect();
  const probePaneVisible = async (cdpClient) => {
    if (!cdpClient) return false;
    const res = await cdpClient.eval(`new Promise((resolve) => {
      let raf = false;
      const timer = setTimeout(() => resolve({ vis: document.visibilityState, raf }), 350);
      requestAnimationFrame(() => {
        raf = true;
        clearTimeout(timer);
        resolve({ vis: document.visibilityState, raf });
      });
    })`);
    return res?.vis === 'visible' && res?.raf === true;
  };
  const bothVisBefore = (await probePaneVisible(loginCdp)) && (await probePaneVisible(cdpB));

  await shell.eval('window.velvy.swapSplitPanes()');
  await sleep(250);
  const snapSwapped = await shell.eval('window.velvy.getSnapshot()');
  const bothVisSwap1 = (await probePaneVisible(loginCdp)) && (await probePaneVisible(cdpB));

  await shell.eval('window.velvy.swapSplitPanes()');
  await sleep(250);
  const snapSwappedBack = await shell.eval('window.velvy.getSnapshot()');
  const bothVisSwap2 = (await probePaneVisible(loginCdp)) && (await probePaneVisible(cdpB));

  // Clicking a 3rd tab must NOT replace a Split View pane: parks (leftBefore | rightBefore) and opens 3rd tab alone
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(favAlphaTab.id)})`);
  await sleep(250);
  const snapParked = await shell.eval('window.velvy.getSnapshot()');
  const thirdTabSoloOk =
    snapParked.activeTabId === favAlphaTab.id &&
    snapParked.splitRightTabId === null &&
    snapParked.savedSplitPair?.leftTabId === leftBefore &&
    snapParked.savedSplitPair?.rightTabId === rightBefore;

  // Clicking back to either paired tab restores the (leftBefore | rightBefore) Split View pair
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(rightBefore)})`);
  await sleep(250);
  const snapRestored = await shell.eval('window.velvy.getSnapshot()');
  const restoredPairOk =
    snapRestored.activeTabId === leftBefore &&
    snapRestored.splitRightTabId === rightBefore &&
    snapRestored.focusedPane === 'right' &&
    snapRestored.savedSplitPair === null &&
    (await probePaneVisible(loginCdp)) &&
    (await probePaneVisible(cdpB));

  // Right-click -> Open in Split View replaces the SELECTED pane (Left when left focused, Right when right focused)
  await shell.eval(`window.velvy.focusPane('left')`);
  await sleep(120);
  await shell.eval(`window.velvy.openSplitView(${JSON.stringify(favAlphaTab.id)})`);
  await sleep(250);
  const snapReplaceLeft = await shell.eval('window.velvy.getSnapshot()');
  const replaceLeftOk =
    snapReplaceLeft.activeTabId === favAlphaTab.id &&
    snapReplaceLeft.splitRightTabId === rightBefore &&
    snapReplaceLeft.focusedPane === 'left' &&
    (await probePaneVisible(cdpA)) &&
    (await probePaneVisible(cdpB));

  await shell.eval(`window.velvy.focusPane('right')`);
  await sleep(120);
  await shell.eval(`window.velvy.openSplitView(${JSON.stringify(leftBefore)})`);
  await sleep(250);
  const snapReplaceRight = await shell.eval('window.velvy.getSnapshot()');
  const replaceRightOk =
    snapReplaceRight.activeTabId === favAlphaTab.id &&
    snapReplaceRight.splitRightTabId === leftBefore &&
    snapReplaceRight.focusedPane === 'right' &&
    (await probePaneVisible(cdpA)) &&
    (await probePaneVisible(loginCdp));

  if (cdpA) cdpA.close();
  if (cdpB) cdpB.close();
  // Close left pane so loginTabId returns as active single tab for Check #9+
  await shell.eval(`window.velvy.closeSplitView('left')`);
  await sleep(200);
  const snapClosedSplit = await shell.eval('window.velvy.getSnapshot()');
  record(
    '8. 2-Pane Split View (open, ratio=0.62, double swap, Arc park/restore, replace selected pane, close)',
    rightBefore === tabBId &&
      Math.abs(snapSplit.splitRatio - 0.62) < 0.01 &&
      snapSwapped.activeTabId === rightBefore &&
      snapSwapped.splitRightTabId === leftBefore &&
      snapSwappedBack.activeTabId === leftBefore &&
      snapSwappedBack.splitRightTabId === rightBefore &&
      bothVisBefore &&
      bothVisSwap1 &&
      bothVisSwap2 &&
      thirdTabSoloOk &&
      restoredPairOk &&
      replaceLeftOk &&
      replaceRightOk &&
      snapClosedSplit.activeTabId === leftBefore &&
      snapClosedSplit.splitRightTabId === null &&
      snapClosedSplit.savedSplitPair === null,
    `vis=${bothVisBefore}/${bothVisSwap1}/${bothVisSwap2}, park=${thirdTabSoloOk}, restore=${restoredPairOk}, repL=${replaceLeftOk}, repR=${replaceRightOk}`
  );

  // 9. Sidebar mutations & nested Bookmark Folders (create, sub-folder, rename, collapse, move, cycle guard, delete)
  await shell.eval(`window.velvy.renameTab(${JSON.stringify(loginTabId)}, 'Custom Login Name')`);
  await shell.eval(
    `window.velvy.addBookmark(${JSON.stringify(spaceId)}, { title: 'Test BM', url: ${JSON.stringify(baseUrl + '/page-a')} })`
  );
  await sleep(150);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const renamedTab = snap.tabs.find((t) => t.id === loginTabId);
  const bm = snap.config.spaces.find((s) => s.id === spaceId).bookmarks.find((b) => b.title === 'Test BM');
  await shell.eval(`window.velvy.renameBookmark(${JSON.stringify(spaceId)}, ${JSON.stringify(bm.id)}, 'Renamed BM')`);
  // Create top-level folder + nested sub-folder + add bookmark inside sub-folder
  const rootFolderId = await shell.eval(
    `window.velvy.createBookmarkFolder(${JSON.stringify(spaceId)}, 'Infra', null)`
  );
  const subFolderId = await shell.eval(
    `window.velvy.createBookmarkFolder(${JSON.stringify(spaceId)}, 'Monitoring', ${JSON.stringify(rootFolderId)})`
  );
  await shell.eval(
    `window.velvy.addBookmark(${JSON.stringify(spaceId)}, { title: 'Grafana', url: ${JSON.stringify(baseUrl + '/page-b')}, parentId: ${JSON.stringify(subFolderId)} })`
  );
  await shell.eval(
    `window.velvy.renameBookmark(${JSON.stringify(spaceId)}, ${JSON.stringify(subFolderId)}, 'Observability')`
  );
  await shell.eval(
    `window.velvy.toggleBookmarkFolder(${JSON.stringify(spaceId)}, ${JSON.stringify(rootFolderId)})`
  );
  await sleep(150);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const bmsMid = snap.config.spaces.find((s) => s.id === spaceId).bookmarks;
  const infraFld = bmsMid.find((n) => n.id === rootFolderId);
  const obsFld = infraFld?.children?.find((n) => n.id === subFolderId);
  const grafanaInSub = obsFld?.children?.some((n) => n.title === 'Grafana');
  const folderCollapsedOk = infraFld?.collapsed === true;
  // Collapse All & Expand All recursively across root + nested sub-folders
  await shell.eval(`window.velvy.setAllBookmarkFoldersCollapsed(${JSON.stringify(spaceId)}, true)`);
  await sleep(120);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const infraAllCol = snap.config.spaces.find((s) => s.id === spaceId).bookmarks.find((n) => n.id === rootFolderId);
  const obsAllCol = infraAllCol?.children?.find((n) => n.id === subFolderId);
  const collapseAllOk = infraAllCol?.collapsed === true && obsAllCol?.collapsed === true;
  await shell.eval(`window.velvy.setAllBookmarkFoldersCollapsed(${JSON.stringify(spaceId)}, false)`);
  await sleep(120);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const infraAllExp = snap.config.spaces.find((s) => s.id === spaceId).bookmarks.find((n) => n.id === rootFolderId);
  const obsAllExp = infraAllExp?.children?.find((n) => n.id === subFolderId);
  const expandAllOk = infraAllExp?.collapsed === false && obsAllExp?.collapsed === false;
  // Move top-level bookmark into nested sub-folder (should auto-expand) + test cycle guard + move back to root
  await shell.eval(
    `window.velvy.moveBookmarkItem(${JSON.stringify(spaceId)}, ${JSON.stringify(bm.id)}, ${JSON.stringify(subFolderId)})`
  );
  // Cycle attempt: moving parent folder into its own child sub-folder MUST be rejected
  await shell.eval(
    `window.velvy.moveBookmarkItem(${JSON.stringify(spaceId)}, ${JSON.stringify(rootFolderId)}, ${JSON.stringify(subFolderId)})`
  );
  await sleep(150);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const bmsAfterMove = snap.config.spaces.find((s) => s.id === spaceId).bookmarks;
  const infraAfterMove = bmsAfterMove.find((n) => n.id === rootFolderId);
  const obsAfterMove = infraAfterMove?.children?.find((n) => n.id === subFolderId);
  const movedIntoSubOk =
    Boolean(infraAfterMove) &&
    obsAfterMove?.children?.some((n) => n.id === bm.id && n.title === 'Renamed BM') &&
    !bmsAfterMove.some((n) => n.id === bm.id);
  // Move bookmark back to root via updateBookmark({ parentId: null }), then delete folder subtree
  await shell.eval(
    `window.velvy.updateBookmark(${JSON.stringify(spaceId)}, ${JSON.stringify(bm.id)}, { title: 'Renamed BM', url: ${JSON.stringify(baseUrl + '/page-a')}, parentId: null })`
  );
  await shell.eval(`window.velvy.deleteBookmark(${JSON.stringify(spaceId)}, ${JSON.stringify(rootFolderId)})`);
  await sleep(150);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const bmsFinal = snap.config.spaces.find((s) => s.id === spaceId).bookmarks;
  const bmBackAtRoot = bmsFinal.find((b) => b.id === bm.id)?.title === 'Renamed BM';
  const folderDeletedClean = !bmsFinal.some((n) => n.id === rootFolderId);
  record(
    '9. Sidebar mutations & nested Bookmark Folders (create/sub-folder/rename/collapse/move/cycle-guard/delete)',
    renamedTab?.customTitle === 'Custom Login Name' &&
      Boolean(rootFolderId) &&
      Boolean(subFolderId) &&
      obsFld?.title === 'Observability' &&
      grafanaInSub &&
      folderCollapsedOk &&
      collapseAllOk &&
      expandAllOk &&
      movedIntoSubOk &&
      bmBackAtRoot &&
      folderDeletedClean,
    `sub=${Boolean(obsFld)}, grafana=${grafanaInSub}, colAll=${collapseAllOk}, expAll=${expandAllOk}, move=${movedIntoSubOk}, backRoot=${bmBackAtRoot}`
  );

  // 10. Per-site Prevent Automatic New Tabs
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/popup')}, 'new-tab')`);
  await sleep(400);
  await shell.eval(`window.velvy.toggleBlockNewTabsForHost('127.0.0.1')`);
  await sleep(150);
  const popTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/popup'));
  const popCdp = new CdpClient(popTarget.webSocketDebuggerUrl);
  await popCdp.connect();
  const tabCountBefore = (await shell.eval('window.velvy.getSnapshot()')).tabs.length;
  await popCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 60, y: 55, button: 'left', clickCount: 1 });
  await popCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 60, y: 55, button: 'left', clickCount: 1 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const popTab = snap.tabs.find((t) => t.url.includes('/popup'));
  popCdp.close();
  record(
    '10. Per-site Prevent Automatic New Tabs blocks window.open() & increments badge',
    snap.tabs.length === tabCountBefore && (popTab?.blockedPopupsCount ?? 0) >= 1,
    `blockedPopupsCount=${popTab?.blockedPopupsCount}`
  );

  // 11. Scrollbars CSS, theme/bezel & Glance
  await shell.eval(`window.velvy.updateSettings({ showScrollbars: false, windowBezelWidth: 8, theme: 'light' })`);
  await sleep(250);
  const scrollbarHidden = await loginCdp.eval(`Boolean(document.getElementById('__velvy_hide_scrollbars__'))`);
  await shell.eval(`window.velvy.updateSettings({ showScrollbars: true, windowBezelWidth: 6, theme: 'dark' })`);
  await sleep(250);
  const scrollbarRestored = await loginCdp.eval(`!document.getElementById('__velvy_hide_scrollbars__')`);
  await shell.eval(`window.velvy.openGlance(${JSON.stringify(baseUrl + '/page-a')})`);
  await sleep(350);
  const snapGlance = await shell.eval('window.velvy.getSnapshot()');
  await shell.eval('window.velvy.closeGlance()');
  await sleep(150);
  const snapNoGlance = await shell.eval('window.velvy.getSnapshot()');
  record(
    '11. Scrollbars CSS, theme/bezel & Glance preview open/close',
    scrollbarHidden &&
      scrollbarRestored &&
      Boolean(snapGlance.glance?.url?.includes('/page-a')) &&
      snapNoGlance.glance === null
  );

  // 12. Custom TLS Pinning (self-signed cert-prompt -> trust-permanent -> HTTPS loads)
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(httpsBaseUrl + '/tls-ok')}, 'new-tab')`);
  let certOv = null;
  for (let i = 0; i < 20; i++) {
    await sleep(200);
    const s = await shell.eval('window.velvy.getSnapshot()');
    if (s.overlay?.type === 'cert-prompt') {
      certOv = s.overlay;
      break;
    }
  }
  let tlsLoadedOk = false;
  let tlsPinnedInConfig = false;
  if (certOv) {
    await shell.eval(`window.velvy.respondCertPrompt(${JSON.stringify(certOv.requestId)}, 'trust-permanent')`);
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      const s = await shell.eval('window.velvy.getSnapshot()');
      tlsPinnedInConfig = (s.config.trustedCerts || []).some(
        (c) => c.host === '127.0.0.1' && c.fingerprint === certOv.fingerprint
      );
      const tlsTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.startsWith(httpsBaseUrl));
      if (tlsTarget && tlsTarget.title === 'Velvy TLS Pinned OK') {
        tlsLoadedOk = true;
        break;
      }
    }
    await shell.eval(`window.velvy.revokeTrustedCert('127.0.0.1')`);
  }
  record(
    '12. Custom TLS Pinning (cert-prompt -> SHA-256 trust-permanent -> loads HTTPS)',
    Boolean(
      certOv &&
        /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(certOv.fingerprint || '') &&
        tlsPinnedInConfig &&
        tlsLoadedOk
    )
  );

  // 13. HTTP Basic Auth modal
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/basic-auth')}, 'new-tab')`);
  let authOv = null;
  for (let i = 0; i < 20; i++) {
    await sleep(200);
    const s = await shell.eval('window.velvy.getSnapshot()');
    if (s.overlay?.type === 'auth-prompt') {
      authOv = s.overlay;
      break;
    }
  }
  let authLoadedOk = false;
  if (authOv) {
    await shell.eval(
      `window.velvy.respondAuthPrompt(${JSON.stringify(authOv.requestId)}, { username: 'admin', password: 's3cr3t', remember: false })`
    );
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      const authTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/basic-auth'));
      if (authTarget && authTarget.title === 'Velvy Auth OK') {
        authLoadedOk = true;
        break;
      }
    }
  }
  record(
    '13. HTTP Basic Auth modal (401 -> auth-prompt -> credentials -> 200 OK)',
    Boolean(authOv && authOv.realm === 'Velvy Internal' && authLoadedOk)
  );

  // 14. Space Auto-Routing + BrowsingDataRemover
  snap = await shell.eval('window.velvy.getSnapshot()');
  const otherSpace = snap.config.spaces.find((s) => s.id !== snap.activeSpaceId);
  assert(otherSpace, 'At least 2 spaces exist');
  await shell.eval(`window.velvy.updateSettings({
    spaceRoutingRules: [{ id: 'e2e-route', pattern: '*/routed-target', spaceId: ${JSON.stringify(otherSpace.id)}, enabled: true }]
  })`);
  await sleep(150);
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/routed-target')}, 'new-tab')`);
  await sleep(400);
  const snapRouted = await shell.eval('window.velvy.getSnapshot()');
  await shell.eval(`window.velvy.clearSiteData('127.0.0.1')`);
  await shell.eval(`window.velvy.clearSpaceData(${JSON.stringify(otherSpace.id)}, 'cache')`);
  await shell.eval(`window.velvy.switchSpace(${JSON.stringify(spaceId)})`);
  await sleep(200);
  record(
    '14. Space Auto-Routing auto-switches Space & BrowsingDataRemover clears data',
    snapRouted.activeSpaceId === otherSpace.id &&
      snapRouted.tabs.some((t) => t.spaceId === otherSpace.id && t.url.includes('/routed-target'))
  );

  // 15-16. Visual Element Picker CSS Zapper + Link Hover Preview Pill
  const pageATab = (await shell.eval('window.velvy.getSnapshot()')).tabs.find((t) => t.url.includes('/page-a'));
  assert(pageATab, 'Page A exists');
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(pageATab.id)})`);
  await sleep(300);
  const pageATarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/page-a'));
  const pageACdp = new CdpClient(pageATarget.webSocketDebuggerUrl);
  await pageACdp.connect();

  await shell.eval('window.velvy.startElementPicker()');
  await sleep(250);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 140, y: 110 });
  await sleep(120);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 140, y: 110, button: 'left', clickCount: 1 });
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 140, y: 110, button: 'left', clickCount: 1 });
  await sleep(450);
  const bannerHidden = await pageACdp.eval(`getComputedStyle(document.getElementById('zappable-banner')).display`);
  const snapZapped = await shell.eval('window.velvy.getSnapshot()');
  const savedZapRule = (snapZapped.config.pageModifications || []).some(
    (m) => m.host === '127.0.0.1' && (m.selectors || []).includes('#zappable-banner')
  );
  await shell.eval(`window.velvy.clearPageModifications('127.0.0.1')`);
  await sleep(250);
  const bannerRestored = await pageACdp.eval(`getComputedStyle(document.getElementById('zappable-banner')).display`);
  record(
    '15. Visual Element Picker & pageModifications CSS Zapper',
    bannerHidden === 'none' && savedZapRule && bannerRestored !== 'none'
  );

  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 30 });
  await sleep(300);
  const hoverPillPresent = await pageACdp.eval(`Boolean(document.getElementById('__velvy_link_preview_host__'))`);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 300 });
  await sleep(250);
  const hoverPillHidden = await pageACdp.eval(`!document.getElementById('__velvy_link_preview_host__')`);
  pageACdp.close();
  record(
    '16. Link Hover Preview Pill (closed Shadow DOM mounts & hides on leave)',
    hoverPillPresent && hoverPillHidden
  );

  // 17-19. Online checks (Ad Blocker, Search Suggestions, Updater/Tech Stack) unless VELVY_OFFLINE=1
  if (!OFFLINE) {
    await shell.eval(`window.velvy.updateAdBlockerConfig({ enabled: true, cosmeticFiltering: true })`);
    await sleep(150);
    await shell.eval(`window.velvy.openUrl('https://example.com/', 'new-tab')`);
    let exTarget = null;
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      exTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.startsWith('https://example.com'));
      if (exTarget) break;
    }
    assert(exTarget, 'example.com target loaded');
    const exCdp = new CdpClient(exTarget.webSocketDebuggerUrl);
    await exCdp.connect();
    let hasCosmeticStyle = false;
    for (let i = 0; i < 15; i++) {
      await sleep(250);
      hasCosmeticStyle = await exCdp.eval(
        `Boolean(document.getElementById('__velvy_adblock_cosmetic__'))`
      );
      if (hasCosmeticStyle) break;
    }
    const adFetchResult = await exCdp.eval(
      `fetch('https://doubleclick.net/velvy-ad-test.js').then(() => 'allowed').catch(() => 'blocked')`
    );
    await sleep(250);
    snap = await shell.eval('window.velvy.getSnapshot()');
    const exTab = snap.tabs.find((t) => t.url.startsWith('https://example.com'));
    await shell.eval(`window.velvy.updateAdBlockerConfig({ enabled: false })`);
    await sleep(250);
    const cosmeticCleared = await exCdp.eval(`!document.getElementById('__velvy_adblock_cosmetic__')`);
    await shell.eval(`window.velvy.updateAdBlockerConfig({ enabled: true })`);
    await sleep(200);
    exCdp.close();
    record(
      '17. Built-in Ad Blocker (subresource block + cosmetic CSS + clean disable handoff)',
      hasCosmeticStyle && adFetchResult === 'blocked' && (exTab?.blockedCount ?? 0) >= 1 && cosmeticCleared,
      `blockedCount=${exTab?.blockedCount}`
    );

    const localSug = await shell.eval(`window.velvy.fetchSearchSuggestions('http://localhost:8080')`);
    const liveSug = await shell.eval(`window.velvy.fetchSearchSuggestions('chromium browser')`, false, 20000);
    const updateState = await shell.eval('window.velvy.checkAppUpdate()', false, 25000);
    const techStack = await shell.eval('window.velvy.checkTechStackUpdates()', false, 25000);
    const techItems = Array.isArray(techStack?.items) ? techStack.items : [];
    const byId = (id) => techItems.find((x) => x.id === id);
    const chromiumTech = byId('chromium');
    const v8Tech = byId('v8');
    const blinkTech = byId('blink');
    const velvyTech = byId('velvy');
    const tsTech = byId('typescript');
    const viteTech = byId('vite');
    const reactTech = byId('react');
    const nodeTech = byId('nodejs');
    const allCheckedLive =
      techItems.length >= 16 &&
      techItems.every((x) => x.status === 'latest' || x.status === 'update-available' || x.status === 'error');
    const coreTechOk =
      Boolean(chromiumTech?.latestVersion && (chromiumTech.status === 'latest' || chromiumTech.status === 'update-available')) &&
      Boolean(v8Tech?.currentVersion && v8Tech?.latestVersion) &&
      Boolean(blinkTech?.currentVersion && blinkTech?.latestVersion) &&
      Boolean(velvyTech?.currentVersion) &&
      Boolean(tsTech?.latestVersion && (tsTech.status === 'latest' || tsTech.status === 'update-available')) &&
      Boolean(viteTech?.latestVersion && (viteTech.status === 'latest' || viteTech.status === 'update-available')) &&
      Boolean(reactTech?.latestVersion && (reactTech.status === 'latest' || reactTech.status === 'update-available')) &&
      Boolean(nodeTech?.latestVersion && (nodeTech.status === 'latest' || nodeTech.status === 'update-available'));
    const updateStatusOk =
      updateState?.status === 'up-to-date' ||
      (updateState?.status === 'available' &&
        Boolean(updateState.available?.zipUrl) &&
        /^[0-9a-f]{64}$/i.test(updateState.available?.sha256 || '') &&
        Number(updateState.available?.size || 0) > 0 &&
        updateState.available?.canAutoInstall === true);
    record(
      '18. Search Suggestions privacy guard + live GitHub Updater + Full Live Tech Stack Checker',
      Array.isArray(localSug) &&
        localSug.length === 0 &&
        Array.isArray(liveSug) &&
        liveSug.length >= 1 &&
        updateState?.currentVersion === PKG_VERSION &&
        updateStatusOk &&
        allCheckedLive &&
        coreTechOk,
      `liveSug=${liveSug.length}, update=${updateState?.status}, techCount=${techItems.length}, updates=${techStack?.updatesCount ?? -1}, errors=${techStack?.errorsCount ?? -1}, chromium=${chromiumTech?.currentVersion}->${chromiumTech?.latestVersion}, v8=${v8Tech?.currentVersion}->${v8Tech?.latestVersion}`
    );
  }

  // 18b. Hidden 3-click Settings gear Local Velvy Updater (.zip validation, staging & cancel)
  await shell.eval(`window.velvy.showOverlay({ type: 'settings', initialTab: 'about' })`);
  await sleep(300);
  const hadCheckBtnBefore = await overlay.eval(
    `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Check for Updates'))`
  );
  // Triple-click the Settings gear icon in SettingsModal sidebar header
  await overlay.eval(`(() => {
    const icon = document.querySelector('aside svg.lucide-settings');
    const box = icon?.closest('div');
    if (box) { box.click(); box.click(); box.click(); }
  })()`);
  await sleep(250);
  const hasLocalBtnAfter3Clicks = await overlay.eval(
    `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Update from Local'))`
  );
  const localReady = await shell.eval('window.velvy.selectLocalAppUpdate()', false, 15000);
  await sleep(200);
  const readyCardVisible = await overlay.eval(
    `document.body.innerText.includes('Velvy v0.1.99 Verified & Ready') && document.body.innerText.includes('Local Package')`
  );
  const afterCancel = await shell.eval('window.velvy.cancelAppUpdate()');
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);
  const sourceZipStillIntact = fs.existsSync(mockLocalZipPath);
  record(
    '18b. Hidden 3-click gear Local Velvy Updater (UI toggle, .zip bundle verify, ready & cancel)',
    hadCheckBtnBefore &&
      hasLocalBtnAfter3Clicks &&
      localReady?.status === 'ready' &&
      localReady?.available?.version === '0.1.99' &&
      localReady?.available?.releaseUrl === '' &&
      /^[0-9a-f]{64}$/i.test(localReady?.available?.sha256 || '') &&
      readyCardVisible &&
      afterCancel?.status === 'idle' &&
      afterCancel?.available === null &&
      sourceZipStillIntact,
    `ver=${localReady?.available?.version}, status=${localReady?.status}->${afterCancel?.status}`
  );

  // 18c. Native Chrome Extension Toolbar Icon, Live Badge, Pin/Unpin & ExtensionPopup
  const extDir = path.join(env.tmpRoot, 'velvy-test-ext');
  fs.mkdirSync(extDir, { recursive: true });
  // Minimal valid 1x1 PNG icon
  fs.writeFileSync(
    path.join(extDir, 'icon.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    )
  );
  fs.writeFileSync(
    path.join(extDir, 'manifest.json'),
    JSON.stringify(
      {
        manifest_version: 3,
        name: 'Velvy Ext Test',
        version: '1.2.3',
        description: 'Automated test extension for Velvy sidebar toolbar & native popup',
        permissions: ['activeTab', 'tabs'],
        background: { service_worker: 'bg.js' },
        icons: { '48': 'icon.png' },
        action: {
          default_title: 'Velvy Ext Action',
          default_icon: { '48': 'icon.png' },
          default_popup: 'popup.html'
        }
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(extDir, 'bg.js'),
    `
      const applyBadge = () => {
        chrome.action.setBadgeText({ text: '2' });
        chrome.action.setBadgeBackgroundColor({ color: '#175ddc' });
      };
      chrome.runtime.onInstalled.addListener(applyBadge);
      chrome.runtime.onStartup.addListener(applyBadge);
      applyBadge();
    `
  );
  fs.writeFileSync(
    path.join(extDir, 'popup.html'),
    `<!doctype html><html><body style="width:260px;height:140px;margin:0;padding:12px;font-family:sans-serif">
      <div id="ext-heading">Velvy Ext Popup Ready</div>
      <div id="ext-tab-url">loading</div>
      <script src="popup.js"></script>
    </body></html>`
  );
  fs.writeFileSync(
    path.join(extDir, 'popup.js'),
    `
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const el = document.getElementById('ext-tab-url');
        if (el) el.textContent = (tabs && tabs[0] && tabs[0].url) ? tabs[0].url : 'none';
      });
    `
  );

  const extInstall = await shell.eval(
    `window.velvy.installUnpackedExtension(${JSON.stringify(extDir)})`,
    false,
    10000
  );
  const extId = extInstall?.id || '';
  let extInfo = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const s = await shell.eval('window.velvy.getSnapshot()');
    const found = (s.extensions || []).find((x) => x.id === extId);
    if (found && found.badgeText === '2' && found.iconDataUrl) {
      extInfo = found;
      break;
    }
    extInfo = found || extInfo;
  }

  const sidebarBtnState = await shell.eval(`(() => {
    const btn = document.querySelector('[data-velvy-ext-action="${extId}"]');
    if (!btn) return null;
    const img = btn.querySelector('img');
    return {
      hasImg: Boolean(img && img.getAttribute('src')?.startsWith('data:image/png;base64,')),
      badge: btn.innerText.trim(),
      title: btn.getAttribute('title') || ''
    };
  })()`);

  // Click sidebar extension icon to launch native Chromium ExtensionPopup
  await shell.eval(`(() => {
    const btn = document.querySelector('[data-velvy-ext-action="${extId}"]');
    if (btn) btn.click();
  })()`);

  let popupTarget = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const list = await fetchTargets(CDP_PORT);
    popupTarget = list.find((t) => t.url === `chrome-extension://${extId}/popup.html`);
    if (popupTarget) break;
  }

  let popupState = null;
  if (popupTarget) {
    const popupCdp = new CdpClient(popupTarget.webSocketDebuggerUrl);
    try {
      await popupCdp.connect();
      for (let i = 0; i < 25; i++) {
        popupState = await popupCdp.eval(`({
          heading: document.getElementById('ext-heading')?.textContent || '',
          tabUrl: document.getElementById('ext-tab-url')?.textContent || ''
        })`);
        if (popupState?.tabUrl && popupState.tabUrl !== 'loading') break;
        await sleep(100);
      }
    } finally {
      popupCdp.close();
    }
  }

  // Toggle popup closed via second action trigger
  const closeRes = await shell.eval(`window.velvy.triggerExtensionAction(${JSON.stringify(extId)})`);
  let popupClosed = false;
  for (let i = 0; i < 20; i++) {
    await sleep(100);
    const list = await fetchTargets(CDP_PORT);
    if (!list.some((t) => t.url === `chrome-extension://${extId}/popup.html`)) {
      popupClosed = true;
      break;
    }
  }

  // Test Pin / Unpin sidebar toggle + Uninstall cleanup
  await shell.eval(`window.velvy.toggleExtensionPin(${JSON.stringify(extId)})`);
  await sleep(250);
  const hiddenAfterUnpin = await shell.eval(
    `!document.querySelector('[data-velvy-ext-action="${extId}"]')`
  );
  await shell.eval(`window.velvy.toggleExtensionPin(${JSON.stringify(extId)})`);
  await sleep(250);
  const shownAfterRepin = await shell.eval(
    `Boolean(document.querySelector('[data-velvy-ext-action="${extId}"]'))`
  );
  await shell.eval(`window.velvy.uninstallExtension(${JSON.stringify(extId)})`);
  await sleep(250);
  const removedAfterUninstall = await shell.eval(
    `window.velvy.getSnapshot().then((s) => !(s.extensions || []).some((x) => x.id === ${JSON.stringify(extId)}))`
  );

  record(
    '18c. Native Chrome Extension sidebar icon, live badge, Pin/Unpin & ExtensionPopup',
    Boolean(
      extInstall?.ok &&
        extInfo?.hasAction &&
        extInfo?.hasPopup &&
        extInfo?.badgeText === '2' &&
        extInfo?.badgeBackgroundColor === '#175ddc' &&
        sidebarBtnState?.hasImg &&
        sidebarBtnState?.badge === '2' &&
        popupState?.heading === 'Velvy Ext Popup Ready' &&
        popupState?.tabUrl?.startsWith('http') &&
        closeRes?.ok &&
        closeRes?.action === 'closed' &&
        popupClosed &&
        hiddenAfterUnpin &&
        shownAfterRepin &&
        removedAfterUninstall
    ),
    `ext=${extId.slice(0, 8)}, badge=${extInfo?.badgeText}, popupTab=${popupState?.tabUrl || 'none'}, closed=${popupClosed}, pin=${hiddenAfterUnpin}/${shownAfterRepin}`
  );

  // 18d. Per-Space Persistent Isolated StoragePartitions (Work vs Personal vs Client + rel="noopener" + Clear Space Data)
  const openAndReadSession = async (shellClient, pathAndQuery) => {
    const targetUrl = `${baseUrl}${pathAndQuery}`;
    await shellClient.eval(`window.velvy.openUrl(${JSON.stringify(targetUrl)}, 'new-tab')`);
    let target = null;
    for (let i = 0; i < 40; i++) {
      await sleep(120);
      const list = await fetchTargets(CDP_PORT);
      target = list.find((t) => t.url === targetUrl);
      if (target) break;
    }
    if (!target) return null;
    const cdp = new CdpClient(target.webSocketDebuggerUrl);
    try {
      await cdp.connect();
      for (let i = 0; i < 25; i++) {
        const res = await cdp.eval('window.__velvySession || null');
        if (res) return { ...res, wsUrl: target.webSocketDebuggerUrl };
        await sleep(100);
      }
      return null;
    } finally {
      cdp.close();
    }
  };

  // (a) Set account in default Work Space (`space-work`)
  await shell.eval(`window.velvy.switchSpace('space-work')`);
  await sleep(150);
  const workSet = await openAndReadSession(shell, '/session-check?set=work-acct&tag=work-set');

  // (b) Switch to Personal Space (`space-personal`): must have ZERO cookies/localStorage from Work
  await shell.eval(`window.velvy.switchSpace('space-personal')`);
  await sleep(150);
  const personalBefore = await openAndReadSession(shell, '/session-check?tag=personal-before');
  const personalSet = await openAndReadSession(shell, '/session-check?set=personal-acct&tag=personal-set');

  // (c) Click <a target="_blank" rel="noopener"> inside Personal Space -> must inherit Personal's StoragePartition
  // First clear the 127.0.0.1 Prevent-Auto-New-Tabs rule left over from Check #10!
  await shell.eval('window.velvy.clearBlockNewTabsHosts()');
  await sleep(100);
  let noopenerSession = null;
  let noopenerSpaceId = '';
  if (personalSet?.wsUrl) {
    const pCdp = new CdpClient(personalSet.wsUrl);
    try {
      await pCdp.connect();
      const rect = await pCdp.eval(`(() => {
        const r = document.getElementById('noopener-link').getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      await pCdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: rect.x,
        y: rect.y,
        button: 'left',
        clickCount: 1
      });
      await pCdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: rect.x,
        y: rect.y,
        button: 'left',
        clickCount: 1
      });
    } finally {
      pCdp.close();
    }
    let noTarget = null;
    for (let i = 0; i < 35; i++) {
      await sleep(120);
      const list = await fetchTargets(CDP_PORT);
      noTarget = list.find((t) => t.url === `${baseUrl}/session-check?tag=noopener`);
      if (noTarget) break;
    }
    if (noTarget) {
      const nCdp = new CdpClient(noTarget.webSocketDebuggerUrl);
      try {
        await nCdp.connect();
        for (let i = 0; i < 20; i++) {
          noopenerSession = await nCdp.eval('window.__velvySession || null');
          if (noopenerSession) break;
          await sleep(100);
        }
      } finally {
        nCdp.close();
      }
    }
    const snapAfterNo = await shell.eval('window.velvy.getSnapshot()');
    const noTab = snapAfterNo.tabs.find((t) => t.url === `${baseUrl}/session-check?tag=noopener`);
    noopenerSpaceId = noTab?.spaceId || '';
  }

  // (c2) COOP (Cross-Origin-Opener-Policy: same-origin) BrowsingInstance swap
  // inside Personal Space must preserve Personal's fixed StoragePartition.
  const personalCoop = await openAndReadSession(shell, '/session-check?coop=1&tag=personal-coop');

  // (c3) Opening a URL from a Chrome Extension (`chrome.tabs.create`) while
  // Personal Space is active must land in Personal's isolated StoragePartition
  // (never Work's default partition!).
  let extPersonalSession = null;
  let extPersonalSpaceId = '';
  {
    const ext2Dir = path.join(env.tmpRoot, 'velvy-space-opener-ext');
    fs.mkdirSync(ext2Dir, { recursive: true });
    fs.writeFileSync(
      path.join(ext2Dir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Velvy Space Opener Test',
        version: '1.0.0',
        permissions: ['tabs'],
        action: { default_popup: 'popup.html' }
      })
    );
    fs.writeFileSync(
      path.join(ext2Dir, 'popup.html'),
      `<!doctype html><html><body><script src="popup.js"></script></body></html>`
    );
    fs.writeFileSync(
      path.join(ext2Dir, 'popup.js'),
      `chrome.tabs.create({ url: ${JSON.stringify(`${baseUrl}/session-check?tag=ext-personal`)} });`
    );
    const ext2Inst = await shell.eval(
      `window.velvy.installUnpackedExtension(${JSON.stringify(ext2Dir)})`,
      false,
      10000
    );
    if (ext2Inst?.ok && ext2Inst.id) {
      await sleep(300);
      await shell.eval(`window.velvy.triggerExtensionAction(${JSON.stringify(ext2Inst.id)})`);
      let extTabTarget = null;
      for (let i = 0; i < 30; i++) {
        await sleep(150);
        const list = await fetchTargets(CDP_PORT);
        extTabTarget = list.find((t) => t.url === `${baseUrl}/session-check?tag=ext-personal`);
        if (extTabTarget) break;
      }
      if (extTabTarget) {
        const eCdp = new CdpClient(extTabTarget.webSocketDebuggerUrl);
        try {
          await eCdp.connect();
          for (let i = 0; i < 20; i++) {
            extPersonalSession = await eCdp.eval('window.__velvySession || null');
            if (extPersonalSession) break;
            await sleep(100);
          }
        } finally {
          eCdp.close();
        }
      }
      const snapAfterExt = await shell.eval('window.velvy.getSnapshot()');
      const extTabRec = snapAfterExt.tabs.find(
        (t) => t.url === `${baseUrl}/session-check?tag=ext-personal`
      );
      extPersonalSpaceId = extTabRec?.spaceId || '';
      await shell.eval(`window.velvy.uninstallExtension(${JSON.stringify(ext2Inst.id)})`);
      await sleep(200);
    }
  }

  // (d) Create a 3rd Space (even passing isolatedSession:false must force isolatedSession:true)
  await shell.eval(
    `window.velvy.createSpace({ name: 'Client', icon: '🧪', accentColor: '#f59e0b', isolatedSession: false })`
  );
  await sleep(200);
  const snapClient = await shell.eval('window.velvy.getSnapshot()');
  const clientSpace = snapClient.config.spaces.find((s) => s.name === 'Client');
  const clientSpaceId = clientSpace?.id || '';
  const clientBefore = await openAndReadSession(shell, '/session-check?tag=client-before');
  const clientSet = await openAndReadSession(shell, '/session-check?set=client-acct&tag=client-set');

  // (e) Clear ONLY Client Space's cookies/storage -> Client clears while Work & Personal stay logged in!
  await shell.eval(`window.velvy.clearSpaceData(${JSON.stringify(clientSpaceId)}, 'all')`);
  await sleep(500);
  const clientAfterClear = await openAndReadSession(shell, '/session-check?tag=client-after-clear');

  await shell.eval(`window.velvy.switchSpace('space-work')`);
  await sleep(150);
  const workStillIntact = await openAndReadSession(shell, '/session-check?tag=work-verify');

  await shell.eval(`window.velvy.switchSpace('space-personal')`);
  await sleep(150);
  const personalStillIntact = await openAndReadSession(shell, '/session-check?tag=personal-verify');

  // Clean up temporary Client Space
  await shell.eval(`window.velvy.deleteSpace(${JSON.stringify(clientSpaceId)})`);
  await sleep(200);

  record(
    '18d. Per-Space isolated StoragePartitions (Work/Personal/Client, rel="noopener", COOP, ext-popup & clearSpaceData)',
    Boolean(
      workSet?.docCookie?.includes('velvy_acct=work-acct') &&
        workSet?.ls === 'work-acct' &&
        personalBefore &&
        !personalBefore.serverCookie.includes('work-acct') &&
        !personalBefore.docCookie.includes('work-acct') &&
        personalBefore.ls === null &&
        personalSet?.docCookie?.includes('velvy_acct=personal-acct') &&
        noopenerSession?.serverCookie?.includes('velvy_acct=personal-acct') &&
        noopenerSession?.ls === 'personal-acct' &&
        noopenerSpaceId === 'space-personal' &&
        personalCoop?.serverCookie?.includes('velvy_acct=personal-acct') &&
        personalCoop?.ls === 'personal-acct' &&
        extPersonalSession?.serverCookie?.includes('velvy_acct=personal-acct') &&
        extPersonalSession?.ls === 'personal-acct' &&
        extPersonalSpaceId === 'space-personal' &&
        clientSpace?.isolatedSession === true &&
        clientBefore &&
        !clientBefore.serverCookie.includes('acct') &&
        clientBefore.ls === null &&
        clientSet?.ls === 'client-acct' &&
        clientAfterClear &&
        !clientAfterClear.serverCookie.includes('client-acct') &&
        clientAfterClear.ls === null &&
        workStillIntact?.serverCookie?.includes('velvy_acct=work-acct') &&
        workStillIntact?.ls === 'work-acct' &&
        personalStillIntact?.serverCookie?.includes('velvy_acct=personal-acct') &&
        personalStillIntact?.ls === 'personal-acct'
    ),
    `work=${workStillIntact?.ls}, personal=${personalStillIntact?.ls}, noopener=${noopenerSession?.ls}@${noopenerSpaceId}, coop=${personalCoop?.ls}, ext=${extPersonalSession?.ls}@${extPersonalSpaceId}, clientCleared=${clientAfterClear?.ls === null}`
  );

  // 18e. Deep Space Isolation Regression Guards:
  //   (1) about:blank target="_blank" rel="noopener" from Personal -> navigated to /session-check
  //   (2) OAuth-style window.open(..., 'width=480,height=560') popup from Personal
  //   (3) Extension chrome.tabs.create while an isolated Space is on WelcomeCanvas (0 tabs) & Work is active in TabStripModel
  //   (4) moveTabToSpace from Work -> Personal re-homes WebContents into Personal's fixed partition
  //   (5) In-place navigation from chrome://version -> http:// inside Personal re-homes into Personal's fixed partition
  //   (6) Live TabInfo.storagePartition metadata ('default' vs 'velvy-space:space-personal')
  let blankNoopenerSession = null;
  let blankNoopenerSpaceId = '';
  let blankNoopenerPartition = '';
  let oauthPopupSession = null;
  let extEmptySpaceSession = null;
  let extEmptySpaceId = '';
  let welcomeIsoSpaceId = '';
  let movedTabSession = null;
  let movedTabPartition = '';
  let chromeToWebSession = null;
  let chromeToWebPartition = '';
  let workTabPartition = '';
  let personalTabPartition = '';
  {
    const snapParts = await shell.eval('window.velvy.getSnapshot()');
    const workPartTab = snapParts.tabs.find(
      (t) => t.spaceId === 'space-work' && !t.isSleeping && t.url.includes('/session-check')
    );
    const persPartTab = snapParts.tabs.find(
      (t) => t.spaceId === 'space-personal' && !t.isSleeping && t.url.includes('/session-check')
    );
    workTabPartition = workPartTab?.storagePartition || '';
    personalTabPartition = persPartTab?.storagePartition || '';

    // (1) about:blank rel="noopener" from Personal
    await shell.eval(`window.velvy.switchSpace('space-personal')`);
    await sleep(150);
    if (personalStillIntact?.wsUrl) {
      const beforeIds = new Set((await fetchTargets(CDP_PORT)).map((t) => t.id));
      const pCdp = new CdpClient(personalStillIntact.wsUrl);
      try {
        await pCdp.connect();
        await pCdp.send('Runtime.evaluate', {
          expression: `document.getElementById('blank-noopener-link').click()`,
          userGesture: true
        });
      } finally {
        pCdp.close();
      }
      let blankTarget = null;
      for (let i = 0; i < 30; i++) {
        await sleep(120);
        const list = await fetchTargets(CDP_PORT);
        blankTarget = list.find((t) => t.type === 'page' && !beforeIds.has(t.id) && t.url === 'about:blank');
        if (blankTarget) break;
      }
      if (blankTarget) {
        const bCdp = new CdpClient(blankTarget.webSocketDebuggerUrl);
        try {
          await bCdp.connect();
          await bCdp.send('Page.navigate', { url: `${baseUrl}/session-check?tag=blank-noopener` });
          for (let i = 0; i < 30; i++) {
            await sleep(120);
            try {
              const s = await bCdp.eval('window.__velvySession || null');
              if (s) {
                blankNoopenerSession = s;
                break;
              }
            } catch {}
          }
        } finally {
          bCdp.close();
        }
        const snapBlank = await shell.eval('window.velvy.getSnapshot()');
        const bTab = snapBlank.tabs.find((t) => t.url.includes('tag=blank-noopener'));
        blankNoopenerSpaceId = bTab?.spaceId || '';
        blankNoopenerPartition = bTab?.storagePartition || '';
      }

      // (2) OAuth-style popup window (width=480,height=560) from Personal
      const pCdp2 = new CdpClient(personalStillIntact.wsUrl);
      try {
        await pCdp2.connect();
        await pCdp2.send('Runtime.evaluate', {
          expression: `document.getElementById('oauth-popup-btn').click()`,
          userGesture: true
        });
      } finally {
        pCdp2.close();
      }
      let popTarget = null;
      for (let i = 0; i < 30; i++) {
        await sleep(120);
        const list = await fetchTargets(CDP_PORT);
        popTarget = list.find((t) => t.type === 'page' && t.url.includes('tag=oauth-popup'));
        if (popTarget) break;
      }
      if (popTarget) {
        const oCdp = new CdpClient(popTarget.webSocketDebuggerUrl);
        try {
          await oCdp.connect();
          for (let i = 0; i < 20; i++) {
            oauthPopupSession = await oCdp.eval('window.__velvySession || null');
            if (oauthPopupSession) break;
            await sleep(100);
          }
          await oCdp.send('Page.close').catch(() => {});
        } finally {
          oCdp.close();
        }
      }
    }

    // (3) Extension chrome.tabs.create while an isolated Space is on WelcomeCanvas (0 tabs)
    //     and Work's web tab is still the active tab in Chromium's TabStripModel!
    await shell.eval(`window.velvy.switchSpace('space-work')`);
    await sleep(150);
    await shell.eval(
      `window.velvy.createSpace({ name: 'WelcomeIso', icon: '🔒', accentColor: '#0ea5e9', isolatedSession: true })`
    );
    await sleep(200);
    const snapWelcomeIso = await shell.eval('window.velvy.getSnapshot()');
    welcomeIsoSpaceId = snapWelcomeIso.activeSpaceId;
    {
      const ext3Dir = path.join(env.tmpRoot, 'velvy-welcome-iso-ext');
      fs.mkdirSync(ext3Dir, { recursive: true });
      fs.writeFileSync(
        path.join(ext3Dir, 'manifest.json'),
        JSON.stringify({
          manifest_version: 3,
          name: 'Velvy Welcome Iso Opener',
          version: '1.0.0',
          permissions: ['tabs'],
          action: { default_popup: 'popup.html' }
        })
      );
      fs.writeFileSync(
        path.join(ext3Dir, 'popup.html'),
        `<!doctype html><html><body><script src="popup.js"></script></body></html>`
      );
      fs.writeFileSync(
        path.join(ext3Dir, 'popup.js'),
        `chrome.tabs.create({ url: ${JSON.stringify(`${baseUrl}/session-check?tag=ext-empty-space`)} });`
      );
      const ext3Inst = await shell.eval(
        `window.velvy.installUnpackedExtension(${JSON.stringify(ext3Dir)})`,
        false,
        10000
      );
      if (ext3Inst?.ok && ext3Inst.id) {
        await sleep(300);
        await shell.eval(`window.velvy.triggerExtensionAction(${JSON.stringify(ext3Inst.id)})`);
        let extTarget = null;
        for (let i = 0; i < 30; i++) {
          await sleep(150);
          const list = await fetchTargets(CDP_PORT);
          extTarget = list.find((t) => t.url === `${baseUrl}/session-check?tag=ext-empty-space`);
          if (extTarget) break;
        }
        if (extTarget) {
          const eCdp = new CdpClient(extTarget.webSocketDebuggerUrl);
          try {
            await eCdp.connect();
            for (let i = 0; i < 20; i++) {
              extEmptySpaceSession = await eCdp.eval('window.__velvySession || null');
              if (extEmptySpaceSession) break;
              await sleep(100);
            }
          } finally {
            eCdp.close();
          }
        }
        const snapAfterExt3 = await shell.eval('window.velvy.getSnapshot()');
        const extRec3 = snapAfterExt3.tabs.find(
          (t) => t.url === `${baseUrl}/session-check?tag=ext-empty-space`
        );
        extEmptySpaceId = extRec3?.spaceId || '';
        await shell.eval(`window.velvy.uninstallExtension(${JSON.stringify(ext3Inst.id)})`);
        await sleep(200);
      }
    }
    await shell.eval(`window.velvy.deleteSpace(${JSON.stringify(welcomeIsoSpaceId)})`);
    await sleep(200);

    // (4) moveTabToSpace from Work -> Personal must re-home WebContents into Personal's partition
    await shell.eval(`window.velvy.switchSpace('space-work')`);
    await sleep(150);
    await shell.eval(`window.velvy.openUrl(${JSON.stringify(`${baseUrl}/session-check?tag=move-work-to-pers`)}, 'new-tab')`);
    await sleep(500);
    const snapBeforeMove = await shell.eval('window.velvy.getSnapshot()');
    const moveTabRec = snapBeforeMove.tabs.find((t) => t.url.includes('tag=move-work-to-pers'));
    if (moveTabRec) {
      await shell.eval(`window.velvy.moveTabToSpace(${JSON.stringify(moveTabRec.id)}, 'space-personal')`);
      await sleep(700);
      const listAfterMove = await fetchTargets(CDP_PORT);
      const movedTarget = listAfterMove.find((t) => t.url.includes('tag=move-work-to-pers'));
      if (movedTarget) {
        const mCdp = new CdpClient(movedTarget.webSocketDebuggerUrl);
        try {
          await mCdp.connect();
          for (let i = 0; i < 20; i++) {
            movedTabSession = await mCdp.eval('window.__velvySession || null');
            if (movedTabSession) break;
            await sleep(100);
          }
        } finally {
          mCdp.close();
        }
      }
      const snapAfterMove = await shell.eval('window.velvy.getSnapshot()');
      const movedRec = snapAfterMove.tabs.find((t) => t.id === moveTabRec.id);
      movedTabPartition = movedRec?.storagePartition || '';
    }

    // (5) In-place navigation from chrome://version -> http:// inside Personal must re-home partition!
    await shell.eval(`window.velvy.switchSpace('space-personal')`);
    await sleep(150);
    await shell.eval(`window.velvy.openUrl('chrome://version', 'new-tab')`);
    let chromeTarget = null;
    for (let i = 0; i < 25; i++) {
      await sleep(120);
      const list = await fetchTargets(CDP_PORT);
      chromeTarget = list.find((t) => t.type === 'page' && t.url.startsWith('chrome://version'));
      if (chromeTarget) break;
    }
    if (chromeTarget) {
      const cCdp = new CdpClient(chromeTarget.webSocketDebuggerUrl);
      try {
        await cCdp.connect();
        cCdp.fire('Page.navigate', { url: `${baseUrl}/session-check?tag=chrome-to-web` });
      } finally {
        cCdp.close();
      }
      let rehomedTarget = null;
      for (let i = 0; i < 35; i++) {
        await sleep(150);
        const list = await fetchTargets(CDP_PORT);
        rehomedTarget = list.find(
          (t) => t.type === 'page' && t.url === `${baseUrl}/session-check?tag=chrome-to-web`
        );
        if (rehomedTarget) break;
      }
      if (rehomedTarget) {
        const rCdp = new CdpClient(rehomedTarget.webSocketDebuggerUrl);
        try {
          await rCdp.connect();
          for (let i = 0; i < 25; i++) {
            chromeToWebSession = await rCdp.eval('window.__velvySession || null');
            if (chromeToWebSession) break;
            await sleep(100);
          }
        } finally {
          rCdp.close();
        }
      }
      const snapAfterRehome = await shell.eval('window.velvy.getSnapshot()');
      const rehomedRec = snapAfterRehome.tabs.find((t) => t.url.includes('tag=chrome-to-web'));
      chromeToWebPartition = rehomedRec?.storagePartition || '';
    }
  }

  record(
    '18e. Space isolation edge guards (about:blank noopener, OAuth popup, ext on WelcomeCanvas, moveTabToSpace, chrome://->web rehome & live storagePartition)',
    Boolean(
      workTabPartition === 'default' &&
        personalTabPartition === 'velvy-space:space-personal' &&
        blankNoopenerSession?.serverCookie?.includes('velvy_acct=personal-acct') &&
        !blankNoopenerSession?.serverCookie?.includes('work-acct') &&
        blankNoopenerSpaceId === 'space-personal' &&
        blankNoopenerPartition === 'velvy-space:space-personal' &&
        oauthPopupSession?.serverCookie?.includes('velvy_acct=personal-acct') &&
        !oauthPopupSession?.serverCookie?.includes('work-acct') &&
        extEmptySpaceSession &&
        !extEmptySpaceSession.serverCookie.includes('work-acct') &&
        extEmptySpaceSession.ls === null &&
        extEmptySpaceId === welcomeIsoSpaceId &&
        movedTabSession?.serverCookie?.includes('velvy_acct=personal-acct') &&
        !movedTabSession?.serverCookie?.includes('work-acct') &&
        movedTabPartition === 'velvy-space:space-personal' &&
        chromeToWebSession?.serverCookie?.includes('velvy_acct=personal-acct') &&
        !chromeToWebSession?.serverCookie?.includes('work-acct') &&
        chromeToWebPartition === 'velvy-space:space-personal'
    ),
    `parts=${workTabPartition}/${personalTabPartition}, blank=${blankNoopenerSession?.ls}@${blankNoopenerPartition}, popup=${oauthPopupSession?.ls}, extWelcome=${extEmptySpaceSession?.ls}@${extEmptySpaceId === welcomeIsoSpaceId}, move=${movedTabSession?.ls}@${movedTabPartition}, chrome2web=${chromeToWebSession?.ls}@${chromeToWebPartition}`
  );

  // 18f. Work Space Reopen & Cross-Space Partition Leak Guards:
  //   (1) Exact user repro: Work has work-acct, Personal has personal-acct, switch to Work,
  //       close ALL Work tabs (so TabStripModel falls back to Personal's tab while Work is on
  //       WelcomeCanvas), then reopen in Work via new-tab, Cmd+Shift+T (reopenClosedTab), and
  //       current-tab -> every reopened tab MUST stay in default partition (work-acct, never personal-acct).
  //   (2) moveTabToSpace from Personal -> Work while viewing Personal MUST re-home to default partition.
  //   (3) Work Favorite when a spaceRoutingRules rule routes the host to Personal MUST still open in
  //       Work's default partition (never Personal's isolated partition).
  const readSessionAtUrl = async (targetUrl) => {
    let target = null;
    for (let i = 0; i < 40; i++) {
      await sleep(120);
      const list = await fetchTargets(CDP_PORT);
      target = list.find((t) => t.url === targetUrl);
      if (target) break;
    }
    if (!target) return null;
    const cdp = new CdpClient(target.webSocketDebuggerUrl);
    try {
      await cdp.connect();
      for (let i = 0; i < 25; i++) {
        const res = await cdp.eval('window.__velvySession || null');
        if (res) return res;
        await sleep(100);
      }
      return null;
    } finally {
      cdp.close();
    }
  };
  const closeAllWorkTabs = async () => {
    const s = await shell.eval('window.velvy.getSnapshot()');
    for (const t of s.tabs.filter((x) => x.spaceId === 'space-work')) {
      await shell.eval(`window.velvy.closeTab(${JSON.stringify(t.id)})`);
      await sleep(80);
    }
    await sleep(150);
  };

  let workReopenNewSession = null;
  let workReopenNewPart = '';
  let workReopenClosedSession = null;
  let workReopenClosedPart = '';
  let workReopenCurrentSession = null;
  let workReopenCurrentPart = '';
  let movePersToWorkSession = null;
  let movePersToWorkPart = '';
  let movePersToWorkSpace = '';
  let workFavVsRuleSession = null;
  let workFavVsRulePart = '';
  let workFavVsRuleSpace = '';

  {
    const snapOrig18f = await shell.eval('window.velvy.getSnapshot()');
    const origRoutingRules = snapOrig18f.config.spaceRoutingRules || [];

    // Ensure Personal has an awake tab in TabStripModel, then switch to Work and close all Work tabs
    await shell.eval(`window.velvy.switchSpace('space-personal')`);
    await sleep(120);
    await openAndReadSession(shell, '/session-check?tag=pers-keep-awake');
    await shell.eval(`window.velvy.switchSpace('space-work')`);
    await sleep(120);
    await closeAllWorkTabs();

    // (1a) Reopen via new-tab while Work is empty (0 Work tabs) and Personal is open
    const reopenNewUrl = `${baseUrl}/session-check?tag=work-reopen-new`;
    await shell.eval(`window.velvy.openUrl(${JSON.stringify(reopenNewUrl)}, 'new-tab')`);
    workReopenNewSession = await readSessionAtUrl(reopenNewUrl);
    const snapAfterNew = await shell.eval('window.velvy.getSnapshot()');
    const newRec = snapAfterNew.tabs.find((t) => t.url === reopenNewUrl);
    workReopenNewPart = newRec?.storagePartition || '';

    // (1b) Close that Work tab (back to 0 Work tabs) -> Cmd+Shift+T (reopenClosedTab)
    await closeAllWorkTabs();
    await shell.eval(`window.velvy.reopenClosedTab('space-work')`);
    workReopenClosedSession = await readSessionAtUrl(reopenNewUrl);
    const snapAfterClosed = await shell.eval('window.velvy.getSnapshot()');
    const closedRec = snapAfterClosed.tabs.find((t) => t.url === reopenNewUrl);
    workReopenClosedPart = closedRec?.storagePartition || '';

    // (1c) Close Work tabs again (0 Work tabs) -> openUrl(..., 'current-tab')
    await closeAllWorkTabs();
    const reopenCurUrl = `${baseUrl}/session-check?tag=work-reopen-current`;
    await shell.eval(`window.velvy.openUrl(${JSON.stringify(reopenCurUrl)}, 'current-tab')`);
    workReopenCurrentSession = await readSessionAtUrl(reopenCurUrl);
    const snapAfterCur = await shell.eval('window.velvy.getSnapshot()');
    const curRec = snapAfterCur.tabs.find((t) => t.url === reopenCurUrl);
    workReopenCurrentPart = curRec?.storagePartition || '';

    // (2) moveTabToSpace from Personal -> Work while STILL viewing Personal
    await shell.eval(`window.velvy.switchSpace('space-personal')`);
    await sleep(120);
    const moveBackUrl = `${baseUrl}/session-check?tag=move-pers-to-work`;
    await openAndReadSession(shell, '/session-check?tag=move-pers-to-work');
    const snapBeforeMoveBack = await shell.eval('window.velvy.getSnapshot()');
    const persTabToMove = snapBeforeMoveBack.tabs.find((t) => t.url === moveBackUrl);
    if (persTabToMove) {
      await shell.eval(`window.velvy.moveTabToSpace(${JSON.stringify(persTabToMove.id)}, 'space-work')`);
      await sleep(700);
      movePersToWorkSession = await readSessionAtUrl(moveBackUrl);
      const snapAfterMoveBack = await shell.eval('window.velvy.getSnapshot()');
      const movedBackRec = snapAfterMoveBack.tabs.find((t) => t.id === persTabToMove.id);
      movePersToWorkPart = movedBackRec?.storagePartition || '';
      movePersToWorkSpace = movedBackRec?.spaceId || '';
    }

    // (3) Work Favorite when a spaceRoutingRules rule routes 127.0.0.1 to space-personal
    const favUrl = `${baseUrl}/session-check?tag=work-fav-vs-rule`;
    await shell.eval(`window.velvy.saveFavorite(${JSON.stringify({
      spaceId: 'space-work',
      title: 'Work Mail Fav',
      url: favUrl,
      keepAlive: false
    })})`);
    await sleep(150);
    const snapWithFav = await shell.eval('window.velvy.getSnapshot()');
    const workSpaceCfg = snapWithFav.config.spaces.find((s) => s.id === 'space-work');
    const workFav = workSpaceCfg?.favorites?.find((f) => f.url === favUrl);
    await shell.eval(`window.velvy.updateSettings(${JSON.stringify({
      spaceRoutingRules: [...origRoutingRules, { id: 'rule-18f-test', pattern: '127.0.0.1', spaceId: 'space-personal' }]
    })})`);
    await sleep(150);
    await shell.eval(`window.velvy.switchSpace('space-work')`);
    await sleep(120);
    await closeAllWorkTabs();
    if (workFav) {
      await shell.eval(`window.velvy.openFavorite('space-work', ${JSON.stringify(workFav.id)}, false)`);
      workFavVsRuleSession = await readSessionAtUrl(favUrl);
      const snapAfterFav = await shell.eval('window.velvy.getSnapshot()');
      const favTabRec = snapAfterFav.tabs.find((t) => t.url === favUrl);
      workFavVsRulePart = favTabRec?.storagePartition || '';
      workFavVsRuleSpace = favTabRec?.spaceId || '';
      await shell.eval(`window.velvy.deleteFavorite('space-work', ${JSON.stringify(workFav.id)})`);
    }
    await shell.eval(`window.velvy.updateSettings(${JSON.stringify({ spaceRoutingRules: origRoutingRules })})`);
    await sleep(150);
  }

  record(
    '18f. Work Space close-and-reopen, Personal->Work moveTabToSpace & Work Favorite vs routing rule stay isolated',
    Boolean(
      workReopenNewSession?.serverCookie?.includes('velvy_acct=work-acct') &&
        !workReopenNewSession?.serverCookie?.includes('personal-acct') &&
        workReopenNewSession?.ls === 'work-acct' &&
        workReopenNewPart === 'default' &&
        workReopenClosedSession?.serverCookie?.includes('velvy_acct=work-acct') &&
        !workReopenClosedSession?.serverCookie?.includes('personal-acct') &&
        workReopenClosedPart === 'default' &&
        workReopenCurrentSession?.serverCookie?.includes('velvy_acct=work-acct') &&
        !workReopenCurrentSession?.serverCookie?.includes('personal-acct') &&
        workReopenCurrentPart === 'default' &&
        movePersToWorkSpace === 'space-work' &&
        movePersToWorkPart === 'default' &&
        movePersToWorkSession?.serverCookie?.includes('velvy_acct=work-acct') &&
        !movePersToWorkSession?.serverCookie?.includes('personal-acct') &&
        workFavVsRuleSpace === 'space-work' &&
        workFavVsRulePart === 'default' &&
        workFavVsRuleSession?.serverCookie?.includes('velvy_acct=work-acct') &&
        !workFavVsRuleSession?.serverCookie?.includes('personal-acct')
    ),
    `reopenNew=${workReopenNewSession?.ls}@${workReopenNewPart}, reopenClosed=${workReopenClosedSession?.ls}@${workReopenClosedPart}, reopenCur=${workReopenCurrentSession?.ls}@${workReopenCurrentPart}, moveBack=${movePersToWorkSession?.ls}@${movePersToWorkSpace}/${movePersToWorkPart}, favVsRule=${workFavVsRuleSession?.ls}@${workFavVsRuleSpace}/${workFavVsRulePart}`
  );

  // 18g. view-source: stays inside isolated Space, subdomain clearSiteData avoids DCHECK,
  //      and deleteSpace purges tabs, closed-tab stack & spaceRoutingRules atomically.
  let viewSourcePart = '';
  let viewSourceSpace = '';
  let clearSubdomainOk = false;
  let deleteSpaceClean = false;
  {
    await shell.eval(`window.velvy.switchSpace('space-personal')`);
    await sleep(150);
    const vsUrl = `view-source:${baseUrl}/session-check?tag=vs-pers`;
    await shell.eval(`window.velvy.openUrl(${JSON.stringify(vsUrl)}, 'new-tab')`);
    await sleep(600);
    const snapVs = await shell.eval('window.velvy.getSnapshot()');
    const vsTab = snapVs.tabs.find((t) => t.id === snapVs.activeTabId);
    viewSourcePart = vsTab?.storagePartition || '';
    viewSourceSpace = vsTab?.spaceId || '';
    if (vsTab?.id) {
      await shell.eval(`window.velvy.closeTab(${JSON.stringify(vsTab.id)})`);
      await sleep(150);
    }

    // Subdomain clearSiteData must convert to eTLD+1 cleanly without DCHECK/crash
    try {
      await shell.eval(`window.velvy.clearSiteData('sub.example.com', 'space-personal')`);
      clearSubdomainOk = proc.exitCode === null;
    } catch {
      clearSubdomainOk = false;
    }

    // Create a temporary Space, add a tab & routing rule pointing to it, then delete it
    const beforeSpaces = (await shell.eval('window.velvy.getSnapshot()')).config.spaces.map((s) => s.id);
    await shell.eval(
      `window.velvy.createSpace({ name: 'Temp Audit Space', icon: '🧪', accent: '#10b981' })`
    );
    await sleep(200);
    const snapCreated = await shell.eval('window.velvy.getSnapshot()');
    const tempSpace = snapCreated.config.spaces.find((s) => !beforeSpaces.includes(s.id));
    if (tempSpace) {
      const origRules = snapCreated.config.spaceRoutingRules || [];
      await shell.eval(
        `window.velvy.updateSettings(${JSON.stringify({
          spaceRoutingRules: [...origRules, { id: 'tmp-del-rule', pattern: 'tmp-del.internal', spaceId: tempSpace.id }]
        })})`
      );
      await shell.eval(`window.velvy.switchSpace(${JSON.stringify(tempSpace.id)})`);
      await sleep(150);
      await shell.eval(`window.velvy.openUrl(${JSON.stringify(`${baseUrl}/session-check?tag=temp-del`)}, 'new-tab')`);
      await sleep(500);
      await shell.eval(`window.velvy.deleteSpace(${JSON.stringify(tempSpace.id)})`);
      await sleep(300);
      const snapDeleted = await shell.eval('window.velvy.getSnapshot()');
      deleteSpaceClean =
        snapDeleted.activeSpaceId !== tempSpace.id &&
        !snapDeleted.config.spaces.some((s) => s.id === tempSpace.id) &&
        !snapDeleted.tabs.some((t) => t.spaceId === tempSpace.id) &&
        !(snapDeleted.config.spaceRoutingRules || []).some((r) => r.spaceId === tempSpace.id);
    }
  }
  record(
    '18g. view-source stays isolated, subdomain clearSiteData safe & deleteSpace cleans tabs/rules',
    viewSourceSpace === 'space-personal' &&
      viewSourcePart === 'velvy-space:space-personal' &&
      clearSubdomainOk &&
      deleteSpaceClean,
    `vs=${viewSourceSpace}/${viewSourcePart}, clearSub=${clearSubdomainOk}, delSpace=${deleteSpaceClean}`
  );

  // 19. Clean Shutdown + Lazy Sleeping Session Restore + Google Sign-In + Native NSMenu
  loginCdp.close();
  shell.close();
  overlay.close();
  const exitCode1 = await terminateProcess(proc);
  record('19. Clean shutdown (SIGTERM exit=0)', exitCode1 === 0);

  const savedCfg = JSON.parse(fs.readFileSync(path.join(env.fakeHome, '.config', 'velvy', 'config.json'), 'utf8'));
  const persistedCount = savedCfg.sessionRestore?.tabs?.length ?? 0;
  const chromePrefsPath = path.join(env.userDataDir, 'Default', 'Preferences');
  const chromePrefs = fs.existsSync(chromePrefsPath)
    ? JSON.parse(fs.readFileSync(chromePrefsPath, 'utf8'))
    : {};
  const chromePwDisabled =
    chromePrefs.credentials_enable_service === false &&
    chromePrefs.credentials_enable_autosignin === false;
  const chromeDiceDisabled = chromePrefs.signin?.allowed === false;
  record(
    '19b. Chromium Password Manager & Profile DICE Account Consistency disabled (Vault + Space isolation)',
    chromePwDisabled && chromeDiceDisabled,
    `service=${chromePrefs.credentials_enable_service}, autosignin=${chromePrefs.credentials_enable_autosignin}, signin.allowed=${chromePrefs.signin?.allowed}`
  );

  launched = launchVelvy({
    appBin: APP_BIN,
    userDataDir: env.userDataDir,
    fakeHome: env.fakeHome,
    cdpPort: CDP_PORT
  });
  proc = launched.proc;
  const targets2 = await waitForTargets(CDP_PORT, (list) => list.some((t) => t.url.includes('chrome://velvy/shell/')));
  const shell2 = new CdpClient(targets2.find((t) => t.url.includes('chrome://velvy/shell/')).webSocketDebuggerUrl);
  await shell2.connect();
  await sleep(400);
  const snapRelaunch = await shell2.eval('window.velvy.getSnapshot()');
  const sleepingRestored = snapRelaunch.tabs.filter((t) => t.isSleeping).length;
  record(
    '20. Clean relaunch & lazy sleeping Session Restore',
    persistedCount >= 2 && sleepingRestored >= 2 && shell2.exceptions.length === 0,
    `persisted=${persistedCount}, restoredSleeping=${sleepingRestored}`
  );

  // 20b. Persistent per-Space StoragePartitions survive full restart & stay isolated
  await shell2.eval(`window.velvy.switchSpace('space-work')`);
  await sleep(150);
  const workAfterRestart = await openAndReadSession(shell2, '/session-check?tag=work-restart');
  await shell2.eval(`window.velvy.switchSpace('space-personal')`);
  await sleep(150);
  const personalAfterRestart = await openAndReadSession(shell2, '/session-check?tag=personal-restart');
  record(
    '20b. Persistent per-Space StoragePartitions survive restart cleanly (Work & Personal isolated)',
    Boolean(
      workAfterRestart?.serverCookie?.includes('velvy_acct=work-acct') &&
        workAfterRestart?.ls === 'work-acct' &&
        personalAfterRestart?.serverCookie?.includes('velvy_acct=personal-acct') &&
        personalAfterRestart?.ls === 'personal-acct'
    ),
    `work=${workAfterRestart?.ls}, personal=${personalAfterRestart?.ls}`
  );

  if (!OFFLINE) {
    // Runs while active Space is `space-personal` (non-default fixed StoragePartition) to verify
    // Google Sign-In works natively inside isolated Spaces too!
    await shell2.eval(`window.velvy.openUrl('https://accounts.google.com/', 'new-tab')`);
    let gOk = false;
    let gDetail = 'no target';
    const gDeadline = Date.now() + 12000;
    while (Date.now() < gDeadline && !gOk) {
      await sleep(500);
      const gTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('accounts.google.com'));
      if (gTarget) {
        const gCdp = new CdpClient(gTarget.webSocketDebuggerUrl);
        try {
          await gCdp.connect();
          const gInfo = await gCdp.eval(`({
            hasEmail: Boolean(document.querySelector('#identifierId, input[type="email"], input[name="identifier"]')),
            rejected: document.body.innerText.includes('not be secure')
          })`);
          gDetail = JSON.stringify(gInfo);
          if (gInfo.hasEmail && !gInfo.rejected) gOk = true;
        } catch {}
        gCdp.close();
      }
    }
    record('21. Google Sign-In works natively (no "browser not secure" block)', gOk, gDetail);
  }

  // Native macOS NSMenu sidebar context menu check (must not crash)
  const firstTab = snapRelaunch.tabs[0];
  shell2.fire('Runtime.evaluate', {
    expression: `void window.velvy.showTabContextMenu({ kind: 'today', spaceId: ${JSON.stringify(snapRelaunch.activeSpaceId)}, tabId: ${JSON.stringify(firstTab?.id || '')} })`
  });
  await sleep(300);
  record(
    '22. Native macOS NSMenu context menu pops without crash',
    proc.exitCode === null && shell2.exceptions.length === 0
  );

  shell2.close();
  try {
    proc.kill('SIGKILL');
  } catch {}
  await sleep(200);
  proc = null;

  console.log(`  Passed ${results.length}/${results.length} checks in test-core-e2e.mjs`);
} finally {
  if (proc && proc.exitCode === null) {
    try {
      proc.kill('SIGKILL');
    } catch {}
  }
  server.close();
  httpsServer.close();
  env.cleanup();
}
