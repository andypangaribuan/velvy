# Development, Packaging & Verification — Velvy Browser

---

## 1. Prerequisites (Build Machine Only)

- **macOS Apple Silicon (`arm64`)** with Xcode Command Line Tools
- **Node.js `>= 22.12.0`** and **npm** (used only to build the React/Tailwind WebUI and run tests — **not** required at runtime)
- **`depot_tools`** installed at `~/depot_tools` (`VELVY_DEPOT_TOOLS`)
- **Upstream Chromium checkout** at `~/ark/velvy-chromium` (`VELVY_CHROMIUM_ROOT`, fetched once via `npm run chromium:fetch`)

```bash
npm install
./tech-stack.sh
```

---

## 2. Daily Development Commands

| Command | Description |
| :--- | :--- |
| `./.taskfile run` (`npm run dev`) | **Fast Chromium dev loop**: builds `out/chromium-ui/`, starts `vite build --watch` (~200ms UI rebuilds), and launches the compiled Chromium binary with `VELVY_UI_DIR=$PWD/out/chromium-ui` (no C++ recompile or `.dmg`/`.zip` repackaging). Pass `--compile` to run an incremental C++ compile first. |
| `./.taskfile check` | Runs `npm run typecheck && npm run build && npm run check:bridge` (TS 7 check, Vite 8 WebUI build, and 100% `IPC.*` bridge coverage audit). |
| `./.taskfile compile` (`npm run chromium:compile`) | Fast incremental C++ Ninja compile + bundles `out/chromium-ui/` into `release/mac-arm64/Velvy.app` (skips `.dmg`/`.zip` packaging). |
| `./.taskfile test` (`npm run chromium:test`) | Runs the full automated isolated Chromium regression suite (`chromium/tests/`, 3 suites / 54 checks, including the release-blocking Isolated Spaces checks `#18d`, `#18e`, `#19b`, `#20b`, `#21`) against `release/mac-arm64/Velvy.app` (supports `--offline` / `VELVY_OFFLINE=1`). |
| `./.taskfile build` | Interactive release pipeline: checks latest GitHub release, prompts for next version & optional release notes, runs `check` → `chromium:build` (`.app` + `.dmg` + `.zip` + `latest.json` + `SHA256SUMS.txt`) → mandatory `chromium:test` gate → stages all 4 upload-ready files into `.github-release/`. |
| `./.taskfile upload` | Pre-flight checks GitHub auth (`gh` CLI, `GITHUB_TOKEN`, or macOS Git Keychain), runs the full `./.taskfile build` + mandatory Isolated Spaces test gate (version & optional release notes prompt), then creates/updates the GitHub Release `v<ver>` and uploads all `.github-release/` files (with `latest.json` uploaded last). |
| `npm run chromium:fetch` | Fetches or updates the pinned upstream Chromium checkout (`chromium/CHROMIUM_VERSION`) in `~/ark/velvy-chromium` and applies `chromium/patches/`. |
| `npm run chromium:build` | Full non-interactive Chromium compile + `.dmg`/`.zip` packaging + release manifest generation into `release/`. |
| `npm run tech` (`./tech-stack.sh`) | Prints exact pinned & packaged Chromium engine versions and UI toolchain versions. |

### UI-Only vs. C++ Iteration Loop
- **Editing React / Tailwind UI (`src/renderer/`, `src/shared/`, `chromium/bridge/`)**: Run `./.taskfile run`. Save any file → Vite rebuilds `out/chromium-ui/` in ~200ms → reload the UI (`VelvyWebUI` reads directly from `VELVY_UI_DIR`).
- **Editing Native C++ (`chromium/src/velvy/`)**: Run `./.taskfile compile` (usually 5–20 seconds incremental Ninja rebuild) or `./.taskfile run --compile` to recompile and launch immediately.

---

## 3. Installing Standalone `Velvy.app` on macOS

```bash
npm run chromium:compile   # or npm run chromium:build
cp -R release/mac-arm64/Velvy.app /Applications/
```

You can then launch **Velvy** from Spotlight or `/Applications/Velvy.app` with zero Node.js or terminal dependencies.

> **Personal Ad-Hoc Signing Note:** Local builds are ad-hoc signed with `CFBundleIdentifier: studio.supervise.velvy`. If macOS Gatekeeper warns after copying or downloading a build onto another Mac, strip the quarantine attribute once:
> ```bash
> xattr -cr /Applications/Velvy.app
> ```

### Publishing a GitHub Release & Local Updates

Velvy checks `https://github.com/andypangaribuan/velvy/releases/latest/download/latest.json` for updates (and falls back cleanly to the GitHub Releases API if `latest.json` is absent). You can also install local test builds without publishing to GitHub via **Settings (`⌘,`) → About & Engine → triple-click the Settings gear → Local Update** (accepts `.zip`, `.dmg`, or `.app`).

To build and stage a new release:
1. Run `./.taskfile build` — it displays the latest GitHub release, suggests the next version, prompts for your target version and optional release notes, updates `package.json` / `package-lock.json`, runs `./.taskfile check`, compiles & packages macOS `arm64` artifacts, runs the mandatory `npm run chromium:test` pre-release gate (strictly blocking delivery if Isolated Spaces or any other regression check fails), verifies SHA-256 checksums, and stages all 4 upload-ready files into `.github-release/` (gitignored):
   - `Velvy-<ver>-arm64.dmg`
   - `Velvy-<ver>-arm64.zip`
   - `latest.json`
   - `SHA256SUMS.txt`
2. Upload all 4 files from `.github-release/` to a GitHub Release with tag `v<ver>` (or run `./.taskfile upload` to build, pass the mandatory test gate, and publish directly to GitHub Releases in one step), then commit & push the updated `package.json` and `package-lock.json`.

In-app updates verify SHA-256, validate `Info.plist` (`studio.supervise.velvy` + expected version), extract via `/usr/bin/ditto`, and atomically replace & relaunch `Velvy.app` (with automatic backup rollback on failure, or DMG fallback when running from a read-only/translocated location).

---

## 4. Build System Notes (TypeScript 7 + Vite 8 + Chromium GN)

- **TypeScript 7**: `baseUrl` is removed in TS 7; path aliases in [`tsconfig.json`](../tsconfig.json) use relative targets (`"@shared/*": ["./src/shared/*"]`).
- **Chromium WebUI Bundling**: [`chromium/vite.chromium-ui.config.mts`](../chromium/vite.chromium-ui.config.mts) bundles `shell.html`, `overlay.html`, and `api-inspector.html` alongside `chromium/bridge/velvy-chromium-bridge.ts` into `out/chromium-ui/`, injecting a strict CSP `<meta>` tag on every build.
- **Bridge Parity Gate**: `npm run check:bridge` ([`chromium/scripts/check-bridge.mjs`](../chromium/scripts/check-bridge.mjs)) asserts that 100% of `IPC.*` channels declared in `src/shared/ipc.ts` are wired in `chromium/bridge/velvy-chromium-bridge.ts`.
- **Clean Go Env in Chromium Builds**: `chromium/scripts/env.sh` unsets host `GOROOT`/`GOPATH`/`GOTOOLCHAIN` so Chromium's hermetic toolchain builds cleanly. Always compile via `npm run chromium:compile` or `npm run chromium:build`.

---

## 5. Testing & Verification Guidelines

Run `npm run chromium:test` (or `./.taskfile test`) after every change. The test harness (`chromium/tests/`) enforces:

1. **Full Isolation**: Every test suite launches `release/mac-arm64/Velvy.app` with an isolated temporary `HOME`, `--user-data-dir`, and `--use-mock-keychain`, so tests never touch your real `~/.config/velvy/` profile or macOS Keychain.
2. **Comprehensive Coverage (3 Suites / 54 Checks)**:
   - `test-shortcuts-and-peek.mjs`: Native macOS shortcuts (`⌘T`, `⌘L`, `⌘F`, `⌘.`, `⌃Tab`), Hover-to-Peek Sidebar, live Find counts & scrolling, IDE Mode full passthrough (including `⌃Tab`), Inspect API (HTTP Fetch/XHR, WebSocket frames, SSE, docking/detach, sticky detail tabs, draggable splitter), and graceful `chrome::AttemptExit()` shutdown (zero crash on teardown).
   - `test-core-e2e.mjs`: Clean boot, web tab security isolation, AES-256-GCM Password Vault + Autofill + disabled Chromium built-in password manager, Split View + swap panes, Per-site Prevent New Tabs, Scrollbar CSS toggle, TLS Pinning, HTTP Basic Auth, Space Auto-Routing, Visual Element Picker on strict CSP/Trusted Types pages, Link Hover Preview, Built-in Ad Blocker, Search Suggestions, Local Update & Updater checks, **Per-Space Isolated Sessions across ALL Spaces** (Checks `#18d`, `#18e`, `#19b`, `#20b`, `#21`: Work/Personal/custom Spaces, `rel="noopener"`, `about:blank rel="noopener"`, OAuth popups, COOP swaps, extension popups on WelcomeCanvas, `moveTabToSpace`, `chrome:// -> web` re-homing, live `storagePartition`, restart persistence after extension uninstall, and live Google Sign-In), and Session Restore.
   - `test-ui-behaviors.mjs`: Sidebar resize drag, Favorites/Pinned collapse/expand, Bookmark folders & expand/collapse all, `⌃Tab` regex search, Dark/Light theme rendering, and UI regressions.
3. **Offline Mode**: Pass `--offline` or `VELVY_OFFLINE=1` to skip live internet checks when running offline.
4. **Custom Binary Override**: Set `VELVY_APP_BIN=/path/to/Chromium` to test against a custom build directory (e.g. `~/ark/velvy-chromium/src/out/Velvy/Velvy.app/Contents/MacOS/Chromium`).

---

## 6. Resetting Local State

- **Browser Config**: Edit or remove `~/.config/velvy/config.json` (Velvy regenerates clean defaults automatically on next launch).
- **Browsing History**: Stored at `~/.config/velvy/history.json` (`0o600`).
- **Chromium Profile, Extensions & Session Storage**: Stored in `~/Library/Application Support/Velvy/` (or Chromium profile directories per Space).
- **Encrypted Basic Auth Credentials**: Stored in `~/.config/velvy/credentials.enc.json` (`0o600`, AES-256-GCM wrapped in macOS Keychain).
- **Encrypted Local Password Vault**: Stored in `~/.config/velvy/passwords.enc.json` (`0o600`, AES-256-GCM wrapped in macOS Keychain + Touch ID).
- **Ad Blocker Filter Cache**: Stored in `~/.config/velvy/adblocker-*.bin` / `adblocker-meta-*.json` (`0o600`).
