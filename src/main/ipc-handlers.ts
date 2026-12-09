import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/ipc';
import type {
  AdBlockerConfig,
  AppIconId,
  CreateSpaceInput,
  HistoryClearRange,
  OverlayState,
  SaveFavoriteInput,
  SavePasswordInput,
  SearchEngineId,
  SitePermissionType,
  SpaceRoutingRule,
  ThemeMode,
  UpdateSpaceInput
} from '@shared/types';
import type { ShortcutOverrides } from '@shared/shortcuts';
import type { BrowserController } from './browser-controller';
import type { WindowManager } from './window-manager';

export function registerIpcHandlers(windowManager: WindowManager): void {
  // Enforce that only Velvy's trusted internal Shell & Overlay WebContents (mainFrame)
  // may invoke IPC handlers, routing each call to the exact owning BrowserController window.
  const handleUi = <Args extends unknown[], Result>(
    channel: string,
    handler: (controller: BrowserController, event: IpcMainInvokeEvent, ...args: Args) => Result
  ): void => {
    ipcMain.handle(channel, (event, ...args) => {
      const controller = windowManager.getControllerForUiWebContents(event.sender);
      if (!controller || event.senderFrame !== event.sender.mainFrame) {
        throw new Error(`Unauthorized IPC sender for channel ${channel}`);
      }
      return handler(controller, event, ...(args as Args));
    });
  };

  handleUi(IPC.GET_SNAPSHOT, (controller) => controller.getSnapshot());

  // Windows & Private Browsing
  handleUi(IPC.NEW_WINDOW, (controller, _e, initialUrl?: string) =>
    controller.openNewWindow(typeof initialUrl === 'string' ? initialUrl : undefined)
  );
  handleUi(IPC.NEW_PRIVATE_WINDOW, (controller, _e, initialUrl?: string) =>
    controller.openNewPrivateWindow(typeof initialUrl === 'string' ? initialUrl : undefined)
  );

  // Browsing History
  handleUi(IPC.GET_HISTORY, (controller, _e, search?: string, limit?: number) =>
    controller.getHistory(
      typeof search === 'string' ? search : '',
      typeof limit === 'number' && Number.isFinite(limit) ? limit : 300
    )
  );
  handleUi(IPC.DELETE_HISTORY_ENTRY, (controller, _e, id: string) =>
    typeof id === 'string' ? controller.deleteHistoryEntry(id) : false
  );
  handleUi(IPC.CLEAR_HISTORY, (controller, _e, range: HistoryClearRange) => {
    const valid: HistoryClearRange =
      range === 'hour' || range === 'today' || range === 'week' || range === 'all' ? range : 'hour';
    return controller.clearHistory(valid);
  });

  // Import & Export
  handleUi(IPC.IMPORT_BOOKMARKS_HTML, (controller, _e, spaceId?: string) =>
    controller.importBookmarksHtml(typeof spaceId === 'string' ? spaceId : undefined)
  );
  handleUi(IPC.EXPORT_BOOKMARKS_HTML, (controller, _e, spaceId?: string) =>
    controller.exportBookmarksHtml(typeof spaceId === 'string' ? spaceId : undefined)
  );
  handleUi(IPC.IMPORT_PASSWORDS_CSV, (controller) => controller.importPasswordsCsv());
  handleUi(IPC.EXPORT_PASSWORDS_CSV, (controller) => controller.exportPasswordsCsv());

  // Search Suggestions
  handleUi(IPC.FETCH_SEARCH_SUGGESTIONS, (controller, _e, query: string) =>
    typeof query === 'string' ? controller.fetchSearchSuggestions(query) : Promise.resolve([])
  );

  // Tabs & navigation
  handleUi(
    IPC.OPEN_URL,
    (
      controller,
      _e,
      url: string,
      target?: 'new-tab' | 'background-tab' | 'current-tab' | 'split-right'
    ) => controller.openUrl(url, target)
  );
  handleUi(IPC.ACTIVATE_TAB, (controller, _e, tabId: string) => controller.activateTab(tabId));
  handleUi(IPC.CLOSE_TAB, (controller, _e, tabId: string) => controller.closeTab(tabId));
  handleUi(IPC.REOPEN_CLOSED_TAB, (controller, _e, spaceId?: string) =>
    controller.reopenClosedTab(spaceId)
  );
  handleUi(IPC.TOGGLE_MUTE_TAB, (controller, _e, tabId?: string) =>
    controller.toggleMuteTab(tabId)
  );
  handleUi(IPC.PRINT_PAGE, (controller, _e, tabId?: string) => controller.printPage(tabId));
  handleUi(IPC.SAVE_PAGE_AS_PDF, (controller, _e, tabId?: string) =>
    controller.savePageAsPdf(tabId)
  );
  handleUi(IPC.MOVE_TAB_TO_SPACE, (controller, _e, tabId: string, targetSpaceId: string) =>
    controller.moveTabToSpace(tabId, targetSpaceId)
  );
  handleUi(
    IPC.REORDER_TODAY_TABS,
    (controller, _e, spaceId: string, fromTabId: string, toTabId: string) =>
      controller.reorderTodayTabs(spaceId, fromTabId, toTabId)
  );
  handleUi(IPC.RENAME_TAB, (controller, _e, tabId: string, name: string) =>
    controller.renameTab(tabId, name)
  );
  handleUi(IPC.RENAME_PINNED, (controller, _e, spaceId: string, pinnedId: string, name: string) =>
    controller.renamePinned(spaceId, pinnedId, name)
  );
  handleUi(
    IPC.SHOW_TAB_CONTEXT_MENU,
    (
      controller,
      _e,
      payload: {
        kind: 'today' | 'pinned' | 'favorite';
        spaceId: string;
        tabId?: string;
        pinnedId?: string;
        favoriteId?: string;
      }
    ) => controller.showSidebarItemContextMenu(payload)
  );
  handleUi(IPC.RELOAD_TAB, (controller, _e, tabId?: string, ignoreCache?: boolean) =>
    controller.reloadTab(tabId, Boolean(ignoreCache))
  );
  handleUi(IPC.GO_BACK, (controller, _e, tabId?: string) => controller.goBack(tabId));
  handleUi(IPC.GO_FORWARD, (controller, _e, tabId?: string) => controller.goForward(tabId));
  handleUi(IPC.TOGGLE_APP_MODE, (controller, _e, tabId?: string) =>
    controller.toggleAppMode(tabId)
  );
  handleUi(IPC.TOGGLE_KEEP_ALIVE, (controller, _e, tabId: string) =>
    controller.toggleKeepAlive(tabId)
  );
  handleUi(IPC.SLEEP_TAB, (controller, _e, tabId: string) => controller.sleepTab(tabId));
  handleUi(IPC.RESET_PINNED_TAB, (controller, _e, tabId: string) =>
    controller.resetPinnedTab(tabId)
  );
  handleUi(IPC.OPEN_DEVTOOLS, (controller, _e, tabId?: string) => controller.openDevTools(tabId));
  handleUi(IPC.SET_ZOOM, (controller, _e, factor: number, tabId?: string) => {
    if (typeof factor === 'number' && Number.isFinite(factor)) {
      controller.setZoom(factor, tabId);
    }
  });
  handleUi(IPC.COPY_CURRENT_URL, (controller) => controller.copyCurrentUrl());
  handleUi(IPC.DUPLICATE_TAB, (controller, _e, tabId: string) => controller.duplicateTab(tabId));
  handleUi(IPC.CLEAR_TODAY_TABS, (controller, _e, spaceId: string) =>
    controller.clearTodayTabs(spaceId)
  );
  handleUi(IPC.PIN_TAB, (controller, _e, tabId: string) => controller.pinTab(tabId));
  handleUi(IPC.PROMOTE_TO_FAVORITE, (controller, _e, tabId: string) =>
    controller.promoteToFavorite(tabId)
  );

  // Split view
  handleUi(IPC.OPEN_SPLIT_VIEW, (controller, _e, tabIdOrUrl: string) =>
    controller.openSplitView(tabIdOrUrl)
  );
  handleUi(IPC.CLOSE_SPLIT_VIEW, (controller, _e, pane?: 'left' | 'right') =>
    controller.closeSplitView(pane)
  );
  handleUi(IPC.SWAP_SPLIT_PANES, (controller) => controller.swapSplitPanes());
  handleUi(IPC.SET_SPLIT_RATIO, (controller, _e, ratio: number) => {
    if (typeof ratio === 'number' && Number.isFinite(ratio)) {
      controller.setSplitRatio(ratio);
    }
  });
  handleUi(IPC.FOCUS_PANE, (controller, _e, pane: 'left' | 'right') =>
    controller.focusPane(pane)
  );
  handleUi(IPC.BEGIN_RESIZE_DRAG, (controller, _e, mode: 'sidebar' | 'split') =>
    controller.setDraggingResize(mode)
  );
  handleUi(IPC.END_RESIZE_DRAG, (controller) => controller.setDraggingResize(null));

  // Sidebar
  handleUi(IPC.TOGGLE_SIDEBAR, (controller) => controller.toggleSidebar());
  handleUi(IPC.SET_SIDEBAR_WIDTH, (controller, _e, width: number) => {
    if (typeof width === 'number' && Number.isFinite(width)) {
      controller.setSidebarWidth(width);
    }
  });
  handleUi(IPC.SET_SIDEBAR_PEEK, (controller, _e, peeking: boolean) =>
    controller.setSidebarPeek(peeking)
  );

  // Spaces, Favorites, Pinned
  handleUi(IPC.SWITCH_SPACE, (controller, _e, spaceId: string) => controller.switchSpace(spaceId));
  handleUi(IPC.CREATE_SPACE, (controller, _e, input: CreateSpaceInput) =>
    controller.createSpace(input)
  );
  handleUi(IPC.UPDATE_SPACE, (controller, _e, input: UpdateSpaceInput) =>
    controller.updateSpace(input)
  );
  handleUi(IPC.DELETE_SPACE, (controller, _e, spaceId: string) => controller.deleteSpace(spaceId));
  handleUi(
    IPC.OPEN_FAVORITE,
    (controller, _e, spaceId: string, favoriteId: string, inSplit?: boolean) =>
      controller.openFavorite(spaceId, favoriteId, Boolean(inSplit))
  );
  handleUi(IPC.SAVE_FAVORITE, (controller, _e, input: SaveFavoriteInput) =>
    controller.saveFavorite(input)
  );
  handleUi(IPC.DELETE_FAVORITE, (controller, _e, spaceId: string, favoriteId: string) =>
    controller.deleteFavorite(spaceId, favoriteId)
  );
  handleUi(
    IPC.REORDER_FAVORITES,
    (controller, _e, spaceId: string, fromId: string, toId: string) =>
      controller.reorderFavorites(spaceId, fromId, toId)
  );
  handleUi(
    IPC.OPEN_PINNED,
    (controller, _e, spaceId: string, pinnedId: string, inSplit?: boolean) =>
      controller.openPinned(spaceId, pinnedId, Boolean(inSplit))
  );
  handleUi(IPC.DELETE_PINNED, (controller, _e, spaceId: string, pinnedId: string) =>
    controller.deletePinned(spaceId, pinnedId)
  );
  handleUi(
    IPC.REORDER_PINNED_ITEMS,
    (controller, _e, spaceId: string, fromId: string, toId: string) =>
      controller.reorderPinnedItems(spaceId, fromId, toId)
  );
  handleUi(IPC.CREATE_PINNED_FOLDER, (controller, _e, spaceId: string, title: string) =>
    controller.createPinnedFolder(spaceId, title)
  );
  handleUi(IPC.TOGGLE_PINNED_FOLDER, (controller, _e, spaceId: string, folderId: string) =>
    controller.togglePinnedFolder(spaceId, folderId)
  );

  // Bookmarks
  handleUi(
    IPC.ADD_BOOKMARK,
    (controller, _e, spaceId: string, input: { title: string; url: string; iconUrl?: string }) =>
      controller.addBookmark(spaceId, input)
  );
  handleUi(
    IPC.UPDATE_BOOKMARK,
    (controller, _e, spaceId: string, bookmarkId: string, patch: { title: string; url: string }) =>
      controller.updateBookmark(spaceId, bookmarkId, patch)
  );
  handleUi(
    IPC.RENAME_BOOKMARK,
    (controller, _e, spaceId: string, bookmarkId: string, title: string) =>
      controller.renameBookmark(spaceId, bookmarkId, title)
  );
  handleUi(IPC.DELETE_BOOKMARK, (controller, _e, spaceId: string, bookmarkId: string) =>
    controller.deleteBookmark(spaceId, bookmarkId)
  );
  handleUi(
    IPC.REORDER_BOOKMARKS,
    (controller, _e, spaceId: string, fromId: string, toId: string) =>
      controller.reorderBookmarks(spaceId, fromId, toId)
  );
  handleUi(IPC.SHOW_BOOKMARK_CONTEXT_MENU, (controller, _e, spaceId: string, bookmarkId: string) =>
    controller.showBookmarkContextMenu(spaceId, bookmarkId)
  );

  // Overlay & Glance
  handleUi(IPC.SHOW_OVERLAY, (controller, _e, state: OverlayState) => controller.setOverlay(state));
  handleUi(IPC.HIDE_OVERLAY, (controller) => controller.setOverlay(null));
  handleUi(IPC.SET_TAB_SWITCHER_INDEX, (controller, _e, index: number) =>
    controller.setTabSwitcherIndex(index)
  );
  handleUi(IPC.COMMIT_TAB_SWITCHER, (controller, _e, index?: number, inSplit?: boolean) =>
    controller.commitTabSwitcher(index, Boolean(inSplit))
  );
  handleUi(IPC.OPEN_GLANCE, (controller, _e, url: string, spaceId?: string) =>
    controller.openGlance(url, spaceId)
  );
  handleUi(IPC.CLOSE_GLANCE, (controller) => controller.closeGlance());
  handleUi(IPC.EXPAND_GLANCE, (controller, _e, inSplit?: boolean) =>
    controller.expandGlance(Boolean(inSplit))
  );
  handleUi(IPC.GLANCE_GO_BACK, (controller) => controller.glanceGoBack());
  handleUi(IPC.GLANCE_GO_FORWARD, (controller) => controller.glanceGoForward());
  handleUi(IPC.GLANCE_RELOAD, (controller, _e, ignoreCache?: boolean) =>
    controller.glanceReload(Boolean(ignoreCache))
  );
  handleUi(IPC.GLANCE_TOGGLE_MUTE, (controller) => controller.glanceToggleMute());
  handleUi(IPC.GLANCE_COPY_URL, (controller) => controller.glanceCopyUrl());

  // Find in page
  handleUi(
    IPC.FIND_IN_PAGE,
    (controller, _e, query: string, forward?: boolean, findNext?: boolean) =>
      controller.findInPage(query, forward ?? true, findNext ?? false)
  );
  handleUi(IPC.STOP_FIND, (controller) => controller.stopFind());

  // Certs, Basic Auth, Permissions & Privacy
  handleUi(
    IPC.RESPOND_CERT_PROMPT,
    (controller, _e, requestId: string, decision: 'trust-permanent' | 'trust-once' | 'deny') =>
      controller.certManager.respondCertPrompt(requestId, decision)
  );
  handleUi(IPC.REVOKE_TRUSTED_CERT, (controller, _e, host: string) =>
    controller.certManager.revokeTrustedCert(host)
  );
  handleUi(
    IPC.RESPOND_AUTH_PROMPT,
    (
      controller,
      _e,
      requestId: string,
      payload: {
        cancelled?: boolean;
        useSaved?: boolean;
        username?: string;
        password?: string;
        remember?: boolean;
      }
    ) => controller.certManager.respondAuthPrompt(requestId, payload)
  );
  handleUi(
    IPC.RESPOND_PERMISSION_PROMPT,
    (
      controller,
      _e,
      requestId: string,
      decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
    ) => controller.certManager.respondPermissionPrompt(requestId, decision)
  );
  handleUi(
    IPC.RESPOND_EXTENSION_PERMISSION_PROMPT,
    (controller, _e, requestId: string, granted: boolean) =>
      controller.certManager.respondExtensionPermissionPrompt(requestId, granted)
  );
  handleUi(
    IPC.REVOKE_SITE_PERMISSION,
    (controller, _e, host: string, permission: SitePermissionType) =>
      controller.certManager.revokeSitePermission(host, permission)
  );
  handleUi(IPC.CLEAR_SITE_DATA, (controller, _e, urlOrHost: string, spaceId?: string) =>
    controller.clearSiteData(urlOrHost, spaceId)
  );
  handleUi(IPC.CLEAR_SPACE_DATA, (controller, _e, spaceId: string, scope: 'cache' | 'all') =>
    controller.clearSpaceData(spaceId, scope)
  );

  // Built-in Ad & Tracker Blocker
  handleUi(IPC.ADBLOCKER_UPDATE_CONFIG, (controller, _e, patch: Partial<AdBlockerConfig>) =>
    controller.setAdBlockerConfig(patch)
  );
  handleUi(IPC.ADBLOCKER_TOGGLE_HOST, (controller, _e, urlOrHost: string) =>
    controller.toggleAdBlockerForHost(urlOrHost)
  );
  handleUi(IPC.ADBLOCKER_UPDATE_LISTS, (controller) => controller.adBlocker.updateFilterLists(true));
  handleUi(IPC.SHOW_ADBLOCKER_MENU, (controller) => controller.showAdBlockerMenuForActivePage());

  // Local Password Vault
  handleUi(IPC.SAVE_PASSWORD, (controller, _e, input: SavePasswordInput) =>
    controller.savePassword(input)
  );
  handleUi(IPC.DELETE_PASSWORD, (controller, _e, id: string) => controller.deletePassword(id));
  handleUi(IPC.REVEAL_PASSWORD, (controller, _e, id: string) => controller.revealPassword(id));
  handleUi(IPC.COPY_PASSWORD, (controller, _e, id: string) =>
    controller.copyPasswordToClipboard(id)
  );
  handleUi(IPC.AUTOFILL_PASSWORD, (controller, _e, id: string) =>
    controller.autofillPasswordById(id)
  );
  handleUi(IPC.CAPTURE_PAGE_LOGIN, (controller) => controller.capturePageLoginAndOpenEditor());
  handleUi(IPC.SHOW_PASSWORD_MENU, (controller) => controller.showPasswordMenuForActivePage());
  handleUi(IPC.UNLOCK_PASSWORD_VAULT, (controller) => controller.unlockPasswordVault());
  handleUi(IPC.LOCK_PASSWORD_VAULT, (controller) => controller.lockPasswordVault());

  // Downloads
  handleUi(IPC.OPEN_DOWNLOAD, (controller, _e, id: string) =>
    controller.downloadManager.open(id, controller.isPrivateWindow ? controller.id : null)
  );
  handleUi(IPC.REVEAL_DOWNLOAD, (controller, _e, id: string) =>
    controller.downloadManager.reveal(id, controller.isPrivateWindow ? controller.id : null)
  );
  handleUi(IPC.CANCEL_DOWNLOAD, (controller, _e, id: string) =>
    controller.downloadManager.cancel(id, controller.isPrivateWindow ? controller.id : null)
  );
  handleUi(IPC.CLEAR_DOWNLOADS, (controller) =>
    controller.downloadManager.clearCompleted(controller.isPrivateWindow ? controller.id : null)
  );
  handleUi(IPC.CHOOSE_DOWNLOAD_DIR, (controller) => controller.chooseDownloadDir());

  // Extensions (disabled inside Private browsing windows)
  handleUi(IPC.INSTALL_EXTENSION_ID, (controller, _e, input: string) => {
    if (controller.isPrivateWindow) {
      return Promise.resolve({
        ok: false,
        error: 'Extensions cannot be installed from a Private window.'
      });
    }
    const activePartition = controller.getPartitionForSpace(controller.getActiveSpace());
    return controller.extensionManager.installFromWebStore(input, activePartition);
  });
  handleUi(IPC.INSTALL_UNPACKED_EXTENSION, (controller) => {
    if (controller.isPrivateWindow) {
      return Promise.resolve({
        ok: false,
        error: 'Extensions cannot be installed from a Private window.'
      });
    }
    return controller.extensionManager.installUnpackedFromDialog(controller.win);
  });
  handleUi(IPC.TOGGLE_EXTENSION, (controller, _e, id: string) => {
    if (controller.isPrivateWindow) return Promise.resolve();
    return controller.extensionManager.toggleExtension(id);
  });
  handleUi(IPC.UNINSTALL_EXTENSION, (controller, _e, id: string) => {
    if (controller.isPrivateWindow) return Promise.resolve();
    return controller.extensionManager.uninstall(id);
  });
  handleUi(IPC.OPEN_EXTENSION_OPTIONS, (controller, _e, id: string) => {
    if (controller.isPrivateWindow) return undefined;
    const activePartition = controller.getPartitionForSpace(controller.getActiveSpace());
    const url = controller.extensionManager.getOptionsUrl(id, activePartition);
    if (url) {
      controller.setOverlay(null);
      return controller.openUrl(url, 'new-tab');
    }
    return undefined;
  });
  handleUi(IPC.UPDATE_EXTENSIONS, (controller) => {
    if (controller.isPrivateWindow) return Promise.resolve();
    const activePartition = controller.getPartitionForSpace(controller.getActiveSpace());
    return controller.extensionManager.updateAll(activePartition);
  });
  handleUi(IPC.OPEN_WEB_STORE, (controller) => {
    if (controller.isPrivateWindow) return Promise.resolve();
    return controller.openChromeWebStore();
  });

  // Config & Settings
  handleUi(IPC.OPEN_CONFIG_FILE, (controller) => controller.openConfigFile());
  handleUi(
    IPC.UPDATE_SETTINGS,
    (
      controller,
      _e,
      patch: {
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
        defaultAppModePatterns?: string[];
        spaceRoutingRules?: SpaceRoutingRule[];
        shortcuts?: ShortcutOverrides;
      }
    ) => controller.updateSettings(patch)
  );
  handleUi(IPC.SET_RECORDING_SHORTCUT, (controller, _e, recording: boolean) =>
    controller.setRecordingShortcut(Boolean(recording))
  );
  handleUi(IPC.CHECK_TECH_STACK_UPDATES, (controller) => controller.checkTechStackUpdates());
  handleUi(IPC.SET_DEFAULT_BROWSER, (controller) => controller.setAsDefaultBrowser());

  // Page element removal rules
  handleUi(IPC.START_ELEMENT_PICKER, (controller) => controller.startElementPicker());
  handleUi(IPC.REMOVE_PAGE_SELECTOR, (controller, _e, host: string, selector: string) =>
    controller.removePageSelector(host, selector)
  );
  handleUi(IPC.CLEAR_PAGE_MODIFICATIONS, (controller, _e, host: string) =>
    controller.clearPageModifications(host)
  );
}
