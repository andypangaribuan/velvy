# Velvy

**Velvy** is an open-source, Chromium-based, Arc/Zen-inspired **macOS Apple Silicon (`arm64`)** desktop browser built for developers and self-hosters who live in web apps (`code-server`, `sftpgo`, Grafana, Portainer, Proxmox, GitHub, etc.) — with isolated Spaces, Glance previews, a local Keychain-encrypted password vault, and full Chrome Extension support.

Built with modern **Electron (`BaseWindow` + `WebContentsView`)**, **Chromium**, **React**, **Tailwind CSS v4**, **TypeScript 7**, and **Vite 8** — packaged into a standalone `/Applications/Velvy.app` that requires **zero Node.js at runtime**.

---

## Key Features

- **Arc & Zen-Inspired macOS Workspace**
  - Frameless native vibrancy window with a configurable **Window Bezel** (default **With Bezel** featuring a draggable top bezel & rounded pages, or optional **Bezel-less** edge-to-edge mode), **Dark / Light / System** appearance modes (Dark default), and selectable macOS Dock **App Icons** (`Warm Sunset`, `Velvet Ribbon`, `Luminous Glass`).
  - Collapsible sidebar (`⌘.`, or `⌘⌥.` in IDE Mode) with hover-to-peek, Space-tinted accents, drag-and-drop reordering, Favorites grid (`⌘1`–`⌘9`), Pinned folders, Bookmarks, Today tabs, and Reopen Closed Tab (`⌘⇧T`).
  - **Glance Preview**: Right-click any link → **Open Link in Glance** to preview pages in a floating native overlay without losing your current tab, with 1-click Expand to Tab or Open in Split View.
  - **Minimal Home Screen & Clean First Install**: New Spaces start uncluttered with zero pre-pinned links; the Home canvas keeps focus on `Velvy / <Space>`, the Command Bar trigger, and your Space Favorites.
  - **Floating Command Bar** (`⌘T` / `⌘L`) with configurable default search engine (Google, DuckDuckGo, Brave, Bing, Kagi, Perplexity, or custom `%s`) and optional live search suggestions (Main-Process `net.fetch`, never sent for URLs, internal hosts, or Private windows).
  - **Multiple Windows (`⌘N`), Private Browsing (`⌘⇧N`) & Browsing History (`⌘Y`)**: Open multiple Velvy windows across displays, launch ephemeral in-memory **Private Windows** cleared on close (zero history, cookies, or session persistence), and search or clear local **Browsing History** grouped by time.
  - **2-Pane Split View** & **Link Hover URL Preview**: Pair editors, dashboards, or previews side-by-side, with subtle bottom-corner URL previews on link hover across tabs and Glance.
- **Isolated Spaces & Auto-Routing**
  - Each Space runs in its own persistent Chromium session (`persist:space-<id>`) so you can stay signed into separate work, personal, or homelab accounts simultaneously.
  - **Space Auto-Routing (Air Traffic Control)**: Automatically route matching URL patterns into a target Space when opening links.
  - **Auto-Sleep Idle Tabs**: Free RAM on inactive Today tabs, with configurable **Prevent / Allow** policies for **Favorite** and **Pinned** pages (plus per-item **Prevent Auto-Sleep** and manual **Sleep Tab** right-click actions) while keeping active, split-view, and audible tabs awake.
- **Developer & Self-Hosted App Ergonomics**
  - **IDE Shortcut Passthrough Mode**: Automatically passes `⌘W`, `⌘P`, `⌘F`, and `⌘K` straight to `code-server` / VS Code Web while keeping Velvy controls on `⌘⌥` chords.
  - **Self-Signed TLS Trust Manager**: SHA-256 fingerprint inspection, permanent per-host allowlist, and certificate-rotation warnings.
  - **HTTP Basic Auth + SSO Popups**: Optional macOS Keychain storage + clean OAuth/OIDC popup handling.
  - **Visual Element Hider**: Right-click → **Remove an Element…** to persistently hide clutter per host.
  - **Downloads Drawer & Folder Controls**: Bottom downloads tray with progress, pause/cancel, and Reveal in Finder, plus configurable default download folder and optional **"Ask where to save each file"** toggle in **Settings → General**.
  - **Bookmarks HTML & Passwords CSV Import/Export**: Standard Netscape HTML bookmark import/export per Space and Chrome/Safari/Firefox/Bitwarden-compatible CSV password import/export.
- **Security, Privacy & Local Password Vault**
  - **Built-in Ad & Tracker Blocker**: Powered by `@ghostery/adblocker` (EasyList + EasyPrivacy + cosmetic ad-box hiding, cached locally, auto-skips localhost & LAN apps). Right-click any sidebar item or page (or click the URL bar shield) to toggle per site, or disable globally in one click if you prefer uBlock Origin from the Chrome Web Store.
  - **Local Password Manager (`⌘⇧\`)**: Encrypted locally at `~/.config/velvy/passwords.enc.json` (`0o600`) via Electron `safeStorage` (macOS Keychain) with lazy on-demand unlock, exact `host[:port]` matching, HTTPS→HTTP downgrade blocking, isolated-world autofill with TOCTOU host verification, macOS concealed clipboard auto-clear (30s), and a built-in password generator. No cloud sync, no telemetry.
  - **Per-Host Site Permissions & Private Network Access**: Interactive prompts and revocation controls for camera, microphone, screen sharing (macOS ScreenCaptureKit), notifications, clipboard, geolocation, public-origin local-network access (internal/LAN hosts auto-allowed), and external protocol links (displaying the exact target URL and scheme).
  - **Chrome Extension Support**: Direct Chrome Web Store installs (`chromewebstore.google.com`), install by Extension ID/URL, load unpacked extensions, interactive optional-permission prompts, and native `<browser-action-list>` toolbar icons & popups.

---

## Quick Start (Build from Source)

> **Requirements**: macOS on Apple Silicon (`arm64`) and Node.js 22.12+ on your build machine. The resulting `Velvy.app` is completely standalone and does not require Node.js at runtime.

```bash
# 1. Inspect the exact technology stack & live Chromium/Electron versions
./tech-stack.sh

# 2. Install dependencies
npm install

# 3. Run in development mode (Vite HMR)
npm run dev

# 4. Typecheck & build standalone macOS Apple Silicon app
npm run typecheck
npm run package:dir   # -> release/mac-arm64/Velvy.app
npm run package:mac   # -> release/mac-arm64/Velvy.app + release/Velvy-<ver>-arm64.dmg
```

### Installing Unsigned Builds on macOS

Because self-built / GitHub community builds are **not signed with a paid Apple Developer ID** (`identity: null`), macOS Gatekeeper may show *"Velvy is damaged and can't be opened"* if downloaded via a browser. After copying `Velvy.app` into `/Applications/`, strip the quarantine attribute once:

```bash
xattr -cr /Applications/Velvy.app
```

*(Bundle identifier: `studio.supervise.velvy`.)*

---

## Local Data & Configuration

Velvy is **100% local-first** with no analytics, telemetry, or account requirement:

| Path | Purpose |
| --- | --- |
| `~/.config/velvy/config.json` | Spaces, Favorites, Pinned tabs, shortcuts, TLS allowlist, site permissions & Space routing rules (`0o600`, atomic writes) |
| `~/.config/velvy/history.json` | Local Browsing History (`0o600`, atomic writes; Private windows excluded) |
| `~/.config/velvy/passwords.enc.json` | Local password vault encrypted via macOS Keychain (`0o600`) |
| `~/.config/velvy/credentials.enc.json` | Optional saved HTTP Basic Auth credentials encrypted via macOS Keychain (`0o600`) |
| `~/.config/velvy/adblocker-engine-*.bin` & `adblocker-meta-*.json` | Cached EasyList/EasyPrivacy binary filter engine & update metadata (`0o600`) |
| `~/.config/velvy/extensions/` | Installed Chrome Web Store extensions |

---

## Documentation

- [`AGENTS.md`](./AGENTS.md) — Orientation & architectural invariants for AI coding agents
- [`md/architecture.md`](./md/architecture.md) — 3-layer `BaseWindow` + `WebContentsView` architecture
- [`md/technology.md`](./md/technology.md) — Tech stack, versions, and engineering tradeoffs
- [`md/design.md`](./md/design.md) — Arc/Zen-inspired UI/UX and keyboard shortcuts
- [`md/extensions.md`](./md/extensions.md) — Chrome Extensions integration & packaging
- [`md/internal-apps.md`](./md/internal-apps.md) — `code-server`, `sftpgo`, TLS certs, Basic Auth & `config.json`
- [`md/development.md`](./md/development.md) — Dev workflow, packaging & troubleshooting
