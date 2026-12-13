# Design & UX — Velvy Browser

Velvy adapts the signature **Arc Browser** and **Zen Browser** macOS aesthetic and keyboard-first workflow for a personal developer & homelab internal-app workstation.

---

## 1. Visual Language & Theme System

- **Frameless Native Vibrancy Window**: Native macOS `NSWindow` with transparent titlebar (`NSWindowStyleMaskFullSizeContentView`), traffic lights positioned in the top-left of the sidebar, native macOS vibrancy backing (`ApplyVelvyWindowAppearance` in [`chromium/src/velvy/velvy_mac_utils.mm`](../chromium/src/velvy/velvy_mac_utils.mm)), so native translucency tracks macOS appearance seamlessly.
- **Dark, Light & macOS System Appearance**:
  - Configurable under **Settings (`⌘,`) → General → Appearance** (`'dark' | 'light' | 'system'`, default **`'dark'`**).
  - Syncs `NSWindow.appearance` and Chromium's native theme so both Velvy's chrome and web pages (`prefers-color-scheme`) follow the user's selection while content views keep the standard `#ffffff` HTML canvas.
  - Implemented via semantic CSS custom properties (`--velvy-*`) and Tailwind v4 color variable remapping in [`src/renderer/shared/styles.css`](../src/renderer/shared/styles.css) driven by `html[data-theme="light" | "dark"]`.
  - **Solid Light Mode Surfaces**: `--velvy-surface-glass: #ffffff`, `--velvy-sidebar: #eef1f7`, and `--velvy-sidebar-solid: #f3f5fa` are intentionally solid opaque in Light Mode to prevent Chromium subpixel text fringing on transparent WebUI views.
  - **WCAG Contrast**: Light Mode applies gamma-adjusted muted text/placeholder opacities, deeper remapped accent tokens (`indigo`, `emerald`, `amber`, `rose`, `sky`, `cyan`, `purple`, `fuchsia`), a dedicated `--velvy-switch-off` switch track token, and pure-white ink on solid primary buttons (`bg-indigo-600`, `bg-emerald-700`).
- **Selectable macOS App Icons**:
  - Configurable under **Settings (`⌘,`) → General → App Icon** with instant live macOS Dock updates via `ApplyAppIcon` in [`chromium/src/velvy/velvy_mac_utils.mm`](../chromium/src/velvy/velvy_mac_utils.mm).
  - Three curated squircle icons: **Warm Sunset** (`warm-sunset`, default — compiled into `resources/icon.icns`), **Velvet Ribbon** (`velvet-ribbon`), and **Luminous Glass** (`luminous-glass`).
  - Runtime 512px Dock PNGs live in `resources/icons/*.png` (bundled into `Velvy.app/Contents/Resources/icons/`); 160px renderer previews live in `src/renderer/shared/icons/*.png`.
- **Page Scrollbars (`showScrollbars`)**:
  - Configurable live under **Settings (`⌘,`) → General → Page Scrollbars** (`true` **Show** default, or `false` **Hide**).
  - When set to **Hide**, injects user-origin CSS (`scrollbar-width: none !important`, `scrollbar-gutter: auto !important`, and `::-webkit-scrollbar { display: none !important }`) into all active tabs and Glance views, keeping trackpad/mouse-wheel scrolling intact and reverting immediately on toggle.
- **Configurable Window Bezel (`windowBezel` & `windowBezelWidth`)**:
  - Configurable live under **Settings (`⌘,`) → General → Window Bezel** (`true` **With Bezel** default, or `false` **Bezel-less**), with a live **Bezel Thickness** horizontal slider (`2px`–`10px`, default `6px` centered midpoint).
  - **With Bezel (Default)**: Wraps the web viewport in a uniform Space-tinted vibrancy bezel on all four sides (default `6px`, adjustable `2px`–`10px`, with the top bezel acting as a clean `.app-drag` bar) and Apple HIG concentric inner corners (`outerRadius - bezelWidth` = `10px` at default `6px` on macOS 26+ `16px` windows, `6px` on macOS ≤15) with a `0.5px` Retina hairline rim so every corner stays mathematically concentric whether the sidebar is expanded or collapsed.
  - **Bezel-less**: Edge-to-edge full-bleed web viewport (`0px` insets, `0px` corner radius) for power users who prefer zero window frame (e.g. moving windows via macOS `Cmd+Ctrl+Drag`).

---

## 2. Minimalist Home Screen (`WelcomeCanvas`) & Clean First Install

- **Clean First Install**: Default Spaces (`Work` and `Personal`) start completely clean with `favorites: []`, `pinned: []`, and `bookmarks: []` (zero pre-pinned sites).
- **Minimal Home Canvas** ([`src/renderer/shell/components/WelcomeCanvas.tsx`](../src/renderer/shell/components/WelcomeCanvas.tsx)): Displays only:
  1. `Velvy / <Space Name>` heading over a subtle Space-accent radial wash (or `Velvy / Private` with a purple `Private` badge in Private windows).
  2. Quick **Command Bar (`⌘T`)** trigger button.
  3. **Space Favorites** grid (or empty state with `+ Add Favorite`) in normal windows, or a 1-line ephemeral session note in Private windows.
  *(Intentionally omits top Space icon badges, session partition pills, bottom action pills, and engine version footers to keep new tabs distraction-free.)*

---

## 3. Sidebar Layout & States

### Expanded Sidebar (Default `248px`, resizable `190px–400px`)
Top-to-bottom anatomy:
1. **Window Drag & Navigation Strip**: Clears traffic lights (`76px`), hosts Sidebar Collapse (`⌘.`), Back, Forward, and Reload (Shift+Click for Hard Reload).
2. **Arc Address Pill**: Displays host + HTTPS lock icon + **Ad & Tracker Blocker shield** (on public hosts, showing live blocked count) + **Password Vault key** (when matching logins exist or a login form is detected) + one-click Copy URL (`⌘⇧C`). Clicking opens the Command Bar pre-filled with the current URL (`⌘L`).
3. **Action & Extension Strip**: Compact row with **IDE/Std Shortcut Mode badge**, **Split View toggle**, **Chrome DevTools toggle**, native Chrome Extension toolbar icons, **Bookmarks sidebar view toggle**, and the Extensions Manager button.
4. **Favorite App Grid (3-column tiles)**: Always-visible app slots (`⌘1`–`⌘9`) with live green/accent status dots when mounted, moon indicator when sleeping, clickable audio mute toggle when audible, IDE badge when passthrough is active, drag-and-drop reordering, Option+Click for Split View, and right-click context menu (including **Sleep Tab** when awake, and **Prevent Auto-Sleep** when global Favorite auto-sleep is enabled).
5. **Active Split View Banner** (conditional): Shows Left & Right pane titles, active focus highlight, Swap Panes, and Close Split buttons.
6. **Pinned Tabs & Folders**: Persistent bookmarks organized into collapsible folders, with drag-and-drop reordering, inline rename, and right-click context menu.
7. **Today Tabs**: Ephemeral session tabs with `+ New Tab (⌘T)`, `Reopen` (`⌘⇧T`), `Clear` inactive tabs, drag-and-drop reordering, middle-click close, hover **Sleep** / **Close** actions, and right-click context menu (including Move to Space, Pin, Promote to Favorite, Save to Bookmarks, Ad Blocker toggle, Rename). Renamed tabs keep their persistent `customTitle` across navigations.
8. **Downloads Drawer** (conditional): Bottom tray displaying active/completed downloads (ideal for `sftpgo`), determinate & indeterminate progress bars, Cancel, Open, and Reveal in Finder.
9. **Space Switcher Footer**: Horizontal icon strip for instant Space switching (right-click to edit) + Add Space (or an **Ephemeral session** indicator in Private windows), plus Browsing History (`⌘Y`), Keyboard Shortcuts `?`, and Settings gear.

### Collapsed Sidebar & Hover-to-Peek
- Collapsing/expanding (`⌘.` / `⌘⌥.` in Normal Mode & Shell/Overlay; passed to page in IDE Mode so `code-server` retains full shortcuts) hides the sidebar and macOS traffic lights via `SetTrafficLightsVisible(false)` while keeping the draggable `6px` top bezel across the full window width when **With Bezel** is enabled (or expanding fully edge-to-edge in **Bezel-less** mode).
- Moving the cursor to the left `6px` edge triggers **Hover-to-Peek** (configurable in Settings), smoothly sliding the sidebar over the top overlay frame without resizing the underlying web page until the pointer leaves.

---

## 4. Tab Closing Order, Split View & Glance

- **Closest-Opened Tab Fallback** ([`src/shared/tab-order.ts`](../src/shared/tab-order.ts)): Closing an active tab selects the closest **awake** tab in sidebar order (Favorites → Pinned → Today); ties always resolve upward so consecutive `⌘W` presses behave predictably.
- **2-Pane Split View**:
  - Horizontal per-Space Split View (`activeTabId` Left, `splitRightTabId` Right) separated by a `4px` draggable divider.
  - Dragging the divider activates the transparent Layer 3 pointer-capture plane so fast mouse movement across `code-server` and `sftpgo` never drops events.
  - Clicking either pane updates `focusedPane` (`left` / `right`) so Back/Forward, Reload, Find, Zoom, DevTools, and Close target the active pane.
- **Glance Link Preview** ([`src/renderer/overlay/components/GlanceOverlay.tsx`](../src/renderer/overlay/components/GlanceOverlay.tsx)):
  - Right-click any link → **Open Link in Glance** opens a floating native `views::WebView` card over a dimmed backdrop without navigating away from your current tab.
  - Header bar includes Back/Forward/Reload, Favicon/Title/Host, Mute toggle, Ad Blocker shield, Copy URL, Open in Split View, **Expand** to full tab, and Close (`Esc` or backdrop click).
- **Dedicated Inspect API Panel** ([`src/renderer/api-inspector/`](../src/renderer/api-inspector/)):
  - Right-click any web page → **Inspect API** (directly below **Inspect**) opens a live API traffic panel capturing HTTP Fetch/XHR, bidirectional WebSocket frames, and Server-Sent Events (SSE) while filtering out static assets.
  - Defaults to docked Right and supports moving to Bottom / Left or detaching into its own native window while preserving captured entries, with 3 sticky detail tabs (`Request` · `Response` · `Body`/`Frames`/`Events`) and a draggable list/detail splitter.

---

## 5. Floating Command Bar, Space Page Switcher & Settings

- **Link Hover URL Preview** (`VelvyBrowserHost` in [`chromium/src/velvy/velvy_browser_host.cc`](../chromium/src/velvy/velvy_browser_host.cc)): Hovering any link in a tab or Glance view displays a subtle theme-aware translucent URL pill in the bottom-left corner via a closed Shadow DOM (`pointer-events: none`), clearing immediately on mouse leave, blur, or navigation.
- **Browsing History (`⌘Y`)** ([`src/renderer/overlay/components/HistoryModal.tsx`](../src/renderer/overlay/components/HistoryModal.tsx)): Searchable local history viewer grouped by **Today**, **Yesterday**, **Earlier This Week**, and **Older**, with one-click reopen (`⌥`/`⇧`+Click for Split View), single-entry deletion, and time-range clearing (**Last Hour**, **Today**, **Last 7 Days**, **All Time**).
- **Multiple Windows (`⌘N`) & Private Windows (`⌘⇧N`)**: Open additional normal windows or purple-badged ephemeral Private windows via keyboard shortcut, Command Bar, macOS File menu, or right-click link context menu (**Open Link in New Window / Private Window**).
- **Space Page Switcher (`⌃Tab` / `⌃⇧Tab`)**: Floating sticky searchable HUD following exact sidebar order for the active Space — Favorites at top, followed by Pinned tabs and Today tabs. Cycle with `Tab` / `Shift+Tab` or `↑` / `↓`, type regex to filter, press `Enter` to switch or `Shift+Enter` / `Option+Click` to open in Split View. Active in Normal Mode and Shell/Overlay (passed through to the IDE page when IDE Mode has focus).
- **Command Bar (`⌘T` / `⌘L`)**: Unifies direct internal URL/port navigation (`:8080`, `localhost:8080`, `192.168.1.5:8443`, `sftp.internal`), configurable web search with optional live autocomplete suggestions (skipped for URLs, local hosts, and Private windows), Space Favorites, built-in browser commands (including Browsing History, New Window, and New Private Window), and recent URLs. *(Open pages are omitted from `⌘T` / `⌘L` in favor of `⌃Tab`, and shown when picking a Split View pane.)*
- **Settings (`⌘,`)**: 7-tab workspace modal — **General** (Default Browser, Appearance, Window Bezel, Page Scrollbars, App Icon, Search Engine & Suggestions, Downloads Folder & Ask Where to Save, Bookmarks HTML Import/Export, Hover-to-Peek, Auto-Sleep, IDE URL Patterns), **Shortcuts** (interactive chord recorder with conflict warnings), **Passwords** (local Keychain vault with CSV Import/Export), **Space Routing**, **Modified Pages**, **Privacy & Security** (Ad Blocker, Site Permissions, Space Cookies/Cache, Trusted TLS Certs), and **About & Engine** (triple-click the Settings gear badge in the modal header to toggle the full Tech Stack & live npm update checker).
