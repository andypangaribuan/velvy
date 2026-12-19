import type { ShortcutOverrides } from './shortcuts';

export interface FavoriteApp {
  id: string;
  title: string;
  url: string;
  iconUrl?: string;
  customIcon?: string; // emoji or short label fallback
  appMode: boolean; // IDE/App shortcut passthrough (ideal for code-server)
  keepAlive: boolean; // legacy background keep-alive flag
  preventAutoSleep?: boolean; // per-item override when global autoSleepFavorites is enabled
}

export interface PinnedTabEntry {
  id: string;
  type: 'tab';
  title: string;
  customTitle?: string;
  url: string;
  iconUrl?: string;
  appMode?: boolean;
  preventAutoSleep?: boolean; // per-item override when global autoSleepPinned is enabled
}

export interface PinnedFolderEntry {
  id: string;
  type: 'folder';
  title: string;
  collapsed: boolean;
  children: PinnedTabEntry[];
}

export type PinnedItem = PinnedTabEntry | PinnedFolderEntry;

export interface BookmarkEntry {
  id: string;
  type?: 'bookmark';
  title: string;
  customTitle?: string;
  url: string;
  iconUrl?: string;
  createdAt: string;
}

export interface BookmarkFolderEntry {
  id: string;
  type: 'folder';
  title: string;
  collapsed: boolean;
  children: BookmarkNode[];
  createdAt: string;
}

export type BookmarkNode = BookmarkEntry | BookmarkFolderEntry;

export interface SpaceConfig {
  id: string;
  name: string;
  icon: string;
  accentColor: string;
  partition: string; // e.g. "persist:space-dev" or "persist:velvy-shared"
  isolatedSession: boolean;
  favorites: FavoriteApp[];
  favoritesCollapsed?: boolean;
  pinned: PinnedItem[];
  pinnedCollapsed?: boolean;
  bookmarks: BookmarkNode[];
}

export interface TrustedCertRule {
  host: string;
  fingerprint: string;
  issuerName: string;
  subjectName: string;
  validExpiry: number;
  trustedAt: string;
}

export type SearchEngineId =
  | 'google'
  | 'duckduckgo'
  | 'brave'
  | 'bing'
  | 'kagi'
  | 'perplexity'
  | 'custom';

export const SITE_PERMISSION_TYPES = [
  'geolocation',
  'camera',
  'microphone',
  'notifications',
  'display-capture',
  'clipboard-read',
  'midi',
  'sensors',
  'window-management',
  'idle-detection',
  'speaker-selection',
  'local-network',
  'openExternal'
] as const;

export type SitePermissionType = (typeof SITE_PERMISSION_TYPES)[number] | 'media';

export type SitePermissionDecision = 'allow' | 'deny';

export interface SitePermissionRule {
  host: string;
  permission: SitePermissionType;
  decision: SitePermissionDecision;
  updatedAt: string;
}

export interface SpaceRoutingRule {
  id: string;
  pattern: string; // glob or substring e.g. "*.internal", "localhost:8080"
  spaceId: string;
  enabled: boolean;
}

export interface PageModificationRule {
  host: string;
  selectors: string[];
  updatedAt: string;
}

export type AdBlockerMode = 'ads-and-trackers' | 'ads-only';

export interface AdBlockerConfig {
  enabled: boolean;
  mode: AdBlockerMode;
  cosmeticFiltering: boolean;
  disabledHosts: string[];
}

export const SECURE_DNS_MODES = ['off', 'automatic', 'secure'] as const;
export type SecureDnsMode = (typeof SECURE_DNS_MODES)[number];

export const SECURE_DNS_PROVIDER_IDS = [
  'cloudflare',
  'google',
  'quad9',
  'opendns',
  'nextdns',
  'adguard',
  'cleanbrowsing',
  'custom'
] as const;
export type SecureDnsProviderId = (typeof SECURE_DNS_PROVIDER_IDS)[number];

export interface SecureDnsConfig {
  mode: SecureDnsMode;
  provider: SecureDnsProviderId;
  customTemplates: string; // space- or newline-separated RFC 8484 https:// DoH template URI(s)
}

export const DEFAULT_SECURE_DNS_CONFIG: SecureDnsConfig = {
  mode: 'automatic',
  provider: 'cloudflare',
  customTemplates: ''
};

export interface AdBlockerStatus {
  ready: boolean;
  updating: boolean;
  mode: AdBlockerMode;
  lastUpdatedAt: string | null;
  error: string | null;
}

export interface UnpackedExtensionEntry {
  path: string;
  id?: string;
  name?: string;
  enabled: boolean;
}

export interface RecentUrlEntry {
  url: string;
  title: string;
  visitedAt: string;
}

export interface PersistedTabEntry {
  id: string;
  spaceId: string;
  kind: 'pinned' | 'today';
  pinnedId?: string;
  pinnedUrl?: string;
  title: string;
  customTitle?: string;
  url: string;
  favicon?: string;
  appMode: boolean;
  keepAlive: boolean;
}

export interface PersistedSpaceSession {
  activeTabId: string | null;
  splitRightTabId: string | null;
  splitRatio: number;
  focusedPane: 'left' | 'right';
}

export interface PersistedSessionState {
  tabs: PersistedTabEntry[];
  spaces: Record<string, PersistedSpaceSession>;
}

export const APP_ICON_IDS = ['warm-sunset', 'velvet-ribbon', 'luminous-glass'] as const;
export type AppIconId = (typeof APP_ICON_IDS)[number];
export const DEFAULT_APP_ICON: AppIconId = 'warm-sunset';

export const THEME_MODES = ['dark', 'light', 'system'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedTheme = 'dark' | 'light';
export const DEFAULT_THEME_MODE: ThemeMode = 'dark';
export const DEFAULT_WINDOW_BEZEL = true;
export const MIN_WINDOW_BEZEL_WIDTH = 2;
export const MAX_WINDOW_BEZEL_WIDTH = 10;
export const DEFAULT_WINDOW_BEZEL_WIDTH = 6;
export const DEFAULT_SHOW_SCROLLBARS = true;
export const DEFAULT_DOWNLOAD_DIR = '';
export const DEFAULT_ASK_WHERE_TO_SAVE = false;
export const DEFAULT_SEARCH_SUGGESTIONS_ENABLED = true;
export const DEFAULT_AUTO_CHECK_UPDATES = true;
export const DEFAULT_BLOCK_NEW_TABS_GLOBAL = false;

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'error';

export interface AppUpdateInfo {
  version: string;
  publishedAt: string | null;
  notes: string;
  releaseUrl: string;
  zipUrl: string | null;
  dmgUrl: string | null;
  sha256: string | null;
  size: number | null;
  canAutoInstall: boolean;
}

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  checkedAt: string | null;
  available: AppUpdateInfo | null;
  progress: number; // 0..100
  downloadedBytes: number;
  totalBytes: number;
  error: string | null;
  canSelfReplace: boolean;
  installTargetPath: string | null;
  fallbackReason: string | null;
}

export type ApiInspectorDockSide = 'right' | 'bottom' | 'left' | 'detached';
export type ApiInspectorDockedSide = 'right' | 'bottom' | 'left';
export type ApiEntryKind = 'http' | 'websocket' | 'sse';
export type ApiEntryState = 'pending' | 'open' | 'complete' | 'error';

export interface ApiInspectorMessage {
  id: string;
  direction: 'sent' | 'received';
  timestamp: number; // epoch ms
  data: string;
  opcode?: number; // WebSocket: 1 = text, 2 = binary
  eventName?: string; // SSE event:
  eventId?: string; // SSE id:
}

export interface ApiInspectorEntry {
  id: string;
  kind: ApiEntryKind;
  method: string;
  url: string;
  status: number | null;
  statusText: string;
  mimeType: string;
  resourceType: string;
  startedAt: number; // epoch ms
  durationMs: number | null;
  encodedDataLength: number;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  requestBody: string | null;
  errorText: string | null;
  state: ApiEntryState;
  messages: ApiInspectorMessage[];
}

export interface ApiInspectorState {
  open: boolean;
  tabId: string | null;
  tabTitle: string;
  tabUrl: string;
  dockSide: ApiInspectorDockSide;
  lastDockedSide: ApiInspectorDockedSide;
  sizeRatio: number; // 0.2 .. 0.78
  paused: boolean;
  preserveLog: boolean;
  entries: ApiInspectorEntry[];
}

export interface ApiInspectorResponseBody {
  body: string;
  base64Encoded: boolean;
  error?: string;
}

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  spaceId: string;
  visitedAt: string;
}

export type HistoryClearRange = 'hour' | 'today' | 'week' | 'all';

export interface HistoryQueryResult {
  entries: HistoryEntry[];
  totalCount: number;
}

export interface BookmarksTransferResult {
  ok: boolean;
  cancelled?: boolean;
  count?: number;
  skipped?: number;
  filePath?: string;
  error?: string;
}

export interface PasswordsTransferResult {
  ok: boolean;
  cancelled?: boolean;
  count?: number;
  skipped?: number;
  filePath?: string;
  error?: string;
}

export interface VelvyConfig {
  schemaVersion: 1;
  activeSpaceId: string;
  appIcon: AppIconId;
  theme: ThemeMode;
  windowBezel: boolean;
  windowBezelWidth: number;
  showScrollbars: boolean;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  hoverPeekEnabled: boolean;
  autoSleepMinutes: number; // 0 = disabled
  autoSleepFavorites: boolean; // false = prevent auto-sleep for Favorites (default), true = allow
  autoSleepPinned: boolean; // false = prevent auto-sleep for Pinned pages (default), true = allow
  searchEngine: SearchEngineId;
  customSearchUrl: string;
  searchSuggestionsEnabled: boolean;
  downloadDir: string;
  askWhereToSave: boolean;
  autoCheckUpdates: boolean;
  defaultAppModePatterns: string[];
  shortcuts: ShortcutOverrides;
  spaces: SpaceConfig[];
  spaceRoutingRules: SpaceRoutingRule[];
  trustedCerts: TrustedCertRule[];
  sitePermissions: SitePermissionRule[];
  ignoredPasswordHosts: string[];
  blockNewTabsGlobal: boolean;
  blockNewTabsHosts: string[];
  blockNewTabsAllowedHosts: string[];
  adBlocker: AdBlockerConfig;
  secureDns: SecureDnsConfig;
  pageModifications: PageModificationRule[];
  unpackedExtensions: UnpackedExtensionEntry[];
  disabledExtensionIds: string[];
  unpinnedExtensionIds?: string[];
  recentUrls: RecentUrlEntry[];
  sessionRestore?: PersistedSessionState;
  windowBounds?: {
    x?: number;
    y?: number;
    width: number;
    height: number;
  };
}

export type TabKind = 'favorite' | 'pinned' | 'today';

export interface TabInfo {
  id: string;
  webContentsId: number | null;
  spaceId: string;
  kind: TabKind;
  favoriteId?: string;
  pinnedId?: string;
  pinnedUrl?: string;
  title: string;
  customTitle?: string;
  url: string;
  favicon?: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isAudible: boolean;
  isMuted: boolean;
  isSleeping: boolean;
  appMode: boolean;
  keepAlive: boolean;
  preventAutoSleep?: boolean;
  zoomFactor: number;
  hasPasswordForm?: boolean;
  blockedCount?: number;
  blockedPopupsCount?: number;
  storagePartition?: string;
  loadError?: string;
}

export interface SavedPasswordSummary {
  id: string;
  host: string;
  origin: string;
  username: string;
  note?: string;
  updatedAt: string;
}

export interface SavePasswordInput {
  id?: string;
  urlOrHost: string;
  username: string;
  password: string;
  note?: string;
}

export interface DownloadItemInfo {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  startedAt: number;
}

export interface ExtensionActionAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InstalledExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  path: string;
  isUnpacked: boolean;
  enabled: boolean;
  optionsUrl?: string;
  iconDataUrl?: string;
  hasAction?: boolean;
  hasPopup?: boolean;
  actionTitle?: string;
  badgeText?: string;
  badgeBackgroundColor?: string;
  badgeTextColor?: string;
  pinned?: boolean;
}

export interface TabSwitcherEntry {
  key: string;
  kind: TabKind;
  tabId?: string;
  favoriteId?: string;
  pinnedId?: string;
  folderTitle?: string;
  title: string;
  url: string;
  favicon?: string;
  customIcon?: string;
  isOpen: boolean;
  isActive: boolean;
  isSplitRight: boolean;
  isSleeping: boolean;
  appMode: boolean;
  memoryKb?: number;
}

export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'tabs'
  | 'shortcuts'
  | 'sites'
  | 'passwords'
  | 'routing'
  | 'pages'
  | 'privacy'
  | 'about';

export type OverlayState =
  | null
  | {
      type: 'command-bar';
      initialQuery: string;
      target: 'new-tab' | 'current-tab' | 'split-right';
      openNonce?: number;
    }
  | {
      type: 'tab-switcher';
      entries: TabSwitcherEntry[];
      selectedIndex: number;
      stepNonce?: number;
      stepDelta?: -1 | 1;
    }
  | {
      type: 'find';
      query: string;
      activeMatchOrdinal: number;
      matches: number;
      openNonce?: number;
    }
  | {
      type: 'cert-prompt';
      requestId: string;
      host: string;
      url: string;
      error: string;
      fingerprint: string;
      issuerName: string;
      subjectName: string;
      validStart: number;
      validExpiry: number;
      previouslyTrustedFingerprint?: string;
    }
  | {
      type: 'auth-prompt';
      requestId: string;
      host: string;
      realm: string;
      url: string;
      isProxy: boolean;
      hasSavedCredential?: boolean;
    }
  | {
      type: 'permission-prompt';
      requestId: string;
      host: string;
      url: string;
      permission: SitePermissionType;
      mediaTypes?: string[];
      targetUrl?: string;
      externalScheme?: string;
    }
  | {
      type: 'extension-permission-prompt';
      requestId: string;
      extensionId: string;
      extensionName: string;
      permissions: string[];
      origins: string[];
    }
  | { type: 'extensions' }
  | { type: 'history' }
  | { type: 'settings'; initialTab?: SettingsTab; initialSiteHost?: string }
  | {
      type: 'site-info';
      host: string;
      url: string;
      tabId?: string;
      anchorX?: number;
      anchorY?: number;
    }
  | { type: 'shortcuts' }
  | { type: 'favorite-editor'; spaceId: string; favoriteId?: string; initialUrl?: string; initialTitle?: string }
  | { type: 'bookmark-editor'; spaceId: string; bookmarkId: string }
  | {
      type: 'password-editor';
      passwordId?: string;
      initialUrl?: string;
      initialUsername?: string;
      initialPassword?: string;
      returnToSettingsTab?: SettingsTab;
    }
  | {
      type: 'password-save-prompt';
      requestId: string;
      host: string;
      origin: string;
      username: string;
      passwordLength: number;
      isUpdate: boolean;
      existingId?: string;
    }
  | { type: 'space-editor'; spaceId?: string };

export interface RuntimeVersions {
  app: string;
  chrome: string;
  engine?: string;
  v8?: string;
}

export type TechCategory = 'runtime' | 'extensions' | 'ui' | 'toolchain';

export type VersionCheckStatus = 'idle' | 'latest' | 'update-available' | 'error';

export interface TechStackItem {
  id: string;
  name: string;
  packageName?: string;
  category: TechCategory;
  description: string;
  currentVersion: string;
  latestVersion?: string;
  status: VersionCheckStatus;
  error?: string;
}

export interface TechStackCheckResult {
  checkedAt: string;
  items: TechStackItem[];
  updatesCount: number;
  errorsCount: number;
}

export interface GlanceBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  headerHeight: number;
}

export interface GlanceInfo {
  spaceId: string;
  url: string;
  title: string;
  favicon?: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isAudible: boolean;
  isMuted: boolean;
  blockedCount?: number;
  blockedPopupsCount?: number;
  bounds: GlanceBounds;
}

export interface BrowserSnapshot {
  windowId: string;
  isPrivateWindow: boolean;
  windowCount: number;
  defaultDownloadsDir: string;
  config: VelvyConfig;
  resolvedTheme: ResolvedTheme;
  windowOuterCornerRadius: number;
  activeSpaceId: string;
  tabs: TabInfo[];
  activeTabId: string | null;
  splitRightTabId: string | null;
  savedSplitPair?: { leftTabId: string; rightTabId: string } | null;
  focusedPane: 'left' | 'right';
  splitRatio: number;
  sidebarCollapsed: boolean;
  sidebarPeeking: boolean;
  sidebarWidth: number;
  draggingResize: 'sidebar' | 'split' | null;
  overlay: OverlayState;
  glance: GlanceInfo | null;
  downloads: DownloadItemInfo[];
  extensions: InstalledExtensionInfo[];
  activePartition: string;
  activeWebContentsId: number | null;
  configPath: string;
  extensionsDir: string;
  versions: RuntimeVersions;
  techStack: TechStackItem[];
  techStackCheckedAt: string | null;
  canReopenClosedTab: boolean;
  isDefaultBrowser: boolean;
  savedPasswords: SavedPasswordSummary[];
  passwordVaultAvailable: boolean;
  passwordVaultLocked: boolean;
  passwordVaultTouchIdAvailable: boolean;
  adBlockerStatus: AdBlockerStatus;
  blockNewTabsHosts: string[];
  blockNewTabsAllowedHosts: string[];
  sessionSitePermissions?: SitePermissionRule[];
  secureDnsApplyError?: string | null;
  appUpdate: AppUpdateState;
}

export interface CreateSpaceInput {
  name: string;
  icon: string;
  accentColor: string;
  isolatedSession: boolean;
}

export interface UpdateSpaceInput {
  id: string;
  name: string;
  icon: string;
  accentColor: string;
  isolatedSession: boolean;
}

export interface SaveFavoriteInput {
  spaceId: string;
  id?: string;
  title: string;
  url: string;
  customIcon?: string;
  appMode: boolean;
  keepAlive: boolean;
  preventAutoSleep?: boolean;
}
