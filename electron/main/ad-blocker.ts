import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { net, type Session, type WebContents } from 'electron';
import {
  FiltersEngine,
  Request,
  type ElectronRequestType
} from '@ghostery/adblocker';
import type { AdBlockerConfig, AdBlockerMode, AdBlockerStatus } from '@shared/types';
import { isInternalOrLocalHostname, normalizeBlockerHost } from '@shared/url';
import { ConfigStore, VELVY_CONFIG_DIR } from './config-store';

export { isInternalOrLocalHostname, normalizeBlockerHost };

const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const FETCH_TIMEOUT_MS = 25_000;

const ALLOWED_EXTENSION_INFRA_HOSTS = new Set([
  'chromewebstore.google.com',
  'clients2.google.com',
  'clients2.googleusercontent.com',
  'update.googleapis.com'
]);

const ALLOWED_AUTH_SOURCE_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com'
]);

interface BlockerMeta {
  mode: AdBlockerMode;
  updatedAt: string;
}

function getCacheBinPath(mode: AdBlockerMode): string {
  return path.join(VELVY_CONFIG_DIR, `adblocker-engine-${mode}.bin`);
}

function getCacheMetaPath(mode: AdBlockerMode): string {
  return path.join(VELVY_CONFIG_DIR, `adblocker-meta-${mode}.json`);
}

function mapElectronResourceType(resourceType: string): ElectronRequestType {
  switch (resourceType) {
    case 'mainFrame':
    case 'subFrame':
    case 'stylesheet':
    case 'script':
    case 'image':
    case 'font':
    case 'object':
    case 'xhr':
    case 'ping':
    case 'cspReport':
    case 'media':
    case 'webSocket':
      return resourceType;
    default:
      return 'other';
  }
}

async function fetchWithTimeout(input: string, parentSignal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onParentAbort = (): void => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  try {
    return await net.fetch(input, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export class AdBlockerManager {
  private engine: FiltersEngine | null = null;
  private loadedMode: AdBlockerMode | null = null;
  private updating = false;
  private updatingMode: AdBlockerMode | null = null;
  private updateAbortController: AbortController | null = null;
  private lastUpdatedAt: string | null = null;
  private lastError: string | null = null;
  private updatePromise: Promise<void> | null = null;
  // Iterable session map so disabling Built-in Blocker cleanly detaches `onBeforeRequest(null)`
  // and hands full `chrome.webRequest` control back to Chrome Web Store extensions.
  private trackedSessions = new Map<Session, (wcId: number) => void>();
  private cosmeticCssKeys = new Map<number, string>();
  private cosmeticOpSeq = new Map<number, number>();
  private disabledHostsRef: string[] | null = null;
  private disabledHostsSet = new Set<string>();

  constructor(
    private configStore: ConfigStore,
    private onStatusChanged: () => void
  ) {}

  getConfig(): AdBlockerConfig {
    return this.configStore.get().adBlocker;
  }

  private getDisabledHostsSet(): Set<string> {
    const disabled = this.getConfig().disabledHosts;
    if (this.disabledHostsRef !== disabled) {
      this.disabledHostsRef = disabled;
      this.disabledHostsSet = new Set(disabled);
    }
    return this.disabledHostsSet;
  }

  getStatus(): AdBlockerStatus {
    const cfg = this.getConfig();
    return {
      ready: Boolean(cfg.enabled && this.engine && this.loadedMode === cfg.mode),
      updating: this.updating,
      mode: cfg.mode,
      lastUpdatedAt: this.lastUpdatedAt,
      error: this.lastError
    };
  }

  isHostDisabled(hostname: string | null): boolean {
    if (!hostname) return true;
    const clean = normalizeBlockerHost(hostname);
    if (!clean) return true;
    return this.getDisabledHostsSet().has(clean);
  }

  isActiveForHost(hostname: string | null): boolean {
    const cfg = this.getConfig();
    if (!cfg.enabled || !hostname) return false;
    const clean = normalizeBlockerHost(hostname);
    if (!clean) return false;
    if (isInternalOrLocalHostname(clean)) return false;
    if (this.getDisabledHostsSet().has(clean)) return false;
    return true;
  }

  /**
   * Fast non-blocking startup initialization:
   * - Does zero work if globally disabled (ideal when user prefers Chrome Web Store blockers).
   * - Loads cached binary engine from disk immediately if available.
   * - Refreshes filter lists in the background if missing or older than 7 days.
   */
  init(): void {
    const cfg = this.getConfig();
    if (!cfg.enabled) return;

    const loadedFromDisk = this.tryLoadFromDisk(cfg.mode);
    const parsedTime = this.lastUpdatedAt ? Date.parse(this.lastUpdatedAt) : Number.NaN;
    const isStale =
      !loadedFromDisk ||
      Number.isNaN(parsedTime) ||
      Date.now() - parsedTime > CACHE_MAX_AGE_MS;

    if (isStale) {
      void this.updateFilterLists(false);
    }
  }

  private tryLoadFromDisk(mode: AdBlockerMode): boolean {
    const binPath = getCacheBinPath(mode);
    const metaPath = getCacheMetaPath(mode);
    if (!fs.existsSync(binPath)) return false;
    try {
      const buf = fs.readFileSync(binPath);
      this.engine = FiltersEngine.deserialize(
        new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
      );
      this.loadedMode = mode;
      this.lastError = null;
      this.lastUpdatedAt = null;
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<BlockerMeta>;
          this.lastUpdatedAt = typeof meta.updatedAt === 'string' ? meta.updatedAt : null;
        } catch {
          this.lastUpdatedAt = null;
        }
      }
      this.onStatusChanged();
      return true;
    } catch (err) {
      console.error('[velvy] Failed to deserialize cached adblocker engine:', err);
      this.engine = null;
      this.loadedMode = null;
      this.lastUpdatedAt = null;
      return false;
    }
  }

  private persistEngineToDisk(mode: AdBlockerMode, engine: FiltersEngine, updatedAt: string): void {
    try {
      fs.mkdirSync(VELVY_CONFIG_DIR, { recursive: true });
      const bytes = engine.serialize();
      const binPath = getCacheBinPath(mode);
      const binTmp = `${binPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(binTmp, bytes, { mode: 0o600 });
      fs.renameSync(binTmp, binPath);

      const metaPath = getCacheMetaPath(mode);
      const metaTmp = `${metaPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
      const meta: BlockerMeta = { mode, updatedAt };
      fs.writeFileSync(metaTmp, `${JSON.stringify(meta, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      });
      fs.renameSync(metaTmp, metaPath);
    } catch (err) {
      console.error('[velvy] Failed to cache adblocker engine to disk:', err);
    }
  }

  async updateFilterLists(force = true): Promise<void> {
    const cfg = this.getConfig();
    if (!cfg.enabled && !force) return;
    if (this.updatePromise && this.updatingMode === cfg.mode) {
      return this.updatePromise;
    }

    // Abort any stale in-flight download for a different mode
    if (this.updateAbortController) {
      this.updateAbortController.abort();
      this.updateAbortController = null;
    }

    const targetMode = cfg.mode;
    const abortCtrl = new AbortController();
    this.updateAbortController = abortCtrl;
    this.updating = true;
    this.updatingMode = targetMode;
    this.lastError = null;
    this.onStatusChanged();

    let job: Promise<void> | null = null;
    job = (async () => {
      try {
        const fetchImpl = (url: string) => fetchWithTimeout(url, abortCtrl.signal);
        const engine =
          targetMode === 'ads-only'
            ? await FiltersEngine.fromPrebuiltAdsOnly(fetchImpl)
            : await FiltersEngine.fromPrebuiltAdsAndTracking(fetchImpl);

        if (abortCtrl.signal.aborted) return;

        const now = new Date().toISOString();
        this.persistEngineToDisk(targetMode, engine, now);

        const latestCfg = this.getConfig();
        if (latestCfg.enabled && latestCfg.mode === targetMode) {
          this.engine = engine;
          this.loadedMode = targetMode;
          this.lastUpdatedAt = now;
          this.lastError = null;
        }
      } catch (err) {
        if (!abortCtrl.signal.aborted && this.getConfig().enabled) {
          const msg = err instanceof Error ? err.message : 'Failed to fetch filter lists';
          this.lastError = msg;
          console.error('[velvy] Failed to update adblocker filter lists:', err);
        }
      } finally {
        if (this.updatePromise === job) {
          this.updating = false;
          this.updatingMode = null;
          this.updatePromise = null;
          if (this.updateAbortController === abortCtrl) {
            this.updateAbortController = null;
          }
          this.onStatusChanged();

          // If user switched mode mid-download and the new mode still needs lists, kick it off cleanly
          const latestCfg = this.getConfig();
          if (latestCfg.enabled && latestCfg.mode !== targetMode && this.loadedMode !== latestCfg.mode) {
            void this.updateFilterLists(false);
          }
        }
      }
    })();

    this.updatePromise = job;
    return job;
  }

  /**
   * Updates global built-in ad blocker settings.
   * Disabling releases the in-memory engine AND detaches `onBeforeRequest(null)` on all
   * Space sessions so Chrome Web Store blockers (`chrome.webRequest`) run cleanly with zero conflict.
   */
  updateConfig(patch: Partial<AdBlockerConfig>): AdBlockerConfig {
    const updated = this.configStore.update((draft) => {
      if (typeof patch.enabled === 'boolean') {
        draft.adBlocker.enabled = patch.enabled;
      }
      if (patch.mode === 'ads-and-trackers' || patch.mode === 'ads-only') {
        draft.adBlocker.mode = patch.mode;
      }
      if (typeof patch.cosmeticFiltering === 'boolean') {
        draft.adBlocker.cosmeticFiltering = patch.cosmeticFiltering;
      }
      if (Array.isArray(patch.disabledHosts)) {
        const unique = new Set(
          patch.disabledHosts
            .map((h) => normalizeBlockerHost(h))
            .filter((h): h is string => Boolean(h))
        );
        draft.adBlocker.disabledHosts = Array.from(unique).sort();
      }
    }).adBlocker;

    this.syncSessionHandlers();

    if (!updated.enabled) {
      this.updateAbortController?.abort();
      this.updateAbortController = null;
      this.updating = false;
      this.updatingMode = null;
      this.updatePromise = null;
      this.engine = null;
      this.loadedMode = null;
      this.lastError = null;
      this.onStatusChanged();
      return updated;
    }

    if (!this.engine || this.loadedMode !== updated.mode) {
      // Clear stale mode engine immediately so it never runs under the wrong mode
      this.engine = null;
      this.loadedMode = null;
      this.lastUpdatedAt = null;
      const loaded = this.tryLoadFromDisk(updated.mode);
      if (!loaded) {
        void this.updateFilterLists(false);
      }
    } else {
      this.onStatusChanged();
    }

    return updated;
  }

  toggleHost(urlOrHost: string): { host: string; enabledForHost: boolean } | null {
    const host = normalizeBlockerHost(urlOrHost);
    if (!host) return null;

    let enabledForHost = true;
    this.configStore.update((draft) => {
      const exists = draft.adBlocker.disabledHosts.includes(host);
      if (exists) {
        draft.adBlocker.disabledHosts = draft.adBlocker.disabledHosts.filter((h) => h !== host);
        enabledForHost = true;
      } else {
        draft.adBlocker.disabledHosts = [...draft.adBlocker.disabledHosts, host].sort();
        enabledForHost = false;
      }
    });

    this.onStatusChanged();
    return { host, enabledForHost };
  }

  /**
   * Registers a Space session with the Ad Blocker.
   * Only attaches Electron's `ses.webRequest.onBeforeRequest` when built-in blocking is enabled,
   * and detaches (`null`) when disabled so Chrome extension blockers are never shadowed.
   */
  attachSession(ses: Session, onBlocked: (webContentsId: number) => void): void {
    if (this.trackedSessions.has(ses)) return;
    this.trackedSessions.set(ses, onBlocked);
    if (this.getConfig().enabled) {
      this.installHandlerOnSession(ses, onBlocked);
    }
  }

  /**
   * Detaches `onBeforeRequest` and releases the strong `Session` reference when
   * an ephemeral Private window closes so closed Private sessions never leak in RAM.
   */
  detachSession(ses: Session): void {
    if (!this.trackedSessions.delete(ses)) return;
    try {
      ses.webRequest.onBeforeRequest(null);
    } catch {
      // session may already be destroyed
    }
  }

  private syncSessionHandlers(): void {
    const enabled = this.getConfig().enabled;
    for (const [ses, onBlocked] of this.trackedSessions) {
      try {
        if (enabled) {
          this.installHandlerOnSession(ses, onBlocked);
        } else {
          ses.webRequest.onBeforeRequest(null);
        }
      } catch {
        // Session may have been torn down during app quit
      }
    }
  }

  private installHandlerOnSession(ses: Session, onBlocked: (webContentsId: number) => void): void {
    ses.webRequest.onBeforeRequest((details, callback) => {
      const cfg = this.getConfig();
      if (!cfg.enabled || !this.engine || this.loadedMode !== cfg.mode) {
        callback({});
        return;
      }

      // Never block top-level document navigations or non-HTTP(S)/WS(S) schemes
      if (details.resourceType === 'mainFrame') {
        callback({});
        return;
      }
      if (
        !details.url.startsWith('http://') &&
        !details.url.startsWith('https://') &&
        !details.url.startsWith('ws://') &&
        !details.url.startsWith('wss://')
      ) {
        callback({});
        return;
      }

      // Never block requests initiated by Chrome extensions (background service workers / popups / options)
      const initiatorOrigin = (details as { initiatorOrigin?: string }).initiatorOrigin || '';
      if (initiatorOrigin.startsWith('chrome-extension://')) {
        callback({});
        return;
      }

      // Determine top-level page URL (handling WebContents, Frame top URL, initiatorOrigin, and referrer)
      let sourceUrl = '';
      if (details.webContents && !details.webContents.isDestroyed()) {
        try {
          sourceUrl = details.webContents.getURL() || '';
        } catch {
          sourceUrl = '';
        }
      }
      if (!sourceUrl && details.frame) {
        try {
          sourceUrl = details.frame.top?.url || details.frame.url || '';
        } catch {
          sourceUrl = '';
        }
      }
      if (!sourceUrl && initiatorOrigin) {
        sourceUrl = initiatorOrigin;
      }
      if (!sourceUrl && details.referrer) {
        sourceUrl = details.referrer;
      }

      if (sourceUrl.startsWith('chrome-extension://')) {
        callback({});
        return;
      }

      const sourceHost = normalizeBlockerHost(sourceUrl);
      if (
        sourceHost &&
        (isInternalOrLocalHostname(sourceHost) ||
          ALLOWED_AUTH_SOURCE_HOSTS.has(sourceHost) ||
          this.getDisabledHostsSet().has(sourceHost))
      ) {
        callback({});
        return;
      }

      // Never disrupt Chrome Web Store / extension update infrastructure or local targets
      const targetHost = normalizeBlockerHost(details.url);
      if (
        !targetHost ||
        isInternalOrLocalHostname(targetHost) ||
        ALLOWED_EXTENSION_INFRA_HOSTS.has(targetHost)
      ) {
        callback({});
        return;
      }

      try {
        const request = Request.fromRawDetails({
          url: details.url,
          sourceUrl: sourceUrl || details.url,
          type: mapElectronResourceType(details.resourceType)
        });
        const { match } = this.engine.match(request);
        if (match) {
          if (typeof details.webContentsId === 'number') {
            onBlocked(details.webContentsId);
          }
          callback({ cancel: true });
          return;
        }
      } catch {
        // Never break page loads on malformed URLs
      }

      callback({});
    });
  }

  /**
   * Injects hostname-based cosmetic CSS rules (zero preload scripts!) to collapse
   * empty ad placeholders on the given WebContents. Serialized per WebContents via a
   * monotonic sequence token so concurrent navigations never leak orphaned stylesheets.
   */
  async applyCosmetics(wc: WebContents, url: string): Promise<void> {
    if (wc.isDestroyed()) return;
    const wcId = wc.id;
    const seq = (this.cosmeticOpSeq.get(wcId) ?? 0) + 1;
    this.cosmeticOpSeq.set(wcId, seq);

    await this.removeTrackedCssKey(wc, wcId);
    if (wc.isDestroyed() || this.cosmeticOpSeq.get(wcId) !== seq) return;

    const cfg = this.getConfig();
    if (!cfg.enabled || !cfg.cosmeticFiltering || !this.engine || this.loadedMode !== cfg.mode) {
      return;
    }

    const host = normalizeBlockerHost(url);
    if (
      !host ||
      isInternalOrLocalHostname(host) ||
      ALLOWED_AUTH_SOURCE_HOSTS.has(host) ||
      this.isHostDisabled(host)
    ) {
      return;
    }

    try {
      const req = Request.fromRawDetails({ url, type: 'mainFrame' });
      const { styles } = this.engine.getCosmeticsFilters({
        url,
        hostname: req.hostname,
        domain: req.domain,
        getBaseRules: false,
        getInjectionRules: true,
        getExtendedRules: false,
        getRulesFromDOM: false,
        getRulesFromHostname: true
      });

      if (!styles || !styles.trim() || wc.isDestroyed() || this.cosmeticOpSeq.get(wcId) !== seq) {
        return;
      }

      const key = await wc.insertCSS(styles);
      if (wc.isDestroyed()) return;

      // If superseded by a newer navigation or clearCosmetics() while awaiting insertCSS, immediately clean up
      if (this.cosmeticOpSeq.get(wcId) !== seq || !this.getConfig().enabled || !this.getConfig().cosmeticFiltering) {
        try {
          await wc.removeInsertedCSS(key);
        } catch {
          // ignore
        }
        return;
      }
      this.cosmeticCssKeys.set(wcId, key);
    } catch {
      // Ignore navigation race errors
    }
  }

  async clearCosmetics(wc: WebContents): Promise<void> {
    if (wc.isDestroyed()) return;
    const wcId = wc.id;
    this.cosmeticOpSeq.set(wcId, (this.cosmeticOpSeq.get(wcId) ?? 0) + 1);
    await this.removeTrackedCssKey(wc, wcId);
  }

  private async removeTrackedCssKey(wc: WebContents, wcId: number): Promise<void> {
    const prevKey = this.cosmeticCssKeys.get(wcId);
    if (!prevKey) return;
    this.cosmeticCssKeys.delete(wcId);
    if (wc.isDestroyed()) return;
    try {
      await wc.removeInsertedCSS(prevKey);
    } catch {
      // ignore if frame already navigated
    }
  }

  forgetWebContents(webContentsId: number): void {
    this.cosmeticCssKeys.delete(webContentsId);
    this.cosmeticOpSeq.delete(webContentsId);
  }
}
