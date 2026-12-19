import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowLeftRight,
  ArrowUpCircle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Columns2,
  Copy,
  CopyX,
  Download,
  Edit3,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  HelpCircle,
  KeyRound,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Puzzle,
  RotateCw,
  Search,
  Settings,
  Shield,
  ShieldOff,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
  X
} from 'lucide-react';
import type {
  BookmarkNode,
  BrowserSnapshot,
  FavoriteApp,
  PinnedItem,
  PinnedTabEntry,
  SpaceConfig,
  TabInfo
} from '@shared/types';
import {
  countBookmarks,
  countBookmarkNodes,
  filterBookmarkTree,
  findBookmarkNodeById,
  getBookmarkFolderCollapseSummary,
  isBookmarkFolder,
  isDescendantOfFolder,
  MAX_BOOKMARK_FOLDER_DEPTH
} from '@shared/bookmarks';
import { computePeekSidebarBounds, getWindowFrameInsets } from '@shared/layout';
import { getEffectiveSitePermissions, getPermissionsForHost } from '@shared/permissions';
import { formatShortcutDisplay, resolveShortcuts } from '@shared/shortcuts';
import {
  getDisplayHost,
  isInternalOrLocalHostname,
  normalizeBlockerHost,
  normalizeSiteHost
} from '@shared/url';
import { DownloadsDrawer } from '../shell/components/DownloadsDrawer';

const FaviconImg: React.FC<{ src?: string; fallback: React.ReactNode; className?: string }> = ({
  src,
  fallback,
  className = 'w-3.5 h-3.5 rounded-sm shrink-0 object-contain'
}) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setFailed(true)}
    />
  );
};

export interface SidebarProps {
  snapshot: BrowserSnapshot;
  mode: 'docked' | 'peek';
  peekShown?: boolean;
  activeDragMode?: 'sidebar' | 'split' | null;
  onStartResizeDrag?: (e: React.MouseEvent, mode: 'sidebar' | 'split') => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  snapshot,
  mode,
  peekShown = true,
  activeDragMode = null,
  onStartResizeDrag
}) => {
  const isPeek = mode === 'peek';
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [bookmarkFilter, setBookmarkFilter] = useState('');
  const [bookmarkTransferMsg, setBookmarkTransferMsg] = useState<string | null>(null);
  const [dragItem, setDragItem] = useState<{
    kind: 'favorite' | 'pinned' | 'today' | 'bookmark';
    id: string;
    parentId?: string | null;
    isFolder?: boolean;
  } | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragDropMode, setDragDropMode] = useState<'before' | 'into' | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{
    targetType: 'tab' | 'pinned' | 'bookmark';
    id: string;
    spaceId: string;
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameDoneRef = useRef(false);
  const renameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyUrlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const isPeekRef = useRef(isPeek);
  isPeekRef.current = isPeek;

  const shortcuts = useMemo(
    () => resolveShortcuts(snapshot.config.shortcuts),
    [snapshot.config.shortcuts]
  );

  const blockedNewTabHostSet = useMemo(
    () => new Set(snapshot.blockNewTabsHosts ?? []),
    [snapshot.blockNewTabsHosts]
  );

  const allowedNewTabHostSet = useMemo(
    () => new Set(snapshot.blockNewTabsAllowedHosts ?? []),
    [snapshot.blockNewTabsAllowedHosts]
  );

  const blockNewTabsGlobal = snapshot.config.blockNewTabsGlobal ?? false;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
      if (copyUrlTimerRef.current) clearTimeout(copyUrlTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const unsub = window.velvy.onStartInlineRename((payload) => {
      const snap = snapshotRef.current;
      // Only handle inline rename in the currently visible Sidebar instance (docked vs floating peek)
      const isVisibleInstance = isPeekRef.current
        ? Boolean(snap.sidebarPeeking)
        : !snap.config.sidebarCollapsed;
      if (!isVisibleInstance) return;

      let currentTitle = '';
      if (payload.targetType === 'tab') {
        const t = snap.tabs.find((x) => x.id === payload.id);
        currentTitle = t?.customTitle || t?.title || '';
      } else if (payload.targetType === 'bookmark') {
        const sp = snap.config.spaces.find((s) => s.id === payload.spaceId);
        const found = sp ? findBookmarkNodeById(sp.bookmarks, payload.id) : null;
        currentTitle = found?.node.title || '';
      } else {
        const sp = snap.config.spaces.find((s) => s.id === payload.spaceId);
        const rt = snap.tabs.find(
          (x) => x.spaceId === payload.spaceId && x.pinnedId === payload.id
        );
        let pinTitle = '';
        if (sp) {
          for (const item of sp.pinned) {
            if (item.type === 'tab' && item.id === payload.id) {
              pinTitle = item.customTitle || item.title;
            } else if (item.type === 'folder') {
              const child = item.children.find((c) => c.id === payload.id);
              if (child) pinTitle = child.customTitle || child.title;
            }
          }
        }
        currentTitle = rt?.customTitle || pinTitle || rt?.title || '';
      }
      renameDoneRef.current = false;
      setRenaming(payload);
      setRenameDraft(currentTitle);
      if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
      renameTimerRef.current = setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 20);
    });
    return unsub;
  }, []);

  const startInlineRename = (
    targetType: 'tab' | 'pinned' | 'bookmark',
    id: string,
    spaceId: string,
    initialTitle: string
  ): void => {
    renameDoneRef.current = false;
    setRenaming({ targetType, id, spaceId });
    setRenameDraft(initialTitle);
    if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
    renameTimerRef.current = setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 30);
  };

  const commitRename = (): void => {
    if (!renaming || renameDoneRef.current) return;
    renameDoneRef.current = true;
    const target = renaming;
    const nextName = renameDraft;
    setRenaming(null);
    if (target.targetType === 'tab') {
      void window.velvy.renameTab(target.id, nextName);
    } else if (target.targetType === 'bookmark') {
      void window.velvy.renameBookmark(target.spaceId, target.id, nextName);
    } else {
      void window.velvy.renamePinned(target.spaceId, target.id, nextName);
    }
  };

  const cancelRename = (): void => {
    renameDoneRef.current = true;
    setRenaming(null);
  };

  useEffect(() => {
    setBookmarkTransferMsg(null);
    setConfirmDeleteFolderId(null);
    if (renaming) {
      renameDoneRef.current = true;
      setRenaming(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.activeSpaceId, showBookmarks]);

  const isPrivateWindow = snapshot.isPrivateWindow;
  const activeSpace: SpaceConfig | undefined =
    snapshot.config.spaces.find((s) => s.id === snapshot.activeSpaceId) ||
    (isPrivateWindow
      ? {
          id: snapshot.activeSpaceId || 'space-private',
          name: 'Private',
          icon: '🕶️',
          accentColor: '#9333ea',
          partition: snapshot.activePartition,
          isolatedSession: true,
          favorites: [],
          pinned: [],
          bookmarks: []
        }
      : snapshot.config.spaces[0]);

  if (!activeSpace) {
    return null;
  }

  const spaceTabs = snapshot.tabs.filter((t) => t.spaceId === activeSpace.id);
  const leftTab = spaceTabs.find((t) => t.id === snapshot.activeTabId) || null;
  const rightTab = spaceTabs.find((t) => t.id === snapshot.splitRightTabId) || null;
  const focusedTab = snapshot.focusedPane === 'right' && rightTab ? rightTab : leftTab;

  const todayTabs = spaceTabs.filter((t) => t.kind === 'today');
  const accent = activeSpace.accentColor || '#6366f1';

  const findRuntimeTabForFavorite = (favId: string): TabInfo | undefined =>
    spaceTabs.find((t) => t.favoriteId === favId);

  const findRuntimeTabForPinned = (pinnedId: string): TabInfo | undefined =>
    spaceTabs.find((t) => t.pinnedId === pinnedId);

  const handleCopyUrl = (): void => {
    void window.velvy.copyCurrentUrl();
    setCopiedUrl(true);
    if (copyUrlTimerRef.current) clearTimeout(copyUrlTimerRef.current);
    copyUrlTimerRef.current = setTimeout(() => setCopiedUrl(false), 1200);
  };

  const renderFavoriteTile = (
    fav: FavoriteApp,
    idx: number,
    allowDrag = true
  ): React.ReactNode => {
    const rt = findRuntimeTabForFavorite(fav.id);
    const isActive = rt && (rt.id === snapshot.activeTabId || rt.id === snapshot.splitRightTabId);
    const isActiveLeft = Boolean(rt && leftTab && rightTab && rt.id === snapshot.activeTabId);
    const isActiveRight = Boolean(rt && leftTab && rightTab && rt.id === snapshot.splitRightTabId);
    const isSavedLeft = Boolean(rt && !rightTab && snapshot.savedSplitPair?.leftTabId === rt.id);
    const isSavedRight = Boolean(rt && !rightTab && snapshot.savedSplitPair?.rightTabId === rt.id);
    const isMounted = Boolean(rt && !rt.isSleeping);
    const isSleeping = Boolean(rt && rt.isSleeping);
    const isDragOver =
      allowDrag && dragItem?.kind === 'favorite' && dragOverId === fav.id && dragItem.id !== fav.id;
    const isAutoSleepProtected = Boolean(snapshot.config.autoSleepFavorites && fav.preventAutoSleep);

    return (
      <div
        key={fav.id}
        draggable={allowDrag}
        onDragStart={(e) => {
          if (!allowDrag) return;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', fav.id);
          setDragItem({ kind: 'favorite', id: fav.id });
        }}
        onDragOver={(e) => {
          if (!allowDrag || dragItem?.kind !== 'favorite' || dragItem.id === fav.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDragOverId(fav.id);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          if (dragOverId === fav.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          if (!allowDrag || dragItem?.kind !== 'favorite' || dragItem.id === fav.id) return;
          e.preventDefault();
          void window.velvy.reorderFavorites(activeSpace.id, dragItem.id, fav.id);
          setDragItem(null);
          setDragOverId(null);
        }}
        onDragEnd={() => {
          setDragItem(null);
          setDragOverId(null);
        }}
        onClick={(e) => void window.velvy.openFavorite(activeSpace.id, fav.id, e.altKey)}
        onContextMenu={(e) => {
          e.preventDefault();
          void window.velvy.showTabContextMenu({
            kind: 'favorite',
            spaceId: activeSpace.id,
            favoriteId: fav.id,
            tabId: rt?.id
          });
        }}
        title={`${fav.title} (${fav.url})${isSleeping ? ' [Sleeping]' : ''}${isAutoSleepProtected ? ' [Prevent Auto-Sleep]' : ''}\nClick to open • Option+Click for Split View • Drag to reorder • Right-click for options`}
        className={`group relative flex flex-col items-center justify-center p-2 rounded-xl border transition-all cursor-pointer select-none ${
          isDragOver
            ? 'ring-2 ring-indigo-400 border-indigo-400/70 bg-indigo-500/15'
            : isActive
              ? 'bg-white/[0.11] border-white/20 shadow-sm'
              : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.06] hover:border-white/12'
        }`}
      >
        {/* Status dot, loading stop button, sleeping moon icon, or clickable audio mute indicator */}
        {rt?.isLoading ? (
          <button
            type="button"
            draggable={false}
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.stopTab(rt.id);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            title="Stop loading"
            aria-label="Stop loading favorite"
            className="group/stop absolute top-1 left-1 p-0.5 rounded bg-[var(--velvy-pill-bg)] hover:bg-[var(--velvy-surface-hover)] transition-colors"
          >
            <RotateCw className="w-2.5 h-2.5 text-indigo-300 animate-spin group-hover/stop:hidden group-focus-visible/stop:hidden" />
            <X className="w-2.5 h-2.5 text-white hidden group-hover/stop:block group-focus-visible/stop:block" />
          </button>
        ) : rt && (rt.isAudible || rt.isMuted) ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.toggleMuteTab(rt.id);
            }}
            title={rt.isMuted ? 'Unmute tab' : 'Mute tab'}
            className={`absolute top-1 left-1 p-0.5 rounded bg-[var(--velvy-pill-bg)] transition-colors ${
              rt.isMuted ? 'text-rose-300 hover:text-rose-200' : 'text-emerald-300 hover:text-white'
            }`}
          >
            {rt.isMuted ? <VolumeX className="w-2.5 h-2.5" /> : <Volume2 className="w-2.5 h-2.5" />}
          </button>
        ) : isSleeping ? (
          <span
            title="Sleeping — click to wake"
            className="absolute top-1 left-1 text-white/35"
          >
            <Moon className="w-2.5 h-2.5" />
          </span>
        ) : (
          isMounted && (
            <span
              className={`absolute top-1.5 left-1.5 w-1.5 h-1.5 rounded-full ${
                isActive ? 'bg-emerald-400' : ''
              }`}
              style={isActive ? undefined : { backgroundColor: accent }}
            />
          )
        )}

        {/* Split View pair badge (hidden on hover while quick action buttons appear) */}
        {(isActiveLeft || isActiveRight || isSavedLeft || isSavedRight) && (
          <span
            title={
              isActiveLeft || isActiveRight
                ? `Split View (${isActiveLeft ? 'Left' : 'Right'} pane)`
                : `Paired in Split View (${isSavedLeft ? 'Left' : 'Right'} pane) — click to restore`
            }
            className={`absolute top-1 right-1 group-hover:hidden text-[8px] leading-none px-1 py-0.5 rounded ${
              isActiveLeft || isActiveRight
                ? (isActiveLeft && snapshot.focusedPane === 'left') ||
                  (isActiveRight && snapshot.focusedPane === 'right')
                  ? 'bg-indigo-500/40 text-indigo-100 font-semibold'
                  : 'bg-indigo-500/20 text-indigo-200/80'
                : 'bg-white/[0.08] text-white/45'
            }`}
          >
            {isActiveLeft || isSavedLeft ? 'L' : 'R'}
          </span>
        )}

        {/* Quick hover edit / split buttons */}
        <div className="absolute top-1 right-1 hidden group-hover:flex items-center gap-0.5 bg-[var(--velvy-pill-bg)] rounded-md p-0.5">
          <button
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.openFavorite(activeSpace.id, fav.id, true);
            }}
            title="Open in Split View"
            className="p-0.5 text-white/70 hover:text-white"
          >
            <Columns2 className="w-2.5 h-2.5" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.showOverlay({
                type: 'favorite-editor',
                spaceId: activeSpace.id,
                favoriteId: fav.id
              });
            }}
            title="Edit Favorite"
            className="p-0.5 text-white/70 hover:text-white"
          >
            <Edit3 className="w-2.5 h-2.5" />
          </button>
        </div>

        {/* Icon */}
        <div
          className={`w-7 h-7 rounded-lg flex items-center justify-center overflow-hidden bg-white/8 text-[11px] font-semibold text-white/90 ${
            isSleeping ? 'opacity-65' : ''
          }`}
        >
          <FaviconImg
            src={rt?.favicon || fav.iconUrl}
            className="w-4 h-4 object-contain"
            fallback={<span>{fav.customIcon || fav.title.slice(0, 2).toUpperCase()}</span>}
          />
        </div>

        <span
          className={`mt-1 text-[10px] text-white/80 truncate max-w-full leading-tight ${
            isSleeping ? 'opacity-65 italic' : ''
          }`}
        >
          {fav.title}
        </span>

        {fav.appMode && (
          <span className="text-[8px] text-amber-300/80 tracking-wide uppercase">IDE</span>
        )}
        {!fav.appMode && idx < 9 && (
          <span className="text-[8px] text-white/30">⌘{idx + 1}</span>
        )}
      </div>
    );
  };

  const renderPinnedItem = (item: PinnedItem, depth = 0, allowDrag = true): React.ReactNode => {
    const canDragTopLevel = depth === 0 && allowDrag;
    const isDragOver =
      canDragTopLevel && dragItem?.kind === 'pinned' && dragOverId === item.id && dragItem.id !== item.id;

    if (item.type === 'folder') {
      return (
        <div
          key={item.id}
          onDragOver={(e) => {
            if (!canDragTopLevel || dragItem?.kind !== 'pinned' || dragItem.id === item.id) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDragOverId(item.id);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            if (dragOverId === item.id) setDragOverId(null);
          }}
          onDrop={(e) => {
            if (!canDragTopLevel || dragItem?.kind !== 'pinned' || dragItem.id === item.id) return;
            e.preventDefault();
            void window.velvy.reorderPinnedItems(activeSpace.id, dragItem.id, item.id);
            setDragItem(null);
            setDragOverId(null);
          }}
          className={`mb-0.5 ${isDragOver ? 'border-t-2 border-indigo-400' : ''}`}
        >
          <div
            draggable={canDragTopLevel}
            onDragStart={(e) => {
              if (!canDragTopLevel) return;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', item.id);
              setDragItem({ kind: 'pinned', id: item.id });
            }}
            onDragEnd={() => {
              setDragItem(null);
              setDragOverId(null);
            }}
            className="group flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-white/[0.06] text-xs text-white/75 cursor-pointer"
          >
            <button
              onClick={() => void window.velvy.togglePinnedFolder(activeSpace.id, item.id)}
              className="flex items-center gap-1.5 flex-1 truncate text-left"
            >
              {item.collapsed ? (
                <ChevronRight className="w-3.5 h-3.5 text-white/45" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-white/45" />
              )}
              <span className="truncate font-medium">{item.title}</span>
            </button>
            <button
              onClick={() => void window.velvy.deletePinned(activeSpace.id, item.id)}
              title="Delete folder"
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-white/10 text-white/45 hover:text-rose-400"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          {!item.collapsed && (
            <div className="pl-3 border-l border-white/10 ml-3 mt-0.5">
              {item.children.map((child) => renderPinnedItem(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const rt = findRuntimeTabForPinned(item.id);
    const isActive = rt && (rt.id === snapshot.activeTabId || rt.id === snapshot.splitRightTabId);
    const isActiveLeft = Boolean(rt && leftTab && rightTab && rt.id === snapshot.activeTabId);
    const isActiveRight = Boolean(rt && leftTab && rightTab && rt.id === snapshot.splitRightTabId);
    const isSavedLeft = Boolean(rt && !rightTab && snapshot.savedSplitPair?.leftTabId === rt.id);
    const isSavedRight = Boolean(rt && !rightTab && snapshot.savedSplitPair?.rightTabId === rt.id);
    const isMounted = Boolean(rt && !rt.isSleeping);
    const isRenaming = renaming?.targetType === 'pinned' && renaming.id === item.id;
    const displayTitle = rt?.customTitle || item.customTitle || rt?.title || item.title;

    return (
      <div
        key={item.id}
        draggable={canDragTopLevel && !isRenaming}
        onDragStart={(e) => {
          if (!canDragTopLevel || isRenaming) return;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.id);
          setDragItem({ kind: 'pinned', id: item.id });
        }}
        onDragOver={(e) => {
          if (!canDragTopLevel || dragItem?.kind !== 'pinned' || dragItem.id === item.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDragOverId(item.id);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          if (dragOverId === item.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          if (!canDragTopLevel || dragItem?.kind !== 'pinned' || dragItem.id === item.id) return;
          e.preventDefault();
          void window.velvy.reorderPinnedItems(activeSpace.id, dragItem.id, item.id);
          setDragItem(null);
          setDragOverId(null);
        }}
        onDragEnd={() => {
          setDragItem(null);
          setDragOverId(null);
        }}
        onClick={(e) => {
          if (isRenaming) return;
          void window.velvy.openPinned(activeSpace.id, item.id, e.altKey);
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && !isRenaming && rt) {
            e.preventDefault();
            void window.velvy.closeTab(rt.id);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          void window.velvy.showTabContextMenu({
            kind: 'pinned',
            spaceId: activeSpace.id,
            pinnedId: item.id,
            tabId: rt?.id
          });
        }}
        title={
          snapshot.config.autoSleepPinned && item.preventAutoSleep
            ? `${displayTitle} (${rt?.url || item.url}) [Prevent Auto-Sleep]`
            : undefined
        }
        className={`group flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
          isDragOver ? 'border-t-2 border-indigo-400 ' : ''
        }${
          isActive
            ? 'bg-white/[0.1] text-white font-medium'
            : 'text-white/65 hover:bg-white/[0.055] hover:text-white'
        }`}
      >
        {rt?.isLoading ? (
          <button
            type="button"
            draggable={false}
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.stopTab(rt.id);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            title="Stop loading"
            aria-label="Stop loading pinned tab"
            className="group/stop -m-0.5 p-0.5 rounded hover:bg-white/15 shrink-0 flex items-center justify-center transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5 text-indigo-300 animate-spin group-hover/stop:hidden group-focus-visible/stop:hidden" />
            <X className="w-3.5 h-3.5 text-white hidden group-hover/stop:block group-focus-visible/stop:block" />
          </button>
        ) : rt?.isSleeping ? (
          <Moon className="w-3.5 h-3.5 text-white/35 shrink-0" />
        ) : (
          <FaviconImg
            src={rt?.favicon || item.iconUrl}
            fallback={<Pin className="w-3.5 h-3.5 text-white/40 shrink-0" />}
          />
        )}

        {isRenaming ? (
          <input
            ref={renameInputRef}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelRename();
              }
            }}
            placeholder="Custom name (empty = auto)"
            className="flex-1 min-w-0 bg-[var(--velvy-input)] text-white text-xs px-1.5 py-0.5 rounded border border-indigo-400/70 outline-none select-text"
          />
        ) : (
          <span className={`truncate flex-1 ${rt?.isSleeping ? 'opacity-60 italic' : ''}`}>
            {displayTitle}
          </span>
        )}

        {!isRenaming && rt && (rt.isAudible || rt.isMuted) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.toggleMuteTab(rt.id);
            }}
            title={rt.isMuted ? 'Unmute tab' : 'Mute tab'}
            className={`p-0.5 rounded hover:bg-white/15 shrink-0 ${
              rt.isMuted ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {rt.isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          </button>
        )}

        {!isRenaming &&
          (() => {
            const siteHost = normalizeBlockerHost(rt?.url || item.url);
            if (!siteHost) return null;
            const blockedPopups = rt?.blockedPopupsCount ?? 0;
            const isBlocked = blockNewTabsGlobal
              ? !allowedNewTabHostSet.has(siteHost)
              : blockedNewTabHostSet.has(siteHost);
            // In global mode, keep sidebar rows clean unless popups were actually blocked on this tab
            if (!isBlocked || (blockNewTabsGlobal && blockedPopups === 0)) return null;
            return (
              <span
                title={
                  blockedPopups > 0
                    ? `Preventing automatic new tabs on ${siteHost} (${blockedPopups} blocked)`
                    : `Preventing automatic new tabs on ${siteHost}`
                }
                className="inline-flex items-center gap-0.5 text-amber-300/90 shrink-0 group-hover:hidden"
              >
                <CopyX className="w-3 h-3" />
                {blockedPopups > 0 && (
                  <span className="text-[9px] font-mono leading-none">
                    {blockedPopups > 99 ? '99+' : blockedPopups}
                  </span>
                )}
              </span>
            );
          })()}

        {!isRenaming && (isActiveLeft || isActiveRight || isSavedLeft || isSavedRight) && (
          <span
            title={
              isActiveLeft || isActiveRight
                ? `Split View (${isActiveLeft ? 'Left' : 'Right'} pane)`
                : `Paired in Split View (${isSavedLeft ? 'Left' : 'Right'} pane) — click to restore`
            }
            className={`text-[9px] px-1 rounded shrink-0 ${
              isActiveLeft || isActiveRight
                ? (isActiveLeft && snapshot.focusedPane === 'left') ||
                  (isActiveRight && snapshot.focusedPane === 'right')
                  ? 'bg-indigo-500/35 text-indigo-100 font-semibold'
                  : 'bg-indigo-500/20 text-indigo-200/80'
                : 'bg-white/[0.08] text-white/45'
            }`}
          >
            {isActiveLeft || isSavedLeft ? 'L' : 'R'}
          </span>
        )}

        {!isRenaming && isMounted && (
          <span
            data-velvy-pinned-dot={isActive ? 'active' : 'open'}
            title={isActive ? 'Active pinned tab' : 'Open pinned tab'}
            className={`w-1.5 h-1.5 rounded-full shrink-0 group-hover:hidden ${
              isActive ? 'bg-emerald-400' : ''
            }`}
            style={isActive ? undefined : { backgroundColor: accent }}
          />
        )}

        {!isRenaming && rt && (
          <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            {rt.url !== item.url && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void window.velvy.resetPinnedTab(rt.id);
                }}
                title="Reset to pinned URL"
                className="p-0.5 rounded hover:bg-white/15 text-white/60 hover:text-white"
              >
                <RotateCw className="w-3 h-3" />
              </button>
            )}
            {!rt.isSleeping && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void window.velvy.sleepTab(rt.id);
                }}
                title="Sleep tab to free RAM"
                aria-label="Sleep pinned tab"
                className="p-0.5 rounded hover:bg-white/15 text-white/55 hover:text-amber-300"
              >
                <Moon className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void window.velvy.closeTab(rt.id);
              }}
              title="Close Tab"
              aria-label="Close pinned tab"
              className="p-0.5 rounded hover:bg-white/15 text-white/55 hover:text-rose-400"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderTodayTab = (tab: TabInfo): React.ReactNode => {
    const isLeft = tab.id === snapshot.activeTabId;
    const isRight = tab.id === snapshot.splitRightTabId;
    const isActive = isLeft || isRight;
    const isActiveSplitLeft = Boolean(leftTab && rightTab && isLeft);
    const isSavedSplitLeft = Boolean(!rightTab && snapshot.savedSplitPair?.leftTabId === tab.id);
    const isSavedSplitRight = Boolean(!rightTab && snapshot.savedSplitPair?.rightTabId === tab.id);
    const isRenaming = renaming?.targetType === 'tab' && renaming.id === tab.id;
    const displayTitle = tab.customTitle || tab.title || getDisplayHost(tab.url);
    const isDragOver = dragItem?.kind === 'today' && dragOverId === tab.id && dragItem.id !== tab.id;

    return (
      <div
        key={tab.id}
        draggable={!isRenaming}
        onDragStart={(e) => {
          if (isRenaming) return;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', tab.id);
          setDragItem({ kind: 'today', id: tab.id });
        }}
        onDragOver={(e) => {
          if (dragItem?.kind !== 'today' || dragItem.id === tab.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDragOverId(tab.id);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          if (dragOverId === tab.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          if (dragItem?.kind !== 'today' || dragItem.id === tab.id) return;
          e.preventDefault();
          void window.velvy.reorderTodayTabs(tab.spaceId, dragItem.id, tab.id);
          setDragItem(null);
          setDragOverId(null);
        }}
        onDragEnd={() => {
          setDragItem(null);
          setDragOverId(null);
        }}
        onClick={(e) => {
          if (isRenaming) return;
          if (e.altKey) {
            void window.velvy.openSplitView(tab.id);
          } else {
            void window.velvy.activateTab(tab.id);
          }
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && !isRenaming) {
            e.preventDefault();
            void window.velvy.closeTab(tab.id);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          void window.velvy.showTabContextMenu({
            kind: 'today',
            spaceId: tab.spaceId,
            tabId: tab.id
          });
        }}
        className={`group flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
          isDragOver ? 'border-t-2 border-indigo-400 ' : ''
        }${
          isActive
            ? 'bg-white/[0.1] text-white font-medium'
            : 'text-white/60 hover:bg-white/[0.055] hover:text-white'
        }`}
      >
        {tab.isLoading ? (
          <button
            type="button"
            draggable={false}
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.stopTab(tab.id);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            title="Stop loading"
            aria-label="Stop loading tab"
            className="group/stop -m-0.5 p-0.5 rounded hover:bg-white/15 shrink-0 flex items-center justify-center transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5 text-indigo-300 animate-spin group-hover/stop:hidden group-focus-visible/stop:hidden" />
            <X className="w-3.5 h-3.5 text-white hidden group-hover/stop:block group-focus-visible/stop:block" />
          </button>
        ) : tab.isSleeping ? (
          <Moon className="w-3.5 h-3.5 text-white/35 shrink-0" />
        ) : (
          <FaviconImg
            src={tab.favicon}
            fallback={<Globe className="w-3.5 h-3.5 text-white/40 shrink-0" />}
          />
        )}

        {isRenaming ? (
          <input
            ref={renameInputRef}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelRename();
              }
            }}
            placeholder="Custom name (empty = auto)"
            className="flex-1 min-w-0 bg-[var(--velvy-input)] text-white text-xs px-1.5 py-0.5 rounded border border-indigo-400/70 outline-none select-text"
          />
        ) : (
          <span className={`truncate flex-1 ${tab.isSleeping ? 'opacity-55 italic' : ''}`}>
            {displayTitle}
          </span>
        )}

        {!isRenaming && (tab.isAudible || tab.isMuted) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void window.velvy.toggleMuteTab(tab.id);
            }}
            title={tab.isMuted ? 'Unmute tab' : 'Mute tab'}
            className={`p-0.5 rounded hover:bg-white/15 shrink-0 ${
              tab.isMuted ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {tab.isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          </button>
        )}

        {!isRenaming &&
          (() => {
            const siteHost = normalizeBlockerHost(tab.url);
            if (!siteHost) return null;
            const blockedPopups = tab.blockedPopupsCount ?? 0;
            const isBlocked = blockNewTabsGlobal
              ? !allowedNewTabHostSet.has(siteHost)
              : blockedNewTabHostSet.has(siteHost);
            if (!isBlocked || (blockNewTabsGlobal && blockedPopups === 0)) return null;
            return (
              <span
                title={
                  blockedPopups > 0
                    ? `Preventing automatic new tabs on ${siteHost} (${blockedPopups} blocked)`
                    : `Preventing automatic new tabs on ${siteHost}`
                }
                className="inline-flex items-center gap-0.5 text-amber-300/90 shrink-0 group-hover:hidden"
              >
                <CopyX className="w-3 h-3" />
                {blockedPopups > 0 && (
                  <span className="text-[9px] font-mono leading-none">
                    {blockedPopups > 99 ? '99+' : blockedPopups}
                  </span>
                )}
              </span>
            );
          })()}

        {!isRenaming && tab.appMode && (
          <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-300 shrink-0">
            IDE
          </span>
        )}
        {!isRenaming && (isActiveSplitLeft || isRight || isSavedSplitLeft || isSavedSplitRight) && (
          <span
            title={
              isActiveSplitLeft || isRight
                ? `Split View (${isActiveSplitLeft ? 'Left' : 'Right'} pane)`
                : `Paired in Split View (${isSavedSplitLeft ? 'Left' : 'Right'} pane) — click to restore`
            }
            className={`text-[9px] px-1 rounded shrink-0 ${
              isActiveSplitLeft || isRight
                ? (isActiveSplitLeft && snapshot.focusedPane === 'left') ||
                  (isRight && snapshot.focusedPane === 'right')
                  ? 'bg-indigo-500/35 text-indigo-100 font-semibold'
                  : 'bg-indigo-500/20 text-indigo-200/80'
                : 'bg-white/[0.08] text-white/45'
            }`}
          >
            {isActiveSplitLeft || isSavedSplitLeft ? 'L' : 'R'}
          </span>
        )}

        {!isRenaming && (
          <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            {!tab.isSleeping && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  void window.velvy.sleepTab(tab.id);
                }}
                title="Sleep tab to free RAM"
                className="p-0.5 rounded hover:bg-white/15 text-white/55 hover:text-amber-300"
              >
                <Moon className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                void window.velvy.closeTab(tab.id);
              }}
              title="Close Tab"
              className="p-0.5 rounded hover:bg-white/15 text-white/55 hover:text-rose-400"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const isLight = snapshot.resolvedTheme === 'light';
  const windowBezel = snapshot.config.windowBezel ?? true;
  const frameInsets = getWindowFrameInsets(
    windowBezel,
    snapshot.windowOuterCornerRadius,
    snapshot.config.windowBezelWidth
  );
  // Docked sidebar stays collapsed during floating Hover-to-Peek so the webpage never resizes
  const dockedCollapsed = snapshot.config.sidebarCollapsed;
  const peekBounds = isPeek
    ? computePeekSidebarBounds(
        window.innerWidth,
        window.innerHeight,
        snapshot.sidebarWidth,
        frameInsets
      )
    : null;

  const asideInner = (
    <>
      {/* Top Window Drag Strip + Traffic Light Clearance + Nav Controls */}
      <div
        style={
          peekBounds
            ? {
                height: `${Math.max(36, 42 - peekBounds.cardTop)}px`,
                paddingLeft: `${Math.max(66, 76 - peekBounds.cardLeft)}px`
              }
            : undefined
        }
        className={`app-drag flex items-center justify-between pr-2.5 shrink-0 ${
          peekBounds ? '' : 'h-[42px] pl-[76px]'
        }`}
      >
        <div className="app-no-drag flex items-center gap-0.5">
          <button
            onClick={() => void window.velvy.toggleSidebar()}
            title={
              isPeek
                ? `Pin Sidebar (${formatShortcutDisplay(shortcuts.toggleSidebar)})`
                : `Collapse Sidebar (${formatShortcutDisplay(shortcuts.toggleSidebar)})`
            }
            aria-label={isPeek ? 'Pin Sidebar' : 'Collapse Sidebar'}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/65 hover:text-white transition-colors"
          >
            {isPeek ? (
              <PanelLeftOpen className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

                <div className="app-no-drag flex items-center gap-0.5">
                  <button
                    onClick={() => void window.velvy.goBack()}
                    disabled={!focusedTab?.canGoBack}
                    title="Back (⌘[)"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-white/65 hover:text-white disabled:opacity-25"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void window.velvy.goForward()}
                    disabled={!focusedTab?.canGoForward}
                    title="Forward (⌘])"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-white/65 hover:text-white disabled:opacity-25"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={(e) => {
                      if (focusedTab?.isLoading) {
                        void window.velvy.stopTab(focusedTab.id);
                      } else {
                        void window.velvy.reloadTab(undefined, e.shiftKey);
                      }
                    }}
                    title={
                      focusedTab?.isLoading
                        ? 'Stop loading'
                        : 'Reload (⌘R • Shift+Click Hard Reload)'
                    }
                    aria-label={focusedTab?.isLoading ? 'Stop loading' : 'Reload'}
                    className="group p-1.5 rounded-lg hover:bg-white/10 text-white/65 hover:text-white transition-colors"
                  >
                    {focusedTab?.isLoading ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin text-indigo-300 group-hover:hidden group-focus-visible:hidden" />
                        <X className="w-3.5 h-3.5 hidden group-hover:block group-focus-visible:block" />
                      </>
                    ) : (
                      <RotateCw className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Arc-Style Address / URL Pill */}
              <div className="px-2.5 pb-2 shrink-0">
                <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.075] border border-white/[0.07] px-2 py-1.5 transition-colors">
                  {focusedTab &&
                    (focusedTab.url.startsWith('http://') ||
                      focusedTab.url.startsWith('https://')) &&
                    (() => {
                      const siteHost = normalizeSiteHost(focusedTab.url);
                      if (!siteHost) return null;
                      const effectivePerms = getEffectiveSitePermissions(snapshot);
                      const hostPerms = getPermissionsForHost(effectivePerms, siteHost);
                      const allowedCount = hostPerms.filter((r) => r.decision === 'allow').length;
                      const deniedCount = hostPerms.filter((r) => r.decision === 'deny').length;
                      const isHttps = focusedTab.url.startsWith('https://');
                      const isLocal = isInternalOrLocalHostname(
                        normalizeBlockerHost(focusedTab.url) || ''
                      );
                      const isSiteInfoOpen =
                        snapshot.overlay?.type === 'site-info' &&
                        snapshot.overlay.host === siteHost;
                      const permSummary =
                        hostPerms.length > 0
                          ? ` • ${allowedCount} allowed, ${deniedCount} denied`
                          : '';
                      return (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSiteInfoOpen) {
                              void window.velvy.hideOverlay();
                              return;
                            }
                            const rect = e.currentTarget.getBoundingClientRect();
                            void window.velvy.showOverlay({
                              type: 'site-info',
                              host: siteHost,
                              url: focusedTab.url,
                              tabId: focusedTab.id,
                              anchorX: Math.max(10, Math.round(rect.left - 8)),
                              anchorY: Math.round(rect.bottom + 8)
                            });
                          }}
                          title={`View site information & permissions (${isHttps ? 'Secure' : isLocal ? 'Local' : 'Not secure'}${permSummary})`}
                          aria-label={`Site information and settings for ${siteHost}`}
                          className={`relative w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                            isSiteInfoOpen
                              ? 'bg-indigo-500/25 text-indigo-200'
                              : !isHttps && !isLocal
                                ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300'
                                : 'bg-white/[0.09] hover:bg-white/[0.17] text-white/75 hover:text-white'
                          }`}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          {hostPerms.length > 0 && (
                            <span
                              className={`absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ${
                                deniedCount > 0 ? 'bg-rose-400' : 'bg-emerald-400'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })()}

                  <button
                    onClick={() =>
                      void window.velvy.showOverlay({
                        type: 'command-bar',
                        initialQuery: focusedTab?.url || '',
                        target: 'current-tab'
                      })
                    }
                    className="flex items-center gap-1.5 flex-1 min-w-0 text-left text-xs text-white/80 pl-0.5"
                    title={focusedTab?.url || 'Open URL (⌘L)'}
                  >
                    {(!focusedTab ||
                      (!focusedTab.url.startsWith('http://') &&
                        !focusedTab.url.startsWith('https://'))) && (
                      <Globe className="w-3 h-3 text-white/40 shrink-0" />
                    )}
                    <span className="truncate">
                      {focusedTab ? getDisplayHost(focusedTab.url) : 'Search or enter URL…'}
                    </span>
                  </button>

                  {focusedTab &&
                    (focusedTab.url.startsWith('http://') ||
                      focusedTab.url.startsWith('https://')) &&
                    (() => {
                      const hostname = normalizeBlockerHost(focusedTab.url);
                      if (!hostname || isInternalOrLocalHostname(hostname)) return null;
                      const adBlocker = snapshot.config.adBlocker;
                      const pausedOnHost = adBlocker.disabledHosts.includes(hostname);
                      const blocked = focusedTab.blockedCount ?? 0;
                      const isOff = !adBlocker.enabled || pausedOnHost;
                      return (
                        <button
                          onClick={() => void window.velvy.showAdBlockerMenu()}
                          title={
                            !adBlocker.enabled
                              ? 'Built-in Ad Blocker is Off (Extension Mode) — Click to manage'
                              : pausedOnHost
                                ? `Ad Blocker paused on ${hostname} — Click to resume`
                                : `Ad & Tracker Blocker active on ${hostname} (${blocked} blocked) — Click to toggle`
                          }
                          className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md hover:bg-white/15 shrink-0 transition-colors ${
                            !adBlocker.enabled
                              ? 'text-white/30 hover:text-white/70'
                              : pausedOnHost
                                ? 'text-amber-300/80 hover:text-amber-200'
                                : blocked > 0
                                  ? 'text-emerald-300 hover:text-emerald-200'
                                  : 'text-white/50 hover:text-white'
                          }`}
                        >
                          {isOff ? (
                            <ShieldOff className="w-3 h-3" />
                          ) : (
                            <Shield className="w-3 h-3" />
                          )}
                          {!isOff && blocked > 0 && (
                            <span className="text-[9px] font-mono leading-none">
                              {blocked > 99 ? '99+' : blocked}
                            </span>
                          )}
                        </button>
                      );
                    })()}

                  {focusedTab &&
                    (focusedTab.url.startsWith('http://') ||
                      focusedTab.url.startsWith('https://')) &&
                    (() => {
                      const siteHost = normalizeBlockerHost(focusedTab.url);
                      if (!siteHost) return null;
                      const isBlocked = blockNewTabsGlobal
                        ? !allowedNewTabHostSet.has(siteHost)
                        : blockedNewTabHostSet.has(siteHost);
                      // Show URL bar indicator whenever blocking is active on this host OR global blocking is on (so exceptions are toggleable in 1 click)
                      if (!isBlocked && !blockNewTabsGlobal) return null;
                      const blockedPopups = focusedTab.blockedPopupsCount ?? 0;
                      return (
                        <button
                          type="button"
                          onClick={() => void window.velvy.showBlockNewTabsMenu()}
                          title={
                            !isBlocked
                              ? `Auto new tabs allowed on ${siteHost} (exception to All Sites block) — Click to block again`
                              : blockedPopups > 0
                                ? `Auto new tabs blocked on ${siteHost} (${blockedPopups} blocked) — Click to manage (⌘+Click still opens new tabs)`
                                : blockNewTabsGlobal
                                  ? `Auto new tabs blocked on all sites — Click to manage ${siteHost}`
                                  : `Auto new tabs blocked on ${siteHost} — Click to manage (⌘+Click still opens new tabs)`
                          }
                          aria-label={
                            isBlocked
                              ? `Auto new tabs blocked on ${siteHost}`
                              : `Auto new tabs allowed on ${siteHost}`
                          }
                          className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md hover:bg-white/15 shrink-0 transition-colors ${
                            !isBlocked
                              ? 'text-white/30 hover:text-white/70'
                              : blockedPopups > 0 || !blockNewTabsGlobal
                                ? 'text-amber-300 hover:text-amber-200'
                                : 'text-white/50 hover:text-white'
                          }`}
                        >
                          <CopyX className="w-3 h-3" />
                          {isBlocked && blockedPopups > 0 && (
                            <span className="text-[9px] font-mono leading-none">
                              {blockedPopups > 99 ? '99+' : blockedPopups}
                            </span>
                          )}
                        </button>
                      );
                    })()}

                  {focusedTab &&
                    (focusedTab.url.startsWith('http://') ||
                      focusedTab.url.startsWith('https://')) &&
                    (() => {
                      const host = getDisplayHost(focusedTab.url).toLowerCase();
                      const matchCount = snapshot.savedPasswords.filter(
                        (p) => p.host === host
                      ).length;
                      if (matchCount === 0 && !focusedTab.hasPasswordForm) return null;
                      return (
                        <button
                          onClick={() => void window.velvy.showPasswordMenu()}
                          title={
                            matchCount > 0
                              ? `${matchCount} saved ${matchCount === 1 ? 'login' : 'logins'} for ${host} (⌘⇧\\ to autofill)`
                              : snapshot.passwordVaultLocked
                                ? `Unlock password vault & autofill for ${host} (⌘⇧\\)`
                                : `Save login for ${host}`
                          }
                          className={`p-1 rounded-md hover:bg-white/15 shrink-0 transition-colors ${
                            matchCount > 0
                              ? 'text-emerald-300 hover:text-emerald-200'
                              : 'text-white/50 hover:text-white'
                          }`}
                        >
                          <KeyRound className="w-3 h-3" />
                        </button>
                      );
                    })()}

                  {focusedTab && (
                    <button
                      onClick={handleCopyUrl}
                      title="Copy URL (⌘⇧C)"
                      className="p-1 rounded-md hover:bg-white/15 text-white/50 hover:text-white shrink-0"
                    >
                      {copiedUrl ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  )}
                </div>

                {/* Active Tab Status Bar: IDE Mode toggle + Split View + DevTools + Extensions Strip */}
                <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5">
                  <div className="flex items-center gap-1 min-w-0">
                    {focusedTab && (
                      <button
                        onClick={() => void window.velvy.toggleAppMode(focusedTab.id)}
                        title={
                          focusedTab.appMode
                            ? 'IDE Shortcut Passthrough ON: All shortcuts (except ⌘Q to quit) are sent directly to this page. Click to disable.'
                            : 'Normal Browser Shortcuts. Click to enable IDE Shortcut Passthrough (all shortcuts except ⌘Q go to page).'
                        }
                        className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border transition-colors shrink-0 ${
                          focusedTab.appMode
                            ? 'bg-amber-500/20 border-amber-400/35 text-amber-200'
                            : 'bg-white/[0.04] border-white/10 text-white/50 hover:text-white/80'
                        }`}
                      >
                        <Terminal className="w-2.5 h-2.5" />
                        <span>{focusedTab.appMode ? 'IDE' : 'Std'}</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        if (rightTab) {
                          void window.velvy.closeSplitView();
                        } else {
                          void window.velvy.showOverlay({
                            type: 'command-bar',
                            initialQuery: '',
                            target: 'split-right'
                          });
                        }
                      }}
                      title={rightTab ? 'Close Split View (⌘⌥D)' : 'Open Split View (⌘⇧D / ⌘⌥D)'}
                      className={`p-1 rounded-md transition-colors ${
                        rightTab
                          ? 'bg-indigo-500/25 text-indigo-200'
                          : 'hover:bg-white/10 text-white/55 hover:text-white'
                      }`}
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => void window.velvy.openDevTools()}
                      title={`Toggle Chrome DevTools (${formatShortcutDisplay(shortcuts.toggleDevTools)})`}
                      className="p-1 rounded-md hover:bg-white/10 text-white/55 hover:text-white"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Chrome Extension Actions + Bookmarks + Extensions (Normal windows) */}
                  {isPrivateWindow ? (
                    <span
                      title="Private Window — cookies, cache & history are cleared when closed"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-purple-500/20 text-purple-200 border border-purple-400/30 shrink-0"
                    >
                      <EyeOff className="w-3 h-3" />
                      Private
                    </span>
                  ) : (
                    <div className="flex items-center gap-1 min-w-0">
                      {(() => {
                        const pinnedActions = snapshot.extensions.filter(
                          (ext) => ext.enabled && ext.hasAction && ext.pinned !== false
                        );
                        if (pinnedActions.length === 0) return null;
                        return (
                          <div className="flex items-center gap-0.5 overflow-x-auto velvy-no-scrollbar min-w-0 pr-0.5">
                            {pinnedActions.map((ext) => (
                              <button
                                key={ext.id}
                                type="button"
                                data-velvy-ext-action={ext.id}
                                onClick={(e) => {
                                  const r = e.currentTarget.getBoundingClientRect();
                                  void window.velvy.triggerExtensionAction(ext.id, {
                                    x: Math.round(r.left),
                                    y: Math.round(r.top),
                                    width: Math.round(r.width),
                                    height: Math.round(r.height)
                                  });
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  void window.velvy.showExtensionMenu(ext.id);
                                }}
                                title={`${ext.actionTitle || ext.name} (Right-click for options)`}
                                className="relative w-6 h-6 rounded-md flex items-center justify-center hover:bg-white/10 text-white/75 hover:text-white transition-colors shrink-0"
                              >
                                {ext.iconDataUrl ? (
                                  <img
                                    src={ext.iconDataUrl}
                                    alt={ext.name}
                                    className="w-4 h-4 object-contain rounded-[3px]"
                                  />
                                ) : (
                                  <Puzzle className="w-3.5 h-3.5" />
                                )}
                                {ext.badgeText && (
                                  <span
                                    style={{
                                      backgroundColor: ext.badgeBackgroundColor || '#4f46e5',
                                      color: ext.badgeTextColor || '#ffffff'
                                    }}
                                    className="pointer-events-none absolute -bottom-0.5 -right-0.5 min-w-[13px] max-w-[22px] px-[3px] py-[0.5px] rounded-[4px] text-[8px] font-bold leading-tight text-center truncate shadow-sm"
                                  >
                                    {ext.badgeText}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                      <button
                        onClick={() => {
                          setBookmarkTransferMsg(null);
                          setShowBookmarks((v) => !v);
                        }}
                        title={showBookmarks ? 'Back to Tabs' : 'Bookmarks'}
                        className={`p-1 rounded-md transition-colors shrink-0 ${
                          showBookmarks
                            ? 'bg-indigo-500/25 text-indigo-200'
                            : 'hover:bg-white/10 text-white/55 hover:text-white'
                        }`}
                      >
                        <Bookmark className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => void window.velvy.showOverlay({ type: 'extensions' })}
                        title={`Manage & Install Chrome Extensions (${formatShortcutDisplay(shortcuts.openExtensions)})`}
                        className="p-1 rounded-md hover:bg-white/10 text-white/55 hover:text-white shrink-0"
                      >
                        <Puzzle className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Scrollable Sidebar Body: Either Bookmarks View OR Favorites + Pinned + Today */}
              <div className="flex-1 overflow-y-auto velvy-scroll px-2.5 pb-2 space-y-3">
                {showBookmarks && !isPrivateWindow ? (
                  <div className="space-y-2.5 pt-0.5">
                    <div className="flex items-center justify-between px-1 gap-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-white/90 min-w-0">
                        <Bookmark className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                        <span className="truncate">Bookmarks</span>
                        <span className="text-[10px] font-normal text-white/40 shrink-0 tabular-nums">
                          ({countBookmarks(activeSpace.bookmarks)})
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          onClick={async () => {
                            setBookmarkFilter('');
                            const newId = await window.velvy.createBookmarkFolder(
                              activeSpace.id,
                              'New Folder',
                              null
                            );
                            if (newId && mountedRef.current) {
                              startInlineRename('bookmark', newId, activeSpace.id, 'New Folder');
                            }
                          }}
                          title="New Bookmark Folder"
                          className="p-1 rounded-md hover:bg-white/10 text-white/55 hover:text-white transition-colors"
                        >
                          <FolderPlus className="w-3 h-3" />
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              const res = await window.velvy.importBookmarksHtml(activeSpace.id);
                              if (!mountedRef.current || res.cancelled) return;
                              setBookmarkTransferMsg(
                                res.ok
                                  ? `Imported ${res.count ?? 0}${res.skipped ? ` (${res.skipped} skipped)` : ''}`
                                  : res.error || 'Import failed'
                              );
                            } catch (err) {
                              if (mountedRef.current) {
                                setBookmarkTransferMsg(
                                  err instanceof Error ? err.message : 'Import failed'
                                );
                              }
                            }
                          }}
                          title="Import Bookmarks HTML…"
                          className="p-1 rounded-md hover:bg-white/10 text-white/55 hover:text-white transition-colors"
                        >
                          <Upload className="w-3 h-3" />
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              const res = await window.velvy.exportBookmarksHtml(activeSpace.id);
                              if (!mountedRef.current || res.cancelled) return;
                              setBookmarkTransferMsg(
                                res.ok
                                  ? `Exported ${res.count ?? 0} bookmarks`
                                  : res.error || 'Export failed'
                              );
                            } catch (err) {
                              if (mountedRef.current) {
                                setBookmarkTransferMsg(
                                  err instanceof Error ? err.message : 'Export failed'
                                );
                              }
                            }
                          }}
                          title="Export Bookmarks HTML…"
                          className="p-1 rounded-md hover:bg-white/10 text-white/55 hover:text-white transition-colors"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => setShowBookmarks(false)}
                          title="Back to Pages"
                          className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-white/65 hover:text-white transition-colors ml-0.5"
                        >
                          Done
                        </button>
                      </div>
                    </div>

                    {bookmarkTransferMsg && (
                      <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-indigo-500/15 border border-indigo-400/25 text-[10px] text-indigo-200">
                        <span className="truncate">{bookmarkTransferMsg}</span>
                        <button
                          onClick={() => setBookmarkTransferMsg(null)}
                          className="text-white/50 hover:text-white shrink-0"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    )}

                    {/* Quick Filter */}
                    <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08]">
                      <Search className="w-3 h-3 text-white/40 shrink-0" />
                      <input
                        value={bookmarkFilter}
                        onChange={(e) => setBookmarkFilter(e.target.value)}
                        placeholder={`Filter ${activeSpace.name} bookmarks…`}
                        className="flex-1 min-w-0 bg-transparent text-[11px] text-white placeholder-white/35 outline-none select-text"
                      />
                      {bookmarkFilter && (
                        <button
                          onClick={() => setBookmarkFilter('')}
                          className="text-white/40 hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Quick Save Current Tab */}
                    {focusedTab && (
                      <button
                        onClick={() =>
                          void window.velvy.addBookmark(activeSpace.id, {
                            title: focusedTab.customTitle || focusedTab.title || focusedTab.url,
                            url: focusedTab.url,
                            iconUrl: focusedTab.favicon,
                            ...(focusedTab.customTitle ? { customTitle: focusedTab.customTitle } : {})
                          })
                        }
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-indigo-200 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/25 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          Bookmark &ldquo;{focusedTab.customTitle || focusedTab.title}&rdquo;
                        </span>
                      </button>
                    )}

                    {/* Expand All / Collapse All Folders & Sub-Folders */}
                    {(() => {
                      if (bookmarkFilter.trim()) return null;
                      const folderSummary = getBookmarkFolderCollapseSummary(activeSpace.bookmarks);
                      if (folderSummary.totalFolders === 0) return null;
                      return (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!folderSummary.hasCollapsed}
                            onClick={() =>
                              void window.velvy.setAllBookmarkFoldersCollapsed(
                                activeSpace.id,
                                false
                              )
                            }
                            title="Expand all bookmark folders and sub-folders"
                            className="flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded-md text-[10px] font-medium bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-40 disabled:pointer-events-none text-white/70 hover:text-white border border-white/[0.06] transition-colors"
                          >
                            <ChevronsUpDown className="w-3 h-3 shrink-0" />
                            <span>Expand All</span>
                          </button>
                          <button
                            type="button"
                            disabled={!folderSummary.hasExpanded}
                            onClick={() =>
                              void window.velvy.setAllBookmarkFoldersCollapsed(
                                activeSpace.id,
                                true
                              )
                            }
                            title="Collapse all bookmark folders and sub-folders"
                            className="flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded-md text-[10px] font-medium bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-40 disabled:pointer-events-none text-white/70 hover:text-white border border-white/[0.06] transition-colors"
                          >
                            <ChevronsDownUp className="w-3 h-3 shrink-0" />
                            <span>Collapse All</span>
                          </button>
                        </div>
                      );
                    })()}

                    {/* Top-Level Drop Strip (shown only while dragging a nested bookmark/folder) */}
                    {dragItem?.kind === 'bookmark' && dragItem.parentId !== null && (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          setDragOverId('__bookmark_root__');
                          setDragDropMode('into');
                        }}
                        onDragLeave={(e) => {
                          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                          if (dragOverId === '__bookmark_root__') {
                            setDragOverId(null);
                            setDragDropMode(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragItem?.kind === 'bookmark') {
                            void window.velvy.moveBookmarkItem(activeSpace.id, dragItem.id, null);
                          }
                          setDragItem(null);
                          setDragOverId(null);
                          setDragDropMode(null);
                        }}
                        className={`px-2 py-1.5 rounded-lg border border-dashed text-center text-[10px] transition-colors ${
                          dragOverId === '__bookmark_root__'
                            ? 'border-indigo-400 bg-indigo-500/20 text-indigo-200'
                            : 'border-white/15 bg-white/[0.02] text-white/45'
                        }`}
                      >
                        Drop here to move to Top Level
                      </div>
                    )}

                    {/* Bookmark Tree (Folders, Sub-Folders & Bookmarks) */}
                    <div className="space-y-0.5">
                      {(() => {
                        const q = bookmarkFilter.trim();
                        const filteredTree = q
                          ? filterBookmarkTree(activeSpace.bookmarks, q)
                          : activeSpace.bookmarks;
                        if (filteredTree.length === 0) {
                          return (
                            <div className="px-2 py-6 text-center text-[11px] text-white/40">
                              {activeSpace.bookmarks.length === 0
                                ? 'No bookmarks in this Space yet. Right-click any tab and click "Save to Bookmarks", or create a folder above.'
                                : 'No bookmarks or folders match your filter.'}
                            </div>
                          );
                        }

                        const renderBookmarkNode = (
                          node: BookmarkNode,
                          depth: number,
                          parentId: string | null
                        ): React.ReactNode => {
                          const isRenamingNode =
                            renaming?.targetType === 'bookmark' && renaming.id === node.id;
                          const canDragNode = !q && !isRenamingNode;

                          if (isBookmarkFolder(node)) {
                            const leafCount = countBookmarks(node.children);
                            const childNodeCount = countBookmarkNodes(node.children);
                            const isConfirmingDelete = confirmDeleteFolderId === node.id;
                            const isValidDropTarget =
                              canDragNode &&
                              dragItem?.kind === 'bookmark' &&
                              dragItem.id !== node.id &&
                              !(
                                dragItem.isFolder &&
                                isDescendantOfFolder(activeSpace.bookmarks, dragItem.id, node.id)
                              );
                            const isDropBefore =
                              isValidDropTarget &&
                              dragOverId === node.id &&
                              dragDropMode === 'before';
                            const isDropInto =
                              isValidDropTarget &&
                              dragOverId === node.id &&
                              dragDropMode === 'into';

                            return (
                              <div key={node.id} className="space-y-0.5">
                                <div
                                  draggable={canDragNode}
                                  onDragStart={(e) => {
                                    if (!canDragNode) return;
                                    e.stopPropagation();
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', node.id);
                                    setDragItem({
                                      kind: 'bookmark',
                                      id: node.id,
                                      parentId,
                                      isFolder: true
                                    });
                                  }}
                                  onDragOver={(e) => {
                                    if (!isValidDropTarget) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    e.dataTransfer.dropEffect = 'move';
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const ratio =
                                      (e.clientY - rect.top) / Math.max(1, rect.height);
                                    const mode = ratio < 0.25 ? 'before' : 'into';
                                    setDragOverId(node.id);
                                    setDragDropMode(mode);
                                  }}
                                  onDragLeave={(e) => {
                                    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                    if (dragOverId === node.id) {
                                      setDragOverId(null);
                                      setDragDropMode(null);
                                    }
                                  }}
                                  onDrop={(e) => {
                                    if (!isValidDropTarget || !dragItem) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (dragDropMode === 'before') {
                                      void window.velvy.moveBookmarkItem(
                                        activeSpace.id,
                                        dragItem.id,
                                        parentId,
                                        node.id
                                      );
                                    } else {
                                      void window.velvy.moveBookmarkItem(
                                        activeSpace.id,
                                        dragItem.id,
                                        node.id
                                      );
                                    }
                                    setDragItem(null);
                                    setDragOverId(null);
                                    setDragDropMode(null);
                                  }}
                                  onDragEnd={() => {
                                    setDragItem(null);
                                    setDragOverId(null);
                                    setDragDropMode(null);
                                  }}
                                  onClick={() => {
                                    if (isRenamingNode || isConfirmingDelete) return;
                                    void window.velvy.toggleBookmarkFolder(activeSpace.id, node.id);
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setConfirmDeleteFolderId(null);
                                    void window.velvy.showBookmarkContextMenu(
                                      activeSpace.id,
                                      node.id
                                    );
                                  }}
                                  title={`${node.title} (${leafCount} ${leafCount === 1 ? 'bookmark' : 'bookmarks'})\nClick to expand/collapse • Drop items onto folder to move inside • Right-click for options`}
                                  className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs text-white/85 hover:bg-white/[0.06] cursor-pointer transition-colors ${
                                    isDropBefore ? 'border-t-2 border-indigo-400' : ''
                                  } ${isDropInto ? 'bg-indigo-500/20 ring-1 ring-indigo-400/70' : ''}`}
                                >
                                  {node.collapsed ? (
                                    <ChevronRight className="w-3 h-3 text-white/45 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3 text-white/45 shrink-0" />
                                  )}
                                  {node.collapsed ? (
                                    <Folder className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                  ) : (
                                    <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                  )}
                                  {isRenamingNode ? (
                                    <input
                                      ref={renameInputRef}
                                      value={renameDraft}
                                      onChange={(e) => setRenameDraft(e.target.value)}
                                      onClick={(e) => e.stopPropagation()}
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onBlur={commitRename}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitRename();
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          cancelRename();
                                        }
                                      }}
                                      className="flex-1 min-w-0 bg-[var(--velvy-input)] text-white text-xs px-1.5 py-0.5 rounded border border-indigo-400/70 outline-none select-text"
                                    />
                                  ) : (
                                    <span className="flex-1 min-w-0 truncate font-medium leading-tight">
                                      {node.title}
                                    </span>
                                  )}
                                  {!isRenamingNode &&
                                    (isConfirmingDelete ? (
                                      <div
                                        onClick={(e) => e.stopPropagation()}
                                        className="flex items-center gap-1 shrink-0"
                                      >
                                        <button
                                          onClick={() => {
                                            setConfirmDeleteFolderId(null);
                                            void window.velvy.deleteBookmark(
                                              activeSpace.id,
                                              node.id
                                            );
                                          }}
                                          className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 font-medium"
                                        >
                                          Delete?
                                        </button>
                                        <button
                                          onClick={() => setConfirmDeleteFolderId(null)}
                                          title="Cancel"
                                          className="p-0.5 rounded hover:bg-white/10 text-white/50 hover:text-white"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </div>
                                    ) : (
                                      <>
                                        {leafCount > 0 && (
                                          <span className="group-hover:hidden text-[10px] text-white/35 tabular-nums shrink-0">
                                            {leafCount}
                                          </span>
                                        )}
                                        <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                                          {depth + 1 < MAX_BOOKMARK_FOLDER_DEPTH && (
                                            <button
                                              onClick={async (e) => {
                                                e.stopPropagation();
                                                setBookmarkFilter('');
                                                const newId =
                                                  await window.velvy.createBookmarkFolder(
                                                    activeSpace.id,
                                                    'New Folder',
                                                    node.id
                                                  );
                                                if (newId && mountedRef.current) {
                                                  startInlineRename(
                                                    'bookmark',
                                                    newId,
                                                    activeSpace.id,
                                                    'New Folder'
                                                  );
                                                }
                                              }}
                                              title="New Sub-Folder"
                                              className="p-0.5 rounded hover:bg-white/15 text-white/50 hover:text-white"
                                            >
                                              <FolderPlus className="w-3 h-3" />
                                            </button>
                                          )}
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              if (childNodeCount === 0) {
                                                void window.velvy.deleteBookmark(
                                                  activeSpace.id,
                                                  node.id
                                                );
                                              } else {
                                                setConfirmDeleteFolderId(node.id);
                                              }
                                            }}
                                            title="Delete Folder"
                                            className="p-0.5 rounded hover:bg-white/15 text-white/50 hover:text-rose-400"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </>
                                    ))}
                                </div>

                                {!node.collapsed && (
                                  <div
                                    className={`${
                                      depth < 5 ? 'pl-2.5 ml-2.5' : 'pl-1.5 ml-1.5'
                                    } border-l border-white/[0.09] space-y-0.5`}
                                  >
                                    {node.children.length === 0 ? (
                                      <div
                                        onDragOver={(e) => {
                                          if (!isValidDropTarget) return;
                                          e.preventDefault();
                                          e.stopPropagation();
                                          e.dataTransfer.dropEffect = 'move';
                                          setDragOverId(node.id);
                                          setDragDropMode('into');
                                        }}
                                        onDrop={(e) => {
                                          if (!isValidDropTarget || !dragItem) return;
                                          e.preventDefault();
                                          e.stopPropagation();
                                          void window.velvy.moveBookmarkItem(
                                            activeSpace.id,
                                            dragItem.id,
                                            node.id
                                          );
                                          setDragItem(null);
                                          setDragOverId(null);
                                          setDragDropMode(null);
                                        }}
                                        className={`px-2 py-1 rounded text-[10px] italic transition-colors ${
                                          isDropInto
                                            ? 'text-indigo-200 bg-indigo-500/15'
                                            : 'text-white/30'
                                        }`}
                                      >
                                        Empty folder — drag here or right-click
                                      </div>
                                    ) : (
                                      node.children.map((child) =>
                                        renderBookmarkNode(child, depth + 1, node.id)
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          }

                          const bm = node;
                          const canDropBeforeLeaf =
                            canDragNode &&
                            dragItem?.kind === 'bookmark' &&
                            dragItem.id !== bm.id &&
                            !(
                              dragItem.isFolder &&
                              parentId !== null &&
                              isDescendantOfFolder(activeSpace.bookmarks, dragItem.id, parentId)
                            );
                          const isDragOverBm =
                            canDropBeforeLeaf &&
                            dragOverId === bm.id &&
                            dragDropMode === 'before';
                          return (
                            <div
                              key={bm.id}
                              style={{ contentVisibility: 'auto', containIntrinsicSize: '0 44px' }}
                              draggable={canDragNode}
                              onDragStart={(e) => {
                                if (!canDragNode) return;
                                e.stopPropagation();
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', bm.id);
                                setDragItem({
                                  kind: 'bookmark',
                                  id: bm.id,
                                  parentId,
                                  isFolder: false
                                });
                              }}
                              onDragOver={(e) => {
                                if (!canDropBeforeLeaf) return;
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                setDragOverId(bm.id);
                                setDragDropMode('before');
                              }}
                              onDragLeave={(e) => {
                                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                if (dragOverId === bm.id) {
                                  setDragOverId(null);
                                  setDragDropMode(null);
                                }
                              }}
                              onDrop={(e) => {
                                if (!canDropBeforeLeaf || !dragItem) return;
                                e.preventDefault();
                                e.stopPropagation();
                                void window.velvy.reorderBookmarks(
                                  activeSpace.id,
                                  dragItem.id,
                                  bm.id
                                );
                                setDragItem(null);
                                setDragOverId(null);
                                setDragDropMode(null);
                              }}
                              onDragEnd={() => {
                                setDragItem(null);
                                setDragOverId(null);
                                setDragDropMode(null);
                              }}
                              onClick={(e) => {
                                if (isRenamingNode) return;
                                const target = e.altKey
                                  ? 'split-right'
                                  : e.metaKey && !e.shiftKey
                                    ? 'background-tab'
                                    : 'new-tab';
                                void window.velvy.openUrl(bm.url, target, bm.customTitle);
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                void window.velvy.showBookmarkContextMenu(activeSpace.id, bm.id);
                              }}
                              title={`${bm.title}\n${bm.url}\nClick to open • Option+Click for Split View • Drag to reorder or drop onto a folder • Right-click for options`}
                              className={`group flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-white/75 hover:bg-white/[0.06] hover:text-white cursor-pointer transition-colors ${
                                isDragOverBm ? 'border-t-2 border-indigo-400' : ''
                              }`}
                            >
                              <FaviconImg
                                src={bm.iconUrl}
                                fallback={<Bookmark className="w-3.5 h-3.5 text-white/40 shrink-0" />}
                              />
                              {isRenamingNode ? (
                                <input
                                  ref={renameInputRef}
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onBlur={commitRename}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitRename();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      cancelRename();
                                    }
                                  }}
                                  className="flex-1 min-w-0 bg-[var(--velvy-input)] text-white text-xs px-1.5 py-0.5 rounded border border-indigo-400/70 outline-none select-text"
                                />
                              ) : (
                                <div className="min-w-0 flex-1">
                                  <div className="truncate leading-tight">{bm.title}</div>
                                  <div className="text-[10px] text-white/35 truncate leading-tight mt-0.5">
                                    {getDisplayHost(bm.url)}
                                  </div>
                                </div>
                              )}
                              {!isRenamingNode && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void window.velvy.deleteBookmark(activeSpace.id, bm.id);
                                  }}
                                  title="Delete Bookmark"
                                  className="hidden group-hover:flex p-0.5 rounded hover:bg-white/15 text-white/50 hover:text-rose-400 shrink-0"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          );
                        };

                        return filteredTree.map((node) => renderBookmarkNode(node, 0, null));
                      })()}
                    </div>
                  </div>
                ) : (
                  <>
                {/* Space Header */}
                {isPrivateWindow ? (
                  <div className="flex items-center justify-between px-1 pt-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-200">
                      <EyeOff className="w-3.5 h-3.5 text-purple-300" />
                      <span>Private Browsing</span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between px-1 pt-0.5">
                    <button
                      onClick={() =>
                        void window.velvy.showOverlay({
                          type: 'space-editor',
                          spaceId: activeSpace.id
                        })
                      }
                      className="flex items-center gap-1.5 text-xs font-semibold text-white/85 hover:text-white"
                      title="Edit Space"
                    >
                      <span>{activeSpace.icon}</span>
                      <span>{activeSpace.name}</span>
                    </button>
                    <button
                      onClick={() =>
                        void window.velvy.showOverlay({
                          type: 'favorite-editor',
                          spaceId: activeSpace.id,
                          initialUrl: focusedTab?.url,
                          initialTitle: focusedTab?.title
                        })
                      }
                      title="Add Favorite App"
                      className="p-1 rounded-md hover:bg-white/10 text-white/45 hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Favorites Grid (Arc Top Tiles — Normal windows only) */}
                {!isPrivateWindow &&
                  activeSpace.favorites.length > 0 &&
                  (() => {
                    const favoritesCollapsed = Boolean(activeSpace.favoritesCollapsed);
                    const indexedFavorites = activeSpace.favorites.map((fav, idx) => ({
                      fav,
                      idx
                    }));
                    // When collapsed, hide ONLY unopened Favorites (keep both awake AND sleeping Favorites visible)
                    const visibleFavorites = favoritesCollapsed
                      ? indexedFavorites.filter(({ fav }) =>
                          Boolean(findRuntimeTabForFavorite(fav.id))
                        )
                      : indexedFavorites;
                    const hiddenFavoritesCount = favoritesCollapsed
                      ? Math.max(0, indexedFavorites.length - visibleFavorites.length)
                      : 0;

                    return (
                      <div>
                        <div className="flex items-center justify-between px-1 mb-1">
                          <button
                            type="button"
                            onClick={() =>
                              void window.velvy.toggleFavoritesSection(activeSpace.id)
                            }
                            title={
                              favoritesCollapsed
                                ? `Expand Favorites${hiddenFavoritesCount > 0 ? ` (${hiddenFavoritesCount} unopened hidden)` : ''}`
                                : 'Collapse Favorites (hide unopened tabs)'
                            }
                            aria-expanded={!favoritesCollapsed}
                            aria-label={
                              favoritesCollapsed ? 'Expand Favorites' : 'Collapse Favorites'
                            }
                            className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider font-semibold text-white/40 hover:text-white/80 transition-colors rounded px-0.5 -ml-0.5 py-0.5"
                          >
                            {favoritesCollapsed ? (
                              <ChevronRight className="w-3 h-3 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3 h-3 shrink-0" />
                            )}
                            <span>Favorites</span>
                            {favoritesCollapsed && hiddenFavoritesCount > 0 && (
                              <span className="normal-case font-mono text-[9px] px-1 rounded bg-white/[0.06] text-white/45 leading-tight tabular-nums">
                                +{hiddenFavoritesCount}
                              </span>
                            )}
                          </button>
                        </div>
                        {visibleFavorites.length > 0 && (
                          <div className="grid grid-cols-3 gap-1.5">
                            {visibleFavorites.map(({ fav, idx }) =>
                              renderFavoriteTile(fav, idx, !favoritesCollapsed)
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                {/* Active Split View Control Strip */}
                {leftTab && rightTab && (
                  <div className="rounded-xl bg-indigo-500/15 border border-indigo-400/25 p-2 text-[11px]">
                    <div className="flex items-center justify-between text-indigo-200 font-medium mb-1">
                      <span className="flex items-center gap-1">
                        <Columns2 className="w-3 h-3" /> Split View
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => void window.velvy.swapSplitPanes()}
                          title="Swap Left & Right Panes"
                          className="p-0.5 rounded hover:bg-white/15"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => void window.velvy.closeSplitView('right')}
                          title="Close Split View"
                          className="p-0.5 rounded hover:bg-white/15"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[10px]">
                      <button
                        onClick={() => void window.velvy.focusPane('left')}
                        className={`px-1.5 py-1 rounded truncate text-left ${
                          snapshot.focusedPane === 'left'
                            ? 'bg-white/20 text-white'
                            : 'bg-[var(--velvy-inset-tint)] text-white/65'
                        }`}
                      >
                        L: {leftTab.customTitle || leftTab.title}
                      </button>
                      <button
                        onClick={() => void window.velvy.focusPane('right')}
                        className={`px-1.5 py-1 rounded truncate text-left ${
                          snapshot.focusedPane === 'right'
                            ? 'bg-white/20 text-white'
                            : 'bg-[var(--velvy-inset-tint)] text-white/65'
                        }`}
                      >
                        R: {rightTab.customTitle || rightTab.title}
                      </button>
                    </div>
                  </div>
                )}

                {/* Pinned Tabs & Folders (Normal windows only) */}
                {!isPrivateWindow &&
                  (() => {
                    const pinnedCollapsed = Boolean(activeSpace.pinnedCollapsed);
                    const allPinnedTabs: PinnedTabEntry[] = [];
                    for (const item of activeSpace.pinned) {
                      if (item.type === 'tab') {
                        allPinnedTabs.push(item);
                      } else {
                        allPinnedTabs.push(...item.children);
                      }
                    }
                    // When collapsed, hide ONLY unopened Pinned tabs (keep both awake AND sleeping Pinned tabs visible)
                    const openPinnedTabs = pinnedCollapsed
                      ? allPinnedTabs.filter((entry) => {
                          const rt = findRuntimeTabForPinned(entry.id);
                          const isOpened = Boolean(rt);
                          const isRenamingThis =
                            renaming?.targetType === 'pinned' && renaming.id === entry.id;
                          return isOpened || isRenamingThis;
                        })
                      : allPinnedTabs;
                    const hiddenPinnedCount = pinnedCollapsed
                      ? Math.max(0, allPinnedTabs.length - openPinnedTabs.length)
                      : 0;

                    return (
                      <div>
                        <div className="flex items-center justify-between px-1 mb-1">
                          <button
                            type="button"
                            onClick={() => void window.velvy.togglePinnedSection(activeSpace.id)}
                            title={
                              pinnedCollapsed
                                ? `Expand Pinned tabs${hiddenPinnedCount > 0 ? ` (${hiddenPinnedCount} unopened hidden)` : ''}`
                                : 'Collapse Pinned tabs (hide unopened tabs)'
                            }
                            aria-expanded={!pinnedCollapsed}
                            aria-label={
                              pinnedCollapsed ? 'Expand Pinned tabs' : 'Collapse Pinned tabs'
                            }
                            className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider font-semibold text-white/40 hover:text-white/80 transition-colors rounded px-0.5 -ml-0.5 py-0.5"
                          >
                            {pinnedCollapsed ? (
                              <ChevronRight className="w-3 h-3 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3 h-3 shrink-0" />
                            )}
                            <span>Pinned</span>
                            {pinnedCollapsed && hiddenPinnedCount > 0 && (
                              <span className="normal-case font-mono text-[9px] px-1 rounded bg-white/[0.06] text-white/45 leading-tight tabular-nums">
                                +{hiddenPinnedCount}
                              </span>
                            )}
                          </button>
                          <button
                            onClick={() => {
                              const name = `Folder ${activeSpace.pinned.length + 1}`;
                              void window.velvy.createPinnedFolder(activeSpace.id, name);
                            }}
                            title="New Pinned Folder"
                            className="p-0.5 rounded hover:bg-white/10 text-white/40 hover:text-white"
                          >
                            <FolderPlus className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {pinnedCollapsed
                            ? openPinnedTabs.map((entry) => renderPinnedItem(entry, 0, false))
                            : activeSpace.pinned.map((item) => renderPinnedItem(item))}
                        </div>
                      </div>
                    );
                  })()}

                {/* Divider + New Tab + Today Tabs */}
                <div className={isPrivateWindow ? 'pt-0.5' : 'pt-1 border-t border-white/10'}>
                  <div className="flex items-center justify-between px-1 mb-1.5">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-white/40">
                      {isPrivateWindow ? 'Private Tabs' : 'Today'}
                    </span>
                    <div className="flex items-center gap-2">
                      {snapshot.canReopenClosedTab && (
                        <button
                          onClick={() => void window.velvy.reopenClosedTab(activeSpace.id)}
                          title={`Reopen Closed Tab (${formatShortcutDisplay(shortcuts.reopenClosedTab)})`}
                          className="text-[10px] text-white/45 hover:text-indigo-300 flex items-center gap-0.5"
                        >
                          <Undo2 className="w-2.5 h-2.5" /> Reopen
                        </button>
                      )}
                      {todayTabs.length > 0 && (
                        <button
                          onClick={() => void window.velvy.clearTodayTabs(activeSpace.id)}
                          title="Clear inactive Today tabs"
                          className="text-[10px] text-white/40 hover:text-white/80 flex items-center gap-0.5"
                        >
                          <Trash2 className="w-2.5 h-2.5" /> Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() =>
                      void window.velvy.showOverlay({
                        type: 'command-bar',
                        initialQuery: '',
                        target: 'new-tab'
                      })
                    }
                    className="w-full flex items-center gap-2 px-2 py-1.5 mb-1 rounded-lg text-xs text-white/65 hover:text-white hover:bg-white/[0.08] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Tab</span>
                    <kbd className="ml-auto text-[10px] text-white/35">
                      {formatShortcutDisplay(shortcuts.commandBar)}
                    </kbd>
                  </button>

                  <div className="space-y-0.5">{todayTabs.map((t) => renderTodayTab(t))}</div>
                </div>
                  </>
                )}
              </div>

              {/* Subtle Update Available / Ready Pill (only shown when a newer GitHub Release exists) */}
              {(snapshot.appUpdate.status === 'available' ||
                snapshot.appUpdate.status === 'ready') &&
                snapshot.appUpdate.available && (
                  <div className="px-2.5 pb-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void window.velvy.showOverlay({ type: 'settings', initialTab: 'about' })
                      }
                      title="Open Settings → About & Engine to review and install update"
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium transition-colors ${
                        snapshot.appUpdate.status === 'ready'
                          ? 'bg-emerald-500/15 hover:bg-emerald-500/22 border-emerald-400/35 text-emerald-200'
                          : 'bg-indigo-500/15 hover:bg-indigo-500/22 border-indigo-400/35 text-indigo-200'
                      }`}
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {snapshot.appUpdate.status === 'ready'
                          ? `Restart to update v${snapshot.appUpdate.available.version}`
                          : `Update v${snapshot.appUpdate.available.version} available`}
                      </span>
                    </button>
                  </div>
                )}

              {/* Downloads Drawer (for sftpgo & files) */}
              <DownloadsDrawer downloads={snapshot.downloads} />

              {/* Bottom Space Switcher & Settings Footer */}
              <div
                className={`h-[42px] px-2.5 border-t border-white/[0.07] flex items-center justify-between shrink-0 ${
                  isPeek || windowBezel ? 'bg-transparent' : 'bg-[var(--velvy-chrome-bar)]'
                }`}
              >
                {isPrivateWindow ? (
                  <div className="flex items-center gap-1.5 text-[10px] text-purple-200/80 min-w-0 truncate">
                    <EyeOff className="w-3 h-3 text-purple-300 shrink-0" />
                    <span className="truncate">Ephemeral session</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 overflow-x-auto velvy-scroll py-1">
                    {snapshot.config.spaces.map((sp) => {
                      const active = sp.id === activeSpace.id;
                      return (
                        <button
                          key={sp.id}
                          onClick={() => void window.velvy.switchSpace(sp.id)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            void window.velvy.showOverlay({
                              type: 'space-editor',
                              spaceId: sp.id
                            });
                          }}
                          title={`${sp.name}${sp.isolatedSession ? ' (Isolated session)' : ' (Shared session)'}\nRight-click to edit`}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-sm transition-all shrink-0 ${
                            active
                              ? 'bg-white/18 ring-1 ring-white/30 scale-105'
                              : 'opacity-55 hover:opacity-100 hover:bg-white/10'
                          }`}
                        >
                          {sp.icon}
                        </button>
                      );
                    })}
                    <button
                      onClick={() => void window.velvy.showOverlay({ type: 'space-editor' })}
                      title="Create Space"
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-white/45 hover:text-white hover:bg-white/10 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    onClick={() => void window.velvy.showOverlay({ type: 'history' })}
                    title={`Browsing History (${formatShortcutDisplay(shortcuts.openHistory)})`}
                    className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white"
                  >
                    <Clock className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void window.velvy.showOverlay({ type: 'shortcuts' })}
                    title="Keyboard Shortcuts"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void window.velvy.showOverlay({ type: 'settings' })}
                    title="Settings & Trusted Certs (⌘,)"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {/* Draggable Sidebar Resize Handle (Bezel-less docked mode & floating Hover-to-Peek card) */}
              {((!isPeek && !windowBezel && !dockedCollapsed) || isPeek) && onStartResizeDrag && (
                <div
                  onMouseDown={(e) => onStartResizeDrag(e, 'sidebar')}
                  onDoubleClick={() => void window.velvy.setSidebarWidth(248)}
                  title="Drag to resize sidebar (double-click to reset)"
                  className={`app-no-drag absolute top-0 right-0 bottom-0 w-2.5 cursor-col-resize transition-colors z-30 ${
                    activeDragMode === 'sidebar'
                      ? 'bg-indigo-400/70'
                      : 'hover:bg-indigo-400/50'
                  }`}
                />
              )}
    </>
  );

  if (peekBounds) {
    return (
      <div className="h-full w-full relative pointer-events-none select-none overflow-hidden">
        <aside
          data-velvy-peek-sidebar="true"
          data-velvy-peek-shown={peekShown ? 'true' : 'false'}
          style={{
            position: 'absolute',
            top: `${peekBounds.cardTop}px`,
            left: `${peekBounds.cardLeft}px`,
            bottom: `${peekBounds.cardBottom}px`,
            width: `${peekBounds.cardWidth}px`,
            borderRadius: `${peekBounds.cardRadius}px`,
            backgroundColor: isLight ? 'var(--velvy-sidebar-solid)' : 'rgba(11, 12, 18, 0.96)',
            backgroundImage: isLight
              ? `linear-gradient(160deg, ${accent}16 0%, transparent 45%)`
              : `linear-gradient(160deg, ${accent}26 0%, transparent 45%)`,
            border: isLight
              ? '1px solid rgba(15, 23, 42, 0.12)'
              : '1px solid rgba(255, 255, 255, 0.13)',
            boxShadow: isLight
              ? '0 16px 40px rgba(15, 23, 42, 0.18), 0 3px 10px rgba(15, 23, 42, 0.08)'
              : '0 20px 50px rgba(0, 0, 0, 0.68), 0 4px 16px rgba(0, 0, 0, 0.4)',
            transform: peekShown
              ? 'translate3d(0, 0, 0)'
              : 'translate3d(calc(-100% - 16px), 0, 0)',
            opacity: peekShown ? 1 : 0,
            transition: peekShown
              ? 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease-out'
              : 'transform 200ms cubic-bezier(0.4, 0, 0.2, 1), opacity 150ms ease-in',
            pointerEvents: peekShown ? 'auto' : 'none',
            willChange: 'transform, opacity'
          }}
          className="velvy-peek-sidebar flex flex-col overflow-hidden"
        >
          {asideInner}
        </aside>
      </div>
    );
  }

  return (
    <aside
      style={{
        width: `${snapshot.sidebarWidth}px`,
        marginLeft: dockedCollapsed ? `-${snapshot.sidebarWidth}px` : '0px',
        opacity: dockedCollapsed ? 0 : 1,
        transition:
          activeDragMode === 'sidebar'
            ? 'none'
            : 'margin-left 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out',
        pointerEvents: dockedCollapsed ? 'none' : 'auto'
      }}
      className={`relative h-full flex flex-col shrink-0 select-none will-change-[margin-left,opacity] ${
        windowBezel
          ? 'bg-transparent'
          : 'border-r border-white/[0.07] bg-[var(--velvy-sidebar)]'
      }`}
    >
      {asideInner}
    </aside>
  );
};
