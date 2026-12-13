export const IPC = {
  // State sync
  GET_SNAPSHOT: 'velvy:get-snapshot',
  SNAPSHOT_UPDATED: 'velvy:snapshot-updated',

  // Windows & Private Browsing
  NEW_WINDOW: 'velvy:new-window',
  NEW_PRIVATE_WINDOW: 'velvy:new-private-window',

  // Browsing History
  GET_HISTORY: 'velvy:get-history',
  DELETE_HISTORY_ENTRY: 'velvy:delete-history-entry',
  CLEAR_HISTORY: 'velvy:clear-history',

  // Import & Export
  IMPORT_BOOKMARKS_HTML: 'velvy:import-bookmarks-html',
  EXPORT_BOOKMARKS_HTML: 'velvy:export-bookmarks-html',
  IMPORT_PASSWORDS_CSV: 'velvy:import-passwords-csv',
  EXPORT_PASSWORDS_CSV: 'velvy:export-passwords-csv',

  // Search Suggestions
  FETCH_SEARCH_SUGGESTIONS: 'velvy:fetch-search-suggestions',

  // Tabs & navigation
  OPEN_URL: 'velvy:open-url',
  ACTIVATE_TAB: 'velvy:activate-tab',
  CLOSE_TAB: 'velvy:close-tab',
  REOPEN_CLOSED_TAB: 'velvy:reopen-closed-tab',
  TOGGLE_MUTE_TAB: 'velvy:toggle-mute-tab',
  PRINT_PAGE: 'velvy:print-page',
  SAVE_PAGE_AS_PDF: 'velvy:save-page-as-pdf',
  MOVE_TAB_TO_SPACE: 'velvy:move-tab-to-space',
  REORDER_TODAY_TABS: 'velvy:reorder-today-tabs',
  RENAME_TAB: 'velvy:rename-tab',
  RENAME_PINNED: 'velvy:rename-pinned',
  SHOW_TAB_CONTEXT_MENU: 'velvy:show-tab-context-menu',
  START_INLINE_RENAME: 'velvy:start-inline-rename',
  RELOAD_TAB: 'velvy:reload-tab',
  STOP_TAB: 'velvy:stop-tab',
  GO_BACK: 'velvy:go-back',
  GO_FORWARD: 'velvy:go-forward',
  TOGGLE_APP_MODE: 'velvy:toggle-app-mode',
  TOGGLE_KEEP_ALIVE: 'velvy:toggle-keep-alive',
  SLEEP_TAB: 'velvy:sleep-tab',
  RESET_PINNED_TAB: 'velvy:reset-pinned-tab',
  OPEN_DEVTOOLS: 'velvy:open-devtools',
  SET_ZOOM: 'velvy:set-zoom',
  COPY_CURRENT_URL: 'velvy:copy-current-url',
  DUPLICATE_TAB: 'velvy:duplicate-tab',
  CLEAR_TODAY_TABS: 'velvy:clear-today-tabs',
  PIN_TAB: 'velvy:pin-tab',
  PROMOTE_TO_FAVORITE: 'velvy:promote-to-favorite',

  // Split View
  OPEN_SPLIT_VIEW: 'velvy:open-split-view',
  CLOSE_SPLIT_VIEW: 'velvy:close-split-view',
  SWAP_SPLIT_PANES: 'velvy:swap-split-panes',
  SET_SPLIT_RATIO: 'velvy:set-split-ratio',
  FOCUS_PANE: 'velvy:focus-pane',
  BEGIN_RESIZE_DRAG: 'velvy:begin-resize-drag',
  END_RESIZE_DRAG: 'velvy:end-resize-drag',

  // Sidebar & Layout
  TOGGLE_SIDEBAR: 'velvy:toggle-sidebar',
  SET_SIDEBAR_WIDTH: 'velvy:set-sidebar-width',
  SET_SIDEBAR_PEEK: 'velvy:set-sidebar-peek',

  // Spaces, Favorites, Pinned Folders
  SWITCH_SPACE: 'velvy:switch-space',
  CREATE_SPACE: 'velvy:create-space',
  UPDATE_SPACE: 'velvy:update-space',
  DELETE_SPACE: 'velvy:delete-space',
  OPEN_FAVORITE: 'velvy:open-favorite',
  SAVE_FAVORITE: 'velvy:save-favorite',
  DELETE_FAVORITE: 'velvy:delete-favorite',
  REORDER_FAVORITES: 'velvy:reorder-favorites',
  TOGGLE_FAVORITES_SECTION: 'velvy:toggle-favorites-section',
  OPEN_PINNED: 'velvy:open-pinned',
  DELETE_PINNED: 'velvy:delete-pinned',
  REORDER_PINNED_ITEMS: 'velvy:reorder-pinned-items',
  CREATE_PINNED_FOLDER: 'velvy:create-pinned-folder',
  TOGGLE_PINNED_FOLDER: 'velvy:toggle-pinned-folder',
  TOGGLE_PINNED_SECTION: 'velvy:toggle-pinned-section',

  // Bookmarks
  ADD_BOOKMARK: 'velvy:add-bookmark',
  UPDATE_BOOKMARK: 'velvy:update-bookmark',
  RENAME_BOOKMARK: 'velvy:rename-bookmark',
  DELETE_BOOKMARK: 'velvy:delete-bookmark',
  REORDER_BOOKMARKS: 'velvy:reorder-bookmarks',
  CREATE_BOOKMARK_FOLDER: 'velvy:create-bookmark-folder',
  TOGGLE_BOOKMARK_FOLDER: 'velvy:toggle-bookmark-folder',
  SET_ALL_BOOKMARK_FOLDERS_COLLAPSED: 'velvy:set-all-bookmark-folders-collapsed',
  MOVE_BOOKMARK_ITEM: 'velvy:move-bookmark-item',
  SHOW_BOOKMARK_CONTEXT_MENU: 'velvy:show-bookmark-context-menu',

  // Overlay & Glance
  SHOW_OVERLAY: 'velvy:show-overlay',
  HIDE_OVERLAY: 'velvy:hide-overlay',
  SET_TAB_SWITCHER_INDEX: 'velvy:set-tab-switcher-index',
  COMMIT_TAB_SWITCHER: 'velvy:commit-tab-switcher',
  OPEN_GLANCE: 'velvy:open-glance',
  CLOSE_GLANCE: 'velvy:close-glance',
  EXPAND_GLANCE: 'velvy:expand-glance',
  GLANCE_GO_BACK: 'velvy:glance-go-back',
  GLANCE_GO_FORWARD: 'velvy:glance-go-forward',
  GLANCE_RELOAD: 'velvy:glance-reload',
  GLANCE_STOP: 'velvy:glance-stop',
  GLANCE_TOGGLE_MUTE: 'velvy:glance-toggle-mute',
  GLANCE_COPY_URL: 'velvy:glance-copy-url',

  // Find in page
  FIND_IN_PAGE: 'velvy:find-in-page',
  STOP_FIND: 'velvy:stop-find',

  // Certs, Basic Auth, Permissions & Privacy
  RESPOND_CERT_PROMPT: 'velvy:respond-cert-prompt',
  REVOKE_TRUSTED_CERT: 'velvy:revoke-trusted-cert',
  RESPOND_AUTH_PROMPT: 'velvy:respond-auth-prompt',
  RESPOND_PERMISSION_PROMPT: 'velvy:respond-permission-prompt',
  RESPOND_EXTENSION_PERMISSION_PROMPT: 'velvy:respond-extension-permission-prompt',
  SET_SITE_PERMISSION: 'velvy:set-site-permission',
  REVOKE_SITE_PERMISSION: 'velvy:revoke-site-permission',
  RESET_SITE_PERMISSIONS: 'velvy:reset-site-permissions',
  CLEAR_SITE_DATA: 'velvy:clear-site-data',
  CLEAR_SPACE_DATA: 'velvy:clear-space-data',

  // Built-in Ad & Tracker Blocker
  ADBLOCKER_UPDATE_CONFIG: 'velvy:adblocker-update-config',
  ADBLOCKER_TOGGLE_HOST: 'velvy:adblocker-toggle-host',
  ADBLOCKER_UPDATE_LISTS: 'velvy:adblocker-update-lists',
  SHOW_ADBLOCKER_MENU: 'velvy:show-adblocker-menu',

  // Prevent automatic new tabs / popups per host
  TOGGLE_BLOCK_NEW_TABS_HOST: 'velvy:toggle-block-new-tabs-host',
  REMOVE_BLOCK_NEW_TABS_HOST: 'velvy:remove-block-new-tabs-host',
  CLEAR_BLOCK_NEW_TABS_HOSTS: 'velvy:clear-block-new-tabs-hosts',
  SHOW_BLOCK_NEW_TABS_MENU: 'velvy:show-block-new-tabs-menu',

  // Local Password Vault (macOS Keychain via safeStorage)
  SAVE_PASSWORD: 'velvy:save-password',
  DELETE_PASSWORD: 'velvy:delete-password',
  REVEAL_PASSWORD: 'velvy:reveal-password',
  COPY_PASSWORD: 'velvy:copy-password',
  AUTOFILL_PASSWORD: 'velvy:autofill-password',
  CAPTURE_PAGE_LOGIN: 'velvy:capture-page-login',
  SHOW_PASSWORD_MENU: 'velvy:show-password-menu',
  UNLOCK_PASSWORD_VAULT: 'velvy:unlock-password-vault',
  LOCK_PASSWORD_VAULT: 'velvy:lock-password-vault',
  RESPOND_PASSWORD_SAVE_PROMPT: 'velvy:respond-password-save-prompt',
  REMOVE_IGNORED_PASSWORD_HOST: 'velvy:remove-ignored-password-host',

  // Downloads
  OPEN_DOWNLOAD: 'velvy:open-download',
  REVEAL_DOWNLOAD: 'velvy:reveal-download',
  CANCEL_DOWNLOAD: 'velvy:cancel-download',
  CLEAR_DOWNLOADS: 'velvy:clear-downloads',
  CHOOSE_DOWNLOAD_DIR: 'velvy:choose-download-dir',

  // Extensions
  INSTALL_EXTENSION_ID: 'velvy:install-extension-id',
  INSTALL_UNPACKED_EXTENSION: 'velvy:install-unpacked-extension',
  TOGGLE_EXTENSION: 'velvy:toggle-extension',
  TOGGLE_EXTENSION_PIN: 'velvy:toggle-extension-pin',
  UNINSTALL_EXTENSION: 'velvy:uninstall-extension',
  OPEN_EXTENSION_OPTIONS: 'velvy:open-extension-options',
  TRIGGER_EXTENSION_ACTION: 'velvy:trigger-extension-action',
  SHOW_EXTENSION_MENU: 'velvy:show-extension-menu',
  UPDATE_EXTENSIONS: 'velvy:update-extensions',
  OPEN_WEB_STORE: 'velvy:open-web-store',

  // Config & App utilities
  OPEN_CONFIG_FILE: 'velvy:open-config-file',
  UPDATE_SETTINGS: 'velvy:update-settings',
  SET_RECORDING_SHORTCUT: 'velvy:set-recording-shortcut',
  CHECK_TECH_STACK_UPDATES: 'velvy:check-tech-stack-updates',
  SET_DEFAULT_BROWSER: 'velvy:set-default-browser',

  // App Self-Updater (GitHub Releases & hidden Local Package updater)
  CHECK_APP_UPDATE: 'velvy:check-app-update',
  SELECT_LOCAL_APP_UPDATE: 'velvy:select-local-app-update',
  DOWNLOAD_APP_UPDATE: 'velvy:download-app-update',
  CANCEL_APP_UPDATE: 'velvy:cancel-app-update',
  INSTALL_APP_UPDATE: 'velvy:install-app-update',
  OPEN_UPDATE_RELEASE_PAGE: 'velvy:open-update-release-page',

  // Page element removal rules (zapper)
  START_ELEMENT_PICKER: 'velvy:start-element-picker',
  REMOVE_PAGE_SELECTOR: 'velvy:remove-page-selector',
  CLEAR_PAGE_MODIFICATIONS: 'velvy:clear-page-modifications',

  // Inspect API (HTTP Fetch/XHR, WebSocket & Server-Sent Events)
  OPEN_API_INSPECTOR: 'velvy:open-api-inspector',
  CLOSE_API_INSPECTOR: 'velvy:close-api-inspector',
  GET_API_INSPECTOR_STATE: 'velvy:get-api-inspector-state',
  API_INSPECTOR_UPDATED: 'velvy:api-inspector-updated',
  SET_API_INSPECTOR_DOCK: 'velvy:set-api-inspector-dock',
  SET_API_INSPECTOR_SIZE_RATIO: 'velvy:set-api-inspector-size-ratio',
  SET_API_INSPECTOR_PAUSED: 'velvy:set-api-inspector-paused',
  SET_API_INSPECTOR_PRESERVE_LOG: 'velvy:set-api-inspector-preserve-log',
  CLEAR_API_INSPECTOR: 'velvy:clear-api-inspector',
  GET_API_INSPECTOR_RESPONSE_BODY: 'velvy:get-api-inspector-response-body'
} as const;
