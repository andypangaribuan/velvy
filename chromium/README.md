# Velvy Chromium Host (`chromium/`)

This directory contains Velvy's **direct Chromium host** for macOS Apple Silicon (`arm64`), built using the same **Shared UI + Dual Host** architecture as Vivaldi/Brave:

- **Shared UI (zero duplication):** `src/shared/` + `src/renderer/` are built once via `npm run build:ui:chromium` into `out/chromium-ui/`, automatically injecting `chromium/bridge/velvy-chromium-bridge.ts` so every React component calls the exact same `window.velvy` (`VelvyApi`) interface as Electron.
- **Native Chromium Host:** `chromium/src/velvy/` + `chromium/patches/` integrate Velvy into Chromium's native C++ `Browser` / `Profile` / `TabStripModel` / `WebUI` stack so **Google Sign-In**, **Chrome Web Store extensions**, and **Widevine DRM** work natively.
- **Sync Ledger:** All backend/engine capabilities implemented in `electron/` are tracked in [`../md/chromium-sync.md`](../md/chromium-sync.md). Run `npm run chromium:status` anytime to check bridge parity and pending C++ sync items.

## Directory Layout

- `CHROMIUM_VERSION` — Pinned upstream Chromium release tag (kept aligned with Electron's Chromium milestone).
- `args.gn` — Apple Silicon (`arm64`) release GN arguments tuned for M2 Max / 32 GB RAM.
- `vite.chromium-ui.config.mts` — Builds shared `src/renderer/` + `chromium/bridge/velvy-chromium-bridge.ts` into `out/chromium-ui/`.
- `bridge/velvy-chromium-bridge.ts` — TypeScript `VelvyApi` implementation over Chromium `chrome.send('velvy.invoke', ...)`.
- `src/velvy/` — Native C++ WebUI handler & host integration copied into `//velvy/host/` during build.
- `patches/` — Minimal ordered `.patch` queue applied to the upstream Chromium checkout.
- `scripts/` — `env.sh`, `fetch-chromium.sh`, `build-chromium.sh`, `check-sync-status.mjs`.

## Quick Commands

```bash
# 1. Check TypeScript bridge parity & pending items from md/chromium-sync.md
npm run chromium:status

# 2. Build shared React UI bundle for Chromium WebUI (~100ms)
npm run build:ui:chromium

# 3. Fetch pinned upstream Chromium source once (stored outside repo at ~/ark/velvy-chromium)
npm run chromium:fetch

# 4. Build Chromium-based Velvy.app, .dmg, .zip, latest.json & SHA256SUMS.txt
./.taskfile build
```
