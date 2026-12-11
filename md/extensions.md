# Chrome Extensions — Velvy Browser

Velvy supports installing and running Chrome extensions using **`electron-chrome-extensions`** (API layer + `<browser-action-list>` UI component) and **`electron-chrome-web-store`** (Web Store integration, CRX download/unpack, and auto-updates).

---

## 1. How Extensions Are Installed & Stored

Extensions are managed via [`electron/main/extension-manager.ts`](../electron/main/extension-manager.ts) and stored under `~/.config/velvy/extensions/`:

1. **Direct from Chrome Web Store**:
   - Click **Extensions (`⌘⌥E`) → Open Chrome Web Store** (or open `https://chromewebstore.google.com/`).
   - Because Velvy strips `Electron/...` and `Velvy/...` from the User-Agent and runs `installChromeWebStore()` on every Space session, the **"Add to Chrome"** button works directly on Chrome Web Store pages.
2. **Install by Extension ID or Web Store URL**:
   - In the Extensions Manager modal (`⌘⌥E`), paste any 32-character Extension ID (`[a-p]{32}`) or full Web Store URL.
   - `ExtensionManager.installFromWebStore()` downloads and unpacks the CRX into `~/.config/velvy/extensions/` and mirrors it across all initialized persistent Space sessions.
3. **Load Unpacked Local Extension Folder**:
   - Click **Load Unpacked Folder…** to pick any directory containing a `manifest.json`.
   - The path is saved in `~/.config/velvy/config.json` under `unpackedExtensions` and automatically reloaded on restart.

---

## 2. Multi-Space Session Behavior & Security Guards

- Chrome extensions in Electron require **persistent sessions** (`persist:...`). Every Space uses a persistent partition (`persist:space-<id>` or `persist:velvy-shared`).
- When a Space session initializes, `ExtensionManager.ensureSessionInitialized(partition)` attaches an `ElectronChromeExtensions` controller, runs `installChromeWebStore()`, unloads any `disabledExtensionIds`, and loads configured `unpackedExtensions`.
- **Cross-Space Mirroring**: Installing, updating, toggling, or removing an extension (including direct `"Add to Chrome"` / `"Remove from Chrome"` actions on the Web Store) mirrors cleanly across all initialized Space partitions using `mirroringIds` / `installingUnpacked` / `togglingIds` re-entrancy guards so concurrent loads never race.
- **Least-Privilege Extension Loading**:
  - Extensions are loaded with `{ allowFileAccess: false }` by default.
  - `resolveExtensionPath()` and `uninstall()` strictly validate Web Store IDs against `/^[a-p]{32}$/` and `resolveSafeChildPath()` (`fs.realpathSync` containment) to block path traversal.
  - Extension optional permission requests (`chrome.permissions.request`) surface an interactive Layer 3 modal (`ExtensionPermissionPromptModal`) listing requested API permissions and host origins.
- **Upstream `BaseWindow` Listener Leak Workaround**: `ExtensionStore.removeTab()` in `electron-chrome-extensions` removes `win` from `store.windows` when the last tab closes without detaching `focus`/`resized`/`closed` listeners. `ExtensionManager` wraps the store's `window-added` event with a `WeakSet<object>` guard so repeated empty→non-empty tab cycles never accumulate duplicate `BaseWindow` listeners.

---

## 3. Toolbar Icons, Popups, Context Menus & Ad Blocker Handoff

- **Toolbar Icons**: [`electron/preload/ui-preload.ts`](../electron/preload/ui-preload.ts) calls `injectBrowserAction()` from `electron-chrome-extensions/browser-action`, exposing `<browser-action-list>` inside `shellView`.
- **`crx://` Icon Protocol**: `ExtensionManager.registerShellCRXProtocol()` registers `ElectronChromeExtensions.handleCRXProtocol(session.defaultSession)` so extension icons render in the sidebar.
- **Space Switch Remount**: `<browser-action-list>` in `src/renderer/shell/App.tsx` carries `key={snapshot.activePartition}` so switching Spaces cleanly rebinds to the active partition.
- **Action Popups & Context Menus**: Clicking an extension button opens its `chrome.action` popup anchored to the icon; page and Glance right-click menus append `extensionManager.getContextMenuItems()`.
- **Ad Blocker Extension Handoff**: When the user disables Velvy's built-in `@ghostery/adblocker` (**Settings → Privacy & Security** or the URL shield menu), `AdBlockerManager` detaches `ses.webRequest.onBeforeRequest(null)` on every tracked session so Chrome Web Store blockers (`uBlock Origin`, `uBlock Origin Lite`, etc.) run with zero `webRequest` listener conflict.

---

## 4. Packaging Requirements (`asarUnpack`)

Both `electron-chrome-extensions` and `electron-chrome-web-store` register preload scripts inside `node_modules/.../dist/`. When packaged into an ASAR archive by `electron-builder`, Electron cannot load preload scripts from inside `.asar` unless unpacked.

Always preserve these settings:
- **[`electron/electron.vite.config.ts`](../electron/electron.vite.config.ts)**: `main.build.externalizeDeps.include` includes `electron-chrome-extensions` and `electron-chrome-web-store`; `preload.build` sets `externalizeDeps: false` and `isolatedEntries: true`.
- **[`electron/electron-builder.yml`](../electron/electron-builder.yml)**: `asarUnpack` includes `node_modules/electron-chrome-extensions/dist/**/*` and `node_modules/electron-chrome-web-store/dist/**/*`.

---

## 5. Known Electron Extension Caveats

- Most extensions (password managers, DevTools extensions, Dark Reader, uBlock Origin / Lite, JSON viewers, header modifiers, content-script tools) work smoothly with Electron 45's MV3 Service Worker preload support.
- Extensions relying on proprietary Google Chrome internals (`chrome.identity`, Chrome Account Sync, or Chrome Side Panel API) may have partial support.
