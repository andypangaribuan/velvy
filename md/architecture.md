# Architecture — Velvy Browser

Velvy is a **native Chromium C++** macOS (`arm64`) browser with a React + Tailwind WebUI served on `chrome://velvy/*`. It embeds `VelvyBrowserHost` inside Chromium's `BrowserView` to cleanly separate browser chrome, untrusted web content, floating overlays, Glance previews, and the dedicated Inspect API panel into explicit native views layers.

---

## 1. Multi-Layer Native Chromium View Hierarchy

Inside Chromium's `BrowserView`, native `views::WebView` surfaces composite above regular DOM elements inside sibling views. To render Arc/Zen-style floating interfaces (Command Bar, Tab Switcher, Find-in-Page, Certificate/Permission/Auth prompts, Extensions Manager, Settings, Glance previews, and Split View / Sidebar resize drags) cleanly over live web applications without Z-order bugs, `VelvyBrowserHost` (`chromium/src/velvy/velvy_browser_host.cc`) manages a strict multi-layer hierarchy:

```mermaid
flowchart TD
    subgraph Native["Native Chromium Host (chromium/src/velvy/)"]
        VH["VelvyHooks (BrowserView & Menu Wiring)"]
        VBH["VelvyBrowserHost (Per-Window Orchestrator & Layout)"]
        WUI["VelvyWebUI & VelvyWebUIHandler (chrome://velvy/*)"]
        CS["VelvyConfigStore (~/.config/velvy/config.json + history.json)"]
        PS["VelvyPasswordStore (AES-256-GCM + macOS Keychain + Touch ID)"]
        AB["VelvyAdBlocker (EasyList/EasyPrivacy + Localhost Bypass)"]
        AI["VelvyApiInspector (CDP Fetch/XHR, WebSocket, SSE Capture)"]
        UP["VelvyUpdater (GitHub Releases + Local Update Installer)"]
        MU["VelvyMacUtils (Vibrancy, Traffic Lights, Dock Icon, Menus, Clipboard)"]
    end

    subgraph Win["macOS BrowserWidget (NSWindow + Vibrancy + Native Traffic Lights)"]
        L1["Layer 1: shell_view_ (chrome://velvy/shell.html — Arc Sidebar, Bezel Frame, Spaces, Favorites, Welcome)"]
        L2["Layer 2: Active Content WebView(s) (Single / 2-Pane Split View + Optional Docked Inspect API WebView)"]
        L3["Layer 3: overlay_view_ (chrome://velvy/overlay.html — Transparent: Command Bar, Find, Modals, Peek Sidebar, Glance Chrome, Drag Capture)"]
        L4["Layer 4: glance_view_ (Conditional Floating Native WebView inside Glance Card)"]
    end

    VH --> VBH
    VBH --> WUI
    VBH --> CS
    VBH --> PS
    VBH --> AB
    VBH --> AI
    VBH --> UP
    VBH --> MU
    VBH --> L1
    VBH --> L2
    VBH --> L3
    VBH --> L4
```

### Layer Responsibilities
- **Layer 1 (`shell_view_` → `chrome://velvy/shell.html`)**: Spans the full browser window (`{ x: 0, y: 0, width, height }`). Draws the Space-tinted Dark/Light macOS backdrop, the collapsible left sidebar, the draggable top bezel frame (when `windowBezel: true`), the Split View divider seam, and the minimal Welcome screen when no tab is open. Returns `null` before the first `BrowserSnapshot` arrives so Light Mode never flashes dark on startup.
- **Layer 2 (Active Content `views::WebView`s & Docked Inspect API)**: Native Chromium `TabStripModel` tabs rendered inside the Space-tinted window bezel with rounded corners (`windowBezel: true`, default) or edge-to-edge (`windowBezel: false`), keeping a standard `#ffffff` default HTML canvas. Supports single-pane view, 2-pane horizontal Split View (`activeTabId` Left + `splitRightTabId` Right), and an optional docked **Inspect API** panel (`chrome://velvy/api-inspector.html`, dockable Right / Bottom / Left or detached into its own window). Inactive tabs with `keepAlive: true` remain mounted so `code-server` WebSockets and `sftpgo` uploads never disconnect; idle tabs can sleep to reclaim RAM.
- **Layer 3 (`overlay_view_` → `chrome://velvy/overlay.html`)**: Transparent background, shown on demand above Layer 2. Renders floating modals (Command Bar, Tab Switcher, Find Bar, Settings, Extensions, History, Site Info, Permission/TLS/Basic Auth/Password prompts), Hover-to-Peek Sidebar (overlaying the page without resizing web content), Glance card chrome, and an invisible pointer-capture plane during sidebar/split resize drags so fast pointer motion over `code-server` never drops events.
- **Layer 4 (`glance_view_`, conditional)**: When Glance link preview is active (and no blocking overlay modal sits above it), `VelvyBrowserHost` positions a floating native `views::WebView` pixel-aligned inside the Glance card chrome rendered by `overlay_view_` (shared geometry math in [`src/shared/layout.ts`](../src/shared/layout.ts)).

---

## 2. Geometry & Inset Math

Defined in [`src/shared/layout.ts`](../src/shared/layout.ts) and applied natively in `VelvyBrowserHost::LayoutBrowserView()` via `getWindowFrameInsets(windowBezel, windowOuterCornerRadius, windowBezelWidth)`:
- **With Bezel (`windowBezel: true`, default)**: Uniform bezel on all four sides (`windowBezelWidth`, `2px`–`10px`, default `6px` — top window drag bar, left gutter, right edge, bottom edge) and an Apple HIG concentric inner corner radius (`computeConcentricRadius(outerCornerRadius, width)` = `10px` at default `6px` on macOS 26+ `16px` windows, `6px` on macOS 13–15 `12px` windows) framed with a `0.5px` Retina hairline rim (automatically reset to `0` during HTML5 fullscreen).
- **Bezel-less (`windowBezel: false`)**: `0px` top/right/bottom/left insets and `0px` corner radius for an edge-to-edge web viewport, with the sidebar resize handle flush on the sidebar's right edge.
- **`SPLIT_GAP = 4px`** seam between Left and Right panes in Split View (clamped `splitRatio` between `0.2` and `0.8`).

When the sidebar is **expanded** (or peeking), macOS traffic lights (`SetTrafficLightsVisible(true)`) live inside the top-left of the sidebar (`pl-[76px]`). When the sidebar is **collapsed**, `SetTrafficLightsVisible(false)` hides the red/yellow/green traffic lights completely while preserving the full-width top drag bezel in With Bezel mode.

---

## 3. WebUI Bridge, IPC & Security Boundaries

| Surface | Origin / Runtime | Privilege Level | Storage / Session |
| :--- | :--- | :--- | :--- |
| Native Host (`chromium/src/velvy/`) | Chromium Browser Process (C++ / Obj-C++) | Full OS & Chromium Browser APIs | Manages Profiles, Keychain, Config |
| `shell_view_` (`src/renderer/shell/`) | `chrome://velvy/shell.html` | Trusted WebUI (`chrome.send("velvyInvoke")`) | Native WebUI DataSource |
| `overlay_view_` (`src/renderer/overlay/`) | `chrome://velvy/overlay.html` | Trusted WebUI (`chrome.send("velvyInvoke")`) | Native WebUI DataSource |
| `api_inspector_view_` (`src/renderer/api-inspector/`) | `chrome://velvy/api-inspector.html` | Trusted WebUI (`chrome.send("velvyInvoke")`) | Native WebUI DataSource |
| Web Content Tabs & Glance | Untrusted Web Origins (`https://`, `http://`, etc.) | Standard Chromium Renderer Sandbox (**zero** `window.velvy`) | Per-Space Chromium Profile / OTR Private Profile |

Key security invariants enforced across the codebase:
- **Zero Bridge Exposure to Web Content**: Web content tabs and Glance run in standard sandboxed Chromium renderers with zero access to `chrome.send` or `window.velvy`. Only `chrome://velvy/*` WebUI hosts receive `VelvyWebUIHandler`.
- **Single Typed Contract (`VelvyApi`)**: Every UI action flows through [`src/shared/velvy-api.ts`](../src/shared/velvy-api.ts), [`src/shared/ipc.ts`](../src/shared/ipc.ts), [`chromium/bridge/velvy-chromium-bridge.ts`](../chromium/bridge/velvy-chromium-bridge.ts), and `VelvyBrowserHost::HandleInvoke()`. Verified 100% wired via `npm run check:bridge`.
- **Strict Production UI CSP**: [`chromium/vite.chromium-ui.config.mts`](../chromium/vite.chromium-ui.config.mts) injects a strict Content-Security-Policy (`default-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none'; form-action 'none'`) into `shell.html`, `overlay.html`, and `api-inspector.html`.
- **Web-Initiated Navigation Isolation**: `isAllowedWebOriginTarget(targetUrl, openerUrl)` in [`src/shared/url.ts`](../src/shared/url.ts) and native URL checks prevent `http:`/`https:` pages from navigating tabs or Glance to `file://`, `chrome://`, `javascript:`, or unauthorized `chrome-extension://` targets.
- **Isolated-World Page Scripts**: Native C++ injects password detection/capture/autofill, the closed Shadow DOM visual element picker (zero `innerHTML` / zero `style.cssText` for strict CSP + Trusted Types compatibility), and the non-interactive link hover preview pill into isolated V8 worlds — never leaking secrets or DOM helpers into the page's main world.
- **Ephemeral Private Windows (`⌘⇧N`)**: Backed by Chromium Off-The-Record (OTR) profiles that discard cookies/cache on close and never write to `history.json`, `recentUrls`, `sessionRestore`, or `windowBounds`.
- **Safe Teardown**: `VelvyBrowserHost` guards destruction with `is_destroying_` and null-widget checks (`IsWindowFullscreen()`) so `LayoutBrowserView()`, `CloseApiInspector()`, `CloseGlance()`, and `ScheduleSnapshotBroadcast()` never dereference detached `views::Widget` instances during `chrome::AttemptExit()` or Local Update restarts.

---

## 4. State Synchronization Model

Velvy uses a **unidirectional snapshot model**:
1. Renderers (`shell`, `overlay`, `api-inspector`) call typed methods on `window.velvy.*` ([`chromium/bridge/velvy-chromium-bridge.ts`](../chromium/bridge/velvy-chromium-bridge.ts) → `chrome.send("velvyInvoke", [reqId, channel, args])`).
2. `VelvyBrowserHost` mutates authoritative state in C++, persists config atomically via `VelvyConfigStore` (`0o600`), updates `LayoutBrowserView()`, and schedules a coalesced `velvy:snapshot-updated` broadcast (`BrowserSnapshot`).
3. Renderers subscribe via `useSnapshot()` ([`src/renderer/shared/useSnapshot.ts`](../src/renderer/shared/useSnapshot.ts)), which applies `document.documentElement.dataset.theme` synchronously and protects live broadcasts from being overwritten by a slower initial `getSnapshot()`.

---

## 5. Module Directory Breakdown

### Native Chromium Host (`chromium/src/velvy/`)
- `velvy_hooks.h/.cc` — Minimal patch integration hooks connecting upstream Chromium's `BrowserView`, `Browser`, `ChromeWebUIControllerFactory`, `RenderViewContextMenu`, `PermissionRequestManager`, and macOS menu/accelerator paths into Velvy.
- `velvy_browser_host.h/.cc` — Per-window orchestrator managing Spaces, Tabs, Split View, Glance, Hover-to-Peek Sidebar, Shortcut Routing & IDE Mode, Context Menus, Find, Zoom, Auto-Sleep, Extensions, Bookmarks, History, Site Permissions, TLS Pinning, Basic Auth, Element Picker, Link Preview, Downloads, Search Suggestions, and Snapshots.
- `velvy_webui.h/.cc` & `velvy_webui_handler.h/.cc` — Registers `chrome://velvy/*` (`shell.html`, `overlay.html`, `api-inspector.html`), serves live disk UI when `VELVY_UI_DIR` is set (fast dev mode) or bundled `Velvy.app/Contents/Resources/velvy-ui/`, and routes `velvyInvoke` calls + `velvy:snapshot-updated` / `velvy:api-inspector-event` broadcasts.
- `velvy_api_inspector.h/.cc` — Per-tab CDP (`content::DevToolsAgentHost`) network observer capturing HTTP Fetch/XHR, bidirectional WebSocket frames, and Server-Sent Events (SSE) for the docked/detached **Inspect API** panel.
- `velvy_config_store.h/.cc` — Singleton managing atomic `0o600` `~/.config/velvy/config.json` and `~/.config/velvy/history.json`, schema migration, and defaults.
- `velvy_password_store.h/.cc` — Lazy macOS Keychain + Touch ID (`LocalAuthentication`) AES-256-GCM encrypted local password vault (`passwords.enc.json`) and Basic Auth credentials (`credentials.enc.json`), with Chromium's built-in password manager disabled (`credentials_enable_service=false`).
- `velvy_ad_blocker.h/.cc` — Native EasyList + EasyPrivacy network & cosmetic CSS blocker with local cache and automatic localhost/LAN/internal bypass.
- `velvy_updater.h/.cc` — GitHub Releases (`latest.json`) and **Local Update** (`.zip`, `.dmg`, `.app`) updater with SHA-256 verification, `Info.plist` bundle validation, and atomic app replacement + relaunch.
- `velvy_mac_utils.h/.mm` — Objective-C++ macOS utilities: `NSWindow` vibrancy & appearance, traffic lights, live Dock icon switching, native context menus, Touch ID (`LAContext`), `proc_pid_rusage` tab RAM footprint, concealed pasteboard copy (`org.nspasteboard.ConcealedType`), native file dialogs, and self-update helper spawning.

### Shared Contract & UI (`src/` + `chromium/bridge/`)
- `src/shared/types.ts` — Shared config, snapshot, tab, overlay, permission, ad-blocker, password, API Inspector, theme, and app-icon types.
- `src/shared/velvy-api.ts` & `src/shared/ipc.ts` — Typed `VelvyApi` interface and all `IPC.*` channel constants.
- `src/shared/layout.ts` — Shared Window Bezel insets (`getWindowFrameInsets`) and Glance frame geometry (`computeGlanceFrame`).
- `src/shared/shortcuts.ts` — Default shortcut definitions, macOS Option-safe `code`-first key matching, and display formatting.
- `src/shared/tab-order.ts` — Closest-awake-tab fallback algorithm (`findClosestOpenedTabId`).
- `src/shared/url.ts` & `src/shared/dns.ts` — URL normalization, `isAllowedWebOriginTarget()`, search templates, `isInternalOrLocalHostname()`, Space Auto-Routing matcher, and DoH presets/validation.
- `chromium/bridge/velvy-chromium-bridge.ts` — Implements `window.velvy` (`VelvyApi`) over Chromium's `chrome.send("velvyInvoke")` and native push callbacks.
- `src/renderer/shell/`, `src/renderer/overlay/`, `src/renderer/api-inspector/` — React 19 + Tailwind CSS v4 UI views.
