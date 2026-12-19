# AGENTS.md — Velvy Browser

> **IMPORTANT FOR AI AGENTS:** Before making architectural changes or implementing new features in this repository, read all categorized documentation files located in the `./md/` directory:
> - [`./md/architecture.md`](./md/architecture.md) — Native Chromium 3+1 layer WebUI (`chrome://velvy`) + `VelvyBrowserHost` architecture, layout/Z-order, IPC bridge, security isolation, isolated worlds.
> - [`./md/technology.md`](./md/technology.md) — Technology stack, pinned Chromium milestone, React/Tailwind/Vite/TypeScript 7 WebUI toolchain, standalone macOS arm64 packaging.
> - [`./md/design.md`](./md/design.md) — Arc/Zen-inspired macOS UI/UX, Dark/Light/System themes, selectable App Icons, minimal Home screen, Glance, Split View, Inspect API, shortcuts.
> - [`./md/extensions.md`](./md/extensions.md) — Native Chromium Chrome Web Store & MV3 extension support.
> - [`./md/internal-apps.md`](./md/internal-apps.md) — `code-server` IDE Mode, `sftpgo` downloads, TLS pinning, Basic Auth, native Ad Blocker, Local Password Vault, Space Routing, PNA/permissions, `config.json`.
> - [`./md/development.md`](./md/development.md) — Fast Chromium UI dev loop (`VELVY_UI_DIR`), incremental C++ compile, macOS Apple Silicon `.app` packaging, and automated Chromium E2E test suite.

---

## Architecture Overview (Native Chromium Host + Shared React WebUI)

Velvy is a **native Chromium-compiled** macOS Apple Silicon (`arm64`) browser (giving 100% reliable Google Sign-In, native Chrome Web Store, and Chrome DevTools) paired with a React + Tailwind v4 WebUI (`chrome://velvy`):

1. **WebUI Frontend (`src/shared/` + `src/renderer/`):**
   - All React + Tailwind UI (`src/renderer/shell/`, `src/renderer/overlay/`, `src/renderer/api-inspector/`) talks to the Chromium browser engine strictly via `window.velvy` (`VelvyApi` in `src/shared/velvy-api.ts`), implemented by `chromium/bridge/velvy-chromium-bridge.ts` over `chrome.send('velvy.invoke', ...)`.
   - Built in ~200ms via `npm run build` (`vite build -c chromium/vite.chromium-ui.config.mts`) into `out/chromium-ui/`.
   - Fast UI dev loop: `./.taskfile run` runs `vite build --watch` and launches compiled Chromium with `VELVY_UI_DIR=$PWD/out/chromium-ui` — **zero C++ compile and zero `.dmg`/`.zip` repackaging** for UI changes.
2. **Native Chromium C++ Host (`chromium/`):**
   - `chromium/src/velvy/` — Native C++23 host (`VelvyBrowserHost`, `VelvyWebUI`, `VelvyWebUIHandler`, `VelvyApiInspector`, `VelvyConfigStore`, `VelvyPasswordStore`, `VelvyAdBlocker`, `VelvyUpdater`, `VelvyHooks`, `velvy_mac_utils.mm`) synced into `//velvy/host/` during build.
   - `chromium/patches/` — Minimal ordered `.patch` queue applied on the upstream Chromium checkout (stored **outside** this repo at `~/ark/velvy-chromium`, using `~/depot_tools`).
   - `chromium/tests/` — Automated isolated Chromium E2E & regression test suite (`npm run chromium:test`).
3. **Bridge Integrity Rule:**
   - Whenever you add or modify any IPC channel in `src/shared/ipc.ts` or method in `src/shared/velvy-api.ts`, update `chromium/bridge/velvy-chromium-bridge.ts` and `chromium/src/velvy/velvy_browser_host.cc` (`HandleInvoke`) in the same task and verify `npm run check:bridge` passes (`100%` wired).
   - Always add or update regression checks in `chromium/tests/` for new backend or UI workflows, and run `npm run chromium:test` after compiling `release/mac-arm64/Velvy.app`.

---

## Project Summary

**Velvy** is a personal, local-first, native Chromium-based, Arc/Zen-inspired **macOS Apple Silicon (`arm64`)** desktop browser built for daily work with internal self-hosted web applications (`code-server`, `sftpgo`, Grafana, Portainer, Proxmox, etc.) alongside regular web browsing, with native Chrome Web Store extensions, a built-in native C++ Ad Blocker, a local macOS Keychain-encrypted AES-256-GCM password vault, and a dockable/detachable **Inspect API** panel (HTTP / WebSocket / SSE).

- **Target OS**: macOS Apple Silicon (`arm64`) only.
- **Bundle Identity**: `CFBundleIdentifier: studio.supervise.velvy`, `CFBundleName: Velvy`.
- **Distribution**: Self-contained `/Applications/Velvy.app` — **no Node.js required on macOS at runtime**.
- **User Data**: `~/.config/velvy/config.json`, `history.json`, `passwords.enc.json`, `credentials.enc.json`, and `~/Library/Application Support/VelvyChromium/` (all private config/vault files `0o600` with atomic writes).
- **Tech Stack Check**: Run `./tech-stack.sh` (or `npm run tech`) to inspect live versions of every component.

---

## Quick Command Reference

```bash
# Inspect live versions of Chromium, Velvy, React, Tailwind, Vite, TS, etc.
./tech-stack.sh

# Typecheck (TypeScript 7), build WebUI bundle & verify 100% IPC bridge coverage
./.taskfile check       # npm run typecheck && npm run build && npm run check:bridge

# Fast local dev launch (Vite UI watch + live VELVY_UI_DIR, no C++ rebuild)
./.taskfile run         # pass --compile to run incremental C++ compile first

# Incremental C++ + UI compile without .dmg/.zip packaging
./.taskfile compile     # npm run chromium:compile

# Full Chromium macOS arm64 release build (Velvy.app, .dmg, .zip, latest.json, SHA256SUMS.txt)
npm run chromium:build

# Automated isolated Chromium regression tests against release/mac-arm64/Velvy.app
./.taskfile test        # npm run chromium:test

# Interactive release workflow (version prompt -> check -> chromium:build -> chromium:test -> .github-release/)
./.taskfile build

# Build, run release-blocking test gate & upload .github-release/ directly to GitHub Releases
./.taskfile upload
```

---

## Repository Map

```text
velvy/
├── AGENTS.md                   # Always-on project rule & entry point for AI agents
├── README.md                   # User overview & quick start
├── .taskfile                   # Task runner (check / run / compile / test / build)
├── tech-stack.sh               # Executable script showing all technologies & live versions
├── .agents/skills/             # Portable Antigravity workspace skills (verification, themes/icons)
├── md/                         # Categorized project documentation (READ THESE FIRST!)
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
├── scripts/
│   └── generate-release-manifest.mjs  # Emits latest.json & SHA256SUMS.txt for GitHub Releases
├── src/                        # VELVY WEBUI & SHARED CONTRACT
│   ├── shared/                 # VelvyApi contract, types, IPC channels, layout math, shortcuts, URL/DNS
│   └── renderer/
│       ├── shared/             # Tailwind v4 Dark/Light styles, 160px icons/*.png, env.d.ts, useSnapshot
│       ├── shell/              # Layer 1: Arc sidebar, Spaces, Favorites, Pinned, Bookmarks, Downloads, Welcome
│       ├── overlay/            # Layer 3: Command Bar, Find, Tab Switcher, Glance chrome, Extensions,
│       │                       #          Security/Permission/Password modals, Workspace modals, Settings
│       └── api-inspector/      # Dockable/detachable Inspect API panel (HTTP Fetch/XHR, WebSocket, SSE)
└── chromium/                   # NATIVE CHROMIUM HOST (macOS arm64)
    ├── CHROMIUM_VERSION        # Pinned upstream Chromium release tag
    ├── args.gn                 # Apple Silicon arm64 GN build flags
    ├── vite.chromium-ui.config.mts # Builds src/renderer + Chromium bridge -> out/chromium-ui/
    ├── bridge/                 # velvy-chromium-bridge.ts implementing VelvyApi via chrome.send
    ├── src/velvy/              # Native Chromium C++23 host integration (//velvy/host/)
    ├── patches/                # Ordered patch queue applied on upstream Chromium src
    ├── scripts/                # env.sh, fetch-chromium.sh, build-chromium.sh, run-dev.sh, check-bridge.mjs
    └── tests/                  # Automated isolated Chromium E2E & regression test suite (npm run chromium:test)
```

---

## Product & UX Decisions (Preserve User Preferences)

1. **Minimalist Home Screen (`WelcomeCanvas.tsx`)** — Keep the empty-tab Home screen clean and minimal: only `Velvy / <Space>`, the Command Bar button, and the Space Favorites section. Do **not** re-add the top space icon box, subtitle/session pill, bottom action pills (`Chrome Extensions` / `Edit config.json` / `Shortcuts & IDE Mode`), or bottom engine footer.
2. **Clean First Install** — Default `space-work` and `space-personal` start with empty `favorites: []`, `pinned: []`, and `bookmarks: []` (do **not** pre-pin Chrome Web Store or any starter URLs).
3. **Defaults** — Default theme is `'dark'` (`theme: 'dark' | 'light' | 'system'`); default app icon is `'warm-sunset'` (selectable among `warm-sunset`, `velvet-ribbon`, `luminous-glass`); default window frame is **With Bezel** (`windowBezel: true`, `windowBezelWidth: 6` adjustable `2px`–`10px` via slider, toggleable with **Bezel-less** `windowBezel: false`); default web page scrollbars are shown (`showScrollbars: true`, toggleable live between **Show** and **Hide** in **Settings → General**); default download folder uses `~/Downloads` (`downloadDir: ''`, `askWhereToSave: false`); optional Command Bar search suggestions default on (`searchSuggestionsEnabled: true`, strictly C++ `SimpleURLLoader` and skipped for URLs/local hosts/Private windows); Secure DNS (DoH) defaults to OS automatic upgrade (`secureDns: { mode: 'automatic', provider: 'cloudflare', customTemplates: '' }`) and is configurable live in **Settings → Privacy & Security**.
4. **Sidebar Shortcut & Full IDE Mode Passthrough** — `Cmd+.` (and `Cmd+Opt+.`) toggles sidebar collapse/expand in Normal Mode and Shell/Overlay. Whenever the active focused tab has IDE Mode (`appMode: true`) enabled and no Velvy overlay/Glance is open, **all keyboard shortcuts except `Cmd+Q` (Quit Velvy)** pass straight through to the IDE page (including `Ctrl+Tab`, `Cmd+W/T/F/./H/M/N/,`, and `Cmd+Opt+*`), even right after clicking Sidebar controls (focus returns to the IDE tab automatically); disabling `>_ IDE` or switching to a non-IDE tab restores Velvy shortcuts.
5. **Tab Closing Order (`src/shared/tab-order.ts`)** — Closing an active tab focuses the closest **awake** tab in sidebar order (Favorites → Pinned → Today); ties always go to the tab above.
6. **Inspect API (`src/renderer/api-inspector/App.tsx`)** — Right-clicking any webpage shows **"Inspect API"** directly below **"Inspect"**, docked on the **Right** by default with Left / Bottom / Right / Detach & Re-dock toolbar controls, a draggable splitter between the API list and detail pane, and 3 sticky tabs (`Request` · `Response` · `Body` / `Frames` / `Events`) whose active tab stays preserved when switching between API items.

---

## Core Architectural & Security Invariants (Do Not Break)

1. **Native Chromium Views + 3+1 Layer Z-Order (`VelvyBrowserHost::LayoutBrowserView`)** —
   - Layer 1 (`shell_web_view_`, index 0) renders the sidebar, window frame, and Welcome screen (`chrome://velvy/shell/index.html`).
   - Layer 2 (`multi_contents_view_` + optional `split_right_web_view_` + optional docked `api_inspector_web_view_`) renders active tab(s) using concentric bezel geometry (`outerRadius - bezelWidth` = `10px` at default `6px` on macOS 26+ / `6px` on macOS ≤15; `0px` in Bezel-less mode and fullscreen). Always call `mcv->DeprecatedLayoutImmediately()` when `mcv->needs_layout() || active_ccv->needs_layout()` so docked Chrome DevTools lays out cleanly.
   - Layer 3 (`overlay_web_view_`, transparent `SK_ColorTRANSPARENT`) renders floating modals, Command Bar, compact Find Bar (`448x104`), Helium-style floating Hover-to-Peek Sidebar, Tab Switcher, and Glance chrome strictly *above* Layer 2. Never render modals inside `shell_web_view_`.
   - Layer 4 (`glance_web_view_`, conditional) mounts the live Glance web view aligned inside the Glance card when no blocking modal is above it.
2. **Safe Teardown & Raw-Ptr Invariants (`VelvyBrowserHost`)** —
   - Always set `is_destroying_ = true` at the very start of `~VelvyBrowserHost()` and guard `LayoutBrowserView()`, `IsWindowFullscreen()`, `ScheduleSnapshotBroadcast()`, `CloseApiInspector()`, and `CloseGlance()` against null/destroyed `Widget` during `chrome::AttemptExit()` / window close.
   - All C++ class pointer fields inside `chromium/src/velvy/` must use `raw_ptr<T>` (Chromium `raw-ptr-plugin`), and deferred widget destruction (`PostTask`) must be used whenever an IPC call from a detached WebUI window closes or re-docks that window.
3. **Dark & Light Theme Rendering Rules** —
   - `ShellApp` returns `null` until `snapshot` loads so Light Mode never flashes dark on boot.
   - Light Mode surfaces in `src/renderer/shared/styles.css` (`--velvy-surface-glass: #ffffff`, `--velvy-sidebar: #eef1f7`, `--velvy-sidebar-solid: #f3f5fa`) **must remain solid opaque** to prevent Chromium subpixel text fringing on transparent WebViews.
   - Solid primary CTAs (`bg-indigo-600`, `bg-emerald-700`, `bg-rose-600`) and `[role="switch"] > span` must keep pure white ink overrides in Light Mode.
4. **WebUI Security & Permission Boundaries** —
   - `chrome://velvy/*` enforces strict CSP (`script-src 'self'; connect-src 'none'; object-src 'none'`) and `VelvyWebUIHandler` only accepts calls from `WebContents` registered in `GetUiWebContentsRegistry()`. Web tabs never have `window.velvy`.
   - WebUI `<img src>` URLs must be sanitized (`data:` or `chrome://favicon2/...`) so Chromium's `WebUIURLLoaderFactory` never hits `"Incorrect scheme"` on `http:`/`https:`.
   - Chromium's built-in Password Manager prefs (`credentials_enable_service`, `credentials_enable_autosignin`, `credentials_enable_passkeys`, `password_manager.leak_detection`) remain disabled so Velvy's local macOS Keychain AES-256-GCM Password Vault (`~/.config/velvy/passwords.enc.json`, `0o600`, lazy on-demand unlock with Touch ID) is the exclusive credential manager.
   - Private Network Access is auto-allowed only for internal/local/LAN origins (`isInternalOrLocalHostname`) and `chrome-extension://`; public origins must prompt.
5. **Single Source of Truth Config (`~/.config/velvy/config.json`) & TypeScript 7** —
   - All config writes go through `VelvyConfigStore` using atomic write-to-temp + rename (`0o600`). Never store plaintext passwords in `config.json`.
   - `tsconfig.json` intentionally omits `baseUrl` (removed in TS 7) and uses relative `"@shared/*": ["./src/shared/*"]`. Always run `./.taskfile check` after TypeScript/UI changes, and `npm run chromium:build && npm run chromium:test` after C++ host changes.
6. **Per-Space Isolated Sessions & Mandatory Runtime Engine Upgrade Checklist (CRITICAL — RELEASE BLOCKER)** —
   - `space-work` uses Chromium's default `StoragePartition`, while every other Space (`space-personal`, custom Spaces) is strictly isolated in its own persistent on-disk fixed `StoragePartition` (`"velvy-space" / <space_id>`) via `SiteInstance::CreateForFixedStoragePartition` and `chromium/patches/0002-velvy-space-storage-partition.patch`.
   - **HARD NO-SHIP RULE:** **NEVER deliver, package, or mark an updated Runtime Engine (`Chromium`, `Blink`, `V8`, or `Velvy` native host) ready for release if Isolated Spaces (Work, Personal, and all custom Spaces) has ANY bug, cross-Space leak, or failing check.**
   - **Mandatory Runtime Engine Upgrade Checklist (complete EVERY item before shipping):**
     - [ ] **Chromium Sign-In & DBSC (`chrome/browser/signin/`, `chrome/browser/profiles/renderer_updater.cc`, `chrome/browser/chrome_content_browser_client.cc`)**: Confirm Profile-wide Chrome DICE / `AccountReconcilor` remains disabled (`AccountConsistencyModeManager::IsDiceSignInAllowed` -> `false`, `signin.allowed === false`), `HeaderModificationDelegateImpl::ShouldIgnoreGuestWebViewRequest` bypasses all non-default `StoragePartition`s (`!sp_cfg.is_default()`), `RendererUpdater` (`InitializeRenderer` & `UpdateAllRenderers`) never binds or pushes `BoundSessionCookieRefreshService` / `bound_session_throttler_params` to non-default `RenderProcessHost`s, and `CreateURLLoaderThrottles` / `CreateURLLoaderThrottlesForKeepAlive` fail closed (`is_default_partition = false`) for `CreateGoogleURLLoaderThrottle` and `PrivateVerificationTokensURLLoaderThrottle` (plus audit any newly added upstream sign-in throttle, proxying `URLLoaderFactory`, DBSC, or `RemoveLocalAccount` hook).
     - [ ] **FedCM / Google One-Tap (`content/browser/webid/`)**: Confirm non-default `StoragePartition`s cannot mutate (`SetIdpSigninStatus`) or read (`RequestService::InitiateTokenRequest`) Profile-wide IDP sign-in status or account-keyed permissions, and never hit `GetDefaultStoragePartition()` for isolated Space traffic.
     - [ ] **Navigation, Popups & `BrowsingInstance` (`browser_navigator.cc`, `browsing_instance.cc`, `web_contents_impl.cc`, `render_frame_host_manager.cc`)**: Confirm fixed `StoragePartition`s are preserved across `Cmd+Click`, right-click "Open link in new tab", `target="_blank" rel="noopener"` (including `about:blank` / empty URLs in `BrowsingInstance::GetSiteInstanceForURL`), `window.open()` OAuth popups, COOP `BrowsingInstance` swaps, Chrome Extension popup (`chrome.tabs.create`) links even while an isolated Space is on WelcomeCanvas (`has_explicit_source` captured before `TabStripModel` fallback and also guarding `tab_to_insert->set_opener`), external macOS URL opens, and Space switches.
     - [ ] **Persistence & Extension GC (`storage_partition_impl_map.cc`, `profile_network_context_service.cc`)**: Confirm `StoragePartitionImplMap::GarbageCollect` preserves `Storage/ext/velvy-space` (uninstalling extensions never wipes isolated Space logins), and `ProfileNetworkContextService` persists session cookies for `velvy-space` partitions.
     - [ ] **`VelvyBrowserHost` Runtime Guards (`chromium/src/velvy/velvy_browser_host.cc`)**: Confirm `AddTabInSpace` explicitly creates `WebContents` with the target Space's `SiteInstance` (both `space-work` default and isolated `velvy-space` partitions) and pins `pending_space_tab_id_` (honored first in `SetTargetSpacePartitionResolver`), `AdoptWebContents` never attaches default-partition web tabs into isolated Spaces, `MoveTabToSpace` re-homes `WebContents` cleanly in both directions (`Work <-> Personal`), `OnTabDidStartNavigation` / `RehomeTabToSpacePartition` re-homes `chrome:// -> http(s)://` navigations, `ClearSiteBrowsingData` honors `spaceId`, and `BuildSnapshot()` reports live `TabInfo.storagePartition` (`default` vs `velvy-space:<spaceId>`) surfaced in Site Info.
     - [ ] **Automated E2E Gate (`./.taskfile test` — 100% PASS REQUIRED)**: Confirm Checks **#18d** (Work/Personal/Client cookies & localStorage, `rel="noopener"`, COOP swap, extension-popup links, scoped `clearSpaceData`), **#18e** (`about:blank rel="noopener"`, OAuth popup, extension open on WelcomeCanvas, `moveTabToSpace` Work→Personal, `chrome:// -> web` re-home, live `storagePartition`), **#18f** (Work close-all + reopen via `new-tab`/`reopenClosedTab`/`current-tab` while Personal is open, `moveTabToSpace` Personal→Work while viewing Personal, Work Favorite vs `spaceRoutingRules`), **#19b** (`signin.allowed=false`), **#20b** (persistence & isolation across full restart after extension uninstall), and **#21** (live `accounts.google.com` Google Sign-In inside an isolated Space) ALL pass, and add new regression checks in `chromium/tests/test-core-e2e.mjs` for any newly introduced upstream Chromium auth or navigation path.
