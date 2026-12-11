import assert from 'node:assert/strict';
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

  // Clean shutdown
  todayCdp.close();
  shell.close();
  overlay.close();
  const exitCode = await terminateProcess(proc);
  proc = null;
  record('7. Clean shutdown (SIGTERM exit=0)', exitCode === 0);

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
