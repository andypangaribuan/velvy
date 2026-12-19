import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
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
  if (u.pathname === '/page-a') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "script-src 'unsafe-inline'; style-src 'nonce-velvy-test'; require-trusted-types-for 'script'"
    });
    res.end(`<!doctype html><html><head><title>Page Alpha</title>
      <style nonce="velvy-test">
        body { min-height: 2400px; margin: 0; padding: 20px; }
        #zap-banner { width: 320px; height: 80px; background: #ef4444; color: #fff; }
        #zero-spacer { width: 0; height: 0; padding: 0; margin: 0; overflow: hidden; }
        #pad-spacer { width: 0; height: 0; padding-top: 24px; }
        #app-frame { width: 320px; height: 90px; border: 1px solid #334155; display: block; margin-top: 12px; }
      </style>
    </head><body>
      <h1>Velvy Find Test</h1>
      <div id="zap-banner">Removable Banner</div>
      <div id="zero-spacer" aria-hidden="true"></div>
      <div id="pad-spacer" aria-hidden="true" class="shrink-0"></div>
      <iframe id="app-frame" src="/iframe-app"></iframe>
      <div id="shadow-host"></div>
      <p>Velvy is fast. Velvy is native. Velvy is private.</p>
      <a id="blank-link" href="/page-blank" target="_blank">Open Blank Target</a>
      <script>
        window.__keys = [];
        window.addEventListener('keydown', (e) => {
          window.__keys.push({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
        });
        // Attach a mousedown handler that would interfere if picker didn't capture pointerdown/mousedown
        document.getElementById('zap-banner').addEventListener('mousedown', () => {
          window.__bannerMousedownLeaked = true;
        });
        const sh = document.getElementById('shadow-host').attachShadow({ mode: 'open' });
        const inner = document.createElement('div');
        inner.id = 'shadow-promo';
        inner.textContent = 'Shadow DOM Banner';
        sh.appendChild(inner);
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/api/users') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, users: ['alice', 'bob'], echo: bodyStr }));
    });
    return;
  }
  if (u.pathname === '/static-logo.png') {
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png1x1.length });
    res.end(png1x1);
    return;
  }
  if (u.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write('event: ping\nid: 1\ndata: {"seq":1}\n\n');
    const t = setTimeout(() => {
      if (!res.writableEnded) {
        res.write('event: update\nid: 2\ndata: {"seq":2,"msg":"hello-sse"}\n\n');
      }
    }, 60);
    req.on('close', () => clearTimeout(t));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (u.pathname === '/iframe-app') {
    res.end(`<!doctype html><html><body style="margin:0;padding:12px;background:#1e1b2e;color:#fff;">
      <span id="iframe-brand" style="display:inline-block;padding:6px 12px;background:#6366f1;">Antigravity</span>
      <div id="iframe-body">Workspace content</div>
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
server.on('upgrade', (req, socket) => {
  if (!req.url || !req.url.startsWith('/ws')) {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.on('data', (buf) => {
    if (buf.length < 2) return;
    const opcode = buf[0] & 0x0f;
    if (opcode === 0x8) {
      socket.end();
      return;
    }
    const masked = (buf[1] & 0x80) !== 0;
    let len = buf[1] & 0x7f;
    let offset = 2;
    if (len === 126) {
      len = buf.readUInt16BE(2);
      offset = 4;
    }
    let payload = Buffer.alloc(len);
    if (masked) {
      const mask = buf.subarray(offset, offset + 4);
      offset += 4;
      for (let i = 0; i < len; i++) {
        payload[i] = buf[offset + i] ^ mask[i % 4];
      }
    } else {
      payload = buf.subarray(offset, offset + len);
    }
    const reply = Buffer.from(`echo:${payload.toString('utf8')}`, 'utf8');
    const hdr =
      reply.length < 126
        ? Buffer.from([0x81, reply.length])
        : Buffer.from([0x81, 126, (reply.length >> 8) & 0xff, reply.length & 0xff]);
    socket.write(Buffer.concat([hdr, reply]));
  });
});
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const env = createIsolatedEnv('velvy-shortcuts-qa-');

// Save original cursor position & clipboard so we leave the user's environment untouched.
let origMouse = null;
let origClipboard = null;
try {
  origClipboard = execFileSync('pbpaste', [], { encoding: 'utf8' });
} catch {}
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

  // 3. Command Bar real macOS clipboard editing shortcuts (Cmd+V paste, Cmd+A select-all, Cmd+X cut)
  const pasteSample = 'https://velvy-paste-test.example/search?q=ok';
  execFileSync('pbcopy', [], { input: pasteSample });
  execFileSync(
    'swift',
    [
      '-e',
      `import Foundation; import AppKit; import CoreGraphics
       if let app = NSRunningApplication(processIdentifier: ${child.pid}) {
         app.activate(options: [.activateAllWindows])
       }
       Thread.sleep(forTimeInterval: 0.35)
       func press(_ vk: CGKeyCode, _ flags: CGEventFlags) {
         let src = CGEventSource(stateID: .privateState)
         let d = CGEvent(keyboardEventSource: src, virtualKey: vk, keyDown: true)!
         d.flags = flags
         let u = CGEvent(keyboardEventSource: src, virtualKey: vk, keyDown: false)!
         u.flags = flags
         d.post(tap: .cghidEventTap)
         u.post(tap: .cghidEventTap)
         Thread.sleep(forTimeInterval: 0.22)
       }
       press(9, .maskCommand)` // Cmd+V
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
  );
  const pastedVal = await overlay.eval(`document.querySelector('input')?.value || ''`);
  execFileSync(
    'swift',
    [
      '-e',
      `import Foundation; import CoreGraphics
       func press(_ vk: CGKeyCode, _ flags: CGEventFlags) {
         let src = CGEventSource(stateID: .privateState)
         let d = CGEvent(keyboardEventSource: src, virtualKey: vk, keyDown: true)!
         d.flags = flags
         let u = CGEvent(keyboardEventSource: src, virtualKey: vk, keyDown: false)!
         u.flags = flags
         d.post(tap: .cghidEventTap)
         u.post(tap: .cghidEventTap)
         Thread.sleep(forTimeInterval: 0.2)
       }
       press(0, .maskCommand) // Cmd+A
       press(7, .maskCommand)` // Cmd+X
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
  );
  const afterCutVal = await overlay.eval(`document.querySelector('input')?.value || ''`);
  const clipboardAfterCut = execFileSync('pbpaste', [], { encoding: 'utf8' });
  record(
    '3. Command Bar (Cmd+T) supports real macOS Cmd+V paste, Cmd+A select-all & Cmd+X cut',
    pastedVal === pasteSample && afterCutVal === '' && clipboardAfterCut === pasteSample,
    `pasted=${JSON.stringify(pastedVal)}, afterCut=${JSON.stringify(afterCutVal)}`
  );

  // 4. Transient bar: Cmd+L switches target + openNonce; Cmd+W closes bar without closing tab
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
    '4. Transient bar shortcuts (Cmd+L re-focuses; Cmd+W closes bar without closing tab)',
    switchedToEditUrl && snap.overlay === null && snap.tabs.length === tabCountBefore,
    `tabs=${snap.tabs.length}/${tabCountBefore}`
  );

  // 5. Sticky Ctrl+Tab Space Page Switcher: stays open on Ctrl release, Tab/Shift+Tab cycles, regex search filters + Enter commits
  dispatchMacKey(pageACdp, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 });
  await sleep(250);
  // Releasing Control must NOT dismiss or auto-commit the switcher
  dispatchMacKey(overlay, { key: 'Control', code: 'ControlLeft', vk: 17, modifiers: 0, type: 'keyUp' });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const openedSwitcher = snap.overlay?.type === 'tab-switcher' && snap.overlay.entries.length === 2;
  const sel1 = snap.overlay?.selectedIndex;
  const inputFocused = await overlay.eval(
    `document.activeElement?.tagName === 'INPUT' && document.activeElement?.getAttribute('aria-label')?.includes('regular expression')`
  );
  // Plain Tab cycles selection forward; Shift+Tab cycles back; Ctrl+Shift+Tab also steps
  dispatchMacKey(overlay, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 0 });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const selAfterTab = snap.overlay?.selectedIndex;
  dispatchMacKey(overlay, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 8 });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const selAfterShiftTab = snap.overlay?.selectedIndex;
  dispatchMacKey(overlay, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 | 8 });
  await sleep(200);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const selAfterCtrlShiftTab = snap.overlay?.selectedIndex;
  // Type regex matching only Page B URL/title via CDP Input.insertText
  await overlay.send('Input.insertText', { text: '^Page\\s+B$|/page-b' });
  await sleep(200);
  const regexCheck = await overlay.eval(`(() => {
    const input = document.querySelector('input[type="text"]');
    const rows = Array.from(document.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Page A') || b.textContent?.includes('Page B')
    );
    const hasRegexBadge = document.body.innerText.includes('1 / 2 pages');
    return { val: input?.value || '', rowCount: rows.length, rowText: rows[0]?.textContent || '', hasRegexBadge };
  })()`);
  // Verify invalid/incomplete regex degrades cleanly to Literal mode without throwing
  await overlay.send('Input.insertText', { text: '(' });
  await sleep(150);
  const literalFallbackOk = await overlay.eval(`document.body.innerText.includes('Literal')`);
  // Clear trailing '(' with Backspace so regex matches Page B again, then commit with Enter
  dispatchMacKey(overlay, { key: 'Backspace', code: 'Backspace', vk: 8 });
  await sleep(200);
  dispatchMacKey(overlay, { key: 'Enter', code: 'Enter', vk: 13 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const tabBId = snap.tabs.find((t) => t.url.includes('/page-b'))?.id;
  record(
    '5. Sticky Ctrl+Tab switcher: Control release keeps open, Tab cycles, regex filters & Enter commits',
    openedSwitcher &&
      inputFocused &&
      selAfterTab !== sel1 &&
      selAfterShiftTab === sel1 &&
      selAfterCtrlShiftTab !== sel1 &&
      regexCheck.rowCount === 1 &&
      regexCheck.rowText.includes('Page B') &&
      regexCheck.hasRegexBadge &&
      literalFallbackOk &&
      snap.overlay === null &&
      snap.activeTabId === tabBId,
    `sel=${sel1}->${selAfterTab}->${selAfterShiftTab}->${selAfterCtrlShiftTab}, regexRows=${regexCheck.rowCount}, literalFallback=${literalFallbackOk}`
  );

  await shell.eval(`window.velvy.activateTab(${JSON.stringify(tabA.id)})`);
  await sleep(300);

  // 6. Cmd+F Find in Page + live FindResultObserver + page stays scrollable while open
  dispatchMacKey(pageACdp, { key: 'f', code: 'KeyF', vk: 70, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const findOpened = snap.overlay?.type === 'find';
  const findOverlayDims = await overlay.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
  const findCompactBounds = findOverlayDims.w <= 460 && findOverlayDims.h <= 120;
  await shell.eval(`window.velvy.findInPage('Velvy', true, false)`);
  await sleep(400);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const matchCount = snap.overlay?.matches ?? 0;
  const activeOrd = snap.overlay?.activeMatchOrdinal ?? 0;

  // Verify real macOS wheel scrolling on the webpage center works while Find Bar is open!
  await pageACdp.eval('window.scrollTo(0, 0)');
  const geomForScroll = await shell.eval(
    '({ x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight })'
  );
  execFileSync(
    'swift',
    [
      '-e',
      `import Foundation; import AppKit; import CoreGraphics
       if let app = NSRunningApplication(processIdentifier: ${child.pid}) {
         app.activate(options: [.activateAllWindows])
       }
       Thread.sleep(forTimeInterval: 0.25)
       let pt = CGPoint(x: ${geomForScroll.x + Math.round(geomForScroll.w * 0.6)}, y: ${geomForScroll.y + Math.round(geomForScroll.h * 0.5)})
       CGWarpMouseCursorPosition(pt)
       Thread.sleep(forTimeInterval: 0.1)
       let src = CGEventSource(stateID: .privateState)
       for _ in 0..<4 {
         let scroll = CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 1, wheel1: -120, wheel2: 0, wheel3: 0)!
         scroll.location = pt
         scroll.post(tap: .cghidEventTap)
         Thread.sleep(forTimeInterval: 0.05)
       }`
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
  );
  await sleep(250);
  const scrollYDuringFind = await pageACdp.eval('window.scrollY');
  const findStillOpenAfterScroll =
    (await shell.eval('window.velvy.getSnapshot()')).overlay?.type === 'find';
  await pageACdp.eval('window.scrollTo(0, 0)');

  await shell.eval('window.velvy.stopFind()');
  await sleep(200);
  const snapAfterStopFind = await shell.eval('window.velvy.getSnapshot()');
  record(
    '6. Cmd+F opens compact Find Bar, reports live matches & allows page scrolling while open',
    findOpened &&
      findCompactBounds &&
      matchCount === 4 &&
      activeOrd >= 1 &&
      scrollYDuringFind > 20 &&
      findStillOpenAfterScroll &&
      snapAfterStopFind.overlay === null,
    `bounds=${findOverlayDims.w}x${findOverlayDims.h}, matches=${matchCount}, ordinal=${activeOrd}, scrollY=${Math.round(scrollYDuringFind)}`
  );

  // 7. Cmd+Shift+D Toggle Split View (picker + close)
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
    '7. Cmd+Shift+D opens Split View picker and toggles Split View off',
    splitPickerOpened && splitActive && snap.splitRightTabId === null
  );

  // 8. Cmd+Opt+ArrowRight/ArrowLeft cycles Spaces
  const space0 = snap.activeSpaceId;
  dispatchMacKey(pageACdp, { key: 'ArrowRight', code: 'ArrowRight', vk: 39, modifiers: 4 | 1 });
  await sleep(300);
  const space1 = (await shell.eval('window.velvy.getSnapshot()')).activeSpaceId;
  dispatchMacKey(shell, { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37, modifiers: 4 | 1 });
  await sleep(300);
  const space2 = (await shell.eval('window.velvy.getSnapshot()')).activeSpaceId;
  record(
    '8. Cmd+Opt+ArrowRight/ArrowLeft cycles between Spaces',
    space0 === 'space-work' && space1 === 'space-personal' && space2 === 'space-work',
    `${space0} -> ${space1} -> ${space2}`
  );

  // 9. Cmd+. Sidebar Toggle + real macOS left-edge cursor Hover-to-Peek (floating overlay, zero page resize!)
  dispatchMacKey(pageACdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 });
  await sleep(300);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const collapsedByCmdDot =
    snap.config.sidebarCollapsed === true &&
    snap.sidebarCollapsed === true &&
    snap.sidebarPeeking === false;
  const pageWidthCollapsed = await pageACdp.eval('window.innerWidth');

  const winGeom = await shell.eval(
    '({ x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight })'
  );
  let realCursorPeeked = false;
  let realCursorRetracted = false;
  let peekOverlayMounted = false;
  let peekOverlayShown = false;
  let peekOverlayUnmountedAfterRetract = false;
  let peekOverlayCompact = false;
  let pageUnresizedOnPeek = false;
  let pageUnresizedOnRetract = false;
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
    await sleep(380);
    const snapPeeking = await shell.eval('window.velvy.getSnapshot()');
    realCursorPeeked =
      snapPeeking.config.sidebarCollapsed === true &&
      snapPeeking.sidebarCollapsed === false &&
      snapPeeking.sidebarPeeking === true;
    const peekInfo = await overlay.eval(
      `(() => { const el = document.querySelector('[data-velvy-peek-sidebar]'); return { mounted: Boolean(el), shown: el?.getAttribute('data-velvy-peek-shown') === 'true', w: window.innerWidth }; })()`
    );
    peekOverlayMounted = peekInfo.mounted === true;
    peekOverlayShown = peekInfo.shown === true;
    peekOverlayCompact = peekInfo.w >= 200 && peekInfo.w < Math.round(winGeom.w * 0.5);
    const pageWidthPeeking = await pageACdp.eval('window.innerWidth');
    pageUnresizedOnPeek = pageWidthPeeking === pageWidthCollapsed;

    // Verify dragging the right edge of the floating Hover-to-Peek Sidebar resizes sidebarWidth live!
    let peekResizedWidth = snapPeeking.sidebarWidth;
    const peekHandle = await overlay.eval(`(() => {
      const h = document.querySelector('[title*="resize sidebar"]');
      const r = h?.getBoundingClientRect();
      return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    })()`);
    let peekResizeOk = false;
    if (peekHandle) {
      const rx = winGeom.x + peekHandle.x;
      const ry = winGeom.y + peekHandle.y;
      execFileSync(
        'swift',
        [
          '-e',
          `import Foundation; import CoreGraphics
           let p0 = CGPoint(x: ${rx}, y: ${ry})
           CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p0, mouseButton: .left)?.post(tap: .cghidEventTap)
           usleep(60000)
           CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p0, mouseButton: .left)?.post(tap: .cghidEventTap)
           usleep(100000)
           for dx in stride(from: 10, through: 70, by: 10) {
             let p = CGPoint(x: ${rx} + dx, y: ${ry})
             CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
             usleep(35000)
           }
           let pf = CGPoint(x: ${rx} + 70, y: ${ry})
           CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pf, mouseButton: .left)?.post(tap: .cghidEventTap)
           usleep(120000)`
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      const snapAfterPeekResize = await shell.eval('window.velvy.getSnapshot()');
      peekResizedWidth = snapAfterPeekResize.sidebarWidth;
      peekResizeOk =
        snapAfterPeekResize.sidebarWidth >= 300 &&
        snapAfterPeekResize.sidebarPeeking === true &&
        snapAfterPeekResize.draggingResize === null;
      await shell.eval('window.velvy.setSidebarWidth(248)');
      await sleep(120);
    }

    execFileSync(
      'swift',
      [
        '-e',
        `import CoreGraphics; CGWarpMouseCursorPosition(CGPoint(x: ${winGeom.x + 600}, y: ${winGeom.y + Math.min(260, Math.round(winGeom.h / 2))}))`
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    await sleep(500);
    const snapRetracted = await shell.eval('window.velvy.getSnapshot()');
    realCursorRetracted =
      snapRetracted.config.sidebarCollapsed === true &&
      snapRetracted.sidebarCollapsed === true &&
      snapRetracted.sidebarPeeking === false;
    peekOverlayUnmountedAfterRetract = !(await overlay.eval(
      `Boolean(document.querySelector('[data-velvy-peek-sidebar]'))`
    ));
    const pageWidthRetracted = await pageACdp.eval('window.innerWidth');
    pageUnresizedOnRetract = pageWidthRetracted === pageWidthCollapsed;
    hoverDetail = `win=(${winGeom.x},${winGeom.y}), pageW=${pageWidthCollapsed}->${pageWidthPeeking}->${pageWidthRetracted}, ovW=${peekInfo.w}, peekResizeW=${peekResizedWidth}(ok=${peekResizeOk}), shown=${peekOverlayShown}, unmounted=${peekOverlayUnmountedAfterRetract}`;
    if (!peekResizeOk) realCursorPeeked = false;
  } catch (err) {
    hoverDetail = `cursor warp error: ${err.message}`;
  }

  dispatchMacKey(pageACdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const pageWidthExpanded = await pageACdp.eval('window.innerWidth');
  const expandedAgain =
    snap.config.sidebarCollapsed === false &&
    snap.sidebarCollapsed === false &&
    snap.sidebarPeeking === false &&
    pageWidthExpanded < pageWidthCollapsed;

  record(
    '9. Cmd+. sidebar toggle & smooth floating overlay Hover-to-Peek (zero page resize, clean slide-out unmount)',
    collapsedByCmdDot &&
      realCursorPeeked &&
      peekOverlayMounted &&
      peekOverlayShown &&
      peekOverlayCompact &&
      pageUnresizedOnPeek &&
      realCursorRetracted &&
      peekOverlayUnmountedAfterRetract &&
      pageUnresizedOnRetract &&
      expandedAgain,
    hoverDetail
  );

  // 10. Normal & Universal shortcuts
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
    '10. Core shortcuts (Cmd+,, Cmd+W modal, Cmd+Y, Cmd+Shift+/, Cmd+Opt+E, Cmd+Shift+M, Zoom)',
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

  // 11. User custom shortcut override in config.shortcuts
  await shell.eval(`window.velvy.updateSettings({ shortcuts: { commandBar: 'Cmd+K' } })`);
  await sleep(200);
  dispatchMacKey(pageACdp, { key: 'k', code: 'KeyK', vk: 75, modifiers: 4 });
  await sleep(250);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const customCmdKWorked = snap.overlay?.type === 'command-bar' && snap.overlay?.target === 'new-tab';
  await shell.eval('window.velvy.hideOverlay()');
  await shell.eval(`window.velvy.updateSettings({ shortcuts: {} })`);
  await sleep(150);
  record('11. Custom config.shortcuts override (commandBar = Cmd+K)', customCmdKWorked);

  // 12. Full IDE Mode (code-server) passthrough — ALL shortcuts except Cmd+Q go to IDE page
  await shell.eval(`window.velvy.openUrl(${JSON.stringify(baseUrl + '/code-server/')}, 'new-tab')`);
  await sleep(700);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const ideTab = snap.tabs.find((t) => t.url.includes('/code-server/'));
  assert(ideTab && ideTab.appMode === true, 'code-server auto-enabled IDE Mode');

  const ideTarget = (await fetchTargets(CDP_PORT)).find((t) => t.url.includes('/code-server/'));
  const ideCdp = new CdpClient(ideTarget.webSocketDebuggerUrl);
  await ideCdp.connect();
  webClients.push(ideCdp);

  // Send standard browser shortcuts, Ctrl+Tab / Ctrl+Shift+Tab, Cmd+H/M/N/,, AND Cmd+Opt+* chords
  dispatchMacKey(ideCdp, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 }); // Ctrl+Tab
  dispatchMacKey(ideCdp, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 | 8 }); // Ctrl+Shift+Tab
  dispatchMacKey(ideCdp, { key: 'w', code: 'KeyW', vk: 87, modifiers: 4 }); // Cmd+W
  dispatchMacKey(ideCdp, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 }); // Cmd+T
  dispatchMacKey(ideCdp, { key: 'f', code: 'KeyF', vk: 70, modifiers: 4 }); // Cmd+F
  dispatchMacKey(ideCdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 }); // Cmd+.
  dispatchMacKey(ideCdp, { key: ',', code: 'Comma', vk: 188, modifiers: 4 }); // Cmd+,
  dispatchMacKey(ideCdp, { key: 'h', code: 'KeyH', vk: 72, modifiers: 4 }); // Cmd+H
  dispatchMacKey(ideCdp, { key: 'm', code: 'KeyM', vk: 77, modifiers: 4 }); // Cmd+M
  dispatchMacKey(ideCdp, { key: '.', code: 'Period', vk: 190, modifiers: 4 | 1 }); // Cmd+Opt+.
  dispatchMacKey(ideCdp, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 | 1 }); // Cmd+Opt+T
  dispatchMacKey(ideCdp, { key: 'w', code: 'KeyW', vk: 87, modifiers: 4 | 1 }); // Cmd+Opt+W
  dispatchMacKey(ideCdp, { key: 'f', code: 'KeyF', vk: 70, modifiers: 4 | 1 }); // Cmd+Opt+F
  dispatchMacKey(ideCdp, { key: 'a', code: 'KeyA', vk: 65, modifiers: 4 | 1 }); // Cmd+Opt+A
  dispatchMacKey(ideCdp, { key: 'i', code: 'KeyI', vk: 73, modifiers: 4 | 1 }); // Cmd+Opt+I
  dispatchMacKey(ideCdp, { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37, modifiers: 4 | 1 }); // Cmd+Opt+Left
  await sleep(350);
  snap = await shell.eval('window.velvy.getSnapshot()');
  const ideKeys = await ideCdp.eval('window.__ideKeys');
  const ideStillActive = snap.tabs.find((t) => t.id === ideTab.id);
  const passedAllToIde =
    snap.overlay === null &&
    Boolean(ideStillActive) &&
    ideStillActive.appMode === true &&
    snap.config.sidebarCollapsed === false &&
    ideKeys.some((e) => e.key === 'tab' && e.ctrl && !e.shift) &&
    ideKeys.some((e) => e.key === 'tab' && e.ctrl && e.shift) &&
    ['w', 't', 'f', '.', ',', 'h', 'm'].every((k) =>
      ideKeys.some((e) => e.key === k && e.meta && !e.alt)
    ) &&
    ['.', 't', 'w', 'f', 'a', 'i', 'arrowleft'].every((k) =>
      ideKeys.some((e) => e.key === k && e.meta && e.alt)
    );

  // Also verify manual >_ IDE button toggle on a non-auto-IDE page:
  // clicking >_ IDE in Sidebar immediately returns focus to the page so Ctrl+Tab
  // goes straight to the page without opening Velvy's Tab Switcher!
  await shell.eval(`window.velvy.toggleAppMode(${JSON.stringify(ideTab.id)})`); // turn OFF
  await sleep(150);
  await shell.eval(`window.velvy.toggleAppMode(${JSON.stringify(ideTab.id)})`); // turn ON (like clicking >_ IDE)
  await sleep(200);
  // Even a shortcut sent while shell had focus must NOT open Velvy overlays while IDE Mode is ON!
  dispatchMacKey(shell, { key: 'Tab', code: 'Tab', vk: 9, modifiers: 2 });
  dispatchMacKey(shell, { key: 't', code: 'KeyT', vk: 84, modifiers: 4 });
  await sleep(200);
  const noVelvyHijackFromSidebar =
    (await shell.eval('window.velvy.getSnapshot()')).overlay === null;

  record(
    '12. IDE Mode passes ALL shortcuts (Ctrl+Tab, Cmd+*, Cmd+Opt+*) to IDE page & never hijacks from Sidebar',
    passedAllToIde && noVelvyHijackFromSidebar,
    `count=${ideKeys.length}, noSidebarHijack=${noVelvyHijackFromSidebar}, ideKeys=${JSON.stringify(
      ideKeys.map((k) => `${k.ctrl ? '^' : ''}${k.meta ? '⌘' : ''}${k.alt ? '⌥' : ''}${k.shift ? '⇧' : ''}${k.key}`)
    )}`
  );

  // 13. target="_blank" link adoption + background-tab open keeps active tab unchanged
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
    '13. Background tab keeps active tab unchanged & target="_blank" link is adopted cleanly',
    bgKeptActive && Boolean(adoptedBlank) && snap.activeTabId === adoptedBlank.id,
    `bgKeptActive=${bgKeptActive}, url=${adoptedBlank?.url || 'NONE'}`
  );

  // 14. Cmd+W closes active tab & Cmd+Shift+T reopens closed tab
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
    '14. Cmd+W closes active tab & Cmd+Shift+T reopens closed tab',
    closedOk && reopenedOk
  );

  // 15. Page right-click menu exposes "Remove an Element…" + Undo/Restore All Removed Elements
  await shell.eval(`window.velvy.activateTab(${JSON.stringify(tabA.id)})`);
  await sleep(300);
  const openAndClickPageMenuItem = async (substr) => {
    execFileSync(
      'swift',
      [
        '-e',
        `import Foundation; import AppKit
         if let app = NSRunningApplication(processIdentifier: ${child.pid}) {
           app.activate(options: [.activateAllWindows])
         }
         Thread.sleep(forTimeInterval: 0.25)`
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    pageACdp.fire('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 120,
      y: 95,
      button: 'right',
      clickCount: 1
    });
    pageACdp.fire('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 120,
      y: 95,
      button: 'right',
      clickCount: 1
    });
    const raw = execFileSync(
      'swift',
      [
        '-e',
        `import Foundation; import ApplicationServices; import CoreGraphics
         let axApp = AXUIElementCreateApplication(${child.pid})
         var titles: [String] = []
         var targetEl: AXUIElement? = nil
         func scanOnce() {
           titles = []
           targetEl = nil
           func walk(_ el: AXUIElement, _ depth: Int, _ inMenu: Bool) {
             if depth > 10 { return }
             var roleRef: CFTypeRef?
             AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &roleRef)
             let role = roleRef as? String ?? ""
             let nextInMenu = inMenu || role == (kAXMenuRole as String)
             if role == (kAXMenuItemRole as String) && nextInMenu {
               var titleRef: CFTypeRef?
               AXUIElementCopyAttributeValue(el, kAXTitleAttribute as CFString, &titleRef)
               if let t = titleRef as? String, !t.isEmpty {
                 titles.append(t)
                 if targetEl == nil && t.contains(${JSON.stringify(substr)}) { targetEl = el }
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
         }
         for _ in 0..<20 {
           Thread.sleep(forTimeInterval: 0.1)
           scanOnce()
           if targetEl != nil || !titles.isEmpty { break }
         }
         var clicked = false
         if let el = targetEl {
           clicked = (AXUIElementPerformAction(el, kAXPressAction as CFString) == .success)
         } else if !titles.isEmpty {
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
    return JSON.parse(raw);
  };

  const ctx1 = await openAndClickPageMenuItem('Remove an Element');
  let pickerMounted = false;
  for (let i = 0; i < 15; i++) {
    await sleep(100);
    pickerMounted = await pageACdp.eval(
      `Boolean(document.getElementById('__velvy_element_picker_host__'))`
    );
    if (pickerMounted) break;
  }
  const bannerRect = await pageACdp.eval(
    `(() => { const r = document.getElementById('zap-banner').getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + 30) }; })()`
  );
  await pageACdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: bannerRect.x,
    y: bannerRect.y
  });
  await sleep(120);
  await pageACdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: bannerRect.x,
    y: bannerRect.y,
    button: 'left',
    clickCount: 1
  });
  await pageACdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: bannerRect.x,
    y: bannerRect.y,
    button: 'left',
    clickCount: 1
  });
  let bannerZapped = false;
  for (let i = 0; i < 15; i++) {
    await sleep(120);
    bannerZapped = await pageACdp.eval(
      `getComputedStyle(document.getElementById('zap-banner')).display === 'none'`
    );
    if (bannerZapped) break;
  }
  const mousedownBlocked = await pageACdp.eval(`!window.__bannerMousedownLeaked`);
  const ctx2 = await openAndClickPageMenuItem('Restore All Removed Elements (1)');
  let bannerRestoredViaMenu = false;
  for (let i = 0; i < 15; i++) {
    await sleep(100);
    bannerRestoredViaMenu = await pageACdp.eval(
      `getComputedStyle(document.getElementById('zap-banner')).display !== 'none'`
    );
    if (bannerRestoredViaMenu) break;
  }

  // 15b. Clicking the Cancel button in the closed-Shadow-DOM HUD must cancel WITHOUT hiding anything!
  await shell.eval('window.velvy.startElementPicker()');
  await sleep(300);
  await pageACdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: bannerRect.x,
    y: bannerRect.y
  });
  await sleep(120);
  // Click the Cancel button on the right side of the centered top HUD pill (top: 14px, height ~30px)
  const cancelPt = await pageACdp.eval(`({ x: Math.round(window.innerWidth / 2 + 178), y: 29 })`);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cancelPt.x, y: cancelPt.y });
  await sleep(80);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cancelPt.x, y: cancelPt.y, button: 'left', clickCount: 1 });
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cancelPt.x, y: cancelPt.y, button: 'left', clickCount: 1 });
  await sleep(350);
  const pickerClosedOnCancel = await pageACdp.eval(`!document.getElementById('__velvy_element_picker_host__')`);
  const bannerStillVisibleAfterCancel = await pageACdp.eval(
    `getComputedStyle(document.getElementById('zap-banner')).display !== 'none'`
  );
  const noRuleSavedOnCancel =
    ((await shell.eval('window.velvy.getSnapshot()')).config.pageModifications || []).length === 0;

  // 15c. Picking an element INSIDE an <iframe> selects ONLY that inner element (not the entire iframe!)
  await shell.eval('window.velvy.startElementPicker()');
  await sleep(350);
  const iframeBrandPt = await pageACdp.eval(`(() => {
    const f = document.getElementById('app-frame');
    const fr = f.getBoundingClientRect();
    const b = f.contentDocument.getElementById('iframe-brand').getBoundingClientRect();
    return { x: Math.round(fr.left + b.left + b.width / 2), y: Math.round(fr.top + b.top + b.height / 2) };
  })()`);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: iframeBrandPt.x, y: iframeBrandPt.y });
  await sleep(150);
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: iframeBrandPt.x, y: iframeBrandPt.y, button: 'left', clickCount: 1 });
  await pageACdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: iframeBrandPt.x, y: iframeBrandPt.y, button: 'left', clickCount: 1 });
  let iframeBrandHidden = false;
  for (let i = 0; i < 15; i++) {
    await sleep(120);
    iframeBrandHidden = await pageACdp.eval(
      `getComputedStyle(document.getElementById('app-frame').contentDocument.getElementById('iframe-brand')).display === 'none'`
    );
    if (iframeBrandHidden) break;
  }
  const iframeStillVisible = await pageACdp.eval(
    `getComputedStyle(document.getElementById('app-frame')).display !== 'none'`
  );
  const iframeBodyStillVisible = await pageACdp.eval(
    `getComputedStyle(document.getElementById('app-frame').contentDocument.getElementById('iframe-body')).display !== 'none'`
  );
  await shell.eval(`window.velvy.clearPageModifications('127.0.0.1')`);
  await sleep(300);
  const iframeBrandRestored = await pageACdp.eval(
    `getComputedStyle(document.getElementById('app-frame').contentDocument.getElementById('iframe-brand')).display !== 'none'`
  );

  // 15d. Visual Picker ArrowRight sibling stepping onto a 0x0 element (#zero-spacer) + Enter hides it!
  await shell.eval('window.velvy.startElementPicker()');
  await sleep(300);
  await pageACdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: bannerRect.x,
    y: bannerRect.y
  });
  await sleep(120);
  await pageACdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'ArrowRight',
    code: 'ArrowRight',
    windowsVirtualKeyCode: 39
  });
  await pageACdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'ArrowRight',
    code: 'ArrowRight',
    windowsVirtualKeyCode: 39
  });
  await sleep(120);
  await pageACdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13
  });
  await pageACdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13
  });
  let zeroSpacerHiddenByPicker = false;
  for (let i = 0; i < 15; i++) {
    await sleep(120);
    zeroSpacerHiddenByPicker = await pageACdp.eval(
      `getComputedStyle(document.getElementById('zero-spacer')).display === 'none'`
    );
    if (zeroSpacerHiddenByPicker) break;
  }
  await shell.eval(`window.velvy.clearPageModifications('127.0.0.1')`);
  await sleep(250);
  const zeroSpacerRestored = await pageACdp.eval(
    `getComputedStyle(document.getElementById('zero-spacer')).display !== 'none'`
  );

  record(
    '15. Page right-click "Remove an Element…" (CSP/Trusted-Types, Cancel HUD, iframe & 0x0 sibling pick) + Restore',
    ctx1.titles.some((t) => t.includes('Remove an Element')) &&
      ctx1.clicked &&
      pickerMounted &&
      bannerZapped &&
      mousedownBlocked &&
      ctx2.titles.some((t) => t.includes('Undo Last Removed Element')) &&
      ctx2.titles.some((t) => t.includes('Restore All Removed Elements (1)')) &&
      ctx2.clicked &&
      bannerRestoredViaMenu &&
      pickerClosedOnCancel &&
      bannerStillVisibleAfterCancel &&
      noRuleSavedOnCancel &&
      iframeBrandHidden &&
      iframeStillVisible &&
      iframeBodyStillVisible &&
      iframeBrandRestored &&
      zeroSpacerHiddenByPicker &&
      zeroSpacerRestored,
    `m1=${ctx1.titles.some((t) => t.includes('Remove an Element'))}, zapped=${bannerZapped}, noLeak=${mousedownBlocked}, restored=${bannerRestoredViaMenu}, cancelOk=${pickerClosedOnCancel && bannerStillVisibleAfterCancel && noRuleSavedOnCancel}, iframePick=${iframeBrandHidden && iframeStillVisible && iframeBodyStillVisible && iframeBrandRestored}, zeroSibling=${zeroSpacerHiddenByPicker && zeroSpacerRestored}`
  );

  // 15b. Page right-click "Inspect" opens docked Chrome DevTools, supports "Remove Element (Velvy)" & restores bounds
  const pageDimsBeforeDt = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
  const ctxInspect = await openAndClickPageMenuItem('Inspect');
  let dtTarget = null;
  let pageDimsDuringDt = pageDimsBeforeDt;
  for (let i = 0; i < 25; i++) {
    await sleep(150);
    const curTargets = await fetchTargets(CDP_PORT);
    dtTarget = curTargets.find((t) => t.url.startsWith('devtools://')) || null;
    pageDimsDuringDt = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
    if (
      dtTarget &&
      (pageDimsDuringDt.w < pageDimsBeforeDt.w - 100 ||
        pageDimsDuringDt.h < pageDimsBeforeDt.h - 100)
    ) {
      break;
    }
  }
  const dtTargetFound = Boolean(dtTarget);
  const dockedVisible =
    dtTargetFound &&
    (pageDimsDuringDt.w < pageDimsBeforeDt.w - 100 ||
      pageDimsDuringDt.h < pageDimsBeforeDt.h - 100);

  // Verify Inspect DevTools frontend includes "Remove Element (Velvy)" menu item & embedder bridge hides
  // both a padding-only main-frame spacer (#pad-spacer) and a same-origin iframe node (#iframe-brand)!
  let dtMenuPresent = false;
  let padSpacerHiddenFromInspect = false;
  let padSpacerSavedInConfig = false;
  let iframeHiddenFromInspect = false;
  let padSpacerRestored = false;
  if (dtTarget) {
    const dtCdp = new CdpClient(dtTarget.webSocketDebuggerUrl);
    try {
      await dtCdp.connect();
      await sleep(300);
      dtMenuPresent = await dtCdp.eval(`(async () => {
        try {
          const resp = await fetch(new URL('./panels/elements/elements.js', window.location.href));
          const txt = await resp.text();
          return txt.includes('Remove Element (Velvy)') && txt.includes('velvyRemoveElement');
        } catch {
          return false;
        }
      })()`);
      await dtCdp.eval(
        `window.DevToolsAPI.sendMessageToEmbedder('velvyRemoveElement', ['#pad-spacer', ''], null)`
      );
      for (let i = 0; i < 15; i++) {
        await sleep(120);
        padSpacerHiddenFromInspect = await pageACdp.eval(
          `getComputedStyle(document.getElementById('pad-spacer')).display === 'none'`
        );
        if (padSpacerHiddenFromInspect) break;
      }
      await dtCdp.eval(
        `window.DevToolsAPI.sendMessageToEmbedder('velvyRemoveElement', ['#iframe-brand', ${JSON.stringify(baseUrl + '/iframe-content')}], null)`
      );
      for (let i = 0; i < 15; i++) {
        await sleep(120);
        iframeHiddenFromInspect = await pageACdp.eval(
          `getComputedStyle(document.getElementById('app-frame').contentDocument.getElementById('iframe-brand')).display === 'none'`
        );
        if (iframeHiddenFromInspect) break;
      }
      const snapAfterDtRemove = await shell.eval('window.velvy.getSnapshot()');
      padSpacerSavedInConfig = (snapAfterDtRemove.config.pageModifications || []).some(
        (m) =>
          m.host === '127.0.0.1' &&
          (m.selectors || []).includes('#pad-spacer') &&
          (m.selectors || []).includes('frame[127.0.0.1]::#iframe-brand')
      );
      await shell.eval(`window.velvy.clearPageModifications('127.0.0.1')`);
      await sleep(250);
      padSpacerRestored = await pageACdp.eval(
        `getComputedStyle(document.getElementById('pad-spacer')).display !== 'none' && getComputedStyle(document.getElementById('app-frame').contentDocument.getElementById('iframe-brand')).display !== 'none'`
      );
    } finally {
      dtCdp.close();
    }
  }

  await shell.eval('window.velvy.openDevTools()');
  let pageDimsAfterDt = pageDimsDuringDt;
  for (let i = 0; i < 15; i++) {
    await sleep(120);
    pageDimsAfterDt = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
    if (pageDimsAfterDt.w === pageDimsBeforeDt.w && pageDimsAfterDt.h === pageDimsBeforeDt.h) {
      break;
    }
  }
  const restoredAfterDtClose =
    pageDimsAfterDt.w === pageDimsBeforeDt.w && pageDimsAfterDt.h === pageDimsBeforeDt.h;
  record(
    '15b. Page right-click "Inspect" opens docked DevTools, supports "Remove Element (Velvy)" & restores bounds',
    ctxInspect.clicked &&
      dockedVisible &&
      dtMenuPresent &&
      padSpacerHiddenFromInspect &&
      iframeHiddenFromInspect &&
      padSpacerSavedInConfig &&
      padSpacerRestored &&
      restoredAfterDtClose,
    `clicked=${ctxInspect.clicked}, dt=${dtTargetFound}, dtMenu=${dtMenuPresent}, padHidden=${padSpacerHiddenFromInspect}, iframeHidden=${iframeHiddenFromInspect}, saved=${padSpacerSavedInConfig}, dims=${pageDimsBeforeDt.w}x${pageDimsBeforeDt.h}->${pageDimsDuringDt.w}x${pageDimsDuringDt.h}->${pageDimsAfterDt.w}x${pageDimsAfterDt.h}`
  );

  // 15c. Right-click "Inspect API" (below "Inspect"): HTTP JSON + WS frames + SSE + Dock Right/Bottom/Left + Detach/Re-dock
  const ctxApi = await openAndClickPageMenuItem('Inspect API');
  const inspectMenuIdx = ctxApi.titles.indexOf('Inspect');
  const inspectApiMenuIdx = ctxApi.titles.indexOf('Inspect API');
  const placedBelowInspect = inspectMenuIdx >= 0 && inspectApiMenuIdx === inspectMenuIdx + 1;

  let apiInspTarget = null;
  let pageDimsRightDock = pageDimsBeforeDt;
  for (let i = 0; i < 25; i++) {
    await sleep(150);
    const curTargets = await fetchTargets(CDP_PORT);
    apiInspTarget = curTargets.find((t) => t.url.includes('chrome://velvy/api-inspector/'));
    pageDimsRightDock = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
    if (apiInspTarget && pageDimsRightDock.w < pageDimsBeforeDt.w - 150) break;
  }
  const rightDockedOk =
    Boolean(apiInspTarget) &&
    pageDimsRightDock.w < pageDimsBeforeDt.w - 150 &&
    pageDimsRightDock.h === pageDimsBeforeDt.h;

  const apiInspCdp = new CdpClient(apiInspTarget.webSocketDebuggerUrl);
  await apiInspCdp.connect();
  webClients.push(apiInspCdp);
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const ready = await apiInspCdp.eval(
      `document.readyState === 'complete' && Boolean(window.velvy && document.querySelector('[data-velvy-api-inspector]'))`,
      false
    );
    if (ready) break;
  }

  // Trigger static image (must be filtered out), HTTP POST JSON, WebSocket send/recv, and SSE stream
  const wsUrl = baseUrl.replace(/^http:/, 'ws:') + '/ws';
  await pageACdp.eval(`(async () => {
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = img.onerror = () => resolve();
      img.src = '/static-logo.png?t=' + Date.now();
    });
    await fetch('/api/users?role=admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hello: 'velvy' })
    });
    await new Promise((resolve) => {
      const ws = new WebSocket(${JSON.stringify(wsUrl)});
      ws.onopen = () => ws.send(JSON.stringify({ ping: 42 }));
      ws.onmessage = () => { ws.close(); resolve(); };
      setTimeout(() => { try { ws.close(); } catch {} resolve(); }, 3000);
    });
    await new Promise((resolve) => {
      const es = new EventSource('/events');
      es.addEventListener('update', () => { es.close(); resolve(); });
      setTimeout(() => { try { es.close(); } catch {} resolve(); }, 3000);
    });
  })()`);

  let apiState = null;
  for (let i = 0; i < 25; i++) {
    await sleep(150);
    apiState = await apiInspCdp.eval(`window.velvy.getApiInspectorState()`);
    const hasHttp = apiState.entries.some((e) => e.kind === 'http' && e.url.includes('/api/users') && e.state === 'complete');
    const hasWs = apiState.entries.some(
      (e) =>
        e.kind === 'websocket' &&
        e.messages.some((m) => m.direction === 'sent' && m.data.includes('42')) &&
        e.messages.some((m) => m.direction === 'received' && m.data.includes('echo:'))
    );
    const hasSse = apiState.entries.some(
      (e) =>
        e.kind === 'sse' &&
        e.messages.some((m) => m.eventName === 'update' && m.data.includes('hello-sse'))
    );
    if (hasHttp && hasWs && hasSse) break;
  }

  const httpEntry = apiState.entries.find((e) => e.kind === 'http' && e.url.includes('/api/users'));
  const wsEntry = apiState.entries.find((e) => e.kind === 'websocket' && e.url.includes('/ws'));
  const sseEntry = apiState.entries.find((e) => e.kind === 'sse' && e.url.includes('/events'));
  const staticIgnored = !apiState.entries.some((e) => e.url.includes('/static-logo.png'));
  const httpBodyRes = httpEntry
    ? await apiInspCdp.eval(`window.velvy.getApiInspectorResponseBody(${JSON.stringify(httpEntry.id)})`)
    : null;
  const httpBodyOk = Boolean(
    httpBodyRes && httpBodyRes.body.includes('"alice"') && httpBodyRes.body.includes('velvy')
  );
  const wsFramesOk = Boolean(
    wsEntry &&
      wsEntry.messages.some((m) => m.direction === 'sent' && m.data.includes('42')) &&
      wsEntry.messages.some((m) => m.direction === 'received' && m.data.includes('echo:'))
  );
  const sseEventsOk = Boolean(
    sseEntry &&
      sseEntry.state === 'complete' &&
      sseEntry.messages.some((m) => m.eventName === 'ping') &&
      sseEntry.messages.some((m) => m.eventName === 'update' && m.data.includes('hello-sse'))
  );

  // Verify 3-tab structure (Request / Response / Body|Frames|Events) & sticky active tab across item switches
  let stickyTabsOk = false;
  if (httpEntry && wsEntry && sseEntry) {
    await apiInspCdp.eval(`document.querySelector('[data-api-entry-id=${JSON.stringify(httpEntry.id)}]').click()`);
    await sleep(150);
    const httpTabLabels = await apiInspCdp.eval(
      `Array.from(document.querySelectorAll('[data-detail-tab]')).map((el) => el.getAttribute('data-detail-tab') + ':' + el.textContent.trim())`
    );
    // Switch to 'request' tab on HTTP item, then click WS item -> must stay on 'request'!
    await apiInspCdp.eval(`document.querySelector('[data-detail-tab="request"]').click()`);
    await sleep(100);
    await apiInspCdp.eval(`document.querySelector('[data-api-entry-id=${JSON.stringify(wsEntry.id)}]').click()`);
    await sleep(120);
    const activeAfterSwitch1 = await apiInspCdp.eval(
      `document.querySelector('[data-detail-tab][data-active="true"]')?.getAttribute('data-detail-tab')`
    );
    // Switch to 'response' tab on WS item, then click SSE item -> must stay on 'response'!
    await apiInspCdp.eval(`document.querySelector('[data-detail-tab="response"]').click()`);
    await sleep(100);
    await apiInspCdp.eval(`document.querySelector('[data-api-entry-id=${JSON.stringify(sseEntry.id)}]').click()`);
    await sleep(120);
    const activeAfterSwitch2 = await apiInspCdp.eval(
      `document.querySelector('[data-detail-tab][data-active="true"]')?.getAttribute('data-detail-tab')`
    );
    // Switch to 'data' tab on SSE item, then click HTTP item -> must stay on 'data' (Body)!
    await apiInspCdp.eval(`document.querySelector('[data-detail-tab="data"]').click()`);
    await sleep(100);
    await apiInspCdp.eval(`document.querySelector('[data-api-entry-id=${JSON.stringify(httpEntry.id)}]').click()`);
    await sleep(150);
    const activeAfterSwitch3 = await apiInspCdp.eval(
      `document.querySelector('[data-detail-tab][data-active="true"]')?.getAttribute('data-detail-tab')`
    );
    stickyTabsOk =
      httpTabLabels.length === 3 &&
      httpTabLabels[0].startsWith('request:Request') &&
      httpTabLabels[1] === 'response:Response' &&
      httpTabLabels[2] === 'data:Body' &&
      activeAfterSwitch1 === 'request' &&
      activeAfterSwitch2 === 'response' &&
      activeAfterSwitch3 === 'data';
  }

  // Verify internal splitter between API list & detail pane resizes smoothly via real pointer drag
  let listResizeOk = false;
  const splitterInfo = await apiInspCdp.eval(`(() => {
    const sp = document.querySelector('[data-list-splitter="true"]');
    const lp = document.querySelector('[data-api-list-pane="true"]');
    if (!sp || !lp) return null;
    const sr = sp.getBoundingClientRect();
    const lr = lp.getBoundingClientRect();
    return { sx: Math.round(sr.left + sr.width / 2), sy: Math.round(sr.top + sr.height / 2), listH: Math.round(lr.height) };
  })()`);
  if (splitterInfo) {
    await apiInspCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: splitterInfo.sx,
      y: splitterInfo.sy
    });
    await apiInspCdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: splitterInfo.sx,
      y: splitterInfo.sy,
      button: 'left',
      clickCount: 1
    });
    await apiInspCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: splitterInfo.sx,
      y: Math.max(120, splitterInfo.sy - 100),
      buttons: 1
    });
    await apiInspCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: splitterInfo.sx,
      y: Math.max(120, splitterInfo.sy - 100),
      button: 'left',
      clickCount: 1
    });
    await sleep(120);
    const listHAfter = await apiInspCdp.eval(
      `Math.round(document.querySelector('[data-api-list-pane="true"]').getBoundingClientRect().height)`
    );
    listResizeOk = listHAfter < splitterInfo.listH - 40;
  }

  // Switch dock: Bottom -> Left -> Detach -> Re-dock (preserving entries) -> Close
  await apiInspCdp.eval(`document.querySelector('[data-dock-btn="bottom"]').click()`);
  await sleep(300);
  const dimsBottom = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
  const bottomDockOk =
    dimsBottom.w === pageDimsBeforeDt.w && dimsBottom.h < pageDimsBeforeDt.h - 100;

  await apiInspCdp.eval(`document.querySelector('[data-dock-btn="left"]').click()`);
  await sleep(300);
  const dimsLeft = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
  const leftDockOk =
    dimsLeft.w < pageDimsBeforeDt.w - 150 && dimsLeft.h === pageDimsBeforeDt.h;

  await apiInspCdp.eval(`document.querySelector('[data-dock-btn="detached"]').click()`);
  let detachedTarget = null;
  let dimsDetached = dimsLeft;
  for (let i = 0; i < 20; i++) {
    await sleep(150);
    dimsDetached = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
    const curTargets = await fetchTargets(CDP_PORT);
    detachedTarget = curTargets.find(
      (t) => t.url.includes('chrome://velvy/api-inspector/') && t.id !== apiInspTarget.id
    );
    if (
      detachedTarget &&
      dimsDetached.w === pageDimsBeforeDt.w &&
      dimsDetached.h === pageDimsBeforeDt.h
    ) {
      break;
    }
  }
  const detachedOk =
    Boolean(detachedTarget) &&
    dimsDetached.w === pageDimsBeforeDt.w &&
    dimsDetached.h === pageDimsBeforeDt.h;

  let detachedPreservedOk = false;
  let redockedOk = false;
  if (detachedTarget) {
    const detCdp = new CdpClient(detachedTarget.webSocketDebuggerUrl);
    await detCdp.connect();
    webClients.push(detCdp);
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      const ready = await detCdp.eval(
        `document.readyState === 'complete' && Boolean(window.velvy && document.querySelector('[data-dock-btn="redock"]'))`,
        false
      );
      if (ready) break;
    }
    const detState = await detCdp.eval(`window.velvy.getApiInspectorState()`);
    detachedPreservedOk =
      detState.dockSide === 'detached' &&
      detState.lastDockedSide === 'left' &&
      detState.entries.length >= 3;
    // Click "Dock" (re-dock) button INSIDE the detached window!
    // Use fire-and-forget because re-docking destroys the detached window's WebContents.
    detCdp.fire('Runtime.evaluate', {
      expression: `document.querySelector('[data-dock-btn="redock"]').click()`,
      returnByValue: true
    });
    await sleep(150);
    detCdp.close();
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      const dimsRedock = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
      if (dimsRedock.w < pageDimsBeforeDt.w - 150 && dimsRedock.h === pageDimsBeforeDt.h) {
        redockedOk = true;
        break;
      }
    }
  }

  const stateAfterRedock = await apiInspCdp.eval(`window.velvy.getApiInspectorState()`);
  const redockPreservedOk =
    stateAfterRedock.dockSide === 'left' && stateAfterRedock.entries.length >= 3;

  await shell.eval(`window.velvy.closeApiInspector()`);
  await sleep(300);
  const dimsAfterApiClose = await pageACdp.eval(`({ w: window.innerWidth, h: window.innerHeight })`);
  const closedApiOk =
    dimsAfterApiClose.w === pageDimsBeforeDt.w && dimsAfterApiClose.h === pageDimsBeforeDt.h;

  record(
    '15c. Right-click "Inspect API" (below Inspect): HTTP+WS+SSE capture, static filter, Left/Bottom/Right dock & Detach/Re-dock',
    ctxApi.clicked &&
      placedBelowInspect &&
      rightDockedOk &&
      httpBodyOk &&
      wsFramesOk &&
      sseEventsOk &&
      stickyTabsOk &&
      listResizeOk &&
      staticIgnored &&
      bottomDockOk &&
      leftDockOk &&
      detachedOk &&
      detachedPreservedOk &&
      redockedOk &&
      redockPreservedOk &&
      closedApiOk,
    `menuBelow=${placedBelowInspect}, right=${rightDockedOk}, http=${httpBodyOk}, ws=${wsFramesOk}, sse=${sseEventsOk}, tabs=${stickyTabsOk}, listResize=${listResizeOk}, noStatic=${staticIgnored}, bottom=${bottomDockOk}, left=${leftDockOk}, detach=${detachedOk && detachedPreservedOk}, redock=${redockedOk && redockPreservedOk}, close=${closedApiOk}`
  );

  // 16. Clean graceful GUI shutdown (Browser.close -> chrome::AttemptExit -> ~VelvyBrowserHost)
  // Exercises the exact window-close / updater-restart teardown path while Inspect API is open!
  await shell.eval(`window.velvy.openApiInspector()`);
  await sleep(250);
  for (const c of webClients) c.close();
  shell.close();
  overlay.close();
  let exitCode = null;
  let exitSignal = null;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, sig) => {
      exitCode = code;
      exitSignal = sig;
      resolve();
    });
  });
  const verRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
  const verJson = await verRes.json();
  await new Promise((resolve, reject) => {
    let sent = false;
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    const ws = new WebSocket(verJson.webSocketDebuggerUrl);
    ws.addEventListener('open', () => {
      sent = true;
      ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      setTimeout(() => {
        try {
          ws.close();
        } catch {}
        finish();
      }, 150);
    });
    ws.addEventListener('close', () => {
      if (sent) finish();
    });
    ws.addEventListener('error', (err) => {
      // Chromium closing the socket immediately upon Browser.close is expected.
      if (sent) finish();
      else finish(err);
    });
  });
  await Promise.race([exitPromise, sleep(8000)]);
  if (child.exitCode === null && child.signalCode === null) {
    exitCode = await terminateProcess(child);
  }
  child = null;
  record(
    '16. Clean graceful AttemptExit shutdown with live Inspect API teardown (exit=0, no SIGSEGV)',
    exitCode === 0 && exitSignal === null,
    `exitCode=${exitCode}, signal=${exitSignal}`
  );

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
  if (origClipboard !== null) {
    try {
      execFileSync('pbcopy', [], { input: origClipboard });
    } catch {}
  }
  env.cleanup();
}
