import { net } from 'electron';
import type { TechStackCheckResult, TechStackItem } from '@shared/types';

declare const __VELVY_INSTALLED_PACKAGES__: Record<string, string> | undefined;

interface TechCatalogEntry {
  id: string;
  name: string;
  packageName?: string;
  category: TechStackItem['category'];
  description: string;
  getCurrent: () => string;
}

function getInstalledPackageVersion(pkg: string): string {
  if (typeof __VELVY_INSTALLED_PACKAGES__ !== 'undefined' && __VELVY_INSTALLED_PACKAGES__[pkg]) {
    return __VELVY_INSTALLED_PACKAGES__[pkg];
  }
  return 'unknown';
}

const TECH_CATALOG: TechCatalogEntry[] = [
  // 1. Runtime Engine (bundled inside Electron)
  {
    id: 'chromium',
    name: 'Chromium',
    category: 'runtime',
    description: 'Blink rendering & DevTools engine (bundled in Electron)',
    getCurrent: () => process.versions.chrome
  },
  {
    id: 'electron',
    name: 'Electron',
    packageName: 'electron',
    category: 'runtime',
    description: 'BaseWindow + WebContentsView desktop runtime',
    getCurrent: () => process.versions.electron
  },
  {
    id: 'v8',
    name: 'V8 Engine',
    category: 'runtime',
    description: 'JavaScript engine (bundled in Electron)',
    getCurrent: () => process.versions.v8.split('-')[0]
  },
  {
    id: 'node',
    name: 'Bundled Node',
    category: 'runtime',
    description: 'Main process runtime (bundled in Electron)',
    getCurrent: () => process.versions.node
  },

  // 2. Chrome Extensions
  {
    id: 'electron-chrome-extensions',
    name: 'electron-chrome-extensions',
    packageName: 'electron-chrome-extensions',
    category: 'extensions',
    description: 'chrome.* APIs & <browser-action-list>',
    getCurrent: () => getInstalledPackageVersion('electron-chrome-extensions')
  },
  {
    id: 'electron-chrome-web-store',
    name: 'electron-chrome-web-store',
    packageName: 'electron-chrome-web-store',
    category: 'extensions',
    description: 'Chrome Web Store install & auto-update',
    getCurrent: () => getInstalledPackageVersion('electron-chrome-web-store')
  },
  {
    id: 'ghostery-adblocker',
    name: '@ghostery/adblocker',
    packageName: '@ghostery/adblocker',
    category: 'extensions',
    description: 'Built-in ad & tracker filter engine (EasyList / EasyPrivacy)',
    getCurrent: () => getInstalledPackageVersion('@ghostery/adblocker')
  },

  // 3. UI Framework & Styling
  {
    id: 'react',
    name: 'React',
    packageName: 'react',
    category: 'ui',
    description: 'Shell & Overlay UI framework',
    getCurrent: () => getInstalledPackageVersion('react')
  },
  {
    id: 'react-dom',
    name: 'React DOM',
    packageName: 'react-dom',
    category: 'ui',
    description: 'Renderer DOM runtime',
    getCurrent: () => getInstalledPackageVersion('react-dom')
  },
  {
    id: 'tailwindcss',
    name: 'Tailwind CSS',
    packageName: 'tailwindcss',
    category: 'ui',
    description: 'Utility-first styling engine',
    getCurrent: () => getInstalledPackageVersion('tailwindcss')
  },
  {
    id: '@tailwindcss/vite',
    name: '@tailwindcss/vite',
    packageName: '@tailwindcss/vite',
    category: 'ui',
    description: 'Native Vite Tailwind v4 integration',
    getCurrent: () => getInstalledPackageVersion('@tailwindcss/vite')
  },
  {
    id: 'lucide-react',
    name: 'Lucide React',
    packageName: 'lucide-react',
    category: 'ui',
    description: 'Vector icon library',
    getCurrent: () => getInstalledPackageVersion('lucide-react')
  },

  // 4. Build, Language & Packaging
  {
    id: 'typescript',
    name: 'TypeScript',
    packageName: 'typescript',
    category: 'toolchain',
    description: 'Strict static typechecker (TS 7)',
    getCurrent: () => getInstalledPackageVersion('typescript')
  },
  {
    id: 'electron-vite',
    name: 'electron-vite',
    packageName: 'electron-vite',
    category: 'toolchain',
    description: 'Main / Preload / Renderer build & HMR',
    getCurrent: () => getInstalledPackageVersion('electron-vite')
  },
  {
    id: 'vite',
    name: 'Vite',
    packageName: 'vite',
    category: 'toolchain',
    description: 'Rolldown + Lightning CSS bundler',
    getCurrent: () => getInstalledPackageVersion('vite')
  },
  {
    id: '@vitejs/plugin-react',
    name: '@vitejs/plugin-react',
    packageName: '@vitejs/plugin-react',
    category: 'toolchain',
    description: 'React Fast Refresh & JSX transform',
    getCurrent: () => getInstalledPackageVersion('@vitejs/plugin-react')
  },
  {
    id: 'electron-builder',
    name: 'electron-builder',
    packageName: 'electron-builder',
    category: 'toolchain',
    description: 'Standalone macOS arm64 .app & .dmg packager',
    getCurrent: () => getInstalledPackageVersion('electron-builder')
  }
];

function parseNumericVersion(v: string): number[] | null {
  const core = v.trim().replace(/^v/i, '').split('-')[0];
  if (!/^\d+(\.\d+)*$/.test(core)) return null;
  return core.split('.').map((part) => Number.parseInt(part, 10));
}

export function compareVersions(current: string, latest: string): number {
  const a = parseNumericVersion(current);
  const b = parseNumericVersion(latest);
  if (!a || !b) {
    return current.trim() === latest.trim() ? 0 : -1;
  }
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

export function getInstalledTechStack(): TechStackItem[] {
  return TECH_CATALOG.map((entry) => ({
    id: entry.id,
    name: entry.name,
    packageName: entry.packageName,
    category: entry.category,
    description: entry.description,
    currentVersion: entry.getCurrent(),
    status: 'idle'
  }));
}

async function fetchNpmLatestVersion(packageName: string): Promise<string> {
  const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
  const res = await net.fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = (await res.json()) as { version?: unknown };
  if (typeof json.version !== 'string' || !json.version.trim()) {
    throw new Error('Missing version field');
  }
  return json.version.trim();
}

interface ElectronReleaseVersions {
  chrome: string;
  v8: string;
  node: string;
}

async function fetchElectronBundledVersions(
  targetElectronVersion: string
): Promise<ElectronReleaseVersions> {
  const res = await net.fetch('https://releases.electronjs.org/releases.json', {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const releases = (await res.json()) as Array<{
    version?: string;
    chrome?: string;
    v8?: string;
    node?: string;
  }>;
  if (!Array.isArray(releases)) {
    throw new Error('Invalid releases payload');
  }

  const matched =
    releases.find((r) => r.version === targetElectronVersion) ??
    releases.find((r) => typeof r.version === 'string' && /^\d+\.\d+\.\d+$/.test(r.version));

  if (!matched?.chrome || !matched?.v8 || !matched?.node) {
    throw new Error(`Metadata not found for Electron ${targetElectronVersion}`);
  }

  return {
    chrome: matched.chrome,
    v8: matched.v8.split('-')[0],
    node: matched.node
  };
}

export async function checkTechStackUpdates(): Promise<TechStackCheckResult> {
  const items = getInstalledTechStack();
  const byId = new Map<string, TechStackItem>(items.map((item) => [item.id, item]));

  // 1. Check all npm packages in parallel (including Electron)
  const npmItems = items.filter((item) => Boolean(item.packageName));
  await Promise.all(
    npmItems.map(async (item) => {
      try {
        const latest = await fetchNpmLatestVersion(item.packageName!);
        item.latestVersion = latest;
        item.status =
          compareVersions(item.currentVersion, latest) < 0 ? 'update-available' : 'latest';
      } catch (err) {
        item.status = 'error';
        item.error = err instanceof Error ? err.message : 'Check failed';
      }
    })
  );

  // 2. Resolve Chromium, V8, and Bundled Node via latest stable Electron
  const electronItem = byId.get('electron');
  const bundledIds: Array<['chromium' | 'v8' | 'node', keyof ElectronReleaseVersions]> = [
    ['chromium', 'chrome'],
    ['v8', 'v8'],
    ['node', 'node']
  ];

  if (electronItem?.status === 'latest') {
    // Already running the latest stable Electron -> its bundled engines are also latest
    for (const [id] of bundledIds) {
      const target = byId.get(id);
      if (!target) continue;
      target.latestVersion = target.currentVersion;
      target.status = 'latest';
    }
  } else if (electronItem?.status === 'update-available' && electronItem.latestVersion) {
    try {
      const bundled = await fetchElectronBundledVersions(electronItem.latestVersion);
      for (const [id, key] of bundledIds) {
        const target = byId.get(id);
        if (!target) continue;
        const latest = bundled[key];
        target.latestVersion = latest;
        target.status =
          compareVersions(target.currentVersion, latest) < 0 ? 'update-available' : 'latest';
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Release metadata unavailable';
      for (const [id] of bundledIds) {
        const target = byId.get(id);
        if (!target) continue;
        target.status = 'error';
        target.error = msg;
      }
    }
  } else {
    const msg = electronItem?.error ?? 'Check failed';
    for (const [id] of bundledIds) {
      const target = byId.get(id);
      if (!target) continue;
      target.status = 'error';
      target.error = msg;
    }
  }

  let updatesCount = 0;
  let errorsCount = 0;
  for (const item of items) {
    if (item.status === 'update-available') updatesCount += 1;
    else if (item.status === 'error') errorsCount += 1;
  }

  return {
    checkedAt: new Date().toISOString(),
    items,
    updatesCount,
    errorsCount
  };
}
