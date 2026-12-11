#!/usr/bin/env bash
# Shared environment helper for Velvy Chromium host scripts.
# Auto-detects depot_tools and stores the ~100GB upstream Chromium checkout OUTSIDE the velvy repo.

set -euo pipefail

VELVY_CHROMIUM_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VELVY_CHROMIUM_DIR="$(cd "$VELVY_CHROMIUM_SCRIPT_DIR/.." && pwd)"
VELVY_REPO_ROOT="$(cd "$VELVY_CHROMIUM_DIR/.." && pwd)"
VELVY_CHROMIUM_VERSION="$(tr -d '[:space:]' < "$VELVY_CHROMIUM_DIR/CHROMIUM_VERSION")"

# Where the large upstream Chromium git checkout lives (outside velvy/ so git stays fast)
VELVY_CHROMIUM_ROOT="${VELVY_CHROMIUM_ROOT:-$HOME/ark/velvy-chromium}"
VELVY_CHROMIUM_SRC="$VELVY_CHROMIUM_ROOT/src"
VELVY_CHROMIUM_OUT_DIR="${VELVY_CHROMIUM_OUT_DIR:-out/VelvyRelease}"

# Auto-detect depot_tools without requiring ~/.zshrc / ~/.bash_aliases edits
if [[ -z "${DEPOT_TOOLS_DIR:-}" ]]; then
  for candidate in "$HOME/depot_tools" "$HOME/ark/depot_tools" "/opt/depot_tools"; do
    if [[ -x "$candidate/gclient" ]]; then
      DEPOT_TOOLS_DIR="$candidate"
      break
    fi
  done
fi

velvy_require_chromium_toolchain() {
  if [[ -z "${DEPOT_TOOLS_DIR:-}" || ! -x "$DEPOT_TOOLS_DIR/gclient" ]]; then
    echo "Error: depot_tools not found." >&2
    echo "Install it once outside the repo:" >&2
    echo '  git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git "$HOME/depot_tools"' >&2
    return 1
  fi

  export PATH="$DEPOT_TOOLS_DIR:$PATH"

  # Prevent host GVM/Homebrew GOROOT from colliding with Chromium's bundled Go toolchain (used by Dawn/Tint)
  unset GOROOT GOPATH GOTOOLCHAIN

  if ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
    echo "Error: Xcode first-launch setup has not been completed." >&2
    echo "Run once in Terminal:" >&2
    echo "  sudo xcodebuild -runFirstLaunch && sudo xcodebuild -license accept" >&2
    return 1
  fi
}
