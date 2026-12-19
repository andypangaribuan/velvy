import { IPC } from '@shared/ipc';
import type {
  InlineRenamePayload,
  TabContextMenuPayload,
  VelvyApi,
  VelvySettingsPatch
} from '@shared/velvy-api';
import type {
  AdBlockerConfig,
  ApiInspectorDockSide,
  ApiInspectorResponseBody,
  ApiInspectorState,
  AppUpdateState,
  BookmarksTransferResult,
  BrowserSnapshot,
  CreateSpaceInput,
  ExtensionActionAnchor,
  HistoryClearRange,
  HistoryQueryResult,
  OverlayState,
  PasswordsTransferResult,
  SaveFavoriteInput,
  SavePasswordInput,
  SitePermissionDecision,
  SitePermissionType,
  TechStackCheckResult,
  UpdateSpaceInput
} from '@shared/types';

/**
 * Chromium WebUI transport shim implementing the exact `VelvyApi` contract (`window.velvy`).
 *
 * Inside the Chromium host (`chrome://velvy-shell/` and `chrome://velvy-overlay/`),
 * `velvy_webui_handler.cc` listens for `chrome.send('velvy.invoke', [callId, channel, args])`
 * and resolves calls via `window.__velvyResolve(callId, ok, resultOrError)`.
 * Native push events (snapshots, inline rename triggers) arrive via `window.__velvyEmit(channel, payload)`.
 */

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

interface ChromiumWebUiChrome {
  send?: (messageName: string, args?: unknown[]) => void;
}

declare global {
  interface Window {
    __velvyResolve?: (callId: number, ok: boolean, payload: unknown) => void;
    __velvyEmit?: (channel: string, payload: unknown) => void;
  }
}

let nextCallId = 1;
const pendingCalls = new Map<number, PendingCall>();
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();

function invokeNative<T = void>(channel: string, ...args: unknown[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const webUiChrome = (window as unknown as { chrome?: ChromiumWebUiChrome }).chrome;
    const send = webUiChrome?.send;
    if (typeof send !== 'function') {
      reject(new Error(`[velvy-chromium] chrome.send unavailable for channel "${channel}"`));
      return;
    }
    const callId = nextCallId++;
    pendingCalls.set(callId, {
      resolve: (v) => resolve(v as T),
      reject
    });
    send('velvy.invoke', [callId, channel, args]);
  });
}

function subscribeNative<T>(channel: string, cb: (payload: T) => void): () => void {
  let set = eventListeners.get(channel);
  if (!set) {
    set = new Set();
    eventListeners.set(channel, set);
  }
  const wrapped = (payload: unknown): void => cb(payload as T);
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
  };
}

window.__velvyResolve = (callId: number, ok: boolean, payload: unknown): void => {
  const pending = pendingCalls.get(callId);
  if (!pending) return;
  pendingCalls.delete(callId);
  if (ok) {
    pending.resolve(payload);
  } else {
    pending.reject(new Error(typeof payload === 'string' ? payload : 'Chromium host call failed'));
  }
};

window.__velvyEmit = (channel: string, payload: unknown): void => {
  const listeners = eventListeners.get(channel);
  if (!listeners) return;
  for (const fn of listeners) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`[velvy-chromium] Listener error on "${channel}":`, err);
    }
  }
};

export const chromiumVelvyApi: VelvyApi = {
  getSnapshot: (): Promise<BrowserSnapshot> => invokeNative<BrowserSnapshot>(IPC.GET_SNAPSHOT),
  onSnapshotUpdated: (cb: (snapshot: BrowserSnapshot) => void): (() => void) =>
    subscribeNative<BrowserSnapshot>(IPC.SNAPSHOT_UPDATED, cb),
  onStartInlineRename: (cb: (payload: InlineRenamePayload) => void): (() => void) =>
    subscribeNative<InlineRenamePayload>(IPC.START_INLINE_RENAME, cb),

  // Windows & Private Browsing
  newWindow: (initialUrl?: string): Promise<void> => invokeNative(IPC.NEW_WINDOW, initialUrl),
  newPrivateWindow: (initialUrl?: string): Promise<void> =>
    invokeNative(IPC.NEW_PRIVATE_WINDOW, initialUrl),

  // Browsing History
  getHistory: (search?: string, limit?: number): Promise<HistoryQueryResult> =>
    invokeNative<HistoryQueryResult>(IPC.GET_HISTORY, search, limit),
  deleteHistoryEntry: (id: string): Promise<boolean> =>
    invokeNative<boolean>(IPC.DELETE_HISTORY_ENTRY, id),
  clearHistory: (range: HistoryClearRange): Promise<{ removed: number }> =>
    invokeNative<{ removed: number }>(IPC.CLEAR_HISTORY, range),

  // Import & Export
  importBookmarksHtml: (spaceId?: string): Promise<BookmarksTransferResult> =>
    invokeNative<BookmarksTransferResult>(IPC.IMPORT_BOOKMARKS_HTML, spaceId),
  exportBookmarksHtml: (spaceId?: string): Promise<BookmarksTransferResult> =>
    invokeNative<BookmarksTransferResult>(IPC.EXPORT_BOOKMARKS_HTML, spaceId),
  importPasswordsCsv: (): Promise<PasswordsTransferResult> =>
    invokeNative<PasswordsTransferResult>(IPC.IMPORT_PASSWORDS_CSV),
  exportPasswordsCsv: (): Promise<PasswordsTransferResult> =>
    invokeNative<PasswordsTransferResult>(IPC.EXPORT_PASSWORDS_CSV),

  // Search Suggestions
  fetchSearchSuggestions: (query: string): Promise<string[]> =>
    invokeNative<string[]>(IPC.FETCH_SEARCH_SUGGESTIONS, query),

  // Tabs & Navigation
  openUrl: (
    url: string,
    target?: 'new-tab' | 'background-tab' | 'current-tab' | 'split-right',
    customTitle?: string
  ): Promise<void> =>
    customTitle
      ? invokeNative(IPC.OPEN_URL, url, target ?? 'new-tab', customTitle)
      : invokeNative(IPC.OPEN_URL, url, target),
  activateTab: (tabId: string): Promise<void> => invokeNative(IPC.ACTIVATE_TAB, tabId),
  closeTab: (tabId: string): Promise<void> => invokeNative(IPC.CLOSE_TAB, tabId),
  reopenClosedTab: (spaceId?: string): Promise<void> =>
    invokeNative(IPC.REOPEN_CLOSED_TAB, spaceId),
  toggleMuteTab: (tabId?: string): Promise<void> => invokeNative(IPC.TOGGLE_MUTE_TAB, tabId),
  printPage: (tabId?: string): Promise<void> => invokeNative(IPC.PRINT_PAGE, tabId),
  savePageAsPdf: (tabId?: string): Promise<void> => invokeNative(IPC.SAVE_PAGE_AS_PDF, tabId),
  moveTabToSpace: (tabId: string, targetSpaceId: string): Promise<void> =>
    invokeNative(IPC.MOVE_TAB_TO_SPACE, tabId, targetSpaceId),
  reorderTodayTabs: (spaceId: string, fromTabId: string, toTabId: string): Promise<void> =>
    invokeNative(IPC.REORDER_TODAY_TABS, spaceId, fromTabId, toTabId),
  renameTab: (tabId: string, name: string): Promise<void> =>
    invokeNative(IPC.RENAME_TAB, tabId, name),
  renamePinned: (spaceId: string, pinnedId: string, name: string): Promise<void> =>
    invokeNative(IPC.RENAME_PINNED, spaceId, pinnedId, name),
  showTabContextMenu: (payload: TabContextMenuPayload): Promise<void> =>
    invokeNative(IPC.SHOW_TAB_CONTEXT_MENU, payload),
  reloadTab: (tabId?: string, ignoreCache?: boolean): Promise<void> =>
    invokeNative(IPC.RELOAD_TAB, tabId, ignoreCache),
  stopTab: (tabId?: string): Promise<void> => invokeNative(IPC.STOP_TAB, tabId),
  goBack: (tabId?: string): Promise<void> => invokeNative(IPC.GO_BACK, tabId),
  goForward: (tabId?: string): Promise<void> => invokeNative(IPC.GO_FORWARD, tabId),
  toggleAppMode: (tabId?: string): Promise<void> => invokeNative(IPC.TOGGLE_APP_MODE, tabId),
  toggleKeepAlive: (tabId: string): Promise<void> => invokeNative(IPC.TOGGLE_KEEP_ALIVE, tabId),
  sleepTab: (tabId: string): Promise<void> => invokeNative(IPC.SLEEP_TAB, tabId),
  resetPinnedTab: (tabId: string): Promise<void> => invokeNative(IPC.RESET_PINNED_TAB, tabId),
  openDevTools: (tabId?: string): Promise<void> => invokeNative(IPC.OPEN_DEVTOOLS, tabId),
  setZoom: (factor: number, tabId?: string): Promise<void> =>
    invokeNative(IPC.SET_ZOOM, factor, tabId),
  copyCurrentUrl: (): Promise<void> => invokeNative(IPC.COPY_CURRENT_URL),
  duplicateTab: (tabId: string): Promise<void> => invokeNative(IPC.DUPLICATE_TAB, tabId),
  clearTodayTabs: (spaceId: string): Promise<void> => invokeNative(IPC.CLEAR_TODAY_TABS, spaceId),
  pinTab: (tabId: string): Promise<void> => invokeNative(IPC.PIN_TAB, tabId),
  promoteToFavorite: (tabId: string): Promise<void> => invokeNative(IPC.PROMOTE_TO_FAVORITE, tabId),

  // Split View
  openSplitView: (tabIdOrUrl: string): Promise<void> => invokeNative(IPC.OPEN_SPLIT_VIEW, tabIdOrUrl),
  closeSplitView: (pane?: 'left' | 'right'): Promise<void> =>
    invokeNative(IPC.CLOSE_SPLIT_VIEW, pane),
  swapSplitPanes: (): Promise<void> => invokeNative(IPC.SWAP_SPLIT_PANES),
  setSplitRatio: (ratio: number): Promise<void> => invokeNative(IPC.SET_SPLIT_RATIO, ratio),
  focusPane: (pane: 'left' | 'right'): Promise<void> => invokeNative(IPC.FOCUS_PANE, pane),
  beginResizeDrag: (mode: 'sidebar' | 'split'): Promise<void> =>
    invokeNative(IPC.BEGIN_RESIZE_DRAG, mode),
  endResizeDrag: (): Promise<void> => invokeNative(IPC.END_RESIZE_DRAG),

  // Sidebar
  toggleSidebar: (): Promise<void> => invokeNative(IPC.TOGGLE_SIDEBAR),
  setSidebarWidth: (width: number): Promise<void> => invokeNative(IPC.SET_SIDEBAR_WIDTH, width),
  setSidebarPeek: (peeking: boolean): Promise<void> => invokeNative(IPC.SET_SIDEBAR_PEEK, peeking),

  // Spaces, Favorites, Pinned
  switchSpace: (spaceId: string): Promise<void> => invokeNative(IPC.SWITCH_SPACE, spaceId),
  createSpace: (input: CreateSpaceInput): Promise<void> => invokeNative(IPC.CREATE_SPACE, input),
  updateSpace: (input: UpdateSpaceInput): Promise<void> => invokeNative(IPC.UPDATE_SPACE, input),
  deleteSpace: (spaceId: string): Promise<void> => invokeNative(IPC.DELETE_SPACE, spaceId),
  openFavorite: (spaceId: string, favoriteId: string, inSplit?: boolean): Promise<void> =>
    invokeNative(IPC.OPEN_FAVORITE, spaceId, favoriteId, inSplit),
  saveFavorite: (input: SaveFavoriteInput): Promise<void> => invokeNative(IPC.SAVE_FAVORITE, input),
  deleteFavorite: (spaceId: string, favoriteId: string): Promise<void> =>
    invokeNative(IPC.DELETE_FAVORITE, spaceId, favoriteId),
  reorderFavorites: (spaceId: string, fromId: string, toId: string): Promise<void> =>
    invokeNative(IPC.REORDER_FAVORITES, spaceId, fromId, toId),
  toggleFavoritesSection: (spaceId: string): Promise<void> =>
    invokeNative(IPC.TOGGLE_FAVORITES_SECTION, spaceId),
  openPinned: (spaceId: string, pinnedId: string, inSplit?: boolean): Promise<void> =>
    invokeNative(IPC.OPEN_PINNED, spaceId, pinnedId, inSplit),
  deletePinned: (spaceId: string, pinnedId: string): Promise<void> =>
    invokeNative(IPC.DELETE_PINNED, spaceId, pinnedId),
  reorderPinnedItems: (spaceId: string, fromId: string, toId: string): Promise<void> =>
    invokeNative(IPC.REORDER_PINNED_ITEMS, spaceId, fromId, toId),
  createPinnedFolder: (spaceId: string, title: string): Promise<void> =>
    invokeNative(IPC.CREATE_PINNED_FOLDER, spaceId, title),
  togglePinnedFolder: (spaceId: string, folderId: string): Promise<void> =>
    invokeNative(IPC.TOGGLE_PINNED_FOLDER, spaceId, folderId),
  togglePinnedSection: (spaceId: string): Promise<void> =>
    invokeNative(IPC.TOGGLE_PINNED_SECTION, spaceId),

  // Bookmarks
  addBookmark: (
    spaceId: string,
    input: {
      title: string;
      url: string;
      iconUrl?: string;
      parentId?: string | null;
      customTitle?: string;
    }
  ): Promise<void> => invokeNative(IPC.ADD_BOOKMARK, spaceId, input),
  updateBookmark: (
    spaceId: string,
    bookmarkId: string,
    patch: { title: string; url: string; parentId?: string | null }
  ): Promise<void> => invokeNative(IPC.UPDATE_BOOKMARK, spaceId, bookmarkId, patch),
  renameBookmark: (spaceId: string, bookmarkId: string, title: string): Promise<void> =>
    invokeNative(IPC.RENAME_BOOKMARK, spaceId, bookmarkId, title),
  deleteBookmark: (spaceId: string, bookmarkId: string): Promise<void> =>
    invokeNative(IPC.DELETE_BOOKMARK, spaceId, bookmarkId),
  reorderBookmarks: (spaceId: string, fromId: string, toId: string): Promise<void> =>
    invokeNative(IPC.REORDER_BOOKMARKS, spaceId, fromId, toId),
  createBookmarkFolder: (
    spaceId: string,
    title: string,
    parentId?: string | null
  ): Promise<string | null> =>
    invokeNative<string | null>(IPC.CREATE_BOOKMARK_FOLDER, spaceId, title, parentId ?? null),
  toggleBookmarkFolder: (spaceId: string, folderId: string): Promise<void> =>
    invokeNative(IPC.TOGGLE_BOOKMARK_FOLDER, spaceId, folderId),
  setAllBookmarkFoldersCollapsed: (spaceId: string, collapsed: boolean): Promise<void> =>
    invokeNative(IPC.SET_ALL_BOOKMARK_FOLDERS_COLLAPSED, spaceId, collapsed),
  moveBookmarkItem: (
    spaceId: string,
    itemId: string,
    targetParentId: string | null,
    beforeId?: string
  ): Promise<void> =>
    invokeNative(IPC.MOVE_BOOKMARK_ITEM, spaceId, itemId, targetParentId, beforeId),
  showBookmarkContextMenu: (spaceId: string, bookmarkId: string): Promise<void> =>
    invokeNative(IPC.SHOW_BOOKMARK_CONTEXT_MENU, spaceId, bookmarkId),

  // Overlay & Glance
  showOverlay: (state: OverlayState): Promise<void> => invokeNative(IPC.SHOW_OVERLAY, state),
  hideOverlay: (): Promise<void> => invokeNative(IPC.HIDE_OVERLAY),
  setTabSwitcherIndex: (index: number): Promise<void> =>
    invokeNative(IPC.SET_TAB_SWITCHER_INDEX, index),
  commitTabSwitcher: (index?: number, inSplit?: boolean): Promise<void> =>
    invokeNative(IPC.COMMIT_TAB_SWITCHER, index, inSplit),
  openGlance: (url: string, spaceId?: string): Promise<void> =>
    invokeNative(IPC.OPEN_GLANCE, url, spaceId),
  closeGlance: (): Promise<void> => invokeNative(IPC.CLOSE_GLANCE),
  expandGlance: (inSplit?: boolean): Promise<void> => invokeNative(IPC.EXPAND_GLANCE, inSplit),
  glanceGoBack: (): Promise<void> => invokeNative(IPC.GLANCE_GO_BACK),
  glanceGoForward: (): Promise<void> => invokeNative(IPC.GLANCE_GO_FORWARD),
  glanceReload: (ignoreCache?: boolean): Promise<void> =>
    invokeNative(IPC.GLANCE_RELOAD, ignoreCache),
  glanceStop: (): Promise<void> => invokeNative(IPC.GLANCE_STOP),
  glanceToggleMute: (): Promise<void> => invokeNative(IPC.GLANCE_TOGGLE_MUTE),
  glanceCopyUrl: (): Promise<void> => invokeNative(IPC.GLANCE_COPY_URL),

  // Find
  findInPage: (query: string, forward?: boolean, findNext?: boolean): Promise<void> =>
    invokeNative(IPC.FIND_IN_PAGE, query, forward, findNext),
  stopFind: (): Promise<void> => invokeNative(IPC.STOP_FIND),

  // Certs & Auth
  respondCertPrompt: (
    requestId: string,
    decision: 'trust-permanent' | 'trust-once' | 'deny'
  ): Promise<void> => invokeNative(IPC.RESPOND_CERT_PROMPT, requestId, decision),
  revokeTrustedCert: (host: string): Promise<void> => invokeNative(IPC.REVOKE_TRUSTED_CERT, host),
  respondAuthPrompt: (
    requestId: string,
    payload: {
      cancelled?: boolean;
      useSaved?: boolean;
      username?: string;
      password?: string;
      remember?: boolean;
    }
  ): Promise<void> => invokeNative(IPC.RESPOND_AUTH_PROMPT, requestId, payload),
  respondPermissionPrompt: (
    requestId: string,
    decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
  ): Promise<void> => invokeNative(IPC.RESPOND_PERMISSION_PROMPT, requestId, decision),
  respondExtensionPermissionPrompt: (requestId: string, granted: boolean): Promise<void> =>
    invokeNative(IPC.RESPOND_EXTENSION_PERMISSION_PROMPT, requestId, granted),
  setSitePermission: (
    host: string,
    permission: SitePermissionType,
    decision: SitePermissionDecision
  ): Promise<void> => invokeNative(IPC.SET_SITE_PERMISSION, host, permission, decision),
  revokeSitePermission: (host: string, permission: SitePermissionType): Promise<void> =>
    invokeNative(IPC.REVOKE_SITE_PERMISSION, host, permission),
  resetSitePermissions: (host: string): Promise<void> =>
    invokeNative(IPC.RESET_SITE_PERMISSIONS, host),
  clearSiteData: (urlOrHost: string, spaceId?: string): Promise<void> =>
    invokeNative(IPC.CLEAR_SITE_DATA, urlOrHost, spaceId),
  clearSpaceData: (spaceId: string, scope: 'cache' | 'all'): Promise<void> =>
    invokeNative(IPC.CLEAR_SPACE_DATA, spaceId, scope),

  // Built-in Ad & Tracker Blocker
  updateAdBlockerConfig: (patch: Partial<AdBlockerConfig>): Promise<void> =>
    invokeNative(IPC.ADBLOCKER_UPDATE_CONFIG, patch),
  toggleAdBlockerForHost: (urlOrHost: string): Promise<void> =>
    invokeNative(IPC.ADBLOCKER_TOGGLE_HOST, urlOrHost),
  updateAdBlockerLists: (): Promise<void> => invokeNative(IPC.ADBLOCKER_UPDATE_LISTS),
  showAdBlockerMenu: (): Promise<void> => invokeNative(IPC.SHOW_ADBLOCKER_MENU),

  // Prevent automatic new tabs / popups
  toggleBlockNewTabsForHost: (urlOrHost: string): Promise<void> =>
    invokeNative(IPC.TOGGLE_BLOCK_NEW_TABS_HOST, urlOrHost),
  removeBlockNewTabsHost: (host: string, list?: 'blocked' | 'allowed'): Promise<void> =>
    invokeNative(IPC.REMOVE_BLOCK_NEW_TABS_HOST, host, list),
  clearBlockNewTabsHosts: (list?: 'blocked' | 'allowed'): Promise<void> =>
    invokeNative(IPC.CLEAR_BLOCK_NEW_TABS_HOSTS, list),
  showBlockNewTabsMenu: (): Promise<void> => invokeNative(IPC.SHOW_BLOCK_NEW_TABS_MENU),

  // Local Password Vault
  savePassword: (input: SavePasswordInput): Promise<{ ok: boolean; error?: string }> =>
    invokeNative<{ ok: boolean; error?: string }>(IPC.SAVE_PASSWORD, input),
  deletePassword: (id: string): Promise<void> => invokeNative(IPC.DELETE_PASSWORD, id),
  revealPassword: (
    id: string
  ): Promise<{ username: string; password: string; note?: string } | null> =>
    invokeNative<{ username: string; password: string; note?: string } | null>(
      IPC.REVEAL_PASSWORD,
      id
    ),
  copyPassword: (id: string): Promise<boolean> => invokeNative<boolean>(IPC.COPY_PASSWORD, id),
  autofillPassword: (id: string): Promise<boolean> =>
    invokeNative<boolean>(IPC.AUTOFILL_PASSWORD, id),
  capturePageLogin: (): Promise<void> => invokeNative(IPC.CAPTURE_PAGE_LOGIN),
  showPasswordMenu: (): Promise<void> => invokeNative(IPC.SHOW_PASSWORD_MENU),
  unlockPasswordVault: (): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> =>
    invokeNative<{ ok: boolean; cancelled?: boolean; error?: string }>(IPC.UNLOCK_PASSWORD_VAULT),
  lockPasswordVault: (): Promise<void> => invokeNative(IPC.LOCK_PASSWORD_VAULT),
  respondPasswordSavePrompt: (
    requestId: string,
    payload: { action: 'save' | 'not-now' | 'never'; username?: string }
  ): Promise<{ ok: boolean; error?: string }> =>
    invokeNative<{ ok: boolean; error?: string }>(
      IPC.RESPOND_PASSWORD_SAVE_PROMPT,
      requestId,
      payload
    ),
  removeIgnoredPasswordHost: (host: string): Promise<void> =>
    invokeNative(IPC.REMOVE_IGNORED_PASSWORD_HOST, host),

  // Downloads
  openDownload: (id: string): Promise<void> => invokeNative(IPC.OPEN_DOWNLOAD, id),
  revealDownload: (id: string): Promise<void> => invokeNative(IPC.REVEAL_DOWNLOAD, id),
  cancelDownload: (id: string): Promise<void> => invokeNative(IPC.CANCEL_DOWNLOAD, id),
  clearDownloads: (): Promise<void> => invokeNative(IPC.CLEAR_DOWNLOADS),
  chooseDownloadDir: (): Promise<{ ok: boolean; cancelled?: boolean; downloadDir?: string }> =>
    invokeNative<{ ok: boolean; cancelled?: boolean; downloadDir?: string }>(
      IPC.CHOOSE_DOWNLOAD_DIR
    ),

  // Extensions
  installExtensionId: (
    input: string
  ): Promise<{ ok: boolean; name?: string; id?: string; error?: string }> =>
    invokeNative<{ ok: boolean; name?: string; id?: string; error?: string }>(
      IPC.INSTALL_EXTENSION_ID,
      input
    ),
  installUnpackedExtension: (
    dirPath?: string
  ): Promise<{
    ok: boolean;
    name?: string;
    id?: string;
    error?: string;
  }> =>
    invokeNative<{ ok: boolean; name?: string; id?: string; error?: string }>(
      IPC.INSTALL_UNPACKED_EXTENSION,
      dirPath
    ),
  toggleExtension: (id: string): Promise<void> => invokeNative(IPC.TOGGLE_EXTENSION, id),
  toggleExtensionPin: (id: string): Promise<void> => invokeNative(IPC.TOGGLE_EXTENSION_PIN, id),
  uninstallExtension: (id: string): Promise<void> => invokeNative(IPC.UNINSTALL_EXTENSION, id),
  openExtensionOptions: (id: string): Promise<void> => invokeNative(IPC.OPEN_EXTENSION_OPTIONS, id),
  triggerExtensionAction: (
    id: string,
    anchor?: ExtensionActionAnchor,
    inspect?: boolean
  ): Promise<{ ok: boolean; action?: string; error?: string }> =>
    invokeNative<{ ok: boolean; action?: string; error?: string }>(
      IPC.TRIGGER_EXTENSION_ACTION,
      id,
      anchor,
      inspect
    ),
  showExtensionMenu: (id: string): Promise<void> => invokeNative(IPC.SHOW_EXTENSION_MENU, id),
  updateExtensions: (): Promise<void> => invokeNative(IPC.UPDATE_EXTENSIONS),
  openWebStore: (): Promise<void> => invokeNative(IPC.OPEN_WEB_STORE),

  // Config & Settings
  openConfigFile: (): Promise<void> => invokeNative(IPC.OPEN_CONFIG_FILE),
  updateSettings: (patch: VelvySettingsPatch): Promise<void> =>
    invokeNative(IPC.UPDATE_SETTINGS, patch),
  setRecordingShortcut: (recording: boolean): Promise<void> =>
    invokeNative(IPC.SET_RECORDING_SHORTCUT, recording),
  checkTechStackUpdates: (): Promise<TechStackCheckResult> =>
    invokeNative<TechStackCheckResult>(IPC.CHECK_TECH_STACK_UPDATES),
  setAsDefaultBrowser: (): Promise<boolean> => invokeNative<boolean>(IPC.SET_DEFAULT_BROWSER),

  // App Self-Updater (GitHub Releases & hidden Local Package updater)
  checkAppUpdate: (): Promise<AppUpdateState> => invokeNative<AppUpdateState>(IPC.CHECK_APP_UPDATE),
  selectLocalAppUpdate: (): Promise<AppUpdateState> =>
    invokeNative<AppUpdateState>(IPC.SELECT_LOCAL_APP_UPDATE),
  downloadAppUpdate: (): Promise<AppUpdateState> =>
    invokeNative<AppUpdateState>(IPC.DOWNLOAD_APP_UPDATE),
  cancelAppUpdate: (): Promise<AppUpdateState> =>
    invokeNative<AppUpdateState>(IPC.CANCEL_APP_UPDATE),
  installAppUpdate: (): Promise<{ ok: boolean; error?: string }> =>
    invokeNative<{ ok: boolean; error?: string }>(IPC.INSTALL_APP_UPDATE),
  openUpdateReleasePage: (preferDmg?: boolean): Promise<void> =>
    invokeNative(IPC.OPEN_UPDATE_RELEASE_PAGE, preferDmg),

  // Page element removal rules
  startElementPicker: (): Promise<void> => invokeNative(IPC.START_ELEMENT_PICKER),
  removePageSelector: (host: string, selector: string): Promise<void> =>
    invokeNative(IPC.REMOVE_PAGE_SELECTOR, host, selector),
  clearPageModifications: (host: string): Promise<void> =>
    invokeNative(IPC.CLEAR_PAGE_MODIFICATIONS, host),

  // Inspect API (HTTP Fetch/XHR, WebSocket & Server-Sent Events)
  openApiInspector: (tabId?: string): Promise<void> => invokeNative(IPC.OPEN_API_INSPECTOR, tabId),
  closeApiInspector: (): Promise<void> => invokeNative(IPC.CLOSE_API_INSPECTOR),
  getApiInspectorState: (): Promise<ApiInspectorState> =>
    invokeNative<ApiInspectorState>(IPC.GET_API_INSPECTOR_STATE),
  onApiInspectorUpdated: (cb: (state: ApiInspectorState) => void): (() => void) =>
    subscribeNative<ApiInspectorState>(IPC.API_INSPECTOR_UPDATED, cb),
  setApiInspectorDock: (dockSide: ApiInspectorDockSide): Promise<void> =>
    invokeNative(IPC.SET_API_INSPECTOR_DOCK, dockSide),
  setApiInspectorSizeRatio: (ratio: number): Promise<void> =>
    invokeNative(IPC.SET_API_INSPECTOR_SIZE_RATIO, ratio),
  setApiInspectorPaused: (paused: boolean): Promise<void> =>
    invokeNative(IPC.SET_API_INSPECTOR_PAUSED, paused),
  setApiInspectorPreserveLog: (preserveLog: boolean): Promise<void> =>
    invokeNative(IPC.SET_API_INSPECTOR_PRESERVE_LOG, preserveLog),
  clearApiInspector: (): Promise<void> => invokeNative(IPC.CLEAR_API_INSPECTOR),
  getApiInspectorResponseBody: (requestId: string): Promise<ApiInspectorResponseBody> =>
    invokeNative<ApiInspectorResponseBody>(IPC.GET_API_INSPECTOR_RESPONSE_BODY, requestId)
};

// Expose globally on `window.velvy` inside Chromium WebUI contexts
if (typeof window !== 'undefined' && !window.velvy) {
  window.velvy = chromiumVelvyApi;
}
