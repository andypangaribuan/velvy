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
CHROMIUM_PINNED="$(tr -d '[:space:]' < chromium/CHROMIUM_VERSION 2>/dev/null || echo 'unknown')"

BUNDLED_VER="not built yet"
if [[ -f "release/mac-arm64/Velvy.app/Contents/Info.plist" ]]; then
  BUNDLED_VER="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' release/mac-arm64/Velvy.app/Contents/Info.plist 2>/dev/null || echo 'unknown')"
fi

OS_NAME="$(sw_vers -productName 2>/dev/null || uname -s)"
OS_VER="$(sw_vers -productVersion 2>/dev/null || uname -r)"
ARCH="$(uname -m)"
HOST_NODE="$(node -v 2>/dev/null || echo 'not installed')"
HOST_NPM="$(npm -v 2>/dev/null || echo 'not installed')"

printf "${BOLD}${GREEN}Velvy Browser — Technology Stack & Versions${RESET}\n"
printf "${DIM}Project: %s v%s | Target: macOS Apple Silicon (arm64) native Chromium .app${RESET}\n" "$APP_NAME" "$APP_VER"

print_header "1. Browser Engine & Native Host (Bundled Inside Velvy.app — Zero Host Deps)"
print_row "Chromium (Blink + V8)" "v$CHROMIUM_PINNED" "Native macOS arm64 C++ browser host (chrome://velvy)"
print_row "Packaged Velvy.app" "v$BUNDLED_VER" "release/mac-arm64/Velvy.app (ad-hoc signed)"
print_row "Chrome Extensions & Store" "Native Chromium" "Direct Chrome Web Store, MV3 extensions & DevTools"
print_row "Built-in Ad Blocker" "Native C++ (URLLoader)" "EasyList & EasyPrivacy filter engine + cosmetic CSS"

print_header "2. UI Framework & Styling (WebUI)"
print_row "React" "v$(pkg_ver react)" "Arc-inspired Shell, Overlay & Inspect API UI"
print_row "React DOM" "v$(pkg_ver react-dom)" "WebUI DOM runtime"
print_row "Tailwind CSS" "v$(pkg_ver tailwindcss)" "Dark / Light / System macOS vibrancy UI"
print_row "@tailwindcss/vite" "v$(pkg_ver @tailwindcss/vite)" "Native Vite Tailwind v4 integration"
print_row "Lucide React" "v$(pkg_ver lucide-react)" "Crisp vector icons"

print_header "3. Build & Language Toolchain"
print_row "TypeScript" "v$(pkg_ver typescript)" "Strict static typing (TS 7 native compiler)"
print_row "Vite" "v$(pkg_ver vite)" "Rolldown + Lightning CSS WebUI bundler"
print_row "@vitejs/plugin-react" "v$(pkg_ver @vitejs/plugin-react)" "React JSX transform"
print_row "GN + autoninja (depot_tools)" "Native C++23" "Apple Silicon Chromium host compiler"

print_header "4. Local Build Machine Environment"
print_row "Operating System" "$OS_NAME $OS_VER" "Architecture: $ARCH"
print_row "Build-time Node.js" "$HOST_NODE" "Only required for UI build & tests (not runtime)"
print_row "Build-time npm" "v$HOST_NPM" "Package manager"
print_row "User Config File" "~/.config/velvy/config.json" "Spaces, Favorites, Bookmarks, Certs, Rules"
printf "\n"
