# Technology Stack — Velvy Browser

Run `./tech-stack.sh` (or `npm run tech`) at any time to display the live installed versions of the native Chromium engine and UI build toolchain.

---

## 1. Current Core Stack

| Category | Technology | Installed Version | Role in Velvy |
| :--- | :--- | :--- | :--- |
| **Browser Engine** | **Native Chromium (C++ / Blink / V8 / Chrome DevTools)** | `160.0.8195.19` | Direct macOS `arm64` native browser providing 100% Google Sign-In, native Chrome Web Store extensions, Widevine-capable media stack, `code-server`, `sftpgo`, ScreenCaptureKit, and Chrome DevTools. |
| **Native Host** | **C++20 + Objective-C++ (`chromium/src/velvy/`)** | Native `views::WebView` + AppKit | Hosts `VelvyBrowserHost`, `chrome://velvy/*` WebUI, macOS vibrancy/traffic lights, Touch ID Keychain vault, native Ad Blocker, CDP Inspect API, and Self-Updater. |
| **UI Framework** | **React** + **TypeScript 7** | `19.3.1` / `7.0.2` | Renders the Arc/Zen-inspired Shell, Overlay, and Inspect API WebUI views with strict native TS 7 typechecking. |
| **Styling & Icons** | **Tailwind CSS v4** (`@tailwindcss/vite`) + **Lucide React** | `4.3.5` / `1.89.0` | Dark / Light / System macOS vibrancy UI and crisp vector iconography. |
| **WebUI Bundler** | **Vite** (Rolldown + Lightning CSS) | `8.4.2` | Sub-second builds and `--watch` rebuilds into `out/chromium-ui/` for `shell.html`, `overlay.html`, and `api-inspector.html`. |
| **Build & Packaging** | **GN / Ninja (`depot_tools`) + `hdiutil` / `ditto`** | Apple Silicon `arm64` | Compiles native `Velvy.app` and packages `.dmg`, `.zip`, `latest.json`, and `SHA256SUMS.txt`. |

---

## 2. Standalone Runtime Guarantee (Zero Node.js Required on macOS)

Node.js and Vite are **build-time tools only** on the developer machine (used solely to bundle the React + Tailwind WebUI into static HTML/JS/CSS under `out/chromium-ui/` and run the automated regression tests).

When packaged via `npm run chromium:build` (or `./.taskfile build`), `Velvy.app` is a **100% native macOS Apple Silicon (`arm64`) Chromium application** with the static WebUI embedded inside `Velvy.app/Contents/Resources/velvy-ui/`. It runs on any Apple Silicon Mac with zero Node.js, Electron, or external runtime dependencies.

---

## 3. Why Native Chromium?

- **100% Google Sign-In & Passkeys**: Google Accounts, Workspace, Meet, Keep, and Cloud sign-in work natively without "This browser or app may not be secure" blocks.
- **Native Chrome Web Store & MV3 Extensions**: Full Chromium `extensions::ExtensionSystem` support directly from `chromewebstore.google.com` with zero third-party compatibility shims.
- **Single Engine, Zero Dual-Host Drift**: Both daily development (`./.taskfile run` using `VELVY_UI_DIR` + `vite build --watch`) and production releases run on the exact same compiled Chromium binary — no double-testing or host-sync bugs.
- **Native macOS Integration**: Direct Objective-C++ access to AppKit `NSWindow` vibrancy, traffic lights, `LAContext` Touch ID, Keychain, `proc_pid_rusage` tab memory footprint, and `NSPasteboard` concealed markers.

---

## 4. Upgrading Chromium & Dependencies

- **Chromium Engine**: Update `chromium/CHROMIUM_VERSION`, run `npm run chromium:fetch` to sync `~/ark/velvy-chromium/src` and reapply `chromium/patches/`, then compile with `npm run chromium:build` and verify with `npm run chromium:test`.
- **UI Toolchain**: Update packages in `package.json`, run `./.taskfile check`, and inspect versions via `./tech-stack.sh`.
