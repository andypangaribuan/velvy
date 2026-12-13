#!/usr/bin/env bash
# Fast Chromium development launcher for Velvy:
# - Builds `out/chromium-ui/` (~200ms) and starts `vite build --watch` in background.
# - Launches compiled Chromium `Velvy.app` pointed live at `VELVY_UI_DIR=$PWD/out/chromium-ui`
#   (zero C++ recompile and zero .dmg/.zip repackaging for UI changes!).
# - Pass `--compile` to run an incremental C++ compile (`--compile-only`) before launch.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./env.sh
source "$SCRIPT_DIR/env.sh"

cd "$VELVY_REPO_ROOT"

COMPILE_FIRST=0
PASS_ARGS=()
for arg in "$@"; do
  if [[ "$arg" == "--compile" ]]; then
    COMPILE_FIRST=1
  else
    PASS_ARGS+=("$arg")
  fi
done

if [[ "$COMPILE_FIRST" == "1" ]]; then
  bash "$SCRIPT_DIR/build-chromium.sh" --compile-only
else
  echo "[dev] Building Velvy UI bundle -> out/chromium-ui/..."
  npm run build
fi

# Always prefer branded release/mac-arm64/Velvy.app (has VelvyChromium profile dir,
# bundle ID, and selectable Dock icons); fall back to raw Chromium.app only if unbranded.
REL_BIN="$VELVY_REPO_ROOT/release/mac-arm64/Velvy.app/Contents/MacOS/Chromium"
DEV_BIN="$VELVY_CHROMIUM_SRC/$VELVY_CHROMIUM_OUT_DIR/Chromium.app/Contents/MacOS/Chromium"

VELVY_BIN=""
if [[ -x "$REL_BIN" ]]; then
  VELVY_BIN="$REL_BIN"
elif [[ -x "$DEV_BIN" ]]; then
  VELVY_BIN="$DEV_BIN"
fi

if [[ -z "$VELVY_BIN" ]]; then
  echo "Error: No compiled Velvy Chromium binary found." >&2
  echo "Run an initial compile first:" >&2
  echo "  npm run chromium:compile   # fast dev compile (no .dmg/.zip)" >&2
  echo "  npm run chromium:build     # full macOS release bundle" >&2
  exit 1
fi

WATCH_PID=""
cleanup() {
  if [[ -n "$WATCH_PID" ]]; then
    kill "$WATCH_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

echo "[dev] Starting Vite UI watch (auto-rebuilds out/chromium-ui/ on save)..."
npm run build:ui:watch >/tmp/velvy-ui-watch.log 2>&1 &
WATCH_PID=$!

echo "[dev] Launching Velvy Chromium with VELVY_UI_DIR=$VELVY_REPO_ROOT/out/chromium-ui"
echo "      Binary: $VELVY_BIN"
echo "      Tip: UI edits auto-rebuild in ~200ms (see /tmp/velvy-ui-watch.log)."
VELVY_UI_DIR="$VELVY_REPO_ROOT/out/chromium-ui" "$VELVY_BIN" "${PASS_ARGS[@]}"
