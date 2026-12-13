# Chrome Extensions — Velvy Browser

Velvy runs **Chromium's native `extensions::ExtensionSystem`** directly, providing full Manifest V3 & Chrome Web Store compatibility without third-party shims.

---

## 1. How Extensions Are Installed & Managed

Extensions are managed natively by Chromium's `ExtensionService` / `ExtensionRegistry` and surfaced in Velvy via `VelvyBrowserHost` ([`chromium/src/velvy/velvy_browser_host.cc`](../chromium/src/velvy/velvy_browser_host.cc)):

1. **Direct from Chrome Web Store**:
   - Click **Extensions (`⌘⌥E`) → Open Chrome Web Store** (or open `https://chromewebstore.google.com/`).
   - Because Velvy is a native Chromium build, **"Add to Chrome"** installs and auto-updates extensions natively via Chromium's Web Store installer.
2. **Install by Extension ID or Web Store URL**:
   - In the Extensions Manager modal (`⌘⌥E`), paste any 32-character Extension ID (`[a-p]{32}`) or full Web Store URL to open its Chrome Web Store page or install it.
3. **Load Unpacked Local Extension Folder**:
   - Click **Load Unpacked Folder…** to pick any directory containing a `manifest.json`.
   - Loaded via Chromium's `extensions::UnpackedInstaller` and tracked in `~/.config/velvy/config.json` under `unpackedExtensions` so unpacked extensions reload cleanly across restarts.

---

## 2. Extension Controls, Popups & Context Menus

- **Sidebar Extension Strip**: Active extensions with browser actions render in the sidebar Action & Extension strip (and inside the Extensions modal) with live icons, tooltips, and badges.
- **Action Popups & Options Pages**: Clicking an extension button opens its native `chrome.action` popup or extension options page; toggling enabled/disabled or uninstalling updates Chromium's `ExtensionRegistrar` immediately.
- **Context Menus**: Extension-registered context menu items integrate with web page right-click menus.
- **Private Windows**: Extensions stay disabled by default in Private (OTR) windows unless explicitly allowed by Chromium profile settings.

---

## 3. Ad Blocker Extension Handoff

- Velvy includes a lightweight native EasyList + EasyPrivacy ad & tracker blocker (`VelvyAdBlocker`).
- If you prefer **uBlock Origin** or **uBlock Origin Lite** from the Chrome Web Store, disable Velvy's built-in Ad Blocker in **Settings (`⌘,`) → Privacy & Security** (or from the URL bar shield menu) so your Chrome Web Store extension has full control with zero conflict.
