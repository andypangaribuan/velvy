# Architecture — Velvy Browser

Velvy is structured around modern Electron's multi-view compositor (`BaseWindow` + `WebContentsView`), strictly separating browser chrome, untrusted web content, floating overlays, and Glance link previews into explicit layers.

---

## 1. Multi-Layer `BaseWindow` View Hierarchy

In Chromium/Electron, native `WebContentsView` surfaces render in OS compositor layers above regular DOM elements inside a background view. To allow Arc/Zen-style floating interfaces (Command Bar, Tab Switcher, Find-in-Page, Certificate/Permission/Auth prompts, Extensions Manager, Settings, Glance previews, and Split View resize drags) to appear cleanly over live web applications without Z-order bugs, Velvy uses a 3+1 layer hierarchy managed by [`src/main/layout-manager.ts`](../src/main/layout-manager.ts):

```mermaid
flowchart TD
    subgraph Main["Main Process (src/main/)"]
        BC["BrowserController"]
        LM["LayoutManager"]
        CS["ConfigStore (~/.config/velvy/config.json)"]
        EM["ExtensionManager"]
        CM["CertAndAuthManager"]
        DM["DownloadManager"]
        AB["AdBlockerManager (@ghostery/adblocker)"]
        PS["PasswordStore + Autofill (world 991)"]
        EP["ElementPicker (world 992)"]
        SM["ShortcutManager (before-input-event)"]
        AI["AppIcon (macOS Dock switcher)"]
    end

    subgraph Win["macOS BaseWindow (hiddenInset + under-window vibrancy + #00000000)"]
        L1["Layer 1: shellView (Arc Sidebar, Spaces, Favorites, Downloads, Welcome)"]
        L2["Layer 2: Active Content WebContentsView(s) (Bezel-less Single or Split View)"]
        L3["Layer 3: overlayView (Transparent #00000000: Command Bar, Find, Modals, Glance Chrome, Drag Capture)"]
        L4["Layer 4: glanceView (Conditional Floating Native WebContentsView inside Glance Card)"]
    end

    BC --> LM
    BC --> CS
    BC --> EM
    BC --> CM
    BC --> DM
    BC --> AB
    BC --> PS
    BC --> EP
    BC --> SM
    BC --> AI
    LM --> L1
    LM --> L2
    LM --> L3
    LM --> L4
```

### Layer Responsibilities
- **Layer 1 (`shellView`)**: Always spans `{ x: 0, y: 0, width, height }`. Draws the Space-tinted Dark/Light macOS backdrop, the collapsible left sidebar (no top bar or border bezel), the Split View divider seam, and the minimal Welcome screen when no tab is open. Returns `null` before the first `BrowserSnapshot` arrives so Light Mode never flashes dark on startup.
- **Layer 2 (Content `WebContentsView`s)**: One `WebContentsView` per mounted tab rendered completely bezel-less (`FRAME_PADDING = 0`, `setBorderRadius(0)`), keeping a standard `#ffffff` default HTML canvas. Only the active tab — or left + right tabs in Split View — is set visible (`setVisible(true)`). Inactive tabs with `keepAlive: true` remain mounted and hidden so `code-server` WebSockets and `sftpgo` uploads never disconnect; idle Today tabs can sleep (`sleepTab`) to destroy their view and reclaim RAM.
- **Layer 3 (`overlayView`)**: Transparent background (`#00000000`), hidden by default (`setVisible(false)`). When an overlay modal opens, Glance is active, or a resize drag starts (`draggingResize: 'sidebar' | 'split'`), `LayoutManager` re-attaches `overlayView` above Layer 2, shows it across the window, and focuses it. During sidebar/split dragging, `overlayView` acts as an invisible pointer-capture plane so moving the mouse fast across `code-server` never drops `mousemove`/`mouseup` events.
- **Layer 4 (`glanceView`, conditional)**: When Glance link preview is active (and no blocking overlay modal sits above it), `LayoutManager` mounts a floating native `WebContentsView` pixel-aligned inside the Glance card chrome rendered by `overlayView` (dimensions computed identically in Main and Renderer via [`src/shared/layout.ts`](../src/shared/layout.ts)).

---

## 2. Geometry & Inset Math

Defined in [`src/main/layout-manager.ts`](../src/main/layout-manager.ts) and [`src/shared/layout.ts`](../src/shared/layout.ts):
- `FRAME_PADDING = 0` px — completely bezel-less edge-to-edge web viewport on top, right, bottom (and left when sidebar is collapsed).
- `SIDEBAR_HANDLE_GAP = 0` px — sidebar resize handle sits flush on the sidebar's right edge with zero bezel gap.
- `SPLIT_GAP = 4` px seam between Left and Right panes in Split View (clamped `splitRatio` between `0.2` and `0.8`).

When the sidebar is **expanded** (or peeking), macOS traffic lights (`setWindowButtonVisibility(true)`) live inside the top-left of the sidebar (`pl-[76px]`), while web content spans edge-to-edge (`y = 0`). When the sidebar is **collapsed**, `LayoutManager` calls `win.setWindowButtonVisibility(false)` to hide the red/yellow/green traffic lights completely and expands web content to `{ x: 0, y: 0, width, height }`.

---

## 3. Process, IPC & Security Boundaries

| Process / Surface | Preload Script | `sandbox` | `contextIsolation` | `nodeIntegration` | Session Partition |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Main Process (`src/main/`) | N/A | N/A | N/A | Full Node | Manages all sessions |
| `shellView` (`src/renderer/shell/`) | `out/preload/ui.js` | `true` | `true` | `false` | `session.defaultSession` |
| `overlayView` (`src/renderer/overlay/`) | `out/preload/ui.js` | `true` | `true` | `false` | `session.defaultSession` |
| Web Content Tabs & Glance | **None** | `true` | `true` | `false` | `persist:space-<id>` (or `persist:velvy-shared`) |

Key security invariants enforced across the codebase:
- **Zero Node/IPC Exposure to Web Content**: Untrusted or internal web apps in Layer 2/4 have zero preload scripts and zero access to `window.velvy`. `<webview>` attachment is blocked globally via `will-attach-webview`.
- **Main-Frame-Only Trusted UI IPC**: Every `ipcMain.handle` in [`src/main/ipc-handlers.ts`](../src/main/ipc-handlers.ts) enforces `controller.isTrustedUiWebContents(event.sender) && event.senderFrame === event.sender.mainFrame`.
- **Production UI CSP & Loopback Dev Gating**: [`electron.vite.config.ts`](../electron.vite.config.ts) injects a strict Content-Security-Policy (`default-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none'; form-action 'none'`) into production `shell` and `overlay` HTML. `BrowserController.getTrustedDevServerUrl()` ignores `ELECTRON_RENDERER_URL` whenever `app.isPackaged` is `true` and restricts dev origins to loopback `http://localhost` / `http://127.0.0.1`.
- **Web-Initiated Navigation Isolation**: `isAllowedWebOriginTarget(targetUrl, openerUrl)` in [`src/shared/url.ts`](../src/shared/url.ts) gates every web-initiated `setWindowOpenHandler`, page/Glance context menu action, and nested child popup (`did-create-window`) so `http:`/`https:` pages cannot navigate tabs/Glance to `file://`, `chrome-extension://`, `chrome://`, `javascript:`, or `data:`. Cross-extension isolation compares exact 32-char `.host` IDs (since WHATWG `URL.origin` is `"null"` for `chrome-extension:`).
- **Isolated-World Page Scripts**: Main Process executes password detection/capture/autofill in V8 isolated world **`991`** (re-verifying `window.location.host` and `https:` inside the world to block TOCTOU credential leaks) and the Shadow DOM element picker in isolated world **`992`**.
- **WebContents Teardown & Focus Integrity**: `BrowserController` caches `webContentsId` and uses a `WeakMap<WebContents, string>` (`wcToTabIdWeak`) so destroyed `WebContents` never crash reading `wc.id` (deleting from BOTH maps on `sleepTab`, `closeTab`, stale-view replacement, and `destroyed`). `focusActiveContent()` respects detached DevTools / OAuth popups via `BaseWindow.getFocusedWindow()`, and background tab close/sleep never dismisses an active Find Bar.
- **Clean Chrome User-Agent**: `BrowserController.prepareSpaceSession()` strips `Electron/<ver>` and `Velvy/<ver>` tokens so Chrome Web Store and OAuth/SSO providers treat Velvy identically to Google Chrome.

---

## 4. State Synchronization Model

Velvy uses a **unidirectional snapshot model**:
1. Renderers (`shell` and `overlay`) invoke typed IPC commands ([`src/shared/ipc.ts`](../src/shared/ipc.ts) via `window.velvy.*`).
2. `BrowserController` mutates authoritative state in Main Process, persists config atomically via `ConfigStore` (`0o600`), updates `LayoutManager`, and schedules a coalesced (16ms) `SNAPSHOT_UPDATED` broadcast (`BrowserSnapshot`).
3. Both `shellView` and `overlayView` subscribe via `useSnapshot()` ([`src/renderer/shared/useSnapshot.ts`](../src/renderer/shared/useSnapshot.ts)), which applies `document.documentElement.dataset.theme` synchronously and protects live broadcasts from being overwritten by a slower initial `getSnapshot()`.

---

## 5. Module Directory Breakdown

### Main Process (`src/main/`)
- `index.ts` — App bootstrap, single-instance lock, macOS `open-url` / `second-instance`, minimal macOS menu, `will-attach-webview`, `certificate-error` & `login` event routing.
- `browser-controller.ts` — Core orchestrator for Spaces, Tabs, Split View, Glance, Popups, Context Menus, Find, Zoom, Auto-Sleep, Session Restore, and Snapshots.
- `layout-manager.ts` — 3+1 layer `BaseWindow` geometry, Z-order, HTML fullscreen, and traffic-light visibility manager.
- `config-store.ts` — Atomic `0o600` `~/.config/velvy/config.json` persistence, schema validation/migration, and encrypted HTTP Basic Auth helper (`credentials.enc.json`).
- `extension-manager.ts` — `ElectronChromeExtensions` + `electron-chrome-web-store` lifecycle across Space sessions, cross-Space mirroring, and upstream `BaseWindow` listener-leak guard.
- `shortcut-manager.ts` — `before-input-event` keyboard router with per-tab IDE Shortcut Passthrough Mode and shortcut-recorder bypass.
- `cert-manager.ts` — Self-signed TLS SHA-256 fingerprint allowlist, HTTP Basic Auth async prompt queue, and per-host site/PNA/external-protocol permission manager.
- `download-manager.ts` — Per-session `will-download` tracker with filename/BiDi/dotfile sanitization, bounded history, and Finder/Open integration.
- `ad-blocker.ts` — Built-in `@ghostery/adblocker` network & cosmetic CSS blocker with local binary cache, automatic localhost/LAN bypass, and clean `onBeforeRequest(null)` extension handoff.
- `password-store.ts` & `password-autofill.ts` — Lazy macOS Keychain (`safeStorage` async API) encrypted local password vault (`passwords.enc.json`) and isolated-world (`991`) TOCTOU-guarded autofill/capture scripts.
- `element-picker.ts` — Isolated-world (`992`) Shadow DOM visual element picker and CSS selector sanitizer for persistent page modifications.
- `app-icon.ts` — Live macOS Dock icon switcher (`warm-sunset`, `velvet-ribbon`, `luminous-glass`).
- `tech-stack-checker.ts` — Live runtime/dependency version inventory and optional npm update check.
- `ipc-handlers.ts` — Main-frame-verified IPC channel wiring between `ui-preload.ts` and `BrowserController`.

### Shared (`src/shared/`)
- `types.ts` — Shared config, snapshot, tab, overlay, permission, ad-blocker, password, theme, and app-icon types.
- `ipc.ts` — Typed IPC channel constants shared between Main and Preload.
- `layout.ts` — Shared Glance frame geometry (`computeGlanceFrame`) used identically by Main and Overlay.
- `shortcuts.ts` — Default shortcut definitions, macOS Option-safe `code`-first key matching, and display formatting.
- `tab-order.ts` — Closest-opened-page tab fallback algorithm (`findClosestOpenedTabId`).
- `url.ts` — URL normalization, `isAllowedWebOriginTarget()`, search engine templates, `isInternalOrLocalHostname()`, `normalizeBlockerHost()`, Space Auto-Routing matcher, and Chrome Extension ID extractor.
