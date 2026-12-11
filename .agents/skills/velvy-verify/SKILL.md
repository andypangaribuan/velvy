---
name: velvy-verify
description: >-
  Use this skill when verifying, reviewing, testing, or packaging Velvy Browser changes
  (TypeScript 7 typecheck, Vite 8 build, isolated Electron E2E & security checks,
  Dark/Light screenshot QA, and standalone macOS arm64 Velvy.app smoke tests).
---

# Velvy Verification & Packaging Runbook

Follow this runbook after significant code changes, security edits, theme changes, or before cutting a macOS `.app`/`.dmg` build.

## 1. Static Typecheck, Production Build & Tech Stack Check

```bash
npm run typecheck && npm run build && ./tech-stack.sh
```

Verify zero TypeScript 7 errors and confirm `out/main/index.js`, `out/preload/ui.js`, `out/renderer/shell/index.html`, and `out/renderer/overlay/index.html` emit cleanly.

## 2. Production Bundle & Security Invariant Check

Verify the compiled production outputs preserve critical security boundaries:
- `out/renderer/shell/index.html` and `out/renderer/overlay/index.html` contain `<meta http-equiv="Content-Security-Policy" ... script-src 'self' ... connect-src 'none' ...>`.
- `out/main/index.js` contains `Unauthorized IPC sender`, `senderFrame`, `will-attach-webview`, `setPermissionCheckHandler`, `onBeforeRequest(null)`, `resolveSafeChildPath`, `isCredentialCompatibleWithPage`, `org.nspasteboard.ConcealedType`, and does **not** contain `allowFileAccess: true` or `allowFileAccess:!0`.

## 3. Isolated Live Electron & Visual Dark/Light QA

**Never mutate the user's real `~/.config/velvy/` directory during tests.** Always launch Electron with an isolated temp `HOME` and `--user-data-dir`:

```bash
TMP_HOME=$(mktemp -d /tmp/velvy-test-XXXXXX)
HOME="$TMP_HOME" ./node_modules/.bin/electron . --user-data-dir="$TMP_HOME/userData"
```

### Critical macOS Electron Testing Notes
- **Focus assertions**: When launched from a CLI runner without becoming macOS's key window, `webContents.isFocused()` can return `false`. Track focus via `app.on('web-contents-created', (_, wc) => wc.on('focus', ...))` instead.
- **Window-close persistence tests**: Attach `app.on('window-all-closed', (e) => e.preventDefault())` so the harness stays alive to assert `~/.config/velvy/config.json` `sessionRestore` before calling `app.exit(...)`.
- **Visual Dark & Light Mode QA**: Capture PNGs using `shellView.webContents.capturePage()` and `overlayView.webContents.capturePage()` in both `theme: 'dark'` and `theme: 'light'` across Home/Sidebar, Settings → General, Command Bar, and Permission prompts, then visually inspect them with `read_file`.
- **Keep scratch scripts out of the repo**: Store temporary E2E scripts and QA screenshots in the conversation's scratch/artifact directory, never inside the repository working tree.

## 4. Standalone macOS Apple Silicon `Velvy.app` Packaging & Smoke Test

```bash
npm run package:dir   # -> release/mac-arm64/Velvy.app
```

Verify the packaged bundle:
1. `CFBundleIdentifier` is `studio.supervise.velvy` and `CFBundleName` is `Velvy`:
   ```bash
   /usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" release/mac-arm64/Velvy.app/Contents/Info.plist
   /usr/libexec/PlistBuddy -c "Print :CFBundleName" release/mac-arm64/Velvy.app/Contents/Info.plist
   ```
2. Chrome extension preloads are unpacked outside ASAR:
   - `release/mac-arm64/Velvy.app/Contents/Resources/app.asar.unpacked/node_modules/electron-chrome-extensions/dist`
   - `release/mac-arm64/Velvy.app/Contents/Resources/app.asar.unpacked/node_modules/electron-chrome-web-store/dist`
3. Boot `release/mac-arm64/Velvy.app/Contents/MacOS/Velvy` against a fresh temp `HOME` and `--user-data-dir` for ~4s, send `SIGTERM`, and assert:
   - `$TMP_HOME/.config/velvy/config.json` exists with file mode `0600`.
   - Defaults: `theme === "dark"`, `appIcon === "warm-sunset"`, `windowBezel === true`, `windowBezelWidth === 6`, `showScrollbars === true`, `spaces[0].pinned` is `[]`.
   - Zero `Uncaught`, `ReferenceError`, `TypeError`, `SyntaxError`, or `Cannot find module` lines in stdout/stderr.

## 5. Automated Chromium Regression Suite (`release/mac-arm64/Velvy.app`)

After any Chromium sync or `npm run chromium:build` (also triggered automatically as a pre-release gate in `./.taskfile build`), run:

```bash
npm run build:ui:chromium && npm run chromium:status && npm run chromium:test
```

- Runs all 3 isolated suites in `chromium/tests/` (`test-shortcuts-and-peek.mjs`, `test-core-e2e.mjs`, `test-ui-behaviors.mjs`) using temp `HOME`, `--user-data-dir`, and `--use-mock-keychain` (never mutates `~/.config/velvy/` or macOS Keychain).
- Use `npm run chromium:test -- --offline` (or `VELVY_OFFLINE=1`) if running without internet access, and `VELVY_APP_BIN=/path/to/Velvy` to target a custom bundle.
- Whenever a new backend or UI workflow is synced to Chromium, add regression assertions to the relevant suite in `chromium/tests/` so future Chromium builds verify it automatically.
