# Internal Applications, Privacy & Configuration — Velvy Browser

Velvy is engineered for daily personal use with internal self-hosted services (`code-server`, `sftpgo`, Grafana, Portainer, Proxmox, Authentik, reverse-proxied homelab apps) alongside everyday web browsing.

---

## 1. `code-server` & IDE Shortcut Passthrough Mode (`appMode`)

Standard browsers break web-based IDEs because macOS accelerators hijack `Cmd+W` (closing your editor tab), `Cmd+P`, `Cmd+Shift+P`, `Cmd+K`, `Cmd+F`, `Cmd+B`, and `Cmd+.` (Quick Fix).

Velvy solves this in [`electron/main/shortcut-manager.ts`](../electron/main/shortcut-manager.ts), [`electron/main/index.ts`](../electron/main/index.ts), and [`chromium/src/velvy/velvy_browser_host.cc`](../chromium/src/velvy/velvy_browser_host.cc):
- The native macOS Application Menu omits global `Cmd+W`, `Cmd+P`, `Cmd+F`, `Cmd+R`, `Cmd+L`, `Cmd+T`, `Cmd+.`, `Cmd+H`, `Cmd+M`, and `Ctrl+Cmd+F` accelerators (retaining `Cmd+Q` to quit and native Edit actions).
- All browser shortcuts are routed through `webContents.on('before-input-event')` (Electron) and `VelvyBrowserHost` (`HandleNativeKeyEvent` / `OverrideReservedCommand` / `HandleUnhandledKeyboardEvent` in Chromium) using physical key matching.
- When a tab has **`appMode: true`** ("IDE Mode") and has focus (with no Velvy overlay/Glance open):
  - **Every keyboard shortcut except `⌘Q` (Quit Velvy)** passes **100% untouched** to `code-server` — including `⌃Tab`, `⌃⇧Tab`, `⌘W`, `⌘T`, `⌘P`, `⌘F`, `⌘.`, `⌘H`, `⌘M`, `⌘N`, `⌘,`, `⌘1..9`, and `⌘⌥*` chords.
  - Clicking the Sidebar (or Hover-to-Peek Sidebar when collapsed) focuses Velvy's shell so Velvy shortcuts and controls work again, and clicking the `>_ IDE` badge toggles IDE Mode off.
  - Outside IDE Mode (Normal Mode and Shell/Overlay), plain `⌘.` collapses/expands the sidebar directly, `⌃Tab` / `⌃⇧Tab` opens the Space Page Switcher, and all `⌘⌥*` alternate chords remain available.
- **Auto-Activation**: Any URL matching `defaultAppModePatterns` in `config.json` (default: `["code-server", "vscode", ":8080", ":8443/code"]`) or any Favorite with `appMode: true` enables IDE Mode automatically.
- **Keep-Alive**: Favorites default to `keepAlive: true`, preserving WebSocket connections and integrated terminals when switching tabs or Spaces.

---

## 2. `sftpgo` & Safe File Downloads

- Native macOS file pickers for multi-file uploads work natively in Chromium.
- [`electron/main/download-manager.ts`](../electron/main/download-manager.ts) hooks `will-download` on every Space & Private session, saves deduplicated files into the configured `downloadDir` (default `~/Downloads`), or shows the native macOS Save As dialog (`item.setSaveDialogOptions`) when `askWhereToSave: true`, and drives the sidebar **Downloads Drawer** (determinate/indeterminate progress, Cancel, Open, Reveal in Finder; Private window downloads stay isolated and clear on window close).
- `sanitizeDownloadFilename()` strips path traversal (`../`), leading dots (`.zshrc`, `.`, `..`), ASCII control chars, Unicode BiDi spoofing overrides (`\u202A–\u202E`, `\u2066–\u2069`), and over-long stems (`<= 180` chars), releases finished `DownloadItem` handles on `'done'`, and bounds retained completed entries to 50.

---

## 3. Self-Signed TLS / Internal CA Certificates

Managed by [`electron/main/cert-manager.ts`](../electron/main/cert-manager.ts):
- Intercepts Chromium's `certificate-error` event on internal HTTPS services (`*.local`, `*.internal`, `*.ts.net`, LAN IPs).
- Displays a Layer 3 modal with **Host**, **TLS Error**, **Subject**, **Issuer**, **Valid Until**, and **SHA-256 Fingerprint**.
- Options: **Trust Permanently** (pins `{ host, fingerprint, ... }` in `config.json`), **Trust This Session** (memory-only), or **Cancel**.
- **Fingerprint Rotation Protection**: If a previously trusted host presents a *different* SHA-256 fingerprint, Velvy refuses auto-trust and displays a prominent red rotation warning before accepting the new certificate.

---

## 4. HTTP Basic Auth & Internal SSO Popups

- **HTTP Basic Auth**: Reverse-proxied services triggering Electron's `login` event open a Layer 3 modal with optional **macOS Keychain persistence** (encrypted asynchronously via Electron `safeStorage` into `~/.config/velvy/credentials.enc.json`, mode `0o600`).
- **SSO / OAuth Popups**: `setWindowOpenHandler` opens popup windows (`width=/height=` features, `new-window`, or opener `about:blank` popups) sharing the Space session partition so Authentik, Authelia, Keycloak, GitHub, and Google OAuth flows complete cleanly via `window.opener`. Child popups inherit navigation & external-protocol hardening via `did-create-window`.

---

## 5. Site Permissions & Private Network Access (PNA)

Managed by [`electron/main/cert-manager.ts`](../electron/main/cert-manager.ts):
- **Auto-Allowed Safe Capabilities**: `fullscreen`, `clipboard-sanitized-write`, `mediaKeySystem`, and `pointerLock`.
- **Private Network Access (`local-network`, `local-network-access`, `loopback-network`)**: Auto-allowed **only** for internal/local/LAN origins (`isInternalOrLocalHostname()`) and `chrome-extension://` so `code-server`, Grafana, and homelab apps work effortlessly while public internet sites cannot silently probe `localhost` or LAN services without explicit user consent.
- **Interactive Per-Host Prompts**: `media` (Camera/Microphone with coalesced `mediaTypes` union), `display-capture` (macOS ScreenCaptureKit), `notifications`, `clipboard-read`, `geolocation`, public-origin `local-network`, and `openExternal`.
- **Strict `"Allow Once"` & External Protocol Protection**: `"Allow Once"` grants only the current prompt (never elevates to session-wide permission). `openExternal` prompts (`mailto:`, `tel:`, `vscode:`, `cursor:`, `slack:`, `zoommtg:`, `sftp:`, `ssh:`, etc.) display the exact target URL and scheme badge, never coalesce distinct URLs, and never persist blanket `"Always Allow"` rules.

---

## 6. Built-in Ad & Tracker Blocker (`@ghostery/adblocker`)

Managed by [`electron/main/ad-blocker.ts`](../electron/main/ad-blocker.ts):
- Blocks network ad/tracker requests using EasyList + EasyPrivacy (`ads-and-trackers` default, or `ads-only`) plus optional cosmetic CSS (`insertCSS`) with zero preload scripts.
- Automatically bypasses all `localhost`, loopback, RFC 1918/4193/6598 (LAN/Tailscale/IPv6/IPv4-mapped IPv6), single-label intranet hostnames, Chrome extensions, and Chrome Web Store infrastructure.
- Caches serialized binary filter engines locally at `~/.config/velvy/adblocker-engine-<mode>.bin` (`0o600`) with 7-day background refresh.
- Disabling globally detaches `ses.webRequest.onBeforeRequest(null)` on every Space session so Chrome Web Store blockers (`uBlock Origin`) run cleanly with zero conflict.

---

## 7. Local Password Vault (`⌘⇧\`)

Managed by [`electron/main/password-store.ts`](../electron/main/password-store.ts) and [`electron/main/password-autofill.ts`](../electron/main/password-autofill.ts):
- Stored locally at `~/.config/velvy/passwords.enc.json` (`0o600`, atomic temp+rename) encrypted via Electron's async `safeStorage` (macOS Keychain). Never synced to any cloud.
- **Automatic Save / Update Password Prompt**: Watches visible login forms inside isolated V8 world `991` (supporting both password-only apps like `code-server` and standard username+password / SPA forms). After successful login (skipped on wrong-password reloads, identical already-saved passwords, Private windows, and ignored hosts), displays a floating top-right **Save password?** / **Update password?** card with **Save** (or **Update**), **Not Now**, and **Never** (persisted in `ignoredPasswordHosts` and removable anytime under **Settings → Passwords → Never Saved Sites**). Plaintext passwords stay strictly in Main Process memory until saved or dismissed and are never included in snapshot broadcasts.
- **Inline Autofill Popover**: When focusing or opening a login form (including autofocused fields like `code-server`'s `/login`), Velvy anchors a non-intrusive Closed Shadow DOM (`world 991`) popover directly under the input offering 1-click **Fill** for matching saved logins (or 1-click **Unlock Vault & Autofill** when the encrypted vault on disk is still locked) without ever exposing plaintext passwords to the page DOM. Supports mouse click, `↓`/`↑` + `Enter`, `Esc`, and auto-hides the moment you start typing manually; manual triggers (`⌘⇧\`, URL bar Key icon, and right-click → **Autofill Password**) also remain available.
- **Lazy On-Demand Touch ID Unlock**: Never accesses macOS Keychain or Touch ID during startup or page load; unlocks only when the user unlocks the vault, autofills, reveals, copies, or explicitly clicks **Save** — prompting native macOS Touch ID (`systemPreferences.promptTouchID('unlock your saved passwords')`) whenever Touch ID hardware is available (falling back cleanly to macOS Keychain on Macs without Touch ID or in clamshell mode). Can be re-locked anytime from **Settings → Passwords**.
- **Strict Matching & Anti-Downgrade**: Enforces exact `host[:port]` equality and blocks HTTPS → HTTP credential downgrade. Isolated-world (`991`) autofill re-verifies `window.location.host` and `window.location.protocol === 'https:'` right before filling, supports open Shadow DOM forms, and skips navbar search inputs.
- **Concealed Clipboard Copy**: Copies passwords atomically using Electron 45's `clipboard.write([new ClipboardItem(...)])` with macOS `org.nspasteboard.ConcealedType` + `org.nspasteboard.TransientType` markers and auto-clears the clipboard after 30 seconds (or window close) if unchanged.
- **CSV Import & Export** ([`electron/main/data-transfer.ts`](../electron/main/data-transfer.ts)): RFC 4180 CSV parser supporting Chrome, Safari, Firefox, Edge, Brave, Arc, Bitwarden, and 1Password exports (imported in a single atomic encrypted `upsertMany` write) and Chrome-compatible CSV export (`0o600`) gated behind an explicit unencrypted-export warning dialog.
- **Bookmarks HTML Import & Export**: Standard Netscape `NETSCAPE-Bookmark-file-1` HTML import (strictly allowing only `http:`/`https:` URLs with duplicate filtering) and export per Space via **Settings → General** or the Bookmarks sidebar header.

---

## 8. Session Restore, Auto-Sleep, Space Routing & `config.json`

- **Sleep-on-Relaunch Session Restore**: Open **Today** and **Pinned** tabs across all Spaces save to `sessionRestore` and restore on launch in sleeping state (`isSleeping: true`, zero views mounted) until clicked or selected via `⌃Tab`.
- **Favorites Stay Closed**: **Favorite** apps are excluded from `sessionRestore` and stay closed on launch until explicitly opened (`⌘1`–`⌘9` or click).
- **Configurable Idle Auto-Sleep (`autoSleepMinutes`, `autoSleepFavorites`, `autoSleepPinned`)**: Defaults to `10` minutes (`0` disables) with `autoSleepFavorites: false` and `autoSleepPinned: false` (both toggleable between **Prevent** and **Allow** in **Settings → General**). Active, split-view, and audible tabs never auto-sleep. When **Allow** is enabled for Favorite and/or Pinned pages, right-clicking any Favorite or Pinned item adds a persistent **Prevent Auto-Sleep** checkbox (`preventAutoSleep`) to exempt specific apps (like `code-server`). Right-clicking an awake Favorite also offers **Sleep Tab** for manual sleeping.
- **Space Auto-Routing (`spaceRoutingRules`)**: Matches host-only wildcards (`*.internal` — checked strictly against host/hostname, never query strings), URL/path wildcards (`https://github.com/myorg/*`), or substrings to route links into their target Space.
- **Persistent Page Element Removal (`pageModifications`)**: Right-click any page → **Remove an Element…** launches an isolated Shadow DOM (`992`) picker (`↑`/`↓` parent/child, `Esc` cancel). Sanitized selectors save per host and re-apply via `insertCSS(..., { cssOrigin: 'user' })`.
- **Built-in Secure DNS / DNS-over-HTTPS (`secureDns`)** ([`src/shared/dns.ts`](../src/shared/dns.ts)): Chrome-style **DNS Provider** selector in **Settings → Privacy & Security** backed by Chromium's `app.configureHostResolver(...)` (applies live with zero restart). Supports **Use secure DNS** toggle (`off` / `automatic` / `secure`), **OS default (when available)**, built-in RFC 8484 DoH presets (**Cloudflare 1.1.1.1**, **Google Public DNS**, **Quad9 9.9.9.9**, **OpenDNS**, **NextDNS**, **AdGuard DNS**, **CleanBrowsing Family Filter**), and **Custom** `https://` DoH template URL(s) with strict RFC 8484 validation and safe automatic fallback if empty/invalid.
- **Customizable Keyboard Shortcuts (`shortcuts`)**: Override any Universal or Normal shortcut in **Settings (`⌘,`)** or `config.json` (`""` unbinds).

All config is written atomically (`0o600`) by [`electron/main/config-store.ts`](../electron/main/config-store.ts):

```json
{
  "schemaVersion": 1,
  "activeSpaceId": "space-work",
  "appIcon": "warm-sunset",
  "theme": "dark",
  "windowBezel": true,
  "windowBezelWidth": 6,
  "showScrollbars": true,
  "sidebarWidth": 248,
  "sidebarCollapsed": false,
  "hoverPeekEnabled": true,
  "autoSleepMinutes": 10,
  "autoSleepFavorites": false,
  "autoSleepPinned": false,
  "searchEngine": "google",
  "customSearchUrl": "",
  "searchSuggestionsEnabled": true,
  "downloadDir": "",
  "askWhereToSave": false,
  "defaultAppModePatterns": ["code-server", "vscode", ":8080", ":8443/code"],
  "shortcuts": {},
  "spaces": [
    {
      "id": "space-work",
      "name": "Work",
      "icon": "💻",
      "accentColor": "#6366f1",
      "partition": "persist:space-work",
      "isolatedSession": true,
      "favorites": [],
      "pinned": [],
      "bookmarks": []
    },
    {
      "id": "space-personal",
      "name": "Personal",
      "icon": "🌐",
      "accentColor": "#10b981",
      "partition": "persist:space-personal",
      "isolatedSession": true,
      "favorites": [],
      "pinned": [],
      "bookmarks": []
    }
  ],
  "spaceRoutingRules": [],
  "trustedCerts": [],
  "sitePermissions": [],
  "adBlocker": {
    "enabled": true,
    "mode": "ads-and-trackers",
    "cosmeticFiltering": true,
    "disabledHosts": []
  },
  "secureDns": {
    "mode": "automatic",
    "provider": "cloudflare",
    "customTemplates": ""
  },
  "pageModifications": [],
  "ignoredPasswordHosts": [],
  "blockNewTabsGlobal": false,
  "blockNewTabsHosts": [],
  "blockNewTabsAllowedHosts": [],
  "unpackedExtensions": [],
  "disabledExtensionIds": [],
  "recentUrls": []
}
```
