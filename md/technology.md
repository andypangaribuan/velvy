# Technology Stack — Velvy Browser

Run `./tech-stack.sh` (or `npm run tech`) at any time to display the live installed versions of every component below (including the exact Chromium, V8, and bundled Node.js versions inside Electron).

---

## 1. Current Core Stack

| Category | Technology | Installed Version | Role in Velvy |
| :--- | :--- | :--- | :--- |
| **Desktop & Engine** | **Electron** (`BaseWindow` + `WebContentsView`) | `45.7.0` | Hosts the native macOS arm64 window and embeds real Chromium, V8, and bundled Node.js. |
| **Rendering Engine** | **Chromium (Blink + V8 + Chrome DevTools)** | Chromium Host `160.0.8195.19` (V8 `16.0.141.13`) / Electron Host `156.0.8078.129` (V8 `15.6.75.95`) | 100% Chrome compatibility for `code-server`, `sftpgo`, WebSockets, ScreenCaptureKit, Service Workers, Google Sign-In, and Chrome DevTools. |
| **Bundled Runtime** | **Node.js (inside Electron)** | `24.23.0` | Main-process runtime bundled inside `Velvy.app` (zero host Node.js required). |
| **Chrome Extensions** | **`electron-chrome-extensions`** + **`electron-chrome-web-store`** | `4.10.0` / `0.13.0` | `chrome.*` extension APIs, `<browser-action-list>` toolbar icons/popups, and direct Chrome Web Store installs & updates. |
| **Ad & Tracker Blocker** | **`@ghostery/adblocker`** | `2.20.3` | Built-in EasyList + EasyPrivacy network & cosmetic CSS blocker with local binary cache and automatic localhost/LAN bypass. |
| **UI Framework** | **React** + **TypeScript 7** | `19.3.1` / `7.0.2` | Renders the Arc/Zen-inspired Shell & Overlay UI with strict native TS 7 checking. |
| **Styling & Icons** | **Tailwind CSS v4** (`@tailwindcss/vite`) + **Lucide React** | `4.3.5` / `1.89.0` | Dark / Light / System macOS vibrancy UI and crisp vector iconography. |
| **Build Tooling** | **`electron-vite`** + **Vite** (Rolldown + Lightning CSS) | `6.0.0` / `8.4.2` | Sub-second builds and HMR across Main, Preload (`isolatedEntries`), and multi-entry Renderers (`shell`, `overlay`). |
| **Packaging** | **`electron-builder`** | `26.18.0` | Packages a self-contained macOS Apple Silicon (`arm64`) `Velvy.app` and `.dmg`. |

---

## 2. Electron 45 API Notes (Important for Maintenance)

- **Async W3C-Aligned `clipboard` API**: In Electron 45, `clipboard.readText()`, `clipboard.writeText()`, and `clipboard.write([new ClipboardItem(...)])` are **asynchronous** (returning `Promise`), and legacy `clipboard.writeBuffer` is removed. Raw macOS pasteboard markers (such as `org.nspasteboard.ConcealedType`) use `electron application/osclipboard;format="<type>"` keys inside `new ClipboardItem(...)`.
- **Async `safeStorage` APIs**: Always use `safeStorage.isAsyncEncryptionAvailable()`, `encryptStringAsync()`, and `decryptStringAsync()` lazily on user action so macOS never shows a Keychain dialog on app startup.
- **Native Views Only**: Always use `BaseWindow` + `WebContentsView` (never legacy `BrowserView` or `<webview>`).

---

## 3. Standalone Runtime Guarantee (No Node.js Required on macOS)

Node.js is **only** a build-time tool on the developer machine. When packaged via `npm run package:dir` or `npm run package:mac`, `electron-builder` produces a fully self-contained `Velvy.app` bundle containing Electron's own Chromium + V8 + Node.js runtime. You can run `Velvy.app` on any Apple Silicon Mac without installing Node.js or npm.

---

## 4. Why Electron Instead of Alternatives?

| Alternative | Why Not Chosen for Velvy |
| :--- | :--- |
| **CEF + Native Swift** | Modern CEF only supports Chrome extensions in `CHROME` runtime style, which forces Chrome's built-in C++ browser window/toolbar hierarchy and conflicts with building a custom Arc sidebar & split view. `ALLOY` style embeds cleanly in Swift `NSView`, but lacks Chrome extensions. CEF also requires C++/Obj-C++ bridging and bundling/signing 5 separate macOS helper `.app` targets. |
| **Tauri / Swift `WKWebView`** | Uses Apple WebKit (Safari), **not** Chromium — no Chrome DevTools, no Chrome extensions, and WebKit compatibility friction with `code-server` keybindings/APIs. |
| **Direct Chromium C++ Fork** | Requires 100+ GB disk, hours per build, and ongoing C++ rebasing for security patches — overkill for a personal browser. |

---

## 5. Upgrading Chromium & Dependencies

Because Chromium ships directly inside Electron, upgrading Velvy to newer Chrome releases is simply updating `electron` (and verifying `electron-chrome-extensions` compatibility), running `npm run typecheck && npm run build`, and running `./tech-stack.sh` to confirm the new Chromium version.
