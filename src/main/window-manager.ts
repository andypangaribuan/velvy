import crypto from 'node:crypto';
import {
  BaseWindow,
  desktopCapturer,
  nativeTheme,
  screen,
  type AuthInfo,
  type Certificate,
  type Session,
  type WebContents
} from 'electron';
import type { PersistedSessionState, PersistedSpaceSession, PersistedTabEntry } from '@shared/types';
import { AdBlockerManager } from './ad-blocker';
import { applyMacDockIcon } from './app-icon';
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

  private windows = new Map<string, BrowserController>();
  private lastFocusedWindowId: string | null = null;
  private configuredSessions = new WeakSet<Session>();
  private adBlockerInitialized = false;
  private isQuitting = false;

  constructor(configStore?: ConfigStore) {
    this.configStore = configStore ?? new ConfigStore();
    this.historyStore = new HistoryStore();
    this.passwordStore = new PasswordStore();

    const cfg = this.configStore.get();
    nativeTheme.themeSource = cfg.theme;
    applyMacDockIcon(cfg.appIcon);

    this.downloadManager = new DownloadManager(
      () => this.scheduleBroadcastAll(),
      () => {
        const latest = this.configStore.get();
        return {
          downloadDir: latest.downloadDir,
          askWhereToSave: latest.askWhereToSave
        };
      }
    );

    this.adBlocker = new AdBlockerManager(this.configStore, () => this.scheduleBroadcastAll());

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
        if (!owner || owner.isClosing || owner.win.isDestroyed()) return;
        owner.selectTabFromExtension(wc);
      },
      removeTab: (wc) => {
        const owner = this.getControllerForWebContents(wc);
        if (!owner || owner.isClosing || owner.win.isDestroyed()) return;
        owner.removeTabFromExtension(wc);
      },
      getWindow: () => {
        const target = this.getActiveController({ normalOnly: true }) ?? this.getActiveController();
        if (!target) {
          throw new Error('No browser window available');
        }
        return target.win;
      },
      requestPermissions: (extensionId, extensionName, permissions, origins) => {
        const target = this.getActiveController({ normalOnly: true }) ?? this.getActiveController();
        if (!target) return Promise.resolve(false);
        return target.certManager.requestExtensionPermissions(
          extensionId,
          extensionName,
          permissions,
          origins
        );
      },
      onChanged: () => this.scheduleBroadcastAll()
    });

    // Propagate any shared ConfigStore update (Favorites, Spaces, Bookmarks, Settings, etc.) to all windows
    this.configStore.onDidChange(() => {
      this.scheduleBroadcastAll();
    });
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
        if (priv && !priv.win.isDestroyed()) return priv;
      }
      return this.getControllerForWebContents(wc) ?? this.getActiveController();
    };

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const owner = resolveOwner(wc);
      if (!owner) return false;
      return owner.certManager.checkPermission(
        wc,
        permission,
        requestingOrigin,
        details as { securityOrigin?: string }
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

  private resolveWebContentsAndOwnerForFrame(
    frame?: Electron.WebFrameMain | null,
    privateWindowId?: string
  ): { owner: BrowserController; wc: WebContents } | null {
    if (privateWindowId) {
      const priv = this.windows.get(privateWindowId);
      if (priv && !priv.win.isDestroyed()) {
        const wc = priv.resolveWebContentsForFrame(frame);
        if (wc) return { owner: priv, wc };
      }
    }
    if (frame) {
      for (const ctrl of this.windows.values()) {
        const wc = ctrl.findExactWebContentsForFrame(frame);
        if (wc) return { owner: ctrl, wc };
      }
    }
    const active = this.getActiveController();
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

  private createServices(): WindowServices {
    return {
      configStore: this.configStore,
      historyStore: this.historyStore,
      passwordStore: this.passwordStore,
      adBlocker: this.adBlocker,
      downloadManager: this.downloadManager,
      extensionManager: this.extensionManager,
      configureSession: (ses, opts) => this.configureSession(ses, opts),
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
      persistNormalSessions: (closingWindowId) => this.persistNormalSessions(closingWindowId),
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
    const hasNormalWindow = Array.from(this.windows.values()).some((w) => !w.isPrivateWindow);
    const restoreSession =
      !isPrivate && (opts?.restoreSession ?? !hasNormalWindow);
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

    await ctrl.init();

    if (opts?.initialUrl && !ctrl.win.isDestroyed()) {
      await ctrl.openUrl(opts.initialUrl, 'new-tab');
    }

    this.scheduleBroadcastAll();
    return ctrl;
  }

  getAllWindows(): BrowserController[] {
    return Array.from(this.windows.values()).filter((w) => !w.win.isDestroyed());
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
    return null;
  }

  getActiveController(opts?: { normalOnly?: boolean }): BrowserController | null {
    const matches = (ctrl: BrowserController | undefined): ctrl is BrowserController =>
      Boolean(ctrl && !ctrl.win.isDestroyed() && (!opts?.normalOnly || !ctrl.isPrivateWindow));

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
    const owner = this.getControllerForWebContents(webContents) ?? this.getActiveController();
    if (!owner) {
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
    const owner = this.getControllerForWebContents(webContents) ?? this.getActiveController();
    if (!owner) {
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
    for (const ctrl of this.windows.values()) {
      if (ctrl.isClosing || ctrl.win.isDestroyed()) continue;
      const reloaded = await ctrl.handleAdBlockerHostToggled(host, enabledForHost);
      if (reloaded) anyReloaded = true;
    }
    return anyReloaded;
  }

  async onSpaceDeleted(spaceId: string, initiatorId: string): Promise<void> {
    for (const ctrl of this.windows.values()) {
      if (ctrl.id === initiatorId || ctrl.isPrivateWindow || ctrl.isClosing || ctrl.win.isDestroyed()) {
        continue;
      }
      await ctrl.handleExternalSpaceDeleted(spaceId);
    }
  }

  /**
   * Builds and persists a unified `PersistedSessionState` across active normal windows.
   * - Private windows are always excluded.
   * - When a secondary normal window closes while other normal windows remain open,
   *   its tabs are omitted so closing an extra window never overwrites the main window's session.
   * - When the last normal window closes or the app is quitting, all normal windows' tabs are persisted.
   */
  persistNormalSessions(closingWindowId?: string): void {
    const allNormal = Array.from(this.windows.values()).filter(
      (ctrl) => !ctrl.isPrivateWindow && ctrl.hasRestoredSession()
    );
    if (allNormal.length === 0) return;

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
          if (!current.activeTabId && spSession.activeTabId) {
            current.activeTabId = spSession.activeTabId;
            current.splitRightTabId = spSession.splitRightTabId;
            current.focusedPane = spSession.focusedPane;
          }
          current.splitRatio = spSession.splitRatio;
        }
      }
    }

    const next: PersistedSessionState = {
      tabs: mergedTabs,
      spaces: mergedSpaces
    };
    this.configStore.update(
      (draft) => {
        draft.sessionRestore = next;
      },
      { silent: true }
    );
  }

  flushBeforeQuit(): void {
    this.isQuitting = true;
    this.persistNormalSessions();
    this.historyStore.flushNow();
  }
}
