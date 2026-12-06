import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/ipc';
import type {
  AdBlockerConfig,
  AppIconId,
  CreateSpaceInput,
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

export function registerIpcHandlers(controller: BrowserController): void {
  // Enforce that only Velvy's trusted internal Shell & Overlay WebContents may invoke IPC handlers
  const handleUi = <Args extends unknown[], Result>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: Args) => Result
  ): void => {
    ipcMain.handle(channel, (event, ...args) => {
      if (
        !controller.isTrustedUiWebContents(event.sender) ||
        event.senderFrame !== event.sender.mainFrame
      ) {
        throw new Error(`Unauthorized IPC sender for channel ${channel}`);
      }
      return handler(event, ...(args as Args));
    });
  };

  handleUi(IPC.GET_SNAPSHOT, () => controller.getSnapshot());

  // Tabs & navigation
  handleUi(
    IPC.OPEN_URL,
    (_e, url: string, target?: 'new-tab' | 'background-tab' | 'current-tab' | 'split-right') =>
      controller.openUrl(url, target)
  );
  handleUi(IPC.ACTIVATE_TAB, (_e, tabId: string) => controller.activateTab(tabId));
  handleUi(IPC.CLOSE_TAB, (_e, tabId: string) => controller.closeTab(tabId));
  handleUi(IPC.REOPEN_CLOSED_TAB, (_e, spaceId?: string) =>
    controller.reopenClosedTab(spaceId)
  );
  handleUi(IPC.TOGGLE_MUTE_TAB, (_e, tabId?: string) => controller.toggleMuteTab(tabId));
  handleUi(IPC.PRINT_PAGE, (_e, tabId?: string) => controller.printPage(tabId));
  handleUi(IPC.SAVE_PAGE_AS_PDF, (_e, tabId?: string) => controller.savePageAsPdf(tabId));
  handleUi(IPC.MOVE_TAB_TO_SPACE, (_e, tabId: string, targetSpaceId: string) =>
    controller.moveTabToSpace(tabId, targetSpaceId)
  );
  handleUi(
    IPC.REORDER_TODAY_TABS,
    (_e, spaceId: string, fromTabId: string, toTabId: string) =>
      controller.reorderTodayTabs(spaceId, fromTabId, toTabId)
  );
  handleUi(IPC.RENAME_TAB, (_e, tabId: string, name: string) =>
    controller.renameTab(tabId, name)
  );
  handleUi(IPC.RENAME_PINNED, (_e, spaceId: string, pinnedId: string, name: string) =>
    controller.renamePinned(spaceId, pinnedId, name)
  );
  handleUi(
    IPC.SHOW_TAB_CONTEXT_MENU,
    (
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
  handleUi(IPC.RELOAD_TAB, (_e, tabId?: string, ignoreCache?: boolean) =>
    controller.reloadTab(tabId, Boolean(ignoreCache))
  );
  handleUi(IPC.GO_BACK, (_e, tabId?: string) => controller.goBack(tabId));
  handleUi(IPC.GO_FORWARD, (_e, tabId?: string) => controller.goForward(tabId));
  handleUi(IPC.TOGGLE_APP_MODE, (_e, tabId?: string) => controller.toggleAppMode(tabId));
  handleUi(IPC.TOGGLE_KEEP_ALIVE, (_e, tabId: string) => controller.toggleKeepAlive(tabId));
  handleUi(IPC.SLEEP_TAB, (_e, tabId: string) => controller.sleepTab(tabId));
  handleUi(IPC.RESET_PINNED_TAB, (_e, tabId: string) => controller.resetPinnedTab(tabId));
  handleUi(IPC.OPEN_DEVTOOLS, (_e, tabId?: string) => controller.openDevTools(tabId));
  handleUi(IPC.SET_ZOOM, (_e, factor: number, tabId?: string) => {
    if (typeof factor === 'number' && Number.isFinite(factor)) {
      controller.setZoom(factor, tabId);
    }
  });
  handleUi(IPC.COPY_CURRENT_URL, () => controller.copyCurrentUrl());
  handleUi(IPC.DUPLICATE_TAB, (_e, tabId: string) => controller.duplicateTab(tabId));
  handleUi(IPC.CLEAR_TODAY_TABS, (_e, spaceId: string) => controller.clearTodayTabs(spaceId));
  handleUi(IPC.PIN_TAB, (_e, tabId: string) => controller.pinTab(tabId));
  handleUi(IPC.PROMOTE_TO_FAVORITE, (_e, tabId: string) =>
    controller.promoteToFavorite(tabId)
  );

  // Split view
  handleUi(IPC.OPEN_SPLIT_VIEW, (_e, tabIdOrUrl: string) =>
    controller.openSplitView(tabIdOrUrl)
  );
  handleUi(IPC.CLOSE_SPLIT_VIEW, (_e, pane?: 'left' | 'right') =>
    controller.closeSplitView(pane)
  );
  handleUi(IPC.SWAP_SPLIT_PANES, () => controller.swapSplitPanes());
  handleUi(IPC.SET_SPLIT_RATIO, (_e, ratio: number) => {
    if (typeof ratio === 'number' && Number.isFinite(ratio)) {
      controller.setSplitRatio(ratio);
    }
  });
  handleUi(IPC.FOCUS_PANE, (_e, pane: 'left' | 'right') => controller.focusPane(pane));
  handleUi(IPC.BEGIN_RESIZE_DRAG, (_e, mode: 'sidebar' | 'split') =>
    controller.setDraggingResize(mode)
  );
  handleUi(IPC.END_RESIZE_DRAG, () => controller.setDraggingResize(null));

  // Sidebar
  handleUi(IPC.TOGGLE_SIDEBAR, () => controller.toggleSidebar());
  handleUi(IPC.SET_SIDEBAR_WIDTH, (_e, width: number) => {
    if (typeof width === 'number' && Number.isFinite(width)) {
      controller.setSidebarWidth(width);
    }
  });
  handleUi(IPC.SET_SIDEBAR_PEEK, (_e, peeking: boolean) => controller.setSidebarPeek(peeking));

  // Spaces, Favorites, Pinned
  handleUi(IPC.SWITCH_SPACE, (_e, spaceId: string) => controller.switchSpace(spaceId));
  handleUi(IPC.CREATE_SPACE, (_e, input: CreateSpaceInput) => controller.createSpace(input));
  handleUi(IPC.UPDATE_SPACE, (_e, input: UpdateSpaceInput) => controller.updateSpace(input));
  handleUi(IPC.DELETE_SPACE, (_e, spaceId: string) => controller.deleteSpace(spaceId));
  handleUi(IPC.OPEN_FAVORITE, (_e, spaceId: string, favoriteId: string, inSplit?: boolean) =>
    controller.openFavorite(spaceId, favoriteId, Boolean(inSplit))
  );
  handleUi(IPC.SAVE_FAVORITE, (_e, input: SaveFavoriteInput) =>
    controller.saveFavorite(input)
  );
  handleUi(IPC.DELETE_FAVORITE, (_e, spaceId: string, favoriteId: string) =>
    controller.deleteFavorite(spaceId, favoriteId)
  );
  handleUi(IPC.REORDER_FAVORITES, (_e, spaceId: string, fromId: string, toId: string) =>
    controller.reorderFavorites(spaceId, fromId, toId)
  );
  handleUi(IPC.OPEN_PINNED, (_e, spaceId: string, pinnedId: string, inSplit?: boolean) =>
    controller.openPinned(spaceId, pinnedId, Boolean(inSplit))
  );
  handleUi(IPC.DELETE_PINNED, (_e, spaceId: string, pinnedId: string) =>
    controller.deletePinned(spaceId, pinnedId)
  );
  handleUi(IPC.REORDER_PINNED_ITEMS, (_e, spaceId: string, fromId: string, toId: string) =>
    controller.reorderPinnedItems(spaceId, fromId, toId)
  );
  handleUi(IPC.CREATE_PINNED_FOLDER, (_e, spaceId: string, title: string) =>
    controller.createPinnedFolder(spaceId, title)
  );
  handleUi(IPC.TOGGLE_PINNED_FOLDER, (_e, spaceId: string, folderId: string) =>
    controller.togglePinnedFolder(spaceId, folderId)
  );

  // Bookmarks
  handleUi(
    IPC.ADD_BOOKMARK,
    (_e, spaceId: string, input: { title: string; url: string; iconUrl?: string }) =>
      controller.addBookmark(spaceId, input)
  );
  handleUi(
    IPC.UPDATE_BOOKMARK,
    (_e, spaceId: string, bookmarkId: string, patch: { title: string; url: string }) =>
      controller.updateBookmark(spaceId, bookmarkId, patch)
  );
  handleUi(
    IPC.RENAME_BOOKMARK,
    (_e, spaceId: string, bookmarkId: string, title: string) =>
      controller.renameBookmark(spaceId, bookmarkId, title)
  );
  handleUi(IPC.DELETE_BOOKMARK, (_e, spaceId: string, bookmarkId: string) =>
    controller.deleteBookmark(spaceId, bookmarkId)
  );
  handleUi(IPC.REORDER_BOOKMARKS, (_e, spaceId: string, fromId: string, toId: string) =>
    controller.reorderBookmarks(spaceId, fromId, toId)
  );
  handleUi(IPC.SHOW_BOOKMARK_CONTEXT_MENU, (_e, spaceId: string, bookmarkId: string) =>
    controller.showBookmarkContextMenu(spaceId, bookmarkId)
  );

  // Overlay & Glance
  handleUi(IPC.SHOW_OVERLAY, (_e, state: OverlayState) => controller.setOverlay(state));
  handleUi(IPC.HIDE_OVERLAY, () => controller.setOverlay(null));
  handleUi(IPC.SET_TAB_SWITCHER_INDEX, (_e, index: number) =>
    controller.setTabSwitcherIndex(index)
  );
  handleUi(IPC.COMMIT_TAB_SWITCHER, (_e, index?: number, inSplit?: boolean) =>
    controller.commitTabSwitcher(index, Boolean(inSplit))
  );
  handleUi(IPC.OPEN_GLANCE, (_e, url: string, spaceId?: string) =>
    controller.openGlance(url, spaceId)
  );
  handleUi(IPC.CLOSE_GLANCE, () => controller.closeGlance());
  handleUi(IPC.EXPAND_GLANCE, (_e, inSplit?: boolean) =>
    controller.expandGlance(Boolean(inSplit))
  );
  handleUi(IPC.GLANCE_GO_BACK, () => controller.glanceGoBack());
  handleUi(IPC.GLANCE_GO_FORWARD, () => controller.glanceGoForward());
  handleUi(IPC.GLANCE_RELOAD, (_e, ignoreCache?: boolean) =>
    controller.glanceReload(Boolean(ignoreCache))
  );
  handleUi(IPC.GLANCE_TOGGLE_MUTE, () => controller.glanceToggleMute());
  handleUi(IPC.GLANCE_COPY_URL, () => controller.glanceCopyUrl());

  // Find in page
  handleUi(IPC.FIND_IN_PAGE, (_e, query: string, forward?: boolean, findNext?: boolean) =>
    controller.findInPage(query, forward ?? true, findNext ?? false)
  );
  handleUi(IPC.STOP_FIND, () => controller.stopFind());

  // Certs, Basic Auth, Permissions & Privacy
  handleUi(
    IPC.RESPOND_CERT_PROMPT,
    (_e, requestId: string, decision: 'trust-permanent' | 'trust-once' | 'deny') =>
      controller.certManager.respondCertPrompt(requestId, decision)
  );
  handleUi(IPC.REVOKE_TRUSTED_CERT, (_e, host: string) =>
    controller.certManager.revokeTrustedCert(host)
  );
  handleUi(
    IPC.RESPOND_AUTH_PROMPT,
    (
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
      _e,
      requestId: string,
      decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
    ) => controller.certManager.respondPermissionPrompt(requestId, decision)
  );
  handleUi(
    IPC.RESPOND_EXTENSION_PERMISSION_PROMPT,
    (_e, requestId: string, granted: boolean) =>
      controller.certManager.respondExtensionPermissionPrompt(requestId, granted)
  );
  handleUi(
    IPC.REVOKE_SITE_PERMISSION,
    (_e, host: string, permission: SitePermissionType) =>
      controller.certManager.revokeSitePermission(host, permission)
  );
  handleUi(IPC.CLEAR_SITE_DATA, (_e, urlOrHost: string, spaceId?: string) =>
    controller.clearSiteData(urlOrHost, spaceId)
  );
  handleUi(IPC.CLEAR_SPACE_DATA, (_e, spaceId: string, scope: 'cache' | 'all') =>
    controller.clearSpaceData(spaceId, scope)
  );

  // Built-in Ad & Tracker Blocker
  handleUi(IPC.ADBLOCKER_UPDATE_CONFIG, (_e, patch: Partial<AdBlockerConfig>) =>
    controller.setAdBlockerConfig(patch)
  );
  handleUi(IPC.ADBLOCKER_TOGGLE_HOST, (_e, urlOrHost: string) =>
    controller.toggleAdBlockerForHost(urlOrHost)
  );
  handleUi(IPC.ADBLOCKER_UPDATE_LISTS, () => controller.adBlocker.updateFilterLists(true));
  handleUi(IPC.SHOW_ADBLOCKER_MENU, () => controller.showAdBlockerMenuForActivePage());

  // Local Password Vault
  handleUi(IPC.SAVE_PASSWORD, (_e, input: SavePasswordInput) => controller.savePassword(input));
  handleUi(IPC.DELETE_PASSWORD, (_e, id: string) => controller.deletePassword(id));
  handleUi(IPC.REVEAL_PASSWORD, (_e, id: string) => controller.revealPassword(id));
  handleUi(IPC.COPY_PASSWORD, (_e, id: string) => controller.copyPasswordToClipboard(id));
  handleUi(IPC.AUTOFILL_PASSWORD, (_e, id: string) => controller.autofillPasswordById(id));
  handleUi(IPC.CAPTURE_PAGE_LOGIN, () => controller.capturePageLoginAndOpenEditor());
  handleUi(IPC.SHOW_PASSWORD_MENU, () => controller.showPasswordMenuForActivePage());
  handleUi(IPC.UNLOCK_PASSWORD_VAULT, () => controller.unlockPasswordVault());
  handleUi(IPC.LOCK_PASSWORD_VAULT, () => controller.lockPasswordVault());

  // Downloads
  handleUi(IPC.OPEN_DOWNLOAD, (_e, id: string) => controller.downloadManager.open(id));
  handleUi(IPC.REVEAL_DOWNLOAD, (_e, id: string) => controller.downloadManager.reveal(id));
  handleUi(IPC.CANCEL_DOWNLOAD, (_e, id: string) => controller.downloadManager.cancel(id));
  handleUi(IPC.CLEAR_DOWNLOADS, () => controller.downloadManager.clearCompleted());

  // Extensions
  handleUi(IPC.INSTALL_EXTENSION_ID, (_e, input: string) => {
    const activePartition = controller.getPartitionForSpace(controller.getActiveSpace());
    return controller.extensionManager.installFromWebStore(input, activePartition);
  });
  handleUi(IPC.INSTALL_UNPACKED_EXTENSION, () =>
    controller.extensionManager.installUnpackedFromDialog(controller.win)
  );
  handleUi(IPC.TOGGLE_EXTENSION, (_e, id: string) =>
    controller.extensionManager.toggleExtension(id)
  );
  handleUi(IPC.UNINSTALL_EXTENSION, (_e, id: string) =>
    controller.extensionManager.uninstall(id)
  );
  handleUi(IPC.OPEN_EXTENSION_OPTIONS, (_e, id: string) => {
    const activePartition = controller.getPartitionForSpace(controller.getActiveSpace());
    const url = controller.extensionManager.getOptionsUrl(id, activePartition);
    if (url) {
      controller.setOverlay(null);
      return controller.openUrl(url, 'new-tab');
    }
    return undefined;
  });
  handleUi(IPC.UPDATE_EXTENSIONS, () => {
    const activePartition = controller.getPartitionForSpace(controller.getActiveSpace());
    return controller.extensionManager.updateAll(activePartition);
  });
  handleUi(IPC.OPEN_WEB_STORE, () => controller.openChromeWebStore());

  // Config & Settings
  handleUi(IPC.OPEN_CONFIG_FILE, () => controller.openConfigFile());
  handleUi(
    IPC.UPDATE_SETTINGS,
    (
      _e,
      patch: {
        appIcon?: AppIconId;
        theme?: ThemeMode;
        hoverPeekEnabled?: boolean;
        autoSleepMinutes?: number;
        searchEngine?: SearchEngineId;
        customSearchUrl?: string;
        defaultAppModePatterns?: string[];
        spaceRoutingRules?: SpaceRoutingRule[];
        shortcuts?: ShortcutOverrides;
      }
    ) => controller.updateSettings(patch)
  );
  handleUi(IPC.SET_RECORDING_SHORTCUT, (_e, recording: boolean) =>
    controller.setRecordingShortcut(Boolean(recording))
  );
  handleUi(IPC.CHECK_TECH_STACK_UPDATES, () => controller.checkTechStackUpdates());
  handleUi(IPC.SET_DEFAULT_BROWSER, () => controller.setAsDefaultBrowser());

  // Page element removal rules
  handleUi(IPC.START_ELEMENT_PICKER, () => controller.startElementPicker());
  handleUi(IPC.REMOVE_PAGE_SELECTOR, (_e, host: string, selector: string) =>
    controller.removePageSelector(host, selector)
  );
  handleUi(IPC.CLEAR_PAGE_MODIFICATIONS, (_e, host: string) =>
    controller.clearPageModifications(host)
  );
}
