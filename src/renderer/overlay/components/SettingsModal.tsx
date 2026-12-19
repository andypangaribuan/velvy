import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  ArrowUpCircle,
  ArrowUpDown,
  Bookmark,
  Check,
  ChevronRight,
  Copy,
  CopyX,
  Cpu,
  Database,
  Download,
  Edit3,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  FingerprintPattern,
  FolderOpen,
  Globe,
  Keyboard,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  Palette,
  PanelLeft,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  Settings,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Unlock,
  Upload,
  X
} from 'lucide-react';
import { countBookmarks } from '@shared/bookmarks';
import {
  DEFAULT_SECURE_DNS_CONFIG,
  DEFAULT_WINDOW_BEZEL_WIDTH,
  MAX_WINDOW_BEZEL_WIDTH,
  MIN_WINDOW_BEZEL_WIDTH,
  type AppIconId,
  type BrowserSnapshot,
  type SearchEngineId,
  type SecureDnsMode,
  type SecureDnsProviderId,
  type SettingsTab,
  type SpaceRoutingRule,
  type TechCategory,
  type TechStackItem,
  type ThemeMode
} from '@shared/types';
import {
  getSecureDnsProvider,
  MAX_CUSTOM_DOH_TEMPLATES,
  normalizeSecureDnsConfig,
  parseCustomDohTemplates,
  resolveHostResolverConfig,
  SECURE_DNS_PROVIDERS
} from '@shared/dns';
import { clampWindowBezelWidth } from '@shared/layout';
import { getEffectiveSitePermissions, getSitePermissionLabel } from '@shared/permissions';
import warmSunsetIcon from '../../shared/icons/warm-sunset.png';
import velvetRibbonIcon from '../../shared/icons/velvet-ribbon.png';
import luminousGlassIcon from '../../shared/icons/luminous-glass.png';
import { SEARCH_ENGINES } from '@shared/url';
import {
  buildComboFromEvent,
  DEFAULT_SHORTCUTS,
  formatShortcutDisplay,
  resolveShortcuts,
  SHORTCUT_DEFINITIONS,
  type ShortcutActionId,
  type ShortcutMap,
  type ShortcutOverrides
} from '@shared/shortcuts';
import { PasswordEditorModal } from './SecurityModals';
import { SiteSettingsPanel } from './SiteSettingsPanel';

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemeMode;
  name: string;
  description: string;
  isDefault?: boolean;
}> = [
  {
    id: 'dark',
    name: 'Dark',
    description: 'Deep obsidian chrome',
    isDefault: true
  },
  {
    id: 'light',
    name: 'Light',
    description: 'Bright macOS surface'
  },
  {
    id: 'system',
    name: 'System',
    description: 'Matches macOS'
  }
];

const WINDOW_BEZEL_OPTIONS: ReadonlyArray<{
  value: boolean;
  name: string;
  description: string;
  isDefault?: boolean;
}> = [
  {
    value: true,
    name: 'With Bezel',
    description: 'Top drag bezel & rounded frame',
    isDefault: true
  },
  {
    value: false,
    name: 'Bezel-less',
    description: 'Full edge-to-edge viewport'
  }
];

const APP_ICON_OPTIONS: ReadonlyArray<{
  id: AppIconId;
  name: string;
  description: string;
  src: string;
  isDefault?: boolean;
}> = [
  {
    id: 'warm-sunset',
    name: 'Warm Sunset',
    description: 'Coral & velvet magenta',
    src: warmSunsetIcon,
    isDefault: true
  },
  {
    id: 'velvet-ribbon',
    name: 'Velvet Ribbon',
    description: 'Violet & orchid silk',
    src: velvetRibbonIcon
  },
  {
    id: 'luminous-glass',
    name: 'Luminous Glass',
    description: 'Sapphire & cyan panes',
    src: luminousGlassIcon
  }
];

const AUTO_SLEEP_PRESETS = [
  { label: 'Off', minutes: 0 },
  { label: '5m', minutes: 5 },
  { label: '10m', minutes: 10 },
  { label: '30m', minutes: 30 },
  { label: '60m', minutes: 60 }
] as const;

type ShortcutFilter = 'all' | 'universal' | 'normal' | 'modified';

const TAB_META: Record<SettingsTab, { title: string; subtitle: string }> = {
  general: {
    title: 'General',
    subtitle: 'Default macOS browser, search engine, downloads, and bookmarks import & export.'
  },
  appearance: {
    title: 'Appearance',
    subtitle: 'Theme, window bezel & thickness, page scrollbars, and macOS Dock icon.'
  },
  tabs: {
    title: 'Tabs & Sidebar',
    subtitle: 'Hover-to-peek sidebar, auto-sleep memory saver, and IDE shortcut passthrough patterns.'
  },
  shortcuts: {
    title: 'Keyboard Shortcuts',
    subtitle: 'Click any binding pill and press a key chord. Press Esc to cancel recording.'
  },
  sites: {
    title: 'Site Settings',
    subtitle: 'Inspect and control allowed, denied, and default permissions per website.'
  },
  passwords: {
    title: 'Local Password Vault',
    subtitle: 'Encrypted locally with macOS Keychain (safeStorage). Never synced or stored in plaintext.'
  },
  routing: {
    title: 'Space Auto-Routing',
    subtitle: 'Automatically open matching URLs and external links in their designated Space.'
  },
  pages: {
    title: 'Modified Pages',
    subtitle: 'Elements hidden permanently with Remove an Element, grouped by host.'
  },
  privacy: {
    title: 'Privacy & Security',
    subtitle:
      'Ad blocker, automatic new-tab blocker, Secure DNS (DoH), permissions, Space data, and TLS certificates.'
  },
  about: {
    title: 'About & Updates',
    subtitle: 'GitHub Releases updates, macOS Apple Silicon runtime stack, and local paths.'
  }
};

type QuickControlKind =
  | 'block-new-tabs'
  | 'ad-blocker'
  | 'theme'
  | 'window-bezel'
  | 'scrollbars'
  | 'hover-peek'
  | 'search-suggestions'
  | 'ask-save'
  | 'auto-check-updates';

interface SettingsCatalogItem {
  id: string;
  tab: SettingsTab;
  title: string;
  description: string;
  keywords: string[];
  quickControl?: QuickControlKind;
}

const SETTINGS_SEARCH_CATALOG: ReadonlyArray<SettingsCatalogItem> = [
  {
    id: 'default-browser',
    tab: 'general',
    title: 'Default macOS Browser',
    description: 'Open http:// and https:// links from Slack, Mail, or Terminal in Velvy.',
    keywords: ['default', 'browser', 'macos', 'links', 'http', 'https', 'protocol']
  },
  {
    id: 'search-engine',
    tab: 'general',
    title: 'Default Search Engine',
    description: 'Choose Google, DuckDuckGo, Brave, Bing, Kagi, Perplexity, or a custom search URL.',
    keywords: ['search', 'engine', 'google', 'duckduckgo', 'brave', 'bing', 'kagi', 'perplexity', 'custom']
  },
  {
    id: 'search-suggestions',
    tab: 'general',
    title: 'Command Bar Search Suggestions',
    description: 'Live autocomplete queries in Command Bar (skips URLs, local hosts, Private windows).',
    keywords: ['suggestions', 'autocomplete', 'command bar', 'search', 'cmd+t', 'cmd+l'],
    quickControl: 'search-suggestions'
  },
  {
    id: 'downloads',
    tab: 'general',
    title: 'Downloads & Save Location',
    description: 'Default download folder for files, PDFs, SFTPGo, and Ask where to save prompt.',
    keywords: ['download', 'downloads', 'folder', 'directory', 'save as', 'sftpgo', 'pdf'],
    quickControl: 'ask-save'
  },
  {
    id: 'bookmarks',
    tab: 'general',
    title: 'Bookmarks Import & Export',
    description: 'Import or export standard Netscape HTML bookmarks for Chrome, Safari, Firefox, and Arc.',
    keywords: ['bookmark', 'bookmarks', 'import', 'export', 'html', 'chrome', 'safari', 'arc']
  },
  {
    id: 'theme',
    tab: 'appearance',
    title: 'Appearance & Theme',
    description: 'Switch interface and website color scheme between Dark, Light, or macOS System.',
    keywords: ['theme', 'appearance', 'dark', 'light', 'system', 'color', 'mode'],
    quickControl: 'theme'
  },
  {
    id: 'window-bezel',
    tab: 'appearance',
    title: 'Window Bezel & Thickness',
    description: 'Toggle With Bezel vs Bezel-less viewport and adjust bezel thickness (2px–10px).',
    keywords: ['bezel', 'border', 'frame', 'bezel-less', 'bezelless', 'thickness', 'slider', 'drag', 'corner'],
    quickControl: 'window-bezel'
  },
  {
    id: 'scrollbars',
    tab: 'appearance',
    title: 'Page Scrollbars',
    description: 'Show or hide scrollbars on web pages while keeping trackpad & wheel scrolling.',
    keywords: ['scrollbar', 'scrollbars', 'scroll', 'hide', 'show', 'bar'],
    quickControl: 'scrollbars'
  },
  {
    id: 'app-icon',
    tab: 'appearance',
    title: 'macOS App Icon',
    description: 'Switch Dock and App Switcher icon between Warm Sunset, Velvet Ribbon, and Luminous Glass.',
    keywords: ['icon', 'dock', 'logo', 'warm sunset', 'velvet ribbon', 'luminous glass']
  },
  {
    id: 'hover-peek',
    tab: 'tabs',
    title: 'Hover-to-Peek Sidebar',
    description: 'Move pointer to the left screen edge while collapsed to slide out the sidebar.',
    keywords: ['sidebar', 'hover', 'peek', 'collapse', 'expand', 'slide'],
    quickControl: 'hover-peek'
  },
  {
    id: 'auto-sleep',
    tab: 'tabs',
    title: 'Auto-Sleep Idle Tabs',
    description: 'Hibernate inactive background tabs to save RAM, with Favorite & Pinned sleep policies.',
    keywords: ['sleep', 'auto-sleep', 'auto sleep', 'ram', 'memory', 'idle', 'favorite', 'pinned', 'prevent']
  },
  {
    id: 'ide-patterns',
    tab: 'tabs',
    title: 'IDE Shortcut Passthrough Patterns',
    description: 'URL substrings where Cmd+W, Cmd+P, Cmd+F, and Cmd+K pass straight to web IDEs.',
    keywords: ['ide', 'code-server', 'vscode', 'passthrough', 'shortcuts', 'pattern', 'developer']
  },
  {
    id: 'shortcuts',
    tab: 'shortcuts',
    title: 'Keyboard Shortcuts',
    description: 'View, search, and rebind Velvy keyboard shortcuts for Normal & IDE Mode.',
    keywords: ['shortcut', 'shortcuts', 'keybinding', 'hotkey', 'keyboard', 'cmd', 'chord']
  },
  {
    id: 'passwords',
    tab: 'passwords',
    title: 'Local Password Vault',
    description: 'macOS Keychain & Touch ID encrypted logins, autofill, CSV import/export, and never-saved sites.',
    keywords: ['password', 'passwords', 'vault', 'keychain', 'touch id', 'fingerprint', 'autofill', 'login', 'csv', 'never']
  },
  {
    id: 'space-routing',
    tab: 'routing',
    title: 'Space Auto-Routing Rules',
    description: 'Automatically open matching URLs and external links inside their designated Space.',
    keywords: ['space', 'routing', 'auto-route', 'route', 'rule', 'work', 'personal', 'wildcard']
  },
  {
    id: 'modified-pages',
    tab: 'pages',
    title: 'Modified Pages (Element Zapper)',
    description: 'Manage or restore page elements permanently hidden with Remove an Element.',
    keywords: ['zapper', 'remove element', 'hidden', 'modified', 'selector', 'css', 'restore']
  },
  {
    id: 'ad-blocker',
    tab: 'privacy',
    title: 'Built-in Ad & Tracker Blocker',
    description: 'EasyList & EasyPrivacy network + cosmetic blocking, filter list updates, and paused sites.',
    keywords: ['ad', 'ads', 'adblock', 'adblocker', 'tracker', 'trackers', 'easylist', 'ublock', 'shield', 'cosmetic'],
    quickControl: 'ad-blocker'
  },
  {
    id: 'block-new-tabs',
    tab: 'privacy',
    title: 'Prevent Automatic New Tabs',
    description: 'Block websites from automatically opening ad tabs & popups on all pages or per site.',
    keywords: [
      'new tab',
      'new tabs',
      'prevent',
      'popup',
      'popups',
      'popunder',
      'manga',
      'ads',
      'automatic',
      'window.open',
      'target blank',
      'all pages',
      'all sites',
      'global',
      'exception'
    ],
    quickControl: 'block-new-tabs'
  },
  {
    id: 'secure-dns',
    tab: 'privacy',
    title: 'DNS Provider (Secure DNS / DoH)',
    description: 'Encrypted DNS-over-HTTPS via OS Default, Cloudflare, Google, Quad9, Mullvad, AdGuard, NextDNS, or Custom.',
    keywords: ['dns', 'doh', 'cloudflare', 'google', 'quad9', 'mullvad', 'adguard', 'nextdns', 'provider', 'resolver', 'encrypted']
  },
  {
    id: 'site-permissions',
    tab: 'sites',
    title: 'Site Settings & Permissions',
    description:
      'View and change Allowed, Denied, or Ask permissions per website (Location, Camera, Microphone, Notifications, Screen Share, Clipboard, MIDI, Local Network).',
    keywords: [
      'site settings',
      'site',
      'permission',
      'permissions',
      'allowed',
      'denied',
      'blocked',
      'camera',
      'microphone',
      'screen share',
      'notifications',
      'clipboard',
      'location',
      'geolocation',
      'midi',
      'sensors',
      'local network',
      'pna'
    ]
  },
  {
    id: 'space-data',
    tab: 'privacy',
    title: 'Space Cookies & Cache',
    description: 'Clear cached files or cookies & site storage independently for each Space.',
    keywords: ['cookie', 'cookies', 'cache', 'storage', 'clear data', 'clear', 'session', 'space']
  },
  {
    id: 'trusted-certs',
    tab: 'privacy',
    title: 'Trusted Self-Signed Certificates',
    description: 'Inspect or revoke SHA-256 pinned internal HTTPS self-signed certificates.',
    keywords: ['cert', 'certificate', 'certificates', 'tls', 'ssl', 'self-signed', 'https', 'fingerprint', 'revoke']
  },
  {
    id: 'software-update',
    tab: 'about',
    title: 'Software Updates (GitHub Releases)',
    description: 'Check for new Velvy releases on GitHub, download with SHA-256 verification, and auto-update.',
    keywords: ['update', 'updates', 'version', 'github', 'release', 'upgrade', 'relaunch', 'auto-check'],
    quickControl: 'auto-check-updates'
  },
  {
    id: 'local-paths',
    tab: 'about',
    title: 'Configuration File & Local Paths',
    description: 'Open ~/.config/velvy/config.json and inspect local extensions directory.',
    keywords: ['config', 'config.json', 'json', 'path', 'extensions', 'directory', 'file']
  }
];

const QUICK_SEARCH_SUGGESTIONS = [
  'Site settings',
  'New tabs',
  'DNS',
  'Bezel',
  'Scrollbars',
  'Passwords'
] as const;

const SIDEBAR_NAV_GROUPS: ReadonlyArray<{ label: string; tabs: ReadonlyArray<SettingsTab> }> = [
  { label: 'Browser', tabs: ['general', 'appearance', 'tabs', 'shortcuts'] },
  { label: 'Privacy & Data', tabs: ['sites', 'privacy', 'passwords', 'routing', 'pages'] },
  { label: 'System', tabs: ['about'] }
];

const TECH_LIBRARY_GROUPS: Array<{ category: Exclude<TechCategory, 'runtime'>; label: string }> = [
  { category: 'extensions', label: 'Browser Capabilities & Extensions' },
  { category: 'ui', label: 'UI Framework & Styling' },
  { category: 'toolchain', label: 'Build, Language & Packaging' }
];

function formatDateShort(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

function formatTimeShort(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fallback for file:// renderer contexts
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

export const SettingsModal: React.FC<{
  snapshot: BrowserSnapshot;
  initialTab?: SettingsTab;
  initialSiteHost?: string;
}> = ({ snapshot, initialTab, initialSiteHost }) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab ?? 'general');
  const [selectedSiteHost, setSelectedSiteHost] = useState<string | null>(initialSiteHost ?? null);
  const [settingsQuery, setSettingsQuery] = useState('');
  const [selectedSearchIndex, setSelectedSearchIndex] = useState(0);
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(null);
  const settingsSearchInputRef = useRef<HTMLInputElement>(null);
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollTargetRef = useRef<string | null>(null);
  const [autoSleepMinutes, setAutoSleepMinutes] = useState(
    String(snapshot.config.autoSleepMinutes ?? 10)
  );
  const [searchEngine, setSearchEngine] = useState<SearchEngineId>(
    snapshot.config.searchEngine ?? 'google'
  );
  const [customSearchUrl, setCustomSearchUrl] = useState(snapshot.config.customSearchUrl ?? '');
  const [patternsText, setPatternsText] = useState(
    snapshot.config.defaultAppModePatterns.join(', ')
  );
  const [routingRulesDraft, setRoutingRulesDraft] = useState<SpaceRoutingRule[]>(() =>
    snapshot.config.spaceRoutingRules.map((r) => ({ ...r }))
  );
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleSpaceId, setNewRuleSpaceId] = useState(
    snapshot.config.spaces.some((s) => s.id === snapshot.activeSpaceId)
      ? snapshot.activeSpaceId
      : snapshot.config.spaces[0]?.id || ''
  );
  const [transferSpaceId, setTransferSpaceId] = useState(
    snapshot.config.spaces.some((s) => s.id === snapshot.activeSpaceId)
      ? snapshot.activeSpaceId
      : snapshot.config.spaces[0]?.id || ''
  );
  const [bezelWidthDraft, setBezelWidthDraft] = useState(() =>
    clampWindowBezelWidth(snapshot.config.windowBezelWidth ?? DEFAULT_WINDOW_BEZEL_WIDTH)
  );
  const bezelWidthTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingBezelWidthRef = useRef<number | null>(null);
  const persistedSecureDns = normalizeSecureDnsConfig(
    snapshot.config.secureDns,
    DEFAULT_SECURE_DNS_CONFIG
  );
  const [customDnsDraft, setCustomDnsDraft] = useState(persistedSecureDns.customTemplates);
  const lastEnabledDnsModeRef = useRef<Exclude<SecureDnsMode, 'off'>>(
    persistedSecureDns.mode === 'secure' ? 'secure' : 'automatic'
  );
  const [bookmarksTransferNotice, setBookmarksTransferNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [passwordsTransferNotice, setPasswordsTransferNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [shortcutDraft, setShortcutDraft] = useState<ShortcutMap>(() =>
    resolveShortcuts(snapshot.config.shortcuts)
  );
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [shortcutQuery, setShortcutQuery] = useState('');
  const [shortcutFilter, setShortcutFilter] = useState<ShortcutFilter>('all');
  const [pageQuery, setPageQuery] = useState('');
  const [passwordQuery, setPasswordQuery] = useState('');
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, string>>({});
  const [copiedPasswordId, setCopiedPasswordId] = useState<string | null>(null);
  const [vaultUnlocking, setVaultUnlocking] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [clearedNotice, setClearedNotice] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [showOnlyTechUpdates, setShowOnlyTechUpdates] = useState(false);
  const [copiedUpdates, setCopiedUpdates] = useState(false);
  const [showHiddenEngineTools, setShowHiddenEngineTools] = useState(false);
  const [confirmReplaceApp, setConfirmReplaceApp] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [passwordEditorState, setPasswordEditorState] = useState<{ passwordId?: string } | null>(
    null
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyPwdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyUpdatesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const clearedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsIconClicksRef = useRef(0);
  const settingsIconClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const vaultSessionRef = useRef(0);

  const clearAllRevealTimers = (): void => {
    for (const t of revealTimersRef.current.values()) clearTimeout(t);
    revealTimersRef.current.clear();
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      vaultSessionRef.current += 1;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyPwdTimerRef.current) clearTimeout(copyPwdTimerRef.current);
      if (copyUpdatesTimerRef.current) clearTimeout(copyUpdatesTimerRef.current);
      clearAllRevealTimers();
      if (clearedTimerRef.current) clearTimeout(clearedTimerRef.current);
      if (settingsIconClickTimerRef.current) clearTimeout(settingsIconClickTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (bezelWidthTimerRef.current) {
        clearTimeout(bezelWidthTimerRef.current);
        if (pendingBezelWidthRef.current !== null) {
          void window.velvy.updateSettings({ windowBezelWidth: pendingBezelWidthRef.current });
          pendingBezelWidthRef.current = null;
        }
      }
    };
  }, []);

  // Keep local bezel width draft synchronized with external config updates
  const persistedBezelWidth = clampWindowBezelWidth(
    snapshot.config.windowBezelWidth ?? DEFAULT_WINDOW_BEZEL_WIDTH
  );
  useEffect(() => {
    if (pendingBezelWidthRef.current === null) {
      setBezelWidthDraft(persistedBezelWidth);
    }
  }, [persistedBezelWidth]);

  useEffect(() => {
    setCustomDnsDraft(persistedSecureDns.customTemplates);
  }, [persistedSecureDns.customTemplates]);

  useEffect(() => {
    setAutoSleepMinutes(String(snapshot.config.autoSleepMinutes ?? 10));
  }, [snapshot.config.autoSleepMinutes]);

  useEffect(() => {
    setSearchEngine(snapshot.config.searchEngine ?? 'google');
  }, [snapshot.config.searchEngine]);

  useEffect(() => {
    if (!confirmReplaceApp) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setConfirmReplaceApp(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmReplaceApp]);

  // Cmd+F (or '/' outside inputs) focuses global Settings search; Escape clears active search first
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (recordingId !== null || passwordEditorState !== null || confirmReplaceApp) return;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        settingsSearchInputRef.current?.focus();
        settingsSearchInputRef.current?.select();
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === '/') {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !target?.isContentEditable) {
          e.preventDefault();
          e.stopPropagation();
          settingsSearchInputRef.current?.focus();
          settingsSearchInputRef.current?.select();
          return;
        }
      }
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && settingsQuery.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setSettingsQuery('');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingId, passwordEditorState, confirmReplaceApp, settingsQuery]);

  // Scroll smoothly to target setting card after jumping from global search
  useEffect(() => {
    const targetId = pendingScrollTargetRef.current;
    if (!targetId || settingsQuery.trim().length > 0) return;
    pendingScrollTargetRef.current = null;
    const raf = requestAnimationFrame(() => {
      const container = detailScrollRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(`[data-setting-id="${targetId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTab, settingsQuery]);

  useEffect(() => {
    if (persistedSecureDns.mode === 'automatic' || persistedSecureDns.mode === 'secure') {
      lastEnabledDnsModeRef.current = persistedSecureDns.mode;
    }
  }, [persistedSecureDns.mode]);

  const flushBezelWidth = (value?: number): void => {
    if (bezelWidthTimerRef.current) {
      clearTimeout(bezelWidthTimerRef.current);
      bezelWidthTimerRef.current = null;
    }
    const target = value ?? pendingBezelWidthRef.current;
    pendingBezelWidthRef.current = null;
    if (target !== null && target !== undefined) {
      void window.velvy.updateSettings({ windowBezelWidth: clampWindowBezelWidth(target) });
    }
  };

  const scheduleBezelWidthCommit = (next: number): void => {
    const clamped = clampWindowBezelWidth(next);
    setBezelWidthDraft(clamped);
    pendingBezelWidthRef.current = clamped;
    if (bezelWidthTimerRef.current) clearTimeout(bezelWidthTimerRef.current);
    bezelWidthTimerRef.current = setTimeout(() => {
      flushBezelWidth();
    }, 90);
  };

  const handleSettingsIconClick = (): void => {
    settingsIconClicksRef.current += 1;
    if (settingsIconClickTimerRef.current) clearTimeout(settingsIconClickTimerRef.current);
    if (settingsIconClicksRef.current >= 3) {
      settingsIconClicksRef.current = 0;
      setShowHiddenEngineTools((prev) => !prev);
      return;
    }
    settingsIconClickTimerRef.current = setTimeout(() => {
      settingsIconClicksRef.current = 0;
    }, 650);
  };

  // Sync recording lock with main process so ShortcutManager never intercepts recorded keys
  useEffect(() => {
    void window.velvy.setRecordingShortcut(recordingId !== null);
    return () => {
      void window.velvy.setRecordingShortcut(false);
    };
  }, [recordingId]);

  useEffect(() => {
    if (!recordingId) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setRecordingId(null);
        return;
      }

      const combo = buildComboFromEvent({
        meta: e.metaKey,
        control: e.ctrlKey,
        alt: e.altKey,
        shift: e.shiftKey,
        code: e.code,
        key: e.key
      });
      if (!combo) return;

      setShortcutDraft((prev) => ({ ...prev, [recordingId]: combo }));
      setRecordingId(null);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingId]);

  const selectTab = (tab: SettingsTab, opts?: { keepSearch?: boolean; scrollTop?: boolean }): void => {
    setRecordingId(null);
    if (!opts?.keepSearch) {
      setSettingsQuery('');
    }
    if (tab !== 'passwords') {
      vaultSessionRef.current += 1;
      clearAllRevealTimers();
      setRevealedPasswords({});
    }
    setActiveTab(tab);
    if (opts?.scrollTop !== false) {
      requestAnimationFrame(() => {
        if (detailScrollRef.current && !pendingScrollTargetRef.current) {
          detailScrollRef.current.scrollTop = 0;
        }
      });
    }
  };

  const jumpToSetting = (
    tab: SettingsTab,
    settingId?: string,
    opts?: { shortcutFilterQuery?: string; siteHost?: string }
  ): void => {
    if (opts?.shortcutFilterQuery !== undefined) {
      setShortcutQuery(opts.shortcutFilterQuery);
      setShortcutFilter('all');
    }
    if (tab === 'sites') {
      setSelectedSiteHost(opts?.siteHost ?? null);
    }
    if (settingId) {
      pendingScrollTargetRef.current = settingId;
      setHighlightedSettingId(settingId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) setHighlightedSettingId(null);
      }, 1600);
    }
    selectTab(tab, { keepSearch: false, scrollTop: !settingId });
  };

  const sectionCardHighlight = (id: string): string =>
    highlightedSettingId === id
      ? 'ring-2 ring-indigo-400/80 shadow-[0_0_24px_rgba(99,102,241,0.2)] transition-shadow duration-300'
      : 'transition-shadow duration-300';

  useEffect(() => {
    if (initialTab) {
      selectTab(initialTab);
    }
    if (initialSiteHost !== undefined) {
      setSelectedSiteHost(initialSiteHost || null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab, initialSiteHost]);

  const savedShortcuts = useMemo(
    () => resolveShortcuts(snapshot.config.shortcuts),
    [snapshot.config.shortcuts]
  );

  const parsedPatterns = useMemo(
    () =>
      Array.from(
        new Set(
          patternsText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ),
    [patternsText]
  );

  const normalizedSleepMinutes = useMemo(() => {
    const parsed = Number.parseInt(autoSleepMinutes, 10);
    return Number.isNaN(parsed) ? 10 : Math.max(0, Math.min(1440, parsed));
  }, [autoSleepMinutes]);

  const isDirty = useMemo(() => {
    if (normalizedSleepMinutes !== (snapshot.config.autoSleepMinutes ?? 10)) return true;
    if (searchEngine !== (snapshot.config.searchEngine ?? 'google')) return true;
    if (customSearchUrl.trim() !== (snapshot.config.customSearchUrl ?? '').trim()) return true;
    if (parsedPatterns.join('\0') !== snapshot.config.defaultAppModePatterns.join('\0')) {
      return true;
    }
    if (
      JSON.stringify(routingRulesDraft) !== JSON.stringify(snapshot.config.spaceRoutingRules)
    ) {
      return true;
    }
    for (const def of SHORTCUT_DEFINITIONS) {
      if (shortcutDraft[def.id] !== savedShortcuts[def.id]) return true;
    }
    return false;
  }, [
    normalizedSleepMinutes,
    searchEngine,
    customSearchUrl,
    parsedPatterns,
    routingRulesDraft,
    shortcutDraft,
    savedShortcuts,
    snapshot.config
  ]);

  const modifiedShortcutCount = useMemo(() => {
    let count = 0;
    for (const def of SHORTCUT_DEFINITIONS) {
      if (shortcutDraft[def.id] !== def.defaultCombo) count += 1;
    }
    return count;
  }, [shortcutDraft]);

  useEffect(() => {
    if (shortcutFilter === 'modified' && modifiedShortcutCount === 0) {
      setShortcutFilter('all');
    }
  }, [shortcutFilter, modifiedShortcutCount]);

  // Detect duplicate bindings across active shortcuts
  const duplicateCombos = useMemo(() => {
    const counts = new Map<string, number>();
    for (const def of SHORTCUT_DEFINITIONS) {
      const val = shortcutDraft[def.id]?.toLowerCase();
      if (!val) continue;
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [k, c] of counts) {
      if (c > 1) dups.add(k);
    }
    return dups;
  }, [shortcutDraft]);

  const filteredShortcutGroups = useMemo(() => {
    const q = shortcutQuery.trim().toLowerCase();
    const groups: Array<'universal' | 'normal'> =
      shortcutFilter === 'universal'
        ? ['universal']
        : shortcutFilter === 'normal'
          ? ['normal']
          : ['universal', 'normal'];

    return groups
      .map((group) => {
        const defs = SHORTCUT_DEFINITIONS.filter((def) => {
          if (def.group !== group) return false;
          if (shortcutFilter === 'modified' && shortcutDraft[def.id] === def.defaultCombo) {
            return false;
          }
          if (!q) return true;
          const combo = shortcutDraft[def.id] ?? '';
          const display = formatShortcutDisplay(combo);
          return (
            def.label.toLowerCase().includes(q) ||
            def.id.toLowerCase().includes(q) ||
            combo.toLowerCase().includes(q) ||
            display.toLowerCase().includes(q)
          );
        });
        return { group, defs };
      })
      .filter((entry) => entry.defs.length > 0);
  }, [shortcutDraft, shortcutFilter, shortcutQuery]);

  const totalRemovedElements = useMemo(
    () => snapshot.config.pageModifications.reduce((sum, m) => sum + m.selectors.length, 0),
    [snapshot.config.pageModifications]
  );

  const filteredPageMods = useMemo(() => {
    const q = pageQuery.trim().toLowerCase();
    if (!q) return snapshot.config.pageModifications;
    return snapshot.config.pageModifications.filter(
      (mod) =>
        mod.host.toLowerCase().includes(q) ||
        mod.selectors.some((sel) => sel.toLowerCase().includes(q))
    );
  }, [pageQuery, snapshot.config.pageModifications]);

  const filteredPasswords = useMemo(() => {
    const q = passwordQuery.trim().toLowerCase();
    if (!q) return snapshot.savedPasswords;
    return snapshot.savedPasswords.filter(
      (p) =>
        p.host.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q) ||
        (p.note && p.note.toLowerCase().includes(q))
    );
  }, [passwordQuery, snapshot.savedPasswords]);

  const handleToggleRevealPassword = async (id: string): Promise<void> => {
    const existingTimer = revealTimersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      revealTimersRef.current.delete(id);
    }
    if (revealedPasswords[id]) {
      setRevealedPasswords((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    const sessionToken = vaultSessionRef.current;
    const secret = await window.velvy.revealPassword(id);
    if (!secret || !isMountedRef.current || vaultSessionRef.current !== sessionToken) return;
    setRevealedPasswords((prev) => ({ ...prev, [id]: secret.password }));
    const timer = setTimeout(() => {
      revealTimersRef.current.delete(id);
      if (!isMountedRef.current) return;
      setRevealedPasswords((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 15000);
    revealTimersRef.current.set(id, timer);
  };

  const handleCopySavedPassword = async (id: string): Promise<void> => {
    const ok = await window.velvy.copyPassword(id);
    if (!ok || !isMountedRef.current) return;
    setCopiedPasswordId(id);
    if (copyPwdTimerRef.current) clearTimeout(copyPwdTimerRef.current);
    copyPwdTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setCopiedPasswordId(null);
    }, 1600);
  };

  const runtimeTechItems = useMemo(
    () => snapshot.techStack.filter((item) => item.category === 'runtime'),
    [snapshot.techStack]
  );

  const libraryTechItems = useMemo(
    () => snapshot.techStack.filter((item) => item.category !== 'runtime'),
    [snapshot.techStack]
  );

  const outdatedTechItems = useMemo(
    () => snapshot.techStack.filter((item) => item.status === 'update-available'),
    [snapshot.techStack]
  );

  const outdatedLibraryCount = useMemo(
    () => libraryTechItems.filter((item) => item.status === 'update-available').length,
    [libraryTechItems]
  );

  const errorTechCount = useMemo(
    () => snapshot.techStack.filter((item) => item.status === 'error').length,
    [snapshot.techStack]
  );

  useEffect(() => {
    if (showOnlyTechUpdates && outdatedLibraryCount === 0) {
      setShowOnlyTechUpdates(false);
    }
  }, [showOnlyTechUpdates, outdatedLibraryCount]);

  const handleCheckTechStack = async (): Promise<void> => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    try {
      await window.velvy.checkTechStackUpdates();
    } finally {
      if (isMountedRef.current) setCheckingUpdates(false);
    }
  };

  const handleCopyUpdates = async (): Promise<void> => {
    if (outdatedTechItems.length === 0) return;
    const lines = [
      'Please update these technologies in Velvy:',
      ...outdatedTechItems.map(
        (item) => `- ${item.name}: ${item.currentVersion} -> ${item.latestVersion ?? 'latest'}`
      )
    ];
    await copyToClipboard(lines.join('\n'));
    if (!isMountedRef.current) return;
    setCopiedUpdates(true);
    if (copyUpdatesTimerRef.current) clearTimeout(copyUpdatesTimerRef.current);
    copyUpdatesTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setCopiedUpdates(false);
    }, 1800);
  };

  useEffect(() => {
    const fallbackSpaceId = snapshot.config.spaces.some((s) => s.id === snapshot.activeSpaceId)
      ? snapshot.activeSpaceId
      : snapshot.config.spaces[0]?.id || '';
    if (!snapshot.config.spaces.some((s) => s.id === newRuleSpaceId)) {
      setNewRuleSpaceId(fallbackSpaceId);
    }
    if (!snapshot.config.spaces.some((s) => s.id === transferSpaceId)) {
      setTransferSpaceId(fallbackSpaceId);
    }
  }, [snapshot.config.spaces, snapshot.activeSpaceId, newRuleSpaceId, transferSpaceId]);

  const handleAddRoutingRule = (): void => {
    const cleanPattern = newRulePattern.trim();
    if (!cleanPattern || !newRuleSpaceId) return;
    setRoutingRulesDraft((prev) => {
      if (
        prev.some(
          (r) =>
            r.pattern.toLowerCase() === cleanPattern.toLowerCase() && r.spaceId === newRuleSpaceId
        )
      ) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `route-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          pattern: cleanPattern,
          spaceId: newRuleSpaceId,
          enabled: true
        }
      ];
    });
    setNewRulePattern('');
  };

  const handleClearSpaceData = async (
    spaceId: string,
    scope: 'cache' | 'all',
    spaceName: string
  ): Promise<void> => {
    await window.velvy.clearSpaceData(spaceId, scope);
    if (!isMountedRef.current) return;
    setClearedNotice(
      scope === 'cache'
        ? `Cleared cache for ${spaceName}`
        : `Cleared cookies & site data for ${spaceName}`
    );
    if (clearedTimerRef.current) clearTimeout(clearedTimerRef.current);
    clearedTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setClearedNotice(null);
    }, 2400);
  };

  const handleDiscard = (): void => {
    setRecordingId(null);
    setAutoSleepMinutes(String(snapshot.config.autoSleepMinutes ?? 10));
    setSearchEngine(snapshot.config.searchEngine ?? 'google');
    setCustomSearchUrl(snapshot.config.customSearchUrl ?? '');
    setPatternsText(snapshot.config.defaultAppModePatterns.join(', '));
    setRoutingRulesDraft(snapshot.config.spaceRoutingRules.map((r) => ({ ...r })));
    setShortcutDraft(resolveShortcuts(snapshot.config.shortcuts));
  };

  const hasInvalidCustomSearch =
    searchEngine === 'custom' && !/^https?:\/\//i.test(customSearchUrl.trim());

  const handleSave = async (): Promise<void> => {
    if (hasInvalidCustomSearch) return;
    setRecordingId(null);
    const overrides: ShortcutOverrides = {};
    for (const def of SHORTCUT_DEFINITIONS) {
      if (shortcutDraft[def.id] !== DEFAULT_SHORTCUTS[def.id]) {
        overrides[def.id] = shortcutDraft[def.id];
      }
    }
    const validSpaceIds = new Set(snapshot.config.spaces.map((s) => s.id));
    const cleanedRules = routingRulesDraft
      .filter((r) => Boolean(r && r.pattern.trim() && validSpaceIds.has(r.spaceId)))
      .map((r) => ({ ...r, pattern: r.pattern.trim() }));
    const cleanedCustomUrl = /^https?:\/\//i.test(customSearchUrl.trim())
      ? customSearchUrl.trim()
      : '';
    // Private windows carry only the synthetic `space-private` Space in
    // `snapshot.config.spaces`, so never overwrite persisted Space routing rules
    // from inside a Private window.
    await window.velvy.updateSettings({
      autoSleepMinutes: normalizedSleepMinutes,
      searchEngine,
      customSearchUrl: cleanedCustomUrl,
      defaultAppModePatterns: parsedPatterns,
      ...(snapshot.isPrivateWindow ? {} : { spaceRoutingRules: cleanedRules }),
      shortcuts: overrides
    });
    if (!isMountedRef.current) return;
    setAutoSleepMinutes(String(normalizedSleepMinutes));
    setCustomSearchUrl(cleanedCustomUrl);
    setPatternsText(parsedPatterns.join(', '));
    setRoutingRulesDraft(cleanedRules);
    setSavedToast(true);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setSavedToast(false);
    }, 2000);
  };

  const appUpdate = snapshot.appUpdate;
  const hasAppUpdateReadyOrAvailable =
    appUpdate.status === 'available' || appUpdate.status === 'ready';

  useEffect(() => {
    if (appUpdate.status !== 'ready') {
      setConfirmReplaceApp(false);
    }
  }, [appUpdate.status]);

  const blockNewTabsGlobal = snapshot.config.blockNewTabsGlobal ?? false;
  const activeBlockNewTabsList = blockNewTabsGlobal
    ? snapshot.config.blockNewTabsAllowedHosts
    : snapshot.config.blockNewTabsHosts;

  const effectiveSitePermissions = useMemo(
    () => getEffectiveSitePermissions(snapshot),
    [snapshot]
  );

  const privacyBadgeCount =
    snapshot.config.trustedCerts.length + activeBlockNewTabsList.length;

  const trimmedSettingsQuery = settingsQuery.trim();
  const isSearchingSettings = trimmedSettingsQuery.length > 0;

  const globalSearchResults = useMemo(() => {
    const q = trimmedSettingsQuery.toLowerCase();
    if (!q) {
      return {
        settings: [] as SettingsCatalogItem[],
        shortcuts: [] as Array<{ id: ShortcutActionId; label: string; combo: string; display: string }>,
        matchedRules: [] as Array<{
          key: string;
          label: string;
          detail: string;
          tab: SettingsTab;
          settingId: string;
          siteHost?: string;
        }>
      };
    }

    const tokens = q.split(/\s+/).filter(Boolean);

    const scoredSettings = SETTINGS_SEARCH_CATALOG.map((item) => {
      const titleLower = item.title.toLowerCase();
      const descLower = item.description.toLowerCase();
      const tabLower = TAB_META[item.tab].title.toLowerCase();
      const kwLower = item.keywords;

      const allMatch = tokens.every(
        (tok) =>
          titleLower.includes(tok) ||
          descLower.includes(tok) ||
          tabLower.includes(tok) ||
          kwLower.some((k) => k.includes(tok))
      );
      if (!allMatch) return null;

      let score = 0;
      if (titleLower.startsWith(q)) score += 120;
      else if (titleLower.includes(q)) score += 75;
      if (tokens.every((tok) => titleLower.includes(tok))) score += 45;
      for (const tok of tokens) {
        if (kwLower.includes(tok)) score += 35;
        else if (kwLower.some((k) => k.startsWith(tok))) score += 20;
        else if (descLower.includes(tok)) score += 12;
      }
      return { item, score };
    })
      .filter((x): x is { item: SettingsCatalogItem; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

    const matchedShortcuts = SHORTCUT_DEFINITIONS.filter((def) => {
      const combo = shortcutDraft[def.id] ?? '';
      const display = formatShortcutDisplay(combo);
      const hay = `${def.label} ${def.id} ${combo} ${display}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    })
      .slice(0, 5)
      .map((def) => {
        const combo = shortcutDraft[def.id] ?? '';
        return {
          id: def.id,
          label: def.label,
          combo,
          display: formatShortcutDisplay(combo)
        };
      });

    const matchedRules: Array<{
      key: string;
      label: string;
      detail: string;
      tab: SettingsTab;
      settingId: string;
      siteHost?: string;
    }> = [];

    for (const rule of effectiveSitePermissions) {
      const permLabel = getSitePermissionLabel(rule.permission);
      const hay = `${rule.host} ${permLabel} ${rule.permission} ${rule.decision === 'allow' ? 'allowed' : 'denied blocked'}`.toLowerCase();
      if (tokens.every((tok) => hay.includes(tok))) {
        matchedRules.push({
          key: `perm:${rule.host}:${rule.permission}`,
          label: `${rule.host} · ${permLabel}`,
          detail: `Site Settings (${rule.decision === 'allow' ? 'Allowed' : 'Denied'})`,
          tab: 'sites',
          settingId: 'site-permissions',
          siteHost: rule.host
        });
      }
    }

    for (const host of snapshot.config.blockNewTabsHosts) {
      if (tokens.every((tok) => host.toLowerCase().includes(tok))) {
        matchedRules.push({
          key: `bnt:${host}`,
          label: host,
          detail: 'Prevent Automatic New Tabs (Blocked site)',
          tab: 'privacy',
          settingId: 'block-new-tabs'
        });
      }
    }
    for (const host of snapshot.config.blockNewTabsAllowedHosts) {
      if (tokens.every((tok) => host.toLowerCase().includes(tok))) {
        matchedRules.push({
          key: `bnta:${host}`,
          label: host,
          detail: 'Prevent Automatic New Tabs (Allowed exception)',
          tab: 'privacy',
          settingId: 'block-new-tabs'
        });
      }
    }
    for (const host of snapshot.config.adBlocker.disabledHosts) {
      if (tokens.every((tok) => host.toLowerCase().includes(tok))) {
        matchedRules.push({
          key: `adb:${host}`,
          label: host,
          detail: 'Ad Blocker paused site',
          tab: 'privacy',
          settingId: 'ad-blocker'
        });
      }
    }
    for (const rule of routingRulesDraft) {
      if (tokens.every((tok) => rule.pattern.toLowerCase().includes(tok))) {
        matchedRules.push({
          key: `route:${rule.id}`,
          label: rule.pattern,
          detail: 'Space Auto-Routing rule',
          tab: 'routing',
          settingId: 'space-routing'
        });
      }
    }
    for (const mod of snapshot.config.pageModifications) {
      if (tokens.every((tok) => mod.host.toLowerCase().includes(tok))) {
        matchedRules.push({
          key: `mod:${mod.host}`,
          label: mod.host,
          detail: `Modified Page (${mod.selectors.length} hidden)`,
          tab: 'pages',
          settingId: 'modified-pages'
        });
      }
    }
    if (!snapshot.passwordVaultLocked) {
      for (const pwd of snapshot.savedPasswords) {
        const hay = `${pwd.host} ${pwd.username}`.toLowerCase();
        if (tokens.every((tok) => hay.includes(tok))) {
          matchedRules.push({
            key: `pwd:${pwd.id}`,
            label: `${pwd.host}${pwd.username ? ` · ${pwd.username}` : ''}`,
            detail: 'Saved login in Local Password Vault',
            tab: 'passwords',
            settingId: 'passwords'
          });
        }
      }
    }

    return {
      settings: scoredSettings,
      shortcuts: matchedShortcuts,
      matchedRules: matchedRules.slice(0, 6)
    };
  }, [
    trimmedSettingsQuery,
    shortcutDraft,
    snapshot.config.blockNewTabsHosts,
    snapshot.config.blockNewTabsAllowedHosts,
    snapshot.config.adBlocker.disabledHosts,
    snapshot.config.pageModifications,
    snapshot.passwordVaultLocked,
    snapshot.savedPasswords,
    effectiveSitePermissions,
    routingRulesDraft
  ]);

  const totalSearchMatches =
    globalSearchResults.settings.length +
    globalSearchResults.shortcuts.length +
    globalSearchResults.matchedRules.length;

  useEffect(() => {
    setSelectedSearchIndex(0);
  }, [trimmedSettingsQuery]);

  const searchMatchCountByTab = useMemo(() => {
    const counts = new Map<SettingsTab, number>();
    for (const item of globalSearchResults.settings) {
      counts.set(item.tab, (counts.get(item.tab) ?? 0) + 1);
    }
    if (globalSearchResults.shortcuts.length > 0) {
      counts.set('shortcuts', (counts.get('shortcuts') ?? 0) + globalSearchResults.shortcuts.length);
    }
    for (const rule of globalSearchResults.matchedRules) {
      counts.set(rule.tab, (counts.get(rule.tab) ?? 0) + 1);
    }
    return counts;
  }, [globalSearchResults]);

  const flatSearchActions = useMemo(() => {
    const actions: Array<() => void> = [];
    for (const item of globalSearchResults.settings) {
      actions.push(() => jumpToSetting(item.tab, item.id));
    }
    for (const sc of globalSearchResults.shortcuts) {
      actions.push(() => jumpToSetting('shortcuts', 'shortcuts', { shortcutFilterQuery: sc.label }));
    }
    for (const rule of globalSearchResults.matchedRules) {
      actions.push(() => jumpToSetting(rule.tab, rule.settingId, { siteHost: rule.siteHost }));
    }
    return actions;
  }, [globalSearchResults]);

  const navItemsMap: Record<
    SettingsTab,
    {
      id: SettingsTab;
      label: string;
      icon: React.ReactNode;
      badge?: string | number;
      badgeTone?: 'neutral' | 'indigo' | 'amber';
    }
  > = {
    general: {
      id: 'general',
      label: 'General',
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />
    },
    appearance: {
      id: 'appearance',
      label: 'Appearance',
      icon: <Palette className="w-3.5 h-3.5" />
    },
    tabs: {
      id: 'tabs',
      label: 'Tabs & Sidebar',
      icon: <PanelLeft className="w-3.5 h-3.5" />
    },
    shortcuts: {
      id: 'shortcuts',
      label: 'Shortcuts',
      icon: <Keyboard className="w-3.5 h-3.5" />,
      badge:
        duplicateCombos.size > 0
          ? '!'
          : modifiedShortcutCount > 0
            ? modifiedShortcutCount
            : undefined,
      badgeTone: duplicateCombos.size > 0 ? 'amber' : 'indigo'
    },
    sites: {
      id: 'sites',
      label: 'Site Settings',
      icon: <Globe className="w-3.5 h-3.5" />,
      badge: effectiveSitePermissions.length > 0 ? effectiveSitePermissions.length : undefined,
      badgeTone: 'neutral'
    },
    passwords: {
      id: 'passwords',
      label: 'Passwords',
      icon: <KeyRound className="w-3.5 h-3.5" />,
      badge: snapshot.savedPasswords.length > 0 ? snapshot.savedPasswords.length : undefined,
      badgeTone: 'neutral'
    },
    routing: {
      id: 'routing',
      label: 'Space Routing',
      icon: <Route className="w-3.5 h-3.5" />,
      badge: routingRulesDraft.length > 0 ? routingRulesDraft.length : undefined,
      badgeTone: 'neutral'
    },
    pages: {
      id: 'pages',
      label: 'Modified Pages',
      icon: <Eraser className="w-3.5 h-3.5" />,
      badge:
        snapshot.config.pageModifications.length > 0
          ? snapshot.config.pageModifications.length
          : undefined,
      badgeTone: 'neutral'
    },
    privacy: {
      id: 'privacy',
      label: 'Privacy & Security',
      icon: <ShieldCheck className="w-3.5 h-3.5" />,
      badge: privacyBadgeCount > 0 ? privacyBadgeCount : undefined,
      badgeTone: 'neutral'
    },
    about: {
      id: 'about',
      label: 'About & Updates',
      icon: <Cpu className="w-3.5 h-3.5" />,
      badge: hasAppUpdateReadyOrAvailable
        ? 'New'
        : showHiddenEngineTools && outdatedTechItems.length > 0
          ? outdatedTechItems.length
          : undefined,
      badgeTone: hasAppUpdateReadyOrAvailable ? 'indigo' : 'amber'
    }
  };

  const renderQuickControl = (kind?: QuickControlKind): React.ReactNode => {
    if (!kind) return null;
    if (kind === 'block-new-tabs') {
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-2 shrink-0"
        >
          <span className="text-[10px] text-white/50">
            {blockNewTabsGlobal ? 'All sites' : 'Per site'}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={blockNewTabsGlobal}
            aria-label="Prevent automatic new tabs on all sites"
            onClick={() =>
              void window.velvy.updateSettings({ blockNewTabsGlobal: !blockNewTabsGlobal })
            }
            className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
              blockNewTabsGlobal ? 'bg-amber-500' : 'bg-[var(--velvy-switch-off)]'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                blockNewTabsGlobal ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      );
    }
    if (kind === 'ad-blocker') {
      const on = snapshot.config.adBlocker.enabled;
      return (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Enable Built-in Ad & Tracker Blocker"
          onClick={(e) => {
            e.stopPropagation();
            void window.velvy.updateAdBlockerConfig({ enabled: !on });
          }}
          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
            on ? 'bg-emerald-600' : 'bg-[var(--velvy-switch-off)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
              on ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      );
    }
    if (kind === 'theme') {
      const cur = snapshot.config.theme ?? 'dark';
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0"
        >
          {(['dark', 'light', 'system'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => void window.velvy.updateSettings({ theme: m })}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium capitalize transition-colors ${
                cur === m
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-white/55 hover:text-white'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      );
    }
    if (kind === 'window-bezel') {
      const on = snapshot.config.windowBezel ?? true;
      return (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Window Bezel"
          onClick={(e) => {
            e.stopPropagation();
            void window.velvy.updateSettings({ windowBezel: !on });
          }}
          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
            on ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
              on ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      );
    }
    if (kind === 'scrollbars') {
      const on = snapshot.config.showScrollbars ?? true;
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0"
        >
          <button
            type="button"
            onClick={() => void window.velvy.updateSettings({ showScrollbars: true })}
            className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
              on ? 'bg-indigo-600 text-white shadow-sm' : 'text-white/55 hover:text-white'
            }`}
          >
            Show
          </button>
          <button
            type="button"
            onClick={() => void window.velvy.updateSettings({ showScrollbars: false })}
            className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
              !on ? 'bg-indigo-600 text-white shadow-sm' : 'text-white/55 hover:text-white'
            }`}
          >
            Hide
          </button>
        </div>
      );
    }
    if (kind === 'hover-peek') {
      const on = snapshot.config.hoverPeekEnabled;
      return (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Hover-to-Peek Sidebar"
          onClick={(e) => {
            e.stopPropagation();
            void window.velvy.updateSettings({ hoverPeekEnabled: !on });
          }}
          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
            on ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
              on ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      );
    }
    if (kind === 'search-suggestions') {
      const on = snapshot.config.searchSuggestionsEnabled ?? true;
      return (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Command Bar Search Suggestions"
          onClick={(e) => {
            e.stopPropagation();
            void window.velvy.updateSettings({ searchSuggestionsEnabled: !on });
          }}
          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
            on ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
              on ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      );
    }
    if (kind === 'ask-save') {
      const on = snapshot.config.askWhereToSave ?? false;
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-2 shrink-0"
        >
          <span className="text-[10px] text-white/50">Ask before save</span>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label="Ask where to save each file"
            onClick={() => void window.velvy.updateSettings({ askWhereToSave: !on })}
            className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
              on ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                on ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      );
    }
    if (kind === 'auto-check-updates') {
      const on = snapshot.config.autoCheckUpdates ?? true;
      return (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Automatically check for updates"
          onClick={(e) => {
            e.stopPropagation();
            void window.velvy.updateSettings({ autoCheckUpdates: !on });
          }}
          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
            on ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
              on ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      );
    }
    return null;
  };

  const meta = TAB_META[activeTab];

  return (
    <div
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (recordingId !== null) {
          setRecordingId(null);
          return;
        }
        if (passwordEditorState !== null) {
          setPasswordEditorState(null);
          return;
        }
        void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-5 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <div className="w-full max-w-[880px] h-[82vh] max-h-[680px] min-h-[500px] flex rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* Left Navigation Sidebar */}
        <aside className="w-56 shrink-0 bg-[var(--velvy-sidebar-bar)] border-r border-white/[0.08] flex flex-col">
          <div className="px-4 pt-3.5 pb-2.5 flex items-center gap-2.5">
            <div
              onClick={handleSettingsIconClick}
              className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center shrink-0 select-none"
            >
              <Settings className="w-3.5 h-3.5 text-indigo-300" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-white leading-tight">Settings</div>
              <div className="text-[10px] text-white/40 font-mono truncate">
                Velvy v{snapshot.versions.app}
              </div>
            </div>
          </div>

          {/* Global Settings Search Input */}
          <div className="px-3 pb-3 border-b border-white/[0.06]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={settingsSearchInputRef}
                type="text"
                value={settingsQuery}
                onChange={(e) => setSettingsQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (!isSearchingSettings) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (flatSearchActions.length > 0) {
                      setSelectedSearchIndex((prev) => (prev + 1) % flatSearchActions.length);
                    }
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (flatSearchActions.length > 0) {
                      setSelectedSearchIndex(
                        (prev) => (prev - 1 + flatSearchActions.length) % flatSearchActions.length
                      );
                    }
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    flatSearchActions[selectedSearchIndex]?.();
                  }
                }}
                placeholder="Search settings…"
                aria-label="Search settings"
                className="w-full pl-8 pr-10 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-[11px] text-white placeholder:text-white/35 outline-none focus:border-indigo-400 select-text transition-colors"
              />
              {settingsQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsQuery('');
                    settingsSearchInputRef.current?.focus();
                  }}
                  aria-label="Clear settings search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-white/45 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 px-1 py-0.5 rounded bg-white/[0.06] text-[9px] font-mono text-white/35">
                  ⌘F
                </span>
              )}
            </div>
          </div>

          <nav className="flex-1 px-2.5 py-2.5 space-y-3.5 overflow-y-auto velvy-scroll">
            {SIDEBAR_NAV_GROUPS.map((group) => (
              <div key={group.label} className="space-y-0.5">
                <div className="px-2 pb-1 text-[9.5px] uppercase tracking-wider font-semibold text-white/35 select-none">
                  {group.label}
                </div>
                {group.tabs.map((tabId) => {
                  const item = navItemsMap[tabId];
                  const active = !isSearchingSettings && activeTab === item.id;
                  const matchCount = isSearchingSettings
                    ? (searchMatchCountByTab.get(item.id) ?? 0)
                    : 0;
                  const dimmed = isSearchingSettings && matchCount === 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        active
                          ? 'bg-indigo-500/18 text-white font-medium border border-indigo-400/25'
                          : dimmed
                            ? 'text-white/30 hover:text-white/70 hover:bg-white/[0.04] border border-transparent'
                            : 'text-white/65 hover:text-white hover:bg-white/[0.05] border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={
                            active
                              ? 'text-indigo-300'
                              : isSearchingSettings && matchCount > 0
                                ? 'text-indigo-300/85'
                                : 'text-white/45'
                          }
                        >
                          {item.icon}
                        </span>
                        <span className="truncate">{item.label}</span>
                      </span>
                      {isSearchingSettings ? (
                        matchCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono leading-none shrink-0 bg-indigo-500/25 text-indigo-200">
                            {matchCount}
                          </span>
                        )
                      ) : (
                        item.badge !== undefined && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono leading-none shrink-0 ${
                              item.badgeTone === 'amber'
                                ? 'bg-amber-500/25 text-amber-200 border border-amber-400/35'
                                : item.badgeTone === 'indigo'
                                  ? 'bg-indigo-500/25 text-indigo-200'
                                  : 'bg-white/[0.08] text-white/60'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="p-2.5 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={() => void window.velvy.openConfigFile()}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] text-white/70 hover:text-white transition-colors"
            >
              <FileJson className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span className="truncate">Open config.json</span>
            </button>
          </div>
        </aside>

        {/* Right Detail Pane */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Pane Header */}
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              {isSearchingSettings ? (
                <>
                  <h2 className="text-sm font-semibold text-white leading-tight">
                    Search Results
                    <span className="ml-2 text-xs font-normal text-white/45">
                      {totalSearchMatches} {totalSearchMatches === 1 ? 'match' : 'matches'}
                    </span>
                  </h2>
                  <p className="text-[11px] text-white/45 truncate mt-0.5">
                    Showing settings matching &ldquo;{trimmedSettingsQuery}&rdquo; — press ↵ to jump
                    or toggle inline.
                  </p>
                </>
              ) : (
                <>
                  <h2 className="text-sm font-semibold text-white leading-tight">{meta.title}</h2>
                  <p className="text-[11px] text-white/45 truncate mt-0.5">{meta.subtitle}</p>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isSearchingSettings && (
                <button
                  type="button"
                  onClick={() => setSettingsQuery('')}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-white/75 hover:text-white transition-colors"
                >
                  Clear search
                </button>
              )}
              <button
                type="button"
                onClick={() => void window.velvy.hideOverlay()}
                title="Close Settings (Esc)"
                className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Active Section Content (or Global Search Results) */}
          <div ref={detailScrollRef} className="flex-1 overflow-y-auto velvy-scroll p-5 text-xs">
            {isSearchingSettings ? (
              <div className="space-y-4">
                {totalSearchMatches === 0 ? (
                  <div className="p-8 rounded-xl border border-dashed border-white/12 text-center space-y-3">
                    <Search className="w-5 h-5 text-white/30 mx-auto" />
                    <div className="space-y-1">
                      <div className="text-white/85 font-medium">
                        No settings match &ldquo;{trimmedSettingsQuery}&rdquo;
                      </div>
                      <p className="text-[11px] text-white/45">
                        Try searching by feature name, shortcut, or domain — or pick a quick topic:
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-1.5 flex-wrap pt-1">
                      {QUICK_SEARCH_SUGGESTIONS.map((term) => (
                        <button
                          key={term}
                          type="button"
                          onClick={() => setSettingsQuery(term)}
                          className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] text-white/75 hover:text-white transition-colors"
                        >
                          {term}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    {globalSearchResults.settings.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-white/40 font-semibold px-0.5">
                          Settings ({globalSearchResults.settings.length})
                        </div>
                        <div className="space-y-1.5">
                          {globalSearchResults.settings.map((item, idx) => {
                            const selected = idx === selectedSearchIndex;
                            const tabNav = navItemsMap[item.tab];
                            return (
                              <div
                                key={item.id}
                                role="button"
                                tabIndex={0}
                                onMouseEnter={() => setSelectedSearchIndex(idx)}
                                onClick={() => jumpToSetting(item.tab, item.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    jumpToSetting(item.tab, item.id);
                                  }
                                }}
                                className={`group flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border cursor-pointer transition-colors ${
                                  selected
                                    ? 'bg-indigo-500/14 border-indigo-400/40'
                                    : 'bg-white/[0.03] hover:bg-white/[0.055] border-white/[0.08]'
                                }`}
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-medium text-white">{item.title}</span>
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-white/55">
                                      {tabNav.label}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-white/50 truncate">
                                    {item.description}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  {renderQuickControl(item.quickControl)}
                                  <ChevronRight className="w-3.5 h-3.5 text-white/35 group-hover:text-white/80 transition-colors" />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {globalSearchResults.shortcuts.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-white/40 font-semibold px-0.5">
                          Keyboard Shortcuts ({globalSearchResults.shortcuts.length})
                        </div>
                        <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                          {globalSearchResults.shortcuts.map((sc, scIdx) => {
                            const flatIdx = globalSearchResults.settings.length + scIdx;
                            const selected = flatIdx === selectedSearchIndex;
                            return (
                              <button
                                key={sc.id}
                                type="button"
                                onMouseEnter={() => setSelectedSearchIndex(flatIdx)}
                                onClick={() =>
                                  jumpToSetting('shortcuts', 'shortcuts', {
                                    shortcutFilterQuery: sc.label
                                  })
                                }
                                className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                                  selected ? 'bg-indigo-500/15' : 'hover:bg-white/[0.04]'
                                }`}
                              >
                                <span className="text-white/90 font-medium truncate">
                                  {sc.label}
                                </span>
                                <span className="inline-flex items-center gap-2 shrink-0">
                                  <kbd className="px-2 py-0.5 rounded bg-[var(--velvy-input)] border border-white/[0.1] font-mono text-[10px] text-white/75">
                                    {sc.display || 'Unbound'}
                                  </kbd>
                                  <ChevronRight className="w-3.5 h-3.5 text-white/35" />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {globalSearchResults.matchedRules.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-white/40 font-semibold px-0.5">
                          Saved Sites &amp; Rules ({globalSearchResults.matchedRules.length})
                        </div>
                        <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                          {globalSearchResults.matchedRules.map((rule, rIdx) => {
                            const flatIdx =
                              globalSearchResults.settings.length +
                              globalSearchResults.shortcuts.length +
                              rIdx;
                            const selected = flatIdx === selectedSearchIndex;
                            return (
                              <button
                                key={rule.key}
                                type="button"
                                onMouseEnter={() => setSelectedSearchIndex(flatIdx)}
                                onClick={() =>
                                  jumpToSetting(rule.tab, rule.settingId, {
                                    siteHost: rule.siteHost
                                  })
                                }
                                className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                                  selected ? 'bg-indigo-500/15' : 'hover:bg-white/[0.04]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-mono text-[11px] text-white/90 truncate">
                                    {rule.label}
                                  </div>
                                  <div className="text-[10px] text-white/45 truncate">
                                    {rule.detail}
                                  </div>
                                </div>
                                <ChevronRight className="w-3.5 h-3.5 text-white/35 shrink-0" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <>
            {activeTab === 'appearance' && (
              <div className="space-y-4">
                {/* Appearance / Theme */}
                <div
                  data-setting-id="theme"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 ${sectionCardHighlight('theme')}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      {snapshot.resolvedTheme === 'light' ? (
                        <Sun className="w-3.5 h-3.5 text-amber-300" />
                      ) : (
                        <Moon className="w-3.5 h-3.5 text-indigo-300" />
                      )}
                      Appearance
                    </div>
                    <div className="text-[11px] text-white/50 mt-0.5">
                      Switch Velvy&apos;s interface and website color preference between Dark, Light,
                      or macOS System.
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {THEME_OPTIONS.map((opt) => {
                      const activeTheme = snapshot.config.theme ?? 'dark';
                      const selected = activeTheme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void window.velvy.updateSettings({ theme: opt.id })}
                          aria-pressed={selected}
                          className={`group relative flex flex-col items-center gap-2 p-3 rounded-xl border transition-all text-center ${
                            selected
                              ? 'bg-indigo-500/15 border-indigo-400/50 shadow-[0_0_0_1px_rgba(129,140,248,0.2)]'
                              : 'bg-[var(--velvy-input-translucent)] border-white/[0.07] hover:border-white/20 hover:bg-white/[0.04]'
                          }`}
                        >
                          {selected && (
                            <span
                              aria-label="Active theme"
                              className="absolute top-2 right-2 w-4 h-4 rounded-full bg-indigo-500 text-white flex items-center justify-center shadow"
                            >
                              <Check className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {/* Mini macOS window swatch with explicit hex colors so preview stays accurate in both modes */}
                          <div
                            className="w-20 h-12 rounded-lg overflow-hidden border flex shadow-sm"
                            style={{
                              borderColor:
                                opt.id === 'light'
                                  ? 'rgba(15, 23, 42, 0.16)'
                                  : 'rgba(255, 255, 255, 0.14)',
                              backgroundColor: opt.id === 'light' ? '#f5f6fa' : '#0a0b0f'
                            }}
                          >
                            {opt.id === 'system' ? (
                              <>
                                <div
                                  className="w-1/2 h-full flex flex-col gap-1 p-1.5"
                                  style={{ backgroundColor: '#0c0d12' }}
                                >
                                  <div className="flex gap-0.5">
                                    <span className="w-1 h-1 rounded-full bg-rose-400" />
                                    <span className="w-1 h-1 rounded-full bg-amber-400" />
                                    <span className="w-1 h-1 rounded-full bg-emerald-400" />
                                  </div>
                                  <div
                                    className="h-1.5 w-5 rounded-sm"
                                    style={{ backgroundColor: 'rgba(255,255,255,0.22)' }}
                                  />
                                  <div
                                    className="h-1.5 w-6 rounded-sm"
                                    style={{ backgroundColor: 'rgba(99,102,241,0.55)' }}
                                  />
                                </div>
                                <div
                                  className="w-1/2 h-full flex flex-col gap-1 p-1.5"
                                  style={{
                                    backgroundColor: '#f5f6fa',
                                    borderLeft: '1px solid rgba(15,23,42,0.12)'
                                  }}
                                >
                                  <div
                                    className="mt-2 h-1.5 w-6 rounded-sm"
                                    style={{ backgroundColor: 'rgba(15,23,42,0.18)' }}
                                  />
                                  <div
                                    className="h-1.5 w-4 rounded-sm"
                                    style={{ backgroundColor: 'rgba(79,70,229,0.45)' }}
                                  />
                                </div>
                              </>
                            ) : (
                              <>
                                <div
                                  className="w-6 h-full flex flex-col gap-1 p-1.5 shrink-0"
                                  style={{
                                    backgroundColor: opt.id === 'light' ? '#eaeef6' : '#07080c',
                                    borderRight:
                                      opt.id === 'light'
                                        ? '1px solid rgba(15,23,42,0.08)'
                                        : '1px solid rgba(255,255,255,0.08)'
                                  }}
                                >
                                  <div className="flex gap-0.5">
                                    <span className="w-1 h-1 rounded-full bg-rose-400" />
                                    <span className="w-1 h-1 rounded-full bg-amber-400" />
                                  </div>
                                  <div
                                    className="h-1 w-full rounded-sm"
                                    style={{
                                      backgroundColor:
                                        opt.id === 'light'
                                          ? 'rgba(79,70,229,0.55)'
                                          : 'rgba(129,140,248,0.6)'
                                    }}
                                  />
                                  <div
                                    className="h-1 w-2.5 rounded-sm"
                                    style={{
                                      backgroundColor:
                                        opt.id === 'light'
                                          ? 'rgba(15,23,42,0.18)'
                                          : 'rgba(255,255,255,0.22)'
                                    }}
                                  />
                                </div>
                                <div
                                  className="flex-1 h-full p-1.5 flex flex-col justify-center gap-1"
                                  style={{
                                    backgroundColor: opt.id === 'light' ? '#ffffff' : '#0d0f15'
                                  }}
                                >
                                  <div
                                    className="h-1.5 w-8 rounded-sm"
                                    style={{
                                      backgroundColor:
                                        opt.id === 'light'
                                          ? 'rgba(15,23,42,0.2)'
                                          : 'rgba(255,255,255,0.22)'
                                    }}
                                  />
                                  <div
                                    className="h-1.5 w-10 rounded-sm"
                                    style={{
                                      backgroundColor:
                                        opt.id === 'light'
                                          ? 'rgba(15,23,42,0.1)'
                                          : 'rgba(255,255,255,0.1)'
                                    }}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                          <div className="min-w-0 w-full">
                            <div className="text-[11px] font-medium text-white flex items-center justify-center gap-1">
                              {opt.id === 'dark' ? (
                                <Moon className="w-3 h-3 text-indigo-300" />
                              ) : opt.id === 'light' ? (
                                <Sun className="w-3 h-3 text-amber-300" />
                              ) : (
                                <Monitor className="w-3 h-3 text-sky-300" />
                              )}
                              <span>{opt.name}</span>
                              {opt.isDefault && (
                                <span className="text-[9px] px-1 py-0.5 rounded bg-white/10 text-white/55 font-normal">
                                  Default
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-white/45 truncate mt-0.5">
                              {opt.description}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Window Bezel */}
                {(() => {
                  const activeBezel = snapshot.config.windowBezel ?? true;
                  const activeBezelWidth = bezelWidthDraft;
                  const sliderPct =
                    ((activeBezelWidth - MIN_WINDOW_BEZEL_WIDTH) /
                      (MAX_WINDOW_BEZEL_WIDTH - MIN_WINDOW_BEZEL_WIDTH)) *
                    100;
                  const previewPad = Math.max(2, Math.round(activeBezelWidth * 0.65));
                  const previewInnerRadius = Math.max(2, 8 - previewPad);
                  return (
                    <div
                      data-setting-id="window-bezel"
                      className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 ${sectionCardHighlight('window-bezel')}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-white">
                          <AppWindow className="w-3.5 h-3.5 text-cyan-300" />
                          Window Bezel
                        </div>
                        <div className="text-[11px] text-white/50 mt-0.5">
                          Show a framed bezel around pages so you can drag the top bezel to move the
                          browser window, or switch to a full bezel-less viewport.
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {WINDOW_BEZEL_OPTIONS.map((opt) => {
                          const selected = activeBezel === opt.value;
                          const isLightPreview = snapshot.resolvedTheme === 'light';
                          const frameBg = isLightPreview ? '#eaeef6' : '#080a0f';
                          const pageBg = isLightPreview ? '#ffffff' : '#111420';
                          const rimColor = isLightPreview
                            ? 'rgba(15, 23, 42, 0.14)'
                            : 'rgba(255, 255, 255, 0.14)';
                          const barPrimary = isLightPreview
                            ? 'rgba(15, 23, 42, 0.22)'
                            : 'rgba(255, 255, 255, 0.24)';
                          const barMuted = isLightPreview
                            ? 'rgba(15, 23, 42, 0.11)'
                            : 'rgba(255, 255, 255, 0.11)';
                          return (
                            <button
                              key={opt.name}
                              type="button"
                              onClick={() =>
                                void window.velvy.updateSettings({ windowBezel: opt.value })
                              }
                              aria-pressed={selected}
                              className={`group relative flex flex-col items-center gap-2 p-3 rounded-xl border transition-all text-center ${
                                selected
                                  ? 'bg-indigo-500/15 border-indigo-400/50 shadow-[0_0_0_1px_rgba(129,140,248,0.2)]'
                                  : 'bg-[var(--velvy-input-translucent)] border-white/[0.07] hover:border-white/20 hover:bg-white/[0.04]'
                              }`}
                            >
                              {selected && (
                                <span
                                  aria-label="Active window bezel mode"
                                  className="absolute top-2 right-2 w-4 h-4 rounded-full bg-indigo-500 text-white flex items-center justify-center shadow"
                                >
                                  <Check className="w-2.5 h-2.5" />
                                </span>
                              )}
                              {/* Mini macOS window frame preview */}
                              <div
                                className="w-28 h-14 rounded-lg overflow-hidden border flex shadow-sm"
                                style={{ borderColor: rimColor, backgroundColor: frameBg }}
                              >
                                {/* Sidebar */}
                                <div
                                  className="w-7 h-full flex flex-col gap-1 p-1.5 shrink-0"
                                  style={{
                                    backgroundColor: frameBg,
                                    borderRight: opt.value ? 'none' : `1px solid ${rimColor}`
                                  }}
                                >
                                  <div className="flex gap-0.5">
                                    <span className="w-1 h-1 rounded-full bg-rose-400" />
                                    <span className="w-1 h-1 rounded-full bg-amber-400" />
                                    <span className="w-1 h-1 rounded-full bg-emerald-400" />
                                  </div>
                                  <div
                                    className="h-1 w-full rounded-sm"
                                    style={{
                                      backgroundColor: isLightPreview
                                        ? 'rgba(79,70,229,0.55)'
                                        : 'rgba(129,140,248,0.6)'
                                    }}
                                  />
                                  <div
                                    className="h-1 w-3 rounded-sm"
                                    style={{ backgroundColor: barPrimary }}
                                  />
                                </div>
                                {/* Viewport area: concentric uniform bezel OR full-bleed */}
                                {opt.value ? (
                                  <div
                                    className="flex-1 h-full flex flex-col"
                                    style={{ padding: `${previewPad}px` }}
                                  >
                                    <div
                                      className="flex-1 p-1.5 flex flex-col justify-center gap-1 border"
                                      style={{
                                        backgroundColor: pageBg,
                                        borderColor: rimColor,
                                        borderRadius: `${previewInnerRadius}px`
                                      }}
                                    >
                                      <div
                                        className="h-1.5 w-10 rounded-sm"
                                        style={{ backgroundColor: barPrimary }}
                                      />
                                      <div
                                        className="h-1.5 w-14 rounded-sm"
                                        style={{ backgroundColor: barMuted }}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <div
                                    className="flex-1 h-full p-2 flex flex-col justify-center gap-1"
                                    style={{ backgroundColor: pageBg }}
                                  >
                                    <div
                                      className="h-1.5 w-11 rounded-sm"
                                      style={{ backgroundColor: barPrimary }}
                                    />
                                    <div
                                      className="h-1.5 w-16 rounded-sm"
                                      style={{ backgroundColor: barMuted }}
                                    />
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0 w-full">
                                <div className="text-[11px] font-medium text-white flex items-center justify-center gap-1">
                                  <span>{opt.name}</span>
                                  {opt.isDefault && (
                                    <span className="text-[9px] px-1 py-0.5 rounded bg-white/10 text-white/55 font-normal">
                                      Default
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-white/45 truncate mt-0.5">
                                  {opt.description}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Bezel Thickness Slider (2px–10px, default 6px centered midpoint) */}
                      <div
                        className={`rounded-lg bg-[var(--velvy-input-translucent)] border border-white/[0.07] px-3 py-2.5 space-y-2 transition-opacity ${
                          activeBezel ? 'opacity-100' : 'opacity-45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="velvy-bezel-thickness-slider"
                            className="text-[11px] font-medium text-white/85"
                          >
                            Bezel Thickness
                          </label>
                          <div className="flex items-center gap-1.5">
                            {activeBezelWidth === DEFAULT_WINDOW_BEZEL_WIDTH ? (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/10 text-white/55">
                                Default
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={!activeBezel}
                                onClick={() => {
                                  setBezelWidthDraft(DEFAULT_WINDOW_BEZEL_WIDTH);
                                  flushBezelWidth(DEFAULT_WINDOW_BEZEL_WIDTH);
                                }}
                                className="text-[10px] text-indigo-300 hover:text-indigo-200 disabled:pointer-events-none transition-colors"
                              >
                                Reset
                              </button>
                            )}
                            <span className="text-[11px] font-mono text-white/90 px-1.5 py-0.5 rounded bg-white/[0.07] min-w-[34px] text-center tabular-nums">
                              {activeBezelWidth}px
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <span className="text-[10px] text-white/45 shrink-0">Thin</span>
                          <div className="relative flex-1 flex items-center py-1">
                            {/* Subtle centered midpoint tick marking the 6px default */}
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 rounded-full bg-white/25"
                            />
                            <input
                              id="velvy-bezel-thickness-slider"
                              type="range"
                              min={MIN_WINDOW_BEZEL_WIDTH}
                              max={MAX_WINDOW_BEZEL_WIDTH}
                              step={1}
                              disabled={!activeBezel}
                              value={activeBezelWidth}
                              onChange={(e) => {
                                const next = Number.parseInt(e.target.value, 10);
                                if (Number.isFinite(next)) {
                                  scheduleBezelWidthCommit(next);
                                }
                              }}
                              onPointerUp={() => flushBezelWidth()}
                              onBlur={() => flushBezelWidth()}
                              style={{
                                background: `linear-gradient(to right, #6366f1 ${sliderPct}%, var(--velvy-switch-off) ${sliderPct}%)`
                              }}
                              className="velvy-range relative z-10 w-full cursor-pointer disabled:cursor-default"
                            />
                          </div>
                          <span className="text-[10px] text-white/45 shrink-0">Thick</span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Page Scrollbars */}
                {(() => {
                  const showScrollbars = snapshot.config.showScrollbars ?? true;
                  return (
                    <div
                      data-setting-id="scrollbars"
                      className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 flex items-center justify-between gap-4 ${sectionCardHighlight('scrollbars')}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-white">
                          <ArrowUpDown className="w-3.5 h-3.5 text-sky-300" />
                          Page Scrollbars
                        </div>
                        <div className="text-[11px] text-white/50 mt-0.5">
                          Show or hide scrollbars on web pages. Trackpad and mouse-wheel scrolling
                          keep working when hidden.
                        </div>
                      </div>
                      <div
                        role="group"
                        aria-label="Page scrollbars visibility"
                        className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0"
                      >
                        <button
                          type="button"
                          aria-pressed={showScrollbars}
                          onClick={() =>
                            void window.velvy.updateSettings({ showScrollbars: true })
                          }
                          className={`px-3 py-1 rounded-md text-[11px] font-medium transition-colors ${
                            showScrollbars
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-white/60 hover:text-white'
                          }`}
                        >
                          Show
                        </button>
                        <button
                          type="button"
                          aria-pressed={!showScrollbars}
                          onClick={() =>
                            void window.velvy.updateSettings({ showScrollbars: false })
                          }
                          className={`px-3 py-1 rounded-md text-[11px] font-medium transition-colors ${
                            !showScrollbars
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-white/60 hover:text-white'
                          }`}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* App Icon */}
                <div
                  data-setting-id="app-icon"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 ${sectionCardHighlight('app-icon')}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-white">
                        <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" />
                        App Icon
                      </div>
                      <div className="text-[11px] text-white/50 mt-0.5">
                        Choose Velvy&apos;s icon — applies immediately to the macOS Dock and App
                        Switcher.
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {APP_ICON_OPTIONS.map((opt) => {
                      const activeIcon = snapshot.config.appIcon ?? 'warm-sunset';
                      const selected = activeIcon === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void window.velvy.updateSettings({ appIcon: opt.id })}
                          aria-pressed={selected}
                          className={`group relative flex flex-col items-center gap-2 p-3 rounded-xl border transition-all text-center ${
                            selected
                              ? 'bg-indigo-500/15 border-indigo-400/50 shadow-[0_0_0_1px_rgba(129,140,248,0.2)]'
                              : 'bg-[var(--velvy-input-translucent)] border-white/[0.07] hover:border-white/20 hover:bg-white/[0.04]'
                          }`}
                        >
                          {selected && (
                            <span
                              aria-label="Active icon"
                              className="absolute top-2 right-2 w-4 h-4 rounded-full bg-indigo-500 text-white flex items-center justify-center shadow"
                            >
                              <Check className="w-2.5 h-2.5" />
                            </span>
                          )}
                          <img
                            src={opt.src}
                            alt={opt.name}
                            draggable={false}
                            className="w-14 h-14 object-contain drop-shadow-md transition-transform group-hover:scale-[1.04]"
                          />
                          <div className="min-w-0 w-full">
                            <div className="text-[11px] font-medium text-white flex items-center justify-center gap-1">
                              <span>{opt.name}</span>
                              {opt.isDefault && (
                                <span className="text-[9px] px-1 py-0.5 rounded bg-white/10 text-white/55 font-normal">
                                  Default
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-white/45 truncate mt-0.5">
                              {opt.description}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'general' && (
              <div className="space-y-4">
                {/* Default Browser */}
                <div
                  data-setting-id="default-browser"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 flex items-center justify-between gap-4 ${sectionCardHighlight('default-browser')}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      <Globe className="w-3.5 h-3.5 text-sky-300" />
                      Default macOS Browser
                    </div>
                    <div className="text-[11px] text-white/50 mt-0.5">
                      Open <code>http://</code> and <code>https://</code> links clicked in Slack,
                      Mail, or Terminal directly in Velvy.
                    </div>
                  </div>
                  {snapshot.isDefaultBrowser ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-[11px] font-medium shrink-0">
                      <Check className="w-3 h-3" />
                      Default
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void window.velvy.setAsDefaultBrowser()}
                      className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-indigo-100 text-[11px] font-medium shrink-0 transition-colors"
                    >
                      Set as Default
                    </button>
                  )}
                </div>

                {/* Default Search Engine */}
                <div
                  data-setting-id="search-engine"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2.5 ${sectionCardHighlight('search-engine')}`}
                >
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <Search className="w-3.5 h-3.5 text-indigo-300" />
                    Default Search Engine
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {SEARCH_ENGINES.map((eng) => {
                      const selected = searchEngine === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => {
                            setSearchEngine(eng.id);
                            if (eng.id !== 'custom') {
                              void window.velvy.updateSettings({ searchEngine: eng.id });
                            } else if (/^https?:\/\//i.test(customSearchUrl.trim())) {
                              void window.velvy.updateSettings({
                                searchEngine: 'custom',
                                customSearchUrl: customSearchUrl.trim()
                              });
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                            selected
                              ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                              : 'bg-[var(--velvy-input)] text-white/60 hover:text-white border border-white/[0.07]'
                          }`}
                        >
                          {eng.name}
                        </button>
                      );
                    })}
                  </div>
                  {searchEngine === 'custom' && (
                    <div className="space-y-1 pt-1">
                      <input
                        value={customSearchUrl}
                        onChange={(e) => setCustomSearchUrl(e.target.value)}
                        placeholder="https://search.internal/?q=%s"
                        className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
                      />
                      <div className="text-[10px] text-white/45">
                        Must start with <code>http://</code> or <code>https://</code>. Use{' '}
                        <code>%s</code> where the search query should be inserted.
                      </div>
                      {hasInvalidCustomSearch && (
                        <div className="text-[10px] text-amber-300">
                          {customSearchUrl.trim().length === 0
                            ? 'Enter a custom search URL starting with http:// or https:// before saving.'
                            : 'Invalid URL scheme — only http:// and https:// search templates are allowed.'}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Optional Search Suggestions Toggle */}
                  {(() => {
                    const suggestionsOn = snapshot.config.searchSuggestionsEnabled ?? true;
                    return (
                      <div
                        data-setting-id="search-suggestions"
                        className={`pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-4 rounded-lg ${sectionCardHighlight('search-suggestions')}`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-white/90">
                            Command Bar Search Suggestions
                          </div>
                          <div className="text-[10px] text-white/45 mt-0.5">
                            Show live autocomplete suggestions while typing queries. URLs, local
                            hostnames, and Private windows are never sent.
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={suggestionsOn}
                          aria-label="Command Bar search suggestions"
                          onClick={() =>
                            void window.velvy.updateSettings({
                              searchSuggestionsEnabled: !suggestionsOn
                            })
                          }
                          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                            suggestionsOn ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                              suggestionsOn ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })()}
                </div>

                {/* Downloads */}
                {(() => {
                  const customDownloadDir = snapshot.config.downloadDir?.trim() || '';
                  const effectiveDownloadDir = customDownloadDir || snapshot.defaultDownloadsDir;
                  const askWhereToSave = snapshot.config.askWhereToSave ?? false;
                  return (
                    <div
                      data-setting-id="downloads"
                      className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 ${sectionCardHighlight('downloads')}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium text-white">
                            <Download className="w-3.5 h-3.5 text-indigo-300" />
                            Downloads
                          </div>
                          <div className="text-[11px] text-white/50 mt-0.5">
                            Default location for saved files, PDF exports, and SFTPGo downloads.
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {customDownloadDir && (
                            <button
                              type="button"
                              onClick={() => void window.velvy.updateSettings({ downloadDir: '' })}
                              className="px-2 py-1 rounded-md text-[11px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white/70 hover:text-white transition-colors"
                            >
                              Reset
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void window.velvy.chooseDownloadDir()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white transition-colors"
                          >
                            <FolderOpen className="w-3 h-3" />
                            Choose Folder…
                          </button>
                        </div>
                      </div>
                      <div className="px-2.5 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] font-mono text-[11px] text-white/75 truncate select-text">
                        {effectiveDownloadDir}
                      </div>
                      <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-white/90">
                            Ask where to save each file
                          </div>
                          <div className="text-[10px] text-white/45 mt-0.5">
                            {askWhereToSave
                              ? 'Shows a macOS Save As dialog before downloading each file.'
                              : 'Saves directly to your download folder with automatic deduplication.'}
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={askWhereToSave}
                          aria-label="Ask where to save each file"
                          onClick={() =>
                            void window.velvy.updateSettings({ askWhereToSave: !askWhereToSave })
                          }
                          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                            askWhereToSave ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                              askWhereToSave ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Import & Export Bookmarks */}
                <div
                  data-setting-id="bookmarks"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2.5 ${sectionCardHighlight('bookmarks')}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-white">
                        <Bookmark className="w-3.5 h-3.5 text-indigo-300" />
                        Bookmarks Import &amp; Export
                      </div>
                      <div className="text-[11px] text-white/50 mt-0.5">
                        Import or export standard Netscape HTML bookmarks (compatible with Chrome,
                        Safari, Firefox, Brave, and Arc).
                      </div>
                    </div>
                  </div>
                  {snapshot.isPrivateWindow ? (
                    <div className="text-[11px] text-white/50">
                      Open a standard browser window to import or export Space bookmarks.
                    </div>
                  ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={transferSpaceId}
                      onChange={(e) => setTransferSpaceId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-[11px] text-white outline-none focus:border-indigo-400"
                    >
                      {snapshot.config.spaces.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.icon} {sp.name} ({countBookmarks(sp.bookmarks)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        setBookmarksTransferNotice(null);
                        try {
                          const res = await window.velvy.importBookmarksHtml(transferSpaceId);
                          if (!isMountedRef.current || res.cancelled) return;
                          setBookmarksTransferNotice({
                            ok: res.ok,
                            text: res.ok
                              ? `Imported ${res.count ?? 0} bookmarks${res.skipped ? ` (${res.skipped} skipped)` : ''}.`
                              : res.error || 'Failed to import bookmarks.'
                          });
                        } catch (err) {
                          if (isMountedRef.current) {
                            setBookmarksTransferNotice({
                              ok: false,
                              text:
                                err instanceof Error ? err.message : 'Failed to import bookmarks.'
                            });
                          }
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white text-[11px] font-medium transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import HTML…
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setBookmarksTransferNotice(null);
                        try {
                          const res = await window.velvy.exportBookmarksHtml(transferSpaceId);
                          if (!isMountedRef.current || res.cancelled) return;
                          setBookmarksTransferNotice({
                            ok: res.ok,
                            text: res.ok
                              ? `Exported ${res.count ?? 0} bookmarks to HTML.`
                              : res.error || 'Failed to export bookmarks.'
                          });
                        } catch (err) {
                          if (isMountedRef.current) {
                            setBookmarksTransferNotice({
                              ok: false,
                              text:
                                err instanceof Error ? err.message : 'Failed to export bookmarks.'
                            });
                          }
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white/80 hover:text-white text-[11px] font-medium transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export HTML…
                    </button>
                  </div>
                  )}
                  {bookmarksTransferNotice && (
                    <div
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] border ${
                        bookmarksTransferNotice.ok
                          ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                          : 'bg-rose-500/15 border-rose-400/30 text-rose-200'
                      }`}
                    >
                      {bookmarksTransferNotice.text}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'tabs' && (
              <div className="space-y-4">
                {/* Sidebar Behavior */}
                <div
                  data-setting-id="hover-peek"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 flex items-center justify-between gap-4 ${sectionCardHighlight('hover-peek')}`}
                >
                  <div className="min-w-0">
                    <div className="font-medium text-white">Hover-to-Peek Sidebar</div>
                    <div className="text-[11px] text-white/50 mt-0.5">
                      Move the pointer to the left edge while collapsed to float the sidebar over
                      the page without resizing it.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={snapshot.config.hoverPeekEnabled}
                    aria-label="Hover-to-Peek Sidebar"
                    onClick={() =>
                      void window.velvy.updateSettings({
                        hoverPeekEnabled: !snapshot.config.hoverPeekEnabled
                      })
                    }
                    className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                      snapshot.config.hoverPeekEnabled
                        ? 'bg-indigo-600'
                        : 'bg-[var(--velvy-switch-off)]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        snapshot.config.hoverPeekEnabled ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Tab Auto-Sleep */}
                {(() => {
                  const autoSleepFavorites = snapshot.config.autoSleepFavorites ?? false;
                  const autoSleepPinned = snapshot.config.autoSleepPinned ?? false;
                  const autoSleepEnabled = normalizedSleepMinutes > 0;
                  return (
                    <div
                      data-setting-id="auto-sleep"
                      className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 ${sectionCardHighlight('auto-sleep')}`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium text-white">
                            <Moon className="w-3.5 h-3.5 text-indigo-300" />
                            Auto-Sleep Idle Tabs
                          </div>
                          <div className="text-[11px] text-white/50 mt-0.5">
                            Put inactive background tabs to sleep to free memory. Active,
                            split-view, and audio-playing tabs never auto-sleep.
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="number"
                            min={0}
                            max={1440}
                            value={autoSleepMinutes}
                            onChange={(e) => setAutoSleepMinutes(e.target.value)}
                            className="w-16 px-2 py-1 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white font-mono text-xs text-right outline-none focus:border-indigo-400 select-text"
                          />
                          <span className="text-[11px] text-white/45">min</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {AUTO_SLEEP_PRESETS.map((preset) => {
                          const selected = normalizedSleepMinutes === preset.minutes;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setAutoSleepMinutes(String(preset.minutes));
                                void window.velvy.updateSettings({
                                  autoSleepMinutes: preset.minutes
                                });
                              }}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                selected
                                  ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                                  : 'bg-[var(--velvy-input)] text-white/60 hover:text-white border border-white/[0.07]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Favorite & Pinned Auto-Sleep Policy */}
                      <div
                        className={`pt-2.5 border-t border-white/[0.07] space-y-2.5 transition-opacity ${
                          autoSleepEnabled ? 'opacity-100' : 'opacity-60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-white/90">
                              Favorite Pages
                            </div>
                            <div className="text-[10px] text-white/45 mt-0.5">
                              {autoSleepFavorites
                                ? 'Idle favorites auto-sleep unless Prevent Auto-Sleep is checked via right-click.'
                                : 'Favorite pages stay awake and never auto-sleep.'}
                            </div>
                          </div>
                          <div
                            role="group"
                            aria-label="Favorite pages auto-sleep"
                            className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0"
                          >
                            <button
                              type="button"
                              aria-pressed={!autoSleepFavorites}
                              onClick={() =>
                                void window.velvy.updateSettings({ autoSleepFavorites: false })
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                !autoSleepFavorites
                                  ? 'bg-indigo-600 text-white shadow-sm'
                                  : 'text-white/60 hover:text-white'
                              }`}
                            >
                              Prevent
                            </button>
                            <button
                              type="button"
                              aria-pressed={autoSleepFavorites}
                              onClick={() =>
                                void window.velvy.updateSettings({ autoSleepFavorites: true })
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                autoSleepFavorites
                                  ? 'bg-indigo-600 text-white shadow-sm'
                                  : 'text-white/60 hover:text-white'
                              }`}
                            >
                              Allow
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-white/90">
                              Pinned Pages
                            </div>
                            <div className="text-[10px] text-white/45 mt-0.5">
                              {autoSleepPinned
                                ? 'Idle pinned pages auto-sleep unless Prevent Auto-Sleep is checked via right-click.'
                                : 'Pinned pages stay awake and never auto-sleep.'}
                            </div>
                          </div>
                          <div
                            role="group"
                            aria-label="Pinned pages auto-sleep"
                            className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0"
                          >
                            <button
                              type="button"
                              aria-pressed={!autoSleepPinned}
                              onClick={() =>
                                void window.velvy.updateSettings({ autoSleepPinned: false })
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                !autoSleepPinned
                                  ? 'bg-indigo-600 text-white shadow-sm'
                                  : 'text-white/60 hover:text-white'
                              }`}
                            >
                              Prevent
                            </button>
                            <button
                              type="button"
                              aria-pressed={autoSleepPinned}
                              onClick={() =>
                                void window.velvy.updateSettings({ autoSleepPinned: true })
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                autoSleepPinned
                                  ? 'bg-indigo-600 text-white shadow-sm'
                                  : 'text-white/60 hover:text-white'
                              }`}
                            >
                              Allow
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* IDE Mode URL Patterns */}
                <div
                  data-setting-id="ide-patterns"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2.5 ${sectionCardHighlight('ide-patterns')}`}
                >
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <Terminal className="w-3.5 h-3.5 text-amber-300" />
                    IDE Shortcut Passthrough URL Patterns
                  </div>
                  <p className="text-[11px] text-white/50">
                    Comma-separated URL substrings. Matching tabs automatically enable IDE Mode and
                    send all keyboard shortcuts (except <code>⌘Q</code> to quit) directly to the web
                    app (ideal for <code>code-server</code>).
                  </p>
                  <input
                    value={patternsText}
                    onChange={(e) => setPatternsText(e.target.value)}
                    placeholder="code-server, :8080, vscode"
                    className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
                  />
                  {parsedPatterns.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {parsedPatterns.map((pat) => (
                        <span
                          key={pat}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-400/20 text-[10px] font-mono text-amber-200/90"
                        >
                          {pat}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'shortcuts' && (
              <div data-setting-id="shortcuts" className="space-y-3">
                {/* Search + Filter Toolbar */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      value={shortcutQuery}
                      onChange={(e) => setShortcutQuery(e.target.value)}
                      placeholder="Filter shortcuts…"
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-[11px] text-white placeholder:text-white/35 outline-none focus:border-indigo-400 select-text"
                    />
                    {shortcutQuery && (
                      <button
                        type="button"
                        onClick={() => setShortcutQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={modifiedShortcutCount === 0}
                    onClick={() => {
                      setRecordingId(null);
                      setShortcutDraft({ ...DEFAULT_SHORTCUTS });
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] border transition-colors ${
                      modifiedShortcutCount === 0
                        ? 'bg-white/[0.02] border-white/[0.05] text-white/25 cursor-not-allowed'
                        : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.09] text-white/75 hover:text-white'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset All
                  </button>
                </div>

                {/* Category Filter Pills */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { id: 'all', label: `All (${SHORTCUT_DEFINITIONS.length})` },
                      { id: 'universal', label: 'Universal & IDE' },
                      { id: 'normal', label: 'Normal Mode' },
                      ...(modifiedShortcutCount > 0
                        ? [{ id: 'modified' as const, label: `Customized (${modifiedShortcutCount})` }]
                        : [])
                    ] as Array<{ id: ShortcutFilter; label: string }>
                  ).map((pill) => {
                    const active = shortcutFilter === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setShortcutFilter(pill.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] transition-colors ${
                          active
                            ? 'bg-indigo-500/22 text-indigo-200 border border-indigo-400/35 font-medium'
                            : 'bg-white/[0.04] text-white/55 hover:text-white border border-transparent'
                        }`}
                      >
                        {pill.label}
                      </button>
                    );
                  })}
                </div>

                {duplicateCombos.size > 0 && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[11px]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Some actions share the same keybinding (highlighted in amber below).
                  </div>
                )}

                {filteredShortcutGroups.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-white/12 text-center space-y-2">
                    <div className="text-white/55 text-xs">
                      {shortcutQuery.trim()
                        ? <>No shortcuts match &ldquo;{shortcutQuery.trim()}&rdquo;.</>
                        : 'No shortcuts in this category.'}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShortcutQuery('');
                        setShortcutFilter('all');
                      }}
                      className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-white/80"
                    >
                      Clear filter
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredShortcutGroups.map(({ group, defs }) => (
                      <div
                        key={group}
                        className="rounded-xl bg-white/[0.025] border border-white/[0.08] overflow-hidden"
                      >
                        <div className="px-3 py-1.5 border-b border-white/[0.07] bg-[var(--velvy-inset-tint)] text-[10px] uppercase tracking-wider font-semibold text-white/45">
                          {group === 'universal'
                            ? 'Alternate / Sidebar Chords — Active in Normal Mode & Sidebar'
                            : 'Primary Browser Shortcuts — Passed to Page in IDE Mode'}
                        </div>
                        <div className="divide-y divide-white/[0.045]">
                          {defs.map((def) => {
                            const current = shortcutDraft[def.id];
                            const isRecording = recordingId === def.id;
                            const isModified = current !== def.defaultCombo;
                            const isDuplicate =
                              Boolean(current) && duplicateCombos.has(current.toLowerCase());

                            return (
                              <div
                                key={def.id}
                                className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] hover:bg-white/[0.02]"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-white/85 truncate">{def.label}</span>
                                  {isModified && (
                                    <span
                                      title={`Default: ${formatShortcutDisplay(def.defaultCombo)}`}
                                      className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0"
                                    />
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setRecordingId(isRecording ? null : def.id)}
                                    className={`min-w-[92px] px-2.5 py-1 rounded-md font-mono text-[11px] border transition-all ${
                                      isRecording
                                        ? 'bg-indigo-500/25 border-indigo-400 text-indigo-100 ring-2 ring-indigo-400/40 animate-pulse'
                                        : isDuplicate
                                          ? 'bg-amber-500/15 border-amber-400/45 text-amber-200 hover:bg-amber-500/25'
                                          : !current
                                            ? 'bg-[var(--velvy-input)] border-white/[0.08] text-white/35 hover:text-white/70'
                                            : isModified
                                              ? 'bg-indigo-500/10 border-indigo-400/35 text-indigo-100 hover:border-indigo-400/70'
                                              : 'bg-[var(--velvy-input)] border-white/[0.1] text-white/90 hover:border-indigo-400/60'
                                    }`}
                                  >
                                    {isRecording ? 'Press keys…' : formatShortcutDisplay(current)}
                                  </button>

                                  {current && !isRecording && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShortcutDraft((prev) => ({ ...prev, [def.id]: '' }))
                                      }
                                      title="Clear / Unbind shortcut"
                                      className="p-1 rounded hover:bg-white/10 text-white/35 hover:text-rose-300"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}

                                  {isModified && !isRecording && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShortcutDraft((prev) => ({
                                          ...prev,
                                          [def.id]: def.defaultCombo
                                        }))
                                      }
                                      title={`Reset to default (${formatShortcutDisplay(def.defaultCombo)})`}
                                      className="p-1 rounded hover:bg-white/10 text-white/35 hover:text-indigo-300"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'passwords' && (
              <div data-setting-id="passwords" className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      value={passwordQuery}
                      onChange={(e) => setPasswordQuery(e.target.value)}
                      disabled={snapshot.passwordVaultLocked}
                      placeholder="Filter by host, username, or note…"
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-[11px] text-white placeholder:text-white/35 outline-none focus:border-indigo-400 disabled:opacity-45 select-text"
                    />
                    {passwordQuery && (
                      <button
                        type="button"
                        onClick={() => setPasswordQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={!snapshot.passwordVaultAvailable}
                      onClick={async () => {
                        setPasswordsTransferNotice(null);
                        try {
                          const res = await window.velvy.importPasswordsCsv();
                          if (!isMountedRef.current || res.cancelled) return;
                          setPasswordsTransferNotice({
                            ok: res.ok,
                            text: res.ok
                              ? `Imported ${res.count ?? 0} passwords${res.skipped ? ` (${res.skipped} skipped)` : ''}.`
                              : res.error || 'Failed to import passwords CSV.'
                          });
                        } catch (err) {
                          if (isMountedRef.current) {
                            setPasswordsTransferNotice({
                              ok: false,
                              text:
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to import passwords CSV.'
                            });
                          }
                        }
                      }}
                      title="Import passwords from Chrome, Safari, Firefox, or Bitwarden CSV"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 border border-white/[0.08] text-white/80 hover:text-white text-[11px] transition-colors"
                    >
                      <Upload className="w-3 h-3" />
                      Import CSV
                    </button>
                    <button
                      type="button"
                      disabled={!snapshot.passwordVaultAvailable}
                      onClick={async () => {
                        setPasswordsTransferNotice(null);
                        try {
                          const res = await window.velvy.exportPasswordsCsv();
                          if (!isMountedRef.current || res.cancelled) return;
                          setPasswordsTransferNotice({
                            ok: res.ok,
                            text: res.ok
                              ? `Exported ${res.count ?? 0} passwords to CSV.`
                              : res.error || 'Failed to export passwords CSV.'
                          });
                        } catch (err) {
                          if (isMountedRef.current) {
                            setPasswordsTransferNotice({
                              ok: false,
                              text:
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to export passwords CSV.'
                            });
                          }
                        }
                      }}
                      title="Export saved passwords as Chrome-compatible CSV"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 border border-white/[0.08] text-white/80 hover:text-white text-[11px] transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      Export CSV
                    </button>
                    {!snapshot.passwordVaultLocked && snapshot.savedPasswords.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          vaultSessionRef.current += 1;
                          clearAllRevealTimers();
                          setRevealedPasswords({});
                          void window.velvy.lockPasswordVault();
                        }}
                        title="Lock password vault and clear decrypted entries from memory"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white/75 hover:text-white text-[11px] transition-colors"
                      >
                        <Lock className="w-3 h-3" />
                        Lock
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!snapshot.passwordVaultAvailable}
                      onClick={() => setPasswordEditorState({})}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-medium transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Password
                    </button>
                  </div>
                </div>

                {passwordsTransferNotice && (
                  <div
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-[11px] border ${
                      passwordsTransferNotice.ok
                        ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                        : 'bg-rose-500/15 border-rose-400/30 text-rose-200'
                    }`}
                  >
                    <span>{passwordsTransferNotice.text}</span>
                    <button
                      type="button"
                      onClick={() => setPasswordsTransferNotice(null)}
                      className="text-white/50 hover:text-white shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-500/8 border border-emerald-400/20 text-[11px] text-emerald-200/90">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                    {snapshot.passwordVaultAvailable
                      ? 'Encrypted locally via macOS Keychain (~/.config/velvy/passwords.enc.json)'
                      : 'macOS Keychain encryption (safeStorage) unavailable on this session'}
                  </span>
                  <span className="text-[10px] text-white/45 font-mono shrink-0">⌘⇧\ Autofill</span>
                </div>

                {vaultError && (
                  <div className="px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-400/30 text-[11px] text-rose-200">
                    {vaultError}
                  </div>
                )}

                {snapshot.passwordVaultLocked ? (
                  <div className="p-6 rounded-xl border border-white/[0.1] bg-white/[0.02] text-center space-y-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center mx-auto">
                      {snapshot.passwordVaultTouchIdAvailable ? (
                        <FingerprintPattern className="w-5 h-5 text-emerald-300" />
                      ) : (
                        <Lock className="w-5 h-5 text-emerald-300" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="text-white/90 font-medium">Local Password Vault is Locked</div>
                      <p className="text-[11px] text-white/50 max-w-sm mx-auto">
                        {snapshot.passwordVaultTouchIdAvailable
                          ? 'Use Touch ID to unlock your encrypted macOS Keychain vault. Velvy never prompts during startup.'
                          : 'Velvy only unlocks your encrypted vault on demand so macOS Keychain is never prompted during startup.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={vaultUnlocking}
                      onClick={async () => {
                        setVaultError(null);
                        setVaultUnlocking(true);
                        try {
                          const res = await window.velvy.unlockPasswordVault();
                          if (isMountedRef.current && !res.ok) {
                            setVaultError(res.error || 'Failed to unlock password vault.');
                          }
                        } catch (err) {
                          if (isMountedRef.current) {
                            setVaultError(
                              err instanceof Error ? err.message : 'Failed to unlock password vault.'
                            );
                          }
                        } finally {
                          if (isMountedRef.current) setVaultUnlocking(false);
                        }
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-medium transition-colors"
                    >
                      {snapshot.passwordVaultTouchIdAvailable ? (
                        <FingerprintPattern className="w-4 h-4" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                      {vaultUnlocking
                        ? snapshot.passwordVaultTouchIdAvailable
                          ? 'Waiting for Touch ID…'
                          : 'Unlocking…'
                        : snapshot.passwordVaultTouchIdAvailable
                          ? 'Unlock with Touch ID'
                          : 'Unlock Vault with macOS Keychain'}
                    </button>
                  </div>
                ) : filteredPasswords.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-white/12 text-center space-y-2">
                    <KeyRound className="w-5 h-5 text-emerald-300/70 mx-auto" />
                    <div className="text-white/80 font-medium">
                      {snapshot.savedPasswords.length === 0
                        ? 'No saved passwords yet'
                        : 'No saved passwords match your filter'}
                    </div>
                    <p className="text-[11px] text-white/45 max-w-sm mx-auto">
                      {snapshot.savedPasswords.length === 0 ? (
                        <>
                          Velvy automatically offers to save logins when you sign in. You can also
                          click <strong className="text-white/75">Add Password</strong> above,
                          right-click any login form, or click the key icon in the URL bar.
                        </>
                      ) : (
                        <>No saved passwords match &ldquo;{passwordQuery.trim()}&rdquo;.</>
                      )}
                    </p>
                    {snapshot.savedPasswords.length > 0 && passwordQuery && (
                      <button
                        type="button"
                        onClick={() => setPasswordQuery('')}
                        className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-white/80"
                      >
                        Clear filter
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                    {filteredPasswords.map((item) => {
                      const revealed = revealedPasswords[item.id];
                      const isCopied = copiedPasswordId === item.id;
                      return (
                        <div
                          key={item.id}
                          style={{ contentVisibility: 'auto', containIntrinsicSize: '0 56px' }}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[11px] hover:bg-white/[0.02]"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-white truncate">{item.host}</span>
                              {item.note && (
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-white/50 truncate max-w-[160px]">
                                  {item.note}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-white/60 font-mono">
                              <span
                                className={
                                  item.username ? 'truncate' : 'truncate italic text-white/40 font-sans'
                                }
                              >
                                {item.username || '(Password only)'}
                              </span>
                              <span className="text-white/25">•</span>
                              <span className="truncate text-white/75 select-text">
                                {revealed ? revealed : '••••••••••••'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleToggleRevealPassword(item.id)}
                              title={revealed ? 'Hide password' : 'Reveal password (15s)'}
                              className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white transition-colors"
                            >
                              {revealed ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopySavedPassword(item.id)}
                              title="Copy password"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.13] text-[10px] text-white/80 transition-colors"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-300" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPasswordEditorState({ passwordId: item.id })}
                              title="Edit password"
                              className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const t = revealTimersRef.current.get(item.id);
                                if (t) {
                                  clearTimeout(t);
                                  revealTimersRef.current.delete(item.id);
                                }
                                setRevealedPasswords((prev) => {
                                  if (!(item.id in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                });
                                void window.velvy.deletePassword(item.id);
                              }}
                              title="Delete password"
                              className="p-1.5 rounded-lg hover:bg-rose-500/20 text-white/45 hover:text-rose-300 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {(snapshot.config.ignoredPasswordHosts?.length ?? 0) > 0 && (
                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-medium text-white/85">
                          Never Saved Sites
                        </div>
                        <div className="text-[10px] text-white/45">
                          Velvy will not prompt to save passwords on these hosts.
                        </div>
                      </div>
                      <span className="text-[10px] text-white/45 tabular-nums">
                        {snapshot.config.ignoredPasswordHosts.length}
                      </span>
                    </div>
                    <div className="divide-y divide-white/[0.06]">
                      {snapshot.config.ignoredPasswordHosts.map((host) => (
                        <div
                          key={host}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="font-mono text-white/75 truncate">{host}</span>
                          <button
                            type="button"
                            onClick={() => void window.velvy.removeIgnoredPasswordHost(host)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-[10px] text-white/70 hover:text-rose-200 transition-colors shrink-0"
                          >
                            <X className="w-3 h-3" />
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'routing' && (
              <div data-setting-id="space-routing" className="space-y-3.5">
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2.5">
                  <div className="text-[11px] text-white/60">
                    When opening a URL in a new tab or clicking an external link, Velvy checks
                    these rules in order and opens the tab in the matching Space. Supports wildcards
                    (<code>*.internal</code>, <code>github.com/myorg/*</code>) or substrings (
                    <code>localhost:8080</code>).
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={newRulePattern}
                      onChange={(e) => setNewRulePattern(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddRoutingRule();
                        }
                      }}
                      placeholder="Pattern e.g. *.internal or localhost:8080"
                      className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
                    />
                    <select
                      value={newRuleSpaceId}
                      onChange={(e) => setNewRuleSpaceId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-white text-[11px] outline-none focus:border-indigo-400"
                    >
                      {snapshot.config.spaces.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.icon} {sp.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!newRulePattern.trim()}
                      onClick={handleAddRoutingRule}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                        newRulePattern.trim()
                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          : 'bg-white/[0.06] text-white/30 cursor-not-allowed'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Rule
                    </button>
                  </div>
                </div>

                {routingRulesDraft.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-white/12 text-center space-y-1.5">
                    <Route className="w-5 h-5 text-indigo-300/70 mx-auto" />
                    <div className="text-white/80 font-medium">No Space routing rules yet</div>
                    <p className="text-[11px] text-white/45 max-w-sm mx-auto">
                      Add a rule above to automatically send work, homelab, or internal links to
                      their dedicated Space.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                    {routingRulesDraft.map((rule) => {
                      const targetSpace = snapshot.config.spaces.find((s) => s.id === rule.spaceId);
                      return (
                        <div
                          key={rule.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[11px]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={rule.enabled}
                              onClick={() =>
                                setRoutingRulesDraft((prev) =>
                                  prev.map((r) =>
                                    r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                                  )
                                )
                              }
                              className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${
                                rule.enabled ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform ${
                                  rule.enabled ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <code
                              className={`px-2 py-0.5 rounded bg-[var(--velvy-input)] border border-white/[0.08] font-mono truncate ${
                                rule.enabled ? 'text-white/90' : 'text-white/35 line-through'
                              }`}
                            >
                              {rule.pattern}
                            </code>
                            <span className="text-white/35 shrink-0">→</span>
                            <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-white/80 truncate">
                              {targetSpace
                                ? `${targetSpace.icon} ${targetSpace.name}`
                                : 'Unknown Space'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setRoutingRulesDraft((prev) => prev.filter((r) => r.id !== rule.id))
                            }
                            title="Delete rule"
                            className="p-1 rounded hover:bg-white/10 text-white/40 hover:text-rose-300 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'pages' && (
              <div data-setting-id="modified-pages" className="space-y-3">
                {snapshot.config.pageModifications.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-white/12 text-center space-y-2">
                    <Eraser className="w-5 h-5 text-rose-400/70 mx-auto" />
                    <div className="text-white/80 font-medium">No modified pages yet</div>
                    <p className="text-[11px] text-white/45 max-w-sm mx-auto">
                      Right-click anywhere on a web page and choose{' '}
                      <strong className="text-white/75">Remove an Element…</strong> to visually pick
                      and permanently hide annoying elements on that site.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-white/50">
                        {snapshot.config.pageModifications.length}{' '}
                        {snapshot.config.pageModifications.length === 1 ? 'site' : 'sites'} ·{' '}
                        {totalRemovedElements} hidden{' '}
                        {totalRemovedElements === 1 ? 'element' : 'elements'}
                      </span>
                      {(snapshot.config.pageModifications.length > 3 || pageQuery.length > 0) && (
                        <div className="relative w-48">
                          <Search className="w-3 h-3 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            value={pageQuery}
                            onChange={(e) => setPageQuery(e.target.value)}
                            placeholder="Filter hosts…"
                            className="w-full pl-7 pr-6 py-1 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-[11px] text-white placeholder:text-white/35 outline-none focus:border-indigo-400 select-text"
                          />
                          {pageQuery && (
                            <button
                              type="button"
                              onClick={() => setPageQuery('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {filteredPageMods.length === 0 ? (
                      <div className="p-6 rounded-xl border border-dashed border-white/12 text-center space-y-2">
                        <div className="text-white/55 text-xs">
                          No modified hosts match &ldquo;{pageQuery.trim()}&rdquo;.
                        </div>
                        <button
                          type="button"
                          onClick={() => setPageQuery('')}
                          className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-white/80"
                        >
                          Clear filter
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredPageMods.map((mod) => (
                          <div
                            key={mod.host}
                            className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 flex items-center gap-2">
                                <span className="font-medium text-white truncate">{mod.host}</span>
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[10px] font-mono text-white/60 shrink-0">
                                  {mod.selectors.length}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => void window.velvy.clearPageModifications(mod.host)}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] shrink-0 transition-colors"
                              >
                                Restore All
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {mod.selectors.map((sel) => (
                                <span
                                  key={sel}
                                  className="inline-flex items-center gap-1.5 max-w-full px-2 py-1 rounded-md bg-[var(--velvy-input)] border border-white/[0.08] text-[10px] font-mono text-white/75"
                                  title={sel}
                                >
                                  <span className="truncate max-w-[260px]">{sel}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void window.velvy.removePageSelector(mod.host, sel)
                                    }
                                    title="Restore this element"
                                    className="text-white/45 hover:text-rose-300 shrink-0"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {activeTab === 'sites' && (
              <SiteSettingsPanel
                snapshot={snapshot}
                selectedHost={selectedSiteHost}
                onSelectHost={setSelectedSiteHost}
              />
            )}

            {activeTab === 'privacy' && (
              <div className="space-y-5">
                {/* Built-in Ad & Tracker Blocker */}
                <div
                  data-setting-id="ad-blocker"
                  className={`space-y-3 rounded-xl ${sectionCardHighlight('ad-blocker')}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                      {snapshot.config.adBlocker.enabled ? (
                        <ShieldCheck className="w-3 h-3 text-emerald-300" />
                      ) : (
                        <ShieldOff className="w-3 h-3 text-white/40" />
                      )}
                      Built-in Ad &amp; Tracker Blocker
                    </span>
                    {snapshot.config.adBlocker.enabled && (
                      <button
                        type="button"
                        disabled={snapshot.adBlockerStatus.updating}
                        onClick={() => void window.velvy.updateAdBlockerLists()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-45 text-[10px] text-white/75 hover:text-white transition-colors"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${snapshot.adBlockerStatus.updating ? 'animate-spin' : ''}`}
                        />
                        {snapshot.adBlockerStatus.updating ? 'Updating Lists…' : 'Update Filter Lists'}
                      </button>
                    )}
                  </div>

                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="font-medium text-white">
                          Enable Built-in Ad &amp; Tracker Blocker
                        </div>
                        <div className="text-[11px] text-white/50 mt-0.5">
                          Blocks ads and trackers using EasyList &amp; EasyPrivacy (auto-skips
                          localhost and LAN apps). Turn this off anytime if you prefer uBlock Origin
                          or another blocker from the Chrome Web Store.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={snapshot.config.adBlocker.enabled}
                        onClick={() =>
                          void window.velvy.updateAdBlockerConfig({
                            enabled: !snapshot.config.adBlocker.enabled
                          })
                        }
                        className={`relative w-10 h-5 rounded-full shrink-0 transition-colors ${
                          snapshot.config.adBlocker.enabled
                            ? 'bg-emerald-600'
                            : 'bg-[var(--velvy-switch-off)]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            snapshot.config.adBlocker.enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {snapshot.config.adBlocker.enabled && (
                      <>
                        <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {(
                              [
                                { id: 'ads-and-trackers', label: 'Ads & Trackers' },
                                { id: 'ads-only', label: 'Ads Only' }
                              ] as const
                            ).map((opt) => {
                              const active = snapshot.config.adBlocker.mode === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() =>
                                    void window.velvy.updateAdBlockerConfig({ mode: opt.id })
                                  }
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                                      : 'bg-[var(--velvy-input)] text-white/60 hover:text-white border border-white/[0.07]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          <label className="inline-flex items-center gap-2 text-[11px] text-white/70 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={snapshot.config.adBlocker.cosmeticFiltering}
                              onChange={(e) =>
                                void window.velvy.updateAdBlockerConfig({
                                  cosmeticFiltering: e.target.checked
                                })
                              }
                              className="rounded border-white/25 bg-[var(--velvy-input)] accent-emerald-500"
                            />
                            Hide ad placeholders (cosmetic CSS)
                          </label>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px] text-white/45">
                          <span>
                            {snapshot.adBlockerStatus.updating
                              ? 'Downloading filter lists…'
                              : snapshot.adBlockerStatus.error
                                ? `List update error: ${snapshot.adBlockerStatus.error}`
                                : snapshot.adBlockerStatus.ready
                                  ? `Engine ready${
                                      snapshot.adBlockerStatus.lastUpdatedAt
                                        ? ` · Updated ${new Date(
                                            snapshot.adBlockerStatus.lastUpdatedAt
                                          ).toLocaleDateString()}`
                                        : ''
                                    }`
                                  : 'Preparing filter engine…'}
                          </span>
                          <span className="text-white/35">
                            Right-click any tab or page to pause per site
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {snapshot.config.adBlocker.disabledHosts.length > 0 && (
                    <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                      <div className="px-3.5 py-2 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/45 bg-white/[0.02]">
                        <span>
                          Paused Sites ({snapshot.config.adBlocker.disabledHosts.length})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void window.velvy.updateAdBlockerConfig({ disabledHosts: [] })
                          }
                          className="normal-case text-[10px] text-white/55 hover:text-white transition-colors"
                        >
                          Clear all
                        </button>
                      </div>
                      {snapshot.config.adBlocker.disabledHosts.map((host) => (
                        <div
                          key={host}
                          className="px-3.5 py-2 flex items-center justify-between gap-3 text-[11px]"
                        >
                          <span className="font-mono text-white/85 truncate">{host}</span>
                          <button
                            type="button"
                            onClick={() => void window.velvy.toggleAdBlockerForHost(host)}
                            className="px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[10px] transition-colors shrink-0"
                          >
                            Turn On
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Prevent Automatic New Tabs & Popups */}
                <div
                  data-setting-id="block-new-tabs"
                  className={`space-y-3 rounded-xl ${sectionCardHighlight('block-new-tabs')}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                      <CopyX className="w-3 h-3 text-amber-300" />
                      Prevent Automatic New Tabs
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-medium ${
                        blockNewTabsGlobal
                          ? 'bg-amber-500/18 border-amber-400/35 text-amber-200'
                          : snapshot.config.blockNewTabsHosts.length > 0
                            ? 'bg-indigo-500/15 border-indigo-400/30 text-indigo-200'
                            : 'bg-white/[0.06] border-white/[0.08] text-white/55'
                      }`}
                    >
                      {blockNewTabsGlobal
                        ? 'All Sites'
                        : snapshot.config.blockNewTabsHosts.length > 0
                          ? `${snapshot.config.blockNewTabsHosts.length} ${
                              snapshot.config.blockNewTabsHosts.length === 1 ? 'Site' : 'Sites'
                            }`
                          : 'Per-Site Only'}
                    </span>
                  </div>

                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="font-medium text-white">
                          Prevent automatic new tabs on all sites
                        </div>
                        <div className="text-[11px] text-white/50 mt-0.5">
                          Stop websites and ad overlays from automatically opening new tabs or
                          popup windows. Intentional <span className="font-mono text-white/70">⌘+Click</span>,{' '}
                          <span className="font-mono text-white/70">⇧+Click</span>, and right-click{' '}
                          <strong className="text-white/75">Open Link in New Tab</strong> always
                          still work.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={blockNewTabsGlobal}
                        aria-label="Prevent automatic new tabs on all sites"
                        onClick={() =>
                          void window.velvy.updateSettings({
                            blockNewTabsGlobal: !blockNewTabsGlobal
                          })
                        }
                        className={`relative w-10 h-5 rounded-full shrink-0 transition-colors ${
                          blockNewTabsGlobal ? 'bg-amber-500' : 'bg-[var(--velvy-switch-off)]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            blockNewTabsGlobal ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="pt-2 border-t border-white/[0.06] text-[10px] text-white/45">
                      {blockNewTabsGlobal
                        ? 'Active on every website. Right-click any tab or click the URL bar icon to allow a trusted site as an exception.'
                        : 'Right-click any tab in the sidebar (or anywhere on a page) to enable blocking for individual sites.'}
                    </div>
                  </div>

                  {blockNewTabsGlobal
                    ? snapshot.config.blockNewTabsAllowedHosts.length > 0 && (
                        <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                          <div className="px-3.5 py-2 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/45 bg-white/[0.02]">
                            <span>
                              Allowed Exceptions ({snapshot.config.blockNewTabsAllowedHosts.length})
                            </span>
                            <button
                              type="button"
                              onClick={() => void window.velvy.clearBlockNewTabsHosts('allowed')}
                              className="normal-case text-[10px] text-white/55 hover:text-white transition-colors"
                            >
                              Clear all
                            </button>
                          </div>
                          {snapshot.config.blockNewTabsAllowedHosts.map((host) => (
                            <div
                              key={host}
                              className="px-3.5 py-2 flex items-center justify-between gap-3 text-[11px]"
                            >
                              <span className="font-mono text-white/85 truncate">{host}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  void window.velvy.removeBlockNewTabsHost(host, 'allowed')
                                }
                                className="px-2 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-[10px] transition-colors shrink-0"
                              >
                                Block Again
                              </button>
                            </div>
                          ))}
                        </div>
                      )
                    : snapshot.config.blockNewTabsHosts.length > 0 && (
                        <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                          <div className="px-3.5 py-2 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/45 bg-white/[0.02]">
                            <span>
                              Blocked Sites ({snapshot.config.blockNewTabsHosts.length})
                            </span>
                            <button
                              type="button"
                              onClick={() => void window.velvy.clearBlockNewTabsHosts('blocked')}
                              className="normal-case text-[10px] text-white/55 hover:text-white transition-colors"
                            >
                              Clear all
                            </button>
                          </div>
                          {snapshot.config.blockNewTabsHosts.map((host) => (
                            <div
                              key={host}
                              className="px-3.5 py-2 flex items-center justify-between gap-3 text-[11px]"
                            >
                              <span className="font-mono text-white/85 truncate">{host}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  void window.velvy.removeBlockNewTabsHost(host, 'blocked')
                                }
                                className="px-2 py-1 rounded-md bg-white/[0.06] hover:bg-rose-500/20 text-white/70 hover:text-rose-200 text-[10px] transition-colors shrink-0"
                              >
                                Allow
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                </div>

                {/* DNS Provider (Secure DNS / DNS-over-HTTPS) */}
                {(() => {
                  const dnsEnabled = persistedSecureDns.mode !== 'off';
                  const selectedProvider = getSecureDnsProvider(persistedSecureDns.provider);
                  const resolvedDns = resolveHostResolverConfig(persistedSecureDns);
                  const runtimeApplyError = snapshot.secureDnsApplyError ?? null;
                  const effectiveFallback =
                    resolvedDns.fallbackToAutomatic || Boolean(runtimeApplyError);
                  const draftParsed = parseCustomDohTemplates(customDnsDraft);
                  const customDraftTrimmed = customDnsDraft.trim();
                  const persistedCustomTrimmed = persistedSecureDns.customTemplates.trim();
                  const customDraftDirty = customDraftTrimmed !== persistedCustomTrimmed;
                  const customDraftOverflow =
                    persistedSecureDns.provider === 'custom' && draftParsed.overflowCount > 0;
                  const customDraftInvalid =
                    persistedSecureDns.provider === 'custom' &&
                    customDraftTrimmed.length > 0 &&
                    draftParsed.invalid.length > 0;
                  const canClearCustomDns =
                    customDraftTrimmed.length === 0 && persistedCustomTrimmed.length > 0;
                  const canApplyCustomDns =
                    customDraftTrimmed.length > 0 &&
                    draftParsed.valid.length > 0 &&
                    draftParsed.invalid.length === 0 &&
                    draftParsed.overflowCount === 0;
                  const canSubmitCustomDns = canClearCustomDns || (canApplyCustomDns && customDraftDirty);

                  const applyCustomDnsTemplates = (): void => {
                    if (canClearCustomDns) {
                      setCustomDnsDraft('');
                      void window.velvy.updateSettings({
                        secureDns: {
                          mode: 'secure',
                          provider: 'custom',
                          customTemplates: ''
                        }
                      });
                      return;
                    }
                    if (!canApplyCustomDns) return;
                    const normalizedTemplates = draftParsed.valid.join(' ');
                    setCustomDnsDraft(normalizedTemplates);
                    if (normalizedTemplates === persistedCustomTrimmed) return;
                    void window.velvy.updateSettings({
                      secureDns: {
                        mode: 'secure',
                        provider: 'custom',
                        customTemplates: normalizedTemplates
                      }
                    });
                  };

                  const statusBadge = !dnsEnabled
                    ? {
                        label: 'Off (System DNS)',
                        cls: 'bg-white/[0.06] border-white/[0.08] text-white/55'
                      }
                    : persistedSecureDns.mode === 'automatic'
                      ? {
                          label: 'OS Default (Auto DoH)',
                          cls: 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                        }
                      : effectiveFallback
                        ? {
                            label: 'Fallback: OS Default',
                            cls: 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                          }
                        : {
                            label:
                              persistedSecureDns.provider === 'custom'
                                ? 'Custom DoH Active'
                                : selectedProvider.name,
                            cls: 'bg-indigo-500/18 border-indigo-400/35 text-indigo-200'
                          };

                  return (
                    <div
                      data-setting-id="secure-dns"
                      className={`space-y-3 rounded-xl ${sectionCardHighlight('secure-dns')}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                          <Globe className="w-3 h-3 text-sky-300" />
                          DNS Provider (Secure DNS)
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-medium truncate max-w-[220px] ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                      </div>

                      <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3">
                        {/* Master toggle: Use secure DNS */}
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="font-medium text-white">Use secure DNS</div>
                            <div className="text-[11px] text-white/50 mt-0.5">
                              Determines how Velvy connects to websites over an encrypted
                              DNS-over-HTTPS (DoH) connection.
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={dnsEnabled}
                            aria-label="Use secure DNS"
                            onClick={() =>
                              void window.velvy.updateSettings({
                                secureDns: {
                                  mode: dnsEnabled ? 'off' : lastEnabledDnsModeRef.current
                                }
                              })
                            }
                            className={`relative w-10 h-5 rounded-full shrink-0 transition-colors ${
                              dnsEnabled ? 'bg-emerald-600' : 'bg-[var(--velvy-switch-off)]'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                                dnsEnabled ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>

                        {/* Chrome-style mode radio choices when Secure DNS is enabled */}
                        {dnsEnabled && (
                          <div
                            role="radiogroup"
                            aria-label="Secure DNS mode"
                            className="pt-3 border-t border-white/[0.06] space-y-2.5"
                          >
                            {/* Option 1: OS default (when available) */}
                            <button
                              type="button"
                              role="radio"
                              aria-checked={persistedSecureDns.mode === 'automatic'}
                              onClick={() => {
                                if (persistedSecureDns.mode !== 'automatic') {
                                  void window.velvy.updateSettings({
                                    secureDns: { mode: 'automatic' }
                                  });
                                }
                              }}
                              className={`w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg border transition-colors ${
                                persistedSecureDns.mode === 'automatic'
                                  ? 'bg-indigo-500/12 border-indigo-400/40'
                                  : 'bg-[var(--velvy-input-translucent)] border-white/[0.06] hover:border-white/15'
                              }`}
                            >
                              <span
                                className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                  persistedSecureDns.mode === 'automatic'
                                    ? 'border-indigo-400'
                                    : 'border-white/30'
                                }`}
                              >
                                {persistedSecureDns.mode === 'automatic' && (
                                  <span className="w-2 h-2 rounded-full bg-indigo-500" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[11px] font-medium text-white flex items-center gap-1.5">
                                  <span>OS default (when available)</span>
                                  <span className="text-[9px] px-1 py-0.5 rounded bg-white/10 text-white/55 font-normal">
                                    Default
                                  </span>
                                </div>
                                <div className="text-[10px] text-white/45 mt-0.5">
                                  Uses your current macOS/network DNS provider and automatically
                                  upgrades to DNS-over-HTTPS when supported.
                                </div>
                              </div>
                            </button>

                            {/* Option 2: Select DNS provider */}
                            <div
                              className={`rounded-lg border transition-colors ${
                                persistedSecureDns.mode === 'secure'
                                  ? 'bg-indigo-500/12 border-indigo-400/40'
                                  : 'bg-[var(--velvy-input-translucent)] border-white/[0.06] hover:border-white/15'
                              }`}
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={persistedSecureDns.mode === 'secure'}
                                onClick={() => {
                                  if (persistedSecureDns.mode !== 'secure') {
                                    void window.velvy.updateSettings({
                                      secureDns: { mode: 'secure' }
                                    });
                                  }
                                }}
                                className="w-full text-left flex items-start gap-2.5 p-2.5"
                              >
                                <span
                                  className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                    persistedSecureDns.mode === 'secure'
                                      ? 'border-indigo-400'
                                      : 'border-white/30'
                                  }`}
                                >
                                  {persistedSecureDns.mode === 'secure' && (
                                    <span className="w-2 h-2 rounded-full bg-indigo-500" />
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-[11px] font-medium text-white">
                                    Select DNS provider
                                  </div>
                                  <div className="text-[10px] text-white/45 mt-0.5">
                                    Always encrypt DNS lookups using your selected DNS-over-HTTPS
                                    provider.
                                  </div>
                                </div>
                              </button>

                              {persistedSecureDns.mode === 'secure' && (
                                <div className="px-2.5 pb-2.5 pl-9 space-y-2.5">
                                  <select
                                    aria-label="Select DNS provider"
                                    value={persistedSecureDns.provider}
                                    onChange={(e) => {
                                      const nextProvider = e.target.value as SecureDnsProviderId;
                                      void window.velvy.updateSettings({
                                        secureDns: {
                                          mode: 'secure',
                                          provider: nextProvider
                                        }
                                      });
                                    }}
                                    className="w-full px-2.5 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.12] text-[11px] text-white outline-none focus:border-indigo-400"
                                  >
                                    {SECURE_DNS_PROVIDERS.map((prov) => (
                                      <option key={prov.id} value={prov.id}>
                                        {prov.name}
                                      </option>
                                    ))}
                                  </select>

                                  {persistedSecureDns.provider !== 'custom' ? (
                                    <div className="space-y-1">
                                      <div className="text-[10px] text-white/55">
                                        {selectedProvider.description}
                                      </div>
                                      <div className="px-2.5 py-1.5 rounded-md bg-[var(--velvy-input)] border border-white/[0.08] font-mono text-[10px] text-white/75 truncate select-text">
                                        {selectedProvider.template}
                                      </div>
                                      {runtimeApplyError && (
                                        <div className="text-[10px] text-amber-300 flex items-center gap-1">
                                          <AlertTriangle className="w-3 h-3 shrink-0" />
                                          <span>
                                            Host resolver rejected endpoint ({runtimeApplyError});
                                            using OS default.
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="space-y-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <input
                                          aria-label="Custom DNS-over-HTTPS template URL"
                                          spellCheck={false}
                                          autoComplete="off"
                                          value={customDnsDraft}
                                          onChange={(e) => setCustomDnsDraft(e.target.value)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              applyCustomDnsTemplates();
                                            }
                                          }}
                                          placeholder="https://dns.nextdns.io/your-id  or  https://dns.example.com/dns-query{?dns}"
                                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.12] text-white placeholder:text-white/35 font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
                                        />
                                        <button
                                          type="button"
                                          disabled={!canSubmitCustomDns}
                                          onClick={applyCustomDnsTemplates}
                                          className={`px-3 py-1.5 rounded-lg text-[11px] font-medium shrink-0 transition-colors ${
                                            canSubmitCustomDns
                                              ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                                              : 'bg-white/[0.06] text-white/35 cursor-not-allowed'
                                          }`}
                                        >
                                          {canClearCustomDns ? 'Clear' : 'Apply'}
                                        </button>
                                      </div>
                                      {customDraftInvalid ? (
                                        <div className="text-[10px] text-amber-300 flex items-center gap-1">
                                          <AlertTriangle className="w-3 h-3 shrink-0" />
                                          <span>
                                            Enter valid <code>https://</code> RFC 8484 DoH template
                                            URL(s) without credentials or <code>#fragments</code>.
                                          </span>
                                        </div>
                                      ) : customDraftOverflow ? (
                                        <div className="text-[10px] text-amber-300 flex items-center gap-1">
                                          <AlertTriangle className="w-3 h-3 shrink-0" />
                                          <span>
                                            Maximum {MAX_CUSTOM_DOH_TEMPLATES} DoH endpoints
                                            supported — remove extra URL(s) before applying.
                                          </span>
                                        </div>
                                      ) : canClearCustomDns ? (
                                        <div className="text-[10px] text-amber-200/85">
                                          Click <strong>Clear</strong> or press <code>↵</code> to
                                          clear saved custom DoH and fall back to OS default.
                                        </div>
                                      ) : customDraftDirty && canApplyCustomDns ? (
                                        <div className="text-[10px] text-indigo-200/90">
                                          Click <strong>Apply</strong> or press <code>↵</code> to
                                          activate these DoH endpoint(s).
                                        </div>
                                      ) : runtimeApplyError ? (
                                        <div className="text-[10px] text-amber-300 flex items-center gap-1">
                                          <AlertTriangle className="w-3 h-3 shrink-0" />
                                          <span>
                                            Rejected by host resolver ({runtimeApplyError}); fell
                                            back safely to OS default.
                                          </span>
                                        </div>
                                      ) : resolvedDns.fallbackToAutomatic ? (
                                        <div className="text-[10px] text-white/50">
                                          Enter an <code>https://</code> DoH endpoint and click{' '}
                                          <strong className="text-white/75">Apply</strong> (using OS
                                          default until configured). Up to {MAX_CUSTOM_DOH_TEMPLATES}{' '}
                                          space-separated URLs are supported.
                                        </div>
                                      ) : (
                                        <div className="text-[10px] text-emerald-300 flex items-center gap-1">
                                          <Check className="w-3 h-3 shrink-0" />
                                          <span className="truncate font-mono">
                                            Active: {resolvedDns.secureDnsServers.join(', ')}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  <div className="text-[10px] text-white/45 leading-relaxed">
                                    Public DoH providers cannot resolve private split-horizon
                                    domains (e.g. <code>*.internal</code>). Use{' '}
                                    <strong className="text-white/70">OS default</strong> or a
                                    custom LAN/NextDNS endpoint if needed; <code>localhost</code>{' '}
                                    and LAN IPs are unaffected.
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Site Permissions Summary -> Dedicated Site Settings */}
                <div
                  data-setting-id="site-permissions"
                  className={`space-y-2 rounded-xl ${sectionCardHighlight('site-permissions')}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                      Site Permissions ({effectiveSitePermissions.length})
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.08] flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-[12px] font-medium text-white">
                        Manage per-site Allowed &amp; Denied permissions
                      </div>
                      <p className="text-[11px] text-white/50">
                        {effectiveSitePermissions.length === 0
                          ? 'Location, Camera, Microphone, Notifications, Clipboard, MIDI, Screen Share & more.'
                          : `${effectiveSitePermissions.filter((r) => r.decision === 'allow').length} allowed, ${effectiveSitePermissions.filter((r) => r.decision === 'deny').length} denied across ${new Set(effectiveSitePermissions.map((r) => r.host)).size} site(s).`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSiteHost(null);
                        selectTab('sites');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium shrink-0 transition-colors"
                    >
                      Site Settings
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Space Cookies & Cache */}
                <div
                  data-setting-id="space-data"
                  className={`space-y-2 rounded-xl ${sectionCardHighlight('space-data')}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                      <Database className="w-3 h-3 text-indigo-300" />
                      Space Cookies &amp; Cache
                    </span>
                    {clearedNotice && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                        <Check className="w-3 h-3" />
                        {clearedNotice}
                      </span>
                    )}
                  </div>
                  <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
                    {snapshot.config.spaces.map((sp) => (
                      <div
                        key={sp.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[11px]"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span>{sp.icon}</span>
                          <span className="font-medium text-white truncate">{sp.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-white/45 shrink-0">
                            {sp.id === 'space-work' ? 'Default · Isolated' : 'Isolated Session'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleClearSpaceData(sp.id, 'cache', sp.name)}
                            className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-white/80 text-[10px] transition-colors"
                          >
                            Clear Cache
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleClearSpaceData(sp.id, 'all', sp.name)}
                            className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[10px] transition-colors"
                          >
                            Clear Cookies &amp; Data
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Trusted Self-Signed TLS Certificates */}
                <div
                  data-setting-id="trusted-certs"
                  className={`space-y-2 rounded-xl ${sectionCardHighlight('trusted-certs')}`}
                >
                  <span className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                    Trusted Self-Signed Certificates ({snapshot.config.trustedCerts.length})
                  </span>
                  {snapshot.config.trustedCerts.length === 0 ? (
                    <div className="p-4 rounded-xl border border-dashed border-white/12 text-[11px] text-white/45">
                      No custom certificates trusted yet. When visiting an internal HTTPS app with a
                      self-signed certificate, Velvy prompts you to pin its SHA-256 fingerprint.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {snapshot.config.trustedCerts.map((cert) => (
                        <div
                          key={cert.host}
                          className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-white truncate">{cert.host}</span>
                              {cert.trustedAt && (
                                <span className="text-[10px] text-white/40 shrink-0">
                                  Trusted {formatDateShort(cert.trustedAt)}
                                </span>
                              )}
                            </div>
                            {cert.issuerName && (
                              <div className="text-[10px] text-white/50 truncate">
                                Issuer: {cert.issuerName}
                              </div>
                            )}
                            <div className="text-[10px] text-white/40 font-mono truncate">
                              {cert.fingerprint}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void window.velvy.revokeTrustedCert(cert.host)}
                            title="Revoke Trust"
                            className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] shrink-0 transition-colors"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'about' && (
              <div className="space-y-4">
                {/* Software Update (GitHub Releases — Verified Atomic Replace & Relaunch) */}
                {(() => {
                  const autoCheck = snapshot.config.autoCheckUpdates ?? true;
                  const avail = appUpdate.available;
                  const isBusy =
                    appUpdate.status === 'checking' ||
                    appUpdate.status === 'downloading' ||
                    appUpdate.status === 'verifying' ||
                    appUpdate.status === 'installing';

                    const isLocalPackage = Boolean(avail && !avail.releaseUrl);
                    return (
                    <div
                      data-setting-id="software-update"
                      className={`rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 ${sectionCardHighlight('software-update')}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <ArrowUpCircle className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                            <span className="font-medium text-white">Software Update</span>
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-white/75">
                              v{appUpdate.currentVersion}
                            </span>
                            {showHiddenEngineTools && (
                              <span className="px-1.5 py-0.5 rounded-full bg-amber-500/18 border border-amber-400/35 text-[10px] font-medium text-amber-200">
                                Local Mode
                              </span>
                            )}
                            {appUpdate.status === 'ready' && (
                              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/18 border border-emerald-400/35 text-[10px] font-medium text-emerald-300">
                                Ready to Install
                              </span>
                            )}
                            {appUpdate.status === 'available' && avail && (
                              <span className="px-1.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/35 text-[10px] font-medium text-indigo-200">
                                v{avail.version} Available
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-white/45 mt-0.5">
                            {showHiddenEngineTools ? (
                              <>
                                Local update mode enabled — select a local{' '}
                                <span className="font-mono">.zip</span>,{' '}
                                <span className="font-mono">.dmg</span>, or{' '}
                                <span className="font-mono">Velvy.app</span> to replace &amp;
                                relaunch without GitHub Releases.
                              </>
                            ) : (
                              <>
                                Updates directly from GitHub Releases (
                                <span className="font-mono">andypangaribuan/velvy</span>) with
                                SHA-256 verification.
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {appUpdate.status !== 'downloading' &&
                            appUpdate.status !== 'verifying' &&
                            appUpdate.status !== 'ready' &&
                            appUpdate.status !== 'installing' &&
                            (showHiddenEngineTools ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setConfirmReplaceApp(false);
                                  void window.velvy.selectLocalAppUpdate();
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/18 hover:bg-amber-500/28 disabled:opacity-45 border border-amber-400/35 text-[11px] font-medium text-amber-100 transition-colors"
                              >
                                <FolderOpen className="w-3 h-3" />
                                Update from Local…
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void window.velvy.checkAppUpdate()}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-45 border border-white/[0.1] text-[11px] font-medium text-white transition-colors"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${appUpdate.status === 'checking' ? 'animate-spin' : ''}`}
                                />
                                {appUpdate.status === 'checking'
                                  ? 'Checking…'
                                  : 'Check for Updates'}
                              </button>
                            ))}
                        </div>
                      </div>

                      {/* Up to date */}
                      {appUpdate.status === 'up-to-date' && (
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/25 text-[11px] text-emerald-200">
                          <span className="inline-flex items-center gap-1.5">
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            Velvy v{appUpdate.currentVersion} is up to date.
                          </span>
                          {appUpdate.checkedAt && (
                            <span className="text-[10px] opacity-65 shrink-0">
                              Checked {formatTimeShort(appUpdate.checkedAt)}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Available */}
                      {appUpdate.status === 'available' && avail && (
                        <div className="rounded-lg bg-indigo-500/10 border border-indigo-400/30 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-semibold text-white">
                                Velvy v{avail.version}
                              </span>
                              {avail.size && (
                                <span className="text-[10px] font-mono text-white/55">
                                  {formatBytesShort(avail.size)}
                                </span>
                              )}
                              {avail.publishedAt && (
                                <span className="text-[10px] text-white/45">
                                  · {formatDateShort(avail.publishedAt)}
                                </span>
                              )}
                            </div>
                            {avail.sha256 && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
                                <ShieldCheck className="w-3 h-3" />
                                SHA-256 Verified
                              </span>
                            )}
                          </div>

                          {avail.notes && (
                            <div className="max-h-28 overflow-y-auto velvy-scroll rounded-md bg-[var(--velvy-input)] border border-white/[0.07] px-2.5 py-2 text-[11px] text-white/75 whitespace-pre-wrap select-text">
                              {avail.notes}
                            </div>
                          )}

                          {!avail.canAutoInstall && appUpdate.fallbackReason && (
                            <div className="text-[10px] text-amber-200/90">
                              {appUpdate.fallbackReason}
                            </div>
                          )}

                          <div className="flex items-center gap-2 flex-wrap">
                            {avail.canAutoInstall ? (
                              <button
                                type="button"
                                onClick={() => void window.velvy.downloadAppUpdate()}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Download &amp; Prepare v{avail.version}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void window.velvy.openUpdateReleasePage(true)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                                {avail.dmgUrl ? `Download v${avail.version} DMG` : 'Open Release'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void window.velvy.openUpdateReleasePage(false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] text-white/75 hover:text-white transition-colors"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Release Notes
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Downloading */}
                      {appUpdate.status === 'downloading' && avail && (
                        <div className="rounded-lg bg-white/[0.03] border border-white/[0.08] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-white/85 font-medium">
                              Downloading Velvy v{avail.version}…
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-[10px] text-white/55 tabular-nums">
                                {formatBytesShort(appUpdate.downloadedBytes)}
                                {appUpdate.totalBytes > 0
                                  ? ` / ${formatBytesShort(appUpdate.totalBytes)} (${appUpdate.progress}%)`
                                  : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => void window.velvy.cancelAppUpdate()}
                                className="px-2 py-0.5 rounded bg-white/[0.07] hover:bg-white/[0.14] text-[10px] text-white/75 hover:text-white transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[var(--velvy-switch-off)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-indigo-500 transition-[width] duration-150"
                              style={{ width: `${Math.max(4, appUpdate.progress)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Verifying & Extracting */}
                      {appUpdate.status === 'verifying' && (
                        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-500/12 border border-indigo-400/25 text-[11px] text-indigo-200">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>
                            {showHiddenEngineTools
                              ? 'Verifying local Velvy package & preparing app bundle…'
                              : 'Verifying SHA-256 checksum & extracting Velvy.app…'}
                          </span>
                        </div>
                      )}

                      {/* Ready to Replace & Relaunch */}
                      {appUpdate.status === 'ready' && avail && (
                        <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/30 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                              <span>Velvy v{avail.version} Verified &amp; Ready</span>
                            </div>
                            {isLocalPackage && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/18 border border-amber-400/30 text-[10px] font-medium text-amber-200">
                                Local Package
                              </span>
                            )}
                          </div>
                          {isLocalPackage && avail.notes && (
                            <div className="text-[10px] font-mono text-white/60 truncate">
                              {avail.notes}
                            </div>
                          )}

                          {!confirmReplaceApp ? (
                            <div className="space-y-2">
                              <div className="text-[11px] text-white/65">
                                Ready to replace{' '}
                                <code className="font-mono text-white/85 break-all">
                                  {appUpdate.installTargetPath || '/Applications/Velvy.app'}
                                </code>{' '}
                                and reopen Velvy automatically. Your open tabs, Spaces, and settings
                                are preserved.
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setConfirmReplaceApp(true)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-medium transition-colors"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                  Replace &amp; Relaunch Velvy
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmReplaceApp(false);
                                    void window.velvy.cancelAppUpdate();
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.08] text-[11px] text-white/75 hover:text-white transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-lg bg-[var(--velvy-input)] border border-emerald-400/30 p-2.5 space-y-2">
                              <div className="text-[11px] text-white/85 font-medium">
                                Replace existing app with Velvy v{avail.version} and reopen?
                              </div>
                              <div className="text-[10px] text-white/50">
                                Velvy will quit, atomically swap{' '}
                                <code className="font-mono break-all">
                                  {appUpdate.installTargetPath || '/Applications/Velvy.app'}
                                </code>
                                , and relaunch automatically.
                              </div>
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setConfirmReplaceApp(false)}
                                  className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-white/80 transition-colors"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setInstallError(null);
                                    try {
                                      const res = await window.velvy.installAppUpdate();
                                      if (!isMountedRef.current) return;
                                      if (!res.ok) {
                                        setConfirmReplaceApp(false);
                                        setInstallError(
                                          res.error || 'Failed to start update installer.'
                                        );
                                      }
                                    } catch (err) {
                                      if (!isMountedRef.current) return;
                                      setConfirmReplaceApp(false);
                                      setInstallError(
                                        err instanceof Error
                                          ? err.message
                                          : 'Failed to start update installer.'
                                      );
                                    }
                                  }}
                                  className="px-3 py-1 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-medium transition-colors"
                                >
                                  Confirm Replace &amp; Reopen
                                </button>
                              </div>
                            </div>
                          )}
                          {installError && (
                            <div className="flex items-start gap-1.5 text-[11px] text-rose-200 px-2.5 py-1.5 rounded-lg bg-rose-500/12 border border-rose-400/30">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{installError}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Installing */}
                      {appUpdate.status === 'installing' && (
                        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/12 border border-emerald-400/30 text-[11px] text-emerald-200">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>Closing Velvy, replacing app bundle, and relaunching…</span>
                        </div>
                      )}

                      {/* Error */}
                      {appUpdate.status === 'error' && appUpdate.error && (
                        <div className="rounded-lg bg-rose-500/12 border border-rose-400/30 p-3 space-y-2">
                          <div className="flex items-start gap-1.5 text-[11px] text-rose-200">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{appUpdate.error}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void (showHiddenEngineTools
                                  ? window.velvy.selectLocalAppUpdate()
                                  : window.velvy.checkAppUpdate())
                              }
                              className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-white transition-colors"
                            >
                              {showHiddenEngineTools ? 'Choose Local File…' : 'Retry'}
                            </button>
                            {!showHiddenEngineTools && (
                              <button
                                type="button"
                                onClick={() => void window.velvy.openUpdateReleasePage(false)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-white/80 hover:text-white transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Open GitHub Releases
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Automatic Startup Check Toggle */}
                      <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-white/85">
                            Automatically check for updates on launch
                          </div>
                          <div className="text-[10px] text-white/45 mt-0.5">
                            Checks GitHub Releases once after startup (never auto-restarts without
                            your confirmation).
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={autoCheck}
                          aria-label="Automatically check for updates on launch"
                          onClick={() =>
                            void window.velvy.updateSettings({ autoCheckUpdates: !autoCheck })
                          }
                          className={`relative w-9 h-5 rounded-full shrink-0 transition-colors ${
                            autoCheck ? 'bg-indigo-600' : 'bg-[var(--velvy-switch-off)]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                              autoCheck ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Runtime Engine Grid + Live Update Check */}
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                        Runtime Engine
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/25 text-[10px] text-indigo-200 font-medium">
                        macOS Apple Silicon (arm64)
                      </span>
                    </div>
                    {showHiddenEngineTools && (
                      <button
                        type="button"
                        disabled={checkingUpdates}
                        onClick={() => void handleCheckTechStack()}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                          checkingUpdates
                            ? 'bg-indigo-500/15 border-indigo-400/30 text-indigo-200 cursor-wait'
                            : 'bg-indigo-500/20 hover:bg-indigo-500/30 border-indigo-400/35 text-indigo-100'
                        }`}
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${checkingUpdates ? 'animate-spin' : ''}`}
                        />
                        {checkingUpdates ? 'Checking…' : 'Check Updates'}
                      </button>
                    )}
                  </div>

                  {/* Overall Update Check Summary */}
                  {showHiddenEngineTools && snapshot.techStackCheckedAt && !checkingUpdates && (
                    <div
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-[11px] ${
                        outdatedTechItems.length > 0
                          ? 'bg-amber-500/12 border-amber-400/30 text-amber-200'
                          : errorTechCount > 0
                            ? 'bg-rose-500/12 border-rose-400/30 text-rose-200'
                            : 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {outdatedTechItems.length > 0 ? (
                          <>
                            <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              <strong>{outdatedTechItems.length}</strong>{' '}
                              {outdatedTechItems.length === 1 ? 'update' : 'updates'} available
                              {errorTechCount > 0 ? ` · ${errorTechCount} failed` : ''}
                            </span>
                          </>
                        ) : errorTechCount > 0 ? (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              Could not check {errorTechCount}{' '}
                              {errorTechCount === 1 ? 'package' : 'packages'} (offline or registry
                              timeout)
                            </span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              All {snapshot.techStack.length} runtime engines &amp; libraries are up
                              to date
                            </span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] opacity-65">
                          Checked {formatTimeShort(snapshot.techStackCheckedAt)}
                        </span>
                        {outdatedTechItems.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleCopyUpdates()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-[10px] font-medium text-amber-100 transition-colors"
                          >
                            {copiedUpdates ? (
                              <>
                                <Check className="w-2.5 h-2.5" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-2.5 h-2.5" />
                                Copy List
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                    {runtimeTechItems.map((item) => (
                      <div
                        key={item.id}
                        title={
                          showHiddenEngineTools && item.error
                            ? `${item.description} (${item.error})`
                            : item.description
                        }
                        className={`p-2.5 rounded-lg bg-[var(--velvy-input)] border transition-colors ${
                          showHiddenEngineTools && item.status === 'update-available'
                            ? 'border-amber-400/35'
                            : showHiddenEngineTools && item.status === 'error'
                              ? 'border-rose-400/30'
                              : 'border-white/[0.06]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-white/45 text-[10px]">{item.name}</span>
                          {showHiddenEngineTools && item.status === 'latest' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-medium">
                              <Check className="w-2.5 h-2.5" />
                              Latest
                            </span>
                          )}
                          {showHiddenEngineTools && item.status === 'update-available' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/18 text-amber-200 text-[9px] font-medium">
                              <ArrowUpCircle className="w-2.5 h-2.5" />
                              Update
                            </span>
                          )}
                          {showHiddenEngineTools && item.status === 'error' && (
                            <span
                              title={item.error}
                              className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[9px] font-medium"
                            >
                              Error
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline flex-wrap gap-x-1.5 gap-y-0.5 mt-1 min-w-0">
                          <span className="font-mono text-white truncate">
                            {item.currentVersion}
                          </span>
                          {showHiddenEngineTools &&
                            item.status === 'update-available' &&
                            item.latestVersion && (
                              <span className="font-mono text-[10px] text-amber-300 truncate shrink-0">
                                → {item.latestVersion}
                              </span>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Technologies, Libraries & Build Toolchain (revealed on Settings icon triple-click) */}
                {showHiddenEngineTools && (
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                        Technologies &amp; Libraries
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[10px] font-mono text-white/55">
                        {libraryTechItems.length}
                      </span>
                    </div>
                    {outdatedLibraryCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowOnlyTechUpdates((prev) => !prev)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors ${
                          showOnlyTechUpdates
                            ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                            : 'bg-white/[0.05] border-white/[0.08] text-white/60 hover:text-white'
                        }`}
                      >
                        Updates only ({outdatedLibraryCount})
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-white/[0.06]">
                    {TECH_LIBRARY_GROUPS.map((group) => {
                      const groupItems: TechStackItem[] = libraryTechItems.filter(
                        (item) =>
                          item.category === group.category &&
                          (!showOnlyTechUpdates || item.status === 'update-available')
                      );
                      if (groupItems.length === 0) return null;

                      return (
                        <div key={group.category}>
                          <div className="px-3.5 py-1.5 bg-[var(--velvy-inset-tint)] text-[10px] uppercase tracking-wider font-semibold text-white/40">
                            {group.label}
                          </div>
                          <div className="divide-y divide-white/[0.045]">
                            {groupItems.map((item) => (
                              <div
                                key={item.id}
                                className="px-3.5 py-2 flex items-center justify-between gap-3 text-[11px] hover:bg-white/[0.02]"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-white/90 truncate">
                                    {item.name}
                                  </div>
                                  <div className="text-[10px] text-white/40 truncate">
                                    {item.description}
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono text-white/75">
                                    v{item.currentVersion}
                                  </span>

                                  {item.status === 'latest' && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/20 text-emerald-300 text-[10px] font-medium">
                                      <Check className="w-2.5 h-2.5" />
                                      Latest
                                    </span>
                                  )}

                                  {item.status === 'update-available' && item.latestVersion && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/18 border border-amber-400/35 text-amber-200 font-mono text-[10px] font-medium">
                                      <ArrowUpCircle className="w-2.5 h-2.5 shrink-0" />
                                      v{item.latestVersion}
                                    </span>
                                  )}

                                  {item.status === 'error' && (
                                    <span
                                      title={item.error}
                                      className="px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/25 text-rose-300 text-[10px]"
                                    >
                                      Error
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                )}

                {/* Local Paths */}
                <div
                  data-setting-id="local-paths"
                  className={`rounded-xl bg-white/[0.03] border border-white/[0.08] divide-y divide-white/[0.06] ${sectionCardHighlight('local-paths')}`}
                >
                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-white">
                        <FileJson className="w-3.5 h-3.5 text-emerald-300" />
                        Configuration File
                      </div>
                      <div className="text-[11px] text-white/45 font-mono truncate mt-0.5">
                        {snapshot.configPath}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void window.velvy.openConfigFile()}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/16 text-white text-[11px] shrink-0 transition-colors"
                    >
                      Open
                    </button>
                  </div>
                  <div className="p-3.5 flex items-center gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-white">
                        <FolderOpen className="w-3.5 h-3.5 text-indigo-300" />
                        Chrome Extensions Directory
                      </div>
                      <div className="text-[11px] text-white/45 font-mono truncate mt-0.5">
                        {snapshot.extensionsDir}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
              </>
            )}
          </div>

          {/* Sticky Footer Bar */}
          <div className="px-5 py-3 border-t border-white/[0.08] bg-[var(--velvy-sidebar-solid)] flex items-center justify-between gap-3 text-xs shrink-0">
            <div className="min-w-0 flex items-center gap-2 text-[11px]">
              {savedToast ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <Check className="w-3.5 h-3.5" />
                  Saved to config.json
                </span>
              ) : hasInvalidCustomSearch ? (
                <span className="inline-flex items-center gap-1.5 text-amber-200/90">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Enter a valid http(s):// custom search URL to save
                </span>
              ) : isDirty ? (
                <span className="inline-flex items-center gap-1.5 text-amber-200/90">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  Unsaved changes
                </span>
              ) : isSearchingSettings ||
                activeTab === 'appearance' ||
                activeTab === 'sites' ||
                activeTab === 'pages' ||
                activeTab === 'privacy' ||
                activeTab === 'passwords' ||
                activeTab === 'about' ? (
                <span className="text-white/40">Changes here apply immediately</span>
              ) : (
                <span className="text-white/35">All changes saved</span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isDirty && (
                <button
                  type="button"
                  onClick={handleDiscard}
                  className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                >
                  Discard
                </button>
              )}
              <button
                type="button"
                onClick={() => void window.velvy.hideOverlay()}
                className="px-3.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-white/80 transition-colors"
              >
                Close
              </button>
              {(isDirty ||
                (!isSearchingSettings &&
                  (activeTab === 'general' ||
                    activeTab === 'tabs' ||
                    activeTab === 'shortcuts' ||
                    activeTab === 'routing'))) && (
                <button
                  type="button"
                  disabled={!isDirty || hasInvalidCustomSearch}
                  onClick={() => void handleSave()}
                  className={`px-4 py-1.5 rounded-lg font-medium transition-colors ${
                    isDirty && !hasInvalidCustomSearch
                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      : 'bg-white/[0.06] text-white/30 cursor-not-allowed'
                  }`}
                >
                  Save Changes
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {passwordEditorState !== null && (
        <PasswordEditorModal
          key={passwordEditorState.passwordId ?? 'settings-new-password'}
          snapshot={snapshot}
          state={{
            type: 'password-editor',
            passwordId: passwordEditorState.passwordId
          }}
          nested
          onClose={() => setPasswordEditorState(null)}
          onChanged={(changedId) => {
            if (!changedId) return;
            const t = revealTimersRef.current.get(changedId);
            if (t) {
              clearTimeout(t);
              revealTimersRef.current.delete(changedId);
            }
            setRevealedPasswords((prev) => {
              if (!(changedId in prev)) return prev;
              const next = { ...prev };
              delete next[changedId];
              return next;
            });
          }}
        />
      )}
    </div>
  );
};
