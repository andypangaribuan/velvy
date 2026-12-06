import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function readInstalledPackageVersions(): Record<string, string> {
  const rootPkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const allDeps: Record<string, string> = {
    ...(rootPkg.dependencies ?? {}),
    ...(rootPkg.devDependencies ?? {})
  };
  const versions: Record<string, string> = {};

  for (const [name, fallbackRange] of Object.entries(allDeps)) {
    const nmPkgPath = resolve(__dirname, 'node_modules', ...name.split('/'), 'package.json');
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
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      externalizeDeps: {
        include: ['electron-chrome-extensions', 'electron-chrome-web-store']
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      externalizeDeps: false,
      isolatedEntries: true,
      rollupOptions: {
        input: {
          ui: resolve(__dirname, 'src/preload/ui-preload.ts')
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    plugins: [react(), tailwindcss(), productionUiCspPlugin()],
    build: {
      rollupOptions: {
        input: {
          shell: resolve(__dirname, 'src/renderer/shell/index.html'),
          overlay: resolve(__dirname, 'src/renderer/overlay/index.html')
        }
      }
    }
  }
});
