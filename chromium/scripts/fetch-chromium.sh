#!/usr/bin/env bash
# Fetches or updates the pinned upstream Chromium source checkout OUTSIDE the velvy repo.
# Default location: ~/ark/velvy-chromium (override with VELVY_CHROMIUM_ROOT).
# Safe to re-run: resumes where it left off without re-downloading existing repos.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./env.sh
source "$SCRIPT_DIR/env.sh"

velvy_require_chromium_toolchain

# Low default concurrency avoids HTTP 429 rate limits on chromium.googlesource.com
# (12-core Apple Silicon Macs otherwise open 12+ simultaneous anonymous git fetches).
GCLIENT_JOBS="${VELVY_GCLIENT_JOBS:-2}"
MAX_SYNC_ATTEMPTS="${VELVY_SYNC_RETRIES:-5}"

echo "Velvy Chromium Fetch"
echo "  Pinned Chromium : ${VELVY_CHROMIUM_VERSION}"
echo "  depot_tools     : ${DEPOT_TOOLS_DIR}"
echo "  Checkout dir    : ${VELVY_CHROMIUM_ROOT}"
echo "  Sync jobs       : ${GCLIENT_JOBS} (override via VELVY_GCLIENT_JOBS)"
echo ""

mkdir -p "$VELVY_CHROMIUM_ROOT"
cd "$VELVY_CHROMIUM_ROOT"

if [[ ! -d "$VELVY_CHROMIUM_SRC/.git" ]]; then
  echo "Fetching Chromium (--no-history for faster download & smaller disk footprint)..."
  fetch --nohooks --no-history chromium
fi

cd "$VELVY_CHROMIUM_SRC"

TAG_REF="refs/tags/${VELVY_CHROMIUM_VERSION}"
if ! git rev-parse -q --verify "${TAG_REF}^{commit}" >/dev/null 2>&1; then
  echo "Fetching Chromium tag ${VELVY_CHROMIUM_VERSION}..."
  git fetch origin "${TAG_REF}:${TAG_REF}" --depth=1
fi

TARGET_COMMIT="$(git rev-parse "${TAG_REF}^{commit}")"
CURRENT_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"
if [[ "$CURRENT_COMMIT" != "$TARGET_COMMIT" ]]; then
  echo "Checking out Chromium tag ${VELVY_CHROMIUM_VERSION} (${TARGET_COMMIT:0:10})..."
  git checkout -f "tags/${VELVY_CHROMIUM_VERSION}"
else
  echo "Already on Chromium tag ${VELVY_CHROMIUM_VERSION} (${CURRENT_COMMIT:0:10}) — resuming dependency sync."
fi

echo "Syncing Chromium dependencies (resumable, --jobs ${GCLIENT_JOBS})..."
attempt=1
while true; do
  if gclient sync --nohooks --no-history --jobs "$GCLIENT_JOBS"; then
    break
  fi

  if [[ "$attempt" -ge "$MAX_SYNC_ATTEMPTS" ]]; then
    echo "" >&2
    echo "gclient sync failed after ${MAX_SYNC_ATTEMPTS} attempts (likely temporary HTTP 429 rate limit)." >&2
    echo "Wait 1-2 minutes and re-run: npm run chromium:fetch (it will resume cleanly)." >&2
    exit 1
  fi

  wait_secs=$((attempt * 30))
  echo ""
  echo "gclient sync interrupted (attempt ${attempt}/${MAX_SYNC_ATTEMPTS} — often transient HTTP 429 from googlesource)."
  echo "Waiting ${wait_secs}s before resuming automatically..."
  sleep "$wait_secs"
  attempt=$((attempt + 1))
done

echo "Running Chromium gclient hooks..."
gclient runhooks

echo ""
echo "Chromium ${VELVY_CHROMIUM_VERSION} ready at: ${VELVY_CHROMIUM_SRC}"
echo "Next step: run './.taskfile build' or 'npm run chromium:build'"
