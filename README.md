# Velvy

**Velvy** is an open-source, native **Chromium-compiled**, Arc/Zen-inspired **macOS Apple Silicon (`arm64`)** desktop browser built for developers and self-hosters who live in web apps (`code-server`, `sftpgo`, Grafana, Portainer, Proxmox, GitHub, Google Workspace, etc.) — with isolated Spaces, Glance previews, a local Keychain-encrypted password vault, a built-in **Inspect API** panel, and native Chrome Web Store extensions.

Built directly on **Chromium (macOS arm64 C++23)** with a **React**, **Tailwind CSS v4**, **TypeScript 7**, and **Vite 8** WebUI (`chrome://velvy`) — packaged into a standalone `/Applications/Velvy.app` that requires **zero Node.js at runtime**.

---

## Key Features

- **Arc & Zen-Inspired macOS Workspace**
  - Frameless native vibrancy window with a configurable **Window Bezel** (default **With Bezel** with adjustable `2px`–`10px` thickness & concentric Apple corners, or **Bezel-less** edge-to-edge mode), **Dark / Light / System** appearance modes (Dark default), and selectable macOS Dock **App Icons** (`Warm Sunset`, `Velvet Ribbon`, `Luminous Glass`).
  - Collapsible sidebar (`⌘.`) with smooth Helium-style floating **Hover-to-Peek** (never resizes the webpage underneath), Space-tinted accents, drag-and-drop reordering, Favorites grid (`⌘1`–`⌘9`), Pinned folders, nested Bookmark folders (with Expand/Collapse All), Today tabs, and Reopen Closed Tab (`⌘⇧T`).
  - **Sticky `⌃Tab` Switcher**: Opens with live per-tab RAM usage, supports `Tab` cycling and regex filtering across open pages and sleeping Favorites/Pinned tabs.
  - **Glance Preview**: Right-click any link → **Open Link in Glance** to preview pages in a floating native overlay without losing your current tab, with 1-click Expand to Tab or Open in Split View.
  - **Minimal Home Screen & Clean First Install**: New Spaces start uncluttered with zero pre-pinned links; the Home canvas keeps focus on `Velvy / <Space>`, the Command Bar trigger, and your Space Favorites.
  - **Floating Command Bar** (`⌘T` / `⌘L`) with configurable default search engine (Google, DuckDuckGo, Brave, Bing, Kagi, Perplexity, or custom `%s`) and optional live search suggestions (never sent for URLs, internal hosts, or Private windows).
  - **Multiple Windows (`⌘N`), Private Browsing (`⌘⇧N`) & Browsing History (`⌘Y`)**: Ephemeral in-memory **Private Windows** cleared on close, and searchable local **Browsing History**.
  - **2-Pane Split View** & **Link Hover URL Preview**: Pair editors, dashboards, or previews side-by-side (with Arc-style pair parking/restoration), plus subtle bottom-corner URL previews on link hover.
- **Developer & Self-Hosted App Ergonomics**
  - **Dedicated Inspect API**: Right-click any page → **Inspect API** (directly below **Inspect**) to capture exclusively HTTP API (`Fetch`/`XHR`/JSON/GraphQL), WebSocket frames, and Server-Sent Events (SSE) with zero static asset noise. Dockable Right (default), Bottom, or Left, or Detachable into its own window, with resizable list/detail split and sticky `Request` · `Response` · `Body`/`Frames`/`Events` tabs.
  - **Full IDE Shortcut Passthrough Mode**: On `code-server` / IDE tabs, every shortcut except `⌘Q` (Quit Velvy) passes straight through to the IDE page.
  - **Self-Signed TLS Trust Manager & HTTP Basic Auth**: SHA-256 fingerprint inspection, permanent per-host allowlist, and optional macOS Keychain storage for reverse-proxied apps.
  - **Visual Element Hider**: Right-click → **Remove an Element…** (works on strict CSP/Trusted-Types pages and inside iframes) to persistently hide clutter per host.
  - **Downloads Drawer & Folder Controls**: Bottom downloads tray with progress, pause/cancel, Reveal in Finder, and configurable download folder / "Ask where to save".
  - **Bookmarks HTML & Passwords CSV Import/Export**: Standard Netscape HTML bookmark tree import/export and Chrome/Safari/Firefox/Bitwarden-compatible CSV password import/export.
  - **GitHub Releases + Local Updater**: In-app SHA-256-verified self-updater from GitHub Releases (plus hidden 3-click Settings gear Local Velvy Updater for `.zip`/`.dmg`/`.app` testing).
- **Security, Privacy & Local Password Vault**
  - **Native Google Sign-In & Chrome Web Store**: Direct Chromium engine means Google accounts, Chrome Web Store extensions, and Chrome DevTools work natively.
  - **Built-in Native C++ Ad & Tracker Blocker**: EasyList + EasyPrivacy network blocking + cosmetic CSS hiding, auto-skipping localhost & LAN apps, with per-site toggle or global disable.
  - **Local Password Manager (`⌘⇧\`)**: Encrypted locally at `~/.config/velvy/passwords.enc.json` (`0o600`) with AES-256-GCM + macOS Keychain master key and Touch ID unlock, isolated-world autofill, concealed clipboard auto-clear (30s), and built-in password generator.
  - **Per-Host Site Settings, Permissions, Secure DNS (DoH) & Popup Prevention**: URL bar Site Info popover + Settings → Site Settings synced live with Chromium `HostContentSettingsMap`, configurable DoH provider, and global/per-site automatic new-tab blocker.

---

## Quick Start (Build from Source)

> **Requirements**: macOS on Apple Silicon (`arm64`), Xcode Command Line Tools, `depot_tools` (`~/depot_tools`), and Node.js 22.12+ on your build machine. The resulting `Velvy.app` is completely standalone and does not require Node.js at runtime.

```bash
# 1. Inspect the technology stack & live versions
./tech-stack.sh

# 2. Install WebUI toolchain dependencies
npm install

# 3. Fetch pinned upstream Chromium source once (stored outside repo at ~/ark/velvy-chromium)
npm run chromium:fetch

# 4. Build standalone macOS Apple Silicon app (Velvy.app + .dmg + .zip + manifest)
npm run chromium:build

# 5. Fast daily UI dev loop (Vite watch + live VELVY_UI_DIR, zero C++ rebuild)
./.taskfile run

# 6. Run automated isolated Chromium regression test suite
./.taskfile test
```

### Installing Unsigned Builds on macOS

Because self-built / GitHub community builds are ad-hoc signed without a paid Apple Developer ID, strip the quarantine attribute once after copying `Velvy.app` into `/Applications/`:

```bash
xattr -cr /Applications/Velvy.app
```

*(Bundle identifier: `studio.supervise.velvy`.)*

---

## Local Data & Configuration

Velvy is **100% local-first** with no analytics, telemetry, or account requirement:

| Path | Purpose |
| --- | --- |
| `~/.config/velvy/config.json` | Spaces, Favorites, Pinned tabs, Bookmarks, shortcuts, TLS allowlist, site permissions & Space routing rules (`0o600`, atomic writes) |
| `~/.config/velvy/history.json` | Local Browsing History (`0o600`, atomic writes; Private windows excluded) |
| `~/.config/velvy/passwords.enc.json` | Local AES-256-GCM password vault encrypted with macOS Keychain master key (`0o600`) |
| `~/.config/velvy/credentials.enc.json` | Optional saved HTTP Basic Auth credentials (`0o600`) |
| `~/Library/Application Support/VelvyChromium/` | Native Chromium profile storage, cookies, cache, and Chrome Web Store extensions |

---

## Documentation

- [`AGENTS.md`](./AGENTS.md) — Orientation & architectural invariants for AI coding agents
- [`md/architecture.md`](./md/architecture.md) — Native Chromium 3+1 layer WebUI & C++ host architecture
- [`md/technology.md`](./md/technology.md) — Tech stack, versions, and engineering decisions
- [`md/design.md`](./md/design.md) — Arc/Zen-inspired UI/UX, themes, Inspect API & shortcuts
- [`md/extensions.md`](./md/extensions.md) — Native Chrome Extensions & Chrome Web Store integration
- [`md/internal-apps.md`](./md/internal-apps.md) — `code-server`, `sftpgo`, TLS certs, Basic Auth & `config.json`
- [`md/development.md`](./md/development.md) — Fast Chromium dev workflow, packaging & automated E2E testing
