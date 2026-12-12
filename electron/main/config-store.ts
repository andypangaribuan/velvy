import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeStorage } from 'electron';
import {
  APP_ICON_IDS,
  DEFAULT_APP_ICON,
  DEFAULT_ASK_WHERE_TO_SAVE,
  DEFAULT_AUTO_CHECK_UPDATES,
  DEFAULT_BLOCK_NEW_TABS_GLOBAL,
  DEFAULT_DOWNLOAD_DIR,
  DEFAULT_SEARCH_SUGGESTIONS_ENABLED,
  DEFAULT_SECURE_DNS_CONFIG,
  DEFAULT_SHOW_SCROLLBARS,
  DEFAULT_THEME_MODE,
  DEFAULT_WINDOW_BEZEL,
  DEFAULT_WINDOW_BEZEL_WIDTH,
  THEME_MODES,
  type AdBlockerConfig,
  type AdBlockerMode,
  type AppIconId,
  type ThemeMode,
  type VelvyConfig,
  type PageModificationRule,
  type SearchEngineId,
  type SitePermissionDecision,
  type SitePermissionRule,
  type SitePermissionType,
  type SpaceRoutingRule,
  type TrustedCertRule
} from '@shared/types';
import { sanitizeBookmarkNodes } from '@shared/bookmarks';
import { clampWindowBezelWidth } from '@shared/layout';
import { normalizeSecureDnsConfig } from '@shared/dns';
import { CANONICAL_SITE_PERMISSION_SET, normalizePermissionHost } from '@shared/permissions';
import { normalizeBlockerHost, normalizeSiteHost } from '@shared/url';
import { sanitizeCssSelector } from './element-picker';

export const VELVY_CONFIG_DIR = path.join(os.homedir(), '.config', 'velvy');
export const VELVY_CONFIG_PATH = path.join(VELVY_CONFIG_DIR, 'config.json');
export const VELVY_EXTENSIONS_DIR = path.join(VELVY_CONFIG_DIR, 'extensions');
const CREDENTIALS_PATH = path.join(VELVY_CONFIG_DIR, 'credentials.enc.json');

interface StoredCredentialMap {
  [key: string]: string; // base64 encrypted JSON { username, password }
}

function normalizeAdBlockerConfig(
  raw: Partial<AdBlockerConfig> | undefined,
  defaults: AdBlockerConfig
): AdBlockerConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...defaults, disabledHosts: [...defaults.disabledHosts] };
  }
  const mode: AdBlockerMode =
    raw.mode === 'ads-only' || raw.mode === 'ads-and-trackers' ? raw.mode : defaults.mode;
  const disabledSet = new Set<string>();
  if (Array.isArray(raw.disabledHosts)) {
    for (const entry of raw.disabledHosts) {
      if (typeof entry !== 'string') continue;
      const clean = normalizeBlockerHost(entry);
      if (clean) disabledSet.add(clean);
    }
  }
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    mode,
    cosmeticFiltering:
      typeof raw.cosmeticFiltering === 'boolean'
        ? raw.cosmeticFiltering
        : defaults.cosmeticFiltering,
    disabledHosts: Array.from(disabledSet).sort()
  };
}

export function createDefaultConfig(): VelvyConfig {
  return {
    schemaVersion: 1,
    activeSpaceId: 'space-work',
    appIcon: DEFAULT_APP_ICON,
    theme: DEFAULT_THEME_MODE,
    windowBezel: DEFAULT_WINDOW_BEZEL,
    windowBezelWidth: DEFAULT_WINDOW_BEZEL_WIDTH,
    showScrollbars: DEFAULT_SHOW_SCROLLBARS,
    sidebarWidth: 248,
    sidebarCollapsed: false,
    hoverPeekEnabled: true,
    autoSleepMinutes: 10,
    autoSleepFavorites: false,
    autoSleepPinned: false,
    searchEngine: 'google',
    customSearchUrl: '',
    searchSuggestionsEnabled: DEFAULT_SEARCH_SUGGESTIONS_ENABLED,
    downloadDir: DEFAULT_DOWNLOAD_DIR,
    askWhereToSave: DEFAULT_ASK_WHERE_TO_SAVE,
    autoCheckUpdates: DEFAULT_AUTO_CHECK_UPDATES,
    defaultAppModePatterns: ['code-server', 'vscode', ':8080', ':8443/code'],
    shortcuts: {},
    spaces: [
      {
        id: 'space-work',
        name: 'Work',
        icon: '💻',
        accentColor: '#6366f1',
        partition: 'persist:space-work',
        isolatedSession: true,
        favorites: [],
        pinned: [],
        bookmarks: []
      },
      {
        id: 'space-personal',
        name: 'Personal',
        icon: '🌐',
        accentColor: '#10b981',
        partition: 'persist:space-personal',
        isolatedSession: true,
        favorites: [],
        pinned: [],
        bookmarks: []
      }
    ],
    spaceRoutingRules: [],
    trustedCerts: [],
    sitePermissions: [],
    ignoredPasswordHosts: [],
    blockNewTabsGlobal: DEFAULT_BLOCK_NEW_TABS_GLOBAL,
    blockNewTabsHosts: [],
    blockNewTabsAllowedHosts: [],
    adBlocker: {
      enabled: true,
      mode: 'ads-and-trackers',
      cosmeticFiltering: true,
      disabledHosts: []
    },
    secureDns: { ...DEFAULT_SECURE_DNS_CONFIG },
    pageModifications: [],
    unpackedExtensions: [],
    disabledExtensionIds: [],
    recentUrls: []
  };
}

export class ConfigStore {
  private config: VelvyConfig;
  private changeListeners = new Set<() => void>();

  constructor() {
    this.ensureDirectories();
    this.config = this.load();
  }

  onDidChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private ensureDirectories(): void {
    fs.mkdirSync(VELVY_CONFIG_DIR, { recursive: true });
    fs.mkdirSync(VELVY_EXTENSIONS_DIR, { recursive: true });
  }

  private load(): VelvyConfig {
    if (!fs.existsSync(VELVY_CONFIG_PATH)) {
      const defaults = createDefaultConfig();
      this.writeAtomic(defaults);
      return defaults;
    }

    try {
      const raw = fs.readFileSync(VELVY_CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VelvyConfig>;
      const defaults = createDefaultConfig();

      const rawSpaces =
        Array.isArray(parsed.spaces) && parsed.spaces.length > 0 ? parsed.spaces : defaults.spaces;
      const seenSpaceIds = new Set<string>();
      const normalizedSpaces = rawSpaces
        .filter((s): s is VelvyConfig['spaces'][number] => Boolean(s && typeof s === 'object'))
        .map((s, idx) => {
          const baseId =
            typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `space-${idx + 1}`;
          let id = baseId;
          let suffix = 2;
          while (seenSpaceIds.has(id)) {
            id = `${baseId}-${suffix}`;
            suffix += 1;
          }
          seenSpaceIds.add(id);
          return {
            id,
            name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Space ${idx + 1}`,
            icon: typeof s.icon === 'string' && s.icon.trim() ? s.icon.trim() : '🌐',
            accentColor:
              typeof s.accentColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(s.accentColor.trim())
                ? s.accentColor.trim()
                : '#6366f1',
            partition:
              typeof s.partition === 'string' && s.partition.trim()
                ? s.partition.trim()
                : `persist:${id}`,
            isolatedSession: typeof s.isolatedSession === 'boolean' ? s.isolatedSession : true,
            favorites: Array.isArray(s.favorites) ? s.favorites : [],
            favoritesCollapsed: Boolean(s.favoritesCollapsed),
            pinned: Array.isArray(s.pinned) ? s.pinned : [],
            pinnedCollapsed: Boolean(s.pinnedCollapsed),
            bookmarks: sanitizeBookmarkNodes(s.bookmarks)
          };
        });
      const spaces = normalizedSpaces.length > 0 ? normalizedSpaces : defaults.spaces;

      const activeSpaceId = spaces.some((s) => s.id === parsed.activeSpaceId)
        ? (parsed.activeSpaceId as string)
        : spaces[0].id;

      const merged: VelvyConfig = {
        schemaVersion: 1,
        activeSpaceId,
        appIcon: (APP_ICON_IDS as readonly string[]).includes(parsed.appIcon as string)
          ? (parsed.appIcon as AppIconId)
          : defaults.appIcon,
        theme: (THEME_MODES as readonly string[]).includes(parsed.theme as string)
          ? (parsed.theme as ThemeMode)
          : defaults.theme,
        windowBezel:
          typeof parsed.windowBezel === 'boolean' ? parsed.windowBezel : defaults.windowBezel,
        windowBezelWidth:
          typeof parsed.windowBezelWidth === 'number' && Number.isFinite(parsed.windowBezelWidth)
            ? clampWindowBezelWidth(parsed.windowBezelWidth)
            : defaults.windowBezelWidth,
        showScrollbars:
          typeof parsed.showScrollbars === 'boolean'
            ? parsed.showScrollbars
            : defaults.showScrollbars,
        sidebarWidth:
          typeof parsed.sidebarWidth === 'number'
            ? Math.max(190, Math.min(400, parsed.sidebarWidth))
            : defaults.sidebarWidth,
        sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
        hoverPeekEnabled: parsed.hoverPeekEnabled ?? defaults.hoverPeekEnabled,
        autoSleepMinutes:
          typeof parsed.autoSleepMinutes === 'number' && Number.isFinite(parsed.autoSleepMinutes)
            ? Math.max(0, Math.round(parsed.autoSleepMinutes))
            : defaults.autoSleepMinutes,
        autoSleepFavorites:
          typeof parsed.autoSleepFavorites === 'boolean'
            ? parsed.autoSleepFavorites
            : defaults.autoSleepFavorites,
        autoSleepPinned:
          typeof parsed.autoSleepPinned === 'boolean'
            ? parsed.autoSleepPinned
            : defaults.autoSleepPinned,
        searchEngine: (
          ['google', 'duckduckgo', 'brave', 'bing', 'kagi', 'perplexity', 'custom'] as SearchEngineId[]
        ).includes(parsed.searchEngine as SearchEngineId)
          ? (parsed.searchEngine as SearchEngineId)
          : defaults.searchEngine,
        customSearchUrl:
          typeof parsed.customSearchUrl === 'string' &&
          /^https?:\/\//i.test(parsed.customSearchUrl.trim())
            ? parsed.customSearchUrl.trim()
            : defaults.customSearchUrl,
        searchSuggestionsEnabled:
          typeof parsed.searchSuggestionsEnabled === 'boolean'
            ? parsed.searchSuggestionsEnabled
            : defaults.searchSuggestionsEnabled,
        downloadDir:
          typeof parsed.downloadDir === 'string'
            ? parsed.downloadDir.trim()
            : defaults.downloadDir,
        askWhereToSave:
          typeof parsed.askWhereToSave === 'boolean'
            ? parsed.askWhereToSave
            : defaults.askWhereToSave,
        autoCheckUpdates:
          typeof parsed.autoCheckUpdates === 'boolean'
            ? parsed.autoCheckUpdates
            : defaults.autoCheckUpdates,
        defaultAppModePatterns: Array.isArray(parsed.defaultAppModePatterns)
          ? parsed.defaultAppModePatterns
          : defaults.defaultAppModePatterns,
        shortcuts:
          parsed.shortcuts && typeof parsed.shortcuts === 'object' && !Array.isArray(parsed.shortcuts)
            ? parsed.shortcuts
            : {},
        spaces,
        spaceRoutingRules: Array.isArray(parsed.spaceRoutingRules)
          ? parsed.spaceRoutingRules.filter(
              (r): r is SpaceRoutingRule =>
                Boolean(
                  r &&
                    typeof r.id === 'string' &&
                    typeof r.pattern === 'string' &&
                    typeof r.spaceId === 'string'
                )
            )
          : [],
        trustedCerts: Array.isArray(parsed.trustedCerts)
          ? parsed.trustedCerts.filter(
              (c): c is TrustedCertRule =>
                Boolean(
                  c &&
                    typeof c === 'object' &&
                    typeof c.host === 'string' &&
                    c.host.trim().length > 0 &&
                    typeof c.fingerprint === 'string' &&
                    c.fingerprint.trim().length > 0
                )
            )
          : [],
        sitePermissions: (() => {
          if (!Array.isArray(parsed.sitePermissions)) return [];
          const valid = parsed.sitePermissions.filter(
            (r): r is SitePermissionRule =>
              Boolean(
                r &&
                  typeof r.host === 'string' &&
                  typeof r.permission === 'string' &&
                  (r.permission === 'media' || CANONICAL_SITE_PERMISSION_SET.has(r.permission)) &&
                  (r.decision === 'allow' || r.decision === 'deny')
              )
          );
          const map = new Map<string, SitePermissionRule>();
          // Expand legacy 'media' entries first so explicit 'camera'/'microphone' entries take priority
          for (const r of valid) {
            if (r.permission !== 'media') continue;
            const host = normalizePermissionHost(r.host) || r.host.trim().toLowerCase();
            if (!host) continue;
            const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString();
            for (const expanded of ['camera', 'microphone'] as const) {
              const key = `${host}::${expanded}`;
              if (!map.has(key)) {
                map.set(key, { host, permission: expanded, decision: r.decision, updatedAt });
              }
            }
          }
          for (const r of valid) {
            if (r.permission === 'media') continue;
            if (r.permission === 'openExternal' && r.decision === 'allow') continue;
            const host = normalizePermissionHost(r.host) || r.host.trim().toLowerCase();
            if (!host) continue;
            const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString();
            map.set(`${host}::${r.permission}`, {
              host,
              permission: r.permission,
              decision: r.decision,
              updatedAt
            });
          }
          return Array.from(map.values());
        })(),
        ignoredPasswordHosts: Array.isArray(parsed.ignoredPasswordHosts)
          ? Array.from(
              new Set(
                parsed.ignoredPasswordHosts
                  .filter((h): h is string => typeof h === 'string')
                  .map((h) => h.trim().toLowerCase())
                  .filter(Boolean)
              )
            ).sort()
          : [],
        blockNewTabsGlobal:
          typeof parsed.blockNewTabsGlobal === 'boolean'
            ? parsed.blockNewTabsGlobal
            : defaults.blockNewTabsGlobal,
        blockNewTabsHosts: Array.isArray(parsed.blockNewTabsHosts)
          ? Array.from(
              new Set(
                parsed.blockNewTabsHosts
                  .filter((h): h is string => typeof h === 'string')
                  .map((h) => normalizeSiteHost(h))
                  .filter((h): h is string => Boolean(h))
              )
            ).sort()
          : [],
        blockNewTabsAllowedHosts: Array.isArray(parsed.blockNewTabsAllowedHosts)
          ? Array.from(
              new Set(
                parsed.blockNewTabsAllowedHosts
                  .filter((h): h is string => typeof h === 'string')
                  .map((h) => normalizeSiteHost(h))
                  .filter((h): h is string => Boolean(h))
              )
            ).sort()
          : [],
        adBlocker: normalizeAdBlockerConfig(parsed.adBlocker, defaults.adBlocker),
        secureDns: normalizeSecureDnsConfig(parsed.secureDns, defaults.secureDns),
        pageModifications: Array.isArray(parsed.pageModifications)
          ? parsed.pageModifications
              .filter(
                (r): r is PageModificationRule =>
                  Boolean(r && typeof r.host === 'string' && Array.isArray(r.selectors))
              )
              .map((r) => ({
                ...r,
                selectors: r.selectors
                  .map((s) => (typeof s === 'string' ? sanitizeCssSelector(s) : null))
                  .filter((s): s is string => Boolean(s))
              }))
              .filter((r) => r.selectors.length > 0)
          : [],
        unpackedExtensions: Array.isArray(parsed.unpackedExtensions)
          ? parsed.unpackedExtensions
          : [],
        disabledExtensionIds: Array.isArray(parsed.disabledExtensionIds)
          ? parsed.disabledExtensionIds
          : [],
        recentUrls: Array.isArray(parsed.recentUrls) ? parsed.recentUrls.slice(0, 100) : [],
        sessionRestore:
          parsed.sessionRestore &&
          Array.isArray(parsed.sessionRestore.tabs) &&
          parsed.sessionRestore.spaces &&
          typeof parsed.sessionRestore.spaces === 'object'
            ? parsed.sessionRestore
            : undefined,
        windowBounds: parsed.windowBounds
      };

      return merged;
    } catch (err) {
      console.error('[velvy] Failed to parse config.json, backing up and resetting:', err);
      try {
        fs.copyFileSync(VELVY_CONFIG_PATH, `${VELVY_CONFIG_PATH}.bak-${Date.now()}`);
      } catch {
        // ignore backup error
      }
      const defaults = createDefaultConfig();
      this.writeAtomic(defaults);
      return defaults;
    }
  }

  private writeAtomic(data: VelvyConfig): void {
    const tmpPath = `${VELVY_CONFIG_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    try {
      fs.writeFileSync(tmpPath, serialized, {
        encoding: 'utf8',
        mode: 0o600
      });
      fs.renameSync(tmpPath, VELVY_CONFIG_PATH);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.ensureDirectories();
        fs.writeFileSync(tmpPath, serialized, {
          encoding: 'utf8',
          mode: 0o600
        });
        fs.renameSync(tmpPath, VELVY_CONFIG_PATH);
        return;
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  }

  get(): VelvyConfig {
    return this.config;
  }

  update(mutator: (draft: VelvyConfig) => void, opts?: { silent?: boolean }): VelvyConfig {
    const clone = structuredClone(this.config);
    mutator(clone);
    this.writeAtomic(clone);
    this.config = clone;
    if (!opts?.silent) {
      for (const listener of this.changeListeners) {
        try {
          listener();
        } catch {
          // ignore listener errors
        }
      }
    }
    return this.config;
  }

  getTrustedCert(host: string): TrustedCertRule | undefined {
    return this.config.trustedCerts.find((c) => c.host.toLowerCase() === host.toLowerCase());
  }

  upsertTrustedCert(rule: TrustedCertRule): void {
    this.update((draft) => {
      const idx = draft.trustedCerts.findIndex(
        (c) => c.host.toLowerCase() === rule.host.toLowerCase()
      );
      if (idx >= 0) {
        draft.trustedCerts[idx] = rule;
      } else {
        draft.trustedCerts.push(rule);
      }
    });
  }

  revokeTrustedCert(host: string): void {
    this.update((draft) => {
      draft.trustedCerts = draft.trustedCerts.filter(
        (c) => c.host.toLowerCase() !== host.toLowerCase()
      );
    });
  }

  getSitePermission(
    host: string,
    permission: SitePermissionType
  ): SitePermissionRule | undefined {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    return this.config.sitePermissions.find(
      (r) => r.host.toLowerCase() === cleanHost && r.permission === permission
    );
  }

  upsertSitePermission(
    host: string,
    permission: SitePermissionType,
    decision: SitePermissionDecision
  ): void {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return;
    // Security invariant: never persist blanket 'allow' for external protocol launches
    if (permission === 'openExternal' && decision === 'allow') return;

    const targets: SitePermissionType[] =
      permission === 'media' ? ['camera', 'microphone'] : [permission];
    const now = new Date().toISOString();

    this.update((draft) => {
      if (permission === 'media' || permission === 'camera' || permission === 'microphone') {
        draft.sitePermissions = draft.sitePermissions.filter(
          (r) => !(r.host.toLowerCase() === cleanHost && r.permission === 'media')
        );
      }
      for (const perm of targets) {
        const rule: SitePermissionRule = {
          host: cleanHost,
          permission: perm,
          decision,
          updatedAt: now
        };
        const idx = draft.sitePermissions.findIndex(
          (r) => r.host.toLowerCase() === cleanHost && r.permission === perm
        );
        if (idx >= 0) {
          draft.sitePermissions[idx] = rule;
        } else {
          draft.sitePermissions.push(rule);
        }
      }
    });
  }

  revokeSitePermission(host: string, permission: SitePermissionType): void {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return;
    const dropSet = new Set<SitePermissionType>(
      permission === 'media'
        ? ['media', 'camera', 'microphone']
        : permission === 'camera' || permission === 'microphone'
          ? [permission, 'media']
          : [permission]
    );
    this.update((draft) => {
      draft.sitePermissions = draft.sitePermissions.filter(
        (r) => !(r.host.toLowerCase() === cleanHost && dropSet.has(r.permission))
      );
    });
  }

  resetSitePermissions(host: string): void {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return;
    this.update((draft) => {
      draft.sitePermissions = draft.sitePermissions.filter(
        (r) => r.host.toLowerCase() !== cleanHost
      );
    });
  }

  getPageModification(host: string): PageModificationRule | undefined {
    return this.config.pageModifications.find(
      (m) => m.host.toLowerCase() === host.toLowerCase()
    );
  }

  addPageSelector(host: string, selector: string): void {
    const cleanHost = host.trim().toLowerCase();
    const cleanSel = sanitizeCssSelector(selector);
    if (!cleanHost || !cleanSel) return;

    this.update((draft) => {
      const existing = draft.pageModifications.find(
        (m) => m.host.toLowerCase() === cleanHost
      );
      if (existing) {
        if (!existing.selectors.includes(cleanSel)) {
          existing.selectors.push(cleanSel);
        }
        existing.updatedAt = new Date().toISOString();
      } else {
        draft.pageModifications.push({
          host: cleanHost,
          selectors: [cleanSel],
          updatedAt: new Date().toISOString()
        });
      }
    });
  }

  removePageSelector(host: string, selector: string): void {
    const cleanHost = host.trim().toLowerCase();
    this.update((draft) => {
      const target = draft.pageModifications.find(
        (m) => m.host.toLowerCase() === cleanHost
      );
      if (!target) return;
      target.selectors = target.selectors.filter((s) => s !== selector);
      target.updatedAt = new Date().toISOString();
      if (target.selectors.length === 0) {
        draft.pageModifications = draft.pageModifications.filter(
          (m) => m.host.toLowerCase() !== cleanHost
        );
      }
    });
  }

  undoLastPageSelector(host: string): boolean {
    const cleanHost = host.trim().toLowerCase();
    let changed = false;
    this.update((draft) => {
      const target = draft.pageModifications.find(
        (m) => m.host.toLowerCase() === cleanHost
      );
      if (!target || target.selectors.length === 0) return;
      target.selectors.pop();
      target.updatedAt = new Date().toISOString();
      changed = true;
      if (target.selectors.length === 0) {
        draft.pageModifications = draft.pageModifications.filter(
          (m) => m.host.toLowerCase() !== cleanHost
        );
      }
    });
    return changed;
  }

  clearPageModifications(host: string): void {
    const cleanHost = host.trim().toLowerCase();
    this.update((draft) => {
      draft.pageModifications = draft.pageModifications.filter(
        (m) => m.host.toLowerCase() !== cleanHost
      );
    });
  }

  recordRecentUrl(url: string, title: string): void {
    if (!url || url.startsWith('about:') || url.startsWith('chrome-extension://')) return;
    const cleanTitle = (title || url).slice(0, 512);
    const top = this.config.recentUrls[0];
    if (top && top.url === url && top.title === cleanTitle) return;
    this.update(
      (draft) => {
        draft.recentUrls = [
          { url, title: cleanTitle, visitedAt: new Date().toISOString() },
          ...draft.recentUrls.filter((r) => r.url !== url)
        ].slice(0, 80);
      },
      { silent: true }
    );
  }

  clearRecentUrlsSince(cutoffMs: number | null): void {
    this.update((draft) => {
      if (cutoffMs === null) {
        draft.recentUrls = [];
      } else {
        draft.recentUrls = draft.recentUrls.filter((r) => {
          const ts = Date.parse(r.visitedAt);
          return Number.isNaN(ts) || ts < cutoffMs;
        });
      }
    });
  }

  private basicAuthWriteChain: Promise<void> = Promise.resolve();

  // Optional macOS Keychain-backed HTTP Basic Auth credential storage
  hasSavedBasicAuth(storageKey: string): boolean {
    if (!fs.existsSync(CREDENTIALS_PATH)) return false;
    try {
      const raw = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8')) as StoredCredentialMap;
      return Boolean(raw[storageKey]);
    } catch {
      return false;
    }
  }

  async getSavedBasicAuth(
    storageKey: string
  ): Promise<{ username: string; password: string } | null> {
    if (!fs.existsSync(CREDENTIALS_PATH)) return null;
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
      const raw = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8')) as StoredCredentialMap;
      const encoded = raw[storageKey];
      if (!encoded) return null;
      const { result: decrypted } = await safeStorage.decryptStringAsync(
        Buffer.from(encoded, 'base64')
      );
      return JSON.parse(decrypted) as { username: string; password: string };
    } catch {
      return null;
    }
  }

  saveBasicAuth(storageKey: string, username: string, password: string): Promise<void> {
    const run = this.basicAuthWriteChain.then(async () => {
      try {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
        this.ensureDirectories();
        let map: StoredCredentialMap = {};
        if (fs.existsSync(CREDENTIALS_PATH)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8')) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              map = parsed as StoredCredentialMap;
            }
          } catch {
            map = {};
          }
        }
        const encrypted = await safeStorage.encryptStringAsync(
          JSON.stringify({ username, password })
        );
        map[storageKey] = encrypted.toString('base64');
        const tmp = `${CREDENTIALS_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
        try {
          fs.writeFileSync(tmp, `${JSON.stringify(map, null, 2)}\n`, {
            encoding: 'utf8',
            mode: 0o600
          });
          fs.renameSync(tmp, CREDENTIALS_PATH);
        } catch (writeErr) {
          try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          } catch {
            // ignore cleanup error
          }
          throw writeErr;
        }
      } catch (err) {
        console.error('[velvy] Failed to save Basic Auth credential:', err);
      }
    });
    this.basicAuthWriteChain = run.catch(() => {});
    return run;
  }
}
