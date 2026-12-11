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
const CDP_PORT = 9243;
const { results, record } = createRecorder();

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  const name = req.url?.replace('/', '') || 'Home';
  res.end(
    `<!doctype html><html><head><title>${name}</title></head><body style="background:#0f172a;color:#fff;font-family:system-ui;padding:40px"><h1>${name}</h1></body></html>`
  );
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const env = createIsolatedEnv('velvy-ui-behaviors-');
let proc = null;
let shell = null;
let overlay = null;
let todayCdp = null;

try {
  const launched = launchVelvy({
    appBin: APP_BIN,
    userDataDir: env.userDataDir,
    fakeHome: env.fakeHome,
    cdpPort: CDP_PORT,
    windowSize: '1120,780'
  });
  proc = launched.proc;

  const targets = await waitForTargets(
    CDP_PORT,
    (list) => list.some((t) => t.url.includes('/shell/')) && list.some((t) => t.url.includes('/overlay/'))
  );
  shell = new CdpClient(targets.find((t) => t.url.includes('/shell/')).webSocketDebuggerUrl);
  overlay = new CdpClient(targets.find((t) => t.url.includes('/overlay/')).webSocketDebuggerUrl);
  await shell.connect();
  await overlay.connect();
  await sleep(500);

  const spaceId = (await shell.eval('window.velvy.getSnapshot()')).activeSpaceId;

  // Setup Favorites: Fav-Awake, Fav-Sleep, Fav-Closed
  for (const name of ['Fav-Awake', 'Fav-Sleep', 'Fav-Closed']) {
    await shell.eval(
      `window.velvy.saveFavorite({ spaceId: ${JSON.stringify(spaceId)}, title: ${JSON.stringify(name)}, url: ${JSON.stringify(`${baseUrl}/${name}`)}, appMode: ${name === 'Fav-Awake'}, keepAlive: false })`
    );
  }
  await sleep(150);
  let snap = await shell.eval('window.velvy.getSnapshot()');
  const favs = snap.config.spaces.find((s) => s.id === spaceId).favorites;
  await shell.eval(`window.velvy.openFavorite(${JSON.stringify(spaceId)}, ${JSON.stringify(favs[0].id)})`);
  await sleep(250);
  await shell.eval(`window.velvy.openFavorite(${JSON.stringify(spaceId)}, ${JSON.stringify(favs[1].id)})`);
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const favSleepTab = snap.tabs.find((t) => t.favoriteId === favs[1].id);
  await shell.eval(`window.velvy.sleepTab(${JSON.stringify(favSleepTab.id)})`);
  await sleep(200);

  // Setup Pinned tabs: Pin-Awake, Pin-Sleep, Pin-Closed
  for (const name of ['Pin-Awake', 'Pin-Sleep', 'Pin-Closed']) {
    await shell.eval(`window.velvy.openUrl(${JSON.stringify(`${baseUrl}/${name}`)}, 'new-tab')`);
    await sleep(250);
    snap = await shell.eval('window.velvy.getSnapshot()');
    await shell.eval(`window.velvy.pinTab(${JSON.stringify(snap.activeTabId)})`);
    await sleep(150);
  }

  // 1. Pinned Tab UI: Close button closes tab without unpinning; Sleep button sleeps tab; dots match open/active/sleeping/closed
  const closedClicked = await shell.eval(`(() => {
    const rows = Array.from(document.querySelectorAll('div')).filter((el) => el.textContent?.trim() === 'Pin-Closed');
    const row = rows.find((el) => el.querySelector('button[aria-label="Close pinned tab"]'));
    if (!row) return false;
    row.querySelector('button[aria-label="Close pinned tab"]').click();
    return true;
  })()`);
  await sleep(250);
  const sleepClicked = await shell.eval(`(() => {
    const rows = Array.from(document.querySelectorAll('div')).filter((el) => el.textContent?.trim() === 'Pin-Sleep');
    const row = rows.find((el) => el.querySelector('button[aria-label="Sleep pinned tab"]'));
    if (!row) return false;
    row.querySelector('button[aria-label="Sleep pinned tab"]').click();
    return true;
  })()`);
  await sleep(250);

  // Also add Today-Sleep and Today-Awake
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(`${baseUrl}/Today-Sleep`)}, 'new-tab')`);
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  await shell.eval(`window.velvy.sleepTab(${JSON.stringify(snap.activeTabId)})`);
  await sleep(150);
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(`${baseUrl}/Today-Awake`)}, 'new-tab')`);
  await sleep(300);

  snap = await shell.eval('window.velvy.getSnapshot()');
  const pinnedEntries = snap.config.spaces.find((s) => s.id === spaceId).pinned;
  const pinnedDom = await shell.eval(`(() => {
    const names = ['Pin-Closed', 'Pin-Sleep', 'Pin-Awake'];
    const out = {};
    for (const name of names) {
      const span = Array.from(document.querySelectorAll('span')).find((s) => s.textContent?.trim() === name);
      const row = span?.closest('div');
      const dot = row?.querySelector('[data-velvy-pinned-dot]');
      out[name] = {
        dotState: dot?.getAttribute('data-velvy-pinned-dot') || null,
        hasSleepBtn: Boolean(row?.querySelector('button[aria-label="Sleep pinned tab"]')),
        hasCloseBtn: Boolean(row?.querySelector('button[aria-label="Close pinned tab"]'))
      };
    }
    return out;
  })()`);
  record(
    '1. Pinned Tab status dot (open/closed/sleeping) + Close & Sleep buttons keep entries pinned',
    closedClicked &&
      sleepClicked &&
      pinnedEntries.length === 3 &&
      pinnedDom['Pin-Closed'].dotState === null &&
      !pinnedDom['Pin-Closed'].hasCloseBtn &&
      pinnedDom['Pin-Sleep'].dotState === null &&
      pinnedDom['Pin-Sleep'].hasCloseBtn &&
      pinnedDom['Pin-Awake'].dotState === 'open' &&
      pinnedDom['Pin-Awake'].hasSleepBtn &&
      pinnedDom['Pin-Awake'].hasCloseBtn
  );

  // 2. Ctrl+Tab includes awake + sleeping Favorites/Pinned & awake-only Today, and wakes sleeping tab on commit
  const todayTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/Today-Awake'));
  assert(todayTarget, 'Today-Awake target found');
  todayCdp = new CdpClient(todayTarget.webSocketDebuggerUrl);
  await todayCdp.connect();
  dispatchMacKey(todayCdp, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const swSummary = (snap.overlay?.entries || []).map(
    (e) => `${e.title}:${e.kind}:${e.isSleeping ? 'sleep' : 'awake'}`
  );
  const expectedSw = [
    'Fav-Awake:favorite:awake',
    'Fav-Sleep:favorite:sleep',
    'Pin-Awake:pinned:awake',
    'Pin-Sleep:pinned:sleep',
    'Today-Awake:today:awake'
  ];
  const pinSleepIdx = (snap.overlay?.entries || []).findIndex((e) => e.title === 'Pin-Sleep');
  await shell.eval(`window.velvy.commitTabSwitcher(${pinSleepIdx}, false)`);
  await sleep(350);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const wokenPin = snap.tabs.find((t) => t.id === snap.activeTabId);
  await shell.eval(`window.velvy.sleepTab(${JSON.stringify(wokenPin.id)})`);
  await sleep(250);
  record(
    '2. Ctrl+Tab shows awake+sleeping Favorites/Pinned & awake-only Today, and wakes sleeping tab on commit',
    JSON.stringify(swSummary) === JSON.stringify(expectedSw) &&
      wokenPin?.url.includes('/Pin-Sleep') &&
      wokenPin?.isSleeping === false,
    `entries=${swSummary.join(', ')}`
  );

  // 3. Favorites & Pinned section collapse hides ONLY unopened tabs (keeps awake + sleeping visible)
  await shell.eval(`document.querySelector('button[aria-label="Collapse Favorites"]')?.click()`);
  await shell.eval(`document.querySelector('button[aria-label="Collapse Pinned tabs"]')?.click()`);
  await sleep(250);
  const collapsedDom = await shell.eval(`({
    hasFavAwake: document.body.innerText.includes('Fav-Awake'),
    hasFavSleep: document.body.innerText.includes('Fav-Sleep'),
    hasFavClosed: document.body.innerText.includes('Fav-Closed'),
    hasPinAwake: document.body.innerText.includes('Pin-Awake'),
    hasPinSleep: document.body.innerText.includes('Pin-Sleep'),
    hasPinClosed: document.body.innerText.includes('Pin-Closed')
  })`);
  await shell.eval(`document.querySelector('button[aria-label="Expand Favorites"]')?.click()`);
  await shell.eval(`document.querySelector('button[aria-label="Expand Pinned tabs"]')?.click()`);
  await sleep(200);
  const expandedDom = await shell.eval(`({
    hasFavClosed: document.body.innerText.includes('Fav-Closed'),
    hasPinClosed: document.body.innerText.includes('Pin-Closed')
  })`);
  record(
    '3. Favorites & Pinned collapse hides only unopened tabs while keeping awake + sleeping visible',
    collapsedDom.hasFavAwake &&
      collapsedDom.hasFavSleep &&
      !collapsedDom.hasFavClosed &&
      collapsedDom.hasPinAwake &&
      collapsedDom.hasPinSleep &&
      !collapsedDom.hasPinClosed &&
      expandedDom.hasFavClosed &&
      expandedDom.hasPinClosed
  );

  // 4. Split View Picker shows ONLY awake non-active opened pages (even when typing a query!)
  const todayTab = (await shell.eval('window.velvy.getSnapshot()')).tabs.find((t) =>
    t.url.includes('/Today-Awake')
  );
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(todayTab.id)})`);
  await sleep(250);
  await shell.eval(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.title || '').includes('Open Split View'));
    btn?.click();
  })()`);
  await sleep(300);

  const splitLabels = await overlay.eval(`Array.from(document.querySelectorAll('button')).map((b) => {
    const texts = Array.from(b.querySelectorAll('div, span')).map((el) => el.textContent?.trim()).filter(Boolean);
    return texts[1] || '';
  })`);
  const splitBodyText = await overlay.eval(`document.body.innerText`);

  // Type a query into the Split View Picker input and assert sleeping/closed/commands NEVER appear
  await overlay.eval(`(() => {
    const input = document.querySelector('input');
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'Today');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(200);
  const filteredBodyText = await overlay.eval(`document.body.innerText`);
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);

  record(
    '4. Split View Picker lists & queries ONLY awake non-active opened pages (no commands/sleeping/closed)',
    JSON.stringify(splitLabels) === JSON.stringify(['Fav-Awake', 'Pin-Awake']) &&
      !splitBodyText.includes('Browsing History') &&
      !splitBodyText.includes('Fav-Sleep') &&
      !splitBodyText.includes('Today-Sleep') &&
      !filteredBodyText.includes('Today-Sleep') &&
      !filteredBodyText.includes('Search Google'),
    `labels=[${splitLabels.join(', ')}]`
  );

  // 5. Chromium Permission Prompt UI (Notification.requestPermission -> Velvy Layer 3 modal -> HostContentSettingsMap)
  const localHost = `127.0.0.1:${server.address().port}`;
  // Trigger Notification.requestPermission() with userGesture=true (non-blocking — resolves when modal button clicked)
  const permReqPromise = todayCdp.send('Runtime.evaluate', {
    expression: 'Notification.requestPermission()',
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  let permOverlay = null;
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    snap = await shell.eval('window.velvy.getSnapshot()');
    if (snap.overlay?.type === 'permission-prompt') {
      permOverlay = snap.overlay;
      break;
    }
  }
  const promptText = permOverlay ? await overlay.eval('document.body.innerText') : '';
  if (permOverlay) {
    await overlay.eval(
      `Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('Always Allow'))?.click()`
    );
  }
  const permResult = (await permReqPromise)?.result?.value;
  await sleep(250);
  const notifAfterAllow = await todayCdp.eval('Notification.permission');
  snap = await shell.eval('window.velvy.getSnapshot()');
  const savedNotifRule = (snap.config.sitePermissions || []).find(
    (r) => r.host === localHost && r.permission === 'notifications'
  );
  record(
    '5. Native Chromium permission prompt renders Velvy Layer 3 modal (Show Notifications) & persists Always Allow',
    permOverlay?.permission === 'notifications' &&
      promptText.includes('Show Notifications') &&
      promptText.includes('Always Allow') &&
      permResult === 'granted' &&
      notifAfterAllow === 'granted' &&
      savedNotifRule?.decision === 'allow',
    `permResult=${permResult}, live=${notifAfterAllow}`
  );

  // 6. URL bar Tune button -> Site Info Popover -> Site Settings -> Block/Reset syncs live to Chromium HostContentSettingsMap
  const tuneClicked = await shell.eval(`(() => {
    const btn = document.querySelector('button[aria-label*="Site information and settings"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  await sleep(250);
  const siteInfoText = await overlay.eval('document.body.innerText');
  await overlay.eval(
    `Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('Site settings'))?.click()`
  );
  await sleep(300);
  const siteSettingsText = await overlay.eval('document.body.innerText');
  // Switch Notifications to Block & verify openExternal rejects 'allow'
  await overlay.eval(`(async () => {
    await window.velvy.setSitePermission(${JSON.stringify(localHost)}, 'notifications', 'deny');
    await window.velvy.setSitePermission(${JSON.stringify(localHost)}, 'openExternal', 'allow');
  })()`);
  await sleep(250);
  const notifAfterBlock = await todayCdp.eval('Notification.permission');
  snap = await shell.eval('window.velvy.getSnapshot()');
  const leakedExternalAllow = (snap.config.sitePermissions || []).some(
    (r) => r.host === localHost && r.permission === 'openExternal' && r.decision === 'allow'
  );
  // Reset permissions -> Notification.permission returns to 'default'
  await overlay.eval(`window.velvy.resetSitePermissions(${JSON.stringify(localHost)})`);
  await sleep(250);
  const notifAfterReset = await todayCdp.eval('Notification.permission');
  await shell.eval('window.velvy.hideOverlay()');
  await sleep(150);
  record(
    '6. URL bar Site Info popover + Site Settings Block/Reset sync live to Chromium HostContentSettingsMap',
    tuneClicked &&
      siteInfoText.includes('Notifications') &&
      siteInfoText.includes('Site settings') &&
      siteSettingsText.includes('Site Settings') &&
      siteSettingsText.includes(localHost) &&
      notifAfterBlock === 'denied' &&
      !leakedExternalAllow &&
      notifAfterReset === 'default',
    `allow->${notifAfterAllow}, block->${notifAfterBlock}, reset->${notifAfterReset}`
  );

  // 7. Favorite Tab right-click context menu: "Close Tab" closes awake & sleeping Favorite tabs without removing them, and is omitted for unopened Favorites
  const openFavMenuAndClick = async (favId, clickLabel) => {
    execFileSync(
      'swift',
      [
        '-e',
        `import Foundation; import AppKit
         if let app = NSRunningApplication(processIdentifier: ${proc.pid}) {
           app.activate(options: [.activateAllWindows])
         }
         Thread.sleep(forTimeInterval: 0.2)`
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    shell.fire('Runtime.evaluate', {
      expression: `void window.velvy.showTabContextMenu({ kind: 'favorite', spaceId: ${JSON.stringify(spaceId)}, favoriteId: ${JSON.stringify(favId)} })`
    });
    await sleep(200);
    const raw = execFileSync(
      'swift',
      [
        '-e',
        `import AppKit
         import ApplicationServices
         import CoreGraphics
         import Foundation
         let pid = pid_t(${proc.pid})
         let axApp = AXUIElementCreateApplication(pid)
         var titles: [String] = []
         var seen = Set<String>()
         var targetEl: AXUIElement? = nil
         let want = ${JSON.stringify(clickLabel || '')}
         func scanOnce() {
           titles.removeAll()
           seen.removeAll()
           targetEl = nil
           func walk(_ el: AXUIElement, _ depth: Int, _ inMenu: Bool) {
             if depth > 10 { return }
             var roleRef: CFTypeRef?
             AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &roleRef)
             let role = (roleRef as? String) ?? ""
             let nextInMenu = inMenu || role == (kAXMenuRole as String)
             if role == (kAXMenuItemRole as String) && nextInMenu {
               var titleRef: CFTypeRef?
               AXUIElementCopyAttributeValue(el, kAXTitleAttribute as CFString, &titleRef)
               if let t = titleRef as? String, !t.isEmpty, !seen.contains(t) {
                 seen.insert(t)
                 titles.append(t)
                 if !want.isEmpty && targetEl == nil && t == want { targetEl = el }
               }
             }
             var kidsRef: CFTypeRef?
             if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &kidsRef) == .success,
                let kids = kidsRef as? [AXUIElement] {
               for k in kids { walk(k, depth + 1, nextInMenu) }
             }
           }
           var topKidsRef: CFTypeRef?
           if AXUIElementCopyAttributeValue(axApp, kAXChildrenAttribute as CFString, &topKidsRef) == .success,
              let topKids = topKidsRef as? [AXUIElement] {
             for k in topKids {
               var roleRef: CFTypeRef?
               AXUIElementCopyAttributeValue(k, kAXRoleAttribute as CFString, &roleRef)
               if (roleRef as? String) != (kAXMenuBarRole as String) { walk(k, 0, false) }
             }
           }
           var winRef: CFTypeRef?
           if titles.isEmpty,
              AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winRef) == .success,
              let wins = winRef as? [AXUIElement] {
             for w in wins { walk(w, 0, false) }
           }
           var focRef: CFTypeRef?
           if titles.isEmpty,
              AXUIElementCopyAttributeValue(axApp, kAXFocusedUIElementAttribute as CFString, &focRef) == .success,
              let foc = focRef {
             walk(foc as! AXUIElement, 0, false)
           }
           if titles.isEmpty, let ev = CGEvent(source: nil) {
             let sys = AXUIElementCreateSystemWide()
             let p = ev.location
             let offsets: [(Double, Double)] = [(30, 30), (30, -30), (-30, 30), (-30, -30), (60, 60)]
             for (dx, dy) in offsets {
               var hit: AXUIElement?
               if AXUIElementCopyElementAtPosition(sys, Float(p.x + dx), Float(p.y + dy), &hit) == .success,
                  let h = hit {
                 var cur: AXUIElement = h
                 for _ in 0..<4 {
                   var rRef: CFTypeRef?
                   AXUIElementCopyAttributeValue(cur, kAXRoleAttribute as CFString, &rRef)
                   let r = (rRef as? String) ?? ""
                   if r == (kAXMenuRole as String) { walk(cur, 0, true); break }
                   var parRef: CFTypeRef?
                   if AXUIElementCopyAttributeValue(cur, kAXParentAttribute as CFString, &parRef) == .success,
                      let par = parRef {
                     cur = par as! AXUIElement
                   } else { break }
                 }
                 if !titles.isEmpty { break }
               }
             }
           }
         }
         for _ in 0..<25 {
           scanOnce()
           if !titles.isEmpty { break }
           Thread.sleep(forTimeInterval: 0.08)
         }
         var clicked = false
         if let el = targetEl {
           clicked = (AXUIElementPerformAction(el, kAXPressAction as CFString) == .success)
         } else {
           let src = CGEventSource(stateID: .privateState)
           let d = CGEvent(keyboardEventSource: src, virtualKey: 53, keyDown: true)!
           let u = CGEvent(keyboardEventSource: src, virtualKey: 53, keyDown: false)!
           d.post(tap: .cghidEventTap)
           u.post(tap: .cghidEventTap)
         }
         let payload: [String: Any] = ["titles": titles, "clicked": clicked]
         let data = try! JSONSerialization.data(withJSONObject: payload)
         print(String(data: data, encoding: .utf8)!)`
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    await sleep(250);
    return JSON.parse(raw);
  };

  // Note: Check #2 woke Fav-Sleep when verifying Ctrl+Tab wake-on-commit, so re-sleep Fav-Sleep first!
  snap = await shell.eval('window.velvy.getSnapshot()');
  const favSleepRtBefore = snap.tabs.find((t) => t.favoriteId === favs[1].id);
  if (favSleepRtBefore && !favSleepRtBefore.isSleeping) {
    await shell.eval(`window.velvy.sleepTab(${JSON.stringify(favSleepRtBefore.id)})`);
    await sleep(200);
  }

  const closedFavMenu = await openFavMenuAndClick(favs[2].id, '');
  const awakeFavMenu = await openFavMenuAndClick(favs[0].id, 'Close Tab');
  const sleepFavMenu = await openFavMenuAndClick(favs[1].id, 'Close Tab');

  snap = await shell.eval('window.velvy.getSnapshot()');
  const favsAfterClose = snap.config.spaces.find((s) => s.id === spaceId).favorites;
  const awakeFavStillOpen = snap.tabs.some((t) => t.favoriteId === favs[0].id);
  const sleepFavStillOpen = snap.tabs.some((t) => t.favoriteId === favs[1].id);

  record(
    '7. Favorite right-click "Close Tab" closes awake & sleeping tabs without removing Favorite (omitted when closed)',
    closedFavMenu.titles.includes('Remove Favorite') &&
      !closedFavMenu.titles.includes('Close Tab') &&
      awakeFavMenu.titles.includes('Close Tab') &&
      awakeFavMenu.clicked === true &&
      sleepFavMenu.titles.includes('Close Tab') &&
      sleepFavMenu.clicked === true &&
      !awakeFavStillOpen &&
      !sleepFavStillOpen &&
      favsAfterClose.length === 3,
    `closedHasClose=${closedFavMenu.titles.includes('Close Tab')}, awakeClosed=${!awakeFavStillOpen}, sleepClosed=${!sleepFavStillOpen}, favsKept=${favsAfterClose.length}`
  );

  // Clean shutdown
  todayCdp.close();
  shell.close();
  overlay.close();
  const exitCode = await terminateProcess(proc);
  proc = null;
  record('8. Clean shutdown (SIGTERM exit=0)', exitCode === 0);

  console.log(`  Passed ${results.length}/${results.length} checks in test-ui-behaviors.mjs`);
} finally {
  todayCdp?.close();
  shell?.close();
  overlay?.close();
  if (proc && proc.exitCode === null) {
    try {
      proc.kill('SIGKILL');
    } catch {}
  }
  server.close();
  env.cleanup();
}
