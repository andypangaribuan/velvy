import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ROOT_DIR = resolve(__dirname, '..');

function readInstalledPackageVersions(): Record<string, string> {
  const rootPkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const allDeps: Record<string, string> = {
    ...(rootPkg.dependencies ?? {}),
    ...(rootPkg.devDependencies ?? {})
  };
  const versions: Record<string, string> = {};

  for (const [name, fallbackRange] of Object.entries(allDeps)) {
    const nmPkgPath = resolve(ROOT_DIR, 'node_modules', ...name.split('/'), 'package.json');
    if (existsSync(nmPkgPath)) {
      try {
        const nmPkg = JSON.parse(readFileSync(nmPkgPath, 'utf8')) as { version?: string };
        if (nmPkg.version) {
          versions[name] = nmPkg.version;
          continue;
        }
      } catch {
        // Fall back to package.json range
      }
    }
    versions[name] = fallbackRange.replace(/^[\^~>=<]+/, '');
  }

  return versions;
}

const INSTALLED_PACKAGE_VERSIONS = readInstalledPackageVersions();

// Strict Content-Security-Policy injected into production shell & overlay HTML (kept off during Vite HMR dev)
const PRODUCTION_UI_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: crx: https: http:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'"
].join('; ');

function productionUiCspPlugin() {
  return {
    name: 'velvy-production-ui-csp',
    apply: 'build' as const,
    transformIndexHtml(html: string): string {
      const tag = `    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_UI_CSP}" />\n`;
      return html.replace('<head>\n', `<head>\n${tag}`);
    }
  };
}

export default defineConfig({
  main: {
    define: {
      __VELVY_INSTALLED_PACKAGES__: JSON.stringify(INSTALLED_PACKAGE_VERSIONS)
    },
    resolve: {
      alias: {
        '@shared': resolve(ROOT_DIR, 'src/shared')
      }
    },
    build: {
      outDir: resolve(ROOT_DIR, 'out/main'),
      externalizeDeps: {
        include: ['electron-chrome-extensions', 'electron-chrome-web-store']
      },
      rollupOptions: {
        input: {
          index: resolve(ROOT_DIR, 'electron/main/index.ts')
        }
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve(ROOT_DIR, 'src/shared')
      }
    },
    build: {
      outDir: resolve(ROOT_DIR, 'out/preload'),
      externalizeDeps: false,
      isolatedEntries: true,
      rollupOptions: {
        input: {
          ui: resolve(ROOT_DIR, 'electron/preload/ui-preload.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(ROOT_DIR, 'src/renderer'),
    resolve: {
      alias: {
        '@shared': resolve(ROOT_DIR, 'src/shared')
      }
    },
    plugins: [react(), tailwindcss(), productionUiCspPlugin()],
    build: {
      outDir: resolve(ROOT_DIR, 'out/renderer'),
      rollupOptions: {
        input: {
          shell: resolve(ROOT_DIR, 'src/renderer/shell/index.html'),
          overlay: resolve(ROOT_DIR, 'src/renderer/overlay/index.html'),
          'api-inspector': resolve(ROOT_DIR, 'src/renderer/api-inspector/index.html')
        }
      }
    }
  }
});
