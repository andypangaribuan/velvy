import { existsSync, readFileSync } from 'node:fs';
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

interface TechStackManifestItem {
  id: string;
  name: string;
  packageName?: string;
  category: 'ui' | 'toolchain';
  description: string;
  currentVersion: string;
  checkType: 'npm' | 'nodejs';
}

const KNOWN_TECH_META: Record<
  string,
  { id: string; name: string; category: 'ui' | 'toolchain'; description: string; order: number }
> = {
  react: {
    id: 'react',
    name: 'React',
    category: 'ui',
    description: 'Shared Velvy Shell, Overlay & Inspect API UI',
    order: 10
  },
  'react-dom': {
    id: 'react-dom',
    name: 'React DOM',
    category: 'ui',
    description: 'WebUI DOM renderer',
    order: 20
  },
  tailwindcss: {
    id: 'tailwindcss',
    name: 'Tailwind CSS',
    category: 'ui',
    description: 'Design tokens & Dark/Light macOS theme',
    order: 30
  },
  '@tailwindcss/vite': {
    id: 'tailwindcss-vite',
    name: '@tailwindcss/vite',
    category: 'ui',
    description: 'Native Vite Tailwind v4 integration',
    order: 40
  },
  'lucide-react': {
    id: 'lucide-react',
    name: 'Lucide React',
    category: 'ui',
    description: 'Vector icons for Sidebar, Modals & Controls',
    order: 50
  },
  typescript: {
    id: 'typescript',
    name: 'TypeScript',
    category: 'toolchain',
    description: 'Strict static typing (TS 7 native compiler)',
    order: 60
  },
  vite: {
    id: 'vite',
    name: 'Vite',
    category: 'toolchain',
    description: 'Shared WebUI bundler (Rolldown + Lightning CSS)',
    order: 70
  },
  '@vitejs/plugin-react': {
    id: 'vite-plugin-react',
    name: '@vitejs/plugin-react',
    category: 'toolchain',
    description: 'React JSX & Fast Refresh transform',
    order: 80
  },
  '@types/react': {
    id: 'types-react',
    name: '@types/react',
    category: 'toolchain',
    description: 'TypeScript type definitions for React',
    order: 90
  },
  '@types/react-dom': {
    id: 'types-react-dom',
    name: '@types/react-dom',
    category: 'toolchain',
    description: 'TypeScript type definitions for React DOM',
    order: 100
  },
  '@types/node': {
    id: 'types-node',
    name: '@types/node',
    category: 'toolchain',
    description: 'TypeScript type definitions for build & test scripts',
    order: 110
  }
};

function buildTechStackManifest(): { items: TechStackManifestItem[] } {
  const pkgPath = resolve(ROOT_DIR, 'package.json');
  const rootPkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const runtimeDeps = rootPkg.dependencies ?? {};
  const devDeps = rootPkg.devDependencies ?? {};
  const allNames = Array.from(new Set([...Object.keys(runtimeDeps), ...Object.keys(devDeps)]));

  const collected: Array<{ order: number; item: TechStackManifestItem }> = [];
  for (const pkgName of allNames) {
    const installedPkgPath = resolve(ROOT_DIR, 'node_modules', pkgName, 'package.json');
    let version = (runtimeDeps[pkgName] || devDeps[pkgName] || '').replace(/^[^0-9]*/, '');
    let pkgDescription = '';
    if (existsSync(installedPkgPath)) {
      try {
        const installed = JSON.parse(readFileSync(installedPkgPath, 'utf8')) as {
          version?: string;
          description?: string;
        };
        if (installed.version) version = installed.version;
        if (installed.description) pkgDescription = installed.description;
      } catch {
        // Fallback to package.json version range above.
      }
    }
    if (!version) continue;
    const known = KNOWN_TECH_META[pkgName];
    const id = known?.id ?? pkgName.replace(/^@/, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
    const category: 'ui' | 'toolchain' =
      known?.category ?? (Object.prototype.hasOwnProperty.call(runtimeDeps, pkgName) ? 'ui' : 'toolchain');
    collected.push({
      order: known?.order ?? 500,
      item: {
        id,
        name: known?.name ?? pkgName,
        packageName: pkgName,
        category,
        description: known?.description ?? (pkgDescription || 'Project npm dependency'),
        currentVersion: version,
        checkType: 'npm'
      }
    });
  }

  collected.sort((a, b) => a.order - b.order || a.item.name.localeCompare(b.item.name));
  const items = collected.map((entry) => entry.item);

  const nodeVer = process.version.replace(/^v/i, '');
  if (nodeVer) {
    items.push({
      id: 'nodejs',
      name: 'Node.js (Build Host)',
      category: 'toolchain',
      description: 'Build-time UI bundler & test runner (not bundled at runtime)',
      currentVersion: nodeVer,
      checkType: 'nodejs'
    });
  }

  return { items };
}

function emitTechStackManifestPlugin(): Plugin {
  return {
    name: 'velvy-tech-stack-manifest',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'tech-stack.json',
        source: `${JSON.stringify(buildTechStackManifest(), null, 2)}\n`
      });
    }
  };
}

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
  plugins: [injectChromiumBridgePlugin(), emitTechStackManifestPlugin(), react(), tailwindcss()],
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
