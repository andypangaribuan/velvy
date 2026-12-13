# AGENTS.md — Velvy Browser

> **IMPORTANT FOR AI AGENTS:** Before making architectural changes or implementing new features in this repository, read all categorized documentation files located in the `./md/` directory:
> - [`./md/chromium-sync.md`](./md/chromium-sync.md) — **MANDATORY Dual-Host Sync Ledger** (tracks every `electron/` backend change that must be ported into `chromium/` before building the Chromium release).
> - [`./md/architecture.md`](./md/architecture.md) — 3+1 layer `BaseWindow` + `WebContentsView` architecture, Shared UI + Dual Host (`electron/` + `chromium/`), layout/Z-order, IPC, security isolation, isolated worlds.
> - [`./md/technology.md`](./md/technology.md) — Technology stack, exact versions, Electron 45 API notes, standalone packaging.
> - [`./md/design.md`](./md/design.md) — Arc/Zen-inspired macOS UI/UX, Dark/Light/System themes, selectable App Icons, minimal Home screen, Glance, Split View, shortcuts.
> - [`./md/extensions.md`](./md/extensions.md) — Chrome Extension support (`electron-chrome-extensions`, `electron-chrome-web-store`, `<browser-action-list>`, Ad Blocker handoff).
> - [`./md/internal-apps.md`](./md/internal-apps.md) — `code-server` IDE Mode, `sftpgo` downloads, TLS pinning, Basic Auth, Ad Blocker, Local Password Vault, Space Routing, PNA/permissions, `config.json`.
> - [`./md/development.md`](./md/development.md) — Commands, TypeScript 7 / Vite 8 build setup, macOS Apple Silicon `.app` packaging, verification & E2E testing runbook.

---

## Dual-Host Architecture & Sync Policy (MANDATORY)

Velvy uses a **Shared UI + Dual Host** architecture so you can iterate fast in Electron (~100ms Vite HMR) while releasing a native **Chromium-compiled** macOS `arm64` browser (giving 100% reliable Google Sign-In, native Chrome Web Store, and Widevine DRM):

1. **Single Shared UI (`src/shared/` + `src/renderer/`) — NEVER Duplicate UI:**
   - All React + Tailwind UI (`src/renderer/`) talks to the browser engine strictly via `window.velvy` (`VelvyApi` in `src/shared/velvy-api.ts`) and **never** imports from `electron/` or `chromium/`.
   - Any UI-only change in `src/renderer/` automatically applies to **both** Electron and Chromium with zero syncing needed.
2. **Electron Host (`electron/`) — Fast Daily Development:**
   - All Electron Main Process (`electron/main/`), preload (`electron/preload/ui-preload.ts`), Vite (`electron/electron.vite.config.ts`), and `electron-builder` (`electron/electron-builder.yml`) configs live under `electron/`.
   - `./.taskfile run` (and `npm run dev`) runs the fast Electron dev environment.
3. **Chromium Host (`chromium/`) — Production Release Build:**
   - Hosts the Chromium WebUI bridge (`chromium/bridge/velvy-chromium-bridge.ts`), C++ host integration (`chromium/src/velvy/`), ordered Chromium patches (`chromium/patches/`), Apple Silicon `args.gn`, fetch/build/parity scripts (`chromium/scripts/`), and the automated Chromium regression test suite (`chromium/tests/`).
   - The large upstream Chromium git checkout lives **outside** this repo at `~/ark/velvy-chromium` (`VELVY_CHROMIUM_ROOT`), using `~/depot_tools`.
4. **Mandatory Sync Logging Rule (NEVER Skip):**
   - Whenever you implement or modify **any backend/engine behavior, `config.json` field, or `VelvyApi` / `IPC` channel** inside `electron/` or `src/shared/`:
     1. If `src/shared/velvy-api.ts` or `src/shared/ipc.ts` changed, update **both** `electron/preload/ui-preload.ts` and `chromium/bridge/velvy-chromium-bridge.ts` in the same task so `npm run chromium:status` passes with 100% bridge parity.
     2. Append a concise, dated `- [ ]` entry under **Section 3 (Incremental Electron Change Log)** in [`./md/chromium-sync.md`](./md/chromium-sync.md) describing the exact files and backend behavior added/changed.
   - Whenever the user asks to **sync all progress from `electron/` into `chromium/`**:
     1. Read [`./md/chromium-sync.md`](./md/chromium-sync.md) completely (both Section 2 and Section 3).
     2. Port every unchecked `- [ ]` item faithfully into `chromium/src/velvy/`, `chromium/bridge/`, and `chromium/patches/` (missing zero items), and add/update assertions in `chromium/tests/` for any new backend or UI behaviors.
     3. Flip each completed item in `md/chromium-sync.md` from `- [ ]` to `- [x]`, and verify `npm run typecheck && npm run build && npm run build:ui:chromium && npm run chromium:status` (plus `npm run chromium:test` after compiling `Velvy.app`).

---

## Project Summary

**Velvy** is a personal, local-first, Chromium-based, Arc/Zen-inspired **macOS Apple Silicon (`arm64`)** desktop browser built for daily work with internal self-hosted web applications (`code-server`, `sftpgo`, Grafana, Portainer, Proxmox, etc.) alongside regular web browsing, with full Chrome Extension support, a built-in `@ghostery/adblocker`, and a local macOS Keychain-encrypted password vault.

- **Target OS**: macOS Apple Silicon (`arm64`) only.
- **Bundle Identity**: `appId: studio.supervise.velvy`, `productName: Velvy`.
- **Distribution**: Self-contained `/Applications/Velvy.app` — **no Node.js required on macOS at runtime** (Electron bundles Chromium + V8 + Node internally).
- **User Data**: `~/.config/velvy/config.json`, `history.json`, `passwords.enc.json`, `credentials.enc.json`, `adblocker-engine-*.bin`, `adblocker-meta-*.json`, and `extensions/` (all private files `0o600` with atomic writes).
- **Tech Stack Check**: Run `./tech-stack.sh` (or `npm run tech`) to inspect exact live versions of every component.

---

## Quick Command Reference

```bash
# Inspect exact live versions of Electron, Chromium, V8, React, Tailwind, Vite, TS, etc.
./tech-stack.sh

# Run Velvy in fast Electron development mode with Vite HMR
npm run dev

# Typecheck (TypeScript 7), Electron build & Chromium WebUI bundle build
npm run typecheck
npm run build
npm run build:ui:chromium
npm run chromium:status

# Package standalone macOS Apple Silicon Velvy.app (Electron fallback)
npm run package:dir   # -> release/mac-arm64/Velvy.app
npm run package:mac   # -> release/mac-arm64/Velvy.app + release/Velvy-<ver>-arm64.dmg

# Chromium host release build & automated regression test gate
npm run chromium:fetch
./.taskfile build      # sync guard -> chromium:build -> chromium:test -> .github-release/
npm run chromium:test  # run isolated Chromium regression tests against release/mac-arm64/Velvy.app
```

---

## Repository Map

```text
velvy/
├── AGENTS.md                   # Always-on project rule & entry point for AI agents
├── README.md                   # User overview & quick start
├── .taskfile                   # Personal task runner (check / run / test-chromium / build / build-electron)
├── tech-stack.sh               # Executable script showing all technologies & exact versions
├── .agents/skills/             # Portable Antigravity workspace skills (verification, themes/icons)
├── md/                         # Categorized project documentation (READ THESE FIRST!)
│   ├── chromium-sync.md        # Dual-host Electron -> Chromium backend sync ledger (MANDATORY)
│   ├── architecture.md
│   ├── design.md
│   ├── development.md
│   ├── extensions.md
│   ├── internal-apps.md
│   └── technology.md
├── tsconfig.json               # TypeScript 7 strict config (no baseUrl; relative paths)
├── resources/
│   ├── icon.icns               # Default native macOS Retina app icon (Warm Sunset)
│   └── icons/*.png             # 512px Dock icon PNGs (warm-sunset, velvet-ribbon, luminous-glass)
├── src/                        # SINGLE SHARED UI & CONTRACT (never duplicated!)
│   ├── shared/                 # VelvyApi contract, types, IPC channels, layout math, shortcuts, URL/DNS
│   └── renderer/
│       ├── shared/             # Tailwind v4 Dark/Light styles, 160px icons/*.png, env.d.ts, useSnapshot
│       ├── shell/              # Layer 1: Arc sidebar, Spaces, Favorites, Pinned, Downloads, Welcome
│       └── overlay/            # Layer 3: Command Bar, Find, Tab Switcher, Glance chrome, Extensions,
│                               #          Security/Permission/Password modals, Workspace modals, Settings
├── electron/                   # ELECTRON HOST (fast daily dev + HMR + Electron fallback packaging)
│   ├── electron.vite.config.ts # Main / Preload / Renderer Vite 8 build + production CSP plugin
│   ├── electron-builder.yml    # macOS arm64 standalone packaging & asarUnpack rules
│   ├── main/                   # Electron Main Process managers & BrowserController
│   └── preload/ui-preload.ts   # Sandboxed contextBridge implementing VelvyApi + <browser-action-list>
└── chromium/                   # CHROMIUM HOST (direct Chromium arm64 fork for Google Sign-In & full parity)
    ├── CHROMIUM_VERSION        # Pinned upstream Chromium release tag
    ├── args.gn                 # Apple Silicon arm64 GN build flags
    ├── vite.chromium-ui.config.mts # Builds shared src/renderer + Chromium bridge -> out/chromium-ui/
    ├── bridge/                 # velvy-chromium-bridge.ts implementing VelvyApi via chrome.send
    ├── src/velvy/              # Native Chromium C++ WebUI handler & browser host integration
    ├── patches/                # Ordered patch queue applied on upstream Chromium src
    ├── scripts/                # env.sh, fetch-chromium.sh, build-chromium.sh, check-sync-status.mjs
    └── tests/                  # Automated isolated Chromium E2E & regression test suite (npm run chromium:test)
```

---

## Product & UX Decisions (Preserve User Preferences)

1. **Minimalist Home Screen (`WelcomeCanvas.tsx`)** — Keep the empty-tab Home screen clean and minimal: only `Velvy / <Space>`, the Command Bar button, and the Space Favorites section. Do **not** re-add the top space icon box, subtitle/session pill, bottom action pills (`Chrome Extensions` / `Edit config.json` / `Shortcuts & IDE Mode`), or bottom engine footer.
2. **Clean First Install** — Default `space-work` and `space-personal` start with empty `favorites: []`, `pinned: []`, and `bookmarks: []` (do **not** pre-pin Chrome Web Store or any starter URLs).
3. **Defaults** — Default theme is `'dark'` (`theme: 'dark' | 'light' | 'system'`); default app icon is `'warm-sunset'` (selectable among `warm-sunset`, `velvet-ribbon`, `luminous-glass`); default window frame is **With Bezel** (`windowBezel: true`, `windowBezelWidth: 6` adjustable `2px`–`10px` via slider, toggleable with **Bezel-less** `windowBezel: false`); default web page scrollbars are shown (`showScrollbars: true`, toggleable live between **Show** and **Hide** in **Settings → General**); default download folder uses `~/Downloads` (`downloadDir: ''`, `askWhereToSave: false`); optional Command Bar search suggestions default on (`searchSuggestionsEnabled: true`, strictly Main-Process `net.fetch` and skipped for URLs/local hosts/Private windows); Secure DNS (DoH) defaults to OS automatic upgrade (`secureDns: { mode: 'automatic', provider: 'cloudflare', customTemplates: '' }`) and is configurable live in **Settings → Privacy & Security** via `app.configureHostResolver`.
4. **Sidebar Shortcut & Full IDE Mode Passthrough** — `Cmd+.` (and `Cmd+Opt+.`) toggles sidebar collapse/expand in Normal Mode and Shell/Overlay. Whenever the active focused tab has IDE Mode (`appMode: true`) enabled and no Velvy overlay/Glance is open, **all keyboard shortcuts except `Cmd+Q` (Quit Velvy)** pass straight through to the IDE page (including `Ctrl+Tab`, `Cmd+W/T/F/./H/M/N/,`, and `Cmd+Opt+*`), even right after clicking Sidebar controls (focus returns to the IDE tab automatically); disabling `>_ IDE` or switching to a non-IDE tab restores Velvy shortcuts.
5. **Tab Closing Order (`src/shared/tab-order.ts`)** — Closing an active tab focuses the closest **awake** tab in sidebar order (Favorites → Pinned → Today); ties always go to the tab above.

---

## Core Architectural & Security Invariants (Do Not Break)

1. **Modern `BaseWindow` + `WebContentsView` Only** — Never use legacy `<webview>`, `BrowserView`, or `<iframe>` for web tabs (`will-attach-webview` is blocked globally). Content views run with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, and **zero preload scripts**.
2. **3+1 Layer Z-Order (`LayoutManager`)** — Layer 1 (`shellView`) renders the sidebar and window frame (including the draggable top bezel when `windowBezel: true`); Layer 2 renders active tab `WebContentsView`(s) using shared `getWindowFrameInsets(windowBezel, windowOuterCornerRadius, windowBezelWidth)` from `src/shared/layout.ts` (default uniform `6px` bezel on all four sides, adjustable `2px`–`10px`, with Apple concentric inner corner radius `outerRadius - bezelWidth` = `10px` at default `6px` on macOS 26+ / `6px` on macOS ≤15 — or `0px` / `setBorderRadius(0)` in Bezel-less mode and HTML5 fullscreen); Layer 3 (`overlayView`, transparent `#00000000`) renders floating modals, Command Bar, Find, Glance chrome, and resize pointer-capture *above* web views; Layer 4 (`glanceView`, conditional) mounts the live Glance web view aligned inside the Glance card when no blocking modal is above it. Never render modals inside `shellView`.
3. **Dark & Light Theme Rendering Rules** —
   - `BaseWindow` uses `backgroundColor: '#00000000'` with `vibrancy: 'under-window'` (never set an opaque `win.setBackgroundColor` that blocks translucency), and `ShellApp` returns `null` until `snapshot` loads so Light Mode never flashes dark on boot.
   - Light Mode surfaces in `src/renderer/shared/styles.css` (`--velvy-surface-glass: #ffffff`, `--velvy-sidebar: #eef1f7`, `--velvy-sidebar-solid: #f3f5fa`) **must remain solid opaque** to prevent Chromium subpixel text fringing on transparent `WebContentsView`s.
   - Solid primary CTAs (`bg-indigo-600`, `bg-emerald-700`) and `[role="switch"] > span` must keep pure white ink overrides in Light Mode.
4. **Minimal macOS Menu + `before-input-event` Shortcut Routing** — Never add global `Cmd+W`, `Cmd+P`, `Cmd+F`, `Cmd+R`, `Cmd+L`, `Cmd+K`, `Cmd+H`, `Cmd+M`, or `Ctrl+Cmd+F` accelerators to the Electron `Menu` (keep only `Cmd+Q` `{ role: 'quit' }` and Edit roles). Route all shortcuts through `electron/main/shortcut-manager.ts` (and `VelvyBrowserHost` in Chromium) so `code-server` IDE Mode sends every shortcut except `Cmd+Q` straight to the IDE page.
5. **Strict Web Navigation, IPC & Permission Boundaries** —
   - Every web-initiated target (`setWindowOpenHandler`, page/Glance context menus, child popups via `did-create-window`) must pass `isAllowedWebOriginTarget(targetUrl, openerUrl)` in `src/shared/url.ts`. *(Note: WHATWG `new URL('chrome-extension://...').origin` is `"null"`, so compare `.host` + `/^[a-p]{32}$/`.)*
   - All `ipcMain.handle` calls must enforce BOTH `windowManager.getControllerForUiWebContents(event.sender)` (routing to the exact owning window) AND `event.senderFrame === event.sender.mainFrame`.
   - `ELECTRON_RENDERER_URL` is ignored when `app.isPackaged` and limited to loopback `http://localhost` / `http://127.0.0.1` in dev.
   - Private Network Access (`local-network`, `local-network-access`, `loopback-network`) is auto-allowed **only** for internal/local/LAN origins (`isInternalOrLocalHostname`) and `chrome-extension://`; public origins must prompt.
   - `"Allow Once"` is strictly one-shot; `openExternal` prompts always show exact `targetUrl` + `externalScheme`, never coalesce distinct targets, and never persist blanket `allow-always`.
6. **Keychain, Isolated Worlds & Electron 45 APIs** —
   - Always use async `safeStorage` APIs (`isAsyncEncryptionAvailable`, `encryptStringAsync`, `decryptStringAsync`) on demand only — **never** unlock Keychain at startup.
   - Isolated worlds: `991` for password detection/capture/autofill (`electron/main/password-autofill.ts`, with in-world `window.location.host` + `https:` TOCTOU verification), `992` for visual element picker (`electron/main/element-picker.ts`), and `993` for the non-interactive closed Shadow DOM link hover URL preview pill (`electron/main/link-preview.ts`, `textContent` only).
   - Electron 45 `clipboard` is async W3C-aligned (`await clipboard.write([new ClipboardItem(...)])`, `await clipboard.readText()`); password copies attach macOS `org.nspasteboard.ConcealedType`/`TransientType` and auto-clear after 30s.
7. **WebContents Teardown, Focus & Extension Packaging** —
   - Cache `webContentsId` and maintain `wcToTabIdWeak` in `BrowserController` so destroyed `WebContents` never crash reading `wc.id`; **always delete from BOTH `webContentsToTabId` and `wcToTabIdWeak`** on `sleepTab`, `closeTab`, stale-view replacement, and `destroyed` so `sleepTab` never triggers `extensionManager.removeTab` → `closeTab`.
   - Preserve the `window-added` `WeakSet` guard in `ExtensionManager` (prevents upstream `electron-chrome-extensions` `BaseWindow` listener leaks), load extensions with `allowFileAccess: false`, and validate IDs with `/^[a-p]{32}$/` + `resolveSafeChildPath`.
   - `electron/electron-builder.yml` must keep `resources/icons/**/*` in `files` and `node_modules/electron-chrome-extensions/dist/**/*` + `node_modules/electron-chrome-web-store/dist/**/*` in `asarUnpack`; `electron/electron.vite.config.ts` must externalize both in `main` and keep `isolatedEntries: true` + `externalizeDeps: false` in `preload`.
   - When Built-in Ad Blocker is disabled, detach `ses.webRequest.onBeforeRequest(null)` so Chrome Web Store blockers (`uBlock Origin`, etc.) have full control.
8. **Single Source of Truth Config (`~/.config/velvy/config.json`) & TypeScript 7** —
   - All config writes go through `ConfigStore.update()` using atomic write-to-temp + rename (`0o600`). Never store plaintext passwords in `config.json`.
   - `tsconfig.json` intentionally omits `baseUrl` (removed in TS 7) and uses relative `"@shared/*": ["./src/shared/*"]`. Always run `npm run typecheck && npm run build` after changes.
