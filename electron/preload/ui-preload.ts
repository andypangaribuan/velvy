import { contextBridge, ipcRenderer } from 'electron';
import { injectBrowserAction } from 'electron-chrome-extensions/browser-action';
import { IPC } from '@shared/ipc';
import type { VelvyApi } from '@shared/velvy-api';
import type {
  AdBlockerConfig,
  ApiInspectorDockSide,
  ApiInspectorResponseBody,
  ApiInspectorState,
  AppIconId,
  AppUpdateState,
  BookmarksTransferResult,
  BrowserSnapshot,
  CreateSpaceInput,
  HistoryClearRange,
  HistoryQueryResult,
  OverlayState,
  PasswordsTransferResult,
  SaveFavoriteInput,
  SavePasswordInput,
  SearchEngineId,
  SecureDnsConfig,
  SitePermissionDecision,
  SitePermissionType,
  SpaceRoutingRule,
  TechStackCheckResult,
  ThemeMode,
  UpdateSpaceInput
} from '@shared/types';
import type { ShortcutOverrides } from '@shared/shortcuts';

// Inject <browser-action-list> custom element for Chrome extension toolbar icons & popups
try {
  injectBrowserAction();
} catch (err) {
  console.error('[velvy] Failed to inject browser-action element:', err);
}

const api: VelvyApi = {
  getSnapshot: (): Promise<BrowserSnapshot> => ipcRenderer.invoke(IPC.GET_SNAPSHOT),
  onSnapshotUpdated: (cb: (snapshot: BrowserSnapshot) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: BrowserSnapshot): void => {
      cb(snapshot);
    };
    ipcRenderer.on(IPC.SNAPSHOT_UPDATED, listener);
    return () => ipcRenderer.removeListener(IPC.SNAPSHOT_UPDATED, listener);
  },
  onStartInlineRename: (
    cb: (payload: { targetType: 'tab' | 'pinned' | 'bookmark'; id: string; spaceId: string }) => void
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { targetType: 'tab' | 'pinned' | 'bookmark'; id: string; spaceId: string }
    ): void => {
      cb(payload);
    };
    ipcRenderer.on(IPC.START_INLINE_RENAME, listener);
    return () => ipcRenderer.removeListener(IPC.START_INLINE_RENAME, listener);
  },

  // Windows & Private Browsing
  newWindow: (initialUrl?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.NEW_WINDOW, initialUrl),
  newPrivateWindow: (initialUrl?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.NEW_PRIVATE_WINDOW, initialUrl),

  // Browsing History
  getHistory: (search?: string, limit?: number): Promise<HistoryQueryResult> =>
    ipcRenderer.invoke(IPC.GET_HISTORY, search, limit),
  deleteHistoryEntry: (id: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.DELETE_HISTORY_ENTRY, id),
  clearHistory: (range: HistoryClearRange): Promise<{ removed: number }> =>
    ipcRenderer.invoke(IPC.CLEAR_HISTORY, range),

  // Import & Export
  importBookmarksHtml: (spaceId?: string): Promise<BookmarksTransferResult> =>
    ipcRenderer.invoke(IPC.IMPORT_BOOKMARKS_HTML, spaceId),
  exportBookmarksHtml: (spaceId?: string): Promise<BookmarksTransferResult> =>
    ipcRenderer.invoke(IPC.EXPORT_BOOKMARKS_HTML, spaceId),
  importPasswordsCsv: (): Promise<PasswordsTransferResult> =>
    ipcRenderer.invoke(IPC.IMPORT_PASSWORDS_CSV),
  exportPasswordsCsv: (): Promise<PasswordsTransferResult> =>
    ipcRenderer.invoke(IPC.EXPORT_PASSWORDS_CSV),

  // Search Suggestions
  fetchSearchSuggestions: (query: string): Promise<string[]> =>
    ipcRenderer.invoke(IPC.FETCH_SEARCH_SUGGESTIONS, query),

  // Tabs & Navigation
  openUrl: (
    url: string,
    target?: 'new-tab' | 'background-tab' | 'current-tab' | 'split-right'
  ): Promise<void> => ipcRenderer.invoke(IPC.OPEN_URL, url, target),
  activateTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.ACTIVATE_TAB, tabId),
  closeTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.CLOSE_TAB, tabId),
  reopenClosedTab: (spaceId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REOPEN_CLOSED_TAB, spaceId),
  toggleMuteTab: (tabId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.TOGGLE_MUTE_TAB, tabId),
  printPage: (tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.PRINT_PAGE, tabId),
  savePageAsPdf: (tabId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.SAVE_PAGE_AS_PDF, tabId),
  moveTabToSpace: (tabId: string, targetSpaceId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.MOVE_TAB_TO_SPACE, tabId, targetSpaceId),
  reorderTodayTabs: (spaceId: string, fromTabId: string, toTabId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REORDER_TODAY_TABS, spaceId, fromTabId, toTabId),
  renameTab: (tabId: string, name: string): Promise<void> =>
    ipcRenderer.invoke(IPC.RENAME_TAB, tabId, name),
  renamePinned: (spaceId: string, pinnedId: string, name: string): Promise<void> =>
    ipcRenderer.invoke(IPC.RENAME_PINNED, spaceId, pinnedId, name),
  showTabContextMenu: (payload: {
    kind: 'today' | 'pinned' | 'favorite';
    spaceId: string;
    tabId?: string;
    pinnedId?: string;
    favoriteId?: string;
  }): Promise<void> => ipcRenderer.invoke(IPC.SHOW_TAB_CONTEXT_MENU, payload),
  reloadTab: (tabId?: string, ignoreCache?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.RELOAD_TAB, tabId, ignoreCache),
  stopTab: (tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.STOP_TAB, tabId),
  goBack: (tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.GO_BACK, tabId),
  goForward: (tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.GO_FORWARD, tabId),
  toggleAppMode: (tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.TOGGLE_APP_MODE, tabId),
  toggleKeepAlive: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.TOGGLE_KEEP_ALIVE, tabId),
  sleepTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.SLEEP_TAB, tabId),
  resetPinnedTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.RESET_PINNED_TAB, tabId),
  openDevTools: (tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.OPEN_DEVTOOLS, tabId),
  setZoom: (factor: number, tabId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_ZOOM, factor, tabId),
  copyCurrentUrl: (): Promise<void> => ipcRenderer.invoke(IPC.COPY_CURRENT_URL),
  duplicateTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.DUPLICATE_TAB, tabId),
  clearTodayTabs: (spaceId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEAR_TODAY_TABS, spaceId),
  pinTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.PIN_TAB, tabId),
  promoteToFavorite: (tabId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.PROMOTE_TO_FAVORITE, tabId),

  // Split View
  openSplitView: (tabIdOrUrl: string): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_SPLIT_VIEW, tabIdOrUrl),
  closeSplitView: (pane?: 'left' | 'right'): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOSE_SPLIT_VIEW, pane),
  swapSplitPanes: (): Promise<void> => ipcRenderer.invoke(IPC.SWAP_SPLIT_PANES),
  setSplitRatio: (ratio: number): Promise<void> => ipcRenderer.invoke(IPC.SET_SPLIT_RATIO, ratio),
  focusPane: (pane: 'left' | 'right'): Promise<void> => ipcRenderer.invoke(IPC.FOCUS_PANE, pane),
  beginResizeDrag: (mode: 'sidebar' | 'split'): Promise<void> =>
    ipcRenderer.invoke(IPC.BEGIN_RESIZE_DRAG, mode),
  endResizeDrag: (): Promise<void> => ipcRenderer.invoke(IPC.END_RESIZE_DRAG),

  // Sidebar
  toggleSidebar: (): Promise<void> => ipcRenderer.invoke(IPC.TOGGLE_SIDEBAR),
  setSidebarWidth: (width: number): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_SIDEBAR_WIDTH, width),
  setSidebarPeek: (peeking: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_SIDEBAR_PEEK, peeking),

  // Spaces, Favorites, Pinned
  switchSpace: (spaceId: string): Promise<void> => ipcRenderer.invoke(IPC.SWITCH_SPACE, spaceId),
  createSpace: (input: CreateSpaceInput): Promise<void> =>
    ipcRenderer.invoke(IPC.CREATE_SPACE, input),
  updateSpace: (input: UpdateSpaceInput): Promise<void> =>
    ipcRenderer.invoke(IPC.UPDATE_SPACE, input),
  deleteSpace: (spaceId: string): Promise<void> => ipcRenderer.invoke(IPC.DELETE_SPACE, spaceId),
  openFavorite: (spaceId: string, favoriteId: string, inSplit?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_FAVORITE, spaceId, favoriteId, inSplit),
  saveFavorite: (input: SaveFavoriteInput): Promise<void> =>
    ipcRenderer.invoke(IPC.SAVE_FAVORITE, input),
  deleteFavorite: (spaceId: string, favoriteId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DELETE_FAVORITE, spaceId, favoriteId),
  reorderFavorites: (spaceId: string, fromId: string, toId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REORDER_FAVORITES, spaceId, fromId, toId),
  toggleFavoritesSection: (spaceId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.TOGGLE_FAVORITES_SECTION, spaceId),
  openPinned: (spaceId: string, pinnedId: string, inSplit?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_PINNED, spaceId, pinnedId, inSplit),
  deletePinned: (spaceId: string, pinnedId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DELETE_PINNED, spaceId, pinnedId),
  reorderPinnedItems: (spaceId: string, fromId: string, toId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REORDER_PINNED_ITEMS, spaceId, fromId, toId),
  createPinnedFolder: (spaceId: string, title: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CREATE_PINNED_FOLDER, spaceId, title),
  togglePinnedFolder: (spaceId: string, folderId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.TOGGLE_PINNED_FOLDER, spaceId, folderId),
  togglePinnedSection: (spaceId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.TOGGLE_PINNED_SECTION, spaceId),

  // Bookmarks
  addBookmark: (
    spaceId: string,
    input: { title: string; url: string; iconUrl?: string; parentId?: string | null }
  ): Promise<void> => ipcRenderer.invoke(IPC.ADD_BOOKMARK, spaceId, input),
  updateBookmark: (
    spaceId: string,
    bookmarkId: string,
    patch: { title: string; url: string; parentId?: string | null }
  ): Promise<void> => ipcRenderer.invoke(IPC.UPDATE_BOOKMARK, spaceId, bookmarkId, patch),
  renameBookmark: (spaceId: string, bookmarkId: string, title: string): Promise<void> =>
    ipcRenderer.invoke(IPC.RENAME_BOOKMARK, spaceId, bookmarkId, title),
  deleteBookmark: (spaceId: string, bookmarkId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DELETE_BOOKMARK, spaceId, bookmarkId),
  reorderBookmarks: (spaceId: string, fromId: string, toId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REORDER_BOOKMARKS, spaceId, fromId, toId),
  createBookmarkFolder: (
    spaceId: string,
    title: string,
    parentId?: string | null
  ): Promise<string | null> =>
    ipcRenderer.invoke(IPC.CREATE_BOOKMARK_FOLDER, spaceId, title, parentId ?? null),
  toggleBookmarkFolder: (spaceId: string, folderId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.TOGGLE_BOOKMARK_FOLDER, spaceId, folderId),
  setAllBookmarkFoldersCollapsed: (spaceId: string, collapsed: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_ALL_BOOKMARK_FOLDERS_COLLAPSED, spaceId, collapsed),
  moveBookmarkItem: (
    spaceId: string,
    itemId: string,
    targetParentId: string | null,
    beforeId?: string
  ): Promise<void> =>
    ipcRenderer.invoke(IPC.MOVE_BOOKMARK_ITEM, spaceId, itemId, targetParentId, beforeId),
  showBookmarkContextMenu: (spaceId: string, bookmarkId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.SHOW_BOOKMARK_CONTEXT_MENU, spaceId, bookmarkId),

  // Overlay & Glance
  showOverlay: (state: OverlayState): Promise<void> => ipcRenderer.invoke(IPC.SHOW_OVERLAY, state),
  hideOverlay: (): Promise<void> => ipcRenderer.invoke(IPC.HIDE_OVERLAY),
  setTabSwitcherIndex: (index: number): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_TAB_SWITCHER_INDEX, index),
  commitTabSwitcher: (index?: number, inSplit?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.COMMIT_TAB_SWITCHER, index, inSplit),
  openGlance: (url: string, spaceId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_GLANCE, url, spaceId),
  closeGlance: (): Promise<void> => ipcRenderer.invoke(IPC.CLOSE_GLANCE),
  expandGlance: (inSplit?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.EXPAND_GLANCE, inSplit),
  glanceGoBack: (): Promise<void> => ipcRenderer.invoke(IPC.GLANCE_GO_BACK),
  glanceGoForward: (): Promise<void> => ipcRenderer.invoke(IPC.GLANCE_GO_FORWARD),
  glanceReload: (ignoreCache?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.GLANCE_RELOAD, ignoreCache),
  glanceStop: (): Promise<void> => ipcRenderer.invoke(IPC.GLANCE_STOP),
  glanceToggleMute: (): Promise<void> => ipcRenderer.invoke(IPC.GLANCE_TOGGLE_MUTE),
  glanceCopyUrl: (): Promise<void> => ipcRenderer.invoke(IPC.GLANCE_COPY_URL),

  // Find
  findInPage: (query: string, forward?: boolean, findNext?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.FIND_IN_PAGE, query, forward, findNext),
  stopFind: (): Promise<void> => ipcRenderer.invoke(IPC.STOP_FIND),

  // Certs & Auth
  respondCertPrompt: (
    requestId: string,
    decision: 'trust-permanent' | 'trust-once' | 'deny'
  ): Promise<void> => ipcRenderer.invoke(IPC.RESPOND_CERT_PROMPT, requestId, decision),
  revokeTrustedCert: (host: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REVOKE_TRUSTED_CERT, host),
  respondAuthPrompt: (
    requestId: string,
    payload: {
      cancelled?: boolean;
      useSaved?: boolean;
      username?: string;
      password?: string;
      remember?: boolean;
    }
  ): Promise<void> => ipcRenderer.invoke(IPC.RESPOND_AUTH_PROMPT, requestId, payload),
  respondPermissionPrompt: (
    requestId: string,
    decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
  ): Promise<void> => ipcRenderer.invoke(IPC.RESPOND_PERMISSION_PROMPT, requestId, decision),
  respondExtensionPermissionPrompt: (requestId: string, granted: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.RESPOND_EXTENSION_PERMISSION_PROMPT, requestId, granted),
  setSitePermission: (
    host: string,
    permission: SitePermissionType,
    decision: SitePermissionDecision
  ): Promise<void> => ipcRenderer.invoke(IPC.SET_SITE_PERMISSION, host, permission, decision),
  revokeSitePermission: (host: string, permission: SitePermissionType): Promise<void> =>
    ipcRenderer.invoke(IPC.REVOKE_SITE_PERMISSION, host, permission),
  resetSitePermissions: (host: string): Promise<void> =>
    ipcRenderer.invoke(IPC.RESET_SITE_PERMISSIONS, host),
  clearSiteData: (urlOrHost: string, spaceId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEAR_SITE_DATA, urlOrHost, spaceId),
  clearSpaceData: (spaceId: string, scope: 'cache' | 'all'): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEAR_SPACE_DATA, spaceId, scope),

  // Built-in Ad & Tracker Blocker
  updateAdBlockerConfig: (patch: Partial<AdBlockerConfig>): Promise<void> =>
    ipcRenderer.invoke(IPC.ADBLOCKER_UPDATE_CONFIG, patch),
  toggleAdBlockerForHost: (urlOrHost: string): Promise<void> =>
    ipcRenderer.invoke(IPC.ADBLOCKER_TOGGLE_HOST, urlOrHost),
  updateAdBlockerLists: (): Promise<void> => ipcRenderer.invoke(IPC.ADBLOCKER_UPDATE_LISTS),
  showAdBlockerMenu: (): Promise<void> => ipcRenderer.invoke(IPC.SHOW_ADBLOCKER_MENU),

  // Prevent automatic new tabs / popups per host
  toggleBlockNewTabsForHost: (urlOrHost: string): Promise<void> =>
    ipcRenderer.invoke(IPC.TOGGLE_BLOCK_NEW_TABS_HOST, urlOrHost),
  removeBlockNewTabsHost: (host: string, list?: 'blocked' | 'allowed'): Promise<void> =>
    ipcRenderer.invoke(IPC.REMOVE_BLOCK_NEW_TABS_HOST, host, list),
  clearBlockNewTabsHosts: (list?: 'blocked' | 'allowed'): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEAR_BLOCK_NEW_TABS_HOSTS, list),
  showBlockNewTabsMenu: (): Promise<void> => ipcRenderer.invoke(IPC.SHOW_BLOCK_NEW_TABS_MENU),

  // Local Password Vault
  savePassword: (input: SavePasswordInput): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.SAVE_PASSWORD, input),
  deletePassword: (id: string): Promise<void> => ipcRenderer.invoke(IPC.DELETE_PASSWORD, id),
  revealPassword: (
    id: string
  ): Promise<{ username: string; password: string; note?: string } | null> =>
    ipcRenderer.invoke(IPC.REVEAL_PASSWORD, id),
  copyPassword: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.COPY_PASSWORD, id),
  autofillPassword: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.AUTOFILL_PASSWORD, id),
  capturePageLogin: (): Promise<void> => ipcRenderer.invoke(IPC.CAPTURE_PAGE_LOGIN),
  showPasswordMenu: (): Promise<void> => ipcRenderer.invoke(IPC.SHOW_PASSWORD_MENU),
  unlockPasswordVault: (): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.UNLOCK_PASSWORD_VAULT),
  lockPasswordVault: (): Promise<void> => ipcRenderer.invoke(IPC.LOCK_PASSWORD_VAULT),
  respondPasswordSavePrompt: (
    requestId: string,
    payload: { action: 'save' | 'not-now' | 'never'; username?: string }
  ): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.RESPOND_PASSWORD_SAVE_PROMPT, requestId, payload),
  removeIgnoredPasswordHost: (host: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REMOVE_IGNORED_PASSWORD_HOST, host),

  // Downloads
  openDownload: (id: string): Promise<void> => ipcRenderer.invoke(IPC.OPEN_DOWNLOAD, id),
  revealDownload: (id: string): Promise<void> => ipcRenderer.invoke(IPC.REVEAL_DOWNLOAD, id),
  cancelDownload: (id: string): Promise<void> => ipcRenderer.invoke(IPC.CANCEL_DOWNLOAD, id),
  clearDownloads: (): Promise<void> => ipcRenderer.invoke(IPC.CLEAR_DOWNLOADS),
  chooseDownloadDir: (): Promise<{ ok: boolean; cancelled?: boolean; downloadDir?: string }> =>
    ipcRenderer.invoke(IPC.CHOOSE_DOWNLOAD_DIR),

  // Extensions
  installExtensionId: (
    input: string
  ): Promise<{ ok: boolean; name?: string; id?: string; error?: string }> =>
    ipcRenderer.invoke(IPC.INSTALL_EXTENSION_ID, input),
  installUnpackedExtension: (): Promise<{
    ok: boolean;
    name?: string;
    id?: string;
    error?: string;
  }> => ipcRenderer.invoke(IPC.INSTALL_UNPACKED_EXTENSION),
  toggleExtension: (id: string): Promise<void> => ipcRenderer.invoke(IPC.TOGGLE_EXTENSION, id),
  uninstallExtension: (id: string): Promise<void> =>
    ipcRenderer.invoke(IPC.UNINSTALL_EXTENSION, id),
  openExtensionOptions: (id: string): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_EXTENSION_OPTIONS, id),
  updateExtensions: (): Promise<void> => ipcRenderer.invoke(IPC.UPDATE_EXTENSIONS),
  openWebStore: (): Promise<void> => ipcRenderer.invoke(IPC.OPEN_WEB_STORE),

  // Config & Settings
  openConfigFile: (): Promise<void> => ipcRenderer.invoke(IPC.OPEN_CONFIG_FILE),
  updateSettings: (patch: {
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
  }): Promise<void> => ipcRenderer.invoke(IPC.UPDATE_SETTINGS, patch),
  setRecordingShortcut: (recording: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_RECORDING_SHORTCUT, recording),
  checkTechStackUpdates: (): Promise<TechStackCheckResult> =>
    ipcRenderer.invoke(IPC.CHECK_TECH_STACK_UPDATES),
  setAsDefaultBrowser: (): Promise<boolean> => ipcRenderer.invoke(IPC.SET_DEFAULT_BROWSER),

  // App Self-Updater (GitHub Releases & hidden Local Package updater)
  checkAppUpdate: (): Promise<AppUpdateState> => ipcRenderer.invoke(IPC.CHECK_APP_UPDATE),
  selectLocalAppUpdate: (): Promise<AppUpdateState> =>
    ipcRenderer.invoke(IPC.SELECT_LOCAL_APP_UPDATE),
  downloadAppUpdate: (): Promise<AppUpdateState> => ipcRenderer.invoke(IPC.DOWNLOAD_APP_UPDATE),
  cancelAppUpdate: (): Promise<AppUpdateState> => ipcRenderer.invoke(IPC.CANCEL_APP_UPDATE),
  installAppUpdate: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.INSTALL_APP_UPDATE),
  openUpdateReleasePage: (preferDmg?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_UPDATE_RELEASE_PAGE, preferDmg),

  // Page element removal rules
  startElementPicker: (): Promise<void> => ipcRenderer.invoke(IPC.START_ELEMENT_PICKER),
  removePageSelector: (host: string, selector: string): Promise<void> =>
    ipcRenderer.invoke(IPC.REMOVE_PAGE_SELECTOR, host, selector),
  clearPageModifications: (host: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEAR_PAGE_MODIFICATIONS, host),

  // Inspect API (HTTP Fetch/XHR, WebSocket & Server-Sent Events)
  openApiInspector: (tabId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.OPEN_API_INSPECTOR, tabId),
  closeApiInspector: (): Promise<void> => ipcRenderer.invoke(IPC.CLOSE_API_INSPECTOR),
  getApiInspectorState: (): Promise<ApiInspectorState> =>
    ipcRenderer.invoke(IPC.GET_API_INSPECTOR_STATE),
  onApiInspectorUpdated: (cb: (state: ApiInspectorState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: ApiInspectorState): void => {
      cb(state);
    };
    ipcRenderer.on(IPC.API_INSPECTOR_UPDATED, listener);
    return () => ipcRenderer.removeListener(IPC.API_INSPECTOR_UPDATED, listener);
  },
  setApiInspectorDock: (dockSide: ApiInspectorDockSide): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_API_INSPECTOR_DOCK, dockSide),
  setApiInspectorSizeRatio: (ratio: number): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_API_INSPECTOR_SIZE_RATIO, ratio),
  setApiInspectorPaused: (paused: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_API_INSPECTOR_PAUSED, paused),
  setApiInspectorPreserveLog: (preserveLog: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.SET_API_INSPECTOR_PRESERVE_LOG, preserveLog),
  clearApiInspector: (): Promise<void> => ipcRenderer.invoke(IPC.CLEAR_API_INSPECTOR),
  getApiInspectorResponseBody: (requestId: string): Promise<ApiInspectorResponseBody> =>
    ipcRenderer.invoke(IPC.GET_API_INSPECTOR_RESPONSE_BODY, requestId)
};

export type { VelvyApi };

contextBridge.exposeInMainWorld('velvy', api);
