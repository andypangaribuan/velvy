import crypto from 'node:crypto';
import {
  app,
  BaseWindow,
  desktopCapturer,
  nativeTheme,
  screen,
  type AuthInfo,
  type Certificate,
  type Session,
  type WebContents
} from 'electron';
import type {
  PersistedSessionState,
  PersistedSpaceSession,
  PersistedTabEntry,
  SecureDnsConfig
} from '@shared/types';
import { resolveHostResolverConfig } from '@shared/dns';
import { AdBlockerManager } from './ad-blocker';
import { applyMacDockIcon } from './app-icon';
import { AppUpdater } from './app-updater';
import { BrowserController, type WindowServices } from './browser-controller';
import { ConfigStore } from './config-store';
import { DownloadManager } from './download-manager';
import { ExtensionManager } from './extension-manager';
import { HistoryStore } from './history-store';
import { PasswordStore } from './password-store';

export interface CreateWindowOptions {
  isPrivate?: boolean;
  spaceId?: string;
  initialUrl?: string;
  restoreSession?: boolean;
  offsetFrom?: BaseWindow;
}

export class WindowManager {
  readonly configStore: ConfigStore;
  readonly historyStore: HistoryStore;
  readonly passwordStore: PasswordStore;
  readonly adBlocker: AdBlockerManager;
  readonly downloadManager: DownloadManager;
  readonly extensionManager: ExtensionManager;
  readonly appUpdater: AppUpdater;

  private windows = new Map<string, BrowserController>();
  private lastFocusedWindowId: string | null = null;
  private configuredSessions = new WeakSet<Session>();
  private adBlockerInitialized = false;
  private isQuitting = false;
  private autoSleepTimer: NodeJS.Timeout | null = null;
  private readonly defaultDownloadsDir: string;
  private cachedIsDefaultBrowser: boolean;
  private lastPersistedSessionJson: string | null = null;
  private lastAppliedSecureDnsKey: string | null = null;
  private secureDnsApplyError: string | null = null;

  constructor(configStore?: ConfigStore) {
    this.configStore = configStore ?? new ConfigStore();
    this.historyStore = new HistoryStore();
    this.passwordStore = new PasswordStore();
    this.defaultDownloadsDir = app.getPath('downloads');
    this.cachedIsDefaultBrowser = app.isDefaultProtocolClient('http');

    const cfg = this.configStore.get();
    nativeTheme.themeSource = cfg.theme;
    applyMacDockIcon(cfg.appIcon);
    this.applySecureDns(cfg.secureDns);

    if (cfg.sessionRestore) {
      try {
        this.lastPersistedSessionJson = JSON.stringify(cfg.sessionRestore);
      } catch {
        this.lastPersistedSessionJson = null;
      }
    }

    this.downloadManager = new DownloadManager(
      (privateWindowId) => this.broadcastForDownloadScope(privateWindowId ?? null),
      () => {
        const latest = this.configStore.get();
        return {
          downloadDir: latest.downloadDir,
          askWhereToSave: latest.askWhereToSave
        };
      }
    );

    this.adBlocker = new AdBlockerManager(this.configStore, () => this.scheduleBroadcastAll());
    this.appUpdater = new AppUpdater(
      () => this.scheduleBroadcastAll(),
      () => this.flushBeforeQuit()
    );
    this.appUpdater.scheduleStartupCheck(cfg.autoCheckUpdates);

    this.extensionManager = new ExtensionManager(this.configStore, {
      createTab: async (details, partition) => {
        const target = this.getActiveController({ normalOnly: true });
        if (!target) {
          throw new Error('No normal browser window available for extension tab');
        }
        return target.createTabForExtension(details, partition);
      },
      selectTab: (wc) => {
        const owner = this.getControllerForWebContents(wc);
        if (!owner || owner.isPrivateWindow || owner.isClosing || owner.win.isDestroyed()) return;
        owner.selectTabFromExtension(wc);
      },
      removeTab: (wc) => {
        const owner = this.getControllerForWebContents(wc);
        if (!owner || owner.isPrivateWindow || owner.isClosing || owner.win.isDestroyed()) return;
        owner.removeTabFromExtension(wc);
      },
      getWindow: () => {
        // Strictly restrict Chrome Extensions to Normal windows (never attach to Private windows)
        const target = this.getActiveController({ normalOnly: true });
        if (!target) {
          throw new Error('No normal browser window available for extension');
        }
        return target.win;
      },
      requestPermissions: (extensionId, extensionName, permissions, origins) => {
        const target = this.getActiveController({ normalOnly: true });
        if (!target) return Promise.resolve(false);
        return target.certManager.requestExtensionPermissions(
          extensionId,
          extensionName,
          permissions,
          origins
        );
      },
      onChanged: () => this.scheduleBroadcastNormalWindows()
    });

    // Reconcile sibling windows & broadcast whenever shared ConfigStore updates
    this.configStore.onDidChange(() => {
      for (const ctrl of this.windows.values()) {
        if (!ctrl.isPrivateWindow && !ctrl.isClosing && !ctrl.win.isDestroyed()) {
          ctrl.syncTabsWithConfig();
        }
      }
      this.syncAutoSleepTimer();
      this.scheduleBroadcastAll();
    });

    this.syncAutoSleepTimer();
  }

  private broadcastForDownloadScope(privateWindowId: string | null): void {
    if (privateWindowId) {
      const priv = this.windows.get(privateWindowId);
      if (priv && !priv.isClosing && !priv.win.isDestroyed()) {
        priv.scheduleExternalBroadcast();
      }
      return;
    }
    this.scheduleBroadcastNormalWindows();
  }

  private scheduleBroadcastNormalWindows(): void {
    for (const ctrl of this.windows.values()) {
      if (!ctrl.isPrivateWindow && !ctrl.isClosing && !ctrl.win.isDestroyed()) {
        ctrl.scheduleExternalBroadcast();
      }
    }
  }

  private syncAutoSleepTimer(): void {
    const minutes = this.configStore.get().autoSleepMinutes;
    if (!minutes || minutes <= 0) {
      if (this.autoSleepTimer) {
        clearInterval(this.autoSleepTimer);
        this.autoSleepTimer = null;
      }
      return;
    }
    if (!this.autoSleepTimer) {
      this.autoSleepTimer = setInterval(() => {
        for (const ctrl of this.windows.values()) {
          if (!ctrl.isClosing && !ctrl.win.isDestroyed()) {
            ctrl.runAutoSleepCheck();
          }
        }
      }, 30_000);
    }
  }

  private getChromeCleanUserAgent(ses: Session): string {
    const raw = ses.getUserAgent();
    return raw
      .replace(/\s+Electron\/[^\s]+/g, '')
      .replace(/\s+velvy\/[^\s]+/gi, '')
      .replace(/\s+Velvy\/[^\s]+/g, '');
  }

  configureSession(ses: Session, opts?: { privateWindowId?: string }): void {
    if (this.configuredSessions.has(ses)) return;
    this.configuredSessions.add(ses);

    ses.setUserAgent(this.getChromeCleanUserAgent(ses));
    this.downloadManager.attachSession(ses, opts);
    this.adBlocker.attachSession(ses, (wcId) => this.handleBlockedRequest(wcId));

    const resolveOwner = (wc: WebContents | null | undefined): BrowserController | null => {
      if (opts?.privateWindowId) {
        const priv = this.windows.get(opts.privateWindowId);
        // Never fall back to a Normal window when a Private window is closing/destroyed
        return priv && !priv.isClosing && !priv.win.isDestroyed() ? priv : null;
      }
      return this.getControllerForWebContents(wc) ?? this.getActiveController({ normalOnly: true });
    };

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const owner = resolveOwner(wc);
      if (!owner) return false;
      return owner.certManager.checkPermission(
        wc,
        permission,
        requestingOrigin,
        details as { securityOrigin?: string; mediaType?: 'video' | 'audio' | 'unknown' }
      );
    });

    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      const owner = resolveOwner(wc);
      if (!owner) {
        callback(false);
        return;
      }
      owner.certManager.handlePermissionRequest(
        wc,
        permission,
        callback,
        details as {
          requestingUrl?: string;
          securityOrigin?: string;
          mediaTypes?: Array<'video' | 'audio'>;
        }
      );
    });

    ses.setDisplayMediaRequestHandler(
      (request, callback) => {
        const resolved = this.resolveWebContentsAndOwnerForFrame(request.frame, opts?.privateWindowId);
        const origin = request.securityOrigin || '';
        const grantScreen = async (): Promise<void> => {
          try {
            const sources = await desktopCapturer.getSources({ types: ['screen'] });
            if (sources.length > 0) {
              callback({ video: sources[0] });
            } else {
              callback({});
            }
          } catch {
            callback({});
          }
        };

        if (resolved && !resolved.wc.isDestroyed()) {
          resolved.owner.certManager.handlePermissionRequest(
            resolved.wc,
            'display-capture',
            (granted) => {
              if (granted) {
                void grantScreen();
              } else {
                callback({});
              }
            },
            { requestingUrl: origin, securityOrigin: origin }
          );
        } else {
          callback({});
        }
      },
      { useSystemPicker: true }
    );
  }

  /**
   * Releases all Main Process listeners/handlers and scrubs ephemeral storage when a Private window closes.
   * Called strictly AFTER all child tabs and popups in that Private window have been closed.
   */
  teardownPrivateSession(ses: Session): void {
    this.adBlocker.detachSession(ses);
    this.downloadManager.detachSession(ses);
    try {
      ses.setPermissionCheckHandler(null);
      ses.setPermissionRequestHandler(null);
      ses.setDisplayMediaRequestHandler(null);
    } catch {
      // ignore if session is already torn down
    }
    void ses.clearStorageData().catch(() => {});
    void ses.clearCache().catch(() => {});
    void ses.clearAuthCache().catch(() => {});
  }

  private resolveWebContentsAndOwnerForFrame(
    frame?: Electron.WebFrameMain | null,
    privateWindowId?: string
  ): { owner: BrowserController; wc: WebContents } | null {
    if (privateWindowId) {
      const priv = this.windows.get(privateWindowId);
      if (priv && !priv.isClosing && !priv.win.isDestroyed()) {
        const wc = priv.resolveWebContentsForFrame(frame);
        if (wc) return { owner: priv, wc };
      }
      // Strictly refuse cross-window fallback for Private sessions
      return null;
    }
    if (frame) {
      for (const ctrl of this.windows.values()) {
        if (ctrl.isClosing || ctrl.win.isDestroyed()) continue;
        const wc = ctrl.findExactWebContentsForFrame(frame);
        if (wc) return { owner: ctrl, wc };
      }
    }
    const active = this.getActiveController({ normalOnly: true });
    const fallbackWc = active?.resolveWebContentsForFrame(frame) ?? null;
    return active && fallbackWc ? { owner: active, wc: fallbackWc } : null;
  }

  private handleBlockedRequest(webContentsId: number): void {
    for (const ctrl of this.windows.values()) {
      if (ctrl.recordBlockedRequest(webContentsId)) {
        return;
      }
    }
  }

  private computeInitialBounds(
    offsetFrom?: BaseWindow
  ): { x?: number; y?: number; width: number; height: number } {
    const saved = this.configStore.get().windowBounds;
    const baseWidth = saved?.width ?? 1440;
    const baseHeight = saved?.height ?? 920;

    if (!offsetFrom || offsetFrom.isDestroyed()) {
      return {
        x: saved?.x,
        y: saved?.y,
        width: baseWidth,
        height: baseHeight
      };
    }

    const parentBounds = offsetFrom.getBounds();
    const display = screen.getDisplayMatching(parentBounds);
    const workArea = display.workArea;
    const width = Math.min(parentBounds.width, workArea.width);
    const height = Math.min(parentBounds.height, workArea.height);
    let x = parentBounds.x + 28;
    let y = parentBounds.y + 28;
    if (x + width > workArea.x + workArea.width) {
      x = Math.max(workArea.x, workArea.x + 28);
    }
    if (y + height > workArea.y + workArea.height) {
      y = Math.max(workArea.y, workArea.y + 28);
    }
    return { x, y, width, height };
  }

  refreshDefaultBrowserStatus(): boolean {
    this.cachedIsDefaultBrowser = app.isDefaultProtocolClient('http');
    return this.cachedIsDefaultBrowser;
  }

  applySecureDns(config: SecureDnsConfig): void {
    const resolved = resolveHostResolverConfig(config);
    const key = `${resolved.secureDnsMode}\n${resolved.secureDnsServers.join('\n')}`;
    if (key === this.lastAppliedSecureDnsKey && !this.secureDnsApplyError) return;
    try {
      app.configureHostResolver({
        enableBuiltInResolver: resolved.enableBuiltInResolver,
        secureDnsMode: resolved.secureDnsMode,
        secureDnsServers: resolved.secureDnsServers
      });
      this.lastAppliedSecureDnsKey = key;
      this.secureDnsApplyError = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Host resolver rejected DoH configuration';
      console.error('[velvy] Failed to configure Secure DNS host resolver:', err);
      this.secureDnsApplyError = msg;
      // Recover explicitly to automatic OS default so Chromium never stays stuck on a stale provider
      if (resolved.secureDnsMode === 'secure') {
        try {
          app.configureHostResolver({
            enableBuiltInResolver: true,
            secureDnsMode: 'automatic',
            secureDnsServers: []
          });
          this.lastAppliedSecureDnsKey = 'automatic\n';
        } catch {
          this.lastAppliedSecureDnsKey = null;
        }
      } else {
        this.lastAppliedSecureDnsKey = null;
      }
    }
  }

  private createServices(): WindowServices {
    return {
      configStore: this.configStore,
      historyStore: this.historyStore,
      passwordStore: this.passwordStore,
      adBlocker: this.adBlocker,
      downloadManager: this.downloadManager,
      extensionManager: this.extensionManager,
      appUpdater: this.appUpdater,
      defaultDownloadsDir: this.defaultDownloadsDir,
      getCachedIsDefaultBrowser: () => this.cachedIsDefaultBrowser,
      refreshDefaultBrowserStatus: () => this.refreshDefaultBrowserStatus(),
      applySecureDns: (config) => this.applySecureDns(config),
      getSecureDnsApplyError: () => this.secureDnsApplyError,
      configureSession: (ses, opts) => this.configureSession(ses, opts),
      teardownPrivateSession: (ses) => this.teardownPrivateSession(ses),
      createWindow: (opts) => this.createWindow(opts),
      getWindowCount: () => this.windows.size,
      scheduleBroadcastAll: () => this.scheduleBroadcastAll(),
      syncLayoutAll: () => this.syncLayoutAll(),
      refreshScrollbarsAll: () => this.refreshScrollbarsAll(),
      syncHoverPeekAll: () => this.syncHoverPeekAll(),
      refreshAutoSleepTimersAll: (fav, pin) => this.refreshAutoSleepTimersAll(fav, pin),
      refreshPageModificationsAll: (host) => this.refreshPageModificationsAll(host),
      refreshAdBlockerAll: (enabled) => this.refreshAdBlockerAll(enabled),
      handleAdBlockerHostToggledAll: (host, enabledForHost) =>
        this.handleAdBlockerHostToggledAll(host, enabledForHost),
      onSpaceDeleted: (spaceId, initiatorId) => this.onSpaceDeleted(spaceId, initiatorId),
      persistNormalSessions: (closingWindowId, windowBounds) =>
        this.persistNormalSessions(closingWindowId, windowBounds),
      canSaveWindowBounds: (ctrl) => !ctrl.isPrivateWindow
    };
  }

  async createWindow(opts?: CreateWindowOptions): Promise<BrowserController> {
    if (!this.adBlockerInitialized) {
      this.adBlockerInitialized = true;
      this.adBlocker.init();
    }

    const id = `win-${crypto.randomUUID().slice(0, 8)}`;
    const isPrivate = Boolean(opts?.isPrivate);
    const hasNormalWindow = Array.from(this.windows.values()).some(
      (w) => !w.isPrivateWindow && !w.isClosing && !w.win.isDestroyed()
    );
    const restoreSession = !isPrivate && (opts?.restoreSession ?? !hasNormalWindow);
    const initialBounds = this.computeInitialBounds(
      opts?.offsetFrom ?? (this.windows.size > 0 ? this.getActiveController()?.win : undefined)
    );

    const ctrl = new BrowserController(this.createServices(), {
      id,
      isPrivate,
      initialSpaceId: opts?.spaceId,
      restoreSession,
      initialBounds
    });

    this.windows.set(id, ctrl);
    this.lastFocusedWindowId = id;

    ctrl.win.on('focus', () => {
      this.lastFocusedWindowId = id;
    });

    ctrl.win.on('closed', () => {
      this.windows.delete(id);
      if (this.lastFocusedWindowId === id) {
        this.lastFocusedWindowId = Array.from(this.windows.keys()).pop() ?? null;
      }
      if (isPrivate) {
        this.downloadManager.clearForPrivateWindow(id);
      }
      this.scheduleBroadcastAll();
    });

    try {
      await ctrl.init();
    } catch (err) {
      this.windows.delete(id);
      if (this.lastFocusedWindowId === id) {
        this.lastFocusedWindowId = Array.from(this.windows.keys()).pop() ?? null;
      }
      ctrl.dispose();
      if (!ctrl.win.isDestroyed()) {
        ctrl.win.destroy();
      }
      throw err;
    }

    if (opts?.initialUrl && !ctrl.win.isDestroyed() && !ctrl.isClosing) {
      await ctrl.openUrl(opts.initialUrl, 'new-tab');
    }

    this.scheduleBroadcastAll();
    return ctrl;
  }

  getAllWindows(): BrowserController[] {
    return Array.from(this.windows.values()).filter((w) => !w.isClosing && !w.win.isDestroyed());
  }

  getWindowCount(): number {
    return this.windows.size;
  }

  getControllerForUiWebContents(wc: WebContents): BrowserController | null {
    for (const ctrl of this.windows.values()) {
      if (ctrl.isTrustedUiWebContents(wc)) {
        return ctrl;
      }
    }
    return null;
  }

  getControllerForWebContents(wc: WebContents | null | undefined): BrowserController | null {
    if (!wc) return null;
    for (const ctrl of this.windows.values()) {
      if (ctrl.isTrustedUiWebContents(wc) || ctrl.ownsWebContents(wc)) {
        return ctrl;
      }
    }
    // Fallback by exact Private session match (e.g. nested popup or early request)
    if (!wc.isDestroyed()) {
      const ses = wc.session;
      for (const ctrl of this.windows.values()) {
        if (ctrl.isPrivateWindow && ctrl.ownsSession(ses)) {
          return ctrl;
        }
      }
    }
    return null;
  }

  getActiveController(opts?: { normalOnly?: boolean }): BrowserController | null {
    const matches = (ctrl: BrowserController | undefined): ctrl is BrowserController =>
      Boolean(
        ctrl &&
          !ctrl.isClosing &&
          !ctrl.win.isDestroyed() &&
          (!opts?.normalOnly || !ctrl.isPrivateWindow)
      );

    const focusedWin = BaseWindow.getFocusedWindow();
    if (focusedWin) {
      for (const ctrl of this.windows.values()) {
        if (ctrl.win === focusedWin && matches(ctrl)) {
          return ctrl;
        }
      }
    }

    if (this.lastFocusedWindowId) {
      const last = this.windows.get(this.lastFocusedWindowId);
      if (matches(last)) return last;
    }

    for (const ctrl of this.windows.values()) {
      if (matches(ctrl)) return ctrl;
    }
    return null;
  }

  handleCertificateError(
    event: Electron.Event,
    webContents: WebContents | null,
    url: string,
    error: string,
    certificate: Certificate,
    callback: (isTrusted: boolean) => void
  ): void {
    const exactOwner = this.getControllerForWebContents(webContents);
    // Never route an orphaned ephemeral Private session cert error to a Normal window
    const isEphemeralWc = Boolean(
      webContents && !webContents.isDestroyed() && !webContents.session.isPersistent()
    );
    const owner = exactOwner ?? (isEphemeralWc ? null : this.getActiveController({ normalOnly: true }));
    if (!owner || owner.isClosing || owner.win.isDestroyed()) {
      callback(false);
      return;
    }
    owner.certManager.handleCertificateError(event, url, error, certificate, callback, webContents);
  }

  handleBasicAuth(
    event: Electron.Event,
    webContents: WebContents | null,
    request: Electron.AuthenticationResponseDetails,
    authInfo: AuthInfo,
    callback: (username?: string, password?: string) => void
  ): void {
    const exactOwner = this.getControllerForWebContents(webContents);
    const isEphemeralWc = Boolean(
      webContents && !webContents.isDestroyed() && !webContents.session.isPersistent()
    );
    const owner = exactOwner ?? (isEphemeralWc ? null : this.getActiveController({ normalOnly: true }));
    if (!owner || owner.isClosing || owner.win.isDestroyed()) {
      callback();
      return;
    }
    owner.certManager.handleBasicAuth(event, request.url, authInfo, callback, webContents);
  }

  scheduleBroadcastAll(): void {
    for (const ctrl of this.windows.values()) {
      if (!ctrl.isClosing && !ctrl.win.isDestroyed()) {
        ctrl.scheduleExternalBroadcast();
      }
    }
  }

  syncLayoutAll(): void {
    for (const ctrl of this.windows.values()) {
      if (!ctrl.isClosing && !ctrl.win.isDestroyed()) {
        ctrl.relayoutFromGlobalSetting();
      }
    }
  }

  async refreshScrollbarsAll(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.windows.values())
        .filter((ctrl) => !ctrl.isClosing && !ctrl.win.isDestroyed())
        .map((ctrl) => ctrl.refreshScrollbarsOnAllViews())
    );
  }

  syncHoverPeekAll(): void {
    for (const ctrl of this.windows.values()) {
      if (!ctrl.isClosing && !ctrl.win.isDestroyed()) {
        ctrl.syncHoverPeekFromGlobalSetting();
      }
    }
  }

  refreshAutoSleepTimersAll(favorites: boolean, pinned: boolean): void {
    for (const ctrl of this.windows.values()) {
      if (!ctrl.isClosing && !ctrl.win.isDestroyed()) {
        ctrl.refreshAutoSleepTimestamps(favorites, pinned);
      }
    }
  }

  async refreshPageModificationsAll(host: string): Promise<void> {
    await Promise.allSettled(
      Array.from(this.windows.values())
        .filter((ctrl) => !ctrl.isClosing && !ctrl.win.isDestroyed())
        .map((ctrl) => ctrl.refreshPageModificationsForHost(host))
    );
  }

  async refreshAdBlockerAll(enabled: boolean): Promise<void> {
    await Promise.allSettled(
      Array.from(this.windows.values())
        .filter((ctrl) => !ctrl.isClosing && !ctrl.win.isDestroyed())
        .map((ctrl) => ctrl.refreshAdBlockerCosmetics(enabled))
    );
  }

  async handleAdBlockerHostToggledAll(host: string, enabledForHost: boolean): Promise<boolean> {
    let anyReloaded = false;
    for (const ctrl of Array.from(this.windows.values())) {
      if (ctrl.isClosing || ctrl.win.isDestroyed()) continue;
      const reloaded = await ctrl.handleAdBlockerHostToggled(host, enabledForHost);
      if (reloaded) anyReloaded = true;
    }
    return anyReloaded;
  }

  async onSpaceDeleted(spaceId: string, initiatorId: string): Promise<void> {
    for (const ctrl of Array.from(this.windows.values())) {
      if (ctrl.id === initiatorId || ctrl.isPrivateWindow || ctrl.isClosing || ctrl.win.isDestroyed()) {
        continue;
      }
      await ctrl.handleExternalSpaceDeleted(spaceId);
    }
  }

  /**
   * Builds and persists a unified `PersistedSessionState` across active normal windows.
   * - Private windows are always excluded.
   * - During app quit (`Cmd+Q`), per-window `'close'` calls are skipped so sequential teardown
   *   never overwrites the complete multi-window session captured by `flushBeforeQuit()`.
   * - Skips writing `config.json` when the serialized session (and optional bounds) is unchanged.
   */
  persistNormalSessions(
    closingWindowId?: string,
    windowBounds?: { x?: number; y?: number; width: number; height: number }
  ): void {
    if (this.isQuitting && closingWindowId) {
      return;
    }

    const allNormal = Array.from(this.windows.values()).filter(
      (ctrl) => !ctrl.isPrivateWindow && ctrl.hasRestoredSession()
    );
    if (allNormal.length === 0) {
      if (windowBounds) {
        this.configStore.update(
          (draft) => {
            draft.windowBounds = windowBounds;
          },
          { silent: true }
        );
      }
      return;
    }

    const remainingNormal =
      closingWindowId && !this.isQuitting
        ? allNormal.filter((ctrl) => ctrl.id !== closingWindowId && !ctrl.isClosing)
        : allNormal;

    const sources = remainingNormal.length > 0 ? remainingNormal : allNormal;
    if (sources.length === 0) return;

    const mergedTabs: PersistedTabEntry[] = [];
    const seenTabIds = new Set<string>();
    const mergedSpaces: Record<string, PersistedSpaceSession> = {};

    for (const space of this.configStore.get().spaces) {
      mergedSpaces[space.id] = {
        activeTabId: null,
        splitRightTabId: null,
        splitRatio: 0.5,
        focusedPane: 'left'
      };
    }

    for (const ctrl of sources) {
      const part = ctrl.buildPersistedSession();
      for (const tab of part.tabs) {
        if (seenTabIds.has(tab.id)) continue;
        seenTabIds.add(tab.id);
        mergedTabs.push(tab);
      }
      for (const [spaceId, spSession] of Object.entries(part.spaces)) {
        const current = mergedSpaces[spaceId];
        if (!current) {
          mergedSpaces[spaceId] = { ...spSession };
        } else {
          const hadActive = Boolean(current.activeTabId);
          if (!hadActive && spSession.activeTabId) {
            current.activeTabId = spSession.activeTabId;
            current.splitRightTabId = spSession.splitRightTabId;
            current.focusedPane = spSession.focusedPane;
            current.splitRatio = spSession.splitRatio;
          } else if (!hadActive && spSession.splitRatio !== 0.5) {
            current.splitRatio = spSession.splitRatio;
          }
        }
      }
    }

    const next: PersistedSessionState = {
      tabs: mergedTabs,
      spaces: mergedSpaces
    };
    const nextJson = JSON.stringify(next);
    const sessionChanged = nextJson !== this.lastPersistedSessionJson;
    if (!sessionChanged && !windowBounds) {
      return;
    }

    this.lastPersistedSessionJson = nextJson;
    this.configStore.update(
      (draft) => {
        if (sessionChanged) draft.sessionRestore = next;
        if (windowBounds) draft.windowBounds = windowBounds;
      },
      { silent: true }
    );
  }

  flushBeforeQuit(): void {
    this.isQuitting = true;
    if (this.autoSleepTimer) {
      clearInterval(this.autoSleepTimer);
      this.autoSleepTimer = null;
    }
    const activeNormal = this.getActiveController({ normalOnly: true });
    const finalBounds =
      activeNormal && !activeNormal.win.isDestroyed() ? activeNormal.win.getBounds() : undefined;
    this.persistNormalSessions(
      undefined,
      finalBounds
        ? {
            x: finalBounds.x,
            y: finalBounds.y,
            width: finalBounds.width,
            height: finalBounds.height
          }
        : undefined
    );
    this.historyStore.flushNow();
    this.appUpdater.cleanupOnQuit();
  }
}
