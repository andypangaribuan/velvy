import fs from 'node:fs';
import path from 'node:path';
import { dialog, session, type BaseWindow, type Extension, type Session, type WebContents } from 'electron';
import { ElectronChromeExtensions } from 'electron-chrome-extensions';
import {
  installChromeWebStore,
  installExtension,
  uninstallExtension,
  updateExtensions
} from 'electron-chrome-web-store';
import type { InstalledExtensionInfo } from '@shared/types';
import { extractChromeExtensionId } from '@shared/url';
import { VELVY_EXTENSIONS_DIR, type ConfigStore } from './config-store';

export interface ExtensionBridgeCallbacks {
  createTab: (details: chrome.tabs.CreateProperties, partition: string) => Promise<[WebContents, BaseWindow]>;
  selectTab: (wc: WebContents) => void;
  removeTab: (wc: WebContents) => void;
  getWindow: () => BaseWindow;
  requestPermissions: (
    extensionId: string,
    extensionName: string,
    permissions: string[],
    origins: string[]
  ) => Promise<boolean>;
  onChanged: () => void;
}

export class ExtensionManager {
  private controllers = new Map<string, ElectronChromeExtensions>(); // partition -> instance
  private initPromises = new Map<string, Promise<ElectronChromeExtensions>>();
  private initializedPartitions = new Set<string>();
  private extensionListCache = new Map<string, InstalledExtensionInfo[]>();
  private togglingIds = new Set<string>();
  private mirroringIds = new Set<string>();
  private installingUnpacked = false;
  private crxRegistered = false;
  private autoUpdateConfigured = false;

  constructor(
    private configStore: ConfigStore,
    private callbacks: ExtensionBridgeCallbacks
  ) {}

  invalidateCache(): void {
    this.extensionListCache.clear();
  }

  registerShellCRXProtocol(): void {
    if (this.crxRegistered) return;
    this.crxRegistered = true;
    try {
      ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
    } catch (err) {
      console.error('[velvy] Failed to register crx:// protocol:', err);
    }
  }

  async ensureSessionInitialized(partition: string): Promise<ElectronChromeExtensions> {
    const existingPromise = this.initPromises.get(partition);
    if (existingPromise) return existingPromise;

    const promise = this.initSessionInternal(partition);
    this.initPromises.set(partition, promise);
    try {
      return await promise;
    } catch (err) {
      this.initPromises.delete(partition);
      throw err;
    }
  }

  private async initSessionInternal(partition: string): Promise<ElectronChromeExtensions> {
    const ses = session.fromPartition(partition);

    const extController = new ElectronChromeExtensions({
      session: ses,
      createTab: async (details) => this.callbacks.createTab(details, partition),
      selectTab: (tab) => this.callbacks.selectTab(tab),
      removeTab: (tab) => this.callbacks.removeTab(tab),
      createWindow: async () => this.callbacks.getWindow(),
      removeWindow: () => {
        // Keep personal single-window browser open unless user explicitly closes
      },
      requestPermissions: async (extension, requested) => {
        const perms = Array.isArray(requested?.permissions) ? requested.permissions : [];
        const origins = Array.isArray(requested?.origins) ? requested.origins : [];
        return this.callbacks.requestPermissions(
          extension?.id || 'unknown',
          extension?.name || extension?.id || 'Chrome Extension',
          perms,
          origins
        );
      }
    });

    // Guard against upstream electron-chrome-extensions BaseWindow listener leak:
    // ExtensionStore.removeTab() removes `win` from `store.windows` when the last tab closes
    // without removing `focus`/`resized`/`closed` listeners, so re-adding tabs would leak
    // duplicate listeners on every empty->non-empty cycle.
    const internalStore = (
      extController as unknown as {
        ctx?: {
          store?: {
            listeners?: (event: string) => Array<(...args: unknown[]) => void>;
            removeAllListeners?: (event: string) => void;
            on?: (event: string, listener: (...args: unknown[]) => void) => void;
          };
        };
      }
    ).ctx?.store;
    if (
      internalStore &&
      typeof internalStore.listeners === 'function' &&
      typeof internalStore.removeAllListeners === 'function' &&
      typeof internalStore.on === 'function'
    ) {
      const origListeners = internalStore.listeners('window-added');
      if (origListeners.length > 0) {
        const observedWindows = new WeakSet<object>();
        internalStore.removeAllListeners('window-added');
        internalStore.on('window-added', (winArg: unknown) => {
          if (winArg && typeof winArg === 'object') {
            if (observedWindows.has(winArg)) return;
            observedWindows.add(winArg);
          }
          for (const listener of origListeners) {
            listener(winArg);
          }
        });
      }
    }

    this.controllers.set(partition, extController);

    // Watch session extension load/unload events (e.g., direct "Add to Chrome" installs or updates from Web Store)
    ses.extensions.on('extension-loaded', (_event, ext) => {
      this.invalidateCache();
      if (
        this.initializedPartitions.has(partition) &&
        ext?.path &&
        !this.installingUnpacked &&
        !this.togglingIds.has(ext.id) &&
        !this.mirroringIds.has(ext.id)
      ) {
        const disabled = this.configStore.get().disabledExtensionIds;
        if (disabled.includes(ext.id)) {
          this.configStore.update((draft) => {
            draft.disabledExtensionIds = draft.disabledExtensionIds.filter((x) => x !== ext.id);
          });
        }
        this.mirroringIds.add(ext.id);
        const mirrorJobs: Promise<unknown>[] = [];
        for (const otherPartition of this.initializedPartitions) {
          if (otherPartition === partition) continue;
          const otherSes = session.fromPartition(otherPartition);
          const existingOther = otherSes.extensions.getExtension(ext.id);
          // Reload in other Spaces if missing OR if updated to a new version directory on disk
          if (!existingOther || existingOther.path !== ext.path) {
            if (existingOther) {
              try {
                otherSes.extensions.removeExtension(ext.id);
              } catch {
                // ignore
              }
            }
            mirrorJobs.push(
              otherSes.extensions.loadExtension(ext.path, { allowFileAccess: false }).catch(() => {})
            );
          }
        }
        void Promise.allSettled(mirrorJobs).finally(() => {
          this.mirroringIds.delete(ext.id);
          this.invalidateCache();
          this.callbacks.onChanged();
        });
      }
      this.callbacks.onChanged();
    });
    ses.extensions.on('extension-unloaded', (_event, ext) => {
      this.invalidateCache();
      // If removed directly via Chrome Web Store ("Remove from Chrome"), files on disk are gone:
      // unload zombie instances in all other Spaces too.
      if (
        this.initializedPartitions.has(partition) &&
        ext?.id &&
        !this.togglingIds.has(ext.id) &&
        !this.mirroringIds.has(ext.id) &&
        !this.resolveExtensionPath(ext.id)
      ) {
        this.mirroringIds.add(ext.id);
        try {
          for (const otherPartition of this.initializedPartitions) {
            if (otherPartition === partition) continue;
            const otherSes = session.fromPartition(otherPartition);
            if (otherSes.extensions.getExtension(ext.id)) {
              try {
                otherSes.extensions.removeExtension(ext.id);
              } catch {
                // ignore
              }
            }
          }
        } finally {
          this.mirroringIds.delete(ext.id);
        }
      }
      this.callbacks.onChanged();
    });

    if (!this.initializedPartitions.has(partition)) {
      const enableAutoUpdate = !this.autoUpdateConfigured;
      this.autoUpdateConfigured = true;
      try {
        await installChromeWebStore({
          session: ses,
          extensionsPath: VELVY_EXTENSIONS_DIR,
          loadExtensions: true,
          allowUnpackedExtensions: true,
          autoUpdate: enableAutoUpdate,
          minimumManifestVersion: 2
        });
      } catch (err) {
        console.error(`[velvy] installChromeWebStore failed for ${partition}:`, err);
      }

      // Unload any extensions explicitly disabled by the user in config.json
      const disabled = new Set(this.configStore.get().disabledExtensionIds);
      for (const ext of ses.extensions.getAllExtensions()) {
        if (disabled.has(ext.id)) {
          try {
            ses.extensions.removeExtension(ext.id);
          } catch {
            // ignore
          }
        }
      }

      // Load user-configured unpacked extensions from arbitrary folders
      await this.loadConfiguredUnpackedIntoSession(ses);
      this.initializedPartitions.add(partition);
    }

    this.invalidateCache();
    this.callbacks.onChanged();
    return extController;
  }

  private async loadConfiguredUnpackedIntoSession(ses: Session): Promise<void> {
    const cfg = this.configStore.get();
    const disabled = new Set(cfg.disabledExtensionIds);
    const loadedIds = new Set(ses.extensions.getAllExtensions().map((e) => e.id));

    for (const entry of cfg.unpackedExtensions) {
      if (!entry.enabled) continue;
      if (entry.id && (disabled.has(entry.id) || loadedIds.has(entry.id))) continue;
      if (!fs.existsSync(path.join(entry.path, 'manifest.json'))) continue;

      try {
        const loaded = await ses.extensions.loadExtension(entry.path, { allowFileAccess: false });
        if (!entry.id || entry.id !== loaded.id || entry.name !== loaded.name) {
          this.configStore.update((draft) => {
            const target = draft.unpackedExtensions.find((u) => u.path === entry.path);
            if (target) {
              target.id = loaded.id;
              target.name = loaded.name;
            }
          });
        }
      } catch (err) {
        console.error(`[velvy] Failed to load unpacked extension ${entry.path}:`, err);
      }
    }
  }

  getController(partition: string): ElectronChromeExtensions | undefined {
    return this.controllers.get(partition);
  }

  addTab(partition: string, wc: WebContents, win: BaseWindow): void {
    const ctrl = this.controllers.get(partition);
    if (ctrl) {
      try {
        ctrl.addTab(wc, win);
      } catch (err) {
        console.error('[velvy] addTab extension hook failed:', err);
      }
    }
  }

  selectTab(partition: string, wc: WebContents): void {
    const ctrl = this.controllers.get(partition);
    if (ctrl) {
      try {
        ctrl.selectTab(wc);
      } catch {
        // ignore if tab not yet registered
      }
    }
  }

  removeTab(partition: string, wc: WebContents): void {
    const ctrl = this.controllers.get(partition);
    if (ctrl) {
      try {
        ctrl.removeTab(wc);
      } catch {
        // ignore
      }
    }
  }

  getContextMenuItems(partition: string, wc: WebContents, params: Electron.ContextMenuParams): Electron.MenuItem[] {
    const ctrl = this.controllers.get(partition);
    if (!ctrl) return [];
    try {
      return ctrl.getContextMenuItems(wc, params);
    } catch {
      return [];
    }
  }

  async installFromWebStore(input: string, activePartition: string): Promise<{ ok: boolean; name?: string; id?: string; error?: string }> {
    const id = extractChromeExtensionId(input);
    if (!id) {
      return {
        ok: false,
        error: 'Enter a valid 32-character Chrome Extension ID or Chrome Web Store URL.'
      };
    }

    this.mirroringIds.add(id);
    try {
      // Remove from disabled list if re-installing
      this.configStore.update((draft) => {
        draft.disabledExtensionIds = draft.disabledExtensionIds.filter((x) => x !== id);
      });

      const primarySes = session.fromPartition(activePartition);
      const installed = await installExtension(id, {
        session: primarySes,
        extensionsPath: VELVY_EXTENSIONS_DIR,
        loadExtensionOptions: { allowFileAccess: false }
      });

      // Mirror into all other already-initialized Space sessions so your extensions work everywhere
      for (const partition of this.initializedPartitions) {
        if (partition === activePartition) continue;
        const ses = session.fromPartition(partition);
        if (!ses.extensions.getExtension(installed.id)) {
          try {
            await ses.extensions.loadExtension(installed.path, { allowFileAccess: false });
          } catch (err) {
            console.warn(`[velvy] Could not mirror extension ${installed.id} into ${partition}:`, err);
          }
        }
      }

      this.invalidateCache();
      this.callbacks.onChanged();
      return { ok: true, id: installed.id, name: installed.name };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: msg };
    } finally {
      this.mirroringIds.delete(id);
    }
  }

  async installUnpackedFromDialog(win: BaseWindow): Promise<{ ok: boolean; name?: string; id?: string; error?: string }> {
    const result = await dialog.showOpenDialog(win, {
      title: 'Select Unpacked Chrome Extension Directory',
      properties: ['openDirectory']
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, error: 'Cancelled' };
    }

    const dirPath = result.filePaths[0];
    const manifestPath = path.join(dirPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, error: 'Selected folder does not contain a manifest.json file.' };
    }

    let firstLoaded: Extension | null = null;
    this.installingUnpacked = true;
    try {
      for (const partition of this.initializedPartitions) {
        const ses = session.fromPartition(partition);
        const loaded = await ses.extensions.loadExtension(dirPath, { allowFileAccess: false });
        if (!firstLoaded) firstLoaded = loaded;
      }

      if (!firstLoaded) {
        const defaultPartition = this.configStore.get().spaces[0]?.partition || 'persist:space-work';
        const ses = session.fromPartition(defaultPartition);
        firstLoaded = await ses.extensions.loadExtension(dirPath, { allowFileAccess: false });
      }

      this.configStore.update((draft) => {
        draft.disabledExtensionIds = draft.disabledExtensionIds.filter((x) => x !== firstLoaded!.id);
        const existing = draft.unpackedExtensions.find((u) => u.path === dirPath);
        if (existing) {
          existing.id = firstLoaded!.id;
          existing.name = firstLoaded!.name;
          existing.enabled = true;
        } else {
          draft.unpackedExtensions.push({
            path: dirPath,
            id: firstLoaded!.id,
            name: firstLoaded!.name,
            enabled: true
          });
        }
      });

      this.invalidateCache();
      this.callbacks.onChanged();
      return { ok: true, id: firstLoaded.id, name: firstLoaded.name };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: msg };
    } finally {
      this.installingUnpacked = false;
    }
  }

  async toggleExtension(id: string): Promise<void> {
    if (!id || typeof id !== 'string') return;
    if (this.togglingIds.has(id)) return;
    this.togglingIds.add(id);
    try {
      const cfg = this.configStore.get();
      const isCurrentlyDisabled = cfg.disabledExtensionIds.includes(id);

      if (isCurrentlyDisabled) {
        this.configStore.update((draft) => {
          draft.disabledExtensionIds = draft.disabledExtensionIds.filter((x) => x !== id);
          const unpacked = draft.unpackedExtensions.find((u) => u.id === id);
          if (unpacked) unpacked.enabled = true;
        });

        const extPath = this.resolveExtensionPath(id);
        if (extPath) {
          for (const partition of this.initializedPartitions) {
            const ses = session.fromPartition(partition);
            if (!ses.extensions.getExtension(id)) {
              try {
                await ses.extensions.loadExtension(extPath, { allowFileAccess: false });
              } catch (err) {
                console.warn(`[velvy] Re-enabling extension ${id} failed:`, err);
              }
            }
          }
        }
      } else {
        this.configStore.update((draft) => {
          if (!draft.disabledExtensionIds.includes(id)) {
            draft.disabledExtensionIds.push(id);
          }
          const unpacked = draft.unpackedExtensions.find((u) => u.id === id);
          if (unpacked) unpacked.enabled = false;
        });

        for (const partition of this.initializedPartitions) {
          const ses = session.fromPartition(partition);
          if (ses.extensions.getExtension(id)) {
            try {
              ses.extensions.removeExtension(id);
            } catch {
              // ignore
            }
          }
        }
      }
    } finally {
      this.togglingIds.delete(id);
    }

    this.invalidateCache();
    this.callbacks.onChanged();
  }

  async uninstall(id: string): Promise<void> {
    if (!id || typeof id !== 'string') return;
    const cfg = this.configStore.get();
    const isUnpacked = cfg.unpackedExtensions.some((u) => u.id === id);

    // Strictly validate Chrome Web Store IDs to prevent path traversal deletion
    if (!isUnpacked && !/^[a-p]{32}$/.test(id)) {
      return;
    }

    this.togglingIds.add(id);
    try {
      for (const partition of this.initializedPartitions) {
        const ses = session.fromPartition(partition);
        if (ses.extensions.getExtension(id)) {
          try {
            ses.extensions.removeExtension(id);
          } catch {
            // ignore
          }
        }
      }

      if (isUnpacked) {
        this.configStore.update((draft) => {
          draft.unpackedExtensions = draft.unpackedExtensions.filter((u) => u.id !== id);
          draft.disabledExtensionIds = draft.disabledExtensionIds.filter((x) => x !== id);
        });
      } else {
        this.configStore.update((draft) => {
          draft.disabledExtensionIds = draft.disabledExtensionIds.filter((x) => x !== id);
        });
        const rootDir = path.resolve(VELVY_EXTENSIONS_DIR);
        const safeDir = path.resolve(rootDir, id);
        const rel = path.relative(rootDir, safeDir);
        const isStrictlyInside = Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));

        if (isStrictlyInside) {
          try {
            const firstPartition = Array.from(this.initializedPartitions)[0];
            await uninstallExtension(id, {
              session: firstPartition ? session.fromPartition(firstPartition) : undefined,
              extensionsPath: VELVY_EXTENSIONS_DIR
            });
          } catch {
            if (fs.existsSync(safeDir)) {
              fs.rmSync(safeDir, { recursive: true, force: true });
            }
          }
        }
      }
    } finally {
      this.togglingIds.delete(id);
    }

    this.invalidateCache();
    this.callbacks.onChanged();
  }

  async updateAll(activePartition: string): Promise<void> {
    const ses = session.fromPartition(activePartition);
    try {
      await updateExtensions(ses);
    } catch (err) {
      console.warn('[velvy] Extension update check error:', err);
    }
    this.invalidateCache();
    this.callbacks.onChanged();
  }

  getOptionsUrl(id: string, activePartition: string): string | null {
    const list = this.listExtensions(activePartition);
    const match = list.find((e) => e.id === id);
    return match?.optionsUrl ?? null;
  }

  listExtensions(activePartition: string): InstalledExtensionInfo[] {
    const cached = this.extensionListCache.get(activePartition);
    if (cached) return cached;

    const cfg = this.configStore.get();
    const disabled = new Set(cfg.disabledExtensionIds);
    const unpackedPaths = new Set(cfg.unpackedExtensions.map((u) => u.path));
    const result = new Map<string, InstalledExtensionInfo>();

    // 1. Currently loaded extensions in the active Space session
    const ses = session.fromPartition(activePartition);
    for (const ext of ses.extensions.getAllExtensions()) {
      result.set(ext.id, this.toExtensionInfo(ext.id, ext.path, unpackedPaths.has(ext.path), true, ext.manifest));
    }

    // 2. Installed Web Store extensions on disk that might currently be disabled
    if (fs.existsSync(VELVY_EXTENSIONS_DIR)) {
      for (const entry of fs.readdirSync(VELVY_EXTENSIONS_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const extId = entry.name;
        if (result.has(extId)) continue;
        const resolved = this.findVersionedExtensionDir(path.join(VELVY_EXTENSIONS_DIR, extId));
        if (!resolved) continue;
        const manifest = this.readManifest(resolved);
        if (!manifest) continue;
        result.set(extId, this.toExtensionInfo(extId, resolved, false, !disabled.has(extId), manifest));
      }
    }

    // 3. Configured unpacked extensions that might currently be disabled
    for (const u of cfg.unpackedExtensions) {
      if (u.id && result.has(u.id)) continue;
      const manifest = this.readManifest(u.path);
      if (!manifest) continue;
      const extId = u.id || u.path;
      result.set(extId, this.toExtensionInfo(extId, u.path, true, u.enabled && !disabled.has(extId), manifest));
    }

    const sorted = Array.from(result.values()).sort((a, b) => a.name.localeCompare(b.name));
    this.extensionListCache.set(activePartition, sorted);
    return sorted;
  }

  private resolveExtensionPath(id: string): string | null {
    const unpacked = this.configStore.get().unpackedExtensions.find((u) => u.id === id);
    if (unpacked && fs.existsSync(path.join(unpacked.path, 'manifest.json'))) {
      return unpacked.path;
    }
    if (!/^[a-p]{32}$/.test(id)) return null;
    const candidate = this.resolveSafeChildPath(VELVY_EXTENSIONS_DIR, id);
    if (!candidate) return null;
    return this.findVersionedExtensionDir(candidate);
  }

  private resolveSafeChildPath(baseDir: string, relPath: string): string | null {
    try {
      const realBase = fs.realpathSync(baseDir);
      const resolved = path.resolve(realBase, relPath);
      if (!fs.existsSync(resolved)) return null;
      const realTarget = fs.realpathSync(resolved);
      const rel = path.relative(realBase, realTarget);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
      return realTarget;
    } catch {
      return null;
    }
  }

  private findVersionedExtensionDir(baseDir: string): string | null {
    if (!fs.existsSync(baseDir)) return null;
    if (fs.existsSync(path.join(baseDir, 'manifest.json'))) return baseDir;
    const compareVersionDirs = (a: string, b: string): number => {
      const aParts = a.split(/[._-]/).map((s) => Number.parseInt(s, 10));
      const bParts = b.split(/[._-]/).map((s) => Number.parseInt(s, 10));
      const len = Math.max(aParts.length, bParts.length);
      for (let i = 0; i < len; i += 1) {
        const av = Number.isNaN(aParts[i]) ? 0 : aParts[i];
        const bv = Number.isNaN(bParts[i]) ? 0 : bParts[i];
        if (av !== bv) return bv - av;
      }
      return b.localeCompare(a);
    };
    const subdirs = fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(compareVersionDirs)
      .map((name) => path.join(baseDir, name));
    for (const sub of subdirs) {
      if (fs.existsSync(path.join(sub, 'manifest.json'))) return sub;
    }
    return null;
  }

  private readManifest(extDir: string): Record<string, unknown> | null {
    try {
      const raw = fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8');
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private toExtensionInfo(
    id: string,
    extPath: string,
    isUnpacked: boolean,
    enabled: boolean,
    manifest: Record<string, unknown>
  ): InstalledExtensionInfo {
    const rawName = typeof manifest.name === 'string' ? manifest.name : id;
    const name = rawName.startsWith('__MSG_') ? this.resolveI18nMessage(extPath, rawName, manifest) : rawName;
    const rawDesc = typeof manifest.description === 'string' ? manifest.description : '';
    const description = rawDesc.startsWith('__MSG_')
      ? this.resolveI18nMessage(extPath, rawDesc, manifest)
      : rawDesc;

    const optionsPage =
      typeof manifest.options_page === 'string'
        ? manifest.options_page
        : typeof (manifest.options_ui as { page?: string } | undefined)?.page === 'string'
          ? (manifest.options_ui as { page: string }).page
          : undefined;

    return {
      id,
      name,
      version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
      description,
      path: extPath,
      isUnpacked,
      enabled,
      optionsUrl: optionsPage ? `chrome-extension://${id}/${optionsPage.replace(/^\//, '')}` : undefined,
      iconDataUrl: this.readIconDataUrl(extPath, manifest)
    };
  }

  private resolveI18nMessage(
    extPath: string,
    token: string,
    manifest: Record<string, unknown>
  ): string {
    const match = token.match(/^__MSG_(.+)__$/);
    if (!match) return token;
    const key = match[1];
    const rawLocale = typeof manifest.default_locale === 'string' ? manifest.default_locale : 'en';
    const locale = /^[a-zA-Z0-9_-]{1,32}$/.test(rawLocale) ? rawLocale : 'en';
    const relCandidates = [
      path.join('_locales', locale, 'messages.json'),
      path.join('_locales', 'en', 'messages.json')
    ];
    for (const relFile of relCandidates) {
      const safeFile = this.resolveSafeChildPath(extPath, relFile);
      if (!safeFile) continue;
      try {
        const stat = fs.statSync(safeFile);
        if (!stat.isFile() || stat.size > 1024 * 1024) continue;
        const msgs = JSON.parse(fs.readFileSync(safeFile, 'utf8')) as Record<
          string,
          { message?: string }
        >;
        const direct = msgs[key]?.message;
        if (typeof direct === 'string' && direct) return direct;
        const ci = Object.keys(msgs).find((k) => k.toLowerCase() === key.toLowerCase());
        if (ci && typeof msgs[ci]?.message === 'string' && msgs[ci]?.message) {
          return msgs[ci].message as string;
        }
      } catch {
        // ignore
      }
    }
    return token;
  }

  private readIconDataUrl(extPath: string, manifest: Record<string, unknown>): string | undefined {
    try {
      const rawIcons =
        manifest.icons ||
        (manifest.action && typeof manifest.action === 'object'
          ? (manifest.action as { default_icon?: unknown }).default_icon
          : undefined);

      if (!rawIcons) return undefined;
      let candidate: unknown;
      if (typeof rawIcons === 'string') {
        candidate = rawIcons;
      } else if (typeof rawIcons === 'object' && !Array.isArray(rawIcons)) {
        const icons = rawIcons as Record<string, unknown>;
        candidate =
          icons['48'] || icons['64'] || icons['128'] || icons['32'] || Object.values(icons)[0];
      }

      if (typeof candidate !== 'string' || !candidate.trim()) return undefined;
      const safePath = this.resolveSafeChildPath(extPath, candidate.trim());
      if (!safePath) return undefined;

      const stat = fs.statSync(safePath);
      if (!stat.isFile() || stat.size > 512 * 1024) return undefined;

      const ext = path.extname(safePath).toLowerCase();
      const mime =
        ext === '.svg'
          ? 'image/svg+xml'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : 'image/png';
      const b64 = fs.readFileSync(safePath).toString('base64');
      return `data:${mime};base64,${b64}`;
    } catch {
      return undefined;
    }
  }
}
