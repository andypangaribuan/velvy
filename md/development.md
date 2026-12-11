# Development, Packaging & Verification — Velvy Browser

---

## 1. Prerequisites (Build Machine Only)

- **macOS Apple Silicon (`arm64`)**
- **Node.js `>= 22.12.0`** and **npm** (used only during development & packaging — NOT required at runtime once `Velvy.app` is built).

```bash
npm install
./tech-stack.sh
```

---

## 2. Daily Development Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Launches Velvy in Electron development mode with Vite 8 HMR for Shell & Overlay views. |
| `npm run typecheck` | Runs TypeScript 7 (`tsc --noEmit`) strict typechecking across Shared, Renderers, Electron, and Chromium bridge. |
| `npm run build` | Builds Electron production bundles into `out/main/`, `out/preload/`, and `out/renderer/`. |
| `npm run build:ui:chromium` | Builds the shared React UI + Chromium `VelvyApi` bridge into `out/chromium-ui/`. |
| `npm run chromium:status` | Checks Electron ↔ Chromium `VelvyApi` bridge parity and lists pending items in `md/chromium-sync.md`. |
| `npm run chromium:fetch` | Fetches the pinned upstream Chromium checkout once into `~/ark/velvy-chromium` (outside `velvy/`). |
| `npm run chromium:build` | Compiles Velvy Chromium (`arm64`) and packages `.dmg`, `.zip`, `latest.json`, and `SHA256SUMS.txt`. |
| `npm run chromium:test` | Runs the automated isolated Chromium regression suite (`chromium/tests/`) against `release/mac-arm64/Velvy.app` (supports `--offline` / `VELVY_OFFLINE=1`). |
| `npm run package:dir` | Builds standalone Electron macOS arm64 app bundle at `release/mac-arm64/Velvy.app`. |
| `npm run package:mac` | Builds Electron `release/mac-arm64/Velvy.app`, `release/Velvy-<ver>-arm64.dmg`, and `release/Velvy-<ver>-arm64.zip`. |
| `npm run release:manifest` | Generates `release/latest.json` and `release/SHA256SUMS.txt` with SHA-256 digests for GitHub Releases. |
| `npm run package:release` | Runs Electron `package:mac` + `release:manifest` (full set of GitHub Release assets). |
| `npm run tech` | Alias for `./tech-stack.sh`. |
| `./.taskfile check \| run \| test-chromium \| build \| build-electron` | Interactive/CLI task wrapper (sync check + Chromium build + automated test gate on `build`, Electron fallback on `build-electron`). |

---

## 3. Installing Standalone `Velvy.app` on macOS

```bash
npm run package:dir
cp -R release/mac-arm64/Velvy.app /Applications/
```

You can then launch **Velvy** from Spotlight or `/Applications/Velvy.app` with zero Node.js or terminal dependencies.

> **Personal Ad-Hoc Signing Note:** `electron/electron-builder.yml` sets `identity: null` (`CFBundleIdentifier: studio.supervise.velvy`) for local personal builds without a paid Apple Developer certificate. If macOS Gatekeeper warns after copying or downloading a build, strip the quarantine attribute once:
> ```bash
> xattr -cr /Applications/Velvy.app
> ```

### Publishing a GitHub Release (In-App Updates)

Velvy checks `https://github.com/andypangaribuan/velvy/releases/latest/download/latest.json` for updates (and falls back cleanly to the GitHub Releases API if `latest.json` is absent). To build and publish a new version locally:

1. Run `./.taskfile build` (Chromium release with interactive sync prompt + automatic `npm run chromium:test` pre-release gate, bypassable only with `VELVY_SKIP_TESTS=1`) or `./.taskfile build-electron` (Electron fallback) — it displays the latest GitHub release, suggests the next version, prompts for your target version and optional release notes, syncs `package.json` / `package-lock.json`, runs typecheck + full macOS `arm64` packaging, runs the automated Chromium regression suite, verifies SHA-256 checksums, and stages all 4 upload-ready files into `.github-release/` (gitignored):
   - `Velvy-<ver>-arm64.dmg`
   - `Velvy-<ver>-arm64.zip`
   - `latest.json`
   - `SHA256SUMS.txt`
2. Upload all 4 files from `.github-release/` to a GitHub Release with tag `v<ver>` (via the GitHub web UI or `gh release create v<ver> .github-release/*`), then commit the updated `package.json` and `package-lock.json`.

In-app updates verify SHA-256 (`timingSafeEqual`), extract via `/usr/bin/ditto`, verify `Info.plist` (`studio.supervise.velvy` + expected version), and atomically replace & relaunch `Velvy.app` (with automatic backup rollback on failure, or DMG fallback when running from a read-only/translocated location).

---

## 4. Build System Notes (TypeScript 7 + Vite 8 + electron-vite 6)

- **TypeScript 7**: `baseUrl` is removed in TS 7; path aliases in [`tsconfig.json`](../tsconfig.json) use relative targets (`"@shared/*": ["./src/shared/*"]`).
- **Sandboxed Preload Bundling**: [`electron/electron.vite.config.ts`](../electron/electron.vite.config.ts) sets `preload.build.externalizeDeps = false` and `isolatedEntries = true` so `out/preload/ui.js` emits as a single self-contained CommonJS bundle compatible with Electron `sandbox: true`.
- **Main Process Externals & ASAR Unpack**: `electron-chrome-extensions` and `electron-chrome-web-store` stay externalized in `main` and unpacked via `asarUnpack` in [`electron/electron-builder.yml`](../electron/electron-builder.yml) so their runtime preload paths resolve inside packaged `Velvy.app`. `resources/icons/**/*` must remain in `electron/electron-builder.yml` `files` so all 3 selectable Dock icons work in production.
- **Production UI CSP**: `productionUiCspPlugin()` in `electron/electron.vite.config.ts` (and `chromium/vite.chromium-ui.config.mts`) injects a strict CSP `<meta>` tag during production builds (disabled during `npm run dev` for Vite HMR).

---

## 5. Testing & Verification Guidelines

When verifying changes (or running automated Electron smoke/E2E tests):

1. **Always Isolate User Data**: Pass a temporary `HOME=$(mktemp -d)` and `--user-data-dir="$TMP_HOME/userData"` so tests never mutate the real `~/.config/velvy/config.json` or active profile sessions.
2. **macOS Headless/Background Focus Caveat**: When Electron is launched from a CLI runner without becoming macOS's key window, `webContents.isFocused()` can return `false` even though focus switched properly inside the window. Track focus transitions via `app.on('web-contents-created', (_, wc) => wc.on('focus', ...))` instead of polling `isFocused()`.
3. **E2E Window-Close Test**: If testing `win.close()` + `sessionRestore` persistence in an Electron script, attach `app.on('window-all-closed', (e) => e.preventDefault())` so the harness stays alive long enough to inspect `~/.config/velvy/config.json` and exit cleanly.
4. **Dark & Light Visual QA**: Verify both `theme: 'dark'` and `theme: 'light'` via `shellView.webContents.capturePage()` and `overlayView.webContents.capturePage()` across Home/Sidebar, Settings, Command Bar, and Permission/Security modals to confirm crisp Retina text and WCAG contrast.
5. **Packaged Bundle Checks**: After `npm run package:dir`, verify `CFBundleIdentifier === studio.supervise.velvy`, `CFBundleName === Velvy`, unpacked extension `dist/` directories under `Contents/Resources/app.asar.unpacked/`, fresh-install `config.json` (`0o600`, `theme: "dark"`, `appIcon: "warm-sunset"`, `windowBezel: true`, empty `pinned: []`), and zero stderr JS errors.
6. **Automated Chromium Regression Suite (`chromium/tests/`)**: Run `npm run chromium:test` (or `./.taskfile test-chromium`) against `release/mac-arm64/Velvy.app` (override binary path via `VELVY_APP_BIN=...`; pass `--offline` or `VELVY_OFFLINE=1` when offline). Every suite boots into an isolated temp `HOME`, `--user-data-dir`, and `--use-mock-keychain`, never touching `~/.config/velvy/` or macOS Keychain, and covers macOS shortcuts, Hover-to-Peek, live Find counts, IDE Mode, Password Vault & Autofill, Split View, Ad Blocker, TLS/Basic Auth, Space Routing, Element Picker, Link Preview, `Ctrl+Tab` Switcher, Favorites/Pinned collapse, and Session Restore. `./.taskfile build` runs this suite automatically before staging `.github-release/`.

---

## 6. Resetting Local State

- **Browser Config**: Edit or remove `~/.config/velvy/config.json` (Velvy regenerates clean defaults automatically on next launch).
- **Downloaded Extensions**: Located in `~/.config/velvy/extensions/`.
- **Chromium Session Storage (Cookies/Cache)**: Stored per partition inside `~/Library/Application Support/Velvy/Partitions/`.
- **Encrypted Basic Auth Credentials**: Stored in `~/.config/velvy/credentials.enc.json` (`0o600`, macOS Keychain via `safeStorage`).
- **Encrypted Local Password Vault**: Stored in `~/.config/velvy/passwords.enc.json` (`0o600`, macOS Keychain via `safeStorage`).
- **Ad Blocker Filter Cache**: Stored in `~/.config/velvy/adblocker-engine-*.bin` and `adblocker-meta-*.json` (`0o600`).
