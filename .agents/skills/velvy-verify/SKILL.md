---
name: velvy-verify
description: >-
  Use this skill when verifying, reviewing, testing, or packaging Velvy Browser changes
  (TypeScript 7 typecheck, Vite 8 WebUI build, IPC bridge coverage, Dark/Light screenshot QA,
  standalone macOS arm64 Chromium Velvy.app packaging, and automated isolated Chromium E2E tests).
---

# Velvy Verification & Packaging Runbook

Follow this runbook after code changes, security edits, theme changes, or before cutting a macOS `.app`/`.dmg` release.

## 1. Static Typecheck, WebUI Build & IPC Bridge Check

```bash
./.taskfile check   # npm run typecheck && npm run build && npm run check:bridge
./tech-stack.sh
```

Verify:
- Zero TypeScript 7 errors (`tsc --noEmit`).
- `out/chromium-ui/shell/index.html`, `out/chromium-ui/overlay/index.html`, and `out/chromium-ui/api-inspector/index.html` emit cleanly.
- `npm run check:bridge` reports `100%` of `src/shared/ipc.ts` channels wired in `chromium/bridge/velvy-chromium-bridge.ts`.

## 2. WebUI CSP & Security Invariant Check

Verify compiled WebUI outputs and Chromium WebUI source preserve security boundaries:
- `chromium/src/velvy/velvy_webui.cc` enforces `default-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none';`.
- `out/chromium-ui/{shell,overlay,api-inspector}/index.html` contain `<meta http-equiv="Content-Security-Policy" ... script-src 'self' ... connect-src 'none' ...>`.
- `VelvyWebUIHandler` only executes calls from `WebContents` registered in `GetUiWebContentsRegistry()`; web tabs never expose `window.velvy`.

## 3. Compile & Package Standalone macOS Apple Silicon `Velvy.app`

```bash
# Fast incremental C++ compile for dev testing (no .dmg/.zip packaging)
npm run chromium:compile

# Full branded macOS arm64 release bundle + .dmg + .zip + latest.json + SHA256SUMS.txt
npm run chromium:build
```

Verify the packaged bundle:
1. `CFBundleIdentifier` is `studio.supervise.velvy` and `CFBundleName` is `Velvy`:
   ```bash
   /usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" release/mac-arm64/Velvy.app/Contents/Info.plist
   /usr/libexec/PlistBuddy -c "Print :CFBundleName" release/mac-arm64/Velvy.app/Contents/Info.plist
   ```
2. `release/mac-arm64/Velvy.app/Contents/Resources/velvy-ui/` and `Resources/icons/` are present, and Chromium's `Assets.car` is removed so Velvy's `app.icns` renders cleanly in Finder/Dock.

## 4. Automated Isolated Chromium Regression Suite (`chromium/tests/`)

After any UI or C++ build (also triggered automatically as a pre-release gate in `./.taskfile build`), run:

```bash
npm run chromium:test   # or ./.taskfile test
```

- Runs all 3 isolated suites in `chromium/tests/` (`test-shortcuts-and-peek.mjs`, `test-core-e2e.mjs`, `test-ui-behaviors.mjs` — 54 checks total) using temp `HOME`, `--user-data-dir`, and `--use-mock-keychain` — **never mutates `~/.config/velvy/` or macOS Keychain**.
- Use `npm run chromium:test -- --offline` (or `VELVY_OFFLINE=1`) if running without internet access, and `VELVY_APP_BIN=/path/to/Velvy` to target a custom binary.
- For visual Dark & Light Mode QA, connect via `--remote-debugging-port` on an isolated temp `HOME` instance, capture screenshots via CDP `Page.captureScreenshot` in both `theme: 'dark'` and `theme: 'light'`, store temporary scripts/PNGs in the conversation scratch directory (never inside the repo), and visually inspect them with `read_file`.
- Whenever adding a new backend or UI workflow, add regression assertions to the relevant suite in `chromium/tests/` so future builds verify it automatically.

## 5. Mandatory Runtime Engine Update Checklist — Isolated Spaces (RELEASE BLOCKER)

> **NO-SHIP RULE:** Whenever updating any **Runtime Engine** component (`Chromium`, `Blink`, `V8`, or the native `Velvy` host), **NEVER deliver, package, or stage an updated release if Isolated Spaces (Work, Personal, and all custom Spaces) has ANY bug or failing check.**

Complete and verify EVERY item below before delivering a runtime engine update:

- [ ] **Patches apply cleanly**: `0001-velvy-host-integration.patch`, `0002-velvy-space-storage-partition.patch`, `0003-velvy-devtools-remove-element.patch`, and `devtools/0001-velvy-remove-element-menu.patch` all pass `git apply --check --reverse`.
- [ ] **Chromium Sign-In / DICE / DBSC**: `AccountConsistencyModeManager::IsDiceSignInAllowed` returns `false` (`signin.allowed === false`), `HeaderModificationDelegateImpl::ShouldIgnoreGuestWebViewRequest` ignores `!sp_cfg.is_default()`, `RendererUpdater` (`chrome/browser/profiles/renderer_updater.cc`) skips `BoundSessionCookieRefreshService` & clears `bound_session_throttler_params` for non-default `RenderProcessHost`s, and `CreateURLLoaderThrottles` / `CreateURLLoaderThrottlesForKeepAlive` fail closed (`is_default_partition = false`) for `CreateGoogleURLLoaderThrottle` and `PrivateVerificationTokensURLLoaderThrottle` (audit any new upstream `chrome/browser/signin/` hooks).
- [ ] **FedCM / Google One-Tap**: `content/browser/webid/webid_utils.cc` (`SetIdpSigninStatus`) and `content/browser/webid/request_service.cc` (`SetIdpSigninStatus` + `InitiateTokenRequest`) block non-default `StoragePartition`s from mutating or reading Profile-wide IDP state.
- [ ] **Navigation, Popups & `BrowsingInstance`**: Fixed `StoragePartition`s stay intact across `about:blank rel="noopener"` (`content/browser/browsing_instance.cc`), `target="_blank" rel="noopener"` (`content/browser/web_contents/web_contents_impl.cc`), COOP swaps (`render_frame_host_manager.cc`), OAuth `window.open()` popups, extension `chrome.tabs.create` while on WelcomeCanvas (`browser_navigator.cc` `has_explicit_source` guarding partition + `set_opener`), and external macOS URL opens.
- [ ] **Persistence & Extension GC**: `StoragePartitionImplMap::GarbageCollect` preserves `Storage/ext/velvy-space` and `ProfileNetworkContextService` persists session cookies for `velvy-space` partitions.
- [ ] **`VelvyBrowserHost` Runtime Invariants**: `AddTabInSpace` explicitly pins target Space `SiteInstance` and `pending_space_tab_id_` (checked first by `SetTargetSpacePartitionResolver`), `AdoptWebContents`, `MoveTabToSpace` (`Work <-> Personal`), `OnTabDidStartNavigation` / `RehomeTabToSpacePartition` (`chrome:// -> http(s)://`), `ClearSiteBrowsingData(host, spaceId)`, and live `TabInfo.storagePartition` (Site Info `Isolated` / `Default` badge) all work without cross-Space leakage.
- [ ] **Automated E2E Isolated Space Gate (100% PASS)**: `./.taskfile test` passes **all** suites with zero failures — specifically Checks **#18d** (Work/Personal/Client cookies & localStorage, `rel="noopener"`, COOP, ext-popup, scoped `clearSpaceData`), **#18e** (`about:blank rel="noopener"`, OAuth popup, ext on WelcomeCanvas, `moveTabToSpace` Work→Personal, `chrome:// -> web` re-home, live `storagePartition`), **#18f** (Work close-all + reopen while Personal is open, `moveTabToSpace` Personal→Work while viewing Personal, Work Favorite vs `spaceRoutingRules`), **#19b** (`signin.allowed=false`), **#20b** (full restart persistence & isolation after extension uninstall), and **#21** (live `accounts.google.com` Google Sign-In inside an isolated Space).
