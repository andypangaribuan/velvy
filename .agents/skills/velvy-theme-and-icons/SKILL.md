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
- [`electron/main/browser-controller.ts`](../../../electron/main/browser-controller.ts) — syncs `nativeTheme.themeSource`, listens to `nativeTheme.on('updated')`, keeps `BaseWindow` `backgroundColor: '#00000000'` with `vibrancy: 'under-window'`.
- [`src/renderer/shared/useSnapshot.ts`](../../../src/renderer/shared/useSnapshot.ts) — updates `document.documentElement.dataset.theme` synchronously on snapshot receipt.
- [`src/renderer/shared/styles.css`](../../../src/renderer/shared/styles.css) — defines `--velvy-*` surface tokens and `html[data-theme="light"]` Tailwind v4 color variable remapping.

### Critical Invariants
1. **Keep Light Mode surfaces solid opaque**: `--velvy-surface-glass: #ffffff`, `--velvy-sidebar: #eef1f7`, and `--velvy-sidebar-solid: #f3f5fa` MUST stay opaque in Light Mode. Semi-transparent white backgrounds over transparent `WebContentsView`s cause Chromium subpixel text fringing.
2. **Never hardcode dark hex backgrounds in components**: Use semantic CSS variables (`bg-[var(--velvy-surface-glass)]`, `bg-[var(--velvy-input)]`, `bg-[var(--velvy-canvas)]`, `bg-[var(--velvy-scrim)]`, `bg-[var(--velvy-switch-off)]`) so both modes update automatically.
3. **Preserve WCAG contrast for icons & CTAs in Light Mode**:
   - Whenever using a new Tailwind pastel color (e.g., `text-purple-300`, `text-cyan-300`), ensure its Light Mode `--color-<hue>-300` remap exists in `styles.css`.
   - Use `bg-indigo-600 hover:bg-indigo-500 text-white` and `bg-emerald-700 hover:bg-emerald-600 text-white` for solid primary buttons, and ensure they are listed in the Light Mode white-ink preservation rule in `styles.css`.
4. **No startup dark flash**: `ShellApp` returns `null` until `snapshot` loads, and `BaseWindow` must never set an opaque dark `setBackgroundColor`.

## 2. Selectable macOS App Icons Pipeline

Velvy ships three selectable macOS squircle icons (`warm-sunset` default, `velvet-ribbon`, `luminous-glass`):

| Asset Location | Purpose | Required Size / Format |
| :--- | :--- | :--- |
| `resources/icon.icns` | Default macOS bundle icon (`electron/electron-builder.yml` `mac.icon`) | Multi-resolution Retina `.icns` via `iconutil -c icns` |
| `resources/icons/<id>.png` | Live macOS Dock icon loaded by `electron/main/app-icon.ts` (`app.dock.setIcon`) | `512x512` transparent-corner macOS squircle PNG |
| `src/renderer/shared/icons/<id>.png` | Settings → General preview thumbnails (bundled by Vite) | `160x160` PNG |

### Adding or Updating an Icon
1. Export transparent-corner macOS squircle PNGs (`512x512` to `resources/icons/<id>.png`, `160x160` to `src/renderer/shared/icons/<id>.png`).
2. If changing the default bundle icon, rebuild `resources/icon.icns` using `sips` + `iconutil -c icns` with all Retina slots (`16`, `32`, `64`, `128`, `256`, `512`, `1024`).
3. Keep `resources/icons/**/*` in `electron/electron-builder.yml` `files` so `app-icon.ts` resolves every icon inside packaged `Velvy.app`.
4. Register any new ID in `APP_ICON_IDS` (`src/shared/types.ts`), `APP_ICON_FILES` (`electron/main/app-icon.ts`), and `APP_ICON_OPTIONS` (`src/renderer/overlay/components/SettingsModal.tsx`).
