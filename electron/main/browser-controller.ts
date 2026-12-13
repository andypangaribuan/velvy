import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BaseWindow,
  type BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  Menu,
  MenuItem,
  nativeTheme,
  screen,
  session,
  shell,
  WebContentsView,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type Session,
  type WebContents,
  type WebFrameMain
} from 'electron';
import {
  THEME_MODES,
  type AdBlockerConfig,
  type ApiInspectorDockSide,
  type ApiInspectorResponseBody,
  type ApiInspectorState,
  type AppIconId,
  type BookmarkEntry,
  type BookmarkNode,
  type BookmarksTransferResult,
  type BrowserSnapshot,
  type CreateSpaceInput,
  type FavoriteApp,
  type GlanceInfo,
  type HistoryClearRange,
  type HistoryQueryResult,
  type OverlayState,
  type PasswordsTransferResult,
  type PersistedSessionState,
  type PersistedSpaceSession,
  type PersistedTabEntry,
  type PinnedTabEntry,
  type ResolvedTheme,
  type SaveFavoriteInput,
  type SavePasswordInput,
  type SecureDnsConfig,
  type SearchEngineId,
  type SpaceConfig,
  type SpaceRoutingRule,
  type TabInfo,
  type TabKind,
  type TabSwitcherEntry,
  type TechStackCheckResult,
  type TechStackItem,
  type ThemeMode,
  type UpdateSpaceInput
} from '@shared/types';
import {
  collectAllBookmarkUrls,
  collectBookmarkFolders,
  collectLeafBookmarksWithPath,
  countBookmarkNodes,
  findBookmarkByUrl as findBookmarkLeafByUrl,
  findBookmarkNodeById,
  isBookmarkFolder,
  isBookmarkLeaf,
  MAX_BOOKMARK_FOLDER_DEPTH,
  moveBookmarkNode,
  setAllBookmarkFoldersCollapsed,
  removeBookmarkNodeById,
  reorderBookmarkNodeBefore
} from '@shared/bookmarks';
import { IPC } from '@shared/ipc';
import {
  clampWindowBezelWidth,
  MACOS_LEGACY_WINDOW_OUTER_RADIUS,
  MACOS_WINDOW_OUTER_RADIUS
} from '@shared/layout';
import {
  DEFAULT_SHORTCUTS,
  normalizeComboString,
  resolveShortcuts,
  SHORTCUT_DEFINITIONS,
  type ShortcutMap,
  type ShortcutOverrides
} from '@shared/shortcuts';
import {
  findMatchingSpaceRoute,
  isAllowedWebOriginTarget,
  matchesAppModePattern,
  normalizeSiteHost,
  normalizeUrlInput
} from '@shared/url';
import { normalizeSecureDnsConfig } from '@shared/dns';
import { findClosestOpenedTabId, type OrderedSidebarSlot } from '@shared/tab-order';
import {
  AdBlockerManager,
  isInternalOrLocalHostname,
  normalizeBlockerHost
} from './ad-blocker';
import { applyMacDockIcon, isValidAppIconId } from './app-icon';
import { resolveVelvyVersion, type AppUpdater } from './app-updater';
import { CertAndAuthManager } from './cert-manager';
import {
  ConfigStore,
  VELVY_CONFIG_PATH,
  VELVY_EXTENSIONS_DIR
} from './config-store';
import {
  parseNetscapeBookmarksHtml,
  parsePasswordsCsv,
  serializeNetscapeBookmarksHtml,
  serializePasswordsCsv
} from './data-transfer';
import { DownloadManager } from './download-manager';
import { ApiInspectorManager } from './api-inspector';
import {
  buildElementPickerScript,
  buildFrameHideElementsScript,
  buildHideElementsCss,
  ELEMENT_PICKER_ISOLATED_WORLD_ID,
  sanitizeCssSelector
} from './element-picker';
import { ExtensionManager } from './extension-manager';
import {
  clearFaviconCacheForPartition,
  discoverDocumentFaviconUrls,
  resolveTabFaviconDataUri
} from './favicon-fetcher';
import { HistoryStore } from './history-store';
import { LayoutManager, type LayoutState } from './layout-manager';
import {
  forgetLinkPreviewWebContents,
  updateLinkPreviewInWebContents
} from './link-preview';
import {
  buildAutofillLoginScript,
  buildAutofillPopoverScript,
  HAS_PASSWORD_FIELD_SCRIPT,
  HIDE_AUTOFILL_POPOVER_SCRIPT,
  PASSWORD_ISOLATED_WORLD_ID,
  READ_LOGIN_FORM_SCRIPT,
  WAIT_FOR_LOGIN_SUBMIT_SCRIPT
} from './password-autofill';
import { isCredentialCompatibleWithPage, PasswordStore } from './password-store';
import { fetchSearchSuggestions } from './search-suggestions';
import { attachShortcutHandler, type ShortcutActions } from './shortcut-manager';
import { checkTechStackUpdates, getInstalledTechStack } from './tech-stack-checker';

export interface WindowServices {
  configStore: ConfigStore;
  historyStore: HistoryStore;
  passwordStore: PasswordStore;
  adBlocker: AdBlockerManager;
  downloadManager: DownloadManager;
  extensionManager: ExtensionManager;
  appUpdater: AppUpdater;
  defaultDownloadsDir: string;
  getCachedIsDefaultBrowser: () => boolean;
  refreshDefaultBrowserStatus: () => boolean;
  applySecureDns: (config: SecureDnsConfig) => void;
  getSecureDnsApplyError: () => string | null;
  configureSession: (ses: Session, opts?: { privateWindowId?: string }) => void;
  teardownPrivateSession: (ses: Session) => void;
  createWindow: (opts?: {
    isPrivate?: boolean;
    spaceId?: string;
    initialUrl?: string;
    restoreSession?: boolean;
    offsetFrom?: BaseWindow;
  }) => Promise<BrowserController>;
  getWindowCount: () => number;
  scheduleBroadcastAll: () => void;
  syncLayoutAll: () => void;
  refreshScrollbarsAll: () => Promise<void>;
  syncHoverPeekAll: () => void;
  refreshAutoSleepTimersAll: (favorites: boolean, pinned: boolean) => void;
  refreshPageModificationsAll: (host: string) => Promise<void>;
  refreshAdBlockerAll: (enabled: boolean) => Promise<void>;
  handleAdBlockerHostToggledAll: (host: string, enabledForHost: boolean) => Promise<boolean>;
  onSpaceDeleted: (spaceId: string, initiatorId: string) => Promise<void>;
  persistNormalSessions: (
    closingWindowId?: string,
    windowBounds?: { x?: number; y?: number; width: number; height: number }
  ) => void;
  canSaveWindowBounds: (ctrl: BrowserController) => boolean;
}

export interface WindowInitOptions {
  id: string;
  isPrivate: boolean;
  initialSpaceId?: string;
  restoreSession: boolean;
  initialBounds: {
    x?: number;
    y?: number;
    width: number;
    height: number;
  };
}

interface PendingPasswordCapture {
  host: string;
  origin: string;
  url: string;
  username: string;
  password: string;
  trigger: 'submit' | 'enter' | 'click' | 'pagehide';
  capturedAt: number;
  navigatedSinceCapture: boolean;
}

interface PendingPasswordSave {
  requestId: string;
  host: string;
  origin: string;
  username: string;
  password: string;
  isUpdate: boolean;
  existingId?: string;
}

interface RuntimeTab {
  info: TabInfo;
  view: WebContentsView | null;
  partition: string;
  lastActivatedAt: number;
  navigationEpoch: number;
  faviconSeq: number;
  passwordWatcherUrl?: string;
  autofillPopoverKey?: string;
  pendingPasswordCapture?: PendingPasswordCapture;
  pendingPasswordTimer?: NodeJS.Timeout;
  latePasswordCheckTimer?: NodeJS.Timeout;
}

interface ClosedTabEntry {
  spaceId: string;
  url: string;
  title: string;
  customTitle?: string;
  appMode: boolean;
  keepAlive: boolean;
  closedAt: number;
}

interface RuntimeGlance {
  spaceId: string;
  partition: string;
  view: WebContentsView;
  webContentsId: number;
  url: string;
  title: string;
  favicon?: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isAudible: boolean;
  isMuted: boolean;
  blockedCount: number;
  blockedPopupsCount: number;
  faviconSeq: number;
}

interface SavedSplitPair {
  leftTabId: string;
  rightTabId: string;
  focusedPane: 'left' | 'right';
}

interface SpaceRuntime {
  activeTabId: string | null;
  splitRightTabId: string | null;
  savedSplitPair: SavedSplitPair | null;
  splitRatio: number;
  focusedPane: 'left' | 'right';
}

const HIDE_SCROLLBARS_CSS = [
  'html, body, * {',
  '  scrollbar-width: none !important;',
  '  scrollbar-gutter: auto !important;',
  '}',
  'html::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar {',
  '  display: none !important;',
  '  width: 0 !important;',
  '  height: 0 !important;',
  '}'
].join('\n');

export class BrowserController {
  readonly id: string;
  readonly isPrivateWindow: boolean;
  readonly win: BaseWindow;
  readonly configStore: ConfigStore;
  readonly historyStore: HistoryStore;
  readonly certManager: CertAndAuthManager;
  readonly downloadManager: DownloadManager;
  readonly extensionManager: ExtensionManager;
  readonly passwordStore: PasswordStore;
  readonly adBlocker: AdBlockerManager;

  private readonly services: WindowServices;
  private readonly privatePartition: string | null;
  private readonly privateSpace: SpaceConfig | null;
  private readonly shouldRestoreSession: boolean;

  private shellView: WebContentsView;
  private overlayView: WebContentsView;
  private layoutManager: LayoutManager;
  private apiInspector: ApiInspectorManager;
  private apiInspectorView: WebContentsView | null = null;
  private apiInspectorWindow: BaseWindow | null = null;
  private apiInspectorDetaching = false;

  private tabs = new Map<string, RuntimeTab>();
  private closedTabsBySpace = new Map<string, ClosedTabEntry[]>();
  private webContentsToTabId = new Map<number, string>();
  private wcToTabIdWeak = new WeakMap<WebContents, string>();
  private childPopups = new Set<BrowserWindow>();
  private insertedCssKeys = new Map<number, string>();
  private pageModOpSeq = new Map<number, number>();
  private appliedPageModUrl = new Map<number, string>();
  private scrollbarCssKeys = new Map<number, string>();
  private scrollbarOpSeq = new Map<number, number>();
  private appliedCosmeticsUrl = new Map<number, string>();
  private lastLinkPreviewUrl = new Map<number, string>();
  private linkPreviewTimers = new Map<number, NodeJS.Timeout>();
  private openingShortcutTabs = new Map<string, Promise<void>>();
  private privateBlockNewTabsOverrides = new Map<string, boolean>();
  private spaceRuntime = new Map<string, SpaceRuntime>();

  private activeSpaceId: string;
  private readonly windowOuterCornerRadius: number;
  private sidebarCollapsed: boolean;
  private sidebarPeeking = false;
  private sidebarPeekClosing = false;
  private sidebarWidth: number;
  private sidebarOffset: number;
  private sidebarAnimTimer: NodeJS.Timeout | null = null;
  private peekCloseTimer: NodeJS.Timeout | null = null;
  private hoverLeaveSince: number | null = null;
  private overlay: OverlayState = null;
  private overlayNonce = 0;
  private glance: RuntimeGlance | null = null;
  private draggingResize: 'sidebar' | 'split' | null = null;
  private htmlFullScreenView: WebContentsView | null = null;
  private broadcastTimer: NodeJS.Timeout | null = null;
  private persistSessionTimer: NodeJS.Timeout | null = null;
  private boundsDebounceTimer: NodeJS.Timeout | null = null;
  private hoverPeekTimer: NodeJS.Timeout | null = null;
  private clipboardClearTimer: NodeJS.Timeout | null = null;
  private suggestAbortController: AbortController | null = null;
  private lastCopiedSecret: string | null = null;
  private pendingPasswordSave: PendingPasswordSave | null = null;
  private contextMenuOpen = false;
  private recordingShortcut = false;
  private suppressExtensionSelectTab = false;
  private metaKeyDown = false;
  private shiftKeyDown = false;
  private sessionRestored = false;
  isClosing = false;
  private disposed = false;
  private lastOverlayHadContent = true;
  private lastBroadcastTheme: ResolvedTheme | null = null;
  private cachedShortcutsRef: ShortcutOverrides | null = null;
  private cachedShortcutMap: ShortcutMap | null = null;
  private readonly shortcutActions: ShortcutActions;
  private onNativeThemeUpdated: (() => void) | null = null;
  private techStack: TechStackItem[] = getInstalledTechStack();
  private techStackCheckedAt: string | null = null;
  private techStackCheckInFlight: Promise<TechStackCheckResult> | null = null;

  constructor(services: WindowServices, opts: WindowInitOptions) {
    this.services = services;
    this.id = opts.id;
    this.isPrivateWindow = opts.isPrivate;
    this.shouldRestoreSession = !opts.isPrivate && opts.restoreSession;
    this.configStore = services.configStore;
    this.historyStore = services.historyStore;
    this.downloadManager = services.downloadManager;
    this.passwordStore = services.passwordStore;
    this.adBlocker = services.adBlocker;
    this.extensionManager = services.extensionManager;

    // Non-persistent Chromium partition (no "persist:" prefix) ensures zero disk storage for Private mode
    this.privatePartition = this.isPrivateWindow ? `velvy-private-${this.id}` : null;
    this.privateSpace = this.isPrivateWindow
      ? {
          id: 'private',
          name: 'Private',
          icon: '🕶️',
          accentColor: '#9333ea',
          partition: this.privatePartition!,
          isolatedSession: true,
          favorites: [],
          pinned: [],
          bookmarks: []
        }
      : null;

    const cfg = this.configStore.get();
    nativeTheme.themeSource = cfg.theme;
    const macMajor = Number.parseInt(process.getSystemVersion().split('.')[0] ?? '', 10);
    this.windowOuterCornerRadius =
      process.platform === 'darwin' && Number.isFinite(macMajor) && macMajor < 26
        ? MACOS_LEGACY_WINDOW_OUTER_RADIUS
        : MACOS_WINDOW_OUTER_RADIUS;

    if (this.isPrivateWindow) {
      this.activeSpaceId = 'private';
    } else if (opts.initialSpaceId && cfg.spaces.some((s) => s.id === opts.initialSpaceId)) {
      this.activeSpaceId = opts.initialSpaceId;
    } else {
      this.activeSpaceId = cfg.activeSpaceId;
    }

    this.sidebarCollapsed = cfg.sidebarCollapsed;
    this.sidebarWidth = cfg.sidebarWidth;
    this.sidebarOffset = this.sidebarCollapsed ? 0 : this.sidebarWidth;

    const bounds = opts.initialBounds;
    this.win = new BaseWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      minWidth: 780,
      minHeight: 520,
      title: this.isPrivateWindow ? 'Velvy — Private' : 'Velvy',
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 14, y: 14 },
      vibrancy: 'under-window',
      visualEffectState: 'active',
      backgroundColor: '#00000000',
      show: false
    });

    const preloadPath = path.join(__dirname, '../preload/ui.js');

    this.shellView = new WebContentsView({
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    this.shellView.setBackgroundColor('#00000000');

    this.overlayView = new WebContentsView({
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    this.overlayView.setBackgroundColor('#00000000');

    this.layoutManager = new LayoutManager(this.win, this.shellView, this.overlayView);

    this.apiInspector = new ApiInspectorManager((state) => {
      if (this.apiInspectorView && !this.apiInspectorView.webContents.isDestroyed()) {
        this.apiInspectorView.webContents.send(IPC.API_INSPECTOR_UPDATED, state);
      }
      if (this.apiInspectorWindow && !this.apiInspectorWindow.isDestroyed()) {
        const suffix = state.tabTitle ? ` — ${state.tabTitle}` : '';
        this.apiInspectorWindow.setTitle(`Inspect API${suffix}`);
      }
    });

    this.certManager = new CertAndAuthManager(
      this.configStore,
      (state) => this.setOverlay(state),
      () => this.services.scheduleBroadcastAll(),
      this.isPrivateWindow
    );

    this.shortcutActions = this.createShortcutActions();
    this.wireWindowLifecycle();
    this.wireShellAndOverlayShortcuts();
    this.hardenInternalUiViews();
  }

  isTrustedUiWebContents(wc: WebContents): boolean {
    return (
      wc === this.shellView.webContents ||
      wc === this.overlayView.webContents ||
      (this.apiInspectorView !== null && wc === this.apiInspectorView.webContents)
    );
  }

  ownsWebContents(wc: WebContents): boolean {
    if (this.glance && this.glance.view.webContents === wc) return true;
    if (this.getTabIdForWebContents(wc)) return true;
    for (const popup of this.childPopups) {
      if (!popup.isDestroyed() && popup.webContents === wc) return true;
    }
    return false;
  }

  ownsSession(ses: Session): boolean {
    if (this.isPrivateWindow && this.privatePartition) {
      return session.fromPartition(this.privatePartition) === ses;
    }
    return false;
  }

  hasRestoredSession(): boolean {
    return this.sessionRestored;
  }

  async createTabForExtension(
    details: chrome.tabs.CreateProperties,
    partition: string
  ): Promise<[WebContents, BaseWindow]> {
    const activeSpace = this.getActiveSpace();
    const space =
      this.getPartitionForSpace(activeSpace) === partition
        ? activeSpace
        : this.findSpaceByPartition(partition) || activeSpace;
    const shouldActivate = details.active !== false;
    if (shouldActivate && space.id !== this.activeSpaceId) {
      await this.switchSpace(space.id);
    }
    const url = details.url || 'about:blank';
    const tab = await this.createTab(space.id, url, 'today', {
      activate: shouldActivate
    });
    const wc = tab.view!.webContents;
    return [wc, this.win];
  }

  selectTabFromExtension(wc: WebContents): void {
    if (this.isClosing || this.suppressExtensionSelectTab) return;
    const tabId = this.getTabIdForWebContents(wc);
    if (tabId) void this.activateTab(tabId);
  }

  removeTabFromExtension(wc: WebContents): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    const tabId = this.getTabIdForWebContents(wc);
    if (tabId) this.closeTab(tabId);
  }

  private getTabIdForWebContents(wc: WebContents): string | undefined {
    if (!wc.isDestroyed()) {
      const byId = this.webContentsToTabId.get(wc.id);
      if (byId) return byId;
    }
    return this.wcToTabIdWeak.get(wc);
  }

  private getTrustedDevServerUrl(): string | null {
    if (app.isPackaged) return null;
    const raw = process.env['ELECTRON_RENDERER_URL'];
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return parsed.origin;
      }
    } catch {
      // ignore invalid URL
    }
    return null;
  }

  private isExternalProtocolUrl(targetUrl: string): boolean {
    return /^(mailto|tel|vscode|vscode-insiders|cursor|slack|zoommtg|itms-apps|sftp|ssh):/i.test(
      targetUrl
    );
  }

  private attachChildPopupHardening(parentWc: WebContents, ses: Session): void {
    parentWc.on('did-create-window', (childWin) => {
      this.childPopups.add(childWin);
      childWin.once('closed', () => {
        this.childPopups.delete(childWin);
      });
      const childWc = childWin.webContents;
      childWc.on('will-navigate', (event, targetUrl) => {
        const currentUrl = !childWc.isDestroyed() ? childWc.getURL() : '';
        if (this.isExternalProtocolUrl(targetUrl)) {
          event.preventDefault();
          this.certManager.handlePermissionRequest(
            childWc,
            'openExternal',
            (granted) => {
              if (granted) void shell.openExternal(targetUrl);
            },
            { requestingUrl: currentUrl, targetUrl }
          );
          return;
        }
        if (!isAllowedWebOriginTarget(targetUrl, currentUrl)) {
          event.preventDefault();
        }
      });

      childWc.setWindowOpenHandler((details) => {
        const openerUrl = !childWc.isDestroyed() ? childWc.getURL() : '';
        if (this.isExternalProtocolUrl(details.url)) {
          this.certManager.handlePermissionRequest(
            childWc,
            'openExternal',
            (granted) => {
              if (granted) void shell.openExternal(details.url);
            },
            { requestingUrl: openerUrl, targetUrl: details.url }
          );
          return { action: 'deny' };
        }
        if (details.url && details.url !== 'about:blank' && !isAllowedWebOriginTarget(details.url, openerUrl)) {
          return { action: 'deny' };
        }
        if (this.isBlockNewTabsEnabledForUrl(openerUrl) && !this.metaKeyDown && !this.shiftKeyDown) {
          return { action: 'deny' };
        }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 540,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              session: ses,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      });

      this.attachChildPopupHardening(childWc, ses);
    });
  }

  private hardenInternalUiViews(): void {
    const allowedDevOrigin = this.getTrustedDevServerUrl();
    const rawProdPrefix = pathToFileURL(path.resolve(__dirname, '../renderer')).href;
    const allowedProdDirPrefix = rawProdPrefix.endsWith('/') ? rawProdPrefix : `${rawProdPrefix}/`;

    const isAllowedUiUrl = (targetUrl: string): boolean => {
      if (!targetUrl) return false;
      if (allowedDevOrigin) {
        try {
          return new URL(targetUrl).origin === allowedDevOrigin;
        } catch {
          return false;
        }
      }
      return targetUrl.startsWith(allowedProdDirPrefix);
    };

    for (const view of [this.shellView, this.overlayView]) {
      const wc = view.webContents;
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-navigate', (event, url) => {
        if (!isAllowedUiUrl(url)) {
          event.preventDefault();
        }
      });
      wc.on('will-redirect', (event, url) => {
        if (!isAllowedUiUrl(url)) {
          event.preventDefault();
        }
      });
    }
  }

  async init(): Promise<void> {
    // Register crx:// icon handler for <browser-action-list> inside shellView
    this.extensionManager.registerShellCRXProtocol();

    // Load shell & overlay renderers
    const devServerUrl = this.getTrustedDevServerUrl();
    if (devServerUrl) {
      await Promise.all([
        this.shellView.webContents.loadURL(`${devServerUrl}/shell/index.html`),
        this.overlayView.webContents.loadURL(`${devServerUrl}/overlay/index.html`)
      ]);
    } else {
      await Promise.all([
        this.shellView.webContents.loadFile(path.join(__dirname, '../renderer/shell/index.html')),
        this.overlayView.webContents.loadFile(path.join(__dirname, '../renderer/overlay/index.html'))
      ]);
    }

    // Initialize active space session & Chrome extensions (skipped in Private windows)
    if (this.win.isDestroyed()) return;
    const activeSpace = this.getActiveSpace();
    await this.prepareSpaceSession(activeSpace);

    // Restore previously open non-favorite pages as SLEEPING (only on primary normal window)
    if (this.win.isDestroyed()) return;
    if (this.shouldRestoreSession) {
      await this.restoreSession();
    }
    this.sessionRestored = !this.isPrivateWindow;

    if (this.win.isDestroyed()) return;

    // Start hover-to-peek edge watcher (auto-sleep is centralized in WindowManager)
    this.syncHoverPeekWatcher();

    // Ensure initial layout & show window
    this.relayout();
    this.win.show();
    this.shellView.webContents.focus();

    this.broadcastSnapshot();
  }

  private clearActiveLinkPreviews(): void {
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      this.handleTargetUrlUpdate(this.glance.view.webContents, '');
    }
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    for (const tabId of [rt.activeTabId, rt.splitRightTabId]) {
      if (!tabId) continue;
      const tab = this.tabs.get(tabId);
      if (tab?.view && !tab.view.webContents.isDestroyed()) {
        this.handleTargetUrlUpdate(tab.view.webContents, '');
      }
    }
  }

  /**
   * Idempotent resource teardown invoked on `close` and `closed` (and on init failure).
   * Explicitly closes all child `WebContentsView`s (since Electron `BaseWindow` does not
   * auto-destroy child views), closes tracked OAuth popups, detaches Private sessions,
   * and releases every timer/map/listener so closed windows leave zero zombie processes or RAM leaks.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isClosing = true;

    if (this.onNativeThemeUpdated) {
      nativeTheme.removeListener('updated', this.onNativeThemeUpdated);
      this.onNativeThemeUpdated = null;
    }

    this.destroyApiInspectorResources();
    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
      this.suggestAbortController = null;
    }
    if (this.clipboardClearTimer) {
      clearTimeout(this.clipboardClearTimer);
      this.clipboardClearTimer = null;
      const secretToClear = this.lastCopiedSecret;
      this.lastCopiedSecret = null;
      if (secretToClear) {
        void clipboard
          .readText()
          .then((cur) => {
            if (cur === secretToClear) clipboard.clear();
          })
          .catch(() => {});
      }
    }
    if (this.boundsDebounceTimer) {
      clearTimeout(this.boundsDebounceTimer);
      this.boundsDebounceTimer = null;
    }
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    if (this.persistSessionTimer) {
      clearTimeout(this.persistSessionTimer);
      this.persistSessionTimer = null;
    }
    if (this.hoverPeekTimer) {
      clearInterval(this.hoverPeekTimer);
      this.hoverPeekTimer = null;
    }
    if (this.sidebarAnimTimer) {
      clearInterval(this.sidebarAnimTimer);
      this.sidebarAnimTimer = null;
    }
    this.clearPeekCloseTimer();
    for (const t of this.linkPreviewTimers.values()) {
      clearTimeout(t);
    }
    this.linkPreviewTimers.clear();

    // Resolve all pending prompts cleanly so destroyed WebContents never trigger setOverlay()
    this.certManager.cancelAllPending();
    this.pendingPasswordSave = null;

    // Close all child OAuth/SSO popup BrowserWindows owned by this window
    for (const popup of Array.from(this.childPopups)) {
      if (!popup.isDestroyed()) {
        try {
          popup.destroy();
        } catch {
          // ignore
        }
      }
    }
    this.childPopups.clear();

    if (this.glance) {
      this.closeGlance();
    }

    // Explicitly close every tab WebContents so BaseWindow teardown never leaks zombie renderers
    for (const tab of this.tabs.values()) {
      this.clearTabPasswordCaptureState(tab);
      if (!tab.view) continue;
      const wc = tab.view.webContents;
      const wcId = tab.info.webContentsId ?? (!wc.isDestroyed() ? wc.id : null);
      this.wcToTabIdWeak.delete(wc);
      if (wcId !== null) {
        this.webContentsToTabId.delete(wcId);
        this.insertedCssKeys.delete(wcId);
        this.pageModOpSeq.delete(wcId);
        this.appliedPageModUrl.delete(wcId);
        this.scrollbarCssKeys.delete(wcId);
        this.scrollbarOpSeq.delete(wcId);
        this.appliedCosmeticsUrl.delete(wcId);
        this.lastLinkPreviewUrl.delete(wcId);
        forgetLinkPreviewWebContents(wcId);
        this.adBlocker.forgetWebContents(wcId);
      }
      if (!this.isPrivateWindow) {
        this.extensionManager.removeTab(tab.partition, wc);
      }
      this.layoutManager.unmount(tab.view);
      if (!wc.isDestroyed()) {
        try {
          wc.close({ waitForBeforeUnload: false });
        } catch {
          // ignore
        }
      }
      tab.view = null;
      tab.info.webContentsId = null;
    }
    this.tabs.clear();
    this.closedTabsBySpace.clear();
    this.spaceRuntime.clear();
    this.openingShortcutTabs.clear();
    this.webContentsToTabId.clear();
    this.insertedCssKeys.clear();
    this.pageModOpSeq.clear();
    this.appliedPageModUrl.clear();
    this.scrollbarCssKeys.clear();
    this.scrollbarOpSeq.clear();
    this.appliedCosmeticsUrl.clear();
    this.lastLinkPreviewUrl.clear();
    this.htmlFullScreenView = null;

    // Close internal UI WebContentsViews
    for (const uiView of [this.shellView, this.overlayView]) {
      const wc = uiView.webContents;
      if (!wc.isDestroyed()) {
        try {
          wc.close({ waitForBeforeUnload: false });
        } catch {
          // ignore
        }
      }
    }
    this.layoutManager.clearAll();

    // Detach listeners and scrub ephemeral Private storage strictly AFTER all Private views/popups closed
    if (this.isPrivateWindow && this.privatePartition) {
      clearFaviconCacheForPartition(this.privatePartition);
      const privSes = session.fromPartition(this.privatePartition);
      this.services.teardownPrivateSession(privSes);
    }
  }

  private wireWindowLifecycle(): void {
    this.win.on('resize', () => {
      this.relayout();
      if (this.glance) {
        this.scheduleBroadcast();
      }
    });

    const getWindowBoundsPayload = ():
      | { x?: number; y?: number; width: number; height: number }
      | undefined => {
      if (this.win.isDestroyed() || !this.services.canSaveWindowBounds(this)) return undefined;
      const b = this.win.getBounds();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    };

    const saveWindowBounds = (): void => {
      const nextBounds = getWindowBoundsPayload();
      if (!nextBounds) return;
      this.configStore.update(
        (draft) => {
          draft.windowBounds = nextBounds;
        },
        { silent: true }
      );
    };

    const scheduleSaveBounds = (): void => {
      if (this.boundsDebounceTimer) clearTimeout(this.boundsDebounceTimer);
      this.boundsDebounceTimer = setTimeout(() => {
        this.boundsDebounceTimer = null;
        saveWindowBounds();
      }, 400);
    };

    this.win.on('resized', scheduleSaveBounds);
    this.win.on('moved', scheduleSaveBounds);
    this.win.on('focus', () => {
      this.syncHoverPeekWatcher();
    });
    this.win.on('minimize', () => {
      this.syncHoverPeekWatcher();
    });
    this.win.on('hide', () => {
      this.syncHoverPeekWatcher();
    });
    this.win.on('blur', () => {
      this.metaKeyDown = false;
      this.shiftKeyDown = false;
      this.clearActiveLinkPreviews();
      if (this.draggingResize) {
        this.setDraggingResize(null);
      }
      if (this.sidebarPeeking) {
        this.setSidebarPeek(false);
      }
      this.syncHoverPeekWatcher();
    });
    // macOS 2-finger trackpad swipe Back / Forward
    this.win.on('swipe', (_event, direction) => {
      if (this.overlay) return;
      if (this.glance) {
        if (direction === 'left') this.glanceGoBack();
        else if (direction === 'right') this.glanceGoForward();
        return;
      }
      if (direction === 'left') this.goBack();
      else if (direction === 'right') this.goForward();
    });
    this.onNativeThemeUpdated = () => {
      if (this.isClosing || this.win.isDestroyed()) return;
      this.refreshAutofillPopoversForOpenTabs();
      this.broadcastSnapshot();
    };
    nativeTheme.on('updated', this.onNativeThemeUpdated);

    this.win.on('close', () => {
      // Persist bounds & full tab session in ONE atomic write BEFORE tearing down views
      const finalBounds = getWindowBoundsPayload();
      if (!this.isPrivateWindow) {
        this.services.persistNormalSessions(this.id, finalBounds);
      }
      this.dispose();
    });

    this.win.on('closed', () => {
      this.dispose();
    });
  }

  private animateSidebarOffsetTo(target: number, durationMs = 190): void {
    if (this.sidebarAnimTimer) {
      clearInterval(this.sidebarAnimTimer);
      this.sidebarAnimTimer = null;
    }

    const startOffset = this.sidebarOffset;
    if (Math.abs(target - startOffset) < 1) {
      this.sidebarOffset = target;
      this.relayout();
      return;
    }

    // Scale duration slightly when reversing mid-flight so speed stays natural
    const distanceRatio = Math.min(1, Math.abs(target - startOffset) / Math.max(1, this.sidebarWidth));
    const effectiveDuration = Math.max(85, Math.round(durationMs * (0.4 + 0.6 * distanceRatio)));
    const startTime = performance.now();
    let lastRoundedOffset = Math.round(startOffset);

    this.sidebarAnimTimer = setInterval(() => {
      if (this.win.isDestroyed() || this.isClosing) {
        if (this.sidebarAnimTimer) {
          clearInterval(this.sidebarAnimTimer);
          this.sidebarAnimTimer = null;
        }
        return;
      }

      const elapsed = performance.now() - startTime;
      const t = Math.min(1, elapsed / effectiveDuration);
      // Smooth cubic ease-out matching CSS cubic-bezier(0.22, 1, 0.36, 1)
      const eased = 1 - (1 - t) ** 3;
      const nextOffset = startOffset + (target - startOffset) * eased;
      const nextRounded = Math.round(nextOffset);
      this.sidebarOffset = nextOffset;

      if (t >= 1) {
        if (this.sidebarAnimTimer) {
          clearInterval(this.sidebarAnimTimer);
          this.sidebarAnimTimer = null;
        }
        this.sidebarOffset = target;
        this.layoutManager.layout(this.getLayoutState());
        if (this.glance) this.broadcastSnapshot();
      } else if (nextRounded !== lastRoundedOffset) {
        lastRoundedOffset = nextRounded;
        this.layoutManager.layout(this.getLayoutState());
        if (this.glance) this.scheduleBroadcast();
      }
    }, 12);
  }

  private popupMenu(menu: Menu): void {
    if (this.win.isDestroyed() || this.isClosing) return;
    this.contextMenuOpen = true;
    this.metaKeyDown = false;
    this.shiftKeyDown = false;
    menu.popup({
      window: this.win,
      callback: () => {
        this.contextMenuOpen = false;
        this.metaKeyDown = false;
        this.shiftKeyDown = false;
      }
    });
  }

  private syncHoverPeekWatcher(): void {
    const canPoll =
      !this.isClosing &&
      !this.win.isDestroyed() &&
      this.sidebarCollapsed &&
      this.configStore.get().hoverPeekEnabled &&
      this.win.isVisible() &&
      !this.win.isMinimized() &&
      (this.win.isFocused() || this.sidebarPeeking);

    if (!canPoll) {
      if (this.hoverPeekTimer) {
        clearInterval(this.hoverPeekTimer);
        this.hoverPeekTimer = null;
      }
      return;
    }
    if (!this.hoverPeekTimer) {
      this.hoverPeekTimer = setInterval(() => this.checkHoverPeek(), 40);
    }
  }

  private checkHoverPeek(): void {
    if (this.isClosing || this.win.isDestroyed() || !this.win.isVisible() || this.win.isMinimized()) {
      this.syncHoverPeekWatcher();
      return;
    }
    if (!this.sidebarCollapsed || !this.configStore.get().hoverPeekEnabled) {
      this.syncHoverPeekWatcher();
      return;
    }
    if (!this.sidebarPeeking && !this.win.isFocused()) {
      this.syncHoverPeekWatcher();
      return;
    }
    if (
      this.htmlFullScreenView ||
      this.overlay ||
      this.glance ||
      this.draggingResize ||
      this.contextMenuOpen
    ) {
      return;
    }

    const pt = screen.getCursorScreenPoint();
    const b = this.win.getContentBounds();
    const inY = pt.y >= b.y && pt.y <= b.y + b.height;
    const cfg = this.configStore.get();
    const bezelW = cfg.windowBezel ? Math.max(2, Math.min(10, Math.round(cfg.windowBezelWidth ?? 6))) : 0;
    const cardLeft = bezelW > 0 ? Math.min(8, Math.max(6, bezelW)) : 6;

    if (!this.sidebarPeeking) {
      this.hoverLeaveSince = null;
      const triggerEdge = Math.max(8, bezelW + 4);
      // Works even on 100% bezel-less web views covering x=0..width
      if (inY && pt.x >= b.x - 2 && pt.x <= b.x + triggerEdge) {
        this.setSidebarPeek(true);
      }
    } else {
      const stillInSidebar =
        inY && pt.x >= b.x - 4 && pt.x <= b.x + cardLeft + this.sidebarWidth + 16;
      if (stillInSidebar) {
        this.hoverLeaveSince = null;
      } else {
        const now = performance.now();
        if (this.hoverLeaveSince === null) {
          this.hoverLeaveSince = now;
        } else if (now - this.hoverLeaveSince >= 110) {
          this.hoverLeaveSince = null;
          this.setSidebarPeek(false);
        }
      }
    }
  }

  runAutoSleepCheck(): void {
    const cfg = this.configStore.get();
    const minutes = cfg.autoSleepMinutes;
    const now = Date.now();
    const activeRt = this.getSpaceRuntime(this.activeSpaceId);

    // Keep currently visible active/split pane(s) fresh so idle time only counts while inactive
    if (activeRt.activeTabId) {
      const left = this.tabs.get(activeRt.activeTabId);
      if (left && left.view && !left.info.isSleeping) {
        left.lastActivatedAt = now;
      }
    }
    if (activeRt.splitRightTabId) {
      const right = this.tabs.get(activeRt.splitRightTabId);
      if (right && right.view && !right.info.isSleeping) {
        right.lastActivatedAt = now;
      }
    }

    if (!minutes || minutes <= 0) return;
    const idleThresholdMs = minutes * 60_000;

    for (const tab of this.tabs.values()) {
      if (tab.info.isSleeping || !tab.view) continue;
      // Never auto-sleep currently visible or audio-playing tabs
      if (
        tab.info.spaceId === this.activeSpaceId &&
        (tab.info.id === activeRt.activeTabId || tab.info.id === activeRt.splitRightTabId)
      ) {
        continue;
      }
      if (tab.info.isAudible) continue;

      if (tab.info.kind === 'favorite' || tab.info.favoriteId) {
        if (!cfg.autoSleepFavorites) continue;
        const space = this.findSpaceById(tab.info.spaceId);
        const fav = tab.info.favoriteId
          ? space?.favorites.find((f) => f.id === tab.info.favoriteId)
          : undefined;
        // Config entry is authoritative so unchecking Prevent Auto-Sleep in sibling windows takes effect immediately
        const protectedFav = fav ? Boolean(fav.preventAutoSleep) : Boolean(tab.info.preventAutoSleep);
        if (protectedFav) continue;
      } else if (tab.info.kind === 'pinned' || tab.info.pinnedId) {
        if (!cfg.autoSleepPinned) continue;
        const space = this.findSpaceById(tab.info.spaceId);
        const pinned =
          space && tab.info.pinnedId
            ? this.findPinnedTabEntry(space, tab.info.pinnedId)
            : undefined;
        const protectedPinned = pinned
          ? Boolean(pinned.preventAutoSleep)
          : Boolean(tab.info.preventAutoSleep);
        if (protectedPinned) continue;
      } else if (tab.info.keepAlive) {
        continue;
      }

      if (now - tab.lastActivatedAt >= idleThresholdMs) {
        this.sleepTab(tab.info.id);
      }
    }
  }

  private async restoreSession(): Promise<void> {
    const saved = this.configStore.get().sessionRestore;
    if (!saved || !Array.isArray(saved.tabs) || saved.tabs.length === 0) return;

    const validSpaceIds = new Set(this.configStore.get().spaces.map((s) => s.id));

    for (const entry of saved.tabs) {
      // Never restore Favorite apps — keep them closed until explicitly opened by the user
      if ((entry.kind as string) === 'favorite') continue;
      if (!validSpaceIds.has(entry.spaceId)) continue;
      if (!entry.url || entry.url === 'about:blank') continue;

      const space = this.findSpaceById(entry.spaceId);
      if (!space) continue;

      let kind: 'pinned' | 'today' = entry.kind === 'pinned' ? 'pinned' : 'today';
      let pinnedId = entry.pinnedId;
      let pinnedUrl = entry.pinnedUrl;

      // If pinned item was removed from config.json while closed, gracefully restore as Today tab
      if (kind === 'pinned' && pinnedId && !this.findPinnedTabEntry(space, pinnedId)) {
        kind = 'today';
        pinnedId = undefined;
        pinnedUrl = undefined;
      }

      const id = entry.id || crypto.randomUUID();
      if (this.tabs.has(id)) continue;

      // Restore ALL pages (both Today and Pinned) in SLEEPING state so zero RAM is used until clicked
      const pinnedEntry =
        kind === 'pinned' && pinnedId ? this.findPinnedTabEntry(space, pinnedId) : null;
      const info: TabInfo = {
        id,
        webContentsId: null,
        spaceId: space.id,
        kind,
        pinnedId,
        pinnedUrl,
        title: entry.title || entry.url,
        customTitle: entry.customTitle || pinnedEntry?.customTitle,
        url: entry.url,
        favicon: entry.favicon,
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        isAudible: false,
        isMuted: false,
        isSleeping: true,
        appMode: Boolean(entry.appMode),
        keepAlive: Boolean(entry.keepAlive),
        preventAutoSleep: Boolean(pinnedEntry?.preventAutoSleep),
        zoomFactor: 1
      };

      const runtimeTab: RuntimeTab = {
        info,
        view: null,
        partition: this.getPartitionForSpace(space),
        lastActivatedAt: Date.now(),
        navigationEpoch: 0,
        faviconSeq: 0
      };

      this.tabs.set(id, runtimeTab);
    }

    // Keep all Space active panes empty on startup — only the page the user clicks will wake & open
    for (const space of this.configStore.get().spaces) {
      const savedSpace = saved.spaces?.[space.id];
      const rt = this.getSpaceRuntime(space.id);
      rt.activeTabId = null;
      rt.splitRightTabId = null;
      rt.splitRatio =
        typeof savedSpace?.splitRatio === 'number'
          ? Math.max(0.2, Math.min(0.8, savedSpace.splitRatio))
          : 0.5;
      rt.focusedPane = 'left';
    }
  }

  buildPersistedSession(): PersistedSessionState {
    const persistedTabs: PersistedTabEntry[] = [];
    const savedTabIdsBySpace = new Map<string, Set<string>>();
    const savedTabListBySpace = new Map<string, string[]>();

    for (const tab of this.tabs.values()) {
      // Strictly exclude Favorite pages so they always stay closed on relaunch
      if (tab.info.kind === 'favorite' || tab.info.favoriteId) continue;
      if (!tab.info.url || tab.info.url === 'about:blank') continue;

      persistedTabs.push({
        id: tab.info.id,
        spaceId: tab.info.spaceId,
        kind: tab.info.kind === 'pinned' ? 'pinned' : 'today',
        pinnedId: tab.info.pinnedId,
        pinnedUrl: tab.info.pinnedUrl,
        title: tab.info.title,
        customTitle: tab.info.customTitle,
        url: tab.info.url,
        favicon: tab.info.favicon,
        appMode: tab.info.appMode,
        keepAlive: tab.info.keepAlive
      });

      const idSet = savedTabIdsBySpace.get(tab.info.spaceId) || new Set<string>();
      idSet.add(tab.info.id);
      savedTabIdsBySpace.set(tab.info.spaceId, idSet);

      const idList = savedTabListBySpace.get(tab.info.spaceId) || [];
      idList.push(tab.info.id);
      savedTabListBySpace.set(tab.info.spaceId, idList);
    }

    const persistedSpaces: Record<string, PersistedSpaceSession> = {};
    for (const space of this.configStore.get().spaces) {
      const rt = this.spaceRuntime.get(space.id);
      const validIds = savedTabIdsBySpace.get(space.id);
      const idList = savedTabListBySpace.get(space.id) || [];

      if (!validIds || validIds.size === 0) {
        persistedSpaces[space.id] = {
          activeTabId: null,
          splitRightTabId: null,
          splitRatio: rt?.splitRatio ?? 0.5,
          focusedPane: 'left'
        };
        continue;
      }

      let activeTabId = rt?.activeTabId && validIds.has(rt.activeTabId) ? rt.activeTabId : null;
      let splitRightTabId =
        rt?.splitRightTabId &&
        validIds.has(rt.splitRightTabId) &&
        rt.splitRightTabId !== activeTabId
          ? rt.splitRightTabId
          : null;

      if (!activeTabId && splitRightTabId) {
        activeTabId = splitRightTabId;
        splitRightTabId = null;
      }
      if (!activeTabId && idList.length > 0) {
        activeTabId = idList[idList.length - 1];
      }

      persistedSpaces[space.id] = {
        activeTabId,
        splitRightTabId,
        splitRatio: rt?.splitRatio ?? 0.5,
        focusedPane: rt?.focusedPane === 'right' && splitRightTabId ? 'right' : 'left'
      };
    }

    return { tabs: persistedTabs, spaces: persistedSpaces };
  }

  persistSessionNow(): void {
    if (this.isPrivateWindow || !this.sessionRestored || this.isClosing) return;
    if (this.persistSessionTimer) {
      clearTimeout(this.persistSessionTimer);
      this.persistSessionTimer = null;
    }
    this.services.persistNormalSessions();
  }

  private schedulePersistSession(): void {
    if (this.isPrivateWindow || !this.sessionRestored || this.isClosing) return;
    if (this.persistSessionTimer) clearTimeout(this.persistSessionTimer);
    this.persistSessionTimer = setTimeout(() => {
      this.persistSessionTimer = null;
      this.persistSessionNow();
    }, 2000);
  }

  private getResolvedShortcuts(): ShortcutMap {
    const raw = this.configStore.get().shortcuts;
    if (this.cachedShortcutsRef !== raw || !this.cachedShortcutMap) {
      this.cachedShortcutsRef = raw;
      this.cachedShortcutMap = resolveShortcuts(raw);
    }
    return this.cachedShortcutMap;
  }

  private createShortcutActions(): ShortcutActions {
    return {
      getShortcuts: () => this.getResolvedShortcuts(),
      isRecordingShortcut: () => this.recordingShortcut,
      onModifierState: (meta, shift) => {
        this.metaKeyDown = meta;
        this.shiftKeyDown = shift;
      },
      isAppModeActive: (wc) => {
        const tabId = this.getTabIdForWebContents(wc);
        if (!tabId) return false;
        return Boolean(this.tabs.get(tabId)?.info.appMode);
      },
      isFocusedTabAppMode: () => Boolean(this.getFocusedTab()?.info.appMode),
      isOverlayOpen: () => this.overlay !== null || this.glance !== null,
      hasDomOverlayOpen: () => this.overlay !== null && this.overlay.type !== 'tab-switcher',
      isBlockingModalOpen: () =>
        this.overlay !== null &&
        this.overlay.type !== 'command-bar' &&
        this.overlay.type !== 'find' &&
        this.overlay.type !== 'site-info' &&
        this.overlay.type !== 'tab-switcher',
      isTransientBarOpen: () =>
        this.overlay?.type === 'command-bar' ||
        this.overlay?.type === 'find' ||
        this.overlay?.type === 'site-info',
      isDraggingResize: () => this.draggingResize !== null,
      endResizeDrag: () => this.setDraggingResize(null),
      isTabSwitcherOpen: () => this.overlay?.type === 'tab-switcher',
      stepTabSwitcher: (delta) => this.stepTabSwitcher(delta),
      hideOverlay: () => {
        if (this.overlay !== null) {
          this.dismissOverlay();
        } else if (this.glance !== null) {
          this.closeGlance();
        }
      },
      toggleSidebar: () => this.toggleSidebar(),
      newWindow: () => void this.openNewWindow(),
      newPrivateWindow: () => void this.openNewPrivateWindow(),
      openHistory: () => this.setOverlay({ type: 'history' }),
      openCommandBar: (target) => {
        const focusedTab = this.getFocusedTab();
        const initialQuery =
          target === 'current-tab'
            ? (this.glance?.url ?? focusedTab?.info.url ?? '')
            : '';
        this.overlayNonce += 1;
        this.setOverlay({
          type: 'command-bar',
          initialQuery,
          target,
          openNonce: this.overlayNonce
        });
      },
      closeActiveTab: () => {
        if (this.glance) {
          this.closeGlance();
          return;
        }
        const focused = this.getFocusedTab();
        if (focused) this.closeTab(focused.info.id);
      },
      reopenClosedTab: () => void this.reopenClosedTab(),
      toggleMuteTab: () => {
        if (this.glance) {
          this.glanceToggleMute();
          return;
        }
        this.toggleMuteTab();
      },
      printPage: () => {
        if (this.glance && !this.glance.view.webContents.isDestroyed()) {
          this.glance.view.webContents.print({ silent: false, printBackground: true });
          return;
        }
        this.printPage();
      },
      autofillPassword: () => void this.triggerSmartAutofill(),
      reloadActiveTab: (ignoreCache) => {
        if (this.glance) {
          this.glanceReload(ignoreCache);
          return;
        }
        const focused = this.getFocusedTab();
        if (focused) this.reloadTab(focused.info.id, ignoreCache);
      },
      openFindBar: () => {
        this.overlayNonce += 1;
        if (this.overlay?.type === 'find') {
          this.setOverlay({ ...this.overlay, openNonce: this.overlayNonce });
        } else {
          this.setOverlay({
            type: 'find',
            query: '',
            activeMatchOrdinal: 0,
            matches: 0,
            openNonce: this.overlayNonce
          });
        }
      },
      toggleDevTools: () => {
        if (this.glance && !this.glance.view.webContents.isDestroyed()) {
          const wc = this.glance.view.webContents;
          if (wc.isDevToolsOpened()) wc.closeDevTools();
          else wc.openDevTools({ mode: 'detach' });
          return;
        }
        this.openDevTools();
      },
      toggleSplitView: () => {
        const rt = this.getSpaceRuntime(this.activeSpaceId);
        if (rt.splitRightTabId) {
          this.closeSplitView();
        } else {
          this.setOverlay({ type: 'command-bar', initialQuery: '', target: 'split-right' });
        }
      },
      toggleAppMode: () => {
        const focused = this.getFocusedTab();
        if (focused) this.toggleAppMode(focused.info.id);
      },
      copyCurrentUrl: () => {
        if (this.glance) {
          this.glanceCopyUrl();
          return;
        }
        this.copyCurrentUrl();
      },
      goBack: () => {
        if (this.glance) {
          this.glanceGoBack();
          return;
        }
        this.goBack();
      },
      goForward: () => {
        if (this.glance) {
          this.glanceGoForward();
          return;
        }
        this.goForward();
      },
      zoomIn: () => {
        if (this.glance) {
          this.adjustGlanceZoom(0.1);
          return;
        }
        this.adjustZoom(0.1);
      },
      zoomOut: () => {
        if (this.glance) {
          this.adjustGlanceZoom(-0.1);
          return;
        }
        this.adjustZoom(-0.1);
      },
      zoomReset: () => {
        if (this.glance) {
          this.setGlanceZoom(1);
          return;
        }
        this.setZoom(1);
      },
      openFavoriteIndex: (index) => {
        if (this.isPrivateWindow) return;
        const space = this.getActiveSpace();
        const fav = space.favorites[index];
        if (fav) void this.openFavorite(space.id, fav.id);
      },
      cycleSpace: (delta) => {
        if (this.isPrivateWindow) return;
        const spaces = this.configStore.get().spaces;
        if (spaces.length <= 1) return;
        const idx = spaces.findIndex((s) => s.id === this.activeSpaceId);
        const nextIdx = (idx + delta + spaces.length) % spaces.length;
        void this.switchSpace(spaces[nextIdx].id);
      },
      openSettings: () => this.setOverlay({ type: 'settings' }),
      openExtensions: () => {
        if (this.isPrivateWindow) return;
        this.setOverlay({ type: 'extensions' });
      },
      openShortcutsHelp: () => this.setOverlay({ type: 'shortcuts' }),
      hideApp: () => app.hide(),
      minimizeWindow: () => {
        if (!this.win.isDestroyed()) this.win.minimize();
      },
      toggleFullScreen: () => {
        if (!this.win.isDestroyed()) this.win.setFullScreen(!this.win.isFullScreen());
      }
    };
  }

  private wireShellAndOverlayShortcuts(): void {
    attachShortcutHandler(this.shellView.webContents, this.shortcutActions, true, false);
    attachShortcutHandler(this.overlayView.webContents, this.shortcutActions, true, true);
  }

  private async prepareSpaceSession(space: SpaceConfig): Promise<Session> {
    const partition = this.getPartitionForSpace(space);
    const ses = session.fromPartition(partition);

    this.services.configureSession(ses, this.isPrivateWindow ? { privateWindowId: this.id } : undefined);

    if (!this.isPrivateWindow) {
      await this.extensionManager.ensureSessionInitialized(partition);
    }
    return ses;
  }

  getPartitionForSpace(space: SpaceConfig): string {
    if (this.isPrivateWindow && this.privatePartition) {
      return this.privatePartition;
    }
    return space.isolatedSession ? space.partition : 'persist:velvy-shared';
  }

  getActiveSpace(): SpaceConfig {
    if (this.isPrivateWindow && this.privateSpace) {
      return this.privateSpace;
    }
    const cfg = this.configStore.get();
    return cfg.spaces.find((s) => s.id === this.activeSpaceId) || cfg.spaces[0];
  }

  private findSpaceById(spaceId: string): SpaceConfig | undefined {
    if (this.isPrivateWindow && this.privateSpace) {
      return this.privateSpace;
    }
    return this.configStore.get().spaces.find((s) => s.id === spaceId);
  }

  private findSpaceByPartition(partition: string): SpaceConfig | undefined {
    if (this.isPrivateWindow && this.privateSpace) {
      return this.privateSpace;
    }
    return this.configStore.get().spaces.find((s) => this.getPartitionForSpace(s) === partition);
  }

  private getSpaceRuntime(spaceId: string): SpaceRuntime {
    let rt = this.spaceRuntime.get(spaceId);
    if (!rt) {
      rt = {
        activeTabId: null,
        splitRightTabId: null,
        savedSplitPair: null,
        splitRatio: 0.5,
        focusedPane: 'left'
      };
      this.spaceRuntime.set(spaceId, rt);
    }
    return rt;
  }

  private getValidSavedSplitPair(spaceId: string): SavedSplitPair | null {
    const rt = this.getSpaceRuntime(spaceId);
    const pair = rt.savedSplitPair;
    if (!pair) return null;
    const left = this.tabs.get(pair.leftTabId);
    const right = this.tabs.get(pair.rightTabId);
    if (
      !left ||
      !right ||
      left.info.id === right.info.id ||
      left.info.spaceId !== spaceId ||
      right.info.spaceId !== spaceId
    ) {
      rt.savedSplitPair = null;
      return null;
    }
    return pair;
  }

  private parkActiveSplitPairIfNeeded(spaceId: string, incomingTabId: string): void {
    const rt = this.getSpaceRuntime(spaceId);
    if (
      rt.activeTabId &&
      rt.splitRightTabId &&
      incomingTabId !== rt.activeTabId &&
      incomingTabId !== rt.splitRightTabId
    ) {
      rt.savedSplitPair = {
        leftTabId: rt.activeTabId,
        rightTabId: rt.splitRightTabId,
        focusedPane: rt.focusedPane
      };
      rt.splitRightTabId = null;
    }
  }

  private clearSavedSplitPairIfContains(spaceId: string, tabId: string): void {
    const rt = this.getSpaceRuntime(spaceId);
    if (
      rt.savedSplitPair &&
      (rt.savedSplitPair.leftTabId === tabId || rt.savedSplitPair.rightTabId === tabId)
    ) {
      rt.savedSplitPair = null;
    }
  }

  private getOpenInSplitViewMenuLabel(spaceId: string, targetTabId?: string): string {
    const rt = this.getSpaceRuntime(spaceId);
    if (rt.activeTabId && rt.splitRightTabId) {
      if (targetTabId && targetTabId === rt.activeTabId) return 'Focus Left Split Pane';
      if (targetTabId && targetTabId === rt.splitRightTabId) return 'Focus Right Split Pane';
      return rt.focusedPane === 'left'
        ? 'Open in Split View (Replace Left)'
        : 'Open in Split View (Replace Right)';
    }
    return 'Open in Split View';
  }

  private getLayoutState(): LayoutState {
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    const cfg = this.configStore.get();
    const inspectedTabId = this.apiInspector.getInspectedTabId();
    const inspectedTabVisible =
      this.apiInspector.isOpen() &&
      inspectedTabId !== null &&
      (rt.activeTabId === inspectedTabId || rt.splitRightTabId === inspectedTabId);
    return {
      windowBezel: cfg.windowBezel,
      windowBezelWidth: cfg.windowBezelWidth,
      windowOuterCornerRadius: this.windowOuterCornerRadius,
      sidebarCollapsed: this.sidebarCollapsed,
      sidebarPeeking: this.sidebarPeeking,
      sidebarPeekClosing: this.sidebarPeekClosing,
      sidebarWidth: this.sidebarWidth,
      sidebarOffset: this.sidebarOffset,
      splitRatio: rt.splitRatio,
      overlayVisible: this.overlay !== null,
      overlayType: this.overlay?.type ?? null,
      draggingResize: this.draggingResize !== null,
      glanceView: this.glance?.view ?? null,
      htmlFullScreenView: this.htmlFullScreenView,
      apiInspectorView: inspectedTabVisible ? this.apiInspectorView : null,
      apiInspectorDockSide: this.apiInspector.getDockSide(),
      apiInspectorSizeRatio: this.apiInspector.getSizeRatio()
    };
  }

  private relayout(): void {
    if (this.win.isDestroyed()) return;
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    const leftTab = rt.activeTabId ? this.tabs.get(rt.activeTabId) : null;
    const rightTab = rt.splitRightTabId ? this.tabs.get(rt.splitRightTabId) : null;

    if (leftTab && !leftTab.view && !leftTab.info.isSleeping) {
      leftTab.info.isLoading = true;
      this.mountTabView(leftTab, leftTab.info.url);
    }
    if (rightTab && !rightTab.view && !rightTab.info.isSleeping) {
      rightTab.info.isLoading = true;
      this.mountTabView(rightTab, rightTab.info.url);
    }

    this.layoutManager.setActiveViews(
      leftTab?.view ?? null,
      rightTab?.view ?? null,
      this.getLayoutState()
    );
  }

  private syncExtensionActiveTab(partition: string, wc: WebContents): void {
    if (this.isPrivateWindow) return;
    this.suppressExtensionSelectTab = true;
    try {
      this.extensionManager.selectTab(partition, wc);
    } finally {
      this.suppressExtensionSelectTab = false;
    }
  }

  private getFocusedTab(): RuntimeTab | null {
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    const targetId =
      rt.focusedPane === 'right' && rt.splitRightTabId ? rt.splitRightTabId : rt.activeTabId;
    return targetId ? this.tabs.get(targetId) ?? null : null;
  }

  // ---------------------------------------------------------------------------
  // Tab Creation & WebContentsView Lifecycle
  // ---------------------------------------------------------------------------

  async createTab(
    spaceId: string,
    rawUrl: string,
    kind: TabKind = 'today',
    opts?: {
      activate?: boolean;
      targetPane?: 'left' | 'right';
      favoriteId?: string;
      pinnedId?: string;
      pinnedUrl?: string;
      title?: string;
      customTitle?: string;
      appMode?: boolean;
      keepAlive?: boolean;
      preventAutoSleep?: boolean;
      isMuted?: boolean;
    }
  ): Promise<RuntimeTab> {
    const space = this.findSpaceById(spaceId) || this.getActiveSpace();
    await this.prepareSpaceSession(space);
    if (this.win.isDestroyed() || this.isClosing) {
      throw new Error('Window closed before tab could be created');
    }

    const cfg = this.configStore.get();
    const url = normalizeUrlInput(rawUrl, cfg.searchEngine, cfg.customSearchUrl);
    const partition = this.getPartitionForSpace(space);
    const id = crypto.randomUUID();
    const autoAppMode =
      opts?.appMode ?? matchesAppModePattern(url, cfg.defaultAppModePatterns);

    const info: TabInfo = {
      id,
      webContentsId: null,
      spaceId: space.id,
      kind,
      favoriteId: opts?.favoriteId,
      pinnedId: opts?.pinnedId,
      pinnedUrl: opts?.pinnedUrl,
      title: opts?.title || url,
      customTitle: opts?.customTitle,
      url,
      isLoading: true,
      canGoBack: false,
      canGoForward: false,
      isAudible: false,
      isMuted: Boolean(opts?.isMuted),
      isSleeping: false,
      appMode: autoAppMode,
      keepAlive: opts?.keepAlive ?? kind === 'favorite',
      preventAutoSleep: opts?.preventAutoSleep,
      zoomFactor: 1
    };

    const runtimeTab: RuntimeTab = {
      info,
      view: null,
      partition,
      lastActivatedAt: Date.now(),
      navigationEpoch: 0,
      faviconSeq: 0
    };
    this.tabs.set(id, runtimeTab);
    this.mountTabView(runtimeTab, url);

    const rt = this.getSpaceRuntime(space.id);
    const isActivatingForeground = opts?.activate !== false || opts?.targetPane === 'right';
    if (isActivatingForeground && space.id === this.activeSpaceId) {
      if (this.glance) {
        this.closeGlance();
      }
      this.exitHtmlFullScreen();
    }

    // Only mount into right Split pane when a left active tab already exists; otherwise promote to left pane
    if (opts?.targetPane === 'right' && rt.activeTabId) {
      rt.savedSplitPair = null;
      rt.splitRightTabId = id;
      rt.focusedPane = 'right';
    } else if (opts?.activate !== false || opts?.targetPane === 'right') {
      // Never silently replace a pane of an active Split View when opening a regular new tab;
      // park the active Split View pair so returning to either paired tab restores it.
      this.parkActiveSplitPairIfNeeded(space.id, id);
      if (rt.splitRightTabId === id) {
        rt.splitRightTabId = null;
      }
      rt.activeTabId = id;
      rt.focusedPane = 'left';
    }

    if (space.id === this.activeSpaceId) {
      this.relayout();
      if (isActivatingForeground && runtimeTab.view && !runtimeTab.view.webContents.isDestroyed()) {
        this.syncExtensionActiveTab(partition, runtimeTab.view.webContents);
        if (!this.overlay && !this.glance) {
          runtimeTab.view.webContents.focus();
        }
      } else {
        // Restore electron-chrome-extensions' active tab pointer & keyboard focus so background tabs never steal focus
        const fg = this.getFocusedTab();
        if (fg?.view && !fg.view.webContents.isDestroyed() && fg.partition === partition) {
          this.syncExtensionActiveTab(fg.partition, fg.view.webContents);
        }
        this.focusActiveContent();
      }
    } else {
      const fg = this.getFocusedTab();
      if (fg?.view && !fg.view.webContents.isDestroyed() && fg.partition === partition) {
        this.syncExtensionActiveTab(fg.partition, fg.view.webContents);
      }
      this.focusActiveContent();
    }

    if (kind !== 'favorite') {
      this.schedulePersistSession();
    }
    this.scheduleBroadcast();
    return runtimeTab;
  }

  private async updateTabFaviconFromCandidates(
    wc: WebContents,
    tab: RuntimeTab,
    ses: Session,
    candidates: string[]
  ): Promise<void> {
    if (wc.isDestroyed() || this.isClosing || this.win.isDestroyed()) return;
    if (candidates.length === 0) return;

    const seq = ++tab.faviconSeq;
    const expectedEpoch = tab.navigationEpoch;
    const pageUrl = wc.getURL() || tab.info.url;
    const resolved = await resolveTabFaviconDataUri({
      ses,
      partition: tab.partition,
      wc,
      pageUrl,
      candidates
    });

    if (
      !resolved ||
      wc.isDestroyed() ||
      this.isClosing ||
      this.win.isDestroyed() ||
      tab.faviconSeq !== seq ||
      tab.navigationEpoch !== expectedEpoch
    ) {
      return;
    }

    if (resolved !== tab.info.favicon) {
      tab.info.favicon = resolved;
      if (!this.isPrivateWindow) {
        this.historyStore.updateMetadata(tab.info.url, { favicon: resolved });
        if (tab.info.kind !== 'favorite') this.schedulePersistSession();
      }
      this.scheduleBroadcast();
    }
  }

  private clearLinkPreviewStateForWc(wcId: number): void {
    this.lastLinkPreviewUrl.delete(wcId);
    const pendingTimer = this.linkPreviewTimers.get(wcId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.linkPreviewTimers.delete(wcId);
    }
    forgetLinkPreviewWebContents(wcId);
  }

  private mountTabView(tab: RuntimeTab, urlToLoad: string): void {
    const ses = session.fromPartition(tab.partition);
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: true
      }
    });
    // Keep standard white HTML canvas so sites without an explicit body background render like Chrome
    view.setBackgroundColor('#ffffff');

    const wc = view.webContents;
    const wcId = wc.id;
    tab.view = view;
    tab.lastActivatedAt = Date.now();
    tab.info.webContentsId = wcId;
    tab.info.isSleeping = false;
    tab.info.loadError = undefined;
    this.webContentsToTabId.set(wcId, tab.info.id);
    this.wcToTabIdWeak.set(wc, tab.info.id);

    this.layoutManager.ensureMounted(view);
    // Prevent electron-chrome-extensions from auto-activating newly mounted background tabs
    if (!this.isPrivateWindow) {
      this.suppressExtensionSelectTab = true;
      try {
        this.extensionManager.addTab(tab.partition, wc, this.win);
      } finally {
        this.suppressExtensionSelectTab = false;
      }
    }

    if (tab.info.isMuted) {
      wc.setAudioMuted(true);
    }
    attachShortcutHandler(wc, this.shortcutActions, false);
    this.attachChildPopupHardening(wc, ses);

    wc.on('update-target-url', (_event, targetUrl) => {
      this.handleTargetUrlUpdate(wc, targetUrl);
    });
    wc.on('blur', () => {
      this.handleTargetUrlUpdate(wc, '');
    });

    wc.once('destroyed', () => {
      this.webContentsToTabId.delete(wcId);
      this.wcToTabIdWeak.delete(wc);
      this.insertedCssKeys.delete(wcId);
      this.pageModOpSeq.delete(wcId);
      this.appliedPageModUrl.delete(wcId);
      this.scrollbarCssKeys.delete(wcId);
      this.scrollbarOpSeq.delete(wcId);
      this.appliedCosmeticsUrl.delete(wcId);
      this.clearLinkPreviewStateForWc(wcId);
      this.adBlocker.forgetWebContents(wcId);
      if (this.htmlFullScreenView === view) {
        this.htmlFullScreenView = null;
      }
      if (tab.view === view) {
        this.clearTabPasswordCaptureState(tab);
        this.layoutManager.unmount(view);
        tab.view = null;
        tab.info.webContentsId = null;
        tab.info.isLoading = false;
        tab.info.isAudible = false;
        if (!this.isClosing && !this.win.isDestroyed()) {
          this.relayout();
          this.scheduleBroadcast();
        }
      }
    });

    // Track focused pane automatically when clicking inside left/right split pane
    wc.on('focus', () => {
      if (this.win.isDestroyed() || this.isClosing) return;
      const rt = this.getSpaceRuntime(tab.info.spaceId);
      const isVisibleInActiveSpace =
        tab.info.spaceId === this.activeSpaceId &&
        (rt.activeTabId === tab.info.id || rt.splitRightTabId === tab.info.id) &&
        (!this.htmlFullScreenView || this.htmlFullScreenView === view);

      // Chromium can asynchronously focus a hidden/background WebContentsView when its initial
      // navigation commits. Reject it and immediately bounce focus back to the truly active view.
      const shouldBounceToOverlay = Boolean(
        this.draggingResize || (this.overlay && this.overlay.type !== 'find')
      );
      if (!isVisibleInActiveSpace || shouldBounceToOverlay || this.glance) {
        if (shouldBounceToOverlay && !this.overlayView.webContents.isDestroyed()) {
          this.overlayView.webContents.focus();
        } else if (this.glance && !this.glance.view.webContents.isDestroyed()) {
          this.glance.view.webContents.focus();
        } else if (this.overlay?.type === 'find') {
          if (!this.overlayView.webContents.isDestroyed()) {
            this.overlayView.webContents.focus();
          }
        } else if (!this.shellView.webContents.isDestroyed() && this.shellView.webContents.isFocused()) {
          this.shellView.webContents.focus();
        } else {
          this.focusActiveContent();
        }
        return;
      }
      tab.lastActivatedAt = Date.now();
      const nextPane = rt.splitRightTabId === tab.info.id ? 'right' : 'left';
      if (rt.focusedPane !== nextPane) {
        rt.focusedPane = nextPane;
        this.scheduleBroadcast();
      }
      if (!wc.isDestroyed()) {
        this.syncExtensionActiveTab(tab.partition, wc);
      }
    });

    const syncNavState = (): void => {
      if (wc.isDestroyed()) return;
      const currentUrl = wc.getURL();
      // Never overwrite the real URL with Chromium's internal error page URL
      if (currentUrl && !currentUrl.startsWith('chrome-error://')) {
        tab.info.url = currentUrl;
      }
      tab.info.canGoBack = wc.navigationHistory.canGoBack();
      tab.info.canGoForward = wc.navigationHistory.canGoForward();
      tab.info.zoomFactor = wc.getZoomFactor();
      this.scheduleBroadcast();
    };

    wc.on('will-navigate', (event, targetUrl) => {
      if (this.isExternalProtocolUrl(targetUrl)) {
        event.preventDefault();
        this.certManager.handlePermissionRequest(
          wc,
          'openExternal',
          (granted) => {
            if (granted) void shell.openExternal(targetUrl);
          },
          { requestingUrl: (!wc.isDestroyed() ? wc.getURL() : '') || tab.info.url, targetUrl }
        );
      }
    });

    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        tab.info.blockedCount = 0;
        tab.info.favicon = undefined;
        this.appliedPageModUrl.delete(wcId);
        this.appliedCosmeticsUrl.delete(wcId);
        this.clearLinkPreviewStateForWc(wcId);
      }
    });

    wc.on('did-start-loading', () => {
      tab.info.isLoading = true;
      tab.info.loadError = undefined;
      this.scheduleBroadcast();
    });

    wc.on('did-stop-loading', () => {
      tab.info.isLoading = false;
      syncNavState();
      if (!this.isPrivateWindow && !tab.info.loadError && !tab.info.url.startsWith('chrome-error://')) {
        this.configStore.recordRecentUrl(tab.info.url, tab.info.title);
        this.historyStore.record({
          url: tab.info.url,
          title: tab.info.title,
          favicon: tab.info.favicon,
          spaceId: tab.info.spaceId
        });
      }
      void this.detectPasswordForm(wc, tab, { scheduleLateRecheck: true });
      // Fallback discovery if page-favicon-updated never delivered a usable icon (e.g. cached/custom self-hosted apps)
      if (!tab.info.favicon && !tab.info.loadError && /^https?:\/\//i.test(tab.info.url)) {
        const expectedEpoch = tab.navigationEpoch;
        const pageUrl = wc.getURL() || tab.info.url;
        void discoverDocumentFaviconUrls(wc, pageUrl).then((discovered) => {
          if (
            discovered.length === 0 ||
            wc.isDestroyed() ||
            tab.navigationEpoch !== expectedEpoch ||
            tab.info.favicon
          ) {
            return;
          }
          void this.updateTabFaviconFromCandidates(wc, tab, ses, discovered);
        });
      }
    });

    wc.on('render-process-gone', (_e, details) => {
      tab.info.isLoading = false;
      tab.info.loadError = `Renderer process exited (${details.reason}). Reload tab to recover.`;
      if (this.htmlFullScreenView === view) {
        this.htmlFullScreenView = null;
        this.relayout();
      }
      this.scheduleBroadcast();
    });

    wc.on('enter-html-full-screen', () => {
      this.htmlFullScreenView = view;
      this.relayout();
    });

    wc.on('leave-html-full-screen', () => {
      if (this.htmlFullScreenView === view) {
        this.htmlFullScreenView = null;
        this.relayout();
      }
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // -3 is ERR_ABORTED (normal redirect)
      tab.info.isLoading = false;
      tab.info.loadError = `${errorDescription} (${errorCode}) — ${validatedURL}`;
      this.scheduleBroadcast();
    });

    wc.on('page-title-updated', (_e, title) => {
      if (title) {
        tab.info.title = title;
        if (!this.isPrivateWindow) {
          this.historyStore.updateMetadata(tab.info.url, { title });
          if (tab.info.kind !== 'favorite') this.schedulePersistSession();
        }
        this.scheduleBroadcast();
      }
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      if (favicons.length > 0) {
        void this.updateTabFaviconFromCandidates(wc, tab, ses, favicons);
      }
    });

    wc.on('did-navigate', () => {
      const prevHost = this.extractHost(tab.info.url);
      tab.navigationEpoch += 1;
      tab.faviconSeq += 1;
      tab.passwordWatcherUrl = undefined;
      this.apiInspector.onTabNavigated(tab.info.id, wc.getURL());
      tab.autofillPopoverKey = undefined;
      if (tab.latePasswordCheckTimer) {
        clearTimeout(tab.latePasswordCheckTimer);
        tab.latePasswordCheckTimer = undefined;
      }
      if (tab.pendingPasswordCapture) {
        tab.pendingPasswordCapture.navigatedSinceCapture = true;
      }
      tab.info.hasPasswordForm = false;
      this.clearLinkPreviewStateForWc(wcId);
      syncNavState();
      const targetUrl = wc.getURL() || tab.info.url;
      const nextHost = this.extractHost(targetUrl);
      if (prevHost && nextHost !== prevHost && tab.info.favicon) {
        tab.info.favicon = undefined;
        this.scheduleBroadcast();
      }
      if (
        (tab.info.blockedPopupsCount ?? 0) > 0 &&
        ((prevHost && nextHost !== prevHost) || !this.isBlockNewTabsEnabledForUrl(targetUrl))
      ) {
        tab.info.blockedPopupsCount = 0;
        this.scheduleBroadcast();
      }
      const freshTitle = wc.getTitle() || targetUrl;
      if (!this.isPrivateWindow && targetUrl && !targetUrl.startsWith('chrome-error://')) {
        this.historyStore.record({
          url: targetUrl,
          title: freshTitle,
          favicon: tab.info.favicon,
          spaceId: tab.info.spaceId
        });
        if (tab.info.kind !== 'favorite') this.schedulePersistSession();
      }
      void this.applyPageModificationsToWebContents(wc, targetUrl, true);
      void this.applyScrollbarPreferenceToWebContents(wc);
      void this.applyAdBlockerCosmeticsIfNeeded(wc, targetUrl, true);
    });
    wc.on('did-navigate-in-page', () => {
      syncNavState();
      const targetUrl = wc.getURL() || tab.info.url;
      if (!this.isPrivateWindow && targetUrl && !targetUrl.startsWith('chrome-error://')) {
        this.historyStore.record({
          url: targetUrl,
          title: wc.getTitle() || tab.info.title,
          favicon: tab.info.favicon,
          spaceId: tab.info.spaceId
        });
        if (tab.info.kind !== 'favorite') this.schedulePersistSession();
      }
      void this.applyPageModificationsToWebContents(wc, targetUrl, false);
      void this.detectPasswordForm(wc, tab);
    });
    wc.on('dom-ready', () => {
      const targetUrl = wc.getURL() || tab.info.url;
      void this.applyPageModificationsToWebContents(wc, targetUrl, false);
      void this.applyScrollbarPreferenceToWebContents(wc);
      void this.applyAdBlockerCosmeticsIfNeeded(wc, targetUrl, false);
      void this.detectPasswordForm(wc, tab);
    });
    wc.on('did-frame-finish-load', (_event, isMainFrame) => {
      if (isMainFrame || wc.isDestroyed()) return;
      const targetUrl = wc.getURL() || tab.info.url;
      const host = this.extractHost(targetUrl);
      const mod = host ? this.configStore.getPageModification(host) : undefined;
      if (mod?.selectors.some((s) => s.startsWith('frame['))) {
        void this.applyPageModificationsToWebContents(wc, targetUrl, true);
      }
    });

    wc.on('media-started-playing', () => {
      tab.info.isAudible = true;
      this.scheduleBroadcast();
    });

    wc.on('media-paused', () => {
      tab.info.isAudible = false;
      this.scheduleBroadcast();
    });

    wc.on('found-in-page', (_e, result) => {
      if (this.overlay?.type === 'find') {
        this.overlay = {
          ...this.overlay,
          activeMatchOrdinal: result.activeMatchOrdinal,
          matches: result.matches
        };
        this.scheduleBroadcast();
      }
    });

    // Handle target="_blank", external macOS protocols, & SSO/OAuth popups cleanly
    wc.setWindowOpenHandler((details) => {
      const openerUrl = (!wc.isDestroyed() ? wc.getURL() : '') || tab.info.url;
      if (this.isExternalProtocolUrl(details.url)) {
        this.certManager.handlePermissionRequest(
          wc,
          'openExternal',
          (granted) => {
            if (granted) void shell.openExternal(details.url);
          },
          { requestingUrl: openerUrl, targetUrl: details.url }
        );
        return { action: 'deny' };
      }

      const hasPopupFeatures =
        Boolean(details.features) &&
        (/width=/i.test(details.features) ||
          /height=/i.test(details.features) ||
          /popup/i.test(details.features));

      const isOpenerScriptPopup = details.url === 'about:blank' || details.url === '';

      if (!isOpenerScriptPopup && !isAllowedWebOriginTarget(details.url, openerUrl)) {
        return { action: 'deny' };
      }

      // Per-site prevention of automatic new tabs & ad popups (Cmd+Click / Shift+Click / right-click still allowed)
      if (this.isBlockNewTabsEnabledForUrl(openerUrl) && !this.metaKeyDown && !this.shiftKeyDown) {
        tab.info.blockedPopupsCount = (tab.info.blockedPopupsCount ?? 0) + 1;
        this.scheduleBroadcast();
        return { action: 'deny' };
      }

      if (hasPopupFeatures || details.disposition === 'new-window' || isOpenerScriptPopup) {
        // Allow OAuth/SSO & opener-written popup windows sharing Space session
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 540,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              session: ses,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      }

      // Open regular links in a new Today tab (honoring Cmd+Click background open & Space Auto-Routing)
      const targetSpaceId = this.resolveTargetSpaceForUrl(details.url, tab.info.spaceId);
      const openInBackground =
        details.disposition === 'background-tab' || (this.metaKeyDown && !this.shiftKeyDown);
      const activate = !openInBackground;
      void (async () => {
        if (activate && targetSpaceId !== this.activeSpaceId) {
          await this.switchSpace(targetSpaceId);
        }
        await this.createTab(targetSpaceId, details.url, 'today', { activate });
      })();
      return { action: 'deny' };
    });

    // Native macOS context menu + Chrome Extension context menu items
    wc.on('context-menu', (_event, params) => {
      this.showPageContextMenu(tab, wc, params);
    });

    void wc.loadURL(urlToLoad).catch(() => {
      // Errors surfaced via did-fail-load
    });
  }

  private showPageContextMenu(tab: RuntimeTab, wc: WebContents, params: ContextMenuParams): void {
    const template: MenuItemConstructorOptions[] = [];
    const openerUrl = (!wc.isDestroyed() ? wc.getURL() : '') || tab.info.url;

    if (params.linkURL) {
      if (isAllowedWebOriginTarget(params.linkURL, openerUrl)) {
        template.push(
          {
            label: 'Open Link in New Tab',
            click: () => {
              const targetSpaceId = this.resolveTargetSpaceForUrl(params.linkURL, tab.info.spaceId);
              void this.createTab(targetSpaceId, params.linkURL, 'today', { activate: false });
            }
          },
          {
            label: 'Open Link in Glance',
            click: () => void this.openGlance(params.linkURL, tab.info.spaceId)
          },
          {
            label: 'Open Link in Split View',
            click: () => void this.openSplitView(params.linkURL)
          },
          {
            label: 'Open Link in New Window',
            click: () => void this.openNewWindow(params.linkURL)
          },
          {
            label: 'Open Link in Private Window',
            click: () => void this.openNewPrivateWindow(params.linkURL)
          }
        );
      }
      template.push(
        {
          label: 'Copy Link Address',
          click: () => clipboard.writeText(params.linkURL)
        },
        { type: 'separator' }
      );
    }

    if (params.mediaType === 'image' && params.srcURL) {
      if (isAllowedWebOriginTarget(params.srcURL, openerUrl)) {
        template.push({
          label: 'Open Image in New Tab',
          click: () =>
            void this.createTab(tab.info.spaceId, params.srcURL, 'today', { activate: false })
        });
      }
      template.push(
        {
          label: 'Save Image As…',
          click: () => void this.saveImageAs(tab, params.srcURL)
        },
        {
          label: 'Copy Image',
          click: () => {
            if (!wc.isDestroyed()) wc.copyImageAt(params.x, params.y);
          }
        },
        {
          label: 'Copy Image Address',
          click: () => clipboard.writeText(params.srcURL)
        },
        { type: 'separator' }
      );
    }

    if (params.isEditable) {
      template.push(
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' }
      );
    } else if (params.selectionText) {
      template.push({ role: 'copy' }, { type: 'separator' });
    }

    const zoomPercent = Math.round(wc.getZoomFactor() * 100);
    const pageHost = this.extractHost(tab.info.url);
    const vaultLocked = this.passwordStore.isLocked();
    const matchingPasswords = pageHost ? this.passwordStore.findForPageUrl(tab.info.url) : [];

    if (pageHost && (matchingPasswords.length > 0 || params.isEditable || tab.info.hasPasswordForm)) {
      if (matchingPasswords.length > 0) {
        template.push({
          label: `Autofill Password (${matchingPasswords.length})`,
          submenu: matchingPasswords.map((p) => ({
            label: p.username || '(Password only)',
            click: () => void this.autofillPasswordById(p.id)
          }))
        });
      } else if (vaultLocked && (params.isEditable || tab.info.hasPasswordForm)) {
        template.push({
          label: 'Unlock Vault & Autofill Password…',
          click: () => void this.triggerSmartAutofill()
        });
      }
      if (params.isEditable || tab.info.hasPasswordForm) {
        template.push({
          label: 'Save Login from Page…',
          click: () => void this.capturePageLoginAndOpenEditor()
        });
      }
      template.push({ type: 'separator' });
    }

    template.push(
      {
        label: 'Back',
        enabled: wc.navigationHistory.canGoBack(),
        click: () => {
          if (!wc.isDestroyed()) wc.navigationHistory.goBack();
        }
      },
      {
        label: 'Forward',
        enabled: wc.navigationHistory.canGoForward(),
        click: () => {
          if (!wc.isDestroyed()) wc.navigationHistory.goForward();
        }
      },
      tab.info.isLoading
        ? {
            label: 'Stop Loading',
            click: () => this.stopTab(tab.info.id)
          }
        : {
            label: 'Reload',
            click: () => {
              if (!wc.isDestroyed()) wc.reload();
            }
          },
      ...(zoomPercent !== 100
        ? [
            {
              label: `Reset Zoom (${zoomPercent}%)`,
              click: () => this.setZoom(1, tab.info.id)
            }
          ]
        : []),
      ...(tab.info.isAudible || tab.info.isMuted
        ? [
            {
              label: tab.info.isMuted ? 'Unmute Tab' : 'Mute Tab',
              click: () => this.toggleMuteTab(tab.info.id)
            }
          ]
        : []),
      { type: 'separator' },
      {
        label: tab.info.appMode ? 'Disable IDE Shortcut Passthrough' : 'Enable IDE Shortcut Passthrough',
        click: () => this.toggleAppMode(tab.info.id)
      },
      ...(!this.isPrivateWindow
        ? [
            {
              label: 'Save Page to Bookmarks',
              click: () =>
                this.addBookmark(tab.info.spaceId, {
                  title: tab.info.customTitle || tab.info.title || tab.info.url,
                  url: tab.info.url,
                  iconUrl: tab.info.favicon
                })
            }
          ]
        : []),
      {
        label: 'Copy Page URL',
        click: () => clipboard.writeText(tab.info.url)
      },
      {
        label: 'Print…',
        click: () => this.printPage(tab.info.id)
      },
      {
        label: 'Save Page as PDF…',
        click: () => void this.savePageAsPdf(tab.info.id)
      },
      ...(pageHost
        ? [
            {
              label: `Clear Cookies & Site Data for ${pageHost}`,
              click: () => void this.clearSiteData(tab.info.url, tab.info.spaceId)
            }
          ]
        : []),
      { type: 'separator' },
      ...this.buildBlockNewTabsMenuItems(tab.info.url, tab.info.blockedPopupsCount),
      ...(!this.isPrivateWindow
        ? [
            ...this.buildAdBlockerMenuItems(tab.info.url, tab.info.blockedCount, () => {
              if (!wc.isDestroyed()) wc.reload();
            }),
            {
              label: 'Remove an Element…',
              click: () => void this.startElementPicker(tab.info.id)
            },
            ...(() => {
              const host = this.extractHost(tab.info.url);
              const mod = host ? this.configStore.getPageModification(host) : undefined;
              if (!host || !mod || mod.selectors.length === 0) return [];
              return [
                {
                  label: 'Undo Last Removed Element',
                  click: () => void this.undoLastPageSelector(host)
                },
                {
                  label: `Restore All Removed Elements (${mod.selectors.length})`,
                  click: () => void this.clearPageModifications(host)
                }
              ];
            })()
          ]
        : []),
      {
        label: 'Inspect Element',
        click: () => {
          if (!wc.isDestroyed()) {
            if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
            wc.inspectElement(params.x, params.y);
          }
        }
      },
      {
        label: 'Inspect API',
        click: () => {
          void this.openApiInspector(tab.info.id);
        }
      }
    );

    const menu = Menu.buildFromTemplate(template);

    // Append any Chrome Extension contextMenu items (normal windows only)
    if (!this.isPrivateWindow) {
      const extItems = this.extensionManager.getContextMenuItems(tab.partition, wc, params);
      if (extItems.length > 0) {
        menu.append(new MenuItem({ type: 'separator' }));
        for (const item of extItems) {
          menu.append(item);
        }
      }
    }

    this.popupMenu(menu);
  }

  // ---------------------------------------------------------------------------
  // Tab Operations
  // ---------------------------------------------------------------------------

  private resolveTargetSpaceForUrl(url: string, fallbackSpaceId = this.activeSpaceId): string {
    if (this.isPrivateWindow) return 'private';
    const cfg = this.configStore.get();
    const validIds = new Set(cfg.spaces.map((s) => s.id));
    return findMatchingSpaceRoute(url, cfg.spaceRoutingRules, validIds) ?? fallbackSpaceId;
  }

  async openExternalUrl(rawUrl: string): Promise<void> {
    if (this.win.isDestroyed() || this.isClosing) return;
    const cfg = this.configStore.get();
    const url = normalizeUrlInput(rawUrl, cfg.searchEngine, cfg.customSearchUrl);
    const targetSpaceId = this.resolveTargetSpaceForUrl(url, this.activeSpaceId);
    this.setOverlay(null);
    if (this.glance) {
      this.closeGlance();
    }
    if (targetSpaceId !== this.activeSpaceId) {
      await this.switchSpace(targetSpaceId);
    }
    if (this.win.isDestroyed() || this.isClosing) return;
    await this.createTab(targetSpaceId, url, 'today', { activate: true });
  }

  async openUrl(
    rawUrl: string,
    target: 'new-tab' | 'background-tab' | 'current-tab' | 'split-right' = 'new-tab'
  ): Promise<void> {
    const cfg = this.configStore.get();
    const url = normalizeUrlInput(rawUrl, cfg.searchEngine, cfg.customSearchUrl);
    this.setOverlay(null);

    if (target === 'current-tab' && this.glance && !this.glance.view.webContents.isDestroyed()) {
      this.glance.url = url;
      void this.glance.view.webContents.loadURL(url).catch(() => {});
      this.glance.view.webContents.focus();
      this.scheduleBroadcast();
      return;
    }

    if (target === 'background-tab') {
      const targetSpaceId = this.resolveTargetSpaceForUrl(url, this.activeSpaceId);
      await this.createTab(targetSpaceId, url, 'today', { activate: false });
      return;
    }

    if (this.glance) {
      this.closeGlance();
    }

    if (target === 'split-right') {
      await this.openSplitView(url);
      return;
    }

    if (target === 'current-tab') {
      const focused = this.getFocusedTab();
      if (focused) {
        this.clearTabPasswordCaptureState(focused);
        if (focused.info.isSleeping || !focused.view || focused.view.webContents.isDestroyed()) {
          if (focused.view) {
            const staleWc = focused.view.webContents;
            const staleWcId =
              focused.info.webContentsId ?? (!staleWc.isDestroyed() ? staleWc.id : null);
            this.wcToTabIdWeak.delete(staleWc);
            if (staleWcId !== null) {
              this.webContentsToTabId.delete(staleWcId);
              this.insertedCssKeys.delete(staleWcId);
              this.pageModOpSeq.delete(staleWcId);
              this.appliedPageModUrl.delete(staleWcId);
              this.scrollbarCssKeys.delete(staleWcId);
              this.scrollbarOpSeq.delete(staleWcId);
              this.appliedCosmeticsUrl.delete(staleWcId);
              this.clearLinkPreviewStateForWc(staleWcId);
              this.adBlocker.forgetWebContents(staleWcId);
            }
            this.layoutManager.unmount(focused.view);
            focused.view = null;
          }
          this.mountTabView(focused, url);
        } else {
          focused.info.url = url;
          void focused.view.webContents.loadURL(url).catch(() => {});
        }
        this.relayout();
        if (focused.view && !focused.view.webContents.isDestroyed()) {
          focused.view.webContents.focus();
        }
        this.scheduleBroadcast();
        return;
      }
    }

    const targetSpaceId = this.resolveTargetSpaceForUrl(url, this.activeSpaceId);
    if (targetSpaceId !== this.activeSpaceId) {
      await this.switchSpace(targetSpaceId);
    }
    await this.createTab(targetSpaceId, url, 'today', { activate: true });
  }

  async activateTab(tabId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab || this.win.isDestroyed() || this.isClosing) return;
    this.clearActiveLinkPreviews();
    if (this.glance) {
      this.closeGlance();
    }
    if (this.htmlFullScreenView && this.htmlFullScreenView !== tab.view) {
      this.exitHtmlFullScreen();
    }
    tab.lastActivatedAt = Date.now();

    if (tab.info.spaceId !== this.activeSpaceId) {
      this.activeSpaceId = tab.info.spaceId;
      this.configStore.update((d) => {
        d.activeSpaceId = tab.info.spaceId;
      });
    }

    const space = this.findSpaceById(tab.info.spaceId);
    if (space) {
      await this.prepareSpaceSession(space);
    }

    // Re-verify tab & window survived async session initialization
    if (this.win.isDestroyed() || this.isClosing || !this.tabs.has(tabId)) return;

    // Wake sleeping tab on demand
    if (tab.info.isSleeping || !tab.view) {
      tab.info.isLoading = true;
      this.mountTabView(tab, tab.info.url);
    }

    const rt = this.getSpaceRuntime(tab.info.spaceId);
    if (rt.activeTabId && rt.splitRightTabId) {
      if (rt.splitRightTabId === tabId) {
        rt.focusedPane = 'right';
      } else if (rt.activeTabId === tabId) {
        rt.focusedPane = 'left';
      } else {
        // Clicking an unrelated tab parks the Split View pair and shows the clicked tab full-width alone.
        this.parkActiveSplitPairIfNeeded(tab.info.spaceId, tabId);
        rt.activeTabId = tabId;
        rt.focusedPane = 'left';
      }
    } else {
      const savedPair = this.getValidSavedSplitPair(tab.info.spaceId);
      if (savedPair && (tabId === savedPair.leftTabId || tabId === savedPair.rightTabId)) {
        // Clicking back to either paired tab restores the Split View pair (waking partner if sleeping).
        const partnerId =
          tabId === savedPair.leftTabId ? savedPair.rightTabId : savedPair.leftTabId;
        const partner = this.tabs.get(partnerId);
        if (partner && (partner.info.isSleeping || !partner.view)) {
          partner.info.isLoading = true;
          this.mountTabView(partner, partner.info.url);
        }
        rt.savedSplitPair = null;
        rt.activeTabId = savedPair.leftTabId;
        rt.splitRightTabId = savedPair.rightTabId;
        rt.focusedPane = tabId === savedPair.rightTabId ? 'right' : 'left';
      } else {
        rt.activeTabId = tabId;
        rt.focusedPane = 'left';
      }
    }

    this.relayout();
    if (tab.view && !tab.view.webContents.isDestroyed()) {
      this.syncExtensionActiveTab(tab.partition, tab.view.webContents);
      if (!this.overlay && !this.glance) {
        tab.view.webContents.focus();
      }
    }
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  closeTab(tabId: string, opts?: { recordHistory?: boolean }): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (this.apiInspector.getInspectedTabId() === tabId) {
      this.closeApiInspector();
    }

    const spaceId = tab.info.spaceId;
    const rt = this.getSpaceRuntime(spaceId);
    const wasVisiblePane =
      spaceId === this.activeSpaceId &&
      (rt.activeTabId === tabId || rt.splitRightTabId === tabId);
    const orderedSlots = this.getOrderedSidebarSlots(spaceId);
    const nextFallbackId =
      rt.activeTabId === tabId
        ? findClosestOpenedTabId(orderedSlots, tabId, rt.splitRightTabId)
        : null;

    // Push closed Today tabs to per-Space reopen stack (Cmd+Shift+T)
    if (
      opts?.recordHistory !== false &&
      tab.info.kind === 'today' &&
      tab.info.url &&
      !tab.info.url.startsWith('about:')
    ) {
      const stack = this.closedTabsBySpace.get(spaceId) ?? [];
      stack.push({
        spaceId,
        url: tab.info.url,
        title: tab.info.title,
        customTitle: tab.info.customTitle,
        appMode: tab.info.appMode,
        keepAlive: tab.info.keepAlive,
        closedAt: Date.now()
      });
      if (stack.length > 25) stack.shift();
      this.closedTabsBySpace.set(spaceId, stack);
    }

    // Destroy view
    this.clearTabPasswordCaptureState(tab);
    if (tab.view) {
      if (this.htmlFullScreenView === tab.view) {
        this.htmlFullScreenView = null;
      }
      const wc = tab.view.webContents;
      const wcId = tab.info.webContentsId ?? (!wc.isDestroyed() ? wc.id : null);
      this.wcToTabIdWeak.delete(wc);
      if (wcId !== null) {
        this.webContentsToTabId.delete(wcId);
        this.insertedCssKeys.delete(wcId);
        this.pageModOpSeq.delete(wcId);
        this.appliedPageModUrl.delete(wcId);
        this.scrollbarCssKeys.delete(wcId);
        this.scrollbarOpSeq.delete(wcId);
        this.appliedCosmeticsUrl.delete(wcId);
        this.clearLinkPreviewStateForWc(wcId);
        this.adBlocker.forgetWebContents(wcId);
      }
      if (!this.isPrivateWindow) {
        this.extensionManager.removeTab(tab.partition, wc);
      }
      this.layoutManager.unmount(tab.view);
      if (!wc.isDestroyed()) {
        wc.close({ waitForBeforeUnload: false });
      }
      tab.view = null;
      tab.info.webContentsId = null;
    }

    this.tabs.delete(tabId);
    this.clearSavedSplitPairIfContains(spaceId, tabId);

    if (rt.splitRightTabId === tabId) {
      rt.splitRightTabId = null;
      rt.focusedPane = 'left';
    }
    if (rt.activeTabId === tabId) {
      if (rt.splitRightTabId) {
        rt.activeTabId = rt.splitRightTabId;
        rt.splitRightTabId = null;
      } else if (nextFallbackId && this.tabs.has(nextFallbackId)) {
        rt.activeTabId = nextFallbackId;
      } else {
        rt.activeTabId = null;
      }
      rt.focusedPane = 'left';
    }

    this.relayout();
    if (wasVisiblePane) {
      // Auto-dismiss Find Bar if it was attached to the closed visible tab
      if (this.overlay?.type === 'find' && !this.glance) {
        this.overlay = null;
        this.layoutManager.layout(this.getLayoutState());
      }
      const focusedTab = this.getFocusedTab();
      if (focusedTab?.view && !focusedTab.view.webContents.isDestroyed()) {
        this.syncExtensionActiveTab(focusedTab.partition, focusedTab.view.webContents);
      }
      this.focusActiveContent();
    }
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  async reopenClosedTab(spaceId = this.activeSpaceId): Promise<void> {
    const stack = this.closedTabsBySpace.get(spaceId);
    if (!stack || stack.length === 0) return;
    if (this.glance) {
      this.closeGlance();
    }
    const entry = stack.pop()!;
    await this.createTab(spaceId, entry.url, 'today', {
      activate: true,
      title: entry.title,
      customTitle: entry.customTitle,
      appMode: entry.appMode,
      keepAlive: entry.keepAlive
    });
  }

  toggleMuteTab(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab) return;
    if (tab.view && !tab.view.webContents.isDestroyed()) {
      const nextMuted = !tab.view.webContents.isAudioMuted();
      tab.view.webContents.setAudioMuted(nextMuted);
      tab.info.isMuted = nextMuted;
    } else {
      tab.info.isMuted = !tab.info.isMuted;
    }
    this.scheduleBroadcast();
  }

  printPage(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab?.view || tab.view.webContents.isDestroyed()) return;
    tab.view.webContents.print({ silent: false, printBackground: true });
  }

  async savePageAsPdf(tabId?: string): Promise<void> {
    if (!tabId && this.glance && !this.glance.view.webContents.isDestroyed()) {
      await this.saveWebContentsAsPdf(this.glance.view.webContents, this.glance.title);
      return;
    }
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab?.view || tab.view.webContents.isDestroyed()) return;
    await this.saveWebContentsAsPdf(
      tab.view.webContents,
      tab.info.customTitle || tab.info.title || 'page'
    );
  }

  private async saveWebContentsAsPdf(wc: WebContents, rawTitle: string): Promise<void> {
    if (wc.isDestroyed() || this.win.isDestroyed() || this.isClosing) return;
    const rawName = (rawTitle || 'page')
      .replace(/[/\\?%*:|"<>]/g, '-')
      .trim()
      .slice(0, 80);
    const defaultPath = path.join(this.downloadManager.resolveBaseDownloadDir(), `${rawName || 'page'}.pdf`);

    const result = await dialog.showSaveDialog(this.win, {
      title: 'Save Page as PDF',
      defaultPath,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
    });
    if (result.canceled || !result.filePath) return;

    try {
      const pdfBuffer = await wc.printToPDF({ printBackground: true });
      fs.writeFileSync(result.filePath, pdfBuffer);
      shell.showItemInFolder(result.filePath);
    } catch (err) {
      console.error('[velvy] Failed to export PDF:', err);
    }
  }

  private async saveImageAs(tab: RuntimeTab, srcUrl: string): Promise<void> {
    await this.saveImageFromPartition(tab.partition, srcUrl);
  }

  private async saveImageFromPartition(partition: string, srcUrl: string): Promise<void> {
    if (this.win.isDestroyed() || this.isClosing) return;
    const isDataImage = /^data:image\//i.test(srcUrl);
    const isHttpImage = /^https?:\/\//i.test(srcUrl);
    if (!isDataImage && !isHttpImage) {
      return;
    }

    const MAX_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB safety cap
    let defaultFilename = 'image.png';
    try {
      if (isDataImage) {
        const mimeMatch = srcUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);/i);
        const ext = mimeMatch
          ? mimeMatch[1].toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg')
          : 'png';
        defaultFilename = `image.${ext}`;
      } else {
        const parsed = new URL(srcUrl);
        const base = path.basename(parsed.pathname);
        if (base && base.includes('.')) {
          defaultFilename = decodeURIComponent(base).replace(/[/\\?%*:|"<>]/g, '-');
        }
      }
    } catch {
      // keep fallback filename
    }

    const saveRes = await dialog.showSaveDialog(this.win, {
      title: 'Save Image As',
      defaultPath: path.join(this.downloadManager.resolveBaseDownloadDir(), defaultFilename)
    });
    if (saveRes.canceled || !saveRes.filePath) return;

    try {
      if (isDataImage) {
        const commaIdx = srcUrl.indexOf(',');
        if (commaIdx < 0) return;
        const header = srcUrl.slice(0, commaIdx);
        const payload = srcUrl.slice(commaIdx + 1);
        const buf = header.includes(';base64')
          ? Buffer.from(payload, 'base64')
          : Buffer.from(decodeURIComponent(payload), 'utf8');
        if (buf.byteLength > MAX_IMAGE_BYTES) {
          throw new Error('Image exceeds 50 MB limit');
        }
        fs.writeFileSync(saveRes.filePath, buf);
      } else {
        const ses = session.fromPartition(partition);
        const res = await ses.fetch(srcUrl, { signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentLen = Number.parseInt(res.headers.get('content-length') ?? '', 10);
        if (Number.isFinite(contentLen) && contentLen > MAX_IMAGE_BYTES) {
          throw new Error('Image exceeds 50 MB limit');
        }
        const arrayBuf = await res.arrayBuffer();
        if (arrayBuf.byteLength > MAX_IMAGE_BYTES) {
          throw new Error('Image exceeds 50 MB limit');
        }
        fs.writeFileSync(saveRes.filePath, Buffer.from(arrayBuf));
      }
      shell.showItemInFolder(saveRes.filePath);
    } catch (err) {
      console.error('[velvy] Failed to save image:', err);
    }
  }

  async clearSiteData(urlOrHost: string, spaceId = this.activeSpaceId): Promise<void> {
    const space = this.findSpaceById(spaceId) || this.getActiveSpace();
    const ses = session.fromPartition(this.getPartitionForSpace(space));

    let origin = '';
    let hostname = '';
    try {
      const parsed = new URL(
        urlOrHost.includes('://') ? urlOrHost : `https://${urlOrHost}`
      );
      origin = parsed.origin;
      hostname = parsed.hostname;
    } catch {
      return;
    }

    try {
      await ses.clearStorageData({ origin });
      // Also clear matching domain cookies across http/https
      const cookies = await ses.cookies.get({ domain: hostname });
      await Promise.all(
        cookies.map((c) => {
          const scheme = c.secure ? 'https' : 'http';
          const domain = (c.domain || hostname).replace(/^\./, '');
          const cookieUrl = `${scheme}://${domain}${c.path || '/'}`;
          return ses.cookies.remove(cookieUrl, c.name).catch(() => {});
        })
      );
    } catch (err) {
      console.error('[velvy] Failed to clear site data:', err);
    }

    // Reload focused tab if it belongs to the cleared host (IPv6-safe hostname check)
    const focused = this.getFocusedTab();
    if (
      focused?.view &&
      !focused.view.webContents.isDestroyed() &&
      focused.info.spaceId === space.id
    ) {
      try {
        const focusedHostname = new URL(focused.info.url).hostname.toLowerCase();
        if (focusedHostname === hostname.toLowerCase()) {
          focused.view.webContents.reloadIgnoringCache();
        }
      } catch {
        // ignore non-standard URLs
      }
    }
  }

  async clearSpaceData(spaceId: string, scope: 'cache' | 'all'): Promise<void> {
    let partition: string | null = null;
    if (spaceId === 'private' && this.isPrivateWindow && this.privatePartition) {
      partition = this.privatePartition;
    } else {
      // Look up persistent Space directly in config so Settings inside a Private window clears the chosen Space, NOT Private
      const space = this.configStore.get().spaces.find((s) => s.id === spaceId);
      if (space) {
        partition = space.isolatedSession ? space.partition : 'persist:velvy-shared';
      }
    }
    if (!partition) return;
    const ses = session.fromPartition(partition);
    await ses.clearCache();
    if (scope === 'all') {
      await ses.clearStorageData();
      await ses.clearAuthCache();
    }
  }

  async moveTabToSpace(tabId: string, targetSpaceId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    const targetSpace = this.findSpaceById(targetSpaceId);
    if (!tab || !targetSpace || tab.info.spaceId === targetSpaceId || tab.info.kind !== 'today') {
      return;
    }

    const { url, title, customTitle, appMode, keepAlive, isMuted } = tab.info;
    this.closeTab(tabId, { recordHistory: false });
    await this.switchSpace(targetSpaceId);
    await this.createTab(targetSpaceId, url, 'today', {
      activate: true,
      title,
      customTitle,
      appMode,
      keepAlive,
      isMuted
    });
  }

  reorderTodayTabs(spaceId: string, fromTabId: string, toTabId: string): void {
    if (fromTabId === toTabId) return;
    const entries = Array.from(this.tabs.entries());
    const spaceTodayIndices: number[] = [];
    for (let i = 0; i < entries.length; i++) {
      const t = entries[i][1];
      if (t.info.spaceId === spaceId && t.info.kind === 'today') {
        spaceTodayIndices.push(i);
      }
    }

    const todayList = spaceTodayIndices.map((idx) => entries[idx]);
    const fromPos = todayList.findIndex(([id]) => id === fromTabId);
    const toPos = todayList.findIndex(([id]) => id === toTabId);
    if (fromPos < 0 || toPos < 0 || fromPos === toPos) return;

    const [moved] = todayList.splice(fromPos, 1);
    todayList.splice(toPos, 0, moved);

    for (let i = 0; i < spaceTodayIndices.length; i++) {
      entries[spaceTodayIndices[i]] = todayList[i];
    }

    this.tabs = new Map(entries);
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  reorderPinnedItems(spaceId: string, fromId: string, toId: string): void {
    if (fromId === toId) return;
    let changed = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      const fromIdx = space.pinned.findIndex((p) => p.id === fromId);
      const toIdx = space.pinned.findIndex((p) => p.id === toId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
      const [moved] = space.pinned.splice(fromIdx, 1);
      space.pinned.splice(toIdx, 0, moved);
      changed = true;
    });
    if (changed) this.scheduleBroadcast();
  }

  reorderFavorites(spaceId: string, fromId: string, toId: string): void {
    if (fromId === toId) return;
    let changed = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      const fromIdx = space.favorites.findIndex((f) => f.id === fromId);
      const toIdx = space.favorites.findIndex((f) => f.id === toId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
      const [moved] = space.favorites.splice(fromIdx, 1);
      space.favorites.splice(toIdx, 0, moved);
      changed = true;
    });
    if (changed) this.scheduleBroadcast();
  }

  reorderBookmarks(spaceId: string, fromId: string, toId: string): void {
    if (fromId === toId) return;
    let changed = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      changed = reorderBookmarkNodeBefore(space.bookmarks, fromId, toId);
    });
    if (changed) this.scheduleBroadcast();
  }

  createBookmarkFolder(
    spaceId: string,
    title: string,
    parentId: string | null = null
  ): string | null {
    if (this.isPrivateWindow) return null;
    const cleaned = title.trim() || 'New Folder';
    let createdId: string | null = null;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      if (!Array.isArray(space.bookmarks)) space.bookmarks = [];

      let targetList: BookmarkNode[] = space.bookmarks;
      if (parentId) {
        const parentLoc = findBookmarkNodeById(space.bookmarks, parentId);
        if (
          !parentLoc ||
          !isBookmarkFolder(parentLoc.node) ||
          parentLoc.depth + 1 >= MAX_BOOKMARK_FOLDER_DEPTH
        ) {
          return;
        }
        parentLoc.node.collapsed = false;
        targetList = parentLoc.node.children;
      }

      const id = `bm-fld-${crypto.randomUUID().slice(0, 8)}`;
      targetList.unshift({
        id,
        type: 'folder',
        title: cleaned,
        collapsed: false,
        children: [],
        createdAt: new Date().toISOString()
      });
      createdId = id;
    });
    if (createdId) this.scheduleBroadcast();
    return createdId;
  }

  toggleBookmarkFolder(spaceId: string, folderId: string): void {
    let changed = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      const loc = findBookmarkNodeById(space.bookmarks, folderId);
      if (!loc || !isBookmarkFolder(loc.node)) return;
      loc.node.collapsed = !loc.node.collapsed;
      changed = true;
    });
    if (changed) this.scheduleBroadcast();
  }

  setAllBookmarkFoldersCollapsed(spaceId: string, collapsed: boolean): void {
    let changed = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      if (setAllBookmarkFoldersCollapsed(space.bookmarks, Boolean(collapsed))) {
        changed = true;
      }
    });
    if (changed) this.scheduleBroadcast();
  }

  moveBookmarkItem(
    spaceId: string,
    itemId: string,
    targetParentId: string | null,
    beforeId?: string
  ): void {
    let changed = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      changed = moveBookmarkNode(space.bookmarks, itemId, targetParentId, beforeId);
    });
    if (changed) this.scheduleBroadcast();
  }

  setAsDefaultBrowser(): boolean {
    app.setAsDefaultProtocolClient('http');
    app.setAsDefaultProtocolClient('https');
    const isDefault = this.services.refreshDefaultBrowserStatus();
    this.services.scheduleBroadcastAll();
    return isDefault;
  }

  sleepTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.info.isSleeping || !tab.view) return;
    if (this.apiInspector.getInspectedTabId() === tabId) {
      this.closeApiInspector();
    }

    const spaceId = tab.info.spaceId;
    const rt = this.getSpaceRuntime(spaceId);
    const wasVisiblePane =
      spaceId === this.activeSpaceId &&
      (rt.activeTabId === tabId || rt.splitRightTabId === tabId);

    if (this.htmlFullScreenView === tab.view) {
      this.htmlFullScreenView = null;
    }
    this.clearTabPasswordCaptureState(tab);
    const wc = tab.view.webContents;
    const wcId = tab.info.webContentsId ?? (!wc.isDestroyed() ? wc.id : null);
    this.wcToTabIdWeak.delete(wc);
    if (wcId !== null) {
      this.webContentsToTabId.delete(wcId);
      this.insertedCssKeys.delete(wcId);
      this.pageModOpSeq.delete(wcId);
      this.appliedPageModUrl.delete(wcId);
      this.scrollbarCssKeys.delete(wcId);
      this.scrollbarOpSeq.delete(wcId);
      this.appliedCosmeticsUrl.delete(wcId);
      this.clearLinkPreviewStateForWc(wcId);
      this.adBlocker.forgetWebContents(wcId);
    }
    if (!this.isPrivateWindow) {
      this.extensionManager.removeTab(tab.partition, wc);
    }
    this.layoutManager.unmount(tab.view);
    if (!wc.isDestroyed()) {
      wc.close({ waitForBeforeUnload: false });
    }

    tab.view = null;
    tab.info.webContentsId = null;
    tab.info.isSleeping = true;
    tab.info.isLoading = false;
    tab.info.isAudible = false;
    tab.info.blockedPopupsCount = 0;

    const orderedSlots = this.getOrderedSidebarSlots(spaceId);
    const nextFallbackId =
      rt.activeTabId === tabId
        ? findClosestOpenedTabId(orderedSlots, tabId, rt.splitRightTabId)
        : null;

    if (rt.splitRightTabId === tabId) {
      rt.splitRightTabId = null;
      rt.focusedPane = 'left';
    }
    if (rt.activeTabId === tabId) {
      if (nextFallbackId && this.tabs.has(nextFallbackId)) {
        rt.activeTabId = nextFallbackId;
      } else if (rt.splitRightTabId) {
        rt.activeTabId = rt.splitRightTabId;
        rt.splitRightTabId = null;
      } else {
        rt.activeTabId = null;
      }
      rt.focusedPane = 'left';
    }

    this.relayout();
    if (wasVisiblePane) {
      if (this.overlay?.type === 'find' && !this.glance) {
        this.overlay = null;
        this.layoutManager.layout(this.getLayoutState());
      }
      const focusedTab = this.getFocusedTab();
      if (focusedTab?.view && !focusedTab.view.webContents.isDestroyed()) {
        this.syncExtensionActiveTab(focusedTab.partition, focusedTab.view.webContents);
      }
      this.focusActiveContent();
    }
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  reloadTab(tabId?: string, ignoreCache = false): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab) return;
    if (tab.info.isSleeping || !tab.view || tab.view.webContents.isDestroyed()) {
      void this.activateTab(tab.info.id);
    } else if (ignoreCache) {
      tab.view.webContents.reloadIgnoringCache();
    } else {
      tab.view.webContents.reload();
    }
  }

  stopTab(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab) return;
    const wc = tab.view?.webContents;
    if (wc && !wc.isDestroyed()) {
      wc.stop();
    }
    if (tab.info.isLoading) {
      tab.info.isLoading = false;
      this.scheduleBroadcast();
    }
  }

  goBack(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    const wc = tab?.view?.webContents;
    if (tab && wc && !wc.isDestroyed() && wc.navigationHistory.canGoBack()) {
      this.clearTabPasswordCaptureState(tab);
      wc.navigationHistory.goBack();
    }
  }

  goForward(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    const wc = tab?.view?.webContents;
    if (tab && wc && !wc.isDestroyed() && wc.navigationHistory.canGoForward()) {
      this.clearTabPasswordCaptureState(tab);
      wc.navigationHistory.goForward();
    }
  }

  toggleAppMode(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab) return;
    tab.info.appMode = !tab.info.appMode;

    // Persist if this tab belongs to a Favorite
    if (tab.info.favoriteId) {
      this.configStore.update((draft) => {
        const space = draft.spaces.find((s) => s.id === tab.info.spaceId);
        const fav = space?.favorites.find((f) => f.id === tab.info.favoriteId);
        if (fav) fav.appMode = tab.info.appMode;
      });
    }
    if (!this.overlay && !this.glance && tab === this.getFocusedTab()) {
      const wc = tab.view?.webContents;
      if (wc && !wc.isDestroyed()) {
        wc.focus();
      }
    }
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  toggleKeepAlive(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    tab.info.keepAlive = !tab.info.keepAlive;
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  toggleFavoritePreventAutoSleep(spaceId: string, favoriteId: string): void {
    let nextValue = false;
    let found = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      const fav = space?.favorites.find((f) => f.id === favoriteId);
      if (!fav) return;
      nextValue = !Boolean(fav.preventAutoSleep);
      fav.preventAutoSleep = nextValue;
      found = true;
    });
    if (!found) return;

    const now = Date.now();
    for (const tab of this.tabs.values()) {
      if (tab.info.spaceId === spaceId && tab.info.favoriteId === favoriteId) {
        tab.info.preventAutoSleep = nextValue;
        if (!nextValue && !tab.info.isSleeping) {
          tab.lastActivatedAt = now;
        }
      }
    }
    this.scheduleBroadcast();
  }

  togglePinnedPreventAutoSleep(spaceId: string, pinnedId: string): void {
    let nextValue = false;
    let found = false;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      for (const item of space.pinned) {
        if (item.type === 'tab' && item.id === pinnedId) {
          nextValue = !Boolean(item.preventAutoSleep);
          item.preventAutoSleep = nextValue;
          found = true;
          return;
        }
        if (item.type === 'folder') {
          const child = item.children.find((c) => c.id === pinnedId);
          if (child) {
            nextValue = !Boolean(child.preventAutoSleep);
            child.preventAutoSleep = nextValue;
            found = true;
            return;
          }
        }
      }
    });
    if (!found) return;

    const now = Date.now();
    for (const tab of this.tabs.values()) {
      if (tab.info.spaceId === spaceId && tab.info.pinnedId === pinnedId) {
        tab.info.preventAutoSleep = nextValue;
        if (!nextValue && !tab.info.isSleeping) {
          tab.lastActivatedAt = now;
        }
      }
    }
    this.scheduleBroadcast();
  }

  resetPinnedTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab || !tab.info.pinnedUrl) return;
    this.clearTabPasswordCaptureState(tab);
    tab.info.url = tab.info.pinnedUrl;
    if (tab.view && !tab.info.isSleeping && !tab.view.webContents.isDestroyed()) {
      void tab.view.webContents.loadURL(tab.info.pinnedUrl).catch(() => {});
    } else {
      void this.activateTab(tab.info.id);
    }
  }

  openDevTools(tabId?: string): void {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    const wc = tab?.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    if (wc.isDevToolsOpened()) {
      wc.closeDevTools();
    } else {
      wc.openDevTools({ mode: 'detach' });
    }
  }

  // ---------------------------------------------------------------------------
  // Inspect API (Dockable Right / Bottom / Left + Detachable Native Window)
  // ---------------------------------------------------------------------------

  private async ensureApiInspectorView(): Promise<WebContentsView> {
    if (this.apiInspectorView && !this.apiInspectorView.webContents.isDestroyed()) {
      return this.apiInspectorView;
    }
    const preloadPath = path.join(__dirname, '../preload/ui.js');
    const view = new WebContentsView({
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    view.setBackgroundColor('#00000000');
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.on('will-navigate', (event, targetUrl) => {
      const devUrl = this.getTrustedDevServerUrl();
      const allowed =
        (devUrl && targetUrl.startsWith(devUrl)) || targetUrl.startsWith('file://');
      if (!allowed) event.preventDefault();
    });
    this.apiInspectorView = view;

    const devServerUrl = this.getTrustedDevServerUrl();
    if (devServerUrl) {
      await view.webContents.loadURL(`${devServerUrl}/api-inspector/index.html`);
    } else {
      await view.webContents.loadFile(
        path.join(__dirname, '../renderer/api-inspector/index.html')
      );
    }
    return view;
  }

  private mountApiInspectorDetachedWindow(view: WebContentsView): void {
    if (this.apiInspectorWindow && !this.apiInspectorWindow.isDestroyed()) {
      this.apiInspectorWindow.show();
      this.apiInspectorWindow.focus();
      return;
    }
    this.layoutManager.unmountApiInspector(view);
    const state = this.apiInspector.getState();
    const suffix = state.tabTitle ? ` — ${state.tabTitle}` : '';
    const isLight = this.getResolvedTheme() === 'light';
    const detached = new BaseWindow({
      width: 960,
      height: 660,
      minWidth: 520,
      minHeight: 360,
      title: `Inspect API${suffix}`,
      backgroundColor: isLight ? '#f3f5fa' : '#0b0c10',
      show: false
    });
    detached.contentView.addChildView(view);
    const syncBounds = (): void => {
      if (detached.isDestroyed() || view.webContents.isDestroyed()) return;
      const [w, h] = detached.getContentSize();
      view.setBorderRadius(0);
      view.setBounds({ x: 0, y: 0, width: Math.max(100, w), height: Math.max(100, h) });
      view.setVisible(true);
    };
    detached.on('resize', syncBounds);
    detached.on('closed', () => {
      this.apiInspectorWindow = null;
      if (!this.apiInspectorDetaching) {
        this.closeApiInspector();
      }
    });
    this.apiInspectorWindow = detached;
    syncBounds();
    detached.show();
    detached.focus();
  }

  private closeDetachedApiInspectorWindow(keepOpen: boolean): void {
    const win = this.apiInspectorWindow;
    if (!win) return;
    this.apiInspectorWindow = null;
    this.apiInspectorDetaching = keepOpen;
    try {
      if (!win.isDestroyed()) {
        if (this.apiInspectorView) {
          try {
            win.contentView.removeChildView(this.apiInspectorView);
          } catch {
            // ignore
          }
        }
        win.close();
      }
    } finally {
      this.apiInspectorDetaching = false;
    }
  }

  private destroyApiInspectorResources(): void {
    this.apiInspector.close();
    this.closeDetachedApiInspectorWindow(false);
    if (this.apiInspectorView) {
      this.layoutManager.unmountApiInspector(this.apiInspectorView);
      if (!this.apiInspectorView.webContents.isDestroyed()) {
        try {
          this.apiInspectorView.webContents.close();
        } catch {
          // ignore
        }
      }
      this.apiInspectorView = null;
    }
  }

  async openApiInspector(tabId?: string): Promise<void> {
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    const wc = tab?.view?.webContents;
    if (!tab || !wc || wc.isDestroyed()) return;

    const view = await this.ensureApiInspectorView();
    await this.apiInspector.attachToTab(tab.info.id, wc, {
      title: tab.info.customTitle || tab.info.title || tab.info.url,
      url: tab.info.url
    });

    if (this.apiInspector.getDockSide() === 'detached') {
      this.mountApiInspectorDetachedWindow(view);
      this.relayout();
    } else {
      this.closeDetachedApiInspectorWindow(true);
      this.layoutManager.mountApiInspector(view);
      this.relayout();
    }

    if (!view.webContents.isDestroyed()) {
      view.webContents.send(
        IPC.SNAPSHOT_UPDATED,
        this.getSnapshot({ includeExtensions: false, includeTechStack: false })
      );
      view.webContents.send(IPC.API_INSPECTOR_UPDATED, this.apiInspector.getState());
    }
  }

  closeApiInspector(): void {
    this.apiInspector.close();
    this.closeDetachedApiInspectorWindow(false);
    if (this.apiInspectorView) {
      this.layoutManager.unmountApiInspector(this.apiInspectorView);
    }
    this.relayout();
  }

  getApiInspectorState(): ApiInspectorState {
    return this.apiInspector.getState();
  }

  setApiInspectorDock(dockSide: ApiInspectorDockSide): void {
    this.apiInspector.setDockSide(dockSide);
    if (!this.apiInspector.isOpen() || !this.apiInspectorView) return;
    if (dockSide === 'detached') {
      this.mountApiInspectorDetachedWindow(this.apiInspectorView);
    } else {
      this.closeDetachedApiInspectorWindow(true);
      this.layoutManager.mountApiInspector(this.apiInspectorView);
    }
    this.relayout();
  }

  setApiInspectorSizeRatio(ratio: number): void {
    this.apiInspector.setSizeRatio(ratio);
    if (this.apiInspector.isOpen() && this.apiInspector.getDockSide() !== 'detached') {
      this.relayout();
    }
  }

  setApiInspectorPaused(paused: boolean): void {
    this.apiInspector.setPaused(paused);
  }

  setApiInspectorPreserveLog(preserveLog: boolean): void {
    this.apiInspector.setPreserveLog(preserveLog);
  }

  clearApiInspector(): void {
    this.apiInspector.clear();
  }

  getApiInspectorResponseBody(requestId: string): Promise<ApiInspectorResponseBody> {
    return this.apiInspector.getResponseBody(requestId);
  }

  setZoom(factor: number, tabId?: string): void {
    if (!Number.isFinite(factor)) return;
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    const wc = tab?.view?.webContents;
    if (!tab || !wc || wc.isDestroyed()) return;
    const clamped = Math.max(0.5, Math.min(2.5, Number(factor.toFixed(2))));
    wc.setZoomFactor(clamped);
    tab.info.zoomFactor = clamped;
    this.scheduleBroadcast();
  }

  adjustZoom(delta: number): void {
    const tab = this.getFocusedTab();
    const wc = tab?.view?.webContents;
    if (!tab || !wc || wc.isDestroyed()) return;
    this.setZoom(wc.getZoomFactor() + delta, tab.info.id);
  }

  copyCurrentUrl(): void {
    const tab = this.getFocusedTab();
    if (tab?.info.url) {
      clipboard.writeText(tab.info.url);
    }
  }

  async duplicateTab(tabId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    await this.createTab(tab.info.spaceId, tab.info.url, 'today', {
      activate: true,
      appMode: tab.info.appMode
    });
  }

  clearTodayTabs(spaceId: string): void {
    const rt = this.getSpaceRuntime(spaceId);
    const todayIds = this.getTabsForSpace(spaceId)
      .filter((t) => t.info.kind === 'today' && t.info.id !== rt.activeTabId && t.info.id !== rt.splitRightTabId)
      .map((t) => t.info.id);
    for (const id of todayIds) {
      this.closeTab(id);
    }
  }

  pinTab(tabId: string): void {
    if (this.isPrivateWindow) return;
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const pinnedId = `pin-${crypto.randomUUID().slice(0, 8)}`;
    const entry: PinnedTabEntry = {
      id: pinnedId,
      type: 'tab',
      title: tab.info.title || tab.info.url,
      customTitle: tab.info.customTitle,
      url: tab.info.url,
      iconUrl: tab.info.favicon,
      appMode: tab.info.appMode
    };
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === tab.info.spaceId);
      space?.pinned.push(entry);
    });
    tab.info.kind = 'pinned';
    tab.info.pinnedId = pinnedId;
    tab.info.pinnedUrl = tab.info.url;
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  renameTab(tabId: string, name: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const cleaned = name.trim() || undefined;
    tab.info.customTitle = cleaned;

    // If this runtime tab is pinned, also persist customTitle onto the pinned config entry
    if (tab.info.pinnedId) {
      const pinnedId = tab.info.pinnedId;
      this.configStore.update((draft) => {
        const space = draft.spaces.find((s) => s.id === tab.info.spaceId);
        if (!space) return;
        for (const item of space.pinned) {
          if (item.type === 'tab' && item.id === pinnedId) {
            item.customTitle = cleaned;
          } else if (item.type === 'folder') {
            const child = item.children.find((c) => c.id === pinnedId);
            if (child) child.customTitle = cleaned;
          }
        }
      });
    }

    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  renamePinned(spaceId: string, pinnedId: string, name: string): void {
    const cleaned = name.trim() || undefined;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      for (const item of space.pinned) {
        if (item.type === 'tab' && item.id === pinnedId) {
          item.customTitle = cleaned;
        } else if (item.type === 'folder') {
          const child = item.children.find((c) => c.id === pinnedId);
          if (child) child.customTitle = cleaned;
        }
      }
    });

    for (const tab of this.tabs.values()) {
      if (tab.info.spaceId === spaceId && tab.info.pinnedId === pinnedId) {
        tab.info.customTitle = cleaned;
      }
    }

    this.scheduleBroadcast();
  }

  private triggerInlineRename(
    targetType: 'tab' | 'pinned' | 'bookmark',
    id: string,
    spaceId: string
  ): void {
    const targetView =
      this.sidebarCollapsed && this.sidebarPeeking ? this.overlayView : this.shellView;
    if (targetView.webContents.isDestroyed()) return;
    // Close Glance first so Escape cancels inline rename cleanly instead of dismissing Glance & committing on blur
    if (this.glance) {
      this.closeGlance();
    }
    targetView.webContents.focus();
    targetView.webContents.send(IPC.START_INLINE_RENAME, { targetType, id, spaceId });
  }

  private findBookmarkByUrl(spaceId: string, url: string): BookmarkEntry | undefined {
    const space = this.findSpaceById(spaceId);
    if (!space) return undefined;
    return findBookmarkLeafByUrl(space.bookmarks, url);
  }

  addBookmark(
    spaceId: string,
    input: { title: string; url: string; iconUrl?: string; parentId?: string | null }
  ): void {
    if (this.isPrivateWindow) return;
    const url = normalizeUrlInput(input.url);
    if (!url || url === 'about:blank') return;

    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      if (!Array.isArray(space.bookmarks)) space.bookmarks = [];

      const parentId =
        typeof input.parentId === 'string' && input.parentId.trim() ? input.parentId.trim() : null;

      if (parentId) {
        const parentLoc = findBookmarkNodeById(space.bookmarks, parentId);
        if (parentLoc && isBookmarkFolder(parentLoc.node)) {
          parentLoc.node.collapsed = false;
          const existingInFolder = parentLoc.node.children.find(
            (n) => isBookmarkLeaf(n) && n.url === url
          ) as BookmarkEntry | undefined;
          if (existingInFolder) {
            existingInFolder.title = input.title.trim() || existingInFolder.title;
            if (input.iconUrl) existingInFolder.iconUrl = input.iconUrl;
          } else {
            parentLoc.node.children.unshift({
              id: `bm-${crypto.randomUUID().slice(0, 8)}`,
              title: input.title.trim() || url,
              url,
              iconUrl: input.iconUrl,
              createdAt: new Date().toISOString()
            });
          }
          return;
        }
      }

      const existing = findBookmarkLeafByUrl(space.bookmarks, url);
      if (existing) {
        existing.title = input.title.trim() || existing.title;
        if (input.iconUrl) existing.iconUrl = input.iconUrl;
      } else {
        space.bookmarks.unshift({
          id: `bm-${crypto.randomUUID().slice(0, 8)}`,
          title: input.title.trim() || url,
          url,
          iconUrl: input.iconUrl,
          createdAt: new Date().toISOString()
        });
      }
    });
    this.scheduleBroadcast();
  }

  updateBookmark(
    spaceId: string,
    bookmarkId: string,
    patch: { title: string; url: string; parentId?: string | null }
  ): void {
    const normalizedUrl = normalizeUrlInput(patch.url);
    if (!normalizedUrl || normalizedUrl === 'about:blank') return;

    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      const loc = findBookmarkNodeById(space.bookmarks, bookmarkId);
      if (!loc || !isBookmarkLeaf(loc.node)) return;
      loc.node.title = patch.title.trim() || normalizedUrl;
      loc.node.url = normalizedUrl;
      if (patch.parentId !== undefined) {
        const nextParent =
          typeof patch.parentId === 'string' && patch.parentId.trim() ? patch.parentId.trim() : null;
        if (nextParent !== loc.parentId) {
          moveBookmarkNode(space.bookmarks, bookmarkId, nextParent);
        }
      }
    });
    this.setOverlay(null);
    this.scheduleBroadcast();
  }

  renameBookmark(spaceId: string, bookmarkId: string, title: string): void {
    const cleaned = title.trim();
    if (!cleaned) return;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      const loc = findBookmarkNodeById(space.bookmarks, bookmarkId);
      if (loc) loc.node.title = cleaned;
    });
    this.scheduleBroadcast();
  }

  deleteBookmark(spaceId: string, bookmarkId: string): void {
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      removeBookmarkNodeById(space.bookmarks, bookmarkId);
    });
    this.scheduleBroadcast();
  }

  showBookmarkContextMenu(spaceId: string, bookmarkId: string): void {
    const space = this.findSpaceById(spaceId);
    if (!space) return;
    const loc = findBookmarkNodeById(space.bookmarks, bookmarkId);
    if (!loc) return;

    const buildMoveSubmenu = (
      itemId: string,
      currentParentId: string | null,
      excludeSubtreeId?: string
    ): Electron.MenuItemConstructorOptions[] => {
      const folders = collectBookmarkFolders(space.bookmarks, excludeSubtreeId);
      const items: Electron.MenuItemConstructorOptions[] = [
        {
          label: 'Top Level (No Folder)',
          type: 'checkbox',
          checked: currentParentId === null,
          enabled: currentParentId !== null,
          click: () => this.moveBookmarkItem(space.id, itemId, null)
        }
      ];
      if (folders.length > 0) {
        items.push({ type: 'separator' });
        for (const f of folders) {
          items.push({
            label: f.path,
            type: 'checkbox',
            checked: currentParentId === f.id,
            enabled: currentParentId !== f.id,
            click: () => this.moveBookmarkItem(space.id, itemId, f.id)
          });
        }
      }
      return items;
    };

    if (isBookmarkFolder(loc.node)) {
      const folder = loc.node;
      const leaves = collectLeafBookmarksWithPath(folder.children);
      const childNodeCount = countBookmarkNodes(folder.children);
      const focusedTab = this.getFocusedTab();
      const canAddSubFolder = loc.depth + 1 < MAX_BOOKMARK_FOLDER_DEPTH;
      const moveItems = buildMoveSubmenu(folder.id, loc.parentId, folder.id);

      const template: Electron.MenuItemConstructorOptions[] = [];
      if (leaves.length > 0) {
        template.push({
          label: `Open All in New Tabs (${leaves.length})`,
          click: () => {
            for (let i = 0; i < leaves.length; i += 1) {
              void this.createTab(space.id, leaves[i].bookmark.url, 'today', {
                activate: i === leaves.length - 1
              });
            }
          }
        });
      }
      if (focusedTab && focusedTab.info.url && focusedTab.info.url !== 'about:blank') {
        template.push({
          label: 'Bookmark Current Page Here',
          click: () =>
            this.addBookmark(space.id, {
              title: focusedTab.info.customTitle || focusedTab.info.title || focusedTab.info.url,
              url: focusedTab.info.url,
              iconUrl: focusedTab.info.favicon,
              parentId: folder.id
            })
        });
      }
      if (canAddSubFolder) {
        template.push({
          label: 'New Sub-Folder',
          click: () => {
            const newId = this.createBookmarkFolder(space.id, 'New Folder', folder.id);
            if (newId) {
              this.triggerInlineRename('bookmark', newId, space.id);
            }
          }
        });
      }
      if (template.length > 0) template.push({ type: 'separator' });
      template.push(
        {
          label: 'Rename Folder…',
          click: () => this.triggerInlineRename('bookmark', folder.id, space.id)
        },
        {
          label: 'Move to Folder',
          submenu: moveItems
        },
        { type: 'separator' },
        {
          label:
            childNodeCount > 0
              ? `Delete Folder (${childNodeCount} ${childNodeCount === 1 ? 'item' : 'items'})`
              : 'Delete Folder',
          click: () => this.deleteBookmark(space.id, folder.id)
        }
      );
      this.popupMenu(Menu.buildFromTemplate(template));
      return;
    }

    const bm = loc.node;
    const moveItems = buildMoveSubmenu(bm.id, loc.parentId);

    const menu = Menu.buildFromTemplate([
      {
        label: 'Open in New Tab',
        click: () => void this.createTab(space.id, bm.url, 'today', { activate: true })
      },
      {
        label: 'Open in Glance',
        click: () => void this.openGlance(bm.url, space.id)
      },
      {
        label: this.getOpenInSplitViewMenuLabel(space.id),
        click: () => void this.openSplitView(bm.url)
      },
      { type: 'separator' },
      {
        label: 'Edit…',
        click: () =>
          this.setOverlay({
            type: 'bookmark-editor',
            spaceId: space.id,
            bookmarkId: bm.id
          })
      },
      {
        label: 'Rename…',
        click: () => this.triggerInlineRename('bookmark', bm.id, space.id)
      },
      {
        label: 'Move to Folder',
        submenu: moveItems
      },
      {
        label: 'Copy URL',
        click: () => clipboard.writeText(bm.url)
      },
      ...(() => {
        const siteItems = [
          ...this.buildBlockNewTabsMenuItems(bm.url),
          ...this.buildAdBlockerMenuItems(bm.url)
        ];
        return siteItems.length > 0 ? [{ type: 'separator' as const }, ...siteItems] : [];
      })(),
      { type: 'separator' },
      {
        label: 'Delete Bookmark',
        click: () => this.deleteBookmark(space.id, bm.id)
      }
    ]);
    this.popupMenu(menu);
  }

  showSidebarItemContextMenu(payload: {
    kind: 'today' | 'pinned' | 'favorite';
    spaceId: string;
    tabId?: string;
    pinnedId?: string;
    favoriteId?: string;
  }): void {
    const template: MenuItemConstructorOptions[] = [];

    if (payload.kind === 'today' && payload.tabId) {
      const tab = this.tabs.get(payload.tabId);
      if (!tab) return;

      template.push(
        {
          label: 'Rename…',
          click: () => this.triggerInlineRename('tab', tab.info.id, tab.info.spaceId)
        },
        ...(tab.info.customTitle
          ? [
              {
                label: 'Reset Custom Name',
                click: () => this.renameTab(tab.info.id, '')
              }
            ]
          : []),
        { type: 'separator' },
        ...(!this.isPrivateWindow
          ? [
              {
                label: 'Pin Tab',
                click: () => this.pinTab(tab.info.id)
              }
            ]
          : []),
        {
          label: this.getOpenInSplitViewMenuLabel(tab.info.spaceId, tab.info.id),
          click: () => void this.openSplitView(tab.info.id)
        },
        ...(!this.isPrivateWindow
          ? [
              (() => {
                const existingBm = this.findBookmarkByUrl(tab.info.spaceId, tab.info.url);
                return existingBm
                  ? {
                      label: 'Remove from Bookmarks',
                      click: () => this.deleteBookmark(tab.info.spaceId, existingBm.id)
                    }
                  : {
                      label: 'Save to Bookmarks',
                      click: () =>
                        this.addBookmark(tab.info.spaceId, {
                          title: tab.info.customTitle || tab.info.title || tab.info.url,
                          url: tab.info.url,
                          iconUrl: tab.info.favicon
                        })
                    };
              })(),
              {
                label: 'Promote to Favorite',
                click: () => this.promoteToFavorite(tab.info.id)
              },
              ...(() => {
                const otherSpaces = this.configStore
                  .get()
                  .spaces.filter((s) => s.id !== tab.info.spaceId);
                if (otherSpaces.length === 0) return [];
                return [
                  {
                    label: 'Move to Space',
                    submenu: otherSpaces.map((sp) => ({
                      label: `${sp.icon} ${sp.name}`,
                      click: () => void this.moveTabToSpace(tab.info.id, sp.id)
                    }))
                  }
                ];
              })()
            ]
          : []),
        { type: 'separator' },
        ...(tab.info.isAudible || tab.info.isMuted
          ? [
              {
                label: tab.info.isMuted ? 'Unmute Tab' : 'Mute Tab',
                click: () => this.toggleMuteTab(tab.info.id)
              }
            ]
          : []),
        {
          label: 'Duplicate Tab',
          click: () => void this.duplicateTab(tab.info.id)
        },
        tab.info.isLoading
          ? {
              label: 'Stop Loading',
              click: () => this.stopTab(tab.info.id)
            }
          : {
              label: 'Reload',
              click: () => this.reloadTab(tab.info.id)
            },
        ...(!tab.info.isSleeping
          ? [
              {
                label: 'Sleep Tab',
                click: () => this.sleepTab(tab.info.id)
              }
            ]
          : []),
        {
          label: 'Copy URL',
          click: () => clipboard.writeText(tab.info.url)
        },
        ...(() => {
          const siteItems = [
            ...this.buildBlockNewTabsMenuItems(tab.info.url, tab.info.blockedPopupsCount),
            ...this.buildAdBlockerMenuItems(tab.info.url, tab.info.blockedCount, () => {
              if (!tab.info.isSleeping) this.reloadTab(tab.info.id);
            })
          ];
          return siteItems.length > 0 ? [{ type: 'separator' as const }, ...siteItems] : [];
        })(),
        { type: 'separator' },
        ...((this.closedTabsBySpace.get(tab.info.spaceId)?.length ?? 0) > 0
          ? [
              {
                label: 'Reopen Closed Tab',
                click: () => void this.reopenClosedTab(tab.info.spaceId)
              }
            ]
          : []),
        {
          label: 'Close Tab',
          click: () => this.closeTab(tab.info.id)
        }
      );
    } else if (payload.kind === 'pinned' && payload.pinnedId) {
      const space = this.findSpaceById(payload.spaceId);
      const entry = space ? this.findPinnedTabEntry(space, payload.pinnedId) : null;
      if (!space || !entry) return;

      const rt = Array.from(this.tabs.values()).find(
        (t) => t.info.spaceId === space.id && t.info.pinnedId === entry.id
      );
      const hasCustomName = Boolean(rt?.info.customTitle || entry.customTitle);

      template.push(
        {
          label: 'Rename…',
          click: () => this.triggerInlineRename('pinned', entry.id, space.id)
        },
        ...(hasCustomName
          ? [
              {
                label: 'Reset Custom Name',
                click: () => this.renamePinned(space.id, entry.id, '')
              }
            ]
          : []),
        { type: 'separator' },
        {
          label: this.getOpenInSplitViewMenuLabel(space.id, rt?.info.id),
          click: () => void this.openPinned(space.id, entry.id, true)
        },
        (() => {
          const targetUrl = rt?.info.url || entry.url;
          const existingBm = this.findBookmarkByUrl(space.id, targetUrl);
          return existingBm
            ? {
                label: 'Remove from Bookmarks',
                click: () => this.deleteBookmark(space.id, existingBm.id)
              }
            : {
                label: 'Save to Bookmarks',
                click: () =>
                  this.addBookmark(space.id, {
                    title:
                      rt?.info.customTitle ||
                      entry.customTitle ||
                      rt?.info.title ||
                      entry.title ||
                      targetUrl,
                    url: targetUrl,
                    iconUrl: rt?.info.favicon || entry.iconUrl
                  })
              };
        })(),
        ...(rt && rt.info.url !== entry.url
          ? [
              {
                label: 'Reset to Pinned URL',
                click: () => this.resetPinnedTab(rt.info.id)
              }
            ]
          : []),
        {
          label: 'Unpin',
          click: () => this.deletePinned(space.id, entry.id)
        },
        { type: 'separator' },
        ...(rt && (rt.info.isAudible || rt.info.isMuted)
          ? [
              {
                label: rt.info.isMuted ? 'Unmute Tab' : 'Mute Tab',
                click: () => this.toggleMuteTab(rt.info.id)
              }
            ]
          : []),
        ...(rt
          ? [
              rt.info.isLoading
                ? {
                    label: 'Stop Loading',
                    click: () => this.stopTab(rt.info.id)
                  }
                : {
                    label: 'Reload',
                    click: () => this.reloadTab(rt.info.id)
                  },
              ...(!rt.info.isSleeping
                ? [
                    {
                      label: 'Sleep Tab',
                      click: () => this.sleepTab(rt.info.id)
                    }
                  ]
                : [])
            ]
          : []),
        ...(this.configStore.get().autoSleepPinned
          ? [
              {
                label: 'Prevent Auto-Sleep',
                type: 'checkbox' as const,
                checked: Boolean(entry.preventAutoSleep),
                click: () => this.togglePinnedPreventAutoSleep(space.id, entry.id)
              }
            ]
          : []),
        {
          label: 'Copy URL',
          click: () => clipboard.writeText(rt?.info.url || entry.url)
        },
        ...(() => {
          const targetUrl = rt?.info.url || entry.url;
          const siteItems = [
            ...this.buildBlockNewTabsMenuItems(targetUrl, rt?.info.blockedPopupsCount),
            ...this.buildAdBlockerMenuItems(targetUrl, rt?.info.blockedCount, () => {
              if (rt && !rt.info.isSleeping) this.reloadTab(rt.info.id);
            })
          ];
          return siteItems.length > 0 ? [{ type: 'separator' as const }, ...siteItems] : [];
        })()
      );
    } else if (payload.kind === 'favorite' && payload.favoriteId) {
      const space = this.findSpaceById(payload.spaceId);
      const fav = space?.favorites.find((f) => f.id === payload.favoriteId);
      if (!space || !fav) return;

      const rt = Array.from(this.tabs.values()).find(
        (t) => t.info.spaceId === space.id && t.info.favoriteId === fav.id
      );
      const targetUrl = rt?.info.url || fav.url;

      template.push(
        {
          label: 'Edit Favorite…',
          click: () =>
            this.setOverlay({
              type: 'favorite-editor',
              spaceId: space.id,
              favoriteId: fav.id
            })
        },
        {
          label: this.getOpenInSplitViewMenuLabel(space.id, rt?.info.id),
          click: () => void this.openFavorite(space.id, fav.id, true)
        },
        ...(rt
          ? [
              { type: 'separator' as const },
              ...(rt.info.isAudible || rt.info.isMuted
                ? [
                    {
                      label: rt.info.isMuted ? 'Unmute Tab' : 'Mute Tab',
                      click: () => this.toggleMuteTab(rt.info.id)
                    }
                  ]
                : []),
              rt.info.isLoading
                ? {
                    label: 'Stop Loading',
                    click: () => this.stopTab(rt.info.id)
                  }
                : {
                    label: 'Reload',
                    click: () => this.reloadTab(rt.info.id)
                  },
              ...(!rt.info.isSleeping
                ? [
                    {
                      label: 'Sleep Tab',
                      click: () => this.sleepTab(rt.info.id)
                    }
                  ]
                : [])
            ]
          : []),
        ...(this.configStore.get().autoSleepFavorites
          ? [
              ...(!rt ? [{ type: 'separator' as const }] : []),
              {
                label: 'Prevent Auto-Sleep',
                type: 'checkbox' as const,
                checked: Boolean(fav.preventAutoSleep),
                click: () => this.toggleFavoritePreventAutoSleep(space.id, fav.id)
              }
            ]
          : []),
        {
          label: 'Copy URL',
          click: () => clipboard.writeText(targetUrl)
        },
        ...(() => {
          const siteItems = [
            ...this.buildBlockNewTabsMenuItems(targetUrl, rt?.info.blockedPopupsCount),
            ...this.buildAdBlockerMenuItems(targetUrl, rt?.info.blockedCount, () => {
              if (rt && !rt.info.isSleeping) this.reloadTab(rt.info.id);
            })
          ];
          return siteItems.length > 0 ? [{ type: 'separator' as const }, ...siteItems] : [];
        })(),
        { type: 'separator' },
        ...(rt
          ? [
              {
                label: 'Close Tab',
                click: () => this.closeTab(rt.info.id)
              }
            ]
          : []),
        {
          label: 'Remove Favorite',
          click: () => this.deleteFavorite(space.id, fav.id)
        }
      );
    }

    if (template.length === 0) return;
    const menu = Menu.buildFromTemplate(template);
    this.popupMenu(menu);
  }

  promoteToFavorite(tabId: string): void {
    if (this.isPrivateWindow) return;
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const favId = `fav-${crypto.randomUUID().slice(0, 8)}`;
    const fav: FavoriteApp = {
      id: favId,
      title: tab.info.customTitle || tab.info.title || tab.info.url,
      url: tab.info.url,
      iconUrl: tab.info.favicon,
      appMode: tab.info.appMode,
      keepAlive: true
    };
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === tab.info.spaceId);
      space?.favorites.push(fav);
    });
    tab.info.kind = 'favorite';
    tab.info.favoriteId = favId;
    tab.info.keepAlive = true;
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  // ---------------------------------------------------------------------------
  // Split View
  // ---------------------------------------------------------------------------

  async openSplitView(tabIdOrUrl: string): Promise<void> {
    if (this.win.isDestroyed() || this.isClosing) return;
    if (this.glance) {
      this.closeGlance();
    }
    this.exitHtmlFullScreen();

    let targetTab = this.tabs.get(tabIdOrUrl);

    if (targetTab) {
      // Never mix a tab from another Space into the current Space's Split View
      if (targetTab.info.spaceId !== this.activeSpaceId) {
        await this.switchSpace(targetTab.info.spaceId);
        if (this.win.isDestroyed() || this.isClosing || !this.tabs.has(targetTab.info.id)) {
          return;
        }
      }
      if (targetTab.info.isSleeping || !targetTab.view) {
        this.mountTabView(targetTab, targetTab.info.url);
      }
    } else {
      // Create a brand new tab without disturbing the current Split View panes first
      targetTab = await this.createTab(this.activeSpaceId, tabIdOrUrl, 'today', {
        activate: false
      });
      if (this.win.isDestroyed() || this.isClosing || !this.tabs.has(targetTab.info.id)) {
        return;
      }
    }

    const rt = this.getSpaceRuntime(targetTab.info.spaceId);
    const targetId = targetTab.info.id;
    rt.savedSplitPair = null;

    if (!rt.activeTabId) {
      rt.activeTabId = targetId;
      rt.splitRightTabId = null;
      rt.focusedPane = 'left';
    } else if (rt.splitRightTabId) {
      // Already in Split View: focus if already one of the two panes; otherwise replace the SELECTED pane!
      if (targetId === rt.activeTabId) {
        rt.focusedPane = 'left';
      } else if (targetId === rt.splitRightTabId) {
        rt.focusedPane = 'right';
      } else if (rt.focusedPane === 'left') {
        rt.activeTabId = targetId;
        rt.focusedPane = 'left';
      } else {
        rt.splitRightTabId = targetId;
        rt.focusedPane = 'right';
      }
    } else if (rt.activeTabId !== targetId) {
      rt.splitRightTabId = targetId;
      rt.focusedPane = 'right';
    } else {
      rt.focusedPane = 'left';
    }

    this.relayout();
    if (targetTab.view && !targetTab.view.webContents.isDestroyed()) {
      this.syncExtensionActiveTab(targetTab.partition, targetTab.view.webContents);
      if (!this.overlay && !this.glance) {
        targetTab.view.webContents.focus();
      }
    }
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  closeSplitView(pane: 'left' | 'right' = 'right'): void {
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    rt.savedSplitPair = null;
    if (!rt.splitRightTabId) return;

    if (pane === 'left') {
      rt.activeTabId = rt.splitRightTabId;
      rt.splitRightTabId = null;
    } else {
      rt.splitRightTabId = null;
    }
    rt.focusedPane = 'left';
    this.relayout();
    this.focusActiveContent();
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  swapSplitPanes(): void {
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    if (!rt.activeTabId || !rt.splitRightTabId) return;
    const prevLeft = rt.activeTabId;
    rt.activeTabId = rt.splitRightTabId;
    rt.splitRightTabId = prevLeft;
    this.relayout();
    const focused = this.getFocusedTab();
    if (focused?.view && !focused.view.webContents.isDestroyed()) {
      this.syncExtensionActiveTab(focused.partition, focused.view.webContents);
    }
    this.focusActiveContent();
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  setSplitRatio(ratio: number): void {
    if (!Number.isFinite(ratio)) return;
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    rt.splitRatio = Math.max(0.2, Math.min(0.8, ratio));
    this.relayout();
    this.schedulePersistSession();
    this.scheduleBroadcast();
  }

  focusPane(pane: 'left' | 'right'): void {
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    rt.focusedPane = pane === 'right' && rt.splitRightTabId ? 'right' : 'left';
    const targetId = rt.focusedPane === 'right' ? rt.splitRightTabId : rt.activeTabId;
    const tab = targetId ? this.tabs.get(targetId) : null;
    if (tab?.view && !tab.view.webContents.isDestroyed()) {
      this.syncExtensionActiveTab(tab.partition, tab.view.webContents);
      if (!this.overlay && !this.glance) {
        tab.view.webContents.focus();
      }
    }
    this.scheduleBroadcast();
  }

  setDraggingResize(mode: 'sidebar' | 'split' | null): void {
    const prevMode = this.draggingResize;
    this.draggingResize = mode;
    if (mode === 'split' && (this.sidebarPeeking || this.sidebarPeekClosing)) {
      this.sidebarPeeking = false;
      this.clearPeekCloseTimer();
      this.hoverLeaveSince = null;
    } else if (mode === 'sidebar' && this.sidebarPeeking) {
      // Keep the floating Hover-to-Peek Sidebar open while dragging its right edge
      this.clearPeekCloseTimer();
      this.hoverLeaveSince = null;
    }
    // Persist sidebarWidth once drag ends rather than writing config.json at 60fps
    if (prevMode === 'sidebar' && mode === null) {
      this.configStore.update((d) => {
        d.sidebarWidth = this.sidebarWidth;
      });
    }
    this.layoutManager.layout(this.getLayoutState());
    this.broadcastSnapshot();
  }

  // ---------------------------------------------------------------------------
  // Sidebar
  // ---------------------------------------------------------------------------

  private clearPeekCloseTimer(): void {
    if (this.peekCloseTimer) {
      clearTimeout(this.peekCloseTimer);
      this.peekCloseTimer = null;
    }
    this.sidebarPeekClosing = false;
  }

  toggleSidebar(): void {
    this.sidebarCollapsed = !this.sidebarCollapsed;
    this.sidebarPeeking = false;
    this.clearPeekCloseTimer();
    this.hoverLeaveSince = null;
    this.configStore.update((d) => {
      d.sidebarCollapsed = this.sidebarCollapsed;
    });
    this.syncHoverPeekWatcher();
    this.animateSidebarOffsetTo(this.sidebarCollapsed ? 0 : this.sidebarWidth, 190);
    if (this.sidebarCollapsed && !this.overlay) {
      if (this.glance && !this.glance.view.webContents.isDestroyed()) {
        this.glance.view.webContents.focus();
      } else {
        this.focusActiveContent();
      }
    }
    this.scheduleBroadcast();
  }

  setSidebarWidth(width: number): void {
    if (!Number.isFinite(width)) return;
    const clamped = Math.max(190, Math.min(400, Math.round(width)));
    if (clamped === this.sidebarWidth) return;
    if (this.sidebarAnimTimer) {
      clearInterval(this.sidebarAnimTimer);
      this.sidebarAnimTimer = null;
    }
    this.sidebarWidth = clamped;
    if (!this.sidebarCollapsed) {
      this.sidebarOffset = clamped;
    }
    if (!this.draggingResize) {
      this.configStore.update((d) => {
        d.sidebarWidth = this.sidebarWidth;
      });
    }
    this.relayout();
    this.scheduleBroadcast();
  }

  setSidebarPeek(peeking: boolean): void {
    if (!this.sidebarCollapsed) return;
    if (!this.configStore.get().hoverPeekEnabled && peeking) return;
    if (this.sidebarPeeking === peeking) return;
    this.sidebarPeeking = peeking;
    this.hoverLeaveSince = null;
    // Floating overlay peek in Layer 3: keep sidebarOffset = 0 so Layer 2 webpages NEVER resize!
    if (this.sidebarAnimTimer) {
      clearInterval(this.sidebarAnimTimer);
      this.sidebarAnimTimer = null;
    }
    this.sidebarOffset = 0;

    if (peeking) {
      this.clearPeekCloseTimer();
    } else {
      // Hold overlayView visible slightly past the 200ms slide-out + 210ms React unmount
      // so Chromium never throttles the unmount timer before hiding the view.
      this.clearPeekCloseTimer();
      this.sidebarPeekClosing = true;
      this.peekCloseTimer = setTimeout(() => {
        this.peekCloseTimer = null;
        this.sidebarPeekClosing = false;
        if (!this.win.isDestroyed() && !this.isClosing) {
          this.layoutManager.layout(this.getLayoutState());
          this.broadcastSnapshot();
        }
      }, 250);
    }

    this.layoutManager.layout(this.getLayoutState());
    this.broadcastSnapshot();
    // When peek retracts, return focus back to the active page/Glance so IDE Mode & shortcuts work
    if (!peeking && !this.overlay) {
      if (this.glance && !this.glance.view.webContents.isDestroyed()) {
        this.glance.view.webContents.focus();
      } else {
        this.focusActiveContent();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Spaces, Favorites, Pinned Items
  // ---------------------------------------------------------------------------

  async switchSpace(spaceId: string): Promise<void> {
    if (this.isPrivateWindow) return;
    const space = this.findSpaceById(spaceId);
    if (!space || this.win.isDestroyed() || this.isClosing) return;
    this.clearActiveLinkPreviews();
    if (this.overlay?.type === 'tab-switcher') {
      this.setOverlay(null);
    }
    if (this.glance && this.glance.spaceId !== space.id) {
      this.closeGlance();
    }
    if (this.htmlFullScreenView) {
      this.exitHtmlFullScreen();
    }
    this.activeSpaceId = space.id;
    this.configStore.update((d) => {
      d.activeSpaceId = space.id;
    });

    await this.prepareSpaceSession(space);

    // Guard against rapid Space switching or Space deletion while awaiting session init
    if (this.win.isDestroyed() || this.isClosing || this.activeSpaceId !== space.id) return;

    // Lazily mount restored active/split tabs for this Space when entering it
    const rt = this.getSpaceRuntime(space.id);
    if (rt.activeTabId) {
      const left = this.tabs.get(rt.activeTabId);
      if (left && !left.view && !left.info.isSleeping) {
        left.info.isLoading = true;
        this.mountTabView(left, left.info.url);
      }
    }
    if (rt.splitRightTabId) {
      const right = this.tabs.get(rt.splitRightTabId);
      if (right && !right.view && !right.info.isSleeping) {
        right.info.isLoading = true;
        this.mountTabView(right, right.info.url);
      }
    }

    this.relayout();

    const focused = this.getFocusedTab();
    if (focused?.view && !focused.view.webContents.isDestroyed()) {
      this.syncExtensionActiveTab(focused.partition, focused.view.webContents);
    }
    this.focusActiveContent();
    this.scheduleBroadcast();
  }

  async createSpace(input: CreateSpaceInput): Promise<void> {
    if (this.isPrivateWindow) return;
    const slug = (typeof input.name === 'string' ? input.name : '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'space';
    const id = `space-${slug}-${crypto.randomUUID().slice(0, 4)}`;
    const safeAccent =
      typeof input.accentColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(input.accentColor.trim())
        ? input.accentColor.trim()
        : '#6366f1';
    const newSpace: SpaceConfig = {
      id,
      name: (typeof input.name === 'string' ? input.name.trim() : '') || 'New Space',
      icon: (typeof input.icon === 'string' ? input.icon.trim() : '') || '⚡',
      accentColor: safeAccent,
      partition: `persist:${id}`,
      isolatedSession: Boolean(input.isolatedSession),
      favorites: [],
      pinned: [],
      bookmarks: []
    };

    this.configStore.update((d) => {
      d.spaces.push(newSpace);
    });
    await this.switchSpace(id);
    this.setOverlay(null);
  }

  async updateSpace(input: UpdateSpaceInput): Promise<void> {
    if (this.isPrivateWindow) return;
    const safeAccent =
      typeof input.accentColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(input.accentColor.trim())
        ? input.accentColor.trim()
        : null;
    this.configStore.update((draft) => {
      const target = draft.spaces.find((s) => s.id === input.id);
      if (!target) return;
      if (typeof input.name === 'string' && input.name.trim()) target.name = input.name.trim();
      if (typeof input.icon === 'string' && input.icon.trim()) target.icon = input.icon.trim();
      if (safeAccent) target.accentColor = safeAccent;
      target.isolatedSession = Boolean(input.isolatedSession);
    });
    const updated = this.findSpaceById(input.id);
    if (updated) {
      this.syncTabsWithConfig();
      if (updated.id === this.activeSpaceId) {
        await this.prepareSpaceSession(updated);
      }
    }
    this.setOverlay(null);
  }

  /**
   * Reconciles runtime tabs in this normal window against authoritative `ConfigStore` state
   * so deletions/edits to Favorites, Pinned items, or Space session isolation in sibling windows
   * never leave ghost tabs or stale `preventAutoSleep` / `partition` metadata.
   */
  syncTabsWithConfig(): void {
    if (this.isPrivateWindow || this.isClosing || this.win.isDestroyed()) return;
    const now = Date.now();
    for (const tab of this.tabs.values()) {
      const space = this.findSpaceById(tab.info.spaceId);
      if (!space) continue;

      if (tab.info.isSleeping && !tab.view) {
        tab.partition = this.getPartitionForSpace(space);
      }

      if (tab.info.favoriteId) {
        const fav = space.favorites.find((f) => f.id === tab.info.favoriteId);
        if (!fav) {
          tab.info.kind = 'today';
          tab.info.favoriteId = undefined;
          tab.info.keepAlive = false;
          tab.info.preventAutoSleep = undefined;
        } else {
          const wasProtected = Boolean(tab.info.preventAutoSleep);
          const nextProtected = Boolean(fav.preventAutoSleep);
          tab.info.appMode = fav.appMode;
          tab.info.keepAlive = fav.keepAlive;
          tab.info.preventAutoSleep = nextProtected;
          tab.info.pinnedUrl = fav.url;
          if (wasProtected && !nextProtected && !tab.info.isSleeping) {
            tab.lastActivatedAt = now;
          }
        }
      } else if (tab.info.pinnedId) {
        const pinned = this.findPinnedTabEntry(space, tab.info.pinnedId);
        if (!pinned) {
          tab.info.kind = 'today';
          tab.info.pinnedId = undefined;
          tab.info.pinnedUrl = undefined;
          tab.info.preventAutoSleep = undefined;
        } else {
          const wasProtected = Boolean(tab.info.preventAutoSleep);
          const nextProtected = Boolean(pinned.preventAutoSleep);
          tab.info.customTitle = pinned.customTitle;
          tab.info.preventAutoSleep = nextProtected;
          if (wasProtected && !nextProtected && !tab.info.isSleeping) {
            tab.lastActivatedAt = now;
          }
        }
      }
    }
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const spaces = this.configStore.get().spaces;
    if (spaces.length <= 1) return;

    if (this.glance && this.glance.spaceId === spaceId) {
      this.closeGlance();
    }

    // Close all tabs in that space
    for (const tab of this.getTabsForSpace(spaceId)) {
      this.closeTab(tab.info.id, { recordHistory: false });
    }
    this.closedTabsBySpace.delete(spaceId);
    this.spaceRuntime.delete(spaceId);

    this.configStore.update((draft) => {
      draft.spaces = draft.spaces.filter((s) => s.id !== spaceId);
      draft.spaceRoutingRules = draft.spaceRoutingRules.filter((r) => r.spaceId !== spaceId);
      if (draft.activeSpaceId === spaceId) {
        draft.activeSpaceId = draft.spaces[0].id;
      }
    });

    if (this.activeSpaceId === spaceId) {
      await this.switchSpace(this.configStore.get().spaces[0].id);
    } else {
      this.scheduleBroadcast();
    }
    await this.services.onSpaceDeleted(spaceId, this.id);
  }

  async handleExternalSpaceDeleted(spaceId: string): Promise<void> {
    if (this.isPrivateWindow || this.isClosing || this.win.isDestroyed()) return;
    if (this.glance && this.glance.spaceId === spaceId) {
      this.closeGlance();
    }
    for (const tab of this.getTabsForSpace(spaceId)) {
      this.closeTab(tab.info.id, { recordHistory: false });
    }
    this.closedTabsBySpace.delete(spaceId);
    this.spaceRuntime.delete(spaceId);
    if (this.activeSpaceId === spaceId) {
      const firstSpace = this.configStore.get().spaces[0];
      if (firstSpace) {
        await this.switchSpace(firstSpace.id);
      }
    } else {
      this.scheduleExternalBroadcast();
    }
  }

  async openFavorite(spaceId: string, favoriteId: string, inSplit = false): Promise<void> {
    const key = `fav:${spaceId}:${favoriteId}`;
    const inFlight = this.openingShortcutTabs.get(key);
    if (inFlight) return inFlight;

    const job = (async () => {
      const space = this.findSpaceById(spaceId);
      const fav = space?.favorites.find((f) => f.id === favoriteId);
      if (!space || !fav) return;

      if (space.id !== this.activeSpaceId) {
        await this.switchSpace(space.id);
      }

      // Reuse existing mounted favorite tab if already open
      const existing = Array.from(this.tabs.values()).find(
        (t) => t.info.spaceId === space.id && t.info.favoriteId === fav.id
      );

      if (existing) {
        if (inSplit) {
          await this.openSplitView(existing.info.id);
        } else {
          await this.activateTab(existing.info.id);
        }
        return;
      }

      const created = await this.createTab(space.id, fav.url, 'favorite', {
        activate: !inSplit,
        favoriteId: fav.id,
        pinnedUrl: fav.url,
        title: fav.title,
        appMode: fav.appMode,
        keepAlive: fav.keepAlive,
        preventAutoSleep: Boolean(fav.preventAutoSleep)
      });
      if (inSplit) {
        await this.openSplitView(created.info.id);
      }
    })().finally(() => {
      if (this.openingShortcutTabs.get(key) === job) {
        this.openingShortcutTabs.delete(key);
      }
    });

    this.openingShortcutTabs.set(key, job);
    return job;
  }

  saveFavorite(input: SaveFavoriteInput): void {
    const normalizedUrl = normalizeUrlInput(input.url);
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === input.spaceId);
      if (!space) return;
      if (input.id) {
        const existing = space.favorites.find((f) => f.id === input.id);
        if (existing) {
          existing.title = input.title.trim() || normalizedUrl;
          existing.url = normalizedUrl;
          existing.customIcon = input.customIcon?.trim() || undefined;
          existing.appMode = input.appMode;
          existing.keepAlive = input.keepAlive;
          if (typeof input.preventAutoSleep === 'boolean') {
            existing.preventAutoSleep = input.preventAutoSleep;
          }
        }
      } else {
        space.favorites.push({
          id: `fav-${crypto.randomUUID().slice(0, 8)}`,
          title: input.title.trim() || normalizedUrl,
          url: normalizedUrl,
          customIcon: input.customIcon?.trim() || undefined,
          appMode: input.appMode,
          keepAlive: input.keepAlive,
          preventAutoSleep: Boolean(input.preventAutoSleep)
        });
      }
    });

    // Sync runtime tab if currently open
    if (input.id) {
      const now = Date.now();
      for (const tab of this.tabs.values()) {
        if (tab.info.favoriteId === input.id) {
          tab.info.appMode = input.appMode;
          tab.info.keepAlive = input.keepAlive;
          if (typeof input.preventAutoSleep === 'boolean') {
            const wasProtected = Boolean(tab.info.preventAutoSleep);
            tab.info.preventAutoSleep = input.preventAutoSleep;
            if (wasProtected && !input.preventAutoSleep && !tab.info.isSleeping) {
              tab.lastActivatedAt = now;
            }
          }
          tab.info.pinnedUrl = normalizedUrl;
        }
      }
    }

    this.setOverlay(null);
    this.scheduleBroadcast();
  }

  deleteFavorite(spaceId: string, favoriteId: string): void {
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      space.favorites = space.favorites.filter((f) => f.id !== favoriteId);
    });
    for (const tab of this.tabs.values()) {
      if (tab.info.favoriteId === favoriteId) {
        tab.info.kind = 'today';
        tab.info.favoriteId = undefined;
        tab.info.keepAlive = false;
        tab.info.preventAutoSleep = undefined;
      }
    }
    this.scheduleBroadcast();
  }

  async openPinned(spaceId: string, pinnedId: string, inSplit = false): Promise<void> {
    const key = `pin:${spaceId}:${pinnedId}`;
    const inFlight = this.openingShortcutTabs.get(key);
    if (inFlight) return inFlight;

    const job = (async () => {
      const space = this.findSpaceById(spaceId);
      if (!space) return;
      const entry = this.findPinnedTabEntry(space, pinnedId);
      if (!entry) return;

      if (space.id !== this.activeSpaceId) {
        await this.switchSpace(space.id);
      }

      const existing = Array.from(this.tabs.values()).find(
        (t) => t.info.spaceId === space.id && t.info.pinnedId === entry.id
      );
      if (existing) {
        if (inSplit) {
          await this.openSplitView(existing.info.id);
        } else {
          await this.activateTab(existing.info.id);
        }
        return;
      }

      const created = await this.createTab(space.id, entry.url, 'pinned', {
        activate: !inSplit,
        pinnedId: entry.id,
        pinnedUrl: entry.url,
        title: entry.title,
        customTitle: entry.customTitle,
        appMode: entry.appMode,
        preventAutoSleep: Boolean(entry.preventAutoSleep)
      });
      if (inSplit) {
        await this.openSplitView(created.info.id);
      }
    })().finally(() => {
      if (this.openingShortcutTabs.get(key) === job) {
        this.openingShortcutTabs.delete(key);
      }
    });

    this.openingShortcutTabs.set(key, job);
    return job;
  }

  deletePinned(spaceId: string, pinnedId: string): void {
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      space.pinned = space.pinned
        .filter((item) => item.id !== pinnedId)
        .map((item) =>
          item.type === 'folder'
            ? { ...item, children: item.children.filter((c) => c.id !== pinnedId) }
            : item
        );
    });
    for (const tab of this.tabs.values()) {
      if (tab.info.pinnedId === pinnedId) {
        tab.info.kind = 'today';
        tab.info.pinnedId = undefined;
        tab.info.preventAutoSleep = undefined;
      }
    }
    this.scheduleBroadcast();
  }

  createPinnedFolder(spaceId: string, title: string): void {
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      space.pinnedCollapsed = false;
      space.pinned.push({
        id: `folder-${crypto.randomUUID().slice(0, 8)}`,
        type: 'folder',
        title: title.trim() || 'Folder',
        collapsed: false,
        children: []
      });
    });
    this.services.scheduleBroadcastAll();
  }

  togglePinnedFolder(spaceId: string, folderId: string): void {
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      const folder = space?.pinned.find((p) => p.type === 'folder' && p.id === folderId);
      if (folder && folder.type === 'folder') {
        folder.collapsed = !folder.collapsed;
      }
    });
    this.services.scheduleBroadcastAll();
  }

  togglePinnedSection(spaceId: string): void {
    if (this.isPrivateWindow) return;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      space.pinnedCollapsed = !Boolean(space.pinnedCollapsed);
    });
    this.services.scheduleBroadcastAll();
  }

  toggleFavoritesSection(spaceId: string): void {
    if (this.isPrivateWindow) return;
    this.configStore.update((draft) => {
      const space = draft.spaces.find((s) => s.id === spaceId);
      if (!space) return;
      space.favoritesCollapsed = !Boolean(space.favoritesCollapsed);
    });
    this.services.scheduleBroadcastAll();
  }

  private findPinnedTabEntry(space: SpaceConfig, pinnedId: string): PinnedTabEntry | null {
    for (const item of space.pinned) {
      if (item.type === 'tab' && item.id === pinnedId) return item;
      if (item.type === 'folder') {
        const child = item.children.find((c) => c.id === pinnedId);
        if (child) return child;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Overlay, Find-in-Page, Settings, Extensions
  // ---------------------------------------------------------------------------

  dismissOverlay(): void {
    if (this.overlay?.type === 'password-editor' && this.overlay.returnToSettingsTab) {
      this.setOverlay({ type: 'settings', initialTab: this.overlay.returnToSettingsTab });
      return;
    }
    this.setOverlay(null);
  }

  setOverlay(state: OverlayState): void {
    if (this.win.isDestroyed() || this.isClosing) return;
    if (this.isPrivateWindow && state?.type === 'extensions') return;

    const prev = this.overlay;
    const prevWasFind = prev?.type === 'find';
    if (prev?.type === 'command-bar' && state?.type !== 'command-bar' && this.suggestAbortController) {
      this.suggestAbortController.abort();
      this.suggestAbortController = null;
    }
    if (state !== null) {
      this.clearActiveLinkPreviews();
      this.clearPeekCloseTimer();
      if (this.sidebarPeeking) {
        this.sidebarPeeking = false;
        this.hoverLeaveSince = null;
      }
    }
    if (state?.type === 'settings') {
      this.services.refreshDefaultBrowserStatus();
      this.passwordStore.isTouchIdAvailable(true);
    }
    this.overlay = state;
    if (state?.type !== 'settings') {
      this.recordingShortcut = false;
    }

    // Wipe any pending in-memory captured password immediately if save-password prompt is dismissed
    if (
      prev?.type === 'password-save-prompt' &&
      !(state?.type === 'password-save-prompt' && state.requestId === prev.requestId)
    ) {
      this.pendingPasswordSave = null;
    }

    // Ensure pending cert/auth/permission/extension Chromium callbacks never leak if overlay is dismissed via Escape
    if (
      prev &&
      (prev.type === 'cert-prompt' ||
        prev.type === 'auth-prompt' ||
        prev.type === 'permission-prompt' ||
        prev.type === 'extension-permission-prompt')
    ) {
      const sameRequest =
        state &&
        (state.type === 'cert-prompt' ||
          state.type === 'auth-prompt' ||
          state.type === 'permission-prompt' ||
          state.type === 'extension-permission-prompt') &&
        state.requestId === prev.requestId;
      if (!sameRequest) {
        this.certManager.cancelIfPending(prev.requestId);
      }
    }

    if (prevWasFind && state?.type !== 'find') {
      const findWc = this.getActiveFindWebContents();
      if (findWc && !findWc.isDestroyed()) {
        findWc.stopFindInPage('clearSelection');
      }
    }

    // If the overlay just closed and other queued security prompts are waiting, present the next one!
    if (state === null && this.certManager.hasPendingPrompts()) {
      this.certManager.presentNextPendingPrompt();
      return;
    }

    this.layoutManager.layout(this.getLayoutState());

    if (state !== null) {
      if (!this.overlayView.webContents.isDestroyed()) {
        this.overlayView.webContents.focus();
      }
    } else if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      this.glance.view.webContents.focus();
    } else {
      this.focusActiveContent();
    }

    this.broadcastSnapshot();
  }

  // ---------------------------------------------------------------------------
  // Glance (Zen Browser / Arc Peek floating link preview)
  // ---------------------------------------------------------------------------

  async openGlance(rawUrl: string, spaceId = this.activeSpaceId): Promise<void> {
    const cfg = this.configStore.get();
    const url = normalizeUrlInput(rawUrl, cfg.searchEngine, cfg.customSearchUrl);
    if (!/^(https?|about|chrome-extension):/i.test(url)) return;

    const space = this.findSpaceById(spaceId) || this.getActiveSpace();
    await this.prepareSpaceSession(space);
    if (this.win.isDestroyed() || this.isClosing) return;

    const partition = this.getPartitionForSpace(space);
    const ses = session.fromPartition(partition);

    // Dismiss any open overlay, HTML fullscreen & sidebar peek cleanly
    if (this.overlay) {
      this.setOverlay(null);
    }
    if (this.htmlFullScreenView) {
      this.exitHtmlFullScreen();
    }
    if (this.sidebarAnimTimer) {
      clearInterval(this.sidebarAnimTimer);
      this.sidebarAnimTimer = null;
      this.sidebarPeeking = false;
      this.clearPeekCloseTimer();
      this.sidebarOffset = this.sidebarCollapsed ? 0 : this.sidebarWidth;
    } else if (this.sidebarPeeking || this.sidebarPeekClosing) {
      this.sidebarPeeking = false;
      this.clearPeekCloseTimer();
      this.sidebarOffset = 0;
    }

    // Reuse active Glance view if already open in the same Space
    if (
      this.glance &&
      this.glance.spaceId === space.id &&
      !this.glance.view.webContents.isDestroyed()
    ) {
      this.glance.url = url;
      this.glance.isLoading = true;
      void this.glance.view.webContents.loadURL(url).catch(() => {});
      this.relayout();
      this.glance.view.webContents.focus();
      this.broadcastSnapshot();
      return;
    }

    if (this.glance) {
      this.closeGlance();
    }

    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: true
      }
    });
    // Standard white HTML canvas so sites render identically to Chrome
    view.setBackgroundColor('#ffffff');

    const wc = view.webContents;
    const glanceWcId = wc.id;
    const glance: RuntimeGlance = {
      spaceId: space.id,
      partition,
      view,
      webContentsId: glanceWcId,
      url,
      title: url,
      isLoading: true,
      canGoBack: false,
      canGoForward: false,
      isAudible: false,
      isMuted: false,
      blockedCount: 0,
      blockedPopupsCount: 0,
      faviconSeq: 0
    };
    this.glance = glance;

    attachShortcutHandler(wc, this.shortcutActions, false);
    this.attachChildPopupHardening(wc, ses);

    wc.on('update-target-url', (_event, targetUrl) => {
      this.handleTargetUrlUpdate(wc, targetUrl);
    });
    wc.on('blur', () => {
      this.handleTargetUrlUpdate(wc, '');
    });

    const syncGlanceNav = (): void => {
      if (this.glance !== glance || wc.isDestroyed()) return;
      const cur = wc.getURL();
      if (cur && !cur.startsWith('chrome-error://')) {
        glance.url = cur;
      }
      glance.canGoBack = wc.navigationHistory.canGoBack();
      glance.canGoForward = wc.navigationHistory.canGoForward();
      this.scheduleBroadcast();
    };

    wc.on('will-navigate', (event, targetUrl) => {
      if (this.isExternalProtocolUrl(targetUrl)) {
        event.preventDefault();
        this.certManager.handlePermissionRequest(
          wc,
          'openExternal',
          (granted) => {
            if (granted) void shell.openExternal(targetUrl);
          },
          { requestingUrl: (!wc.isDestroyed() ? wc.getURL() : '') || glance.url, targetUrl }
        );
      }
    });

    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (this.glance === glance && isMainFrame && !isInPlace) {
        glance.blockedCount = 0;
        glance.favicon = undefined;
        this.appliedPageModUrl.delete(glanceWcId);
        this.appliedCosmeticsUrl.delete(glanceWcId);
        this.clearLinkPreviewStateForWc(glanceWcId);
      }
    });

    wc.on('did-start-loading', () => {
      if (this.glance !== glance) return;
      glance.isLoading = true;
      this.scheduleBroadcast();
    });

    wc.on('did-stop-loading', () => {
      if (this.glance !== glance) return;
      glance.isLoading = false;
      syncGlanceNav();
      if (!this.isPrivateWindow && glance.url && !glance.url.startsWith('chrome-error://')) {
        this.historyStore.record({
          url: glance.url,
          title: glance.title,
          favicon: glance.favicon,
          spaceId: glance.spaceId
        });
      }
    });

    wc.on('page-title-updated', (_e, title) => {
      if (this.glance !== glance || !title) return;
      glance.title = title;
      if (!this.isPrivateWindow) {
        this.historyStore.updateMetadata(glance.url, { title });
      }
      this.scheduleBroadcast();
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      if (this.glance !== glance || favicons.length === 0) return;
      const seq = ++glance.faviconSeq;
      const pageUrl = wc.getURL() || glance.url;
      void resolveTabFaviconDataUri({
        ses,
        partition: glance.partition,
        wc,
        pageUrl,
        candidates: favicons
      }).then((resolved) => {
        if (!resolved || this.glance !== glance || glance.faviconSeq !== seq) return;
        if (resolved !== glance.favicon) {
          glance.favicon = resolved;
          if (!this.isPrivateWindow) {
            this.historyStore.updateMetadata(glance.url, { favicon: resolved });
          }
          this.scheduleBroadcast();
        }
      });
    });

    wc.on('did-navigate', () => {
      const prevHost = this.extractHost(glance.url);
      glance.faviconSeq += 1;
      this.clearLinkPreviewStateForWc(glanceWcId);
      syncGlanceNav();
      const targetUrl = wc.getURL() || glance.url;
      const nextHost = this.extractHost(targetUrl);
      if (
        glance.blockedPopupsCount > 0 &&
        ((prevHost && nextHost !== prevHost) || !this.isBlockNewTabsEnabledForUrl(targetUrl))
      ) {
        glance.blockedPopupsCount = 0;
        this.scheduleBroadcast();
      }
      void this.applyPageModificationsToWebContents(wc, targetUrl, true);
      void this.applyScrollbarPreferenceToWebContents(wc);
      void this.applyAdBlockerCosmeticsIfNeeded(wc, targetUrl, true);
    });

    wc.on('did-navigate-in-page', () => {
      syncGlanceNav();
      void this.applyPageModificationsToWebContents(wc, wc.getURL() || glance.url, false);
    });

    wc.on('dom-ready', () => {
      const targetUrl = wc.getURL() || glance.url;
      void this.applyPageModificationsToWebContents(wc, targetUrl, false);
      void this.applyScrollbarPreferenceToWebContents(wc);
      void this.applyAdBlockerCosmeticsIfNeeded(wc, targetUrl, false);
    });

    wc.on('media-started-playing', () => {
      if (this.glance !== glance) return;
      glance.isAudible = true;
      this.scheduleBroadcast();
    });

    wc.on('media-paused', () => {
      if (this.glance !== glance) return;
      glance.isAudible = false;
      this.scheduleBroadcast();
    });

    wc.on('enter-html-full-screen', () => {
      this.htmlFullScreenView = view;
      this.relayout();
    });

    wc.on('leave-html-full-screen', () => {
      if (this.htmlFullScreenView === view) {
        this.htmlFullScreenView = null;
        this.relayout();
      }
    });

    wc.on('render-process-gone', () => {
      if (this.htmlFullScreenView === view) {
        this.htmlFullScreenView = null;
        this.relayout();
      }
      if (this.glance === glance) {
        glance.isLoading = false;
        this.scheduleBroadcast();
      }
    });

    wc.once('destroyed', () => {
      if (this.htmlFullScreenView === view) {
        this.htmlFullScreenView = null;
      }
      this.insertedCssKeys.delete(glanceWcId);
      this.pageModOpSeq.delete(glanceWcId);
      this.appliedPageModUrl.delete(glanceWcId);
      this.scrollbarCssKeys.delete(glanceWcId);
      this.scrollbarOpSeq.delete(glanceWcId);
      this.appliedCosmeticsUrl.delete(glanceWcId);
      this.clearLinkPreviewStateForWc(glanceWcId);
      this.adBlocker.forgetWebContents(glanceWcId);
      if (this.glance === glance) {
        this.glance = null;
        this.layoutManager.unmountGlance(view);
        if (!this.isClosing && !this.win.isDestroyed()) {
          this.relayout();
          this.focusActiveContent();
          this.broadcastSnapshot();
        }
      }
    });

    wc.on('found-in-page', (_e, result) => {
      if (this.overlay?.type === 'find') {
        this.overlay = {
          ...this.overlay,
          activeMatchOrdinal: result.activeMatchOrdinal,
          matches: result.matches
        };
        this.scheduleBroadcast();
      }
    });

    wc.setWindowOpenHandler((details) => {
      const openerUrl = (!wc.isDestroyed() ? wc.getURL() : '') || glance.url;
      if (this.isExternalProtocolUrl(details.url)) {
        this.certManager.handlePermissionRequest(
          wc,
          'openExternal',
          (granted) => {
            if (granted) void shell.openExternal(details.url);
          },
          { requestingUrl: openerUrl, targetUrl: details.url }
        );
        return { action: 'deny' };
      }

      const hasPopupFeatures =
        Boolean(details.features) &&
        (/width=/i.test(details.features) ||
          /height=/i.test(details.features) ||
          /popup/i.test(details.features));
      const isOpenerScriptPopup = details.url === 'about:blank' || details.url === '';

      if (!isOpenerScriptPopup && !isAllowedWebOriginTarget(details.url, openerUrl)) {
        return { action: 'deny' };
      }

      if (this.isBlockNewTabsEnabledForUrl(openerUrl) && !this.metaKeyDown && !this.shiftKeyDown) {
        glance.blockedPopupsCount += 1;
        this.scheduleBroadcast();
        return { action: 'deny' };
      }

      if (hasPopupFeatures || details.disposition === 'new-window' || isOpenerScriptPopup) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 540,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              session: ses,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      }

      const openInBackground =
        details.disposition === 'background-tab' || (this.metaKeyDown && !this.shiftKeyDown);
      if (openInBackground) {
        const targetSpaceId = this.resolveTargetSpaceForUrl(details.url, glance.spaceId);
        void this.createTab(targetSpaceId, details.url, 'today', { activate: false });
      } else if (!wc.isDestroyed()) {
        // Keep foreground link clicks inside Glance so you can browse articles & hit Back
        void wc.loadURL(details.url).catch(() => {});
      }
      return { action: 'deny' };
    });

    wc.on('context-menu', (_event, params) => {
      this.showGlanceContextMenu(glance, wc, params);
    });

    this.layoutManager.mountGlance(view);
    this.relayout();
    wc.focus();
    this.broadcastSnapshot();

    void wc.loadURL(url).catch(() => {});
  }

  private showGlanceContextMenu(
    glance: RuntimeGlance,
    wc: WebContents,
    params: ContextMenuParams
  ): void {
    const template: MenuItemConstructorOptions[] = [];
    const openerUrl = (!wc.isDestroyed() ? wc.getURL() : '') || glance.url;

    if (params.linkURL) {
      if (isAllowedWebOriginTarget(params.linkURL, openerUrl)) {
        template.push(
          {
            label: 'Open Link in Glance',
            click: () => void this.openGlance(params.linkURL, glance.spaceId)
          },
          {
            label: 'Open Link in New Tab',
            click: () => {
              const linkUrl = params.linkURL;
              const targetSpaceId = this.resolveTargetSpaceForUrl(linkUrl, glance.spaceId);
              void this.createTab(targetSpaceId, linkUrl, 'today', { activate: false });
            }
          },
          {
            label: 'Open Link in Split View',
            click: () => {
              const linkUrl = params.linkURL;
              this.closeGlance();
              void this.openSplitView(linkUrl);
            }
          },
          {
            label: 'Open Link in New Window',
            click: () => {
              const linkUrl = params.linkURL;
              this.closeGlance();
              void this.openNewWindow(linkUrl);
            }
          },
          {
            label: 'Open Link in Private Window',
            click: () => {
              const linkUrl = params.linkURL;
              this.closeGlance();
              void this.openNewPrivateWindow(linkUrl);
            }
          }
        );
      }
      template.push(
        {
          label: 'Copy Link Address',
          click: () => clipboard.writeText(params.linkURL)
        },
        { type: 'separator' }
      );
    }

    if (params.mediaType === 'image' && params.srcURL) {
      if (isAllowedWebOriginTarget(params.srcURL, openerUrl)) {
        template.push({
          label: 'Open Image in New Tab',
          click: () => {
            const src = params.srcURL;
            void this.createTab(glance.spaceId, src, 'today', { activate: false });
          }
        });
      }
      template.push(
        {
          label: 'Save Image As…',
          click: () => void this.saveImageFromPartition(glance.partition, params.srcURL)
        },
        {
          label: 'Copy Image',
          click: () => {
            if (!wc.isDestroyed()) wc.copyImageAt(params.x, params.y);
          }
        },
        {
          label: 'Copy Image Address',
          click: () => clipboard.writeText(params.srcURL)
        },
        { type: 'separator' }
      );
    }

    if (params.isEditable) {
      template.push(
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' }
      );
    } else if (params.selectionText) {
      template.push({ role: 'copy' }, { type: 'separator' });
    }

    const zoomPercent = Math.round(wc.getZoomFactor() * 100);
    const pageHost = this.extractHost(glance.url);
    const vaultLocked = this.passwordStore.isLocked();
    const matchingPasswords = pageHost ? this.passwordStore.findForPageUrl(glance.url) : [];

    if (pageHost && (matchingPasswords.length > 0 || params.isEditable)) {
      if (matchingPasswords.length > 0) {
        template.push({
          label: `Autofill Password (${matchingPasswords.length})`,
          submenu: matchingPasswords.map((p) => ({
            label: p.username || '(Password only)',
            click: () => void this.autofillPasswordById(p.id)
          }))
        });
      } else if (vaultLocked && params.isEditable) {
        template.push({
          label: 'Unlock Vault & Autofill Password…',
          click: () => void this.triggerSmartAutofill()
        });
      }
      if (params.isEditable) {
        template.push({
          label: 'Save Login from Page…',
          click: () => void this.capturePageLoginAndOpenEditor()
        });
      }
      template.push({ type: 'separator' });
    }

    template.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => this.glanceGoBack() },
      {
        label: 'Forward',
        enabled: wc.navigationHistory.canGoForward(),
        click: () => this.glanceGoForward()
      },
      glance.isLoading
        ? { label: 'Stop Loading', click: () => this.glanceStop() }
        : { label: 'Reload', click: () => this.glanceReload(false) },
      ...(zoomPercent !== 100
        ? [{ label: `Reset Zoom (${zoomPercent}%)`, click: () => this.setGlanceZoom(1) }]
        : []),
      ...(glance.isAudible || glance.isMuted
        ? [
            {
              label: glance.isMuted ? 'Unmute Glance' : 'Mute Glance',
              click: () => this.glanceToggleMute()
            }
          ]
        : []),
      { type: 'separator' },
      {
        label: 'Expand Glance to Full Tab',
        click: () => void this.expandGlance(false)
      },
      {
        label: 'Open Glance in Split View',
        click: () => void this.expandGlance(true)
      },
      ...(!this.isPrivateWindow
        ? [
            {
              label: 'Save Page to Bookmarks',
              click: () =>
                this.addBookmark(glance.spaceId, {
                  title: glance.title || glance.url,
                  url: glance.url,
                  iconUrl: glance.favicon
                })
            }
          ]
        : []),
      {
        label: 'Copy Page URL',
        click: () => this.glanceCopyUrl()
      },
      {
        label: 'Print…',
        click: () => {
          if (!wc.isDestroyed()) wc.print({ silent: false, printBackground: true });
        }
      },
      {
        label: 'Save Page as PDF…',
        click: () => void this.saveWebContentsAsPdf(wc, glance.title)
      },
      ...(pageHost
        ? [
            {
              label: `Clear Cookies & Site Data for ${pageHost}`,
              click: () => void this.clearSiteData(glance.url, glance.spaceId)
            }
          ]
        : []),
      { type: 'separator' },
      ...this.buildBlockNewTabsMenuItems(glance.url, glance.blockedPopupsCount),
      ...(!this.isPrivateWindow
        ? [
            ...this.buildAdBlockerMenuItems(glance.url, glance.blockedCount, () =>
              this.glanceReload(false)
            ),
            {
              label: 'Remove an Element…',
              click: () => void this.startElementPickerForWebContents(wc, glance.url)
            },
            ...(() => {
              const mod = pageHost ? this.configStore.getPageModification(pageHost) : undefined;
              if (!pageHost || !mod || mod.selectors.length === 0) return [];
              return [
                {
                  label: 'Undo Last Removed Element',
                  click: () => void this.undoLastPageSelector(pageHost)
                },
                {
                  label: `Restore All Removed Elements (${mod.selectors.length})`,
                  click: () => void this.clearPageModifications(pageHost)
                }
              ];
            })()
          ]
        : []),
      {
        label: 'Inspect Element',
        click: () => {
          if (!wc.isDestroyed()) {
            if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
            wc.inspectElement(params.x, params.y);
          }
        }
      },
      { type: 'separator' },
      {
        label: 'Close Glance',
        click: () => this.closeGlance()
      }
    );

    const menu = Menu.buildFromTemplate(template);
    if (!this.isPrivateWindow) {
      const extItems = this.extensionManager.getContextMenuItems(glance.partition, wc, params);
      if (extItems.length > 0) {
        menu.append(new MenuItem({ type: 'separator' }));
        for (const item of extItems) {
          menu.append(item);
        }
      }
    }
    this.popupMenu(menu);
  }

  closeGlance(): void {
    const glance = this.glance;
    if (!glance) return;
    this.glance = null;

    if (this.htmlFullScreenView === glance.view) {
      this.htmlFullScreenView = null;
    }

    const wc = glance.view.webContents;
    this.insertedCssKeys.delete(glance.webContentsId);
    this.pageModOpSeq.delete(glance.webContentsId);
    this.appliedPageModUrl.delete(glance.webContentsId);
    this.scrollbarCssKeys.delete(glance.webContentsId);
    this.scrollbarOpSeq.delete(glance.webContentsId);
    this.appliedCosmeticsUrl.delete(glance.webContentsId);
    this.clearLinkPreviewStateForWc(glance.webContentsId);
    this.adBlocker.forgetWebContents(glance.webContentsId);
    this.layoutManager.unmountGlance(glance.view);
    if (!wc.isDestroyed()) {
      wc.close({ waitForBeforeUnload: false });
    }

    if (this.overlay?.type === 'find') {
      this.overlay = null;
    }

    if (!this.isClosing && !this.win.isDestroyed()) {
      this.relayout();
      this.focusActiveContent();
      this.broadcastSnapshot();
    }
  }

  async expandGlance(inSplit = false): Promise<void> {
    const glance = this.glance;
    if (!glance) return;
    const { spaceId, url, title, isMuted } = glance;
    this.closeGlance();

    if (inSplit) {
      await this.openSplitView(url);
      return;
    }

    const targetSpaceId = this.resolveTargetSpaceForUrl(url, spaceId);
    if (targetSpaceId !== this.activeSpaceId) {
      await this.switchSpace(targetSpaceId);
    }
    await this.createTab(targetSpaceId, url, 'today', {
      activate: true,
      title,
      isMuted
    });
  }

  glanceGoBack(): void {
    const wc = this.glance?.view.webContents;
    if (wc && !wc.isDestroyed() && wc.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack();
    }
  }

  glanceGoForward(): void {
    const wc = this.glance?.view.webContents;
    if (wc && !wc.isDestroyed() && wc.navigationHistory.canGoForward()) {
      wc.navigationHistory.goForward();
    }
  }

  glanceReload(ignoreCache = false): void {
    const wc = this.glance?.view.webContents;
    if (!wc || wc.isDestroyed()) return;
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
  }

  glanceStop(): void {
    if (!this.glance) return;
    const wc = this.glance.view.webContents;
    if (!wc.isDestroyed()) {
      wc.stop();
    }
    if (this.glance.isLoading) {
      this.glance.isLoading = false;
      this.scheduleBroadcast();
    }
  }

  glanceToggleMute(): void {
    const glance = this.glance;
    if (!glance || glance.view.webContents.isDestroyed()) return;
    const nextMuted = !glance.view.webContents.isAudioMuted();
    glance.view.webContents.setAudioMuted(nextMuted);
    glance.isMuted = nextMuted;
    this.scheduleBroadcast();
  }

  glanceCopyUrl(): void {
    if (this.glance?.url) {
      clipboard.writeText(this.glance.url);
    }
  }

  private setGlanceZoom(factor: number): void {
    const wc = this.glance?.view.webContents;
    if (!wc || wc.isDestroyed()) return;
    const clamped = Math.max(0.5, Math.min(2.5, Number(factor.toFixed(2))));
    wc.setZoomFactor(clamped);
  }

  private adjustGlanceZoom(delta: number): void {
    const wc = this.glance?.view.webContents;
    if (!wc || wc.isDestroyed()) return;
    this.setGlanceZoom(wc.getZoomFactor() + delta);
  }

  private collectTabMemoryKb(tabs: RuntimeTab[]): Map<string, number> {
    const result = new Map<string, number>();
    const liveTabs = tabs.filter(
      (t) => !t.info.isSleeping && t.view && !t.view.webContents.isDestroyed()
    );
    if (liveTabs.length === 0) return result;

    let metrics: Electron.ProcessMetric[];
    try {
      metrics = app.getAppMetrics();
    } catch {
      return result;
    }

    const kbByPid = new Map<number, number>();
    for (const m of metrics) {
      const kb = m.memory?.workingSetSize;
      if (typeof kb === 'number' && Number.isFinite(kb) && kb > 0) {
        kbByPid.set(m.pid, kb);
      }
    }

    const collectPidsForTab = (tab: RuntimeTab): Set<number> => {
      const pids = new Set<number>();
      const wc = tab.view?.webContents;
      if (!wc || wc.isDestroyed()) return pids;
      try {
        const mainPid = wc.getOSProcessId();
        if (mainPid > 0) pids.add(mainPid);
      } catch {
        // ignore destroyed/unready renderer
      }
      try {
        const frames = wc.mainFrame?.framesInSubtree;
        if (Array.isArray(frames)) {
          for (const frame of frames) {
            if (frame && typeof frame.osProcessId === 'number' && frame.osProcessId > 0) {
              pids.add(frame.osProcessId);
            }
          }
        }
      } catch {
        // ignore frame traversal errors during navigation
      }
      return pids;
    };

    // Track renderer PID sharing across all awake tabs in this window so totals never double-count
    const pidsByTabId = new Map<string, Set<number>>();
    const pidRefCount = new Map<number, number>();
    for (const tab of this.tabs.values()) {
      if (tab.info.isSleeping || !tab.view || tab.view.webContents.isDestroyed()) continue;
      const pids = collectPidsForTab(tab);
      pidsByTabId.set(tab.info.id, pids);
      for (const pid of pids) {
        pidRefCount.set(pid, (pidRefCount.get(pid) ?? 0) + 1);
      }
    }

    for (const tab of liveTabs) {
      const pids = pidsByTabId.get(tab.info.id);
      if (!pids || pids.size === 0) continue;
      let totalKb = 0;
      for (const pid of pids) {
        const kb = kbByPid.get(pid);
        if (!kb) continue;
        const refs = pidRefCount.get(pid) ?? 1;
        totalKb += kb / refs;
      }
      if (totalKb > 0) {
        result.set(tab.info.id, Math.round(totalKb));
      }
    }

    return result;
  }

  private buildSpaceSwitcherEntries(): TabSwitcherEntry[] {
    const space = this.getActiveSpace();
    const rt = this.getSpaceRuntime(space.id);
    const spaceTabs = this.getTabsForSpace(space.id);
    const memoryByTabId = this.collectTabMemoryKb(spaceTabs);

    const tabByFavoriteId = new Map<string, RuntimeTab>();
    const tabByPinnedId = new Map<string, RuntimeTab>();
    for (const t of spaceTabs) {
      if (t.info.favoriteId) tabByFavoriteId.set(t.info.favoriteId, t);
      if (t.info.pinnedId) tabByPinnedId.set(t.info.pinnedId, t);
    }

    const entries: TabSwitcherEntry[] = [];
    const addedTabIds = new Set<string>();
    const isAwakeTab = (t: RuntimeTab | undefined): t is RuntimeTab =>
      Boolean(t && !t.info.isSleeping && t.view && !t.view.webContents.isDestroyed());
    const isOpenedOrSleepingTab = (t: RuntimeTab | undefined): t is RuntimeTab =>
      Boolean(t && (t.info.isSleeping || (t.view && !t.view.webContents.isDestroyed())));

    // 1. Opened Favorite apps first (both awake and sleeping, exact sidebar order)
    for (const fav of space.favorites) {
      const t = tabByFavoriteId.get(fav.id);
      if (!isOpenedOrSleepingTab(t)) continue;
      const awake = isAwakeTab(t);
      addedTabIds.add(t.info.id);
      entries.push({
        key: `tab:${t.info.id}`,
        kind: 'favorite',
        tabId: t.info.id,
        favoriteId: fav.id,
        title: t.info.customTitle || t.info.title || fav.title || t.info.url,
        url: t.info.url,
        favicon: t.info.favicon || fav.iconUrl,
        customIcon: fav.customIcon,
        isOpen: awake,
        isActive: awake && (t.info.id === rt.activeTabId || t.info.id === rt.splitRightTabId),
        isSplitRight: awake && t.info.id === rt.splitRightTabId,
        isSleeping: !awake,
        appMode: t.info.appMode,
        memoryKb: awake ? memoryByTabId.get(t.info.id) : undefined
      });
    }

    // 2. Opened Pinned pages second (both awake and sleeping, top-level and folders, exact sidebar order)
    const pushPinned = (pin: PinnedTabEntry, folderTitle?: string): void => {
      const t = tabByPinnedId.get(pin.id);
      if (!isOpenedOrSleepingTab(t)) return;
      const awake = isAwakeTab(t);
      addedTabIds.add(t.info.id);
      entries.push({
        key: `tab:${t.info.id}`,
        kind: 'pinned',
        tabId: t.info.id,
        pinnedId: pin.id,
        folderTitle,
        title: t.info.customTitle || pin.customTitle || t.info.title || pin.title || t.info.url,
        url: t.info.url,
        favicon: t.info.favicon || pin.iconUrl,
        isOpen: awake,
        isActive: awake && (t.info.id === rt.activeTabId || t.info.id === rt.splitRightTabId),
        isSplitRight: awake && t.info.id === rt.splitRightTabId,
        isSleeping: !awake,
        appMode: t.info.appMode,
        memoryKb: awake ? memoryByTabId.get(t.info.id) : undefined
      });
    };

    for (const item of space.pinned) {
      if (item.type === 'tab') {
        pushPinned(item);
      } else {
        for (const child of item.children) {
          pushPinned(child, item.title);
        }
      }
    }

    // 3. Open awake Today ("list page") tabs last (exact sidebar order; sleeping Today tabs excluded)
    for (const t of spaceTabs) {
      if (addedTabIds.has(t.info.id)) continue;
      const allowSleeping = t.info.kind === 'favorite' || t.info.kind === 'pinned';
      if (allowSleeping ? !isOpenedOrSleepingTab(t) : !isAwakeTab(t)) continue;
      const awake = isAwakeTab(t);
      addedTabIds.add(t.info.id);
      entries.push({
        key: `tab:${t.info.id}`,
        kind: t.info.kind,
        tabId: t.info.id,
        favoriteId: t.info.favoriteId,
        pinnedId: t.info.pinnedId,
        title: t.info.customTitle || t.info.title || t.info.url,
        url: t.info.url,
        favicon: t.info.favicon,
        isOpen: awake,
        isActive: awake && (t.info.id === rt.activeTabId || t.info.id === rt.splitRightTabId),
        isSplitRight: awake && t.info.id === rt.splitRightTabId,
        isSleeping: !awake,
        appMode: t.info.appMode,
        memoryKb: awake ? memoryByTabId.get(t.info.id) : undefined
      });
    }

    return entries;
  }

  stepTabSwitcher(delta: -1 | 1): void {
    if (this.overlay?.type === 'tab-switcher') {
      const len = this.overlay.entries.length;
      if (len === 0) return;
      const nextIdx = (this.overlay.selectedIndex + delta + len) % len;
      this.overlay = {
        ...this.overlay,
        selectedIndex: nextIdx,
        stepNonce: (this.overlay.stepNonce ?? 0) + 1,
        stepDelta: delta
      };
      if (!this.overlayView.webContents.isDestroyed()) {
        this.overlayView.webContents.focus();
      }
      this.broadcastSnapshot();
      return;
    }

    const entries = this.buildSpaceSwitcherEntries();
    const focusedTab = this.getFocusedTab();
    const currentIdx = focusedTab
      ? entries.findIndex((e) => e.tabId === focusedTab.info.id)
      : -1;

    let initialIndex = 0;
    if (entries.length > 1) {
      if (currentIdx >= 0) {
        initialIndex = (currentIdx + delta + entries.length) % entries.length;
      } else {
        initialIndex = delta > 0 ? 0 : entries.length - 1;
      }
    }

    this.setOverlay({
      type: 'tab-switcher',
      entries,
      selectedIndex: initialIndex,
      stepNonce: 0
    });
  }

  setTabSwitcherIndex(index: number): void {
    if (this.overlay?.type !== 'tab-switcher') return;
    const len = this.overlay.entries.length;
    if (len === 0) return;
    const clamped = Math.max(0, Math.min(len - 1, index));
    if (clamped === this.overlay.selectedIndex) return;
    this.overlay = { ...this.overlay, selectedIndex: clamped };
    this.broadcastSnapshot();
  }

  async commitTabSwitcher(index?: number, inSplit = false): Promise<void> {
    if (this.overlay?.type !== 'tab-switcher') return;
    const entries = this.overlay.entries;
    const pickedIdx = index ?? this.overlay.selectedIndex;
    const entry = entries[pickedIdx];

    this.setOverlay(null);
    if (!entry) return;

    if (entry.tabId) {
      if (inSplit) {
        await this.openSplitView(entry.tabId);
      } else {
        this.activateTab(entry.tabId);
      }
    } else if (entry.favoriteId) {
      await this.openFavorite(this.activeSpaceId, entry.favoriteId, inSplit);
    } else if (entry.pinnedId) {
      await this.openPinned(this.activeSpaceId, entry.pinnedId, inSplit);
    }
  }

  private getActiveFindWebContents(): WebContents | null {
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      return this.glance.view.webContents;
    }
    const focused = this.getFocusedTab();
    if (focused?.view && !focused.view.webContents.isDestroyed()) {
      return focused.view.webContents;
    }
    return null;
  }

  findInPage(query: string, forward = true, findNext = false): void {
    const wc = this.getActiveFindWebContents();
    if (!wc) return;
    if (this.overlay?.type === 'find') {
      this.overlay = { ...this.overlay, query };
    }
    if (!query) {
      wc.stopFindInPage('clearSelection');
      if (this.overlay?.type === 'find') {
        this.overlay = { ...this.overlay, query: '', activeMatchOrdinal: 0, matches: 0 };
      }
      this.scheduleBroadcast();
      return;
    }
    wc.findInPage(query, { forward, findNext });
  }

  stopFind(): void {
    this.getActiveFindWebContents()?.stopFindInPage('clearSelection');
    this.setOverlay(null);
  }

  openConfigFile(): void {
    void shell.openPath(VELVY_CONFIG_PATH);
  }

  setRecordingShortcut(recording: boolean): void {
    this.recordingShortcut = recording;
  }

  private getResolvedTheme(): ResolvedTheme {
    const mode = this.configStore.get().theme;
    if (mode === 'light') return 'light';
    if (mode === 'dark') return 'dark';
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  }

  updateSettings(patch: {
    appIcon?: AppIconId;
    theme?: ThemeMode;
    windowBezel?: boolean;
    windowBezelWidth?: number;
    showScrollbars?: boolean;
    hoverPeekEnabled?: boolean;
    autoSleepMinutes?: number;
    autoSleepFavorites?: boolean;
    autoSleepPinned?: boolean;
    searchEngine?: SearchEngineId;
    customSearchUrl?: string;
    searchSuggestionsEnabled?: boolean;
    downloadDir?: string;
    askWhereToSave?: boolean;
    autoCheckUpdates?: boolean;
    blockNewTabsGlobal?: boolean;
    secureDns?: Partial<SecureDnsConfig>;
    defaultAppModePatterns?: string[];
    spaceRoutingRules?: SpaceRoutingRule[];
    shortcuts?: ShortcutOverrides;
  }): void {
    let iconChanged: AppIconId | null = null;
    let themeChanged: ThemeMode | null = null;
    let windowBezelChanged = false;
    let scrollbarsChanged = false;
    let enabledAutoSleepFavorites = false;
    let enabledAutoSleepPinned = false;
    let blockNewTabsGlobalChanged = false;
    let nextSecureDns: SecureDnsConfig | null = null;
    this.configStore.update((draft) => {
      if (isValidAppIconId(patch.appIcon) && draft.appIcon !== patch.appIcon) {
        draft.appIcon = patch.appIcon;
        iconChanged = patch.appIcon;
      }
      if (
        typeof patch.theme === 'string' &&
        (THEME_MODES as readonly string[]).includes(patch.theme) &&
        draft.theme !== patch.theme
      ) {
        draft.theme = patch.theme;
        themeChanged = patch.theme;
      }
      if (typeof patch.windowBezel === 'boolean' && draft.windowBezel !== patch.windowBezel) {
        draft.windowBezel = patch.windowBezel;
        windowBezelChanged = true;
      }
      if (
        typeof patch.windowBezelWidth === 'number' &&
        Number.isFinite(patch.windowBezelWidth)
      ) {
        const clamped = clampWindowBezelWidth(patch.windowBezelWidth);
        if (draft.windowBezelWidth !== clamped) {
          draft.windowBezelWidth = clamped;
          windowBezelChanged = true;
        }
      }
      if (
        typeof patch.showScrollbars === 'boolean' &&
        draft.showScrollbars !== patch.showScrollbars
      ) {
        draft.showScrollbars = patch.showScrollbars;
        scrollbarsChanged = true;
      }
      if (typeof patch.hoverPeekEnabled === 'boolean') {
        draft.hoverPeekEnabled = patch.hoverPeekEnabled;
      }
      if (typeof patch.autoSleepMinutes === 'number' && Number.isFinite(patch.autoSleepMinutes)) {
        draft.autoSleepMinutes = Math.max(0, Math.round(patch.autoSleepMinutes));
      }
      if (typeof patch.autoSleepFavorites === 'boolean') {
        if (!draft.autoSleepFavorites && patch.autoSleepFavorites) {
          enabledAutoSleepFavorites = true;
        }
        draft.autoSleepFavorites = patch.autoSleepFavorites;
      }
      if (typeof patch.autoSleepPinned === 'boolean') {
        if (!draft.autoSleepPinned && patch.autoSleepPinned) {
          enabledAutoSleepPinned = true;
        }
        draft.autoSleepPinned = patch.autoSleepPinned;
      }
      if (
        typeof patch.searchEngine === 'string' &&
        (
          ['google', 'duckduckgo', 'brave', 'bing', 'kagi', 'perplexity', 'custom'] as SearchEngineId[]
        ).includes(patch.searchEngine as SearchEngineId)
      ) {
        draft.searchEngine = patch.searchEngine as SearchEngineId;
      }
      if (typeof patch.customSearchUrl === 'string') {
        const trimmed = patch.customSearchUrl.trim();
        draft.customSearchUrl = /^https?:\/\//i.test(trimmed) ? trimmed : '';
      }
      if (typeof patch.searchSuggestionsEnabled === 'boolean') {
        draft.searchSuggestionsEnabled = patch.searchSuggestionsEnabled;
      }
      if (typeof patch.downloadDir === 'string') {
        const trimmed = patch.downloadDir.trim();
        if (!trimmed) {
          draft.downloadDir = '';
        } else {
          try {
            const resolved = path.resolve(trimmed);
            if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
              fs.accessSync(resolved, fs.constants.W_OK);
              draft.downloadDir = resolved;
            }
          } catch {
            // ignore invalid or non-writable path
          }
        }
      }
      if (typeof patch.askWhereToSave === 'boolean') {
        draft.askWhereToSave = patch.askWhereToSave;
      }
      if (typeof patch.autoCheckUpdates === 'boolean') {
        draft.autoCheckUpdates = patch.autoCheckUpdates;
        if (!patch.autoCheckUpdates) {
          this.services.appUpdater.cancelScheduledChecks();
        }
      }
      if (
        typeof patch.blockNewTabsGlobal === 'boolean' &&
        draft.blockNewTabsGlobal !== patch.blockNewTabsGlobal
      ) {
        draft.blockNewTabsGlobal = patch.blockNewTabsGlobal;
        blockNewTabsGlobalChanged = true;
      }
      if (patch.secureDns && typeof patch.secureDns === 'object') {
        const normalized = normalizeSecureDnsConfig(
          { ...draft.secureDns, ...patch.secureDns },
          draft.secureDns
        );
        if (
          normalized.mode !== draft.secureDns.mode ||
          normalized.provider !== draft.secureDns.provider ||
          normalized.customTemplates !== draft.secureDns.customTemplates
        ) {
          draft.secureDns = normalized;
          nextSecureDns = normalized;
        }
      }
      if (Array.isArray(patch.defaultAppModePatterns)) {
        draft.defaultAppModePatterns = patch.defaultAppModePatterns
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim())
          .filter(Boolean);
      }
      if (Array.isArray(patch.spaceRoutingRules)) {
        const validIds = new Set(draft.spaces.map((s) => s.id));
        draft.spaceRoutingRules = patch.spaceRoutingRules
          .filter(
            (r) =>
              Boolean(
                r &&
                  typeof r === 'object' &&
                  typeof r.pattern === 'string' &&
                  r.pattern.trim() &&
                  typeof r.spaceId === 'string' &&
                  validIds.has(r.spaceId)
              )
          )
          .map((r) => ({
            id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID(),
            pattern: r.pattern.trim(),
            spaceId: r.spaceId,
            enabled: Boolean(r.enabled)
          }));
      }
      if (patch.shortcuts && typeof patch.shortcuts === 'object') {
        const cleaned: ShortcutOverrides = {};
        for (const def of SHORTCUT_DEFINITIONS) {
          const rawVal = patch.shortcuts[def.id];
          if (typeof rawVal !== 'string') continue;
          const norm = normalizeComboString(rawVal);
          // Store only values that differ from default (empty string = explicitly unbound)
          if (norm !== DEFAULT_SHORTCUTS[def.id]) {
            cleaned[def.id] = norm;
          }
        }
        draft.shortcuts = cleaned;
      }
    });
    if (iconChanged) {
      applyMacDockIcon(iconChanged);
    }
    if (themeChanged) {
      nativeTheme.themeSource = themeChanged;
    }
    if (windowBezelChanged) {
      this.services.syncLayoutAll();
    }
    if (scrollbarsChanged) {
      void this.services.refreshScrollbarsAll();
    }
    if (enabledAutoSleepFavorites || enabledAutoSleepPinned) {
      this.services.refreshAutoSleepTimersAll(enabledAutoSleepFavorites, enabledAutoSleepPinned);
    }
    if (nextSecureDns) {
      this.services.applySecureDns(nextSecureDns);
    }
    if (blockNewTabsGlobalChanged && !this.configStore.get().blockNewTabsGlobal) {
      this.resetInactiveBlockedPopupsCounts();
    }
    this.services.syncHoverPeekAll();
    this.services.scheduleBroadcastAll();
  }

  // ---------------------------------------------------------------------------
  // Multi-Window, Private Mode, History, Data Transfer, Downloads & Suggestions
  // ---------------------------------------------------------------------------

  async openNewWindow(initialUrl?: string): Promise<void> {
    await this.services.createWindow({
      isPrivate: false,
      spaceId: this.isPrivateWindow ? undefined : this.activeSpaceId,
      initialUrl,
      restoreSession: false,
      offsetFrom: this.win
    });
  }

  async openNewPrivateWindow(initialUrl?: string): Promise<void> {
    await this.services.createWindow({
      isPrivate: true,
      initialUrl,
      restoreSession: false,
      offsetFrom: this.win
    });
  }

  getHistory(search = '', limit = 300): HistoryQueryResult {
    return this.historyStore.query(search, limit);
  }

  deleteHistoryEntry(id: string): boolean {
    return this.historyStore.deleteEntry(id);
  }

  clearHistory(range: HistoryClearRange): { removed: number } {
    const { removed, cutoffMs } = this.historyStore.clearRange(range);
    this.configStore.clearRecentUrlsSince(cutoffMs);
    this.services.scheduleBroadcastAll();
    return { removed };
  }

  async chooseDownloadDir(): Promise<{ ok: boolean; cancelled?: boolean; downloadDir?: string }> {
    if (this.win.isDestroyed() || this.isClosing) return { ok: false, cancelled: true };
    const res = await dialog.showOpenDialog(this.win, {
      title: 'Choose Default Download Folder',
      defaultPath: this.downloadManager.resolveBaseDownloadDir(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, cancelled: true };
    }
    const chosen = path.resolve(res.filePaths[0]);
    this.updateSettings({ downloadDir: chosen });
    return { ok: true, downloadDir: chosen };
  }

  private buildInternalHostHints(): Set<string> {
    const hints = new Set<string>();
    const cfg = this.configStore.get();
    const addToken = (raw: string): void => {
      const clean = raw.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/:?#]/)[0];
      if (clean && clean.length >= 2 && !clean.includes(' ')) {
        hints.add(clean);
      }
    };
    for (const pat of cfg.defaultAppModePatterns) addToken(pat);
    for (const rule of cfg.spaceRoutingRules) addToken(rule.pattern.replace(/^\*\./, ''));
    for (const cert of cfg.trustedCerts) addToken(cert.host);
    for (const space of cfg.spaces) {
      for (const fav of space.favorites) addToken(fav.url);
    }
    return hints;
  }

  async fetchSearchSuggestions(query: string): Promise<string[]> {
    if (this.isPrivateWindow || this.isClosing) return [];
    const cfg = this.configStore.get();
    if (!cfg.searchSuggestionsEnabled) return [];

    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
    }
    const abortCtrl = new AbortController();
    this.suggestAbortController = abortCtrl;
    try {
      return await fetchSearchSuggestions(query, cfg.searchEngine, {
        signal: abortCtrl.signal,
        internalHints: this.buildInternalHostHints()
      });
    } finally {
      if (this.suggestAbortController === abortCtrl) {
        this.suggestAbortController = null;
      }
    }
  }

  async importBookmarksHtml(spaceId?: string): Promise<BookmarksTransferResult> {
    if (this.win.isDestroyed() || this.isClosing) return { ok: false, cancelled: true };
    const cfg = this.configStore.get();
    const targetSpaceId =
      spaceId && cfg.spaces.some((s) => s.id === spaceId)
        ? spaceId
        : this.isPrivateWindow
          ? cfg.spaces[0]?.id
          : this.activeSpaceId;
    if (!targetSpaceId) {
      return { ok: false, error: 'No target Space available.' };
    }

    const res = await dialog.showOpenDialog(this.win, {
      title: 'Import Bookmarks (HTML)',
      filters: [{ name: 'HTML Bookmarks', extensions: ['html', 'htm'] }],
      properties: ['openFile']
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, cancelled: true };
    }

    const filePath = res.filePaths[0];
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 20 * 1024 * 1024) {
        return { ok: false, error: 'Bookmark file exceeds 20 MB limit.' };
      }
      const html = fs.readFileSync(filePath, 'utf8');
      const { nodes: parsedNodes, skipped: parseSkipped } = parseNetscapeBookmarksHtml(html);

      let imported = 0;
      let dupSkipped = 0;
      const nowIso = new Date().toISOString();

      this.configStore.update((draft) => {
        const space = draft.spaces.find((s) => s.id === targetSpaceId);
        if (!space) return;
        const existingUrls = collectAllBookmarkUrls(space.bookmarks);

        const convertNodes = (
          srcNodes: typeof parsedNodes,
          depth: number
        ): BookmarkNode[] => {
          const out: BookmarkNode[] = [];
          for (const node of srcNodes) {
            if (node.type === 'folder') {
              if (depth >= MAX_BOOKMARK_FOLDER_DEPTH) continue;
              const children = convertNodes(node.children, depth + 1);
              if (children.length > 0) {
                out.push({
                  id: `bm-fld-${crypto.randomUUID().slice(0, 8)}`,
                  type: 'folder',
                  title: node.title,
                  collapsed: false,
                  children,
                  createdAt: node.createdAt || nowIso
                });
              }
            } else {
              const key = node.url.trim().toLowerCase();
              if (existingUrls.has(key)) {
                dupSkipped += 1;
                continue;
              }
              existingUrls.add(key);
              out.push({
                id: `bm-${crypto.randomUUID().slice(0, 8)}`,
                title: node.title,
                url: node.url,
                createdAt: node.createdAt || nowIso
              });
              imported += 1;
            }
          }
          return out;
        };

        const importedTree = convertNodes(parsedNodes, 0);
        space.bookmarks.push(...importedTree);
      });

      return {
        ok: true,
        count: imported,
        skipped: parseSkipped + dupSkipped,
        filePath
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to import bookmarks HTML.'
      };
    }
  }

  async exportBookmarksHtml(spaceId?: string): Promise<BookmarksTransferResult> {
    if (this.win.isDestroyed() || this.isClosing) return { ok: false, cancelled: true };
    const cfg = this.configStore.get();
    const targetSpace =
      (spaceId ? cfg.spaces.find((s) => s.id === spaceId) : undefined) ??
      (this.isPrivateWindow ? cfg.spaces[0] : this.getActiveSpace());
    if (!targetSpace) {
      return { ok: false, error: 'No Space found to export.' };
    }

    const slug =
      targetSpace.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'space';

    const saveRes = await dialog.showSaveDialog(this.win, {
      title: `Export Bookmarks (${targetSpace.name})`,
      defaultPath: path.join(os.homedir(), 'Desktop', `velvy-bookmarks-${slug}.html`),
      filters: [{ name: 'HTML Bookmarks', extensions: ['html'] }]
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, cancelled: true };
    }

    try {
      const { html, count } = serializeNetscapeBookmarksHtml(
        targetSpace.name,
        targetSpace.bookmarks
      );
      const tmpPath = `${saveRes.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        fs.writeFileSync(tmpPath, html, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpPath, saveRes.filePath);
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
        throw err;
      }
      return {
        ok: true,
        count,
        filePath: saveRes.filePath
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to export bookmarks HTML.'
      };
    }
  }

  async importPasswordsCsv(): Promise<PasswordsTransferResult> {
    if (this.win.isDestroyed() || this.isClosing) return { ok: false, cancelled: true };
    const res = await dialog.showOpenDialog(this.win, {
      title: 'Import Passwords (CSV)',
      filters: [{ name: 'CSV Files', extensions: ['csv'] }],
      properties: ['openFile']
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, cancelled: true };
    }

    const filePath = res.filePaths[0];
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 20 * 1024 * 1024) {
        return { ok: false, error: 'CSV file exceeds 20 MB limit.' };
      }
      const csvText = fs.readFileSync(filePath, 'utf8');
      const parsed = parsePasswordsCsv(csvText);
      if (parsed.error) {
        return { ok: false, error: parsed.error };
      }
      const unlockRes = await this.passwordStore.ensureUnlocked();
      this.services.scheduleBroadcastAll();
      if (!unlockRes.ok) {
        return {
          ok: false,
          cancelled: Boolean(unlockRes.cancelled),
          error: unlockRes.error || 'Failed to unlock password vault.'
        };
      }
      const result = await this.passwordStore.upsertMany(parsed.items);
      this.services.scheduleBroadcastAll();
      return {
        ok: true,
        count: result.imported,
        skipped: parsed.skipped + result.skipped,
        filePath
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to import passwords CSV.'
      };
    }
  }

  async exportPasswordsCsv(): Promise<PasswordsTransferResult> {
    if (this.win.isDestroyed() || this.isClosing) return { ok: false, cancelled: true };
    const unlockRes = await this.passwordStore.ensureUnlocked();
    this.services.scheduleBroadcastAll();
    if (!unlockRes.ok) {
      return {
        ok: false,
        cancelled: Boolean(unlockRes.cancelled),
        error: unlockRes.error || 'Failed to unlock password vault.'
      };
    }
    if (this.win.isDestroyed() || this.isClosing) return { ok: false, cancelled: true };

    const entries = this.passwordStore.listAllDecrypted();
    if (entries.length === 0) {
      return { ok: false, error: 'No saved passwords to export.' };
    }

    const confirm = await dialog.showMessageBox(this.win, {
      type: 'warning',
      title: 'Export Unencrypted Passwords?',
      message: 'Exported CSV passwords are saved in plain text.',
      detail:
        'Anyone who can read the exported CSV file will be able to see your passwords. Delete the file once you finish importing it into another password manager.',
      buttons: ['Cancel', 'Export CSV…'],
      defaultId: 0,
      cancelId: 0
    });
    if (confirm.response !== 1 || this.win.isDestroyed() || this.isClosing) {
      return { ok: false, cancelled: true };
    }

    const saveRes = await dialog.showSaveDialog(this.win, {
      title: 'Export Passwords (CSV)',
      defaultPath: path.join(os.homedir(), 'Desktop', 'velvy-passwords.csv'),
      filters: [{ name: 'CSV Files', extensions: ['csv'] }]
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, cancelled: true };
    }

    try {
      const csv = serializePasswordsCsv(entries);
      const tmpPath = `${saveRes.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        fs.writeFileSync(tmpPath, csv, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpPath, saveRes.filePath);
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
        throw err;
      }
      return {
        ok: true,
        count: entries.length,
        filePath: saveRes.filePath
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to export passwords CSV.'
      };
    }
  }

  private handleTargetUrlUpdate(wc: WebContents, rawUrl: string): void {
    if (wc.isDestroyed() || this.isClosing) return;
    const wcId = wc.id;
    const clean = (rawUrl || '').trim();
    const prev = this.lastLinkPreviewUrl.get(wcId);
    // Avoid spawning isolated world 993 when clearing a pill that was never shown
    if (!clean && !prev) return;
    if (prev === clean) return;
    this.lastLinkPreviewUrl.set(wcId, clean);

    const existingTimer = this.linkPreviewTimers.get(wcId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.linkPreviewTimers.delete(wcId);
    }

    // Hide immediately on mouse-leave/blur; coalesce rapid link sweeps to 16ms
    if (!clean) {
      updateLinkPreviewInWebContents(wc, '', this.getResolvedTheme());
      return;
    }

    const timer = setTimeout(() => {
      this.linkPreviewTimers.delete(wcId);
      if (wc.isDestroyed() || this.isClosing) return;
      const latest = this.lastLinkPreviewUrl.get(wcId) ?? '';
      updateLinkPreviewInWebContents(wc, latest, this.getResolvedTheme());
    }, 16);
    this.linkPreviewTimers.set(wcId, timer);
  }

  relayoutFromGlobalSetting(): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    this.layoutManager.layout(this.getLayoutState());
    this.scheduleExternalBroadcast();
  }

  syncHoverPeekFromGlobalSetting(): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    if (!this.configStore.get().hoverPeekEnabled && (this.sidebarPeeking || this.sidebarPeekClosing)) {
      this.sidebarPeeking = false;
      this.clearPeekCloseTimer();
      this.hoverLeaveSince = null;
      this.relayout();
      this.scheduleBroadcast();
    }
    this.syncHoverPeekWatcher();
  }

  refreshAutoSleepTimestamps(favorites: boolean, pinned: boolean): void {
    const now = Date.now();
    for (const tab of this.tabs.values()) {
      if (tab.info.isSleeping || !tab.view) continue;
      if (favorites && (tab.info.kind === 'favorite' || tab.info.favoriteId)) {
        tab.lastActivatedAt = now;
      }
      if (pinned && (tab.info.kind === 'pinned' || tab.info.pinnedId)) {
        tab.lastActivatedAt = now;
      }
    }
  }

  async openChromeWebStore(): Promise<void> {
    this.setOverlay(null);
    if (this.glance) {
      this.closeGlance();
    }
    await this.createTab(this.activeSpaceId, 'https://chromewebstore.google.com/', 'today', {
      activate: true,
      appMode: false
    });
  }

  // ---------------------------------------------------------------------------
  // Page Modifications (Visual Remove-an-Element Zapper)
  // ---------------------------------------------------------------------------

  private extractHost(url: string): string | null {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.host.toLowerCase();
    } catch {
      return null;
    }
  }

  private async applyScrollbarPreferenceToWebContents(wc: WebContents): Promise<void> {
    if (wc.isDestroyed()) return;
    const wcId = wc.id;
    const showScrollbars = this.configStore.get().showScrollbars;
    const prevKey = this.scrollbarCssKeys.get(wcId);

    // Fast no-op when scrollbars are shown and no hide-scrollbar CSS is currently injected
    if (showScrollbars && !prevKey) return;

    const seq = (this.scrollbarOpSeq.get(wcId) ?? 0) + 1;
    this.scrollbarOpSeq.set(wcId, seq);

    if (prevKey) {
      this.scrollbarCssKeys.delete(wcId);
      try {
        await wc.removeInsertedCSS(prevKey);
      } catch {
        // page may have already navigated away
      }
    }
    if (wc.isDestroyed() || this.scrollbarOpSeq.get(wcId) !== seq) return;
    if (this.configStore.get().showScrollbars) return;

    try {
      const key = await wc.insertCSS(HIDE_SCROLLBARS_CSS, { cssOrigin: 'user' });
      if (wc.isDestroyed()) return;
      if (this.scrollbarOpSeq.get(wcId) !== seq || this.configStore.get().showScrollbars) {
        try {
          await wc.removeInsertedCSS(key);
        } catch {
          // ignore
        }
        return;
      }
      this.scrollbarCssKeys.set(wcId, key);
    } catch {
      // ignore if view was destroyed during load
    }
  }

  async refreshScrollbarsOnAllViews(): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const tab of this.tabs.values()) {
      if (!tab.view || tab.info.isSleeping) continue;
      const wc = tab.view.webContents;
      if (!wc.isDestroyed()) {
        jobs.push(this.applyScrollbarPreferenceToWebContents(wc));
      }
    }
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      jobs.push(this.applyScrollbarPreferenceToWebContents(this.glance.view.webContents));
    }
    await Promise.allSettled(jobs);
  }

  private async applyAdBlockerCosmeticsIfNeeded(
    wc: WebContents,
    url: string,
    force = false
  ): Promise<void> {
    if (wc.isDestroyed()) return;
    const wcId = wc.id;
    if (!force && this.appliedCosmeticsUrl.get(wcId) === url) return;
    this.appliedCosmeticsUrl.set(wcId, url);
    await this.adBlocker.applyCosmetics(wc, url);
  }

  private executeInPickerWorld(
    wc: WebContents,
    frame: WebFrameMain,
    code: string,
    userGesture = false
  ): Promise<unknown> {
    if (wc.isDestroyed() || frame.isDestroyed()) return Promise.resolve(undefined);
    if (frame === wc.mainFrame) {
      return wc.executeJavaScriptInIsolatedWorld(
        ELEMENT_PICKER_ISOLATED_WORLD_ID,
        [{ code }],
        userGesture
      );
    }
    return frame.executeJavaScript(code, userGesture);
  }

  private async applyPageModificationsToWebContents(
    wc: WebContents,
    url: string,
    force = false
  ): Promise<void> {
    if (wc.isDestroyed()) return;
    const wcId = wc.id;
    if (!force && this.appliedPageModUrl.get(wcId) === url) return;
    this.appliedPageModUrl.set(wcId, url);

    const seq = (this.pageModOpSeq.get(wcId) ?? 0) + 1;
    this.pageModOpSeq.set(wcId, seq);

    const prevKey = this.insertedCssKeys.get(wcId);
    if (prevKey) {
      this.insertedCssKeys.delete(wcId);
      try {
        await wc.removeInsertedCSS(prevKey);
      } catch {
        // page may have already navigated away
      }
    }
    if (wc.isDestroyed() || this.pageModOpSeq.get(wcId) !== seq) return;

    const host = this.extractHost(url);
    const mod = host ? this.configStore.getPageModification(host) : undefined;
    const selectors = mod?.selectors ?? [];

    try {
      const frames = wc.mainFrame?.framesInSubtree ?? [];
      for (const frame of frames) {
        if (frame.isDestroyed()) continue;
        const isMain = frame === wc.mainFrame;
        const frameHost = this.extractHost(frame.url) || '*';
        void this.executeInPickerWorld(
          wc,
          frame,
          buildFrameHideElementsScript(selectors, isMain, frameHost),
          false
        ).catch(() => {});
      }
    } catch {
      // ignore if frame not ready
    }
    if (selectors.length === 0 || wc.isDestroyed() || this.pageModOpSeq.get(wcId) !== seq) return;

    const css = buildHideElementsCss(selectors);
    if (!css || wc.isDestroyed() || this.pageModOpSeq.get(wcId) !== seq) return;

    try {
      const key = await wc.insertCSS(css, { cssOrigin: 'user' });
      if (wc.isDestroyed()) return;
      // If a newer navigation/undo superseded this call while awaiting insertCSS, clean up immediately
      if (this.pageModOpSeq.get(wcId) !== seq) {
        try {
          await wc.removeInsertedCSS(key);
        } catch {
          // ignore
        }
        return;
      }
      this.insertedCssKeys.set(wcId, key);
    } catch {
      // ignore if view was destroyed during load
    }
  }

  async refreshPageModificationsForHost(host: string): Promise<void> {
    const cleanHost = host.toLowerCase();
    for (const tab of this.tabs.values()) {
      if (!tab.view || tab.info.isSleeping) continue;
      const wc = tab.view.webContents;
      if (wc.isDestroyed()) continue;
      const tabHost = this.extractHost(wc.getURL() || tab.info.url);
      if (tabHost === cleanHost) {
        await this.applyPageModificationsToWebContents(wc, wc.getURL() || tab.info.url, true);
      }
    }
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      const gwc = this.glance.view.webContents;
      const gHost = this.extractHost(gwc.getURL() || this.glance.url);
      if (gHost === cleanHost) {
        await this.applyPageModificationsToWebContents(gwc, gwc.getURL() || this.glance.url, true);
      }
    }
  }

  async startElementPicker(tabId?: string): Promise<void> {
    // Never persist visited hostnames/selectors from a Private browsing window to config.json
    if (this.isPrivateWindow) return;
    if (!tabId && this.glance && !this.glance.view.webContents.isDestroyed()) {
      await this.startElementPickerForWebContents(this.glance.view.webContents, this.glance.url);
      return;
    }
    const tab = tabId ? this.tabs.get(tabId) : this.getFocusedTab();
    if (!tab?.view || tab.info.isSleeping) return;
    await this.startElementPickerForWebContents(tab.view.webContents, tab.info.url);
  }

  private async startElementPickerForWebContents(wc: WebContents, fallbackUrl: string): Promise<void> {
    if (this.isPrivateWindow || wc.isDestroyed()) return;

    const host = this.extractHost(wc.getURL() || fallbackUrl);
    if (!host) return;

    this.setOverlay(null);
    wc.focus();

    try {
      const frames = (wc.mainFrame?.framesInSubtree ?? []).filter((f) => !f.isDestroyed());
      if (frames.length === 0) return;

      const picked = await new Promise<{ selector: string | null; isMain: boolean; frameHost: string }>(
        (resolve) => {
          let settled = false;
          let pending = frames.length;
          const finish = (res: { selector: string | null; isMain: boolean; frameHost: string }): void => {
            if (settled) return;
            settled = true;
            // Immediately cancel picker UI in all sibling frames
            const cancelCode = `(() => { const h = document.getElementById('__velvy_element_picker_host__'); if (h) h.dispatchEvent(new CustomEvent('velvy-cancel-picker')); })()`;
            for (const f of frames) {
              if (f.isDestroyed()) continue;
              void this.executeInPickerWorld(wc, f, cancelCode, false).catch(() => {});
            }
            resolve(res);
          };

          for (const frame of frames) {
            const isMain = frame === wc.mainFrame;
            const frameHost = this.extractHost(frame.url) || '*';
            this.executeInPickerWorld(wc, frame, buildElementPickerScript(isMain), true)
              .then((rawSelector: unknown) => {
                pending -= 1;
                if (typeof rawSelector === 'string' && rawSelector.trim()) {
                  finish({ selector: rawSelector, isMain, frameHost });
                } else if (rawSelector === null || pending <= 0) {
                  finish({ selector: null, isMain, frameHost });
                }
              })
              .catch(() => {
                pending -= 1;
                if (pending <= 0) finish({ selector: null, isMain, frameHost });
              });
          }
        }
      );

      const safeSelector = picked.selector ? sanitizeCssSelector(picked.selector) : null;
      if (safeSelector) {
        const stored = picked.isMain ? safeSelector : `frame[${picked.frameHost}]::${safeSelector}`;
        this.configStore.addPageSelector(host, stored);
        await this.services.refreshPageModificationsAll(host);
      }
    } catch {
      // user navigated away or closed tab while picking
    }
  }

  async removePageSelector(host: string, selector: string): Promise<void> {
    this.configStore.removePageSelector(host, selector);
    await this.services.refreshPageModificationsAll(host);
  }

  async undoLastPageSelector(host: string): Promise<void> {
    if (this.configStore.undoLastPageSelector(host)) {
      await this.services.refreshPageModificationsAll(host);
    }
  }

  async clearPageModifications(host: string): Promise<void> {
    this.configStore.clearPageModifications(host);
    await this.services.refreshPageModificationsAll(host);
  }

  async checkTechStackUpdates(): Promise<TechStackCheckResult> {
    if (this.techStackCheckInFlight) return this.techStackCheckInFlight;
    const task = checkTechStackUpdates()
      .then((result) => {
        this.techStack = result.items;
        this.techStackCheckedAt = result.checkedAt;
        this.scheduleBroadcast();
        return result;
      })
      .finally(() => {
        this.techStackCheckInFlight = null;
      });
    this.techStackCheckInFlight = task;
    return task;
  }

  // ---------------------------------------------------------------------------
  // Local Password Manager (macOS Keychain-encrypted via Electron safeStorage)
  // ---------------------------------------------------------------------------

  private getActivePageTarget(): { wc: WebContents; url: string; host: string } | null {
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      const url = this.glance.view.webContents.getURL() || this.glance.url;
      const host = this.extractHost(url);
      if (host) return { wc: this.glance.view.webContents, url, host };
    }
    const focused = this.getFocusedTab();
    if (focused?.view && !focused.view.webContents.isDestroyed()) {
      const url = focused.view.webContents.getURL() || focused.info.url;
      const host = this.extractHost(url);
      if (host) return { wc: focused.view.webContents, url, host };
    }
    return null;
  }

  private clearTabPasswordCaptureState(tab: RuntimeTab): void {
    tab.passwordWatcherUrl = undefined;
    tab.autofillPopoverKey = undefined;
    tab.pendingPasswordCapture = undefined;
    if (tab.pendingPasswordTimer) {
      clearTimeout(tab.pendingPasswordTimer);
      tab.pendingPasswordTimer = undefined;
    }
    if (tab.latePasswordCheckTimer) {
      clearTimeout(tab.latePasswordCheckTimer);
      tab.latePasswordCheckTimer = undefined;
    }
  }

  private isPasswordHostIgnored(host: string): boolean {
    const clean = host.trim().toLowerCase();
    if (!clean) return true;
    const ignored = this.configStore.get().ignoredPasswordHosts ?? [];
    return ignored.includes(clean);
  }

  private async detectPasswordForm(
    wc: WebContents,
    tab: RuntimeTab,
    opts?: { scheduleLateRecheck?: boolean }
  ): Promise<void> {
    if (wc.isDestroyed() || this.isClosing || this.win.isDestroyed()) return;
    const currentUrl = wc.getURL() || tab.info.url;
    const host = this.extractHost(currentUrl);
    if (!host) {
      if (tab.info.hasPasswordForm) {
        tab.info.hasPasswordForm = false;
        this.scheduleBroadcast();
      }
      if (tab.pendingPasswordCapture) {
        this.clearTabPasswordCaptureState(tab);
      }
      return;
    }
    try {
      const hasForm = Boolean(
        await wc.executeJavaScriptInIsolatedWorld(
          PASSWORD_ISOLATED_WORLD_ID,
          [{ code: HAS_PASSWORD_FIELD_SCRIPT }],
          false
        )
      );
      if (wc.isDestroyed() || this.isClosing || this.win.isDestroyed()) return;
      if (tab.info.hasPasswordForm !== hasForm) {
        tab.info.hasPasswordForm = hasForm;
        this.scheduleBroadcast();
      }

      if (tab.pendingPasswordCapture) {
        this.evaluatePendingPasswordCapture(wc, tab, hasForm, currentUrl);
        if (hasForm) {
          this.syncAutofillPopoverForTab(wc, tab, currentUrl);
        } else if (tab.autofillPopoverKey) {
          this.hideAutofillPopoverForTab(wc, tab);
        }
        return;
      }

      if (hasForm) {
        this.syncAutofillPopoverForTab(wc, tab, currentUrl);
      } else if (tab.autofillPopoverKey) {
        this.hideAutofillPopoverForTab(wc, tab);
      }

      if (
        hasForm &&
        !this.isPrivateWindow &&
        this.passwordStore.isAvailable() &&
        !this.isPasswordHostIgnored(host)
      ) {
        this.armPasswordSubmitWatcher(wc, tab, currentUrl);
      } else if (
        !hasForm &&
        opts?.scheduleLateRecheck &&
        !this.isPrivateWindow &&
        !tab.latePasswordCheckTimer &&
        !this.isPasswordHostIgnored(host)
      ) {
        // Single lightweight delayed check for async SPA login modals (e.g. 401 -> render form)
        const expectedEpoch = tab.navigationEpoch;
        tab.latePasswordCheckTimer = setTimeout(() => {
          tab.latePasswordCheckTimer = undefined;
          if (
            wc.isDestroyed() ||
            this.isClosing ||
            this.win.isDestroyed() ||
            tab.navigationEpoch !== expectedEpoch ||
            tab.info.hasPasswordForm ||
            tab.pendingPasswordCapture
          ) {
            return;
          }
          void this.detectPasswordForm(wc, tab);
        }, 1000);
      }
    } catch {
      // ignore if frame navigated away
    }
  }

  private armPasswordSubmitWatcher(wc: WebContents, tab: RuntimeTab, docUrl: string): void {
    if (
      wc.isDestroyed() ||
      this.isPrivateWindow ||
      this.isClosing ||
      this.win.isDestroyed() ||
      tab.passwordWatcherUrl === docUrl
    ) {
      return;
    }
    tab.passwordWatcherUrl = docUrl;
    const armedEpoch = tab.navigationEpoch;
    const expectedHost = this.extractHost(docUrl);

    void wc
      .executeJavaScriptInIsolatedWorld(
        PASSWORD_ISOLATED_WORLD_ID,
        [{ code: WAIT_FOR_LOGIN_SUBMIT_SCRIPT }],
        false
      )
      .then((res: unknown) => {
        if (tab.passwordWatcherUrl === docUrl) {
          tab.passwordWatcherUrl = undefined;
        }
        if (wc.isDestroyed() || this.isPrivateWindow || this.isClosing || this.win.isDestroyed()) {
          return;
        }
        if (!res || typeof res !== 'object') return;
        const raw = res as {
          username?: unknown;
          password?: unknown;
          host?: unknown;
          origin?: unknown;
          url?: unknown;
          trigger?: unknown;
        };
        const password = typeof raw.password === 'string' ? raw.password : '';
        if (!password || password.length > 4096) return;
        const host = typeof raw.host === 'string' ? raw.host.trim().toLowerCase() : '';
        const origin = typeof raw.origin === 'string' ? raw.origin.trim().toLowerCase() : '';
        const url = typeof raw.url === 'string' ? raw.url : docUrl;
        if (!host || !/^https?:\/\//.test(origin)) return;
        if (expectedHost && host !== expectedHost) return;
        if (this.isPasswordHostIgnored(host)) return;

        const username = typeof raw.username === 'string' ? raw.username.trim().slice(0, 512) : '';
        const trigger: PendingPasswordCapture['trigger'] =
          raw.trigger === 'submit' ||
          raw.trigger === 'enter' ||
          raw.trigger === 'click' ||
          raw.trigger === 'pagehide'
            ? raw.trigger
            : 'submit';

        const navigatedAlready = tab.navigationEpoch !== armedEpoch;
        tab.pendingPasswordCapture = {
          host,
          origin,
          url,
          username,
          password,
          trigger,
          capturedAt: Date.now(),
          navigatedSinceCapture: navigatedAlready
        };

        if (tab.pendingPasswordTimer) {
          clearTimeout(tab.pendingPasswordTimer);
          tab.pendingPasswordTimer = undefined;
        }

        // Fast localhost redirect may have already completed before the IPC promise resolved
        if (navigatedAlready && !tab.info.isLoading) {
          void this.detectPasswordForm(wc, tab);
          return;
        }

        // Fallback check for SPA logins that unmount the password form without a full navigation
        tab.pendingPasswordTimer = setTimeout(() => {
          tab.pendingPasswordTimer = undefined;
          if (
            wc.isDestroyed() ||
            this.isClosing ||
            this.win.isDestroyed() ||
            !tab.pendingPasswordCapture ||
            tab.info.isLoading
          ) {
            return;
          }
          void this.detectPasswordForm(wc, tab);
        }, 900);
      })
      .catch(() => {
        if (tab.passwordWatcherUrl === docUrl) {
          tab.passwordWatcherUrl = undefined;
        }
      });
  }

  private evaluatePendingPasswordCapture(
    wc: WebContents,
    tab: RuntimeTab,
    hasForm: boolean,
    currentUrl: string
  ): void {
    const capture = tab.pendingPasswordCapture;
    if (!capture) return;

    const ageMs = Date.now() - capture.capturedAt;
    if (ageMs > 20_000 || tab.info.loadError || currentUrl.startsWith('chrome-error://')) {
      this.clearTabPasswordCaptureState(tab);
      if (hasForm && !this.isPrivateWindow) {
        this.armPasswordSubmitWatcher(wc, tab, currentUrl);
      }
      return;
    }

    if (!hasForm) {
      const currentHost = this.extractHost(currentUrl);
      // Avoid false prompts if user typed a password without submitting and navigated cross-host
      if (capture.trigger === 'pagehide' && currentHost !== capture.host) {
        this.clearTabPasswordCaptureState(tab);
        return;
      }
      this.clearTabPasswordCaptureState(tab);
      this.presentPasswordSavePrompt(capture, tab);
      return;
    }

    // Password form is still present:
    // If a full page navigation completed (e.g. code-server POST /login rejected wrong password),
    // discard immediately and re-arm watcher for the next attempt.
    if (capture.navigatedSinceCapture) {
      this.clearTabPasswordCaptureState(tab);
      if (!this.isPrivateWindow && !this.isPasswordHostIgnored(capture.host)) {
        this.armPasswordSubmitWatcher(wc, tab, currentUrl);
      }
      return;
    }

    // Same-document SPA still showing the login form: keep alive briefly for slow XHR logins,
    // while re-arming the watcher so a quick wrong-password retry replaces the capture.
    if (ageMs >= 3000) {
      this.clearTabPasswordCaptureState(tab);
      if (!this.isPrivateWindow && !this.isPasswordHostIgnored(capture.host)) {
        this.armPasswordSubmitWatcher(wc, tab, currentUrl);
      }
      return;
    }

    if (!this.isPrivateWindow && !this.isPasswordHostIgnored(capture.host)) {
      this.armPasswordSubmitWatcher(wc, tab, currentUrl);
    }
    if (!tab.pendingPasswordTimer) {
      tab.pendingPasswordTimer = setTimeout(() => {
        tab.pendingPasswordTimer = undefined;
        if (
          wc.isDestroyed() ||
          this.isClosing ||
          this.win.isDestroyed() ||
          !tab.pendingPasswordCapture ||
          tab.info.isLoading
        ) {
          return;
        }
        void this.detectPasswordForm(wc, tab);
      }, 1500);
    }
  }

  private presentPasswordSavePrompt(capture: PendingPasswordCapture, tab: RuntimeTab): void {
    if (this.isPrivateWindow || this.win.isDestroyed() || this.isClosing) return;
    if (!this.tabs.has(tab.info.id)) return;
    if (!this.passwordStore.isAvailable()) return;
    if (this.isPasswordHostIgnored(capture.host)) return;

    // Only present if this tab is currently visible in the active Space
    const rt = this.getSpaceRuntime(this.activeSpaceId);
    const isVisibleTab =
      tab.info.spaceId === this.activeSpaceId &&
      (rt.activeTabId === tab.info.id || rt.splitRightTabId === tab.info.id);
    if (!isVisibleTab) return;

    // Never clobber an active modal, Command Bar, or security prompt
    if (this.overlay !== null) return;

    // Check unlocked vault in-memory (never unlocks macOS Keychain silently!)
    const existing = this.passwordStore.findExactMatch(capture.host, capture.username);
    if (existing && existing.password === capture.password) {
      return;
    }

    const requestId = `pwsave-${crypto.randomUUID().slice(0, 10)}`;
    this.pendingPasswordSave = {
      requestId,
      host: capture.host,
      origin: capture.origin,
      username: capture.username,
      password: capture.password,
      isUpdate: Boolean(existing),
      existingId: existing?.id
    };

    this.setOverlay({
      type: 'password-save-prompt',
      requestId,
      host: capture.host,
      origin: capture.origin,
      username: capture.username,
      passwordLength: capture.password.length,
      isUpdate: Boolean(existing),
      existingId: existing?.id
    });
  }

  async respondPasswordSavePrompt(
    requestId: string,
    payload: { action: 'save' | 'not-now' | 'never'; username?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const pending = this.pendingPasswordSave;
    if (!pending || pending.requestId !== requestId) {
      if (this.overlay?.type === 'password-save-prompt' && this.overlay.requestId === requestId) {
        this.setOverlay(null);
      }
      return { ok: false, error: 'Prompt has expired.' };
    }

    if (payload.action === 'not-now') {
      this.pendingPasswordSave = null;
      if (this.overlay?.type === 'password-save-prompt' && this.overlay.requestId === requestId) {
        this.setOverlay(null);
      }
      return { ok: true };
    }

    if (payload.action === 'never') {
      const host = pending.host.trim().toLowerCase();
      this.pendingPasswordSave = null;
      if (host) {
        this.configStore.update((draft) => {
          const list = Array.isArray(draft.ignoredPasswordHosts) ? draft.ignoredPasswordHosts : [];
          if (!list.includes(host)) {
            draft.ignoredPasswordHosts = [...list, host].sort();
          }
        });
      }
      if (this.overlay?.type === 'password-save-prompt' && this.overlay.requestId === requestId) {
        this.setOverlay(null);
      }
      this.refreshAutofillPopoversForOpenTabs();
      this.services.scheduleBroadcastAll();
      return { ok: true };
    }

    // action === 'save'
    const finalUsername =
      typeof payload.username === 'string' ? payload.username.trim().slice(0, 512) : pending.username;
    const keepExistingId =
      pending.existingId && finalUsername.toLowerCase() === pending.username.toLowerCase()
        ? pending.existingId
        : undefined;

    try {
      await this.passwordStore.upsert({
        id: keepExistingId,
        urlOrHost: pending.origin,
        username: finalUsername,
        password: pending.password
      });
      if (this.pendingPasswordSave?.requestId === requestId) {
        this.pendingPasswordSave = null;
      }
      if (this.overlay?.type === 'password-save-prompt' && this.overlay.requestId === requestId) {
        this.setOverlay(null);
      }
      this.refreshAutofillPopoversForOpenTabs();
      this.services.scheduleBroadcastAll();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to save password' };
    }
  }

  removeIgnoredPasswordHost(host: string): void {
    const clean = host.trim().toLowerCase();
    if (!clean) return;
    let changed = false;
    this.configStore.update((draft) => {
      const list = Array.isArray(draft.ignoredPasswordHosts) ? draft.ignoredPasswordHosts : [];
      const next = list.filter((h) => h !== clean);
      if (next.length !== list.length) {
        draft.ignoredPasswordHosts = next;
        changed = true;
      }
    });
    if (changed) {
      for (const tab of this.tabs.values()) {
        const wc = tab.view?.webContents;
        if (!wc || wc.isDestroyed()) continue;
        if (this.extractHost(wc.getURL() || tab.info.url) === clean) {
          void this.detectPasswordForm(wc, tab);
        }
      }
      this.services.scheduleBroadcastAll();
    }
  }

  private hideAutofillPopoverForTab(wc: WebContents, tab: RuntimeTab): void {
    tab.autofillPopoverKey = undefined;
    if (wc.isDestroyed()) return;
    void wc
      .executeJavaScriptInIsolatedWorld(
        PASSWORD_ISOLATED_WORLD_ID,
        [{ code: HIDE_AUTOFILL_POPOVER_SCRIPT }],
        false
      )
      .catch(() => {});
  }

  private refreshAutofillPopoversForOpenTabs(): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    for (const tab of this.tabs.values()) {
      const wc = tab.view?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      if (!tab.info.hasPasswordForm && !tab.autofillPopoverKey) continue;
      const currentUrl = wc.getURL() || tab.info.url;
      if (tab.info.hasPasswordForm) {
        this.syncAutofillPopoverForTab(wc, tab, currentUrl);
      } else {
        this.hideAutofillPopoverForTab(wc, tab);
      }
    }
  }

  private syncAutofillPopoverForTab(
    wc: WebContents,
    tab: RuntimeTab,
    docUrl: string,
    opts?: { autoOpen?: boolean; force?: boolean }
  ): void {
    if (wc.isDestroyed() || this.isClosing || this.win.isDestroyed()) return;
    const host = this.extractHost(docUrl);
    if (!host || !this.passwordStore.isAvailable()) {
      if (tab.autofillPopoverKey) this.hideAutofillPopoverForTab(wc, tab);
      return;
    }

    const vaultLocked = this.passwordStore.isLocked();
    const matches = vaultLocked ? [] : this.passwordStore.findForPageUrl(docUrl);
    const showLockedPrompt = vaultLocked && this.passwordStore.hasVaultFile();

    if (!showLockedPrompt && matches.length === 0) {
      if (tab.autofillPopoverKey) this.hideAutofillPopoverForTab(wc, tab);
      return;
    }

    const theme = this.getResolvedTheme();
    const touchIdAvailable = showLockedPrompt ? this.passwordStore.isTouchIdAvailable() : false;
    const itemsKey = showLockedPrompt
      ? `locked:${touchIdAvailable ? '1' : '0'}`
      : matches.map((m) => `${m.id}:${m.username}`).join('|');
    const popoverKey = `${docUrl}\0${theme}\0${itemsKey}`;
    if (!opts?.force && !opts?.autoOpen && tab.autofillPopoverKey === popoverKey) {
      return;
    }

    tab.autofillPopoverKey = popoverKey;
    const armedEpoch = tab.navigationEpoch;
    const code = buildAutofillPopoverScript({
      host,
      theme,
      locked: showLockedPrompt,
      touchIdAvailable,
      items: matches.map((m) => ({ id: m.id, username: m.username })),
      autoOpen: Boolean(opts?.autoOpen)
    });

    void wc
      .executeJavaScriptInIsolatedWorld(PASSWORD_ISOLATED_WORLD_ID, [{ code }], false)
      .then(async (res: unknown) => {
        if (tab.autofillPopoverKey === popoverKey) {
          tab.autofillPopoverKey = undefined;
        }
        if (
          wc.isDestroyed() ||
          this.isClosing ||
          this.win.isDestroyed() ||
          tab.navigationEpoch !== armedEpoch
        ) {
          return;
        }
        if (!res || typeof res !== 'object') return;
        const choice = res as { action?: unknown; id?: unknown };
        const freshUrl = wc.getURL() || docUrl;

        if (choice.action === 'autofill' && typeof choice.id === 'string' && choice.id) {
          await this.autofillPasswordById(choice.id, { wc, url: freshUrl });
          if (!wc.isDestroyed() && !this.isClosing && !this.win.isDestroyed()) {
            // Re-arm silently so if the user later clears the input, the popover reappears on focus
            this.syncAutofillPopoverForTab(wc, tab, freshUrl, { force: true });
          }
          return;
        }

        if (choice.action === 'unlock') {
          const unlockRes = await this.passwordStore.ensureUnlocked();
          this.services.scheduleBroadcastAll();
          if (wc.isDestroyed() || this.isClosing || this.win.isDestroyed()) return;
          if (!unlockRes.ok) {
            if (unlockRes.cancelled) {
              this.syncAutofillPopoverForTab(wc, tab, freshUrl, { force: true });
            } else {
              this.setOverlay({ type: 'settings', initialTab: 'passwords' });
            }
            return;
          }
          const latestUrl = wc.getURL() || freshUrl;
          const unlockedMatches = this.passwordStore.findForPageUrl(latestUrl);
          if (unlockedMatches.length === 1) {
            await this.autofillPasswordById(unlockedMatches[0].id, { wc, url: latestUrl });
            if (!wc.isDestroyed() && !this.isClosing && !this.win.isDestroyed()) {
              this.syncAutofillPopoverForTab(wc, tab, latestUrl, { force: true });
            }
          } else if (unlockedMatches.length > 1) {
            this.syncAutofillPopoverForTab(wc, tab, latestUrl, { autoOpen: true, force: true });
          } else {
            this.hideAutofillPopoverForTab(wc, tab);
          }
        }
      })
      .catch(() => {
        if (tab.autofillPopoverKey === popoverKey) {
          tab.autofillPopoverKey = undefined;
        }
      });
  }

  async unlockPasswordVault(): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
    const res = await this.passwordStore.ensureUnlocked();
    if (res.ok) this.refreshAutofillPopoversForOpenTabs();
    this.services.scheduleBroadcastAll();
    return res;
  }

  lockPasswordVault(): void {
    this.passwordStore.lock();
    this.passwordStore.isTouchIdAvailable(true);
    this.refreshAutofillPopoversForOpenTabs();
    this.services.scheduleBroadcastAll();
  }

  async savePassword(input: SavePasswordInput): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.passwordStore.upsert(input);
      if (this.overlay?.type === 'password-editor') {
        this.dismissOverlay();
      }
      this.refreshAutofillPopoversForOpenTabs();
      this.services.scheduleBroadcastAll();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to save password' };
    }
  }

  async deletePassword(id: string): Promise<void> {
    if (await this.passwordStore.delete(id)) {
      this.refreshAutofillPopoversForOpenTabs();
      this.services.scheduleBroadcastAll();
    }
  }

  async revealPassword(
    id: string
  ): Promise<{ username: string; password: string; note?: string } | null> {
    const unlockRes = await this.passwordStore.ensureUnlocked();
    if (!unlockRes.ok) return null;
    const entry = this.passwordStore.getEntry(id);
    if (!entry) return null;
    return { username: entry.username, password: entry.password, note: entry.note };
  }

  async copyPasswordToClipboard(id: string): Promise<boolean> {
    const unlockRes = await this.passwordStore.ensureUnlocked();
    if (!unlockRes.ok) return false;
    const entry = this.passwordStore.getEntry(id);
    if (!entry) return false;

    const secret = entry.password;
    // Write password atomically with macOS Concealed/Transient markers so clipboard managers skip it
    if (process.platform === 'darwin') {
      try {
        await clipboard.write([
          new ClipboardItem({
            'text/plain': secret,
            'electron application/osclipboard;format="org.nspasteboard.ConcealedType"': new Blob([]),
            'electron application/osclipboard;format="org.nspasteboard.TransientType"': new Blob([])
          })
        ]);
        if ((await clipboard.readText()) !== secret) {
          await clipboard.writeText(secret);
        }
      } catch {
        await clipboard.writeText(secret);
      }
    } else {
      await clipboard.writeText(secret);
    }

    if (this.clipboardClearTimer) {
      clearTimeout(this.clipboardClearTimer);
    }
    this.lastCopiedSecret = secret;
    this.clipboardClearTimer = setTimeout(() => {
      this.clipboardClearTimer = null;
      void clipboard
        .readText()
        .then((cur) => {
          if (this.lastCopiedSecret === secret && cur === secret) {
            clipboard.clear();
          }
        })
        .catch(() => {})
        .finally(() => {
          if (this.lastCopiedSecret === secret) {
            this.lastCopiedSecret = null;
          }
        });
    }, 30_000);
    return true;
  }

  async autofillPasswordById(
    id: string,
    explicitTarget?: { wc: WebContents; url: string }
  ): Promise<boolean> {
    const unlockRes = await this.passwordStore.ensureUnlocked();
    if (!unlockRes.ok) return false;
    const entry = this.passwordStore.getEntry(id);
    const target = explicitTarget ?? this.getActivePageTarget();
    if (!entry || !target || target.wc.isDestroyed()) return false;
    // Strict exact host[:port] match + block HTTPS -> HTTP credential downgrade
    if (!isCredentialCompatibleWithPage(entry, target.url)) return false;

    try {
      const expectedHost = entry.host.toLowerCase();
      const requireHttps = entry.origin.toLowerCase().startsWith('https://');
      const code = buildAutofillLoginScript(entry.username, entry.password, expectedHost, requireHttps);
      const ok = Boolean(
        await target.wc.executeJavaScriptInIsolatedWorld(
          PASSWORD_ISOLATED_WORLD_ID,
          [{ code }],
          true
        )
      );
      return ok;
    } catch {
      return false;
    }
  }

  async capturePageLoginAndOpenEditor(): Promise<void> {
    const target = this.getActivePageTarget();
    let captured: { username: string; password: string } | null = null;
    if (target) {
      try {
        const res = (await target.wc.executeJavaScriptInIsolatedWorld(
          PASSWORD_ISOLATED_WORLD_ID,
          [{ code: READ_LOGIN_FORM_SCRIPT }],
          true
        )) as { username?: unknown; password?: unknown } | null;
        if (res && typeof res === 'object') {
          captured = {
            username: typeof res.username === 'string' ? res.username : '',
            password: typeof res.password === 'string' ? res.password : ''
          };
        }
      } catch {
        // ignore capture error and open editor with host prefilled
      }
    }

    this.setOverlay({
      type: 'password-editor',
      initialUrl: target?.url ?? '',
      initialUsername: captured?.username ?? '',
      initialPassword: captured?.password ?? ''
    });
  }

  async triggerSmartAutofill(): Promise<void> {
    const target = this.getActivePageTarget();
    if (!target) return;
    if (this.passwordStore.isLocked()) {
      const res = await this.passwordStore.ensureUnlocked();
      this.scheduleBroadcast();
      if (!res.ok) {
        if (!res.cancelled) {
          this.setOverlay({ type: 'settings', initialTab: 'passwords' });
        }
        return;
      }
      this.refreshAutofillPopoversForOpenTabs();
    }
    const matches = this.passwordStore.findForPageUrl(target.url);
    if (matches.length === 1) {
      await this.autofillPasswordById(matches[0].id);
      return;
    }
    await this.showPasswordMenuForActivePage();
  }

  async showPasswordMenuForActivePage(): Promise<void> {
    if (this.passwordStore.isLocked()) {
      await this.passwordStore.ensureUnlocked();
      if (this.win.isDestroyed() || this.isClosing) return;
      this.scheduleBroadcast();
    }
    const target = this.getActivePageTarget();
    const matches = target ? this.passwordStore.findForPageUrl(target.url) : [];
    const template: MenuItemConstructorOptions[] = [];

    if (matches.length > 0) {
      template.push(
        { label: `Saved Logins for ${target!.host}`, enabled: false },
        ...matches.map((item) => ({
          label: `Autofill: ${item.username || '(Password only)'}`,
          click: () => void this.autofillPasswordById(item.id)
        })),
        { type: 'separator' }
      );
    }

    if (target) {
      template.push(
        {
          label: 'Save Login from This Page…',
          click: () => void this.capturePageLoginAndOpenEditor()
        },
        {
          label: `Add Login for ${target.host}…`,
          click: () =>
            this.setOverlay({
              type: 'password-editor',
              initialUrl: target.url
            })
        },
        { type: 'separator' }
      );
    }

    template.push({
      label: 'Manage Local Passwords…',
      click: () => this.setOverlay({ type: 'settings', initialTab: 'passwords' })
    });

    this.popupMenu(Menu.buildFromTemplate(template));
  }

  // ---------------------------------------------------------------------------
  // Built-in Ad & Tracker Blocker
  // ---------------------------------------------------------------------------

  recordBlockedRequest(webContentsId: number): boolean {
    const tabId = this.webContentsToTabId.get(webContentsId);
    if (tabId) {
      const tab = this.tabs.get(tabId);
      if (tab) {
        tab.info.blockedCount = (tab.info.blockedCount ?? 0) + 1;
        this.scheduleBroadcast();
      }
      return true;
    }
    if (this.glance && this.glance.webContentsId === webContentsId) {
      this.glance.blockedCount += 1;
      this.scheduleBroadcast();
      return true;
    }
    return false;
  }

  private buildAdBlockerMenuItems(
    url: string,
    blockedCount?: number,
    reloadTarget?: () => void
  ): MenuItemConstructorOptions[] {
    const host = normalizeBlockerHost(url);
    if (!host || isInternalOrLocalHostname(host)) return [];

    const cfg = this.adBlocker.getConfig();
    if (!cfg.enabled) {
      return [
        {
          label: 'Built-in Ad Blocker is Off — Turn On',
          click: () => void this.setAdBlockerConfig({ enabled: true }, reloadTarget)
        }
      ];
    }

    const disabledOnHost = this.adBlocker.isHostDisabled(host);
    const countSuffix =
      !disabledOnHost && blockedCount && blockedCount > 0 ? ` (${blockedCount} blocked)` : '';

    return [
      {
        label: disabledOnHost
          ? `Turn On Blocker for ${host}`
          : `Turn Off Blocker for ${host}${countSuffix}`,
        click: () => void this.toggleAdBlockerForHost(host, reloadTarget)
      }
    ];
  }

  async refreshAdBlockerCosmetics(enabled: boolean): Promise<void> {
    for (const tab of this.tabs.values()) {
      if (!tab.view || tab.info.isSleeping || tab.view.webContents.isDestroyed()) continue;
      if (!enabled) {
        tab.info.blockedCount = 0;
        await this.adBlocker.clearCosmetics(tab.view.webContents);
      } else {
        await this.adBlocker.applyCosmetics(
          tab.view.webContents,
          tab.view.webContents.getURL() || tab.info.url
        );
      }
    }
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      if (!enabled) {
        this.glance.blockedCount = 0;
        await this.adBlocker.clearCosmetics(this.glance.view.webContents);
      } else {
        await this.adBlocker.applyCosmetics(
          this.glance.view.webContents,
          this.glance.view.webContents.getURL() || this.glance.url
        );
      }
    }
  }

  async handleAdBlockerHostToggled(host: string, enabledForHost: boolean): Promise<boolean> {
    let reloaded = false;
    for (const tab of this.tabs.values()) {
      if (!tab.view || tab.info.isSleeping || tab.view.webContents.isDestroyed()) continue;
      const tabUrl = tab.view.webContents.getURL() || tab.info.url;
      if (normalizeBlockerHost(tabUrl) === host) {
        if (!enabledForHost) {
          tab.info.blockedCount = 0;
          await this.adBlocker.clearCosmetics(tab.view.webContents);
        }
        tab.view.webContents.reload();
        reloaded = true;
      }
    }
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      const gUrl = this.glance.view.webContents.getURL() || this.glance.url;
      if (normalizeBlockerHost(gUrl) === host) {
        if (!enabledForHost) {
          this.glance.blockedCount = 0;
          await this.adBlocker.clearCosmetics(this.glance.view.webContents);
        }
        this.glanceReload(false);
        reloaded = true;
      }
    }
    return reloaded;
  }

  async setAdBlockerConfig(
    patch: Partial<AdBlockerConfig>,
    reloadTarget?: () => void
  ): Promise<void> {
    const updated = this.adBlocker.updateConfig(patch);
    await this.services.refreshAdBlockerAll(updated.enabled);
    reloadTarget?.();
    this.services.scheduleBroadcastAll();
  }

  async toggleAdBlockerForHost(urlOrHost: string, reloadTarget?: () => void): Promise<void> {
    // Never persist visited hostnames from a Private browsing window to config.json
    if (this.isPrivateWindow) return;
    const res = this.adBlocker.toggleHost(urlOrHost);
    if (!res) return;

    const reloaded = await this.services.handleAdBlockerHostToggledAll(res.host, res.enabledForHost);
    if (!reloaded && reloadTarget) {
      reloadTarget();
    }
  }

  showAdBlockerMenuForActivePage(): void {
    const cfg = this.adBlocker.getConfig();
    const status = this.adBlocker.getStatus();
    const target = this.getActivePageTarget();
    const host = target ? normalizeBlockerHost(target.url) : null;
    const isInternal = host ? isInternalOrLocalHostname(host) : false;
    const blockedCount = this.glance
      ? this.glance.blockedCount
      : (this.getFocusedTab()?.info.blockedCount ?? 0);

    const reloadActive = (): void => {
      if (this.glance && !this.glance.view.webContents.isDestroyed()) {
        this.glanceReload(false);
      } else {
        const focused = this.getFocusedTab();
        if (focused && !focused.info.isSleeping) this.reloadTab(focused.info.id);
      }
    };

    const template: MenuItemConstructorOptions[] = [];

    if (!cfg.enabled) {
      template.push(
        { label: 'Built-in Ad Blocker: Off (Extension Mode)', enabled: false },
        { type: 'separator' },
        {
          label: 'Turn On Built-in Ad & Tracker Blocker',
          click: () => void this.setAdBlockerConfig({ enabled: true }, reloadActive)
        }
      );
    } else {
      const disabledOnHost = host ? this.adBlocker.isHostDisabled(host) : false;
      const statusLabel = !host
        ? `Built-in Blocker: ${status.updating ? 'Updating lists…' : 'Active'}`
        : isInternal
          ? `Bypassed automatically for local/internal host (${host})`
          : disabledOnHost
            ? `Blocker Paused on ${host}`
            : `Blocking on ${host} • ${blockedCount} blocked`;

      template.push({ label: statusLabel, enabled: false }, { type: 'separator' });

      if (host && !isInternal && !this.isPrivateWindow) {
        template.push({
          label: disabledOnHost ? `Turn On Blocker for ${host}` : `Turn Off Blocker for ${host}`,
          click: () => void this.toggleAdBlockerForHost(host, reloadActive)
        });
      }

      template.push(
        {
          label: 'Turn Off Built-in Blocker Globally (Use Chrome Extension)',
          click: () => void this.setAdBlockerConfig({ enabled: false }, reloadActive)
        },
        { type: 'separator' },
        {
          label: status.updating ? 'Updating Filter Lists…' : 'Update Filter Lists Now',
          enabled: !status.updating,
          click: () => void this.adBlocker.updateFilterLists(true)
        }
      );
    }

    template.push(
      { type: 'separator' },
      {
        label: 'Ad Blocker Settings…',
        click: () => this.setOverlay({ type: 'settings', initialTab: 'privacy' })
      }
    );

    this.popupMenu(Menu.buildFromTemplate(template));
  }

  // ---------------------------------------------------------------------------
  // Per-Site & Global Prevent Automatic New Tabs & Popups
  // ---------------------------------------------------------------------------

  private isBlockNewTabsEnabledForHost(host: string): boolean {
    if (!host) return false;
    if (this.isPrivateWindow && this.privateBlockNewTabsOverrides.has(host)) {
      return this.privateBlockNewTabsOverrides.get(host) ?? false;
    }
    const cfg = this.configStore.get();
    return cfg.blockNewTabsGlobal
      ? !cfg.blockNewTabsAllowedHosts.includes(host)
      : cfg.blockNewTabsHosts.includes(host);
  }

  private isBlockNewTabsEnabledForUrl(url: string): boolean {
    const host = normalizeSiteHost(url);
    return host ? this.isBlockNewTabsEnabledForHost(host) : false;
  }

  private getEffectiveBlockNewTabsHosts(): string[] {
    const cfg = this.configStore.get();
    if (
      !this.isPrivateWindow ||
      cfg.blockNewTabsGlobal ||
      this.privateBlockNewTabsOverrides.size === 0
    ) {
      return cfg.blockNewTabsHosts;
    }
    const set = new Set<string>(cfg.blockNewTabsHosts);
    for (const [host, enabled] of this.privateBlockNewTabsOverrides) {
      if (enabled) set.add(host);
      else set.delete(host);
    }
    return Array.from(set).sort();
  }

  private getEffectiveBlockNewTabsAllowedHosts(): string[] {
    const cfg = this.configStore.get();
    if (
      !this.isPrivateWindow ||
      !cfg.blockNewTabsGlobal ||
      this.privateBlockNewTabsOverrides.size === 0
    ) {
      return cfg.blockNewTabsAllowedHosts;
    }
    const set = new Set<string>(cfg.blockNewTabsAllowedHosts);
    for (const [host, enabled] of this.privateBlockNewTabsOverrides) {
      if (!enabled) set.add(host);
      else set.delete(host);
    }
    return Array.from(set).sort();
  }

  private resetBlockedPopupsCountForHost(host: string | null): void {
    for (const tab of this.tabs.values()) {
      if ((tab.info.blockedPopupsCount ?? 0) === 0) continue;
      if (host === null || normalizeSiteHost(tab.info.url) === host) {
        tab.info.blockedPopupsCount = 0;
      }
    }
    if (
      this.glance &&
      this.glance.blockedPopupsCount > 0 &&
      (host === null || normalizeSiteHost(this.glance.url) === host)
    ) {
      this.glance.blockedPopupsCount = 0;
    }
  }

  private resetInactiveBlockedPopupsCounts(): void {
    for (const tab of this.tabs.values()) {
      if ((tab.info.blockedPopupsCount ?? 0) > 0 && !this.isBlockNewTabsEnabledForUrl(tab.info.url)) {
        tab.info.blockedPopupsCount = 0;
      }
    }
    if (
      this.glance &&
      this.glance.blockedPopupsCount > 0 &&
      !this.isBlockNewTabsEnabledForUrl(this.glance.url)
    ) {
      this.glance.blockedPopupsCount = 0;
    }
  }

  toggleBlockNewTabsForHost(urlOrHost: string): void {
    const host = normalizeSiteHost(urlOrHost);
    if (!host) return;

    if (this.isPrivateWindow) {
      // Private windows keep new-tab blocking rules strictly in memory — never touch config.json
      const next = !this.isBlockNewTabsEnabledForHost(host);
      this.privateBlockNewTabsOverrides.set(host, next);
      if (!next) {
        this.resetBlockedPopupsCountForHost(host);
      }
      this.scheduleBroadcast();
      return;
    }

    let enabledNow = false;
    this.configStore.update((draft) => {
      if (draft.blockNewTabsGlobal) {
        // When blocking globally, per-site toggle manages the allowlist exception set
        const allowed = new Set(draft.blockNewTabsAllowedHosts);
        if (allowed.has(host)) {
          allowed.delete(host);
          enabledNow = true;
        } else {
          allowed.add(host);
          enabledNow = false;
        }
        draft.blockNewTabsAllowedHosts = Array.from(allowed).sort();
      } else {
        const blocked = new Set(draft.blockNewTabsHosts);
        if (blocked.has(host)) {
          blocked.delete(host);
          enabledNow = false;
        } else {
          blocked.add(host);
          enabledNow = true;
        }
        draft.blockNewTabsHosts = Array.from(blocked).sort();
      }
    });

    if (!enabledNow) {
      this.resetBlockedPopupsCountForHost(host);
    }
    this.services.scheduleBroadcastAll();
  }

  removeBlockNewTabsHost(hostOrUrl: string, list: 'blocked' | 'allowed' = 'blocked'): void {
    const host = normalizeSiteHost(hostOrUrl);
    if (!host) return;
    this.privateBlockNewTabsOverrides.delete(host);

    const cfg = this.configStore.get();
    if (list === 'allowed') {
      if (cfg.blockNewTabsAllowedHosts.includes(host)) {
        this.configStore.update((draft) => {
          draft.blockNewTabsAllowedHosts = draft.blockNewTabsAllowedHosts.filter((h) => h !== host);
        });
      }
    } else {
      if (cfg.blockNewTabsHosts.includes(host)) {
        this.configStore.update((draft) => {
          draft.blockNewTabsHosts = draft.blockNewTabsHosts.filter((h) => h !== host);
        });
      }
      if (!this.isBlockNewTabsEnabledForHost(host)) {
        this.resetBlockedPopupsCountForHost(host);
      }
    }
    this.services.scheduleBroadcastAll();
  }

  clearBlockNewTabsHosts(list: 'blocked' | 'allowed' = 'blocked'): void {
    const cfg = this.configStore.get();
    if (list === 'allowed') {
      for (const [h, enabled] of this.privateBlockNewTabsOverrides) {
        if (!enabled) this.privateBlockNewTabsOverrides.delete(h);
      }
      if (cfg.blockNewTabsAllowedHosts.length > 0) {
        this.configStore.update((draft) => {
          draft.blockNewTabsAllowedHosts = [];
        });
      }
    } else {
      for (const [h, enabled] of this.privateBlockNewTabsOverrides) {
        if (enabled) this.privateBlockNewTabsOverrides.delete(h);
      }
      if (cfg.blockNewTabsHosts.length > 0) {
        this.configStore.update((draft) => {
          draft.blockNewTabsHosts = [];
        });
      }
      this.resetInactiveBlockedPopupsCounts();
    }
    this.services.scheduleBroadcastAll();
  }

  private buildBlockNewTabsMenuItems(
    url: string,
    blockedPopupsCount?: number
  ): MenuItemConstructorOptions[] {
    const host = normalizeSiteHost(url);
    if (!host) return [];
    const active = this.isBlockNewTabsEnabledForHost(host);
    const countSuffix =
      active && blockedPopupsCount && blockedPopupsCount > 0
        ? ` (${blockedPopupsCount} blocked)`
        : '';
    return [
      {
        label: `Prevent Auto New Tabs for ${host}${countSuffix}`,
        type: 'checkbox',
        checked: active,
        click: () => this.toggleBlockNewTabsForHost(host)
      }
    ];
  }

  showBlockNewTabsMenuForActivePage(): void {
    const target = this.getActivePageTarget();
    const host = target ? normalizeSiteHost(target.url) : null;
    if (!host) return;

    const globalOn = this.configStore.get().blockNewTabsGlobal;
    const active = this.isBlockNewTabsEnabledForHost(host);
    const blockedCount = this.glance
      ? this.glance.blockedPopupsCount
      : (this.getFocusedTab()?.info.blockedPopupsCount ?? 0);

    const statusLabel = active
      ? globalOn
        ? `Blocking Auto New Tabs (All Sites) • ${blockedCount} blocked`
        : `Blocking Auto New Tabs on ${host} • ${blockedCount} blocked`
      : globalOn
        ? `Allowed Exception on ${host} (Global Block On)`
        : `Auto New Tabs Allowed on ${host}`;

    const template: MenuItemConstructorOptions[] = [
      {
        label: statusLabel,
        enabled: false
      },
      ...(active
        ? [
            {
              label: '⌘+Click or Right-Click still opens links in new tabs',
              enabled: false
            }
          ]
        : []),
      { type: 'separator' },
      {
        label: active
          ? `Allow Auto New Tabs for ${host}`
          : `Prevent Auto New Tabs for ${host}`,
        click: () => this.toggleBlockNewTabsForHost(host)
      },
      {
        label: globalOn
          ? 'Turn Off Blocking on All Sites'
          : 'Block Auto New Tabs on All Sites',
        click: () => this.updateSettings({ blockNewTabsGlobal: !globalOn })
      },
      { type: 'separator' },
      {
        label: 'Privacy & Security Settings…',
        click: () => this.setOverlay({ type: 'settings', initialTab: 'privacy' })
      }
    ];

    this.popupMenu(Menu.buildFromTemplate(template));
  }

  // ---------------------------------------------------------------------------
  // Snapshot & Broadcast
  // ---------------------------------------------------------------------------

  private getTabsForSpace(spaceId: string): RuntimeTab[] {
    return Array.from(this.tabs.values()).filter((t) => t.info.spaceId === spaceId);
  }

  private getOrderedSidebarSlots(spaceId: string): OrderedSidebarSlot[] {
    const space = this.findSpaceById(spaceId);
    const spaceTabs = this.getTabsForSpace(spaceId);
    const slots: OrderedSidebarSlot[] = [];
    const seenTabIds = new Set<string>();

    if (space) {
      for (const fav of space.favorites) {
        const rt = spaceTabs.find((t) => t.info.favoriteId === fav.id);
        if (rt) seenTabIds.add(rt.info.id);
        slots.push({
          tabId: rt?.info.id ?? null,
          isAwake: Boolean(rt && !rt.info.isSleeping)
        });
      }

      for (const item of space.pinned) {
        if (item.type === 'tab') {
          const rt = spaceTabs.find((t) => t.info.pinnedId === item.id);
          if (rt) seenTabIds.add(rt.info.id);
          slots.push({
            tabId: rt?.info.id ?? null,
            isAwake: Boolean(rt && !rt.info.isSleeping)
          });
        } else if (item.type === 'folder') {
          for (const child of item.children) {
            const rt = spaceTabs.find((t) => t.info.pinnedId === child.id);
            if (rt) seenTabIds.add(rt.info.id);
            slots.push({
              tabId: rt?.info.id ?? null,
              isAwake: Boolean(rt && !rt.info.isSleeping)
            });
          }
        }
      }
    }

    for (const tab of spaceTabs) {
      if (seenTabIds.has(tab.info.id)) continue;
      seenTabIds.add(tab.info.id);
      slots.push({
        tabId: tab.info.id,
        isAwake: !tab.info.isSleeping
      });
    }

    return slots;
  }

  /**
   * Restores keyboard focus to the currently active page (or shellView if no page is open)
   * so consecutive keyboard shortcuts like Cmd+W keep working without clicking.
   * Re-asserts on setImmediate to survive async AppKit firstResponder teardown after wc.close().
   */
  findExactWebContentsForFrame(frame: Electron.WebFrameMain): WebContents | null {
    const topFrame = frame.top || frame;
    if (this.glance && !this.glance.view.webContents.isDestroyed()) {
      if (this.glance.view.webContents.mainFrame === topFrame) {
        return this.glance.view.webContents;
      }
    }
    for (const tab of this.tabs.values()) {
      const wc = tab.view?.webContents;
      if (wc && !wc.isDestroyed() && wc.mainFrame === topFrame) {
        return wc;
      }
    }
    return null;
  }

  resolveWebContentsForFrame(frame?: Electron.WebFrameMain | null): WebContents | null {
    if (frame) {
      const exact = this.findExactWebContentsForFrame(frame);
      if (exact) return exact;
    }
    return this.getActivePageTarget()?.wc ?? this.getFocusedTab()?.view?.webContents ?? null;
  }

  private exitHtmlFullScreen(): void {
    const view = this.htmlFullScreenView;
    if (!view) return;
    this.htmlFullScreenView = null;
    const wc = view.webContents;
    if (!wc.isDestroyed()) {
      void wc
        .executeJavaScript(
          'if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); }',
          true
        )
        .catch(() => {});
    }
  }

  private focusActiveContent(): void {
    if (this.win.isDestroyed() || this.isClosing || this.overlay || this.glance) return;
    // Never steal focus from detached DevTools or an active OAuth/SSO child popup window
    const focusedWin = BaseWindow.getFocusedWindow();
    if (focusedWin && focusedWin !== this.win) return;

    const applyFocus = (): void => {
      if (this.win.isDestroyed() || this.isClosing || this.overlay || this.glance) return;
      const currentFocusedWin = BaseWindow.getFocusedWindow();
      if (currentFocusedWin && currentFocusedWin !== this.win) return;
      const focused = this.getFocusedTab();
      if (focused?.view && !focused.view.webContents.isDestroyed()) {
        focused.view.webContents.focus();
      } else if (!this.shellView.webContents.isDestroyed()) {
        this.shellView.webContents.focus();
      }
    };

    applyFocus();
    setImmediate(applyFocus);
  }

  getSnapshot(opts?: { includeExtensions?: boolean; includeTechStack?: boolean }): BrowserSnapshot {
    const activeSpace = this.getActiveSpace();
    const rt = this.getSpaceRuntime(activeSpace.id);
    const activePartition = this.getPartitionForSpace(activeSpace);
    const focused = this.getFocusedTab();
    const includeExtensions = opts?.includeExtensions ?? true;
    const includeTechStack = opts?.includeTechStack ?? true;

    const glanceInfo: GlanceInfo | null = this.glance
      ? {
          spaceId: this.glance.spaceId,
          url: this.glance.url,
          title: this.glance.title,
          favicon: this.glance.favicon,
          isLoading: this.glance.isLoading,
          canGoBack: this.glance.canGoBack,
          canGoForward: this.glance.canGoForward,
          isAudible: this.glance.isAudible,
          isMuted: this.glance.isMuted,
          blockedCount: this.glance.blockedCount,
          blockedPopupsCount: this.glance.blockedPopupsCount,
          bounds: this.layoutManager.getGlanceBounds(this.getLayoutState())
        }
      : null;

    // Strip internal sessionRestore from renderer snapshots to avoid cloning/sending unused state at 60Hz
    const rawCfg = this.configStore.get();
    const rendererConfig = rawCfg.sessionRestore
      ? { ...rawCfg, sessionRestore: undefined }
      : rawCfg;

    const savedPair = this.getValidSavedSplitPair(activeSpace.id);
    return {
      windowId: this.id,
      isPrivateWindow: this.isPrivateWindow,
      windowCount: this.services.getWindowCount(),
      defaultDownloadsDir: this.services.defaultDownloadsDir,
      config: rendererConfig,
      resolvedTheme: this.getResolvedTheme(),
      windowOuterCornerRadius: this.windowOuterCornerRadius,
      activeSpaceId: activeSpace.id,
      tabs: Array.from(this.tabs.values()).map((t) => ({ ...t.info })),
      activeTabId: rt.activeTabId,
      splitRightTabId: rt.splitRightTabId,
      savedSplitPair: savedPair
        ? { leftTabId: savedPair.leftTabId, rightTabId: savedPair.rightTabId }
        : null,
      focusedPane: rt.focusedPane,
      splitRatio: rt.splitRatio,
      sidebarCollapsed: this.sidebarCollapsed && !this.sidebarPeeking,
      sidebarPeeking: this.sidebarCollapsed && this.sidebarPeeking,
      sidebarWidth: this.sidebarWidth,
      draggingResize: this.draggingResize,
      overlay: this.overlay,
      glance: glanceInfo,
      downloads: this.downloadManager.list(this.isPrivateWindow ? this.id : null),
      extensions:
        this.isPrivateWindow || !includeExtensions
          ? []
          : this.extensionManager.listExtensions(activePartition),
      activePartition,
      activeWebContentsId: focused?.info.webContentsId ?? null,
      configPath: VELVY_CONFIG_PATH,
      extensionsDir: VELVY_EXTENSIONS_DIR,
      versions: {
        app: resolveVelvyVersion(),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        v8: process.versions.v8
      },
      techStack: includeTechStack ? this.techStack.map((item) => ({ ...item })) : [],
      techStackCheckedAt: this.techStackCheckedAt,
      canReopenClosedTab: (this.closedTabsBySpace.get(activeSpace.id)?.length ?? 0) > 0,
      isDefaultBrowser: this.services.getCachedIsDefaultBrowser(),
      savedPasswords: this.passwordStore.listSummaries(),
      passwordVaultAvailable: this.passwordStore.isAvailable(),
      passwordVaultLocked: this.passwordStore.isLocked(),
      passwordVaultTouchIdAvailable: this.passwordStore.isTouchIdAvailable(),
      adBlockerStatus: this.adBlocker.getStatus(),
      blockNewTabsHosts: this.getEffectiveBlockNewTabsHosts(),
      blockNewTabsAllowedHosts: this.getEffectiveBlockNewTabsAllowedHosts(),
      sessionSitePermissions: this.isPrivateWindow
        ? this.certManager.getEffectiveSitePermissionsForPrivateWindow()
        : undefined,
      secureDnsApplyError: this.services.getSecureDnsApplyError(),
      appUpdate: this.services.appUpdater.getState()
    };
  }

  scheduleExternalBroadcast(): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.broadcastSnapshot();
    }, 16);
  }

  private scheduleBroadcast(): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.broadcastSnapshot();
    }, 16);
  }

  private broadcastSnapshot(): void {
    if (this.isClosing || this.win.isDestroyed()) return;
    // Cancel any queued coalesced broadcast so immediate broadcasts never fire twice
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }

    const overlayHasContent = Boolean(
      this.overlay ||
        this.draggingResize ||
        this.glance ||
        (this.sidebarCollapsed && (this.sidebarPeeking || this.sidebarPeekClosing))
    );
    const resolvedTheme = this.getResolvedTheme();
    const themeChanged = this.lastBroadcastTheme !== resolvedTheme;
    this.lastBroadcastTheme = resolvedTheme;

    // ShellView never displays extension icon data URLs or About tech-stack rows — keep its IPC payload lean
    const shellSnap = this.getSnapshot({ includeExtensions: false, includeTechStack: false });
    if (!this.shellView.webContents.isDestroyed()) {
      this.shellView.webContents.send(IPC.SNAPSHOT_UPDATED, shellSnap);
    }

    if (
      this.apiInspector.isOpen() &&
      this.apiInspectorView &&
      !this.apiInspectorView.webContents.isDestroyed() &&
      themeChanged
    ) {
      this.apiInspectorView.webContents.send(IPC.SNAPSHOT_UPDATED, shellSnap);
    }
    const inspectedId = this.apiInspector.getInspectedTabId();
    if (inspectedId) {
      const inspectedTab = this.tabs.get(inspectedId);
      if (inspectedTab) {
        this.apiInspector.updateTabMetadata(
          inspectedId,
          inspectedTab.info.customTitle || inspectedTab.info.title || inspectedTab.info.url,
          inspectedTab.info.url
        );
      }
    }

    // Keep hidden overlayView completely asleep unless it has active content, just closed, or theme changed
    if (overlayHasContent || this.lastOverlayHadContent || themeChanged) {
      this.lastOverlayHadContent = overlayHasContent;
      if (!this.overlayView.webContents.isDestroyed()) {
        const needExtensions = this.overlay?.type === 'extensions';
        const needTechStack = this.overlay?.type === 'settings';
        const overlaySnap =
          needExtensions || needTechStack
            ? this.getSnapshot({ includeExtensions: needExtensions, includeTechStack: needTechStack })
            : shellSnap;
        this.overlayView.webContents.send(IPC.SNAPSHOT_UPDATED, overlaySnap);
      }
    }
  }
}
