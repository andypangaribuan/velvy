#!/usr/bin/env bash
# Builds the Velvy React UI bundle + compiles Velvy Chromium (macOS arm64).
# Default: emits branded Velvy.app + .dmg + .zip + latest.json + SHA256SUMS.txt into release/.
# Pass `--compile-only` to stop after branding release/mac-arm64/Velvy.app (skips .dmg/.zip packaging).

set -euo pipefail

COMPILE_ONLY=0
for arg in "$@"; do
  if [[ "$arg" == "--compile-only" ]]; then
    COMPILE_ONLY=1
  fi
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./env.sh
source "$SCRIPT_DIR/env.sh"

cd "$VELVY_REPO_ROOT"

APP_VERSION="$(node -p "require('./package.json').version")"

echo "[1/5] Building Velvy UI bundle for Chromium WebUI -> out/chromium-ui/..."
npm run build

echo "[2/5] Checking Chromium toolchain & upstream checkout..."
velvy_require_chromium_toolchain

if [[ ! -d "$VELVY_CHROMIUM_SRC/.git" ]]; then
  echo "" >&2
  echo "Chromium source checkout not found at: ${VELVY_CHROMIUM_SRC}" >&2
  echo "Fetch the pinned Chromium ${VELVY_CHROMIUM_VERSION} source once (outside velvy/):" >&2
  echo "  npm run chromium:fetch" >&2
  exit 1
fi

echo "[3/5] Syncing Velvy host C++ sources & compiled UI into Chromium checkout..."
mkdir -p "$VELVY_CHROMIUM_SRC/velvy/host" "$VELVY_CHROMIUM_SRC/velvy/ui"
rsync -a --delete "$VELVY_CHROMIUM_DIR/src/velvy/" "$VELVY_CHROMIUM_SRC/velvy/host/"
rsync -a --delete "$VELVY_REPO_ROOT/out/chromium-ui/" "$VELVY_CHROMIUM_SRC/velvy/ui/"

# Apply ordered patch queue cleanly if any patches exist
shopt -s nullglob
PATCHES=("$VELVY_CHROMIUM_DIR/patches/"*.patch)
shopt -u nullglob
if [[ ${#PATCHES[@]} -gt 0 ]]; then
  echo "Applying ${#PATCHES[@]} Chromium patch(es)..."
  for patch_file in "${PATCHES[@]}"; do
    if git -C "$VELVY_CHROMIUM_SRC" apply --check --reverse "$patch_file" >/dev/null 2>&1; then
      echo "  [already applied] $(basename "$patch_file")"
    else
      echo "  [applying]        $(basename "$patch_file")"
      git -C "$VELVY_CHROMIUM_SRC" apply "$patch_file"
    fi
  done
fi

DEVTOOLS_SRC="$VELVY_CHROMIUM_SRC/third_party/devtools-frontend/src"
shopt -s nullglob
DEVTOOLS_PATCHES=("$VELVY_CHROMIUM_DIR/patches/devtools/"*.patch)
shopt -u nullglob
if [[ -d "$DEVTOOLS_SRC/.git" && ${#DEVTOOLS_PATCHES[@]} -gt 0 ]]; then
  echo "Applying ${#DEVTOOLS_PATCHES[@]} DevTools Frontend patch(es)..."
  for patch_file in "${DEVTOOLS_PATCHES[@]}"; do
    if git -C "$DEVTOOLS_SRC" apply --check --reverse "$patch_file" >/dev/null 2>&1; then
      echo "  [already applied] devtools/$(basename "$patch_file")"
    else
      echo "  [applying]        devtools/$(basename "$patch_file")"
      git -C "$DEVTOOLS_SRC" apply "$patch_file"
    fi
  done
fi

echo "[4/5] Generating GN build config & compiling Velvy Chromium (arm64)..."
cd "$VELVY_CHROMIUM_SRC"
mkdir -p "$VELVY_CHROMIUM_OUT_DIR"
cp "$VELVY_CHROMIUM_DIR/args.gn" "$VELVY_CHROMIUM_OUT_DIR/args.gn"
gn gen "$VELVY_CHROMIUM_OUT_DIR"
autoninja -C "$VELVY_CHROMIUM_OUT_DIR" chrome

BUILT_APP=""
for candidate in \
  "$VELVY_CHROMIUM_SRC/$VELVY_CHROMIUM_OUT_DIR/Velvy.app" \
  "$VELVY_CHROMIUM_SRC/$VELVY_CHROMIUM_OUT_DIR/Chromium.app"; do
  if [[ -d "$candidate" ]]; then
    BUILT_APP="$candidate"
    break
  fi
done

if [[ -z "$BUILT_APP" ]]; then
  echo "Error: compiled .app bundle not found in $VELVY_CHROMIUM_SRC/$VELVY_CHROMIUM_OUT_DIR" >&2
  exit 1
fi

echo "[5/5] Branding Velvy v${APP_VERSION} (arm64) -> release/mac-arm64/Velvy.app..."
cd "$VELVY_REPO_ROOT"
mkdir -p release/mac-arm64
rm -rf release/mac-arm64/Velvy.app
ditto "$BUILT_APP" release/mac-arm64/Velvy.app

APP_RES="release/mac-arm64/Velvy.app/Contents/Resources"
APP_PLIST="release/mac-arm64/Velvy.app/Contents/Info.plist"

# Bundle shared Velvy React UI & selectable macOS Dock icons directly into Resources/
mkdir -p "$APP_RES/velvy-ui" "$APP_RES/icons"
rsync -a --delete "$VELVY_REPO_ROOT/out/chromium-ui/" "$APP_RES/velvy-ui/"
rsync -a "$VELVY_REPO_ROOT/resources/icons/" "$APP_RES/icons/"
if [[ -f "$VELVY_REPO_ROOT/resources/icon.icns" ]]; then
  # Remove Chromium's compiled Asset Catalog (Assets.car) and CFBundleIconName so
  # macOS Finder, Dock (launch/running/quit), Spotlight, and notifications always
  # render Velvy's app.icns instead of flashing the upstream Chromium icon.
  rm -f "$APP_RES/Assets.car"
  cp "$VELVY_REPO_ROOT/resources/icon.icns" "$APP_RES/app.icns"
  /usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$APP_PLIST" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleIconFile app.icns" "$APP_PLIST" 2>/dev/null || \
    /usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string app.icns" "$APP_PLIST"

  # Also replace Chromium icons inside Notification/Alerts Helper bundles.
  while IFS= read -r helper_app; do
    rm -f "$helper_app/Contents/Resources/Assets.car"
    cp "$VELVY_REPO_ROOT/resources/icon.icns" "$helper_app/Contents/Resources/app.icns"
    /usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$helper_app/Contents/Info.plist" 2>/dev/null || true
    /usr/libexec/PlistBuddy -c "Set :CFBundleIconFile app.icns" "$helper_app/Contents/Info.plist" 2>/dev/null || true
  done < <(find "release/mac-arm64/Velvy.app/Contents/Frameworks" -maxdepth 5 -type d -name "*Alerts*.app" 2>/dev/null)
fi

# Brand macOS bundle metadata for Velvy & isolate user data dir from stock Chromium
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier studio.supervise.velvy" "$APP_PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleName Velvy" "$APP_PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName Velvy" "$APP_PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${APP_VERSION}" "$APP_PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CrProductDirName VelvyChromium" "$APP_PLIST" 2>/dev/null || \
  /usr/libexec/PlistBuddy -c "Add :CrProductDirName string VelvyChromium" "$APP_PLIST"

# Re-sign ad-hoc for Apple Silicon after adding Resources & updating Info.plist
codesign --force --deep --sign - release/mac-arm64/Velvy.app

# Refresh bundle mtime & macOS LaunchServices registration so Finder/Dock pick up
# the updated Velvy icon immediately (never serving a cached Chromium icon).
touch release/mac-arm64/Velvy.app
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f release/mac-arm64/Velvy.app >/dev/null 2>&1 || true

if [[ "$COMPILE_ONLY" == "1" ]]; then
  echo "Incremental Chromium compile + Velvy.app ready: release/mac-arm64/Velvy.app"
  echo "Launch fast dev session with: ./.taskfile run"
  echo "Run automated tests with:     ./.taskfile test"
  exit 0
fi

echo "Packaging release .zip, .dmg, and manifest..."

ZIP_PATH="release/Velvy-${APP_VERSION}-arm64.zip"
DMG_PATH="release/Velvy-${APP_VERSION}-arm64.dmg"
rm -f "$ZIP_PATH" "$DMG_PATH"

ditto -c -k --sequesterRsrc --keepParent release/mac-arm64/Velvy.app "$ZIP_PATH"
hdiutil create -volname "Velvy ${APP_VERSION}" -srcfolder release/mac-arm64/Velvy.app -ov -format UDZO "$DMG_PATH" >/dev/null

VELVY_RELEASE_TAG="${VELVY_RELEASE_TAG:-v${APP_VERSION}}" \
VELVY_RELEASE_NOTES="${VELVY_RELEASE_NOTES:-}" \
npm run release:manifest

echo "Chromium release artifacts built cleanly in release/."
