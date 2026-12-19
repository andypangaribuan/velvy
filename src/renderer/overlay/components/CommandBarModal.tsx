import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowUpCircle,
  Bookmark,
  Clock,
  Columns2,
  CornerDownLeft,
  EyeOff,
  FileJson,
  Globe,
  Keyboard,
  KeyRound,
  Pin,
  Printer,
  Puzzle,
  RotateCcw,
  Search,
  Settings,
  Star,
  Terminal,
  Wrench
} from 'lucide-react';
import { collectLeafBookmarksWithPath } from '@shared/bookmarks';
import type { BrowserSnapshot, SpaceConfig } from '@shared/types';
import {
  buildSearchUrl,
  getDisplayHost,
  getSearchEngineLabel,
  looksLikeUrl,
  normalizeUrlInput,
  shouldSuppressSearchSuggestions
} from '@shared/url';

interface CommandItem {
  id: string;
  label: string;
  subtitle: string;
  badge?: string;
  icon: React.ReactNode;
  run: (inSplit: boolean) => void;
}

interface Props {
  snapshot: BrowserSnapshot;
  initialQuery: string;
  target: 'new-tab' | 'current-tab' | 'split-right';
  openNonce?: number;
}

export const CommandBarModal: React.FC<Props> = ({
  snapshot,
  initialQuery = '',
  target,
  openNonce
}) => {
  const isSplitPicker = target === 'split-right';
  const safeInitialQuery = typeof initialQuery === 'string' ? initialQuery : '';
  const [query, setQuery] = useState(safeInitialQuery);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const suggestSeqRef = useRef(0);

  useEffect(() => {
    setQuery(safeInitialQuery);
    setSelectedIndex(0);
    setSuggestions([]);
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      if (safeInitialQuery) inputRef.current?.select();
    }, 10);
    return () => clearTimeout(timer);
  }, [safeInitialQuery, target, openNonce]);

  // Live optional search suggestions fetched strictly in Main Process (never for URLs, credentials, Split Picker, or Private windows)
  useEffect(() => {
    const trimmed = query.trim();
    if (
      isSplitPicker ||
      snapshot.isPrivateWindow ||
      !snapshot.config.searchSuggestionsEnabled ||
      trimmed.length < 2 ||
      shouldSuppressSearchSuggestions(trimmed)
    ) {
      suggestSeqRef.current += 1;
      setSuggestions([]);
      return;
    }

    const seq = ++suggestSeqRef.current;
    const timer = setTimeout(() => {
      void window.velvy
        .fetchSearchSuggestions(trimmed)
        .then((res) => {
          if (seq === suggestSeqRef.current) {
            setSuggestions(Array.isArray(res) ? res.slice(0, 5) : []);
          }
        })
        .catch(() => {
          if (seq === suggestSeqRef.current) setSuggestions([]);
        });
    }, 140);

    return () => {
      clearTimeout(timer);
      suggestSeqRef.current += 1;
    };
  }, [
    isSplitPicker,
    query,
    snapshot.config.searchEngine,
    snapshot.config.searchSuggestionsEnabled,
    snapshot.isPrivateWindow
  ]);

  const activeSpace = useMemo<SpaceConfig | undefined>(() => {
    const matched = snapshot.config.spaces.find((s) => s.id === snapshot.activeSpaceId);
    if (matched) return matched;
    if (snapshot.isPrivateWindow) {
      return {
        id: snapshot.activeSpaceId || 'space-private',
        name: 'Private',
        icon: '🕶️',
        accentColor: '#9333ea',
        partition: snapshot.activePartition,
        isolatedSession: true,
        favorites: [],
        pinned: [],
        bookmarks: []
      };
    }
    return snapshot.config.spaces[0];
  }, [snapshot.isPrivateWindow, snapshot.activePartition, snapshot.config.spaces, snapshot.activeSpaceId]);

  const items = useMemo<CommandItem[]>(() => {
    if (!activeSpace) return [];
    const q = query.trim().toLowerCase();
    const list: CommandItem[] = [];

    // Split View Picker: show ONLY currently opened (awake) pages in the active Space
    // ordered Favorite -> Pinned -> Today (no commands, no closed/sleeping tabs, no search suggestions).
    if (isSplitPicker) {
      const favOrder = new Map<string, number>();
      activeSpace.favorites.forEach((f, idx) => favOrder.set(f.id, idx));

      const pinOrder = new Map<string, number>();
      let pinIdx = 0;
      for (const item of activeSpace.pinned) {
        if (item.type === 'tab') {
          pinOrder.set(item.id, pinIdx++);
        } else {
          for (const child of item.children) {
            pinOrder.set(child.id, pinIdx++);
          }
        }
      }

      const kindRank: Record<'favorite' | 'pinned' | 'today', number> = {
        favorite: 0,
        pinned: 1,
        today: 2
      };

      const openTabs = snapshot.tabs
        .map((tab, originalIdx) => ({ tab, originalIdx }))
        .filter(
          ({ tab }) =>
            tab.spaceId === activeSpace.id &&
            !tab.isSleeping &&
            tab.id !== snapshot.activeTabId
        )
        .sort((a, b) => {
          const rankDiff = kindRank[a.tab.kind] - kindRank[b.tab.kind];
          if (rankDiff !== 0) return rankDiff;
          if (a.tab.kind === 'favorite') {
            const ao = a.tab.favoriteId ? (favOrder.get(a.tab.favoriteId) ?? 9999) : 9999;
            const bo = b.tab.favoriteId ? (favOrder.get(b.tab.favoriteId) ?? 9999) : 9999;
            if (ao !== bo) return ao - bo;
          } else if (a.tab.kind === 'pinned') {
            const ao = a.tab.pinnedId ? (pinOrder.get(a.tab.pinnedId) ?? 9999) : 9999;
            const bo = b.tab.pinnedId ? (pinOrder.get(b.tab.pinnedId) ?? 9999) : 9999;
            if (ao !== bo) return ao - bo;
          }
          return a.originalIdx - b.originalIdx;
        });

      for (const { tab } of openTabs) {
        const displayTitle = tab.customTitle || tab.title || getDisplayHost(tab.url);
        const hay = `${displayTitle} ${tab.title} ${tab.url}`.toLowerCase();
        if (!q || hay.includes(q)) {
          const kindLabel =
            tab.kind === 'favorite' ? 'Favorite' : tab.kind === 'pinned' ? 'Pinned' : 'Today';
          const fallbackIcon =
            tab.kind === 'favorite' ? (
              <Star className="w-4 h-4 text-amber-300" />
            ) : tab.kind === 'pinned' ? (
              <Pin className="w-4 h-4 text-indigo-300" />
            ) : (
              <Globe className="w-4 h-4 text-emerald-300" />
            );
          list.push({
            id: `tab-${tab.id}`,
            label: displayTitle,
            subtitle: `${activeSpace.icon} ${activeSpace.name} • ${tab.url}`,
            badge: tab.appMode ? `${kindLabel} • IDE` : kindLabel,
            icon: tab.favicon ? (
              <img
                src={tab.favicon}
                alt=""
                className="w-4 h-4 rounded-sm object-contain"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : (
              fallbackIcon
            ),
            run: () => {
              void window.velvy.hideOverlay();
              void window.velvy.openSplitView(tab.id);
            }
          });
        }
      }

      return list;
    }

    // 1. Direct URL / Search action when user typed something
    if (query.trim().length > 0) {
      const trimmed = query.trim();
      const isUrl = looksLikeUrl(trimmed);
      const normalized = normalizeUrlInput(
        trimmed,
        snapshot.config.searchEngine,
        snapshot.config.customSearchUrl
      );
      const engineLabel = getSearchEngineLabel(snapshot.config.searchEngine);
      list.push({
        id: 'direct-nav',
        label: isUrl ? trimmed : `Search ${engineLabel} for "${trimmed}"`,
        subtitle:
          target === 'current-tab'
            ? `Navigate current tab → ${normalized}`
            : `Open in new tab → ${normalized}`,
        badge: isUrl ? 'Go' : engineLabel,
        icon: isUrl ? (
          <Globe className="w-4 h-4 text-indigo-300" />
        ) : (
          <Search className="w-4 h-4 text-indigo-300" />
        ),
        run: (inSplit) =>
          void window.velvy.openUrl(trimmed, inSplit ? 'split-right' : target)
      });

      // 1b. Optional live search suggestions (non-URL queries only, disabled in Private windows)
      if (!isUrl && suggestions.length > 0) {
        for (const sug of suggestions) {
          const searchUrl = buildSearchUrl(
            sug,
            snapshot.config.searchEngine,
            snapshot.config.customSearchUrl
          );
          list.push({
            id: `suggest-${sug}`,
            label: sug,
            subtitle: `Search ${engineLabel} for "${sug}"`,
            badge: 'Suggestion',
            icon: <Search className="w-4 h-4 text-white/45" />,
            run: (inSplit) =>
              void window.velvy.openUrl(searchUrl, inSplit ? 'split-right' : target)
          });
        }
      }
    }

    // 2. Favorites for the active Space only
    for (const fav of activeSpace.favorites) {
      const hay = `${fav.title} ${fav.url}`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          id: `fav-${activeSpace.id}-${fav.id}`,
          label: fav.title,
          subtitle: `${activeSpace.icon} ${activeSpace.name} • ${fav.url}`,
          badge: fav.appMode ? 'Favorite • IDE' : 'Favorite',
          icon: <Star className="w-4 h-4 text-amber-300" />,
          run: (inSplit) => {
            void window.velvy.hideOverlay();
            void window.velvy.openFavorite(activeSpace.id, fav.id, inSplit);
          }
        });
      }
    }

    // 3. Space Bookmarks (recursive across folders & sub-folders when searching)
    if (q && !snapshot.isPrivateWindow) {
      let bmMatches = 0;
      for (const { bookmark, folderPath } of collectLeafBookmarksWithPath(activeSpace.bookmarks)) {
        const hay = `${bookmark.title} ${bookmark.url} ${folderPath}`.toLowerCase();
        if (hay.includes(q)) {
          list.push({
            id: `bm-${activeSpace.id}-${bookmark.id}`,
            label: bookmark.title,
            subtitle: folderPath ? `${folderPath} • ${bookmark.url}` : bookmark.url,
            badge: folderPath ? `Bookmark • ${folderPath}` : 'Bookmark',
            icon: <Bookmark className="w-4 h-4 text-indigo-300" />,
            run: (inSplit) =>
              void window.velvy.openUrl(
                bookmark.url,
                inSplit ? 'split-right' : target,
                bookmark.customTitle
              )
          });
          bmMatches += 1;
          if (bmMatches >= 5) break;
        }
      }
    }

    // 4. Built-in Commands
    const builtinCommands: Array<{
      id: string;
      label: string;
      subtitle: string;
      keywords: string;
      icon: React.ReactNode;
      action: () => void;
    }> = [
      {
        id: 'cmd-history',
        label: 'Browsing History',
        subtitle: 'Search, reopen, or clear visited pages (⌘Y)',
        keywords: 'history visited pages recent clear log',
        icon: <Clock className="w-4 h-4 text-indigo-300" />,
        action: () => void window.velvy.showOverlay({ type: 'history' })
      },
      {
        id: 'cmd-new-window',
        label: 'New Browser Window',
        subtitle: 'Open an additional Velvy window (⌘N)',
        keywords: 'new window multi display monitor',
        icon: <AppWindow className="w-4 h-4 text-sky-300" />,
        action: () => {
          void window.velvy.hideOverlay();
          void window.velvy.newWindow();
        }
      },
      {
        id: 'cmd-new-private-window',
        label: 'New Private Window',
        subtitle: 'Browse in an ephemeral session cleared on close (⌘⇧N)',
        keywords: 'private incognito ephemeral secret window',
        icon: <EyeOff className="w-4 h-4 text-purple-300" />,
        action: () => {
          void window.velvy.hideOverlay();
          void window.velvy.newPrivateWindow();
        }
      },
      ...(!snapshot.isPrivateWindow
        ? [
            {
              id: 'cmd-webstore',
              label: 'Open Chrome Web Store',
              subtitle: 'Browse and install Chrome extensions directly',
              keywords: 'chrome web store extensions install add',
              icon: <Puzzle className="w-4 h-4 text-indigo-300" />,
              action: () => void window.velvy.openWebStore()
            },
            {
              id: 'cmd-extensions',
              label: 'Manage Chrome Extensions',
              subtitle: 'Install by ID/URL, load unpacked folder, enable/disable',
              keywords: 'extensions plugins unpacked crx',
              icon: <Puzzle className="w-4 h-4 text-purple-300" />,
              action: () => void window.velvy.showOverlay({ type: 'extensions' })
            }
          ]
        : []),
      {
        id: 'cmd-ide-mode',
        label: 'Toggle IDE Shortcut Passthrough Mode',
        subtitle: 'Pass Cmd+W, Cmd+P, Cmd+F directly to code-server',
        keywords: 'ide app mode code-server shortcuts passthrough',
        icon: <Terminal className="w-4 h-4 text-amber-300" />,
        action: () => {
          void window.velvy.hideOverlay();
          void window.velvy.toggleAppMode();
        }
      },
      {
        id: 'cmd-split',
        label: snapshot.splitRightTabId ? 'Close Split View' : 'Open Split View',
        subtitle: 'View two internal apps side-by-side',
        keywords: 'split view pane side by side',
        icon: <Columns2 className="w-4 h-4 text-sky-300" />,
        action: () => {
          if (snapshot.splitRightTabId) {
            void window.velvy.hideOverlay();
            void window.velvy.closeSplitView();
          } else {
            void window.velvy.showOverlay({
              type: 'command-bar',
              initialQuery: '',
              target: 'split-right'
            });
          }
        }
      },
      {
        id: 'cmd-devtools',
        label: 'Toggle Chrome DevTools',
        subtitle: 'Inspect active tab in Chromium DevTools (⌘⌥I)',
        keywords: 'devtools inspect console network debug',
        icon: <Wrench className="w-4 h-4 text-cyan-300" />,
        action: () => {
          void window.velvy.hideOverlay();
          void window.velvy.openDevTools();
        }
      },
      ...(snapshot.canReopenClosedTab
        ? [
            {
              id: 'cmd-reopen-closed',
              label: 'Reopen Closed Tab',
              subtitle: `Restore the last closed tab in ${activeSpace.name} (⌘⇧T)`,
              keywords: 'reopen undo restore closed tab history',
              icon: <RotateCcw className="w-4 h-4 text-indigo-300" />,
              action: () => {
                void window.velvy.hideOverlay();
                void window.velvy.reopenClosedTab(activeSpace.id);
              }
            }
          ]
        : []),
      {
        id: 'cmd-print',
        label: 'Print / Save Page as PDF',
        subtitle: 'Export active page to PDF (or press ⌘P to print)',
        keywords: 'print pdf export save page',
        icon: <Printer className="w-4 h-4 text-sky-300" />,
        action: () => {
          void window.velvy.hideOverlay();
          void window.velvy.savePageAsPdf();
        }
      },
      {
        id: 'cmd-passwords',
        label: 'Local Password Vault',
        subtitle: `Manage ${snapshot.savedPasswords.length} macOS Keychain-encrypted logins`,
        keywords: 'password vault login autofill credentials keychain',
        icon: <KeyRound className="w-4 h-4 text-emerald-300" />,
        action: () =>
          void window.velvy.showOverlay({ type: 'settings', initialTab: 'passwords' })
      },
      {
        id: 'cmd-save-login',
        label: 'Save Login from Current Page',
        subtitle: 'Capture username & password into local Keychain vault',
        keywords: 'save password login credential capture',
        icon: <KeyRound className="w-4 h-4 text-indigo-300" />,
        action: () => void window.velvy.capturePageLogin()
      },
      {
        id: 'cmd-config',
        label: 'Open ~/.config/velvy/config.json',
        subtitle: 'Edit Spaces, Favorites, and trusted certificates directly',
        keywords: 'config json file edit',
        icon: <FileJson className="w-4 h-4 text-emerald-300" />,
        action: () => {
          void window.velvy.hideOverlay();
          void window.velvy.openConfigFile();
        }
      },
      {
        id: 'cmd-check-updates',
        label: 'Check for Velvy Updates',
        subtitle: 'Check GitHub Releases for a newer version of Velvy',
        keywords: 'update upgrade release github version latest new',
        icon: <ArrowUpCircle className="w-4 h-4 text-emerald-300" />,
        action: () => {
          void window.velvy.showOverlay({ type: 'settings', initialTab: 'about' });
          void window.velvy.checkAppUpdate();
        }
      },
      {
        id: 'cmd-dns',
        label: 'DNS Provider (Secure DNS / DoH)',
        subtitle: 'Choose Cloudflare, Google, Quad9, NextDNS, AdGuard, or custom DoH provider',
        keywords: 'dns doh cloudflare quad9 google opendns nextdns adguard secure dns provider privacy',
        icon: <Globe className="w-4 h-4 text-sky-300" />,
        action: () => void window.velvy.showOverlay({ type: 'settings', initialTab: 'privacy' })
      },
      {
        id: 'cmd-settings',
        label: 'Settings & Preferences',
        subtitle: 'Search engine, shortcuts, Space routing, DNS, permissions, certificates & updates',
        keywords: 'settings cert tls ssl preferences permissions routing search updates privacy dns doh',
        icon: <Settings className="w-4 h-4 text-white/75" />,
        action: () => void window.velvy.showOverlay({ type: 'settings' })
      },
      {
        id: 'cmd-shortcuts',
        label: 'Keyboard Shortcuts Reference',
        subtitle: 'View Normal Mode and IDE Passthrough Mode chords',
        keywords: 'shortcuts keys help cheat sheet',
        icon: <Keyboard className="w-4 h-4 text-white/75" />,
        action: () => void window.velvy.showOverlay({ type: 'shortcuts' })
      }
    ];

    for (const cmd of builtinCommands) {
      const hay = `${cmd.label} ${cmd.subtitle} ${cmd.keywords}`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          id: cmd.id,
          label: cmd.label,
          subtitle: cmd.subtitle,
          badge: 'Command',
          icon: cmd.icon,
          run: () => cmd.action()
        });
      }
    }

    // 5. Recent URLs (omitted in Private windows)
    if (q && !snapshot.isPrivateWindow) {
      for (const rec of snapshot.config.recentUrls.slice(0, 15)) {
        const hay = `${rec.title} ${rec.url}`.toLowerCase();
        if (hay.includes(q)) {
          list.push({
            id: `recent-${rec.url}`,
            label: rec.title || getDisplayHost(rec.url),
            subtitle: rec.url,
            badge: 'Recent',
            icon: <Globe className="w-4 h-4 text-white/45" />,
            run: (inSplit) =>
              void window.velvy.openUrl(rec.url, inSplit ? 'split-right' : target)
          });
        }
      }
    }

    return list.slice(0, 14);
  }, [activeSpace, isSplitPicker, query, snapshot, suggestions, target]);

  const clampedIdx = Math.min(selectedIndex, Math.max(0, items.length - 1));

  useEffect(() => {
    const el = itemRefs.current[clampedIdx];
    el?.scrollIntoView({ block: 'nearest' });
  }, [clampedIdx, items.length]);

  useEffect(() => {
    const handleWindowKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        void window.velvy.hideOverlay();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (items.length > 0) {
          setSelectedIndex(
            e.shiftKey
              ? (clampedIdx - 1 + items.length) % items.length
              : (clampedIdx + 1) % items.length
          );
        }
        inputRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(items.length ? (clampedIdx + 1) % items.length : 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(items.length ? (clampedIdx - 1 + items.length) % items.length : 0);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const picked = items[clampedIdx];
        if (picked) {
          picked.run(e.shiftKey || e.altKey);
        } else if (!isSplitPicker && query.trim()) {
          void window.velvy.openUrl(
            query.trim(),
            e.shiftKey || e.altKey ? 'split-right' : target
          );
        }
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => window.removeEventListener('keydown', handleWindowKeyDown);
  }, [clampedIdx, isSplitPicker, items, query, target]);

  if (!activeSpace) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-start justify-center pt-[12vh] px-4 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-white/50 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder={
              isSplitPicker
                ? `Choose an open page in ${activeSpace.name} for Split View…`
                : `Enter internal URL (e.g. localhost:8080, sftp.local) or search ${activeSpace.name}…`
            }
            className="flex-1 bg-transparent text-sm text-white placeholder-white/40 outline-none select-text"
          />
          <span className="text-[10px] px-2 py-0.5 rounded-md bg-white/8 text-white/60 shrink-0">
            {isSplitPicker ? 'Split View' : target === 'current-tab' ? 'Navigate' : 'New Tab'}
          </span>
        </div>

        <div className="max-h-[52vh] overflow-y-auto velvy-scroll py-1.5">
          {items.length === 0 && isSplitPicker ? (
            <div className="px-4 py-8 text-center">
              <div className="text-xs font-medium text-white/70">
                {query.trim()
                  ? `No matching open pages in ${activeSpace.name}`
                  : `No other open pages in ${activeSpace.name}`}
              </div>
              <div className="text-[11px] text-white/40 mt-1">
                {query.trim()
                  ? 'Try another search term to filter open pages.'
                  : 'Open another page first to view it side-by-side in Split View.'}
              </div>
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === clampedIdx;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={(e) => item.run(e.shiftKey || e.altKey)}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                    active ? 'bg-indigo-500/22 text-white' : 'text-white/80 hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="shrink-0">{item.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">{item.label}</div>
                    <div className="text-[11px] text-white/45 truncate">{item.subtitle}</div>
                  </div>
                  {item.badge && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/8 text-white/55 shrink-0">
                      {item.badge}
                    </span>
                  )}
                  {active && <CornerDownLeft className="w-3.5 h-3.5 text-white/55 shrink-0" />}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-white/[0.08] bg-[var(--velvy-input)] flex items-center justify-between text-[10px] text-white/45">
          {isSplitPicker ? (
            <span>
              <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">↵</kbd> Open in Split View
            </span>
          ) : (
            <span>
              <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">↵</kbd> Open &nbsp;&bull;&nbsp;{' '}
              <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⇧↵</kbd> Open in Split View
            </span>
          )}
          <span>
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">Esc</kbd> Dismiss
          </span>
        </div>
      </div>
    </div>
  );
};
