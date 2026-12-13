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
  SecureDnsConfig,
  SitePermissionDecision,
  SitePermissionType,
  SpaceRoutingRule,
  ThemeMode,
  UpdateSpaceInput
} from '@shared/types';
import type { ShortcutOverrides } from '@shared/shortcuts';
import type { BrowserController } from './browser-controller';
import type { WindowManager } from './window-manager';

const isNonEmptyString = (val: unknown): val is string =>
  typeof val === 'string' && val.length > 0;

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
      if (controller.isClosing || controller.win.isDestroyed()) {
        return undefined;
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
    isNonEmptyString(id) ? controller.deleteHistoryEntry(id) : false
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
    ) => (typeof url === 'string' ? controller.openUrl(url, target) : Promise.resolve())
  );
  handleUi(IPC.ACTIVATE_TAB, (controller, _e, tabId: string) =>
    isNonEmptyString(tabId) ? controller.activateTab(tabId) : Promise.resolve()
  );
  handleUi(IPC.CLOSE_TAB, (controller, _e, tabId: string) => {
    if (isNonEmptyString(tabId)) controller.closeTab(tabId);
  });
  handleUi(IPC.REOPEN_CLOSED_TAB, (controller, _e, spaceId?: string) =>
    controller.reopenClosedTab(typeof spaceId === 'string' ? spaceId : undefined)
  );
  handleUi(IPC.TOGGLE_MUTE_TAB, (controller, _e, tabId?: string) =>
    controller.toggleMuteTab(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.PRINT_PAGE, (controller, _e, tabId?: string) =>
    controller.printPage(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.SAVE_PAGE_AS_PDF, (controller, _e, tabId?: string) =>
    controller.savePageAsPdf(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.MOVE_TAB_TO_SPACE, (controller, _e, tabId: string, targetSpaceId: string) =>
    isNonEmptyString(tabId) && isNonEmptyString(targetSpaceId)
      ? controller.moveTabToSpace(tabId, targetSpaceId)
      : Promise.resolve()
  );
  handleUi(
    IPC.REORDER_TODAY_TABS,
    (controller, _e, spaceId: string, fromTabId: string, toTabId: string) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(fromTabId) && isNonEmptyString(toTabId)) {
        controller.reorderTodayTabs(spaceId, fromTabId, toTabId);
      }
    }
  );
  handleUi(IPC.RENAME_TAB, (controller, _e, tabId: string, name: string) => {
    if (isNonEmptyString(tabId) && typeof name === 'string') {
      controller.renameTab(tabId, name);
    }
  });
  handleUi(IPC.RENAME_PINNED, (controller, _e, spaceId: string, pinnedId: string, name: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(pinnedId) && typeof name === 'string') {
      controller.renamePinned(spaceId, pinnedId, name);
    }
  });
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
    ) => {
      if (payload && typeof payload === 'object' && isNonEmptyString(payload.spaceId)) {
        controller.showSidebarItemContextMenu(payload);
      }
    }
  );
  handleUi(IPC.RELOAD_TAB, (controller, _e, tabId?: string, ignoreCache?: boolean) =>
    controller.reloadTab(typeof tabId === 'string' ? tabId : undefined, Boolean(ignoreCache))
  );
  handleUi(IPC.STOP_TAB, (controller, _e, tabId?: string) =>
    controller.stopTab(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.GO_BACK, (controller, _e, tabId?: string) =>
    controller.goBack(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.GO_FORWARD, (controller, _e, tabId?: string) =>
    controller.goForward(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.TOGGLE_APP_MODE, (controller, _e, tabId?: string) =>
    controller.toggleAppMode(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.TOGGLE_KEEP_ALIVE, (controller, _e, tabId: string) => {
    if (isNonEmptyString(tabId)) controller.toggleKeepAlive(tabId);
  });
  handleUi(IPC.SLEEP_TAB, (controller, _e, tabId: string) => {
    if (isNonEmptyString(tabId)) controller.sleepTab(tabId);
  });
  handleUi(IPC.RESET_PINNED_TAB, (controller, _e, tabId: string) => {
    if (isNonEmptyString(tabId)) controller.resetPinnedTab(tabId);
  });
  handleUi(IPC.OPEN_DEVTOOLS, (controller, _e, tabId?: string) =>
    controller.openDevTools(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.SET_ZOOM, (controller, _e, factor: number, tabId?: string) => {
    if (typeof factor === 'number' && Number.isFinite(factor)) {
      controller.setZoom(factor, typeof tabId === 'string' ? tabId : undefined);
    }
  });
  handleUi(IPC.COPY_CURRENT_URL, (controller) => controller.copyCurrentUrl());
  handleUi(IPC.DUPLICATE_TAB, (controller, _e, tabId: string) =>
    isNonEmptyString(tabId) ? controller.duplicateTab(tabId) : Promise.resolve()
  );
  handleUi(IPC.CLEAR_TODAY_TABS, (controller, _e, spaceId: string) => {
    if (isNonEmptyString(spaceId)) controller.clearTodayTabs(spaceId);
  });
  handleUi(IPC.PIN_TAB, (controller, _e, tabId: string) => {
    if (isNonEmptyString(tabId)) controller.pinTab(tabId);
  });
  handleUi(IPC.PROMOTE_TO_FAVORITE, (controller, _e, tabId: string) => {
    if (isNonEmptyString(tabId)) controller.promoteToFavorite(tabId);
  });

  // Split view
  handleUi(IPC.OPEN_SPLIT_VIEW, (controller, _e, tabIdOrUrl: string) =>
    isNonEmptyString(tabIdOrUrl) ? controller.openSplitView(tabIdOrUrl) : Promise.resolve()
  );
  handleUi(IPC.CLOSE_SPLIT_VIEW, (controller, _e, pane?: 'left' | 'right') =>
    controller.closeSplitView(pane === 'left' ? 'left' : 'right')
  );
  handleUi(IPC.SWAP_SPLIT_PANES, (controller) => controller.swapSplitPanes());
  handleUi(IPC.SET_SPLIT_RATIO, (controller, _e, ratio: number) => {
    if (typeof ratio === 'number' && Number.isFinite(ratio)) {
      controller.setSplitRatio(ratio);
    }
  });
  handleUi(IPC.FOCUS_PANE, (controller, _e, pane: 'left' | 'right') => {
    if (pane === 'left' || pane === 'right') controller.focusPane(pane);
  });
  handleUi(IPC.BEGIN_RESIZE_DRAG, (controller, _e, mode: 'sidebar' | 'split') => {
    if (mode === 'sidebar' || mode === 'split') controller.setDraggingResize(mode);
  });
  handleUi(IPC.END_RESIZE_DRAG, (controller) => controller.setDraggingResize(null));

  // Sidebar
  handleUi(IPC.TOGGLE_SIDEBAR, (controller) => controller.toggleSidebar());
  handleUi(IPC.SET_SIDEBAR_WIDTH, (controller, _e, width: number) => {
    if (typeof width === 'number' && Number.isFinite(width)) {
      controller.setSidebarWidth(width);
    }
  });
  handleUi(IPC.SET_SIDEBAR_PEEK, (controller, _e, peeking: boolean) =>
    controller.setSidebarPeek(Boolean(peeking))
  );

  // Spaces, Favorites, Pinned
  handleUi(IPC.SWITCH_SPACE, (controller, _e, spaceId: string) =>
    isNonEmptyString(spaceId) ? controller.switchSpace(spaceId) : Promise.resolve()
  );
  handleUi(IPC.CREATE_SPACE, (controller, _e, input: CreateSpaceInput) =>
    input && typeof input === 'object' ? controller.createSpace(input) : Promise.resolve()
  );
  handleUi(IPC.UPDATE_SPACE, (controller, _e, input: UpdateSpaceInput) =>
    input && typeof input === 'object' ? controller.updateSpace(input) : Promise.resolve()
  );
  handleUi(IPC.DELETE_SPACE, (controller, _e, spaceId: string) =>
    isNonEmptyString(spaceId) ? controller.deleteSpace(spaceId) : Promise.resolve()
  );
  handleUi(
    IPC.OPEN_FAVORITE,
    (controller, _e, spaceId: string, favoriteId: string, inSplit?: boolean) =>
      isNonEmptyString(spaceId) && isNonEmptyString(favoriteId)
        ? controller.openFavorite(spaceId, favoriteId, Boolean(inSplit))
        : Promise.resolve()
  );
  handleUi(IPC.SAVE_FAVORITE, (controller, _e, input: SaveFavoriteInput) => {
    if (input && typeof input === 'object') controller.saveFavorite(input);
  });
  handleUi(IPC.DELETE_FAVORITE, (controller, _e, spaceId: string, favoriteId: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(favoriteId)) {
      controller.deleteFavorite(spaceId, favoriteId);
    }
  });
  handleUi(
    IPC.REORDER_FAVORITES,
    (controller, _e, spaceId: string, fromId: string, toId: string) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(fromId) && isNonEmptyString(toId)) {
        controller.reorderFavorites(spaceId, fromId, toId);
      }
    }
  );
  handleUi(IPC.TOGGLE_FAVORITES_SECTION, (controller, _e, spaceId: string) => {
    if (isNonEmptyString(spaceId)) {
      controller.toggleFavoritesSection(spaceId);
    }
  });
  handleUi(
    IPC.OPEN_PINNED,
    (controller, _e, spaceId: string, pinnedId: string, inSplit?: boolean) =>
      isNonEmptyString(spaceId) && isNonEmptyString(pinnedId)
        ? controller.openPinned(spaceId, pinnedId, Boolean(inSplit))
        : Promise.resolve()
  );
  handleUi(IPC.DELETE_PINNED, (controller, _e, spaceId: string, pinnedId: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(pinnedId)) {
      controller.deletePinned(spaceId, pinnedId);
    }
  });
  handleUi(
    IPC.REORDER_PINNED_ITEMS,
    (controller, _e, spaceId: string, fromId: string, toId: string) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(fromId) && isNonEmptyString(toId)) {
        controller.reorderPinnedItems(spaceId, fromId, toId);
      }
    }
  );
  handleUi(IPC.CREATE_PINNED_FOLDER, (controller, _e, spaceId: string, title: string) => {
    if (isNonEmptyString(spaceId) && typeof title === 'string') {
      controller.createPinnedFolder(spaceId, title);
    }
  });
  handleUi(IPC.TOGGLE_PINNED_FOLDER, (controller, _e, spaceId: string, folderId: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(folderId)) {
      controller.togglePinnedFolder(spaceId, folderId);
    }
  });
  handleUi(IPC.TOGGLE_PINNED_SECTION, (controller, _e, spaceId: string) => {
    if (isNonEmptyString(spaceId)) {
      controller.togglePinnedSection(spaceId);
    }
  });

  // Bookmarks
  handleUi(
    IPC.ADD_BOOKMARK,
    (
      controller,
      _e,
      spaceId: string,
      input: { title: string; url: string; iconUrl?: string; parentId?: string | null }
    ) => {
      if (isNonEmptyString(spaceId) && input && typeof input === 'object' && typeof input.url === 'string') {
        controller.addBookmark(spaceId, input);
      }
    }
  );
  handleUi(
    IPC.UPDATE_BOOKMARK,
    (
      controller,
      _e,
      spaceId: string,
      bookmarkId: string,
      patch: { title: string; url: string; parentId?: string | null }
    ) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(bookmarkId) && patch && typeof patch === 'object') {
        controller.updateBookmark(spaceId, bookmarkId, patch);
      }
    }
  );
  handleUi(
    IPC.RENAME_BOOKMARK,
    (controller, _e, spaceId: string, bookmarkId: string, title: string) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(bookmarkId) && typeof title === 'string') {
        controller.renameBookmark(spaceId, bookmarkId, title);
      }
    }
  );
  handleUi(IPC.DELETE_BOOKMARK, (controller, _e, spaceId: string, bookmarkId: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(bookmarkId)) {
      controller.deleteBookmark(spaceId, bookmarkId);
    }
  });
  handleUi(
    IPC.REORDER_BOOKMARKS,
    (controller, _e, spaceId: string, fromId: string, toId: string) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(fromId) && isNonEmptyString(toId)) {
        controller.reorderBookmarks(spaceId, fromId, toId);
      }
    }
  );
  handleUi(
    IPC.CREATE_BOOKMARK_FOLDER,
    (controller, _e, spaceId: string, title: string, parentId?: string | null) => {
      if (isNonEmptyString(spaceId) && typeof title === 'string') {
        return controller.createBookmarkFolder(
          spaceId,
          title,
          typeof parentId === 'string' && parentId.trim() ? parentId.trim() : null
        );
      }
      return null;
    }
  );
  handleUi(IPC.TOGGLE_BOOKMARK_FOLDER, (controller, _e, spaceId: string, folderId: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(folderId)) {
      controller.toggleBookmarkFolder(spaceId, folderId);
    }
  });
  handleUi(
    IPC.SET_ALL_BOOKMARK_FOLDERS_COLLAPSED,
    (controller, _e, spaceId: string, collapsed: boolean) => {
      if (isNonEmptyString(spaceId) && typeof collapsed === 'boolean') {
        controller.setAllBookmarkFoldersCollapsed(spaceId, collapsed);
      }
    }
  );
  handleUi(
    IPC.MOVE_BOOKMARK_ITEM,
    (
      controller,
      _e,
      spaceId: string,
      itemId: string,
      targetParentId: string | null,
      beforeId?: string
    ) => {
      if (isNonEmptyString(spaceId) && isNonEmptyString(itemId)) {
        const parent =
          typeof targetParentId === 'string' && targetParentId.trim()
            ? targetParentId.trim()
            : null;
        const before =
          typeof beforeId === 'string' && beforeId.trim() ? beforeId.trim() : undefined;
        controller.moveBookmarkItem(spaceId, itemId, parent, before);
      }
    }
  );
  handleUi(IPC.SHOW_BOOKMARK_CONTEXT_MENU, (controller, _e, spaceId: string, bookmarkId: string) => {
    if (isNonEmptyString(spaceId) && isNonEmptyString(bookmarkId)) {
      controller.showBookmarkContextMenu(spaceId, bookmarkId);
    }
  });

  // Overlay & Glance
  handleUi(IPC.SHOW_OVERLAY, (controller, _e, state: OverlayState) => controller.setOverlay(state));
  handleUi(IPC.HIDE_OVERLAY, (controller) => controller.dismissOverlay());
  handleUi(IPC.SET_TAB_SWITCHER_INDEX, (controller, _e, index: number) => {
    if (typeof index === 'number' && Number.isFinite(index)) {
      controller.setTabSwitcherIndex(index);
    }
  });
  handleUi(IPC.COMMIT_TAB_SWITCHER, (controller, _e, index?: number, inSplit?: boolean) =>
    controller.commitTabSwitcher(
      typeof index === 'number' && Number.isFinite(index) ? index : undefined,
      Boolean(inSplit)
    )
  );
  handleUi(IPC.OPEN_GLANCE, (controller, _e, url: string, spaceId?: string) =>
    typeof url === 'string'
      ? controller.openGlance(url, typeof spaceId === 'string' ? spaceId : undefined)
      : Promise.resolve()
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
  handleUi(IPC.GLANCE_STOP, (controller) => controller.glanceStop());
  handleUi(IPC.GLANCE_TOGGLE_MUTE, (controller) => controller.glanceToggleMute());
  handleUi(IPC.GLANCE_COPY_URL, (controller) => controller.glanceCopyUrl());

  // Find in page
  handleUi(
    IPC.FIND_IN_PAGE,
    (controller, _e, query: string, forward?: boolean, findNext?: boolean) => {
      if (typeof query === 'string') {
        controller.findInPage(query, forward ?? true, findNext ?? false);
      }
    }
  );
  handleUi(IPC.STOP_FIND, (controller) => controller.stopFind());

  // Certs, Basic Auth, Permissions & Privacy
  handleUi(
    IPC.RESPOND_CERT_PROMPT,
    (controller, _e, requestId: string, decision: 'trust-permanent' | 'trust-once' | 'deny') => {
      if (isNonEmptyString(requestId)) {
        controller.certManager.respondCertPrompt(requestId, decision);
      }
    }
  );
  handleUi(IPC.REVOKE_TRUSTED_CERT, (controller, _e, host: string) => {
    if (isNonEmptyString(host)) controller.certManager.revokeTrustedCert(host);
  });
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
    ) => {
      if (isNonEmptyString(requestId) && payload && typeof payload === 'object') {
        controller.certManager.respondAuthPrompt(requestId, payload);
      }
    }
  );
  handleUi(
    IPC.RESPOND_PERMISSION_PROMPT,
    (
      controller,
      _e,
      requestId: string,
      decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
    ) => {
      if (isNonEmptyString(requestId)) {
        controller.certManager.respondPermissionPrompt(requestId, decision);
      }
    }
  );
  handleUi(
    IPC.RESPOND_EXTENSION_PERMISSION_PROMPT,
    (controller, _e, requestId: string, granted: boolean) => {
      if (isNonEmptyString(requestId)) {
        controller.certManager.respondExtensionPermissionPrompt(requestId, Boolean(granted));
      }
    }
  );
  handleUi(
    IPC.SET_SITE_PERMISSION,
    (
      controller,
      _e,
      host: string,
      permission: SitePermissionType,
      decision: SitePermissionDecision
    ) => {
      if (
        isNonEmptyString(host) &&
        isNonEmptyString(permission) &&
        (decision === 'allow' || decision === 'deny')
      ) {
        controller.certManager.setSitePermission(host, permission, decision);
      }
    }
  );
  handleUi(
    IPC.REVOKE_SITE_PERMISSION,
    (controller, _e, host: string, permission: SitePermissionType) => {
      if (isNonEmptyString(host) && isNonEmptyString(permission)) {
        controller.certManager.revokeSitePermission(host, permission);
      }
    }
  );
  handleUi(IPC.RESET_SITE_PERMISSIONS, (controller, _e, host: string) => {
    if (isNonEmptyString(host)) {
      controller.certManager.resetSitePermissions(host);
    }
  });
  handleUi(IPC.CLEAR_SITE_DATA, (controller, _e, urlOrHost: string, spaceId?: string) =>
    isNonEmptyString(urlOrHost)
      ? controller.clearSiteData(urlOrHost, typeof spaceId === 'string' ? spaceId : undefined)
      : Promise.resolve()
  );
  handleUi(IPC.CLEAR_SPACE_DATA, (controller, _e, spaceId: string, scope: 'cache' | 'all') =>
    isNonEmptyString(spaceId) && (scope === 'cache' || scope === 'all')
      ? controller.clearSpaceData(spaceId, scope)
      : Promise.resolve()
  );

  // Built-in Ad & Tracker Blocker
  handleUi(IPC.ADBLOCKER_UPDATE_CONFIG, (controller, _e, patch: Partial<AdBlockerConfig>) =>
    patch && typeof patch === 'object' ? controller.setAdBlockerConfig(patch) : Promise.resolve()
  );
  handleUi(IPC.ADBLOCKER_TOGGLE_HOST, (controller, _e, urlOrHost: string) =>
    isNonEmptyString(urlOrHost) ? controller.toggleAdBlockerForHost(urlOrHost) : Promise.resolve()
  );
  handleUi(IPC.ADBLOCKER_UPDATE_LISTS, (controller) => controller.adBlocker.updateFilterLists(true));
  handleUi(IPC.SHOW_ADBLOCKER_MENU, (controller) => controller.showAdBlockerMenuForActivePage());

  // Prevent automatic new tabs / popups per host
  handleUi(IPC.TOGGLE_BLOCK_NEW_TABS_HOST, (controller, _e, urlOrHost: string) => {
    if (isNonEmptyString(urlOrHost)) controller.toggleBlockNewTabsForHost(urlOrHost);
  });
  handleUi(
    IPC.REMOVE_BLOCK_NEW_TABS_HOST,
    (controller, _e, host: string, list?: 'blocked' | 'allowed') => {
      if (isNonEmptyString(host)) {
        controller.removeBlockNewTabsHost(host, list === 'allowed' ? 'allowed' : 'blocked');
      }
    }
  );
  handleUi(IPC.CLEAR_BLOCK_NEW_TABS_HOSTS, (controller, _e, list?: 'blocked' | 'allowed') =>
    controller.clearBlockNewTabsHosts(list === 'allowed' ? 'allowed' : 'blocked')
  );
  handleUi(IPC.SHOW_BLOCK_NEW_TABS_MENU, (controller) =>
    controller.showBlockNewTabsMenuForActivePage()
  );

  // Local Password Vault
  handleUi(IPC.SAVE_PASSWORD, (controller, _e, input: SavePasswordInput) =>
    input && typeof input === 'object'
      ? controller.savePassword(input)
      : Promise.resolve({ ok: false, error: 'Invalid input' })
  );
  handleUi(IPC.DELETE_PASSWORD, (controller, _e, id: string) =>
    isNonEmptyString(id) ? controller.deletePassword(id) : Promise.resolve()
  );
  handleUi(IPC.REVEAL_PASSWORD, (controller, _e, id: string) =>
    isNonEmptyString(id) ? controller.revealPassword(id) : Promise.resolve(null)
  );
  handleUi(IPC.COPY_PASSWORD, (controller, _e, id: string) =>
    isNonEmptyString(id) ? controller.copyPasswordToClipboard(id) : Promise.resolve(false)
  );
  handleUi(IPC.AUTOFILL_PASSWORD, (controller, _e, id: string) =>
    isNonEmptyString(id) ? controller.autofillPasswordById(id) : Promise.resolve(false)
  );
  handleUi(IPC.CAPTURE_PAGE_LOGIN, (controller) => controller.capturePageLoginAndOpenEditor());
  handleUi(IPC.SHOW_PASSWORD_MENU, (controller) => controller.showPasswordMenuForActivePage());
  handleUi(IPC.UNLOCK_PASSWORD_VAULT, (controller) => controller.unlockPasswordVault());
  handleUi(IPC.LOCK_PASSWORD_VAULT, (controller) => controller.lockPasswordVault());
  handleUi(
    IPC.RESPOND_PASSWORD_SAVE_PROMPT,
    (
      controller,
      _e,
      requestId: string,
      payload: { action: 'save' | 'not-now' | 'never'; username?: string }
    ) => {
      if (
        !isNonEmptyString(requestId) ||
        !payload ||
        typeof payload !== 'object' ||
        (payload.action !== 'save' && payload.action !== 'not-now' && payload.action !== 'never')
      ) {
        return Promise.resolve({ ok: false, error: 'Invalid response payload.' });
      }
      return controller.respondPasswordSavePrompt(requestId, {
        action: payload.action,
        username: typeof payload.username === 'string' ? payload.username : undefined
      });
    }
  );
  handleUi(IPC.REMOVE_IGNORED_PASSWORD_HOST, (controller, _e, host: string) => {
    if (isNonEmptyString(host)) controller.removeIgnoredPasswordHost(host);
  });

  // Downloads
  handleUi(IPC.OPEN_DOWNLOAD, (controller, _e, id: string) => {
    if (isNonEmptyString(id)) {
      controller.downloadManager.open(id, controller.isPrivateWindow ? controller.id : null);
    }
  });
  handleUi(IPC.REVEAL_DOWNLOAD, (controller, _e, id: string) => {
    if (isNonEmptyString(id)) {
      controller.downloadManager.reveal(id, controller.isPrivateWindow ? controller.id : null);
    }
  });
  handleUi(IPC.CANCEL_DOWNLOAD, (controller, _e, id: string) => {
    if (isNonEmptyString(id)) {
      controller.downloadManager.cancel(id, controller.isPrivateWindow ? controller.id : null);
    }
  });
  handleUi(IPC.CLEAR_DOWNLOADS, (controller) =>
    controller.downloadManager.clearCompleted(controller.isPrivateWindow ? controller.id : null)
  );
  handleUi(IPC.CHOOSE_DOWNLOAD_DIR, (controller) => controller.chooseDownloadDir());

  // Extensions (disabled inside Private browsing windows)
  handleUi(IPC.INSTALL_EXTENSION_ID, (controller, _e, input: string) => {
    if (controller.isPrivateWindow || !isNonEmptyString(input)) {
      return Promise.resolve({
        ok: false,
        error: controller.isPrivateWindow
          ? 'Extensions cannot be installed from a Private window.'
          : 'Invalid extension ID.'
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
    if (controller.isPrivateWindow || !isNonEmptyString(id)) return Promise.resolve();
    return controller.extensionManager.toggleExtension(id);
  });
  handleUi(IPC.UNINSTALL_EXTENSION, (controller, _e, id: string) => {
    if (controller.isPrivateWindow || !isNonEmptyString(id)) return Promise.resolve();
    return controller.extensionManager.uninstall(id);
  });
  handleUi(IPC.OPEN_EXTENSION_OPTIONS, (controller, _e, id: string) => {
    if (controller.isPrivateWindow || !isNonEmptyString(id)) return undefined;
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
        autoCheckUpdates?: boolean;
        blockNewTabsGlobal?: boolean;
        secureDns?: Partial<SecureDnsConfig>;
        defaultAppModePatterns?: string[];
        spaceRoutingRules?: SpaceRoutingRule[];
        shortcuts?: ShortcutOverrides;
      }
    ) => {
      if (patch && typeof patch === 'object') {
        controller.updateSettings(patch);
      }
    }
  );
  handleUi(IPC.SET_RECORDING_SHORTCUT, (controller, _e, recording: boolean) =>
    controller.setRecordingShortcut(Boolean(recording))
  );
  handleUi(IPC.CHECK_TECH_STACK_UPDATES, (controller) => controller.checkTechStackUpdates());
  handleUi(IPC.SET_DEFAULT_BROWSER, (controller) => controller.setAsDefaultBrowser());

  // App Self-Updater (GitHub Releases & hidden Local Package updater)
  handleUi(IPC.CHECK_APP_UPDATE, () => windowManager.appUpdater.checkForUpdates({ silent: false }));
  handleUi(IPC.SELECT_LOCAL_APP_UPDATE, (controller) =>
    windowManager.appUpdater.selectLocalUpdate(controller.win)
  );
  handleUi(IPC.DOWNLOAD_APP_UPDATE, () => windowManager.appUpdater.downloadUpdate());
  handleUi(IPC.CANCEL_APP_UPDATE, () => windowManager.appUpdater.cancelDownload());
  handleUi(IPC.INSTALL_APP_UPDATE, () => windowManager.appUpdater.installAndRelaunch());
  handleUi(IPC.OPEN_UPDATE_RELEASE_PAGE, (_controller, _e, preferDmg?: boolean) => {
    windowManager.appUpdater.openReleasePage(Boolean(preferDmg));
  });

  // Page element removal rules
  handleUi(IPC.START_ELEMENT_PICKER, (controller) => controller.startElementPicker());
  handleUi(IPC.REMOVE_PAGE_SELECTOR, (controller, _e, host: string, selector: string) =>
    isNonEmptyString(host) && isNonEmptyString(selector)
      ? controller.removePageSelector(host, selector)
      : Promise.resolve()
  );
  handleUi(IPC.CLEAR_PAGE_MODIFICATIONS, (controller, _e, host: string) =>
    isNonEmptyString(host) ? controller.clearPageModifications(host) : Promise.resolve()
  );

  // Inspect API (HTTP Fetch/XHR, WebSocket & Server-Sent Events)
  handleUi(IPC.OPEN_API_INSPECTOR, (controller, _e, tabId?: string) =>
    controller.openApiInspector(typeof tabId === 'string' ? tabId : undefined)
  );
  handleUi(IPC.CLOSE_API_INSPECTOR, (controller) => controller.closeApiInspector());
  handleUi(IPC.GET_API_INSPECTOR_STATE, (controller) => controller.getApiInspectorState());
  handleUi(IPC.SET_API_INSPECTOR_DOCK, (controller, _e, dockSide: string) => {
    if (
      dockSide === 'right' ||
      dockSide === 'bottom' ||
      dockSide === 'left' ||
      dockSide === 'detached'
    ) {
      controller.setApiInspectorDock(dockSide);
    }
  });
  handleUi(IPC.SET_API_INSPECTOR_SIZE_RATIO, (controller, _e, ratio: number) => {
    if (typeof ratio === 'number' && Number.isFinite(ratio)) {
      controller.setApiInspectorSizeRatio(ratio);
    }
  });
  handleUi(IPC.SET_API_INSPECTOR_PAUSED, (controller, _e, paused: boolean) =>
    controller.setApiInspectorPaused(Boolean(paused))
  );
  handleUi(IPC.SET_API_INSPECTOR_PRESERVE_LOG, (controller, _e, preserveLog: boolean) =>
    controller.setApiInspectorPreserveLog(Boolean(preserveLog))
  );
  handleUi(IPC.CLEAR_API_INSPECTOR, (controller) => controller.clearApiInspector());
  handleUi(IPC.GET_API_INSPECTOR_RESPONSE_BODY, (controller, _e, requestId: string) =>
    isNonEmptyString(requestId)
      ? controller.getApiInspectorResponseBody(requestId)
      : Promise.resolve({ body: '', base64Encoded: false, error: 'Invalid requestId' })
  );
}
