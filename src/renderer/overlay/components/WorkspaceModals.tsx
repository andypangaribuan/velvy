import React, { useEffect, useState } from 'react';
import { Bookmark, Keyboard, Layers, Star, Trash2, X } from 'lucide-react';
import {
  collectBookmarkFolders,
  findBookmarkNodeById,
  isBookmarkLeaf
} from '@shared/bookmarks';
import type { BrowserSnapshot, OverlayState } from '@shared/types';
import { formatShortcutDisplay, resolveShortcuts } from '@shared/shortcuts';

type FavoriteEditorState = Extract<NonNullable<OverlayState>, { type: 'favorite-editor' }>;
type BookmarkEditorState = Extract<NonNullable<OverlayState>, { type: 'bookmark-editor' }>;
type SpaceEditorState = Extract<NonNullable<OverlayState>, { type: 'space-editor' }>;

const ACCENT_SWATCHES: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: '#6366f1', name: 'Indigo' },
  { hex: '#10b981', name: 'Emerald' },
  { hex: '#f59e0b', name: 'Amber' },
  { hex: '#ec4899', name: 'Pink' },
  { hex: '#06b6d4', name: 'Cyan' },
  { hex: '#8b5cf6', name: 'Violet' },
  { hex: '#ef4444', name: 'Red' },
  { hex: '#3b82f6', name: 'Blue' }
];

export const ShortcutsModal: React.FC<{ snapshot: BrowserSnapshot }> = ({ snapshot }) => {
  const s = resolveShortcuts(snapshot.config.shortcuts);
  const rows: Array<[string, string, string]> = [
    ['Quit Velvy', '⌘ Q', '⌘ Q (only reserved key)'],
    [
      'Switch Space Page (Regex Search + Tab)',
      `${formatShortcutDisplay(s.switchPageNext)} / ${formatShortcutDisplay(s.switchPagePrev)}`,
      '— (passed to IDE)'
    ],
    [
      'Collapse / Expand Sidebar',
      `${formatShortcutDisplay(s.toggleSidebar)} / ${formatShortcutDisplay(s.ideToggleSidebar)}`,
      '— (passed to IDE)'
    ],
    [
      'Command Bar (New Tab)',
      `${formatShortcutDisplay(s.commandBar)} / ${formatShortcutDisplay(s.ideCommandBar)}`,
      '— (passed to IDE)'
    ],
    [
      'Command Bar (Edit URL)',
      `${formatShortcutDisplay(s.editUrl)} / ${formatShortcutDisplay(s.ideEditUrl)}`,
      '— (passed to IDE)'
    ],
    [
      'Close Active Tab',
      `${formatShortcutDisplay(s.closeTab)} / ${formatShortcutDisplay(s.ideCloseTab)}`,
      '— (passed to IDE)'
    ],
    ['New Browser Window', formatShortcutDisplay(s.newWindow), '— (passed to IDE)'],
    ['New Private Window', formatShortcutDisplay(s.newPrivateWindow), '— (passed to IDE)'],
    ['Browsing History', formatShortcutDisplay(s.openHistory), '— (passed to IDE)'],
    ['Reopen Closed Tab', formatShortcutDisplay(s.reopenClosedTab), '— (passed to IDE)'],
    ['Mute / Unmute Tab', formatShortcutDisplay(s.toggleMuteTab), '— (passed to IDE)'],
    ['Print Page', formatShortcutDisplay(s.printPage), '— (passed to IDE)'],
    ['Autofill Saved Password', formatShortcutDisplay(s.autofillPassword), '— (passed to IDE)'],
    [
      'Reload / Hard Reload',
      `${formatShortcutDisplay(s.reloadTab)} / ${formatShortcutDisplay(s.hardReloadTab)}`,
      '— (passed to IDE)'
    ],
    [
      'Find in Page',
      `${formatShortcutDisplay(s.findInPage)} / ${formatShortcutDisplay(s.ideFindInPage)}`,
      '— (passed to IDE)'
    ],
    [
      'Toggle Split View',
      `${formatShortcutDisplay(s.toggleSplitView)} / ${formatShortcutDisplay(s.ideToggleSplitView)}`,
      '— (passed to IDE)'
    ],
    [
      'Toggle IDE Passthrough Mode',
      formatShortcutDisplay(s.toggleAppMode),
      'Sidebar >_ IDE button'
    ],
    ['Jump to Favorite 1–9', '⌘ 1 … 9 / ⌘ ⌥ 1 … 9', '— (passed to IDE)'],
    [
      'Switch Space Prev / Next',
      `${formatShortcutDisplay(s.prevSpace)} / ${formatShortcutDisplay(s.nextSpace)}`,
      '— (passed to IDE)'
    ],
    ['Chrome Extensions Manager', formatShortcutDisplay(s.openExtensions), '— (passed to IDE)'],
    ['Toggle Chrome DevTools', formatShortcutDisplay(s.toggleDevTools), '— (passed to IDE)'],
    ['Copy Current URL', formatShortcutDisplay(s.copyCurrentUrl), '— (passed to IDE)'],
    [
      'Back / Forward',
      `${formatShortcutDisplay(s.goBack)} / ${formatShortcutDisplay(s.goForward)}`,
      '— (passed to IDE)'
    ],
    [
      'Zoom In / Out / Reset',
      `${formatShortcutDisplay(s.zoomIn)} / ${formatShortcutDisplay(s.zoomOut)} / ${formatShortcutDisplay(s.zoomReset)}`,
      '— (passed to IDE)'
    ],
    ['Settings', formatShortcutDisplay(s.openSettings), 'Menu / Gear icon']
  ];

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <div className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Keyboard className="w-4 h-4 text-amber-300" />
            <div>
              <h2 className="text-sm font-semibold text-white">Keyboard Shortcuts & IDE Mode</h2>
              <p className="text-[11px] text-white/50">
                In IDE Mode (<code>code-server</code>), all shortcuts except <code>⌘Q</code> (quit)
                pass directly to the IDE page. Click <code>&gt;_ IDE</code> or switch tabs to use
                Velvy shortcuts.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                void window.velvy.showOverlay({ type: 'settings', initialTab: 'shortcuts' })
              }
              className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[11px] text-white/80 hover:text-white"
            >
              Customize…
            </button>
            <button
              onClick={() => void window.velvy.hideOverlay()}
              className="p-1.5 rounded-lg hover:bg-white/10 text-white/55 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto velvy-scroll p-5">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-white/45">
                <th className="py-2 text-left font-medium">Action</th>
                <th className="py-2 text-left font-medium">Normal Mode</th>
                <th className="py-2 text-left font-medium text-amber-300/80">IDE Mode (code-server)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map(([action, normal, ide]) => (
                <tr key={action}>
                  <td className="py-2 text-white/85">{action}</td>
                  <td className="py-2 font-mono text-[11px] text-white/70">{normal}</td>
                  <td className="py-2 font-mono text-[11px] text-amber-200/90">{ide}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const FavoriteEditorModal: React.FC<{
  snapshot: BrowserSnapshot;
  state: FavoriteEditorState;
}> = ({ snapshot, state }) => {
  const space = snapshot.config.spaces.find((s) => s.id === state.spaceId);
  const existing = state.favoriteId
    ? space?.favorites.find((f) => f.id === state.favoriteId)
    : undefined;

  const [title, setTitle] = useState(existing?.title || state.initialTitle || '');
  const [url, setUrl] = useState(existing?.url || state.initialUrl || 'http://localhost:8080');
  const [customIcon, setCustomIcon] = useState(existing?.customIcon || '');
  const [appMode, setAppMode] = useState(existing?.appMode ?? false);
  const [keepAlive] = useState(existing?.keepAlive ?? true);
  const [preventAutoSleep, setPreventAutoSleep] = useState(existing?.preventAutoSleep ?? false);

  const onSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!url.trim()) return;
    void window.velvy
      .saveFavorite({
        spaceId: state.spaceId,
        id: existing?.id,
        title: title.trim() || url.trim(),
        url: url.trim(),
        customIcon: customIcon.trim() || undefined,
        appMode,
        keepAlive,
        preventAutoSleep
      })
      .then(() => window.velvy.hideOverlay());
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Star className="w-4 h-4 text-amber-300" />
            <h2 className="text-sm font-semibold text-white">
              {existing ? 'Edit Favorite App' : 'Add Favorite App'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void window.velvy.hideOverlay()}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/55 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          <div>
            <label className="block text-[11px] text-white/60 mb-1">App Name</label>
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="code-server, SFTPGo, Grafana…"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">URL</label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://code.internal or http://localhost:8080"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">
              Short Badge / Emoji (optional)
            </label>
            <input
              value={customIcon}
              onChange={(e) => setCustomIcon(e.target.value)}
              maxLength={12}
              placeholder="VS, SF, 🚀"
              className="w-32 px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <label className="flex items-center gap-2 text-white/80 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={appMode}
              onChange={(e) => setAppMode(e.target.checked)}
              className="accent-amber-500"
            />
            <span>
              <strong>IDE Shortcut Passthrough Mode</strong> (recommended for code-server)
            </span>
          </label>

          <label className="flex items-start gap-2 text-white/80 cursor-pointer">
            <input
              type="checkbox"
              checked={preventAutoSleep}
              onChange={(e) => setPreventAutoSleep(e.target.checked)}
              className="accent-indigo-500 mt-0.5"
            />
            <span>
              <span>Prevent Auto-Sleep (preserve WebSockets &amp; terminals)</span>
              {!snapshot.config.autoSleepFavorites && (
                <span className="block text-[10px] text-white/45 mt-0.5">
                  All Favorites currently prevent auto-sleep in Settings.
                </span>
              )}
            </span>
          </label>

          <div className="flex items-center justify-between pt-3">
            {existing ? (
              <button
                type="button"
                onClick={async () => {
                  await window.velvy.deleteFavorite(state.spaceId, existing.id);
                  void window.velvy.hideOverlay();
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void window.velvy.hideOverlay()}
                className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!url.trim()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-medium"
              >
                Save Favorite
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export const BookmarkEditorModal: React.FC<{
  snapshot: BrowserSnapshot;
  state: BookmarkEditorState;
}> = ({ snapshot, state }) => {
  const space = snapshot.config.spaces.find((s) => s.id === state.spaceId);
  const located = space ? findBookmarkNodeById(space.bookmarks, state.bookmarkId) : null;
  const existing = located && isBookmarkLeaf(located.node) ? located.node : undefined;
  const folderOptions = space ? collectBookmarkFolders(space.bookmarks) : [];

  const [title, setTitle] = useState(existing?.title || '');
  const [url, setUrl] = useState(existing?.url || '');
  const [folderId, setFolderId] = useState<string>(located?.parentId ?? '');

  useEffect(() => {
    if (!existing) {
      void window.velvy.hideOverlay();
    }
  }, [existing]);

  if (!existing) return null;

  const onSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!url.trim()) return;
    void window.velvy.updateBookmark(state.spaceId, existing.id, {
      title: title.trim() || url.trim(),
      url: url.trim(),
      parentId: folderId || null
    });
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-indigo-300" />
            <h2 className="text-sm font-semibold text-white">Edit Bookmark</h2>
          </div>
          <button
            type="button"
            onClick={() => void window.velvy.hideOverlay()}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/55 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          <div>
            <label className="block text-[11px] text-white/60 mb-1">Name</label>
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Bookmark name…"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">URL</label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://… or http://localhost:8080"
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white font-mono text-[11px] outline-none focus:border-indigo-400 select-text"
            />
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1">Folder</label>
            <select
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white text-xs outline-none focus:border-indigo-400"
            >
              <option value="">Top Level (No Folder)</option>
              {folderOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between pt-3">
            <button
              type="button"
              onClick={async () => {
                await window.velvy.deleteBookmark(state.spaceId, existing.id);
                void window.velvy.hideOverlay();
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void window.velvy.hideOverlay()}
                className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!url.trim()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-medium"
              >
                Save Bookmark
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export const SpaceEditorModal: React.FC<{
  snapshot: BrowserSnapshot;
  state: SpaceEditorState;
}> = ({ snapshot, state }) => {
  const existing = state.spaceId
    ? snapshot.config.spaces.find((s) => s.id === state.spaceId)
    : undefined;

  const [name, setName] = useState(existing?.name || '');
  const [icon, setIcon] = useState(existing?.icon || '⚡');
  const [accentColor, setAccentColor] = useState(existing?.accentColor || ACCENT_SWATCHES[0].hex);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!confirmDelete) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setConfirmDelete(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmDelete]);

  const onSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (existing) {
      void window.velvy
        .updateSpace({
          id: existing.id,
          name: name.trim() || existing.name,
          icon: icon.trim() || '⚡',
          accentColor,
          isolatedSession: true
        })
        .then(() => window.velvy.hideOverlay());
    } else {
      void window.velvy
        .createSpace({
          name: name.trim() || 'New Space',
          icon: icon.trim() || '⚡',
          accentColor,
          isolatedSession: true
        })
        .then(() => window.velvy.hideOverlay());
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-300" />
            <h2 className="text-sm font-semibold text-white">
              {existing ? 'Edit Space' : 'Create New Space'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void window.velvy.hideOverlay()}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/55 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <div className="flex gap-2">
            <div className="w-20">
              <label className="block text-[11px] text-white/60 mb-1">Icon</label>
              <input
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
                maxLength={12}
                className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-center text-base text-white outline-none focus:border-indigo-400 select-text"
              />
            </div>
            <div className="flex-1">
              <label className="block text-[11px] text-white/60 mb-1">Space Name</label>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Production, Staging, Admin…"
                className="w-full px-3 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-white outline-none focus:border-indigo-400 select-text"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-white/60 mb-1.5">Accent Theme</label>
            <div className="flex items-center gap-2">
              {ACCENT_SWATCHES.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  aria-label={`Accent color: ${swatch.name}`}
                  aria-pressed={accentColor === swatch.hex}
                  title={swatch.name}
                  onClick={() => setAccentColor(swatch.hex)}
                  style={{ backgroundColor: swatch.hex }}
                  className={`w-6 h-6 rounded-full transition-transform ${
                    accentColor === swatch.hex
                      ? 'ring-2 ring-white scale-110'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] px-3 py-2.5 text-[11px] text-white/65 leading-relaxed">
            <strong className="text-white/90">
              {existing?.id === 'space-work'
                ? 'Default Space · Persistent Isolated Session'
                : 'Persistent Isolated Session'}
            </strong>
            <div className="mt-0.5 text-white/50">
              Separate cookies, cache, storage, and Google/web logins for this Space — never shared
              with other Spaces.
            </div>
          </div>

          {confirmDelete && existing && (
            <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/30 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-rose-200">
                Delete <strong>{existing.name}</strong> and clear its isolated cookies, cache, tabs,
                favorites, and bookmarks?
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-white/80"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await window.velvy.deleteSpace(existing.id);
                    void window.velvy.hideOverlay();
                  }}
                  className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium"
                >
                  Confirm Delete
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-3">
            {existing && existing.id !== 'space-work' && snapshot.config.spaces.length > 1 ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Space
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void window.velvy.hideOverlay()}
                className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-white/80"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
              >
                {existing ? 'Save Space' : 'Create Space'}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
