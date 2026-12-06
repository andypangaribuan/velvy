#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

BOLD="\033[1m"
CYAN="\033[36m"
GREEN="\033[32m"
DIM="\033[2m"
RESET="\033[0m"

print_header() {
  printf "\n${BOLD}${CYAN}%s${RESET}\n" "$1"
  printf "${DIM}%s${RESET}\n" "------------------------------------------------------------------------"
}

print_row() {
  printf "  %-30s %-20s %s\n" "$1" "$2" "$3"
}

# Read installed npm package version from node_modules, falling back to package.json range
pkg_ver() {
  local pkg="$1"
  node -e '
    const fs = require("fs");
    const path = require("path");
    const pkg = process.argv[1];
    const nmPath = path.join("node_modules", pkg, "package.json");
    if (fs.existsSync(nmPath)) {
      console.log(JSON.parse(fs.readFileSync(nmPath, "utf8")).version);
      process.exit(0);
    }
    const root = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const v = (root.dependencies && root.dependencies[pkg]) || (root.devDependencies && root.devDependencies[pkg]) || "not installed";
    console.log(v);
  ' "$pkg" 2>/dev/null || echo "unknown"
}

APP_NAME="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("package.json","utf8")).name)')"
APP_VER="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("package.json","utf8")).version)')"

# Query exact Chromium, V8, and bundled Node.js inside the installed Electron binary
ELECTRON_BIN="$SCRIPT_DIR/node_modules/.bin/electron"
CHROME_VER="unavailable"
V8_VER="unavailable"
BUNDLED_NODE_VER="unavailable"
ELECTRON_VER="$(pkg_ver electron)"

if [[ -x "$ELECTRON_BIN" ]]; then
  RUNTIME_JSON="$(ELECTRON_RUN_AS_NODE=1 "$ELECTRON_BIN" -e 'console.log(JSON.stringify(process.versions))' 2>/dev/null || echo '{}')"
  CHROME_VER="$(node -e 'const j=JSON.parse(process.argv[1]); console.log(j.chrome || "unavailable")' "$RUNTIME_JSON")"
  V8_VER="$(node -e 'const j=JSON.parse(process.argv[1]); console.log((j.v8 || "unavailable").split("-")[0])' "$RUNTIME_JSON")"
  BUNDLED_NODE_VER="$(node -e 'const j=JSON.parse(process.argv[1]); console.log(j.node || "unavailable")' "$RUNTIME_JSON")"
  ELECTRON_RUNTIME_VER="$(node -e 'const j=JSON.parse(process.argv[1]); console.log(j.electron || "")' "$RUNTIME_JSON")"
  if [[ -n "$ELECTRON_RUNTIME_VER" ]]; then
    ELECTRON_VER="$ELECTRON_RUNTIME_VER"
  fi
fi

OS_NAME="$(sw_vers -productName 2>/dev/null || uname -s)"
OS_VER="$(sw_vers -productVersion 2>/dev/null || uname -r)"
ARCH="$(uname -m)"
HOST_NODE="$(node -v 2>/dev/null || echo 'not installed')"
HOST_NPM="$(npm -v 2>/dev/null || echo 'not installed')"

printf "${BOLD}${GREEN}Velvy Browser — Technology Stack & Versions${RESET}\n"
printf "${DIM}Project: %s v%s | Target: macOS Apple Silicon (arm64) standalone .app${RESET}\n" "$APP_NAME" "$APP_VER"

print_header "1. Browser Engine & Runtime (Bundled Inside Velvy.app — Zero Host Deps)"
print_row "Electron" "v$ELECTRON_VER" "BaseWindow + WebContentsView shell"
print_row "Chromium (Blink)" "v$CHROME_VER" "Real Chrome rendering & DevTools engine"
print_row "V8 JavaScript Engine" "v$V8_VER" "Bundled inside Chromium"
print_row "Bundled Node.js" "v$BUNDLED_NODE_VER" "Main process runtime (no host Node needed)"

print_header "2. Browser Capabilities & Extensions"
print_row "electron-chrome-extensions" "v$(pkg_ver electron-chrome-extensions)" "chrome.* APIs & <browser-action-list>"
print_row "electron-chrome-web-store" "v$(pkg_ver electron-chrome-web-store)" "Direct Chrome Web Store install & updates"
print_row "@ghostery/adblocker" "v$(pkg_ver @ghostery/adblocker)" "Built-in EasyList & EasyPrivacy ad/tracker blocker"

print_header "3. UI Framework & Styling"
print_row "React" "v$(pkg_ver react)" "Arc-inspired Shell & Overlay UI"
print_row "React DOM" "v$(pkg_ver react-dom)" "Renderer DOM runtime"
print_row "Tailwind CSS" "v$(pkg_ver tailwindcss)" "Dark / Light / System macOS vibrancy UI"
print_row "@tailwindcss/vite" "v$(pkg_ver @tailwindcss/vite)" "Native Vite Tailwind v4 integration"
print_row "Lucide React" "v$(pkg_ver lucide-react)" "Crisp vector icons"

print_header "4. Build, Language & Packaging Toolchain"
print_row "TypeScript" "v$(pkg_ver typescript)" "Strict static typing (TS 7 native compiler)"
print_row "electron-vite" "v$(pkg_ver electron-vite)" "Main / Preload / Renderer build & HMR"
print_row "Vite" "v$(pkg_ver vite)" "Rolldown + Lightning CSS bundler"
print_row "@vitejs/plugin-react" "v$(pkg_ver @vitejs/plugin-react)" "React Fast Refresh & JSX transform"
print_row "electron-builder" "v$(pkg_ver electron-builder)" "Standalone macOS arm64 .app & .dmg packager"

print_header "5. Local Build Machine Environment"
print_row "Operating System" "$OS_NAME $OS_VER" "Architecture: $ARCH"
print_row "Build-time Node.js" "$HOST_NODE" "Only required for dev/build (not runtime)"
print_row "Build-time npm" "v$HOST_NPM" "Package manager"
print_row "User Config File" "~/.config/velvy/config.json" "Spaces, Favorites, Certs, Extensions"
printf "\n"
