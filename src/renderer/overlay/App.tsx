import React, { useEffect, useRef, useState } from 'react';
import { computePeekSidebarBounds, getWindowFrameInsets } from '@shared/layout';
import { Sidebar } from '../shared/Sidebar';
import { useSnapshot } from '../shared/useSnapshot';
import { CommandBarModal } from './components/CommandBarModal';
import { ExtensionsModal } from './components/ExtensionsModal';
import { FindBar } from './components/FindBar';
import { GlanceOverlay } from './components/GlanceOverlay';
import { HistoryModal } from './components/HistoryModal';
import {
  AuthPromptModal,
  CertPromptModal,
  ExtensionPermissionPromptModal,
  PasswordEditorModal,
  PasswordSavePromptModal,
  PermissionPromptModal
} from './components/SecurityModals';
import { SettingsModal } from './components/SettingsModal';
import { SiteInfoPopover } from './components/SiteInfoPopover';
import { TabSwitcherModal } from './components/TabSwitcherModal';
import {
  BookmarkEditorModal,
  FavoriteEditorModal,
  ShortcutsModal,
  SpaceEditorModal
} from './components/WorkspaceModals';

export const OverlayApp: React.FC = () => {
  const snapshot = useSnapshot();
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [localPeekDrag, setLocalPeekDrag] = useState(false);
  const sawPressedPeekMoveRef = useRef(false);

  const isDraggingPeekSidebar = Boolean(
    (localPeekDrag || snapshot?.draggingResize === 'sidebar') && snapshot?.sidebarPeeking
  );

  // Sync local peek drag flag when host clears draggingResize
  useEffect(() => {
    if (snapshot && snapshot.draggingResize === null && !snapshot.sidebarPeeking) {
      setLocalPeekDrag(false);
      sawPressedPeekMoveRef.current = false;
    }
  }, [snapshot?.draggingResize, snapshot?.sidebarPeeking]);

  // Global mousemove / mouseup / Escape safety net while dragging sidebar or split divider
  useEffect(() => {
    if (!snapshot?.draggingResize && !localPeekDrag) return;
    const onMove = (e: MouseEvent): void => {
      if (!localPeekDrag) return;
      if ((e.buttons & 1) === 0) {
        // Ignore Chromium's synthetic initial mousemove (buttons === 0) when overlayView expands
        if (!sawPressedPeekMoveRef.current) return;
        setLocalPeekDrag(false);
        sawPressedPeekMoveRef.current = false;
        void window.velvy.endResizeDrag();
        return;
      }
      sawPressedPeekMoveRef.current = true;
      const cur = snapshotRef.current;
      if (!cur) return;
      const insets = getWindowFrameInsets(
        cur.config.windowBezel ?? true,
        cur.windowOuterCornerRadius,
        cur.config.windowBezelWidth
      );
      const peekBounds = computePeekSidebarBounds(
        window.innerWidth,
        window.innerHeight,
        cur.sidebarWidth,
        insets
      );
      void window.velvy.setSidebarWidth(e.clientX - peekBounds.cardLeft);
    };
    const onUp = (): void => {
      setLocalPeekDrag(false);
      sawPressedPeekMoveRef.current = false;
      void window.velvy.endResizeDrag();
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLocalPeekDrag(false);
        sawPressedPeekMoveRef.current = false;
        void window.velvy.endResizeDrag();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [snapshot?.draggingResize, localPeekDrag]);

  const startPeekResizeDrag = (e: React.MouseEvent, mode: 'sidebar' | 'split'): void => {
    if (e.button !== 0 || mode !== 'sidebar') return;
    e.preventDefault();
    sawPressedPeekMoveRef.current = false;
    setLocalPeekDrag(true);
    void window.velvy.beginResizeDrag('sidebar');
  };

  const activeOverlay = snapshot?.overlay ?? null;

  // Bubble-phase Escape fallback for overlayView: lets nested sub-dialogs & inline confirmations
  // consume Escape first via e.preventDefault(), and closes the outer modal when unhandled.
  useEffect(() => {
    if (!activeOverlay || activeOverlay.type === 'tab-switcher') return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      if (activeOverlay.type === 'find') {
        void window.velvy.stopFind();
      } else if (activeOverlay.type === 'password-save-prompt') {
        void window.velvy.respondPasswordSavePrompt(activeOverlay.requestId, {
          action: 'not-now'
        });
      } else {
        void window.velvy.hideOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeOverlay]);

  // Smooth GPU slide-in / slide-out lifecycle for floating Hover-to-Peek Sidebar.
  // Double-rAF defers the entrance transition until after React commit + GPU layer paint
  // so frame 1 never stutters; 210ms exit hold lets it glide smoothly off the left edge.
  const isFloatingPeek = Boolean(
    snapshot?.sidebarPeeking &&
      !activeOverlay &&
      !snapshot?.glance &&
      (!snapshot?.draggingResize || snapshot.draggingResize === 'sidebar')
  );
  const [peekRendered, setPeekRendered] = useState(false);
  const [peekShown, setPeekShown] = useState(false);

  const hasSnapshot = Boolean(snapshot);
  const hasOverlay = Boolean(activeOverlay);
  const hasGlance = Boolean(snapshot?.glance);
  const hasBlockingDrag = Boolean(
    snapshot?.draggingResize && snapshot.draggingResize !== 'sidebar'
  );
  const isDockedCollapsed = Boolean(snapshot?.config.sidebarCollapsed);

  useEffect(() => {
    if (!hasSnapshot || hasOverlay || hasGlance || hasBlockingDrag || !isDockedCollapsed) {
      setPeekShown(false);
      setPeekRendered(false);
      return;
    }

    if (isFloatingPeek) {
      setPeekRendered(true);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setPeekShown(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    setPeekShown(false);
    const timer = setTimeout(() => {
      setPeekRendered(false);
    }, 210);
    return () => clearTimeout(timer);
  }, [isFloatingPeek, hasSnapshot, hasOverlay, hasGlance, hasBlockingDrag, isDockedCollapsed]);

  useEffect(() => {
    if (!isFloatingPeek) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      void window.velvy.setSidebarPeek(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFloatingPeek]);

  if (!snapshot) return null;

  // Transparent full-screen pointer-capture plane during docked sidebar / split divider drag.
  // Peek Sidebar resizing stays inside the unified Peek wrapper below so `<Sidebar mode="peek">`
  // never unmounts or loses local state mid-drag!
  if (snapshot.draggingResize && !isDraggingPeekSidebar) {
    const mode = snapshot.draggingResize;
    return (
      <div
        className="h-full w-full cursor-col-resize bg-transparent"
        onMouseMove={(e) => {
          // Ignore Chromium's synthetic initial mousemove (buttons === 0) when overlayView becomes
          // visible over the pointer right after mousedown started in shellView.
          if ((e.buttons & 1) === 0) return;
          const insets = getWindowFrameInsets(
            snapshot.config.windowBezel ?? true,
            snapshot.windowOuterCornerRadius,
            snapshot.config.windowBezelWidth
          );
          if (mode === 'sidebar') {
            void window.velvy.setSidebarWidth(e.clientX - Math.round(insets.left / 2));
          } else {
            const leftEdge =
              (snapshot.config.sidebarCollapsed ? 0 : snapshot.sidebarWidth) + insets.left;
            const contentWidth = Math.max(240, window.innerWidth - leftEdge - insets.right);
            const ratio = (e.clientX - leftEdge) / contentWidth;
            void window.velvy.setSplitRatio(ratio);
          }
        }}
        onMouseDown={() => void window.velvy.endResizeDrag()}
        onMouseUp={() => void window.velvy.endResizeDrag()}
      />
    );
  }

  const ov = snapshot.overlay;
  if (!ov) {
    if (snapshot.glance) {
      return (
        <GlanceOverlay
          glance={snapshot.glance}
          adBlocker={snapshot.config.adBlocker}
          blockNewTabsGlobal={snapshot.config.blockNewTabsGlobal ?? false}
          blockNewTabsHosts={snapshot.blockNewTabsHosts}
          blockNewTabsAllowedHosts={snapshot.blockNewTabsAllowedHosts}
        />
      );
    }
    if (peekRendered || snapshot.sidebarPeeking || isDraggingPeekSidebar) {
      return (
        <div
          className={`h-full w-full relative ${
            isDraggingPeekSidebar ? 'cursor-col-resize' : 'pointer-events-none'
          }`}
          onMouseUp={
            isDraggingPeekSidebar
              ? () => {
                  setLocalPeekDrag(false);
                  sawPressedPeekMoveRef.current = false;
                  void window.velvy.endResizeDrag();
                }
              : undefined
          }
        >
          <Sidebar
            snapshot={snapshot}
            mode="peek"
            peekShown={isDraggingPeekSidebar ? true : peekShown}
            activeDragMode={isDraggingPeekSidebar ? 'sidebar' : null}
            onStartResizeDrag={startPeekResizeDrag}
          />
        </div>
      );
    }
    return null;
  }

  switch (ov.type) {
    case 'command-bar':
      return (
        <CommandBarModal
          snapshot={snapshot}
          initialQuery={ov.initialQuery ?? ''}
          target={ov.target}
          openNonce={ov.openNonce}
        />
      );
    case 'tab-switcher':
      return (
        <TabSwitcherModal
          snapshot={snapshot}
          entries={ov.entries}
          selectedIndex={ov.selectedIndex}
          stepNonce={ov.stepNonce}
          stepDelta={ov.stepDelta}
        />
      );
    case 'find':
      return (
        <FindBar
          initialQuery={ov.query ?? ''}
          activeMatchOrdinal={ov.activeMatchOrdinal}
          matches={ov.matches}
          openNonce={ov.openNonce}
        />
      );
    case 'cert-prompt':
      return (
        <CertPromptModal
          key={ov.requestId}
          prompt={ov}
          isPrivateWindow={snapshot.isPrivateWindow}
        />
      );
    case 'auth-prompt':
      return (
        <AuthPromptModal
          key={ov.requestId}
          prompt={ov}
          isPrivateWindow={snapshot.isPrivateWindow}
        />
      );
    case 'permission-prompt':
      return (
        <PermissionPromptModal
          key={ov.requestId}
          prompt={ov}
          isPrivateWindow={snapshot.isPrivateWindow}
        />
      );
    case 'extension-permission-prompt':
      return <ExtensionPermissionPromptModal key={ov.requestId} prompt={ov} />;
    case 'password-editor':
      return (
        <PasswordEditorModal
          key={ov.passwordId ?? `new:${ov.initialUrl ?? ''}`}
          snapshot={snapshot}
          state={ov}
        />
      );
    case 'password-save-prompt':
      return <PasswordSavePromptModal key={ov.requestId} prompt={ov} />;
    case 'extensions':
      return <ExtensionsModal snapshot={snapshot} />;
    case 'history':
      return <HistoryModal spaces={snapshot.config.spaces} />;
    case 'settings':
      return (
        <SettingsModal
          snapshot={snapshot}
          initialTab={ov.initialTab}
          initialSiteHost={ov.initialSiteHost}
        />
      );
    case 'site-info':
      return <SiteInfoPopover key={`${ov.host}:${ov.tabId ?? ''}`} snapshot={snapshot} state={ov} />;
    case 'shortcuts':
      return <ShortcutsModal snapshot={snapshot} />;
    case 'favorite-editor':
      return (
        <FavoriteEditorModal
          key={`${ov.spaceId}:${ov.favoriteId ?? 'new'}`}
          snapshot={snapshot}
          state={ov}
        />
      );
    case 'bookmark-editor':
      return (
        <BookmarkEditorModal
          key={`${ov.spaceId}:${ov.bookmarkId}`}
          snapshot={snapshot}
          state={ov}
        />
      );
    case 'space-editor':
      return <SpaceEditorModal key={ov.spaceId ?? 'new'} snapshot={snapshot} state={ov} />;
    default:
      return null;
  }
};
