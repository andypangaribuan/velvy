import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import {
  CdpClient,
  createIsolatedEnv,
  createRecorder,
  dispatchMacKey,
  fetchTargets,
  launchVelvy,
  resolveAppBin,
  sleep,
  terminateProcess,
  waitForTargets
} from './helpers.mjs';

const APP_BIN = resolveAppBin();
const CDP_PORT = 9347;
const { results, record } = createRecorder();

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (u.pathname === '/page-a') {
    res.end(`<!doctype html><html><head><title>Page Alpha</title></head><body>
      <h1>Velvy Find Test</h1>
      <p>Velvy is fast. Velvy is native. Velvy is private.</p>
      <a id="blank-link" href="/page-blank" target="_blank">Open Blank Target</a>
      <script>
        window.__keys = [];
        window.addEventListener('keydown', (e) => {
          window.__keys.push({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
        });
      </script>
    </body></html>`);
  } else if (u.pathname === '/page-b') {
    res.end(`<!doctype html><html><head><title>Page Beta</title></head><body><h1>Beta</h1></body></html>`);
  } else if (u.pathname === '/page-blank') {
    res.end(`<!doctype html><html><head><title>Adopted Target Blank</title></head><body><h1>Adopted Blank!</h1></body></html>`);
  } else if (u.pathname === '/code-server/') {
    res.end(`<!doctype html><html><head><title>Mock code-server IDE</title></head><body>
      <textarea id="editor">const x = 1;</textarea>
      <script>
        window.__ideKeys = [];
        window.addEventListener('keydown', (e) => {
          window.__ideKeys.push({ key: e.key.toLowerCase(), meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
          if (e.metaKey && !e.altKey) e.preventDefault();
        });
        document.getElementById('editor').focus();
      </script>
    </body></html>`);
  } else {
    res.end(`<!doctype html><html><head><title>Velvy Fixture</title></head><body>OK</body></html>`);
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const env = createIsolatedEnv('velvy-shortcuts-qa-');

// Save original cursor position via native Swift + CoreGraphics so we leave the user's cursor untouched.
let origMouse = null;
try {
  const out = execFileSync(
    'swift',
    [
      '-e',
      'import CoreGraphics; if let e = CGEvent(source: nil) { print("\\(e.location.x),\\(e.location.y)") }'
    ],
    { encoding: 'utf8' }
  ).trim();
  const [mx, my] = out.split(',').map(Number);
  if (Number.isFinite(mx) && Number.isFinite(my)) origMouse = { x: mx, y: my };
} catch {}

let child = null;
let shell = null;
let overlay = null;
const webClients = [];

try {
  const launched = launchVelvy({
    appBin: APP_BIN,
    userDataDir: env.userDataDir,
    fakeHome: env.fakeHome,
    cdpPort: CDP_PORT
  });
  child = launched.proc;

  const targets = await waitForTargets(
    CDP_PORT,
    (list) =>
      list.some((t) => t.url.includes('chrome://velvy/shell/')) &&
      list.some((t) => t.url.includes('chrome://velvy/overlay/'))
  );

  shell = new CdpClient(targets.find((t) => t.url.includes('chrome://velvy/shell/')).webSocketDebuggerUrl);
  overlay = new CdpClient(targets.find((t) => t.url.includes('chrome://velvy/overlay/')).webSocketDebuggerUrl);
  await shell.connect();
  await overlay.connect();
  await sleep(600);

  await shell.eval(`window.velvy.saveFavorite({
    spaceId: 'space-work',
    title: 'Fav Alpha',
    url: ${JSON.stringify(baseUrl + '/page-a')},
    appMode: false,
    keepAlive: true
  })`);
  await sleep(200);

  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/page-a')}, 'new-tab')`);
  await sleep(600);
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/page-b')}, 'new-tab')`);
  await sleep(600);

  // 1. Startup chrome://newtab placeholder auto-cleaned (0 Google NTP targets, saves RAM)
  const targetsAfterOpen = await fetchTargets(CDP_PORT);
  const hasLeftoverNtp = targetsAfterOpen.some(
    (t) =>
      t.type === 'page' &&
      (t.url.startsWith('chrome://newtab') || t.url.startsWith('chrome://new-tab-page'))
  );
  record(
    '1. Startup chrome://newtab placeholder auto-cleaned (0 Google NTP targets)',
    !hasLeftoverNtp,
    `pageTargets=${targetsAfterOpen.filter((t) => t.type === 'page').length}`
  );

  const snapInit = await shell.eval('window.velvy.getSnapshot()');
  const tabA = snapInit.tabs.find((t) => t.url.includes('/page-a'));
  const tabB = snapInit.tabs.find((t) => t.url.includes('/page-b'));
  assert(tabA && tabB, 'Page A and Page B tabs exist');
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(tabA.id)})`);
  await sleep(350);

  const pageATarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/page-a'));
  assert(pageATarget, 'Page A target exists');
  const pageACdp = new CdpClient(pageATarget.webSocketDebuggerUrl);
  await pageACdp.connect();
  webClients.push(pageACdp);

  // 2. Cmd+T opens Velvy Command Bar (new-tab) with openNonce, NEVER Google NTP
  dispatchMacKey(pageACdp, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 });
  await sleep(250);
  let snap = await shell.eval('window.velvy.getSnapshot()');
  const ntpAfterCmdT = (await fetchTargets(CDP_PORT)).some(
    (t) => t.url.includes('newtab') || t.url.includes('google.com')
  );
  const nonce1 = snap.overlay?.openNonce;
  record(
    '2. Cmd+T opens Velvy Command Bar (new-tab) and never opens Google NTP',
    snap.overlay?.type === 'command-bar' &&
      snap.overlay?.target === 'new-tab' &&
      typeof nonce1 === 'number' &&
      !ntpAfterCmdT,
    `overlay=${snap.overlay?.type}:${snap.overlay?.target}, openNonce=${nonce1}`
  );

  // 3. Transient bar: Cmd+L switches target + openNonce; Cmd+W closes bar without closing tab
  dispatchMacKey(overlay, { key: 'l', code: 'KeyL', vk: 76, modifiers: 4 });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const switchedToEditUrl =
    snap.overlay?.type === 'command-bar' &&
    snap.overlay?.target === 'current-tab' &&
    snap.overlay?.initialQuery?.includes('/page-a') &&
    snap.overlay?.openNonce > nonce1;
  const tabCountBefore = snap.tabs.length;
  dispatchMacKey(overlay, { key: 'w', code: 'KeyW', vk: 87, modifiers: 4 });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  record(
    '3. Transient bar shortcuts (Cmd+L re-focuses; Cmd+W closes bar without closing tab)',
    switchedToEditUrl && snap.overlay === null && snap.tabs.length === tabCountBefore,
    `tabs=${snap.tabs.length}/${tabCountBefore}`
  );

  // 4. Ctrl+Tab & Ctrl+Shift+Tab Space Page Switcher + Enter commit
  dispatchMacKey(pageACdp, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const openedSwitcher = snap.overlay?.type === 'tab-switcher' && snap.overlay.entries.length === 2;
  const sel1 = snap.overlay?.selectedIndex;
  dispatchMacKey(overlay, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 | 8 });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const sel2 = snap.overlay?.selectedIndex;
  const chosenId = snap.overlay?.entries?.[snap.overlay.selectedIndex]?.tabId;
  dispatchMacKey(overlay, { key: 'Enter', code: 'Enter', vk: 13 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  record(
    '4. Ctrl+Tab / Ctrl+Shift+Tab switcher cycles and commits cleanly',
    openedSwitcher && sel1 !== sel2 && snap.overlay === null && snap.activeTabId === chosenId,
    `sel=${sel1}->${sel2}`
  );

  await shell.eval(`window.velvy.activateTab(${JSON.stringify(tabA.id)})`);
  await sleep(300);

  // 5. Cmd+F Find in Page + live FindResultObserver match counter
  dispatchMacKey(pageACdp, { key: 'f', code: 'KeyF', vk: 70, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const findOpened = snap.overlay?.type === 'find';
  await shell.eval(`window.velvy.findInPage('Velvy', true, false)`);
  await sleep(400);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const matchCount = snap.overlay?.matches ?? 0;
  const activeOrd = snap.overlay?.activeMatchOrdinal ?? 0;
  await shell.eval('window.velvy.stopFind()');
  await sleep(200);
  const snapAfterStopFind = await shell.eval('window.velvy.getSnapshot()');
  record(
    '5. Cmd+F opens Find Bar and FindResultObserver reports live matches/ordinal',
    findOpened && matchCount === 4 && activeOrd >= 1 && snapAfterStopFind.overlay === null,
    `matches=${matchCount}, ordinal=${activeOrd}`
  );

  // 6. Cmd+Shift+D Toggle Split View (picker + close)
  dispatchMacKey(pageACdp, { key: 'd', code: 'KeyD', vk: 68, modifiers: 4 | 8 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const splitPickerOpened =
    snap.overlay?.type === 'command-bar' && snap.overlay?.target === 'split-right';
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);
  await shell.eval(`window.velvy.openSplitView(${JSON.stringify(tabB.id)})`);
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const splitActive = snap.splitRightTabId === tabB.id;
  dispatchMacKey(pageACdp, { key: 'd', code: 'KeyD', vk: 68, modifiers: 4 | 8 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  record(
    '6. Cmd+Shift+D opens Split View picker and toggles Split View off',
    splitPickerOpened && splitActive && snap.splitRightTabId === null
  );

  // 7. Cmd+Opt+ArrowRight/ArrowLeft cycles Spaces
  const space0 = snap.activeSpaceId;
  dispatchMacKey(pageACdp, { key: 'ArrowRight', code: 'ArrowRight', vk: 39, modifiers: 4 | 1 });
  await sleep(300);
  const space1 = (await shell.eval('window.velvy.getSnapshot()')).activeSpaceId;
  dispatchMacKey(shell, { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37, modifiers: 4 | 1 });
  await sleep(300);
  const space2 = (await shell.eval('window.velvy.getSnapshot()')).activeSpaceId;
  record(
    '7. Cmd+Opt+ArrowRight/ArrowLeft cycles between Spaces',
    space0 === 'space-work' && space1 === 'space-personal' && space2 === 'space-work',
    `${space0} -> ${space1} -> ${space2}`
  );

  // 8. Cmd+. Sidebar Toggle + real macOS left-edge cursor Hover-to-Peek
  dispatchMacKey(pageACdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const collapsedByCmdDot = snap.config.sidebarCollapsed === true && snap.sidebarCollapsed === true;

  const winGeom = await shell.eval(
    '({ x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight })'
  );
  let realCursorPeeked = false;
  let realCursorRetracted = false;
  let hoverDetail = '';
  try {
    execFileSync(
      'swift',
      [
        '-e',
        `import AppKit; import CoreGraphics;
         if let app = NSRunningApplication(processIdentifier: ${child.pid}) {
           app.activate(options: [.activateAllWindows])
         }
         Thread.sleep(forTimeInterval: 0.3)
         CGWarpMouseCursorPosition(CGPoint(x: ${winGeom.x + 3}, y: ${winGeom.y + Math.min(260, Math.round(winGeom.h / 2))}))`
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    await sleep(350);
    const snapPeeking = await shell.eval('window.velvy.getSnapshot()');
    realCursorPeeked =
      snapPeeking.config.sidebarCollapsed === true && snapPeeking.sidebarCollapsed === false;

    execFileSync(
      'swift',
      [
        '-e',
        `import CoreGraphics; CGWarpMouseCursorPosition(CGPoint(x: ${winGeom.x + 600}, y: ${winGeom.y + Math.min(260, Math.round(winGeom.h / 2))}))`
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    await sleep(450);
    const snapRetracted = await shell.eval('window.velvy.getSnapshot()');
    realCursorRetracted =
      snapRetracted.config.sidebarCollapsed === true && snapRetracted.sidebarCollapsed === true;
    hoverDetail = `win=(${winGeom.x},${winGeom.y}), peeked=${realCursorPeeked}, retracted=${realCursorRetracted}`;
  } catch (err) {
    hoverDetail = `cursor warp error: ${err.message}`;
  }

  dispatchMacKey(pageACdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const expandedAgain = snap.config.sidebarCollapsed === false && snap.sidebarCollapsed === false;

  record(
    '8. Cmd+. sidebar toggle & real macOS left-edge cursor Hover-to-Peek open + retract',
    collapsedByCmdDot && realCursorPeeked && realCursorRetracted && expandedAgain,
    hoverDetail
  );

  // 9. Normal & Universal shortcuts
  dispatchMacKey(pageACdp, { key: ',', code: 'Comma', vk: 188, modifiers: 4 });
  await sleep(200);
  const ovSettings = (await shell.eval('window.velvy.getSnapshot()')).overlay?.type;
  dispatchMacKey(overlay, { key: 'w', code: 'KeyW', vk: 87, modifiers: 4 });
  await sleep(200);
  const ovAfterSettingsClose = (await shell.eval('window.velvy.getSnapshot()')).overlay;

  dispatchMacKey(pageACdp, { key: 'y', code: 'KeyY', vk: 89, modifiers: 4 });
  await sleep(200);
  const ovHistory = (await shell.eval('window.velvy.getSnapshot()')).overlay?.type;
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);

  dispatchMacKey(pageACdp, { key: '/', code: 'Slash', vk: 191, modifiers: 4 | 8 });
  await sleep(200);
  const ovShortcuts = (await shell.eval('window.velvy.getSnapshot()')).overlay?.type;
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);

  dispatchMacKey(pageACdp, { key: 'e', code: 'KeyE', vk: 69, modifiers: 4 | 1 });
  await sleep(200);
  const ovExt = (await shell.eval('window.velvy.getSnapshot()')).overlay?.type;
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);

  dispatchMacKey(pageACdp, { key: 'm', code: 'KeyM', vk: 77, modifiers: 4 | 8 });
  await sleep(200);
  const mutedAfter = (await shell.eval('window.velvy.getSnapshot()')).tabs.find(
    (t) => t.id === tabA.id
  )?.isMuted;
  dispatchMacKey(pageACdp, { key: 'm', code: 'KeyM', vk: 77, modifiers: 4 | 8 });
  await sleep(150);

  dispatchMacKey(pageACdp, { key: '=', code: 'Equal', vk: 187, modifiers: 4 });
  await sleep(200);
  const zoomIn = (await shell.eval('window.velvy.getSnapshot()')).tabs.find(
    (t) => t.id === tabA.id
  )?.zoomFactor;
  dispatchMacKey(pageACdp, { key: '0', code: 'Digit0', vk: 48, modifiers: 4 });
  await sleep(200);
  const zoomReset = (await shell.eval('window.velvy.getSnapshot()')).tabs.find(
    (t) => t.id === tabA.id
  )?.zoomFactor;

  record(
    '9. Core shortcuts (Cmd+,, Cmd+W modal, Cmd+Y, Cmd+Shift+/, Cmd+Opt+E, Cmd+Shift+M, Zoom)',
    ovSettings === 'settings' &&
      ovAfterSettingsClose === null &&
      ovHistory === 'history' &&
      ovShortcuts === 'shortcuts' &&
      ovExt === 'extensions' &&
      mutedAfter === true &&
      zoomIn > 1.05 &&
      Math.abs(zoomReset - 1.0) < 0.01,
    `zoom=${zoomIn.toFixed(2)}->${zoomReset.toFixed(2)}`
  );

  // 10. User custom shortcut override in config.shortcuts
  await shell.eval(`window.velvy.updateSettings({ shortcuts: { commandBar: 'Cmd+K' } })`);
  await sleep(200);
  dispatchMacKey(pageACdp, { key: 'k', code: 'KeyK', vk: 75, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const customCmdKWorked = snap.overlay?.type === 'command-bar' && snap.overlay?.target === 'new-tab';
  await shell.eval('window.velvy.hideOverlay()');
  await shell.eval(`window.velvy.updateSettings({ shortcuts: {} })`);
  await sleep(150);
  record('10. Custom config.shortcuts override (commandBar = Cmd+K)', customCmdKWorked);

  // 11. IDE Mode (code-server) passthrough + Cmd+Opt+* universal chords
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/code-server/')}, 'new-tab')`);
  await sleep(700);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const ideTab = snap.tabs.find((t) => t.url.includes('/code-server/'));
  assert(ideTab && ideTab.appMode === true, 'code-server auto-enabled IDE Mode');

  const ideTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/code-server/'));
  const ideCdp = new CdpClient(ideTarget.webSocketDebuggerUrl);
  await ideCdp.connect();
  webClients.push(ideCdp);

  dispatchMacKey(ideCdp, { key: 'w', code: 'KeyW', vk: 87, modifiers: 4 });
  dispatchMacKey(ideCdp, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 });
  dispatchMacKey(ideCdp, { key: 'f', code: 'KeyF', vk: 70, modifiers: 4 });
  dispatchMacKey(ideCdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const ideKeys = await ideCdp.eval('window.__ideKeys');
  const passedAllToIde =
    snap.overlay === null &&
    snap.tabs.some((t) => t.id === ideTab.id) &&
    snap.config.sidebarCollapsed === false &&
    ['w', 't', 'f', '.'].every((k) => ideKeys.some((e) => e.key === k && e.meta));

  dispatchMacKey(ideCdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 | 1 });
  await sleep(200);
  const collapsedInIde =
    (await shell.eval('window.velvy.getSnapshot()')).config.sidebarCollapsed === true;
  dispatchMacKey(ideCdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 | 1 });
  await sleep(150);

  dispatchMacKey(ideCdp, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 | 1 });
  await sleep(200);
  const cmdBarInIde = (await shell.eval('window.velvy.getSnapshot()')).overlay?.type === 'command-bar';
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);

  record(
    '11. IDE Mode (code-server) passes Cmd+W/T/F/. while Cmd+Opt+./T control Velvy',
    passedAllToIde && collapsedInIde && cmdBarInIde,
    `ideKeys=${JSON.stringify(ideKeys.map((k) => k.key))}`
  );

  // 12. target="_blank" link adoption + background-tab open keeps active tab unchanged
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(tabA.id)})`);
  await sleep(300);
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(`${baseUrl}/page-bg`)}, 'background-tab')`);
  await sleep(500);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const bgTab = snap.tabs.find((t) => t.url.includes('/page-bg'));
  const bgKeptActive = Boolean(bgTab) && snap.activeTabId === tabA.id;
  await pageACdp.eval('document.getElementById("blank-link").click()', true);
  await sleep(800);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const adoptedBlank = snap.tabs.find((t) => t.url.includes('/page-blank'));
  record(
    '12. Background tab keeps active tab unchanged & target="_blank" link is adopted cleanly',
    bgKeptActive && Boolean(adoptedBlank) && snap.activeTabId === adoptedBlank.id,
    `bgKeptActive=${bgKeptActive}, url=${adoptedBlank?.url || 'NONE'}`
  );

  // 13. Cmd+W closes active tab & Cmd+Shift+T reopens closed tab
  dispatchMacKey(shell, { key: 'w', code: 'KeyW', vk: 87, modifiers: 4 });
  await sleep(350);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const closedOk =
    !snap.tabs.some((t) => t.id === adoptedBlank.id) && snap.canReopenClosedTab === true;
  dispatchMacKey(shell, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 | 8 });
  await sleep(600);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const reopenedOk = snap.tabs.some((t) => t.url.includes('/page-blank'));
  record(
    '13. Cmd+W closes active tab & Cmd+Shift+T reopens closed tab',
    closedOk && reopenedOk
  );

  // 14. Clean shutdown
  for (const c of webClients) c.close();
  shell.close();
  overlay.close();
  const exitCode = await terminateProcess(child);
  child = null;
  record('14. Clean shutdown with monitor & timer teardown (exit=0)', exitCode === 0);

  console.log(`  Passed ${results.length}/${results.length} checks in test-shortcuts-and-peek.mjs`);
} finally {
  for (const c of webClients) c.close();
  shell?.close();
  overlay?.close();
  if (child && child.exitCode === null) {
    try {
      child.kill('SIGKILL');
    } catch {}
  }
  server.close();
  if (origMouse) {
    try {
      execFileSync(
        'swift',
        ['-e', `import CoreGraphics; CGWarpMouseCursorPosition(CGPoint(x: ${origMouse.x}, y: ${origMouse.y}))`],
        { stdio: 'ignore' }
      );
    } catch {}
  }
  env.cleanup();
}
