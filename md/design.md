# Design & UX — Velvy Browser

Velvy adapts the signature **Arc Browser** and **Zen Browser** macOS aesthetic and keyboard-first workflow for a personal developer & homelab internal-app workstation.

---

## 1. Visual Language & Theme System

- **Frameless Native Vibrancy Window**: `titleBarStyle: 'hiddenInset'`, traffic lights at `{ x: 14, y: 14 }`, macOS `vibrancy: 'under-window'`, and transparent `BaseWindow` `backgroundColor: '#00000000'` so native vibrancy tracks macOS appearance seamlessly.
- **Dark, Light & macOS System Appearance**:
  - Configurable under **Settings (`⌘,`) → General → Appearance** (`'dark' | 'light' | 'system'`, default **`'dark'`**).
  - Syncs `nativeTheme.themeSource` so both Velvy's chrome and web pages (`prefers-color-scheme`) follow the user's selection while content `WebContentsView`s keep the standard `#ffffff` HTML canvas.
  - Implemented via semantic CSS custom properties (`--velvy-*`) and Tailwind v4 color variable remapping in [`src/renderer/shared/styles.css`](../src/renderer/shared/styles.css) driven by `html[data-theme="light" | "dark"]`.
  - **Solid Light Mode Surfaces**: `--velvy-surface-glass: #ffffff`, `--velvy-sidebar: #eef1f7`, and `--velvy-sidebar-solid: #f3f5fa` are intentionally solid opaque in Light Mode to prevent Chromium subpixel text fringing on transparent `WebContentsView`s.
  - **WCAG Contrast**: Light Mode applies gamma-adjusted muted text/placeholder opacities, deeper remapped accent tokens (`indigo`, `emerald`, `amber`, `rose`, `sky`, `cyan`, `purple`, `fuchsia`), a dedicated `--velvy-switch-off` switch track token, and pure-white ink on solid primary buttons (`bg-indigo-600`, `bg-emerald-700`).
- **Selectable macOS App Icons**:
  - Configurable under **Settings (`⌘,`) → General → App Icon** with instant live macOS Dock updates via [`src/main/app-icon.ts`](../src/main/app-icon.ts).
  - Three curated squircle icons: **Warm Sunset** (`warm-sunset`, default — compiled into `resources/icon.icns`), **Velvet Ribbon** (`velvet-ribbon`), and **Luminous Glass** (`luminous-glass`).
  - Runtime 512px Dock PNGs live in `resources/icons/*.png` (packaged in `electron-builder.yml` `files`); 160px renderer previews live in `src/renderer/shared/icons/*.png`.
- **Bezel-less Edge-to-Edge Viewport**: Active `WebContentsView`s span edge-to-edge (`FRAME_PADDING = 0`, `setBorderRadius(0)`) with zero outer border or frame padding.

---

## 2. Minimalist Home Screen (`WelcomeCanvas`) & Clean First Install

- **Clean First Install**: Default Spaces (`Work` and `Personal`) start completely clean with `favorites: []`, `pinned: []`, and `bookmarks: []` (zero pre-pinned sites).
- **Minimal Home Canvas** ([`src/renderer/shell/components/WelcomeCanvas.tsx`](../src/renderer/shell/components/WelcomeCanvas.tsx)): Displays only:
  1. `Velvy / <Space Name>` heading over a subtle Space-accent radial wash.
  2. Quick **Command Bar (`⌘T`)** trigger button.
  3. **Space Favorites** grid (or empty state with `+ Add Favorite`).
  *(Intentionally omits top Space icon badges, session partition pills, bottom action pills, and engine version footers to keep new tabs distraction-free.)*

---

## 3. Sidebar Layout & States

### Expanded Sidebar (Default `248px`, resizable `190px–400px`)
Top-to-bottom anatomy:
1. **Window Drag & Navigation Strip**: Clears traffic lights (`76px`), hosts Sidebar Collapse (`⌘.`), Back, Forward, and Reload (Shift+Click for Hard Reload).
2. **Arc Address Pill**: Displays host + HTTPS lock icon + **Ad & Tracker Blocker shield** (on public hosts, showing live blocked count) + **Password Vault key** (when matching logins exist or a login form is detected) + one-click Copy URL (`⌘⇧C`). Clicking opens the Command Bar pre-filled with the current URL (`⌘L`).
3. **Action & Extension Strip**: Compact row with **IDE/Std Shortcut Mode badge**, **Split View toggle**, **Chrome DevTools toggle**, live `<browser-action-list>` Chrome Extension icons, **Bookmarks sidebar view toggle**, and the Extensions Manager button.
4. **Favorite App Grid (3-column tiles)**: Always-visible app slots (`⌘1`–`⌘9`) with live green/accent status dots when mounted, clickable audio mute toggle when audible, IDE badge when passthrough is active, drag-and-drop reordering, Option+Click for Split View, and right-click context menu.
5. **Active Split View Banner** (conditional): Shows Left & Right pane titles, active focus highlight, Swap Panes, and Close Split buttons.
6. **Pinned Tabs & Folders**: Persistent bookmarks organized into collapsible folders, with drag-and-drop reordering, inline rename, and right-click context menu.
7. **Today Tabs**: Ephemeral session tabs with `+ New Tab (⌘T)`, `Reopen` (`⌘⇧T`), `Clear` inactive tabs, drag-and-drop reordering, middle-click close, hover **Sleep** / **Close** actions, and right-click context menu (including Move to Space, Pin, Promote to Favorite, Save to Bookmarks, Ad Blocker toggle, Rename). Renamed tabs keep their persistent `customTitle` across navigations.
8. **Downloads Drawer** (conditional): Bottom tray displaying active/completed downloads (ideal for `sftpgo`), determinate & indeterminate progress bars, Cancel, Open, and Reveal in Finder.
9. **Space Switcher Footer**: Horizontal icon strip for instant Space switching (right-click to edit) + Add Space, Keyboard Shortcuts `?`, and Settings gear.

### Collapsed Sidebar & Hover-to-Peek
- Collapsing/expanding (`⌘.` in Normal Mode & Shell/Overlay; `⌘⌥.` in IDE Mode so `code-server` retains `⌘.` Quick Fix) hides the sidebar **without any top bar** and hides macOS traffic lights via `BaseWindow.setWindowButtonVisibility(false)`.
- Moving the cursor to the left `6px` edge triggers **Hover-to-Peek** (configurable in Settings), smoothly sliding the sidebar and traffic lights back into view until the pointer leaves.

---

## 4. Tab Closing Order, Split View & Glance

- **Closest-Opened Tab Fallback** ([`src/shared/tab-order.ts`](../src/shared/tab-order.ts)): Closing an active tab selects the closest **awake** tab in sidebar order (Favorites → Pinned → Today); ties always resolve upward so consecutive `⌘W` presses behave predictably.
- **2-Pane Split View**:
  - Horizontal per-Space Split View (`activeTabId` Left, `splitRightTabId` Right) separated by a `4px` draggable divider.
  - Dragging the divider activates the transparent Layer 3 pointer-capture plane so fast mouse movement across `code-server` and `sftpgo` never drops events.
  - Clicking either pane updates `focusedPane` (`left` / `right`) so Back/Forward, Reload, Find, Zoom, DevTools, and Close target the active pane.
- **Glance Link Preview** ([`src/renderer/overlay/components/GlanceOverlay.tsx`](../src/renderer/overlay/components/GlanceOverlay.tsx)):
  - Right-click any link → **Open Link in Glance** opens a floating native `WebContentsView` card over a dimmed backdrop without navigating away from your current tab.
  - Header bar includes Back/Forward/Reload, Favicon/Title/Host, Mute toggle, Ad Blocker shield, Copy URL, Open in Split View, **Expand** to full tab, and Close (`Esc` or backdrop click).

---

## 5. Floating Command Bar, Space Page Switcher & Settings

- **Space Page Switcher (`⌃Tab` / `⌃⇧Tab`)**: Floating HUD following exact sidebar order for the active Space — open Favorites at top, followed by Pinned tabs/folders and Today tabs. Release `Ctrl` or press `Enter` to switch; `Shift+Enter` or `Option+Click` opens in Split View. Works in both Normal and IDE Mode.
- **Command Bar (`⌘T` / `⌘L`)**: Unifies direct internal URL/port navigation (`:8080`, `localhost:8080`, `192.168.1.5:8443`, `sftp.internal`), configurable web search, Space Favorites, built-in browser commands, and recent URLs. *(Open pages are omitted from `⌘T` / `⌘L` in favor of `⌃Tab`, and shown when picking a Split View pane.)*
- **Settings (`⌘,`)**: 7-tab workspace modal — **General** (Default Browser, Appearance, App Icon, Search Engine, Hover-to-Peek, Auto-Sleep, IDE URL Patterns), **Shortcuts** (interactive chord recorder with conflict warnings), **Passwords** (local Keychain vault), **Space Routing**, **Modified Pages**, **Privacy & Security** (Ad Blocker, Site Permissions, Space Cookies/Cache, Trusted TLS Certs), and **About & Engine** (triple-click the Settings gear badge in the modal header to toggle the full Tech Stack & live npm update checker).
