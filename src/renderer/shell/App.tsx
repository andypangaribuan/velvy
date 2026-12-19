import React, { useEffect, useRef, useState } from 'react';
import type { SpaceConfig } from '@shared/types';
import { getWindowFrameInsets } from '@shared/layout';
import { Sidebar } from '../shared/Sidebar';
import { useSnapshot } from '../shared/useSnapshot';
import { WelcomeCanvas } from './components/WelcomeCanvas';

export const ShellApp: React.FC = () => {
  const snapshot = useSnapshot();
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [localDragMode, setLocalDragMode] = useState<'sidebar' | 'split' | null>(null);
  const prevSnapshotDragRef = useRef<'sidebar' | 'split' | null>(null);

  useEffect(() => {
    const cur = snapshot?.draggingResize ?? null;
    if (prevSnapshotDragRef.current !== null && cur === null) {
      setLocalDragMode(null);
    }
    prevSnapshotDragRef.current = cur;
  }, [snapshot?.draggingResize]);

  const activeDragMode = localDragMode ?? snapshot?.draggingResize ?? null;

  useEffect(() => {
    if (!activeDragMode) return;
    const onMove = (e: MouseEvent): void => {
      if ((e.buttons & 1) === 0) {
        setLocalDragMode(null);
        void window.velvy.endResizeDrag();
        return;
      }
      const cur = snapshotRef.current;
      if (!cur) return;
      const insets = getWindowFrameInsets(
        cur.config.windowBezel ?? true,
        cur.windowOuterCornerRadius,
        cur.config.windowBezelWidth
      );
      if (activeDragMode === 'sidebar') {
        void window.velvy.setSidebarWidth(e.clientX - Math.round(insets.left / 2));
      } else {
        const leftEdge = (cur.config.sidebarCollapsed ? 0 : cur.sidebarWidth) + insets.left;
        const contentWidth = Math.max(240, window.innerWidth - leftEdge - insets.right);
        const ratio = (e.clientX - leftEdge) / contentWidth;
        void window.velvy.setSplitRatio(ratio);
      }
    };
    const onEnd = (): void => {
      setLocalDragMode(null);
      void window.velvy.endResizeDrag();
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLocalDragMode(null);
        void window.velvy.endResizeDrag();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeDragMode]);

  const startResizeDrag = (e: React.MouseEvent, mode: 'sidebar' | 'split'): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    setLocalDragMode(mode);
    void window.velvy.beginResizeDrag(mode);
  };

  if (!snapshot) {
    return null;
  }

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
  const leftTab =
    spaceTabs.find((t) => t.id === snapshot.activeTabId && !t.isSleeping) || null;
  const rightTab =
    spaceTabs.find(
      (t) =>
        t.id === snapshot.splitRightTabId &&
        !t.isSleeping &&
        t.id !== leftTab?.id
    ) || null;
  const accent = activeSpace.accentColor || '#6366f1';

  const isLight = snapshot.resolvedTheme === 'light';
  const windowBezel = snapshot.config.windowBezel ?? true;
  const dockedCollapsed = snapshot.config.sidebarCollapsed;
  const frameInsets = getWindowFrameInsets(
    windowBezel,
    snapshot.windowOuterCornerRadius,
    snapshot.config.windowBezelWidth
  );
  const bezelFrameShadow = isLight
    ? '0 0 0 0.5px rgba(15, 23, 42, 0.12), 0 1px 6px rgba(15, 23, 42, 0.06)'
    : '0 0 0 0.5px rgba(255, 255, 255, 0.13), 0 2px 10px rgba(0, 0, 0, 0.42)';

  return (
    <div
      className="h-full w-full flex flex-col relative overflow-hidden"
      style={{
        backgroundColor: isLight ? 'var(--velvy-sidebar)' : 'rgba(8, 9, 14, 0.94)',
        backgroundImage: isLight
          ? `linear-gradient(160deg, ${accent}14 0%, transparent 40%)`
          : `linear-gradient(160deg, ${accent}22 0%, transparent 42%)`
      }}
    >
      {/* Main Row: Docked Sidebar (stays collapsed during floating Hover-to-Peek) + Content Frame */}
      <div className="flex-1 flex min-h-0 w-full overflow-hidden">
        <Sidebar
          snapshot={snapshot}
          mode="docked"
          activeDragMode={activeDragMode}
          onStartResizeDrag={startResizeDrag}
        />

        {/* Content Viewport Area (With Draggable Top Bezel or Bezel-less Full-Bleed) */}
        <main className="flex-1 h-full min-w-0 relative flex flex-col">
          {windowBezel && (
            <div
              aria-label="Window drag bar"
              style={{ height: `${frameInsets.top}px` }}
              className="app-drag shrink-0 w-full select-none"
            />
          )}

          <div
            className="flex-1 min-h-0 w-full relative"
            style={
              windowBezel
                ? {
                    paddingLeft: `${frameInsets.left}px`,
                    paddingRight: `${frameInsets.right}px`,
                    paddingBottom: `${frameInsets.bottom}px`
                  }
                : undefined
            }
          >
            {/* Generous 10px Sidebar Resize Handle spanning right edge of docked sidebar + left bezel gutter */}
            {windowBezel && !dockedCollapsed && (
              <div
                onMouseDown={(e) => startResizeDrag(e, 'sidebar')}
                onDoubleClick={() => void window.velvy.setSidebarWidth(248)}
                title="Drag to resize sidebar (double-click to reset)"
                style={{
                  width: `${frameInsets.left + 6}px`,
                  left: '-6px',
                  bottom: `${frameInsets.bottom}px`
                }}
                className="app-no-drag group absolute top-0 cursor-col-resize flex items-center justify-end pr-[2px] z-30"
              >
                <div
                  className={`w-[2px] h-full rounded-full transition-colors ${
                    activeDragMode === 'sidebar'
                      ? 'bg-indigo-400/85'
                      : 'bg-transparent group-hover:bg-indigo-400/65'
                  }`}
                />
              </div>
            )}

            <div
              style={
                windowBezel && !(leftTab && rightTab)
                  ? {
                      borderRadius: `${frameInsets.borderRadius}px`,
                      boxShadow: bezelFrameShadow
                    }
                  : undefined
              }
              className={`w-full h-full relative ${
                leftTab && rightTab && windowBezel
                  ? 'bg-transparent'
                  : 'overflow-hidden bg-[var(--velvy-canvas)]'
              }`}
            >
              {!leftTab && !rightTab && (
                <WelcomeCanvas activeSpace={activeSpace} isPrivateWindow={isPrivateWindow} />
              )}

              {/* Concentric Apple-style pane frames behind Split View panes when bezel is enabled */}
              {leftTab && rightTab && windowBezel && (
                <>
                  <div
                    style={{
                      width: `calc((100% - 4px) * ${snapshot.splitRatio})`,
                      borderRadius: `${frameInsets.borderRadius}px`,
                      boxShadow: bezelFrameShadow
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 left-0 bg-[var(--velvy-canvas)]"
                  />
                  <div
                    style={{
                      width: `calc((100% - 4px) * ${1 - snapshot.splitRatio})`,
                      borderRadius: `${frameInsets.borderRadius}px`,
                      boxShadow: bezelFrameShadow
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 right-0 bg-[var(--velvy-canvas)]"
                  />
                </>
              )}

              {/* Split View Center Divider Handle (visible in the 4px seam between left & right views) */}
              {leftTab && rightTab && (
                <div
                  onMouseDown={(e) => startResizeDrag(e, 'split')}
                  title="Drag to resize Split View panes"
                  style={{ left: `calc((100% - 4px) * ${snapshot.splitRatio})` }}
                  className={
                    windowBezel
                      ? 'absolute top-0 bottom-0 w-1 cursor-col-resize flex items-center justify-center group z-20'
                      : 'absolute top-0 bottom-0 w-1 cursor-col-resize flex items-center justify-center group z-20 bg-white/10 hover:bg-indigo-400 transition-colors'
                  }
                >
                  {windowBezel && (
                    <div className="w-0.5 h-10 rounded-full bg-white/20 group-hover:h-full group-hover:w-1 group-hover:bg-indigo-400 transition-all" />
                  )}
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};
