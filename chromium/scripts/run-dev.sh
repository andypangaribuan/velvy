#!/usr/bin/env bash
# Fast Chromium development launcher for Velvy (runs synchronously in foreground):
# - Starts Vite watch directly (`out/chromium-ui/` ~200ms rebuilds, no npm wrapper)
#   and waits for the initial build to finish before launching Chromium.
# - Launches branded `release/mac-arm64/Velvy.app` with `VELVY_UI_DIR=$PWD/out/chromium-ui`
#   using an isolated persistent dev profile (`VelvyChromiumDev`) by default so it
#   stays attached in sync even if `/Applications/Velvy.app` is already open.
# - Stops Vite watch and Velvy cleanly on quit (`Cmd+Q`) or `Ctrl+C` (no stale locks).
#
# Flags:
#   --compile       Run incremental C++ compile (`--compile-only`) before launch.
#   --main-profile  Share the default `VelvyChromium` profile instead of `VelvyChromiumDev`.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./env.sh
source "$SCRIPT_DIR/env.sh"

cd "$VELVY_REPO_ROOT"

COMPILE_FIRST=0
USE_MAIN_PROFILE=0
HAS_USER_DATA_DIR=0
PASS_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --compile)
      COMPILE_FIRST=1
      ;;
    --main-profile)
      USE_MAIN_PROFILE=1
      ;;
    --user-data-dir|--user-data-dir=*)
      HAS_USER_DATA_DIR=1
      PASS_ARGS+=("$arg")
      ;;
    *)
      PASS_ARGS+=("$arg")
      ;;
  esac
done

VITE_BIN="$VELVY_REPO_ROOT/node_modules/.bin/vite"
VITE_CFG="chromium/vite.chromium-ui.config.mts"

if [[ ! -x "$VITE_BIN" ]]; then
  echo "Error: Vite not installed at $VITE_BIN — run 'npm install' first." >&2
  exit 1
fi

# Clean up any stale orphaned Vite watch process for this exact repo/config
# so Vite 8's build lock never blocks a fresh dev run.
stop_stale_vite_watchers() {
  local pattern="${VELVY_REPO_ROOT}/node_modules/.bin/vite build --watch -c ${VITE_CFG}"
  local pids
  pids="$(pgrep -f "$pattern" 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    echo "[dev] Stopping previous Velvy Vite watch process ($pids)..."
    kill -TERM $pids 2>/dev/null || true
    for _ in $(seq 1 20); do
      if ! pgrep -f "$pattern" >/dev/null 2>&1; then
        break
      fi
      sleep 0.1
    done
    pids="$(pgrep -f "$pattern" 2>/dev/null || true)"
    if [[ -n "$pids" ]]; then
      kill -KILL $pids 2>/dev/null || true
      sleep 0.1
    fi
  fi
}

stop_stale_vite_watchers

if [[ "$COMPILE_FIRST" == "1" ]]; then
  bash "$SCRIPT_DIR/build-chromium.sh" --compile-only
fi

# Always prefer branded release/mac-arm64/Velvy.app (has VelvyChromium bundle ID,
# Velvy Dock icons, and Info.plist); fall back to raw Chromium.app only if unbranded.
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
  echo "  ./.taskfile compile   # fast dev compile (no .dmg/.zip)" >&2
  echo "  npm run chromium:build # full macOS release bundle" >&2
  exit 1
fi

WATCH_PID=""
TAIL_PID=""
APP_PID=""
WATCH_LOG="$(mktemp -t velvy-ui-watch.XXXXXX.log)"
CLEANED_UP=0

cleanup() {
  if [[ "$CLEANED_UP" == "1" ]]; then
    return
  fi
  CLEANED_UP=1

  if [[ -n "$TAIL_PID" ]] && kill -0 "$TAIL_PID" 2>/dev/null; then
    kill -TERM "$TAIL_PID" 2>/dev/null || true
  fi

  if [[ -n "$APP_PID" ]] && kill -0 "$APP_PID" 2>/dev/null; then
    kill -TERM "$APP_PID" 2>/dev/null || true
    for _ in $(seq 1 30); do
      if ! kill -0 "$APP_PID" 2>/dev/null; then
        break
      fi
      sleep 0.1
    done
  fi

  if [[ -n "$WATCH_PID" ]] && kill -0 "$WATCH_PID" 2>/dev/null; then
    kill -TERM "$WATCH_PID" 2>/dev/null || true
    for _ in $(seq 1 20); do
      if ! kill -0 "$WATCH_PID" 2>/dev/null; then
        break
      fi
      sleep 0.1
    done
    if kill -0 "$WATCH_PID" 2>/dev/null; then
      kill -KILL "$WATCH_PID" 2>/dev/null || true
    fi
    wait "$WATCH_PID" 2>/dev/null || true
  fi

  rm -f "$WATCH_LOG"
}

on_signal() {
  echo ""
  echo "[dev] Stopping Velvy & Vite watcher..."
  cleanup
  exit 130
}

trap cleanup EXIT
trap on_signal INT TERM HUP

echo "[dev] Starting Vite UI watch -> out/chromium-ui/..."
"$VITE_BIN" build --watch -c "$VITE_CFG" >"$WATCH_LOG" 2>&1 &
WATCH_PID=$!

# Wait synchronously for the initial Vite build to complete before launching Chromium
READY=0
for _ in $(seq 1 300); do
  if grep -q "built in " "$WATCH_LOG" 2>/dev/null; then
    READY=1
    break
  fi
  if grep -qE "error during build|Build failed" "$WATCH_LOG" 2>/dev/null; then
    cat "$WATCH_LOG" >&2
    echo "[dev] Initial Vite UI build failed." >&2
    exit 1
  fi
  if ! kill -0 "$WATCH_PID" 2>/dev/null; then
    cat "$WATCH_LOG" >&2
    echo "[dev] Vite watcher exited unexpectedly." >&2
    exit 1
  fi
  sleep 0.1
done

if [[ "$READY" != "1" ]]; then
  cat "$WATCH_LOG" >&2
  echo "[dev] Timed out waiting for initial Vite UI build." >&2
  exit 1
fi

BUILT_LINE="$(grep "built in " "$WATCH_LOG" | tail -n 1 || true)"
echo "[dev] UI ready (${BUILT_LINE}). Watching for changes..."

# Stream subsequent Vite rebuilds live into this terminal
tail -n 0 -f "$WATCH_LOG" &
TAIL_PID=$!

# Use an isolated persistent dev profile by default so `task run` always opens
# its own Velvy instance and waits synchronously even when /Applications/Velvy.app is open.
LAUNCH_ARGS=()
if [[ "$USE_MAIN_PROFILE" == "0" && "$HAS_USER_DATA_DIR" == "0" ]]; then
  DEV_PROFILE_DIR="$HOME/Library/Application Support/VelvyChromiumDev"
  LAUNCH_ARGS+=("--user-data-dir=$DEV_PROFILE_DIR")
fi
if [[ ${#PASS_ARGS[@]} -gt 0 ]]; then
  LAUNCH_ARGS+=("${PASS_ARGS[@]}")
fi

echo "[dev] Launching Velvy Chromium (sync — Cmd+Q or Ctrl+C to stop)"
echo "      Binary  : $VELVY_BIN"
echo "      UI dir  : $VELVY_REPO_ROOT/out/chromium-ui"
if [[ "$USE_MAIN_PROFILE" == "0" && "$HAS_USER_DATA_DIR" == "0" ]]; then
  echo "      Profile : $DEV_PROFILE_DIR (pass --main-profile to share VelvyChromium)"
fi

VELVY_UI_DIR="$VELVY_REPO_ROOT/out/chromium-ui" "$VELVY_BIN" "${LAUNCH_ARGS[@]}" &
APP_PID=$!

# Block synchronously until Velvy exits (or signal trap fires)
APP_EXIT=0
wait "$APP_PID" || APP_EXIT=$?
APP_PID=""

echo "[dev] Velvy exited (code ${APP_EXIT}). Cleaning up Vite watcher..."
cleanup
exit "$APP_EXIT"
