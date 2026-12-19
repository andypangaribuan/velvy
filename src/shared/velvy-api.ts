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
  ExtensionActionAnchor,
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
} from './types';
import type { ShortcutOverrides } from './shortcuts';

export interface InlineRenamePayload {
  targetType: 'tab' | 'pinned' | 'bookmark';
  id: string;
  spaceId: string;
}

export interface TabContextMenuPayload {
  kind: 'today' | 'pinned' | 'favorite';
  spaceId: string;
  tabId?: string;
  pinnedId?: string;
  favoriteId?: string;
}

export interface VelvySettingsPatch {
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
}

/**
 * Canonical UI-to-Browser Engine bridge contract (`window.velvy`).
 *
 * Implemented by `chromium/bridge/velvy-chromium-bridge.ts` over Chromium WebUI
 * (`chrome.send('velvy.invoke')` -> `VelvyWebUIHandler` -> `VelvyBrowserHost`).
 */
export interface VelvyApi {
  getSnapshot: () => Promise<BrowserSnapshot>;
  onSnapshotUpdated: (cb: (snapshot: BrowserSnapshot) => void) => () => void;
  onStartInlineRename: (cb: (payload: InlineRenamePayload) => void) => () => void;

  // Windows & Private Browsing
  newWindow: (initialUrl?: string) => Promise<void>;
  newPrivateWindow: (initialUrl?: string) => Promise<void>;

  // Browsing History
  getHistory: (search?: string, limit?: number) => Promise<HistoryQueryResult>;
  deleteHistoryEntry: (id: string) => Promise<boolean>;
  clearHistory: (range: HistoryClearRange) => Promise<{ removed: number }>;

  // Import & Export
  importBookmarksHtml: (spaceId?: string) => Promise<BookmarksTransferResult>;
  exportBookmarksHtml: (spaceId?: string) => Promise<BookmarksTransferResult>;
  importPasswordsCsv: () => Promise<PasswordsTransferResult>;
  exportPasswordsCsv: () => Promise<PasswordsTransferResult>;

  // Search Suggestions
  fetchSearchSuggestions: (query: string) => Promise<string[]>;

  // Tabs & Navigation
  openUrl: (
    url: string,
    target?: 'new-tab' | 'background-tab' | 'current-tab' | 'split-right',
    customTitle?: string
  ) => Promise<void>;
  activateTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  reopenClosedTab: (spaceId?: string) => Promise<void>;
  toggleMuteTab: (tabId?: string) => Promise<void>;
  printPage: (tabId?: string) => Promise<void>;
  savePageAsPdf: (tabId?: string) => Promise<void>;
  moveTabToSpace: (tabId: string, targetSpaceId: string) => Promise<void>;
  reorderTodayTabs: (spaceId: string, fromTabId: string, toTabId: string) => Promise<void>;
  renameTab: (tabId: string, name: string) => Promise<void>;
  renamePinned: (spaceId: string, pinnedId: string, name: string) => Promise<void>;
  showTabContextMenu: (payload: TabContextMenuPayload) => Promise<void>;
  reloadTab: (tabId?: string, ignoreCache?: boolean) => Promise<void>;
  stopTab: (tabId?: string) => Promise<void>;
  goBack: (tabId?: string) => Promise<void>;
  goForward: (tabId?: string) => Promise<void>;
  toggleAppMode: (tabId?: string) => Promise<void>;
  toggleKeepAlive: (tabId: string) => Promise<void>;
  sleepTab: (tabId: string) => Promise<void>;
  resetPinnedTab: (tabId: string) => Promise<void>;
  openDevTools: (tabId?: string) => Promise<void>;
  setZoom: (factor: number, tabId?: string) => Promise<void>;
  copyCurrentUrl: () => Promise<void>;
  duplicateTab: (tabId: string) => Promise<void>;
  clearTodayTabs: (spaceId: string) => Promise<void>;
  pinTab: (tabId: string) => Promise<void>;
  promoteToFavorite: (tabId: string) => Promise<void>;

  // Split View
  openSplitView: (tabIdOrUrl: string) => Promise<void>;
  closeSplitView: (pane?: 'left' | 'right') => Promise<void>;
  swapSplitPanes: () => Promise<void>;
  setSplitRatio: (ratio: number) => Promise<void>;
  focusPane: (pane: 'left' | 'right') => Promise<void>;
  beginResizeDrag: (mode: 'sidebar' | 'split') => Promise<void>;
  endResizeDrag: () => Promise<void>;

  // Sidebar
  toggleSidebar: () => Promise<void>;
  setSidebarWidth: (width: number) => Promise<void>;
  setSidebarPeek: (peeking: boolean) => Promise<void>;

  // Spaces, Favorites, Pinned
  switchSpace: (spaceId: string) => Promise<void>;
  createSpace: (input: CreateSpaceInput) => Promise<void>;
  updateSpace: (input: UpdateSpaceInput) => Promise<void>;
  deleteSpace: (spaceId: string) => Promise<void>;
  openFavorite: (spaceId: string, favoriteId: string, inSplit?: boolean) => Promise<void>;
  saveFavorite: (input: SaveFavoriteInput) => Promise<void>;
  deleteFavorite: (spaceId: string, favoriteId: string) => Promise<void>;
  reorderFavorites: (spaceId: string, fromId: string, toId: string) => Promise<void>;
  toggleFavoritesSection: (spaceId: string) => Promise<void>;
  openPinned: (spaceId: string, pinnedId: string, inSplit?: boolean) => Promise<void>;
  deletePinned: (spaceId: string, pinnedId: string) => Promise<void>;
  reorderPinnedItems: (spaceId: string, fromId: string, toId: string) => Promise<void>;
  createPinnedFolder: (spaceId: string, title: string) => Promise<void>;
  togglePinnedFolder: (spaceId: string, folderId: string) => Promise<void>;
  togglePinnedSection: (spaceId: string) => Promise<void>;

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
  ) => Promise<void>;
  updateBookmark: (
    spaceId: string,
    bookmarkId: string,
    patch: { title: string; url: string; parentId?: string | null }
  ) => Promise<void>;
  renameBookmark: (spaceId: string, bookmarkId: string, title: string) => Promise<void>;
  deleteBookmark: (spaceId: string, bookmarkId: string) => Promise<void>;
  reorderBookmarks: (spaceId: string, fromId: string, toId: string) => Promise<void>;
  createBookmarkFolder: (
    spaceId: string,
    title: string,
    parentId?: string | null
  ) => Promise<string | null>;
  toggleBookmarkFolder: (spaceId: string, folderId: string) => Promise<void>;
  setAllBookmarkFoldersCollapsed: (spaceId: string, collapsed: boolean) => Promise<void>;
  moveBookmarkItem: (
    spaceId: string,
    itemId: string,
    targetParentId: string | null,
    beforeId?: string
  ) => Promise<void>;
  showBookmarkContextMenu: (spaceId: string, bookmarkId: string) => Promise<void>;

  // Overlay & Glance
  showOverlay: (state: OverlayState) => Promise<void>;
  hideOverlay: () => Promise<void>;
  setTabSwitcherIndex: (index: number) => Promise<void>;
  commitTabSwitcher: (index?: number, inSplit?: boolean) => Promise<void>;
  openGlance: (url: string, spaceId?: string) => Promise<void>;
  closeGlance: () => Promise<void>;
  expandGlance: (inSplit?: boolean) => Promise<void>;
  glanceGoBack: () => Promise<void>;
  glanceGoForward: () => Promise<void>;
  glanceReload: (ignoreCache?: boolean) => Promise<void>;
  glanceStop: () => Promise<void>;
  glanceToggleMute: () => Promise<void>;
  glanceCopyUrl: () => Promise<void>;

  // Find
  findInPage: (query: string, forward?: boolean, findNext?: boolean) => Promise<void>;
  stopFind: () => Promise<void>;

  // Certs & Auth
  respondCertPrompt: (
    requestId: string,
    decision: 'trust-permanent' | 'trust-once' | 'deny'
  ) => Promise<void>;
  revokeTrustedCert: (host: string) => Promise<void>;
  respondAuthPrompt: (
    requestId: string,
    payload: {
      cancelled?: boolean;
      useSaved?: boolean;
      username?: string;
      password?: string;
      remember?: boolean;
    }
  ) => Promise<void>;
  respondPermissionPrompt: (
    requestId: string,
    decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
  ) => Promise<void>;
  respondExtensionPermissionPrompt: (requestId: string, granted: boolean) => Promise<void>;
  setSitePermission: (
    host: string,
    permission: SitePermissionType,
    decision: SitePermissionDecision
  ) => Promise<void>;
  revokeSitePermission: (host: string, permission: SitePermissionType) => Promise<void>;
  resetSitePermissions: (host: string) => Promise<void>;
  clearSiteData: (urlOrHost: string, spaceId?: string) => Promise<void>;
  clearSpaceData: (spaceId: string, scope: 'cache' | 'all') => Promise<void>;

  // Built-in Ad & Tracker Blocker
  updateAdBlockerConfig: (patch: Partial<AdBlockerConfig>) => Promise<void>;
  toggleAdBlockerForHost: (urlOrHost: string) => Promise<void>;
  updateAdBlockerLists: () => Promise<void>;
  showAdBlockerMenu: () => Promise<void>;

  // Prevent automatic new tabs / popups
  toggleBlockNewTabsForHost: (urlOrHost: string) => Promise<void>;
  removeBlockNewTabsHost: (host: string, list?: 'blocked' | 'allowed') => Promise<void>;
  clearBlockNewTabsHosts: (list?: 'blocked' | 'allowed') => Promise<void>;
  showBlockNewTabsMenu: () => Promise<void>;

  // Local Password Vault
  savePassword: (input: SavePasswordInput) => Promise<{ ok: boolean; error?: string }>;
  deletePassword: (id: string) => Promise<void>;
  revealPassword: (
    id: string
  ) => Promise<{ username: string; password: string; note?: string } | null>;
  copyPassword: (id: string) => Promise<boolean>;
  autofillPassword: (id: string) => Promise<boolean>;
  capturePageLogin: () => Promise<void>;
  showPasswordMenu: () => Promise<void>;
  unlockPasswordVault: () => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  lockPasswordVault: () => Promise<void>;
  respondPasswordSavePrompt: (
    requestId: string,
    payload: { action: 'save' | 'not-now' | 'never'; username?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  removeIgnoredPasswordHost: (host: string) => Promise<void>;

  // Downloads
  openDownload: (id: string) => Promise<void>;
  revealDownload: (id: string) => Promise<void>;
  cancelDownload: (id: string) => Promise<void>;
  clearDownloads: () => Promise<void>;
  chooseDownloadDir: () => Promise<{ ok: boolean; cancelled?: boolean; downloadDir?: string }>;

  // Extensions
  installExtensionId: (
    input: string
  ) => Promise<{ ok: boolean; name?: string; id?: string; error?: string }>;
  installUnpackedExtension: (dirPath?: string) => Promise<{
    ok: boolean;
    name?: string;
    id?: string;
    error?: string;
  }>;
  toggleExtension: (id: string) => Promise<void>;
  toggleExtensionPin: (id: string) => Promise<void>;
  uninstallExtension: (id: string) => Promise<void>;
  openExtensionOptions: (id: string) => Promise<void>;
  triggerExtensionAction: (
    id: string,
    anchor?: ExtensionActionAnchor,
    inspect?: boolean
  ) => Promise<{ ok: boolean; action?: string; error?: string }>;
  showExtensionMenu: (id: string) => Promise<void>;
  updateExtensions: () => Promise<void>;
  openWebStore: () => Promise<void>;

  // Config & Settings
  openConfigFile: () => Promise<void>;
  updateSettings: (patch: VelvySettingsPatch) => Promise<void>;
  setRecordingShortcut: (recording: boolean) => Promise<void>;
  checkTechStackUpdates: () => Promise<TechStackCheckResult>;
  setAsDefaultBrowser: () => Promise<boolean>;

  // App Self-Updater (GitHub Releases & hidden Local Package updater)
  checkAppUpdate: () => Promise<AppUpdateState>;
  selectLocalAppUpdate: () => Promise<AppUpdateState>;
  downloadAppUpdate: () => Promise<AppUpdateState>;
  cancelAppUpdate: () => Promise<AppUpdateState>;
  installAppUpdate: () => Promise<{ ok: boolean; error?: string }>;
  openUpdateReleasePage: (preferDmg?: boolean) => Promise<void>;

  // Page element removal rules
  startElementPicker: () => Promise<void>;
  removePageSelector: (host: string, selector: string) => Promise<void>;
  clearPageModifications: (host: string) => Promise<void>;

  // Inspect API (HTTP Fetch/XHR, WebSocket & Server-Sent Events)
  openApiInspector: (tabId?: string) => Promise<void>;
  closeApiInspector: () => Promise<void>;
  getApiInspectorState: () => Promise<ApiInspectorState>;
  onApiInspectorUpdated: (listener: (state: ApiInspectorState) => void) => () => void;
  setApiInspectorDock: (dockSide: ApiInspectorDockSide) => Promise<void>;
  setApiInspectorSizeRatio: (ratio: number) => Promise<void>;
  setApiInspectorPaused: (paused: boolean) => Promise<void>;
  setApiInspectorPreserveLog: (preserveLog: boolean) => Promise<void>;
  clearApiInspector: () => Promise<void>;
  getApiInspectorResponseBody: (requestId: string) => Promise<ApiInspectorResponseBody>;
}
