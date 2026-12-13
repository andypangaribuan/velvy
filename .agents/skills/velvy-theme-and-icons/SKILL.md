---
name: velvy-theme-and-icons
description: >-
  Use this skill when modifying Velvy Browser UI components, Dark/Light/System theme tokens,
  macOS vibrancy surfaces, or selectable macOS App Icons (.icns and Dock/UI PNG assets).
---

# Velvy Themes & Selectable macOS App Icons

## 1. Dark / Light / System Theme Rules

Velvy defaults to `'dark'` (`DEFAULT_THEME_MODE`) and switches live between `'dark'`, `'light'`, and `'system'` in **Settings → General → Appearance**.

### Key Files
- [`src/shared/types.ts`](../../../src/shared/types.ts) — `THEME_MODES`, `ThemeMode`, `ResolvedTheme`, `BrowserSnapshot.resolvedTheme`.
- [`chromium/src/velvy/velvy_browser_host.cc`](../../../chromium/src/velvy/velvy_browser_host.cc) & [`chromium/src/velvy/velvy_mac_utils.mm`](../../../chromium/src/velvy/velvy_mac_utils.mm) — syncs `ui::NativeTheme::SetPreferredColorSchemeOverride` and macOS `NSWindow` appearance (`ApplyVelvyWindowAppearance`).
- [`src/renderer/shared/useSnapshot.ts`](../../../src/renderer/shared/useSnapshot.ts) — updates `document.documentElement.dataset.theme` synchronously on snapshot receipt.
- [`src/renderer/shared/styles.css`](../../../src/renderer/shared/styles.css) — defines `--velvy-*` surface tokens and `html[data-theme="light"]` Tailwind v4 color variable remapping.

### Critical Invariants
1. **Keep Light Mode surfaces solid opaque**: `--velvy-surface-glass: #ffffff`, `--velvy-sidebar: #eef1f7`, and `--velvy-sidebar-solid: #f3f5fa` MUST stay opaque in Light Mode. Semi-transparent white backgrounds over transparent WebViews cause Chromium subpixel text fringing.
2. **Never hardcode dark hex backgrounds in components**: Use semantic CSS variables (`bg-[var(--velvy-surface-glass)]`, `bg-[var(--velvy-surface)]`, `bg-[var(--velvy-input)]`, `bg-[var(--velvy-canvas)]`, `bg-[var(--velvy-scrim)]`, `bg-[var(--velvy-switch-off)]`) so both modes update automatically.
3. **Preserve WCAG contrast for icons & CTAs in Light Mode**:
   - Whenever using a new Tailwind pastel color (e.g., `text-purple-300`, `text-cyan-300`), ensure its Light Mode `--color-<hue>-300` remap exists in `styles.css`.
   - Use `bg-indigo-600 hover:bg-indigo-500 text-white`, `bg-emerald-700 hover:bg-emerald-600 text-white`, or `bg-rose-600 text-white` for solid primary buttons, and ensure they are listed in the Light Mode white-ink preservation rule in `styles.css`. Inside those buttons, use `opacity-*` (not `text-white/85`) so child labels inherit pure white ink in Light Mode.
4. **No startup dark flash**: `ShellApp` returns `null` until `snapshot` loads.

## 2. Selectable macOS App Icons Pipeline

Velvy ships three selectable macOS squircle icons (`warm-sunset` default, `velvet-ribbon`, `luminous-glass`):

| Asset Location | Purpose | Required Size / Format |
| :--- | :--- | :--- |
| `resources/icon.icns` | Default macOS bundle icon (copied to `Velvy.app/Contents/Resources/app.icns` by `chromium/scripts/build-chromium.sh`, replacing Chromium's `Assets.car`) | Multi-resolution Retina `.icns` via `iconutil -c icns` |
| `resources/icons/<id>.png` | Live macOS Dock icon loaded by `ApplyAppIcon` in `chromium/src/velvy/velvy_mac_utils.mm` (`NSApplication.applicationIconImage`) | `512x512` transparent-corner macOS squircle PNG |
| `src/renderer/shared/icons/<id>.png` | Settings → General preview thumbnails (bundled by Vite) | `160x160` PNG |

### Adding or Updating an Icon
1. Export transparent-corner macOS squircle PNGs (`512x512` to `resources/icons/<id>.png`, `160x160` to `src/renderer/shared/icons/<id>.png`).
2. If changing the default bundle icon, rebuild `resources/icon.icns` using `sips` + `iconutil -c icns` with all Retina slots (`16`, `32`, `64`, `128`, `256`, `512`, `1024`).
3. Keep `chromium/scripts/build-chromium.sh` syncing `resources/icons/` into `Velvy.app/Contents/Resources/icons/` and stripping Chromium's `Assets.car` / `CFBundleIconName`.
4. Register any new ID in `APP_ICON_IDS` (`src/shared/types.ts`), `ApplyAppIcon` (`chromium/src/velvy/velvy_mac_utils.mm`), and `APP_ICON_OPTIONS` (`src/renderer/overlay/components/SettingsModal.tsx`).
