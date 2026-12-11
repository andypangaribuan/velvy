# Chromium Patch Queue (`chromium/patches/`)

Place ordered `git format-patch` / unified `.patch` files here (e.g., `0001-velvy-branding.patch`, `0002-velvy-webui-registration.patch`) to keep upstream Chromium modifications small, reviewable, and cleanly rebasable across Chromium releases.

`chromium/scripts/build-chromium.sh` applies `*.patch` files in lexicographical order automatically before invoking `gn gen` and `autoninja`.
