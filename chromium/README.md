# Velvy Chromium Host (`chromium/`)

This directory contains Velvy's **native Chromium host** for macOS Apple Silicon (`arm64`):

- **WebUI Bundle (`chrome://velvy/*`):** `src/shared/` + `src/renderer/` are built via `npm run build` into `out/chromium-ui/`, automatically injecting `chromium/bridge/velvy-chromium-bridge.ts` so every React view (`shell`, `overlay`, `api-inspector`) talks to C++ through `window.velvy` (`VelvyApi`).
- **Native Chromium C++23 Host:** `chromium/src/velvy/` + `chromium/patches/` integrate Velvy into Chromium's native `Browser` / `Profile` / `TabStripModel` / `WebUI` stack so **Google Sign-In**, **Chrome Web Store extensions**, **Chrome DevTools**, and **Widevine DRM** work natively.
- **Fast Dev Loop:** `VelvyWebUI` supports `VELVY_UI_DIR` at runtime, so `./.taskfile run` runs `vite build --watch` (~200ms UI rebuilds) directly against the compiled Chromium binary without rebuilding C++ or repackaging `.dmg`/`.zip`.

## Directory Layout

- `CHROMIUM_VERSION` — Pinned upstream Chromium release tag.
- `args.gn` — Apple Silicon (`arm64`) release GN arguments.
- `vite.chromium-ui.config.mts` — Builds `src/renderer/` + `chromium/bridge/velvy-chromium-bridge.ts` into `out/chromium-ui/`.
- `bridge/velvy-chromium-bridge.ts` — TypeScript `VelvyApi` implementation over Chromium `chrome.send('velvy.invoke', ...)`.
- `src/velvy/` — Native C++23 WebUI handler & host integration copied into `//velvy/host/` during build.
- `patches/` — Minimal ordered `.patch` queue applied to the upstream Chromium checkout.
- `scripts/` — `env.sh`, `fetch-chromium.sh`, `build-chromium.sh`, `run-dev.sh`, `check-bridge.mjs`.
- `tests/` — Automated isolated Chromium E2E & regression test suite (`npm run chromium:test`).

## Quick Commands

```bash
# 1. Typecheck, build WebUI bundle (~200ms) & verify 100% IPC bridge coverage
./.taskfile check

# 2. Fast local UI dev launch (Vite watch + VELVY_UI_DIR, no C++ recompile)
./.taskfile run

# 3. Fast incremental C++ compile (no .dmg/.zip packaging)
./.taskfile compile

# 4. Fetch pinned upstream Chromium source once (stored outside repo at ~/ark/velvy-chromium)
npm run chromium:fetch

# 5. Build full release (Velvy.app, .dmg, .zip, latest.json & SHA256SUMS.txt) + run 50-check E2E gate
./.taskfile build
```
