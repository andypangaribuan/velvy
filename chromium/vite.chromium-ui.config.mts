import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const CONFIG_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(CONFIG_DIR, '..');
const CHROMIUM_BRIDGE_ENTRY = resolve(CONFIG_DIR, 'bridge/velvy-chromium-bridge.ts');
const SHELL_MAIN = resolve(ROOT_DIR, 'src/renderer/shell/main.tsx');
const OVERLAY_MAIN = resolve(ROOT_DIR, 'src/renderer/overlay/main.tsx');
const API_INSPECTOR_MAIN = resolve(ROOT_DIR, 'src/renderer/api-inspector/main.tsx');

const CHROMIUM_WEBUI_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: chrome:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'"
].join('; ');

/**
 * Builds the exact shared `src/renderer/` UI (shell + overlay) for Chromium WebUI
 * (`chrome://velvy-shell/` & `chrome://velvy-overlay/`), bundling
 * `chromium/bridge/velvy-chromium-bridge.ts` as the first module in both entrypoints
 * so `window.velvy` is initialized before React mounts — without touching `src/renderer/`.
 */
function injectChromiumBridgePlugin(): Plugin {
  return {
    name: 'velvy-chromium-webui-bridge',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0];
      if (cleanId === SHELL_MAIN || cleanId === OVERLAY_MAIN || cleanId === API_INSPECTOR_MAIN) {
        return {
          code: `import '@chromium-bridge';\n${code}`,
          map: null
        };
      }
      return null;
    },
    transformIndexHtml(html) {
      return html.replace(
        '<head>\n',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CHROMIUM_WEBUI_CSP}" />\n`
      );
    }
  };
}

export default defineConfig({
  root: resolve(ROOT_DIR, 'src/renderer'),
  base: './',
  resolve: {
    alias: {
      '@shared': resolve(ROOT_DIR, 'src/shared'),
      '@chromium-bridge': CHROMIUM_BRIDGE_ENTRY
    }
  },
  plugins: [injectChromiumBridgePlugin(), react(), tailwindcss()],
  build: {
    outDir: resolve(ROOT_DIR, 'out/chromium-ui'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        shell: resolve(ROOT_DIR, 'src/renderer/shell/index.html'),
        overlay: resolve(ROOT_DIR, 'src/renderer/overlay/index.html'),
        'api-inspector': resolve(ROOT_DIR, 'src/renderer/api-inspector/index.html')
      }
    }
  }
});
