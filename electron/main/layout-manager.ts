import type { BaseWindow, Rectangle, WebContentsView } from 'electron';
import {
  computeDockedApiInspectorLayout,
  computeFindBarBounds,
  computeGlanceFrame,
  computePeekSidebarBounds,
  getWindowFrameInsets,
  GLANCE_INSET,
  SPLIT_GAP
} from '@shared/layout';
import type { ApiInspectorDockSide, GlanceBounds } from '@shared/types';

export { SPLIT_GAP };

export interface LayoutState {
  windowBezel: boolean;
  windowBezelWidth: number;
  windowOuterCornerRadius: number;
  sidebarCollapsed: boolean;
  sidebarPeeking: boolean;
  sidebarPeekClosing: boolean;
  sidebarWidth: number;
  sidebarOffset: number; // Animated current width: 0 .. sidebarWidth
  splitRatio: number; // 0.2 .. 0.8
  overlayVisible: boolean;
  overlayType?: string | null;
  draggingResize: boolean;
  glanceView: WebContentsView | null;
  htmlFullScreenView: WebContentsView | null;
  apiInspectorView?: WebContentsView | null;
  apiInspectorDockSide?: ApiInspectorDockSide;
  apiInspectorSizeRatio?: number;
}

type LayerZMode = 'none' | 'overlay' | 'glance-under' | 'glance-over' | 'glance-fs-only' | 'glance-fs-over';

function boundsEqual(a: Rectangle | undefined, b: Rectangle): boolean {
  return Boolean(a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

export class LayoutManager {
  private shellView: WebContentsView;
  private overlayView: WebContentsView;
  private leftView: WebContentsView | null = null;
  private rightView: WebContentsView | null = null;
  private mountedViews = new Set<WebContentsView>();
  private mountedGlanceView: WebContentsView | null = null;
  private mountedApiInspectorView: WebContentsView | null = null;
  private lastWindowButtonsVisible: boolean | null = null;
  private lastBounds = new WeakMap<WebContentsView, Rectangle>();
  private lastRadius = new WeakMap<WebContentsView, number>();
  private lastVisible = new WeakMap<WebContentsView, boolean>();
  private lastZMode: LayerZMode = 'none';

  constructor(
    private win: BaseWindow,
    shellView: WebContentsView,
    overlayView: WebContentsView
  ) {
    this.shellView = shellView;
    this.overlayView = overlayView;

    this.win.contentView.addChildView(this.shellView);
    this.win.contentView.addChildView(this.overlayView);
    this.setViewVisible(this.overlayView, false);
  }

  private setViewBounds(view: WebContentsView, rect: Rectangle): void {
    const prev = this.lastBounds.get(view);
    if (boundsEqual(prev, rect)) return;
    this.lastBounds.set(view, { ...rect });
    view.setBounds(rect);
  }

  private setViewRadius(view: WebContentsView, radius: number): void {
    if (this.lastRadius.get(view) === radius) return;
    this.lastRadius.set(view, radius);
    view.setBorderRadius(radius);
  }

  private setViewVisible(view: WebContentsView, visible: boolean): void {
    if (this.lastVisible.get(view) === visible) return;
    this.lastVisible.set(view, visible);
    view.setVisible(visible);
  }

  ensureMounted(view: WebContentsView): void {
    if (this.win.isDestroyed()) return;
    if (this.mountedViews.has(view)) return;
    this.mountedViews.add(view);
    this.setViewVisible(view, false);
    this.win.contentView.addChildView(view);
    // Adding a new child view shifts Z-order; invalidate cached top Z mode
    this.lastZMode = 'none';
    if (!this.mountedGlanceView) {
      this.win.contentView.addChildView(this.overlayView);
    }
  }

  mountGlance(view: WebContentsView): void {
    if (this.win.isDestroyed()) return;
    if (this.mountedGlanceView && this.mountedGlanceView !== view) {
      this.unmountGlance(this.mountedGlanceView);
    }
    this.mountedGlanceView = view;
    this.setViewRadius(view, 10);
    this.setViewVisible(view, false);
    this.win.contentView.addChildView(view);
    this.lastZMode = 'none';
  }

  unmountGlance(view: WebContentsView): void {
    if (this.mountedGlanceView === view) {
      this.mountedGlanceView = null;
      this.lastZMode = 'none';
    }
    if (this.win.isDestroyed()) return;
    try {
      this.win.contentView.removeChildView(view);
    } catch {
      // view may already be removed
    }
  }

  unmount(view: WebContentsView): void {
    if (!this.mountedViews.has(view)) return;
    this.mountedViews.delete(view);
    if (this.leftView === view) this.leftView = null;
    if (this.rightView === view) this.rightView = null;
    if (this.win.isDestroyed()) return;
    try {
      this.win.contentView.removeChildView(view);
    } catch {
      // view may already be removed
    }
  }

  mountApiInspector(view: WebContentsView): void {
    if (this.win.isDestroyed()) return;
    if (this.mountedApiInspectorView === view) return;
    if (this.mountedApiInspectorView) {
      this.unmountApiInspector(this.mountedApiInspectorView);
    }
    this.mountedApiInspectorView = view;
    this.setViewVisible(view, false);
    this.win.contentView.addChildView(view);
    this.lastZMode = 'none';
    if (!this.mountedGlanceView) {
      this.win.contentView.addChildView(this.overlayView);
    }
  }

  unmountApiInspector(view: WebContentsView): void {
    if (this.mountedApiInspectorView === view) {
      this.mountedApiInspectorView = null;
      this.lastZMode = 'none';
    }
    if (this.win.isDestroyed()) return;
    try {
      this.win.contentView.removeChildView(view);
    } catch {
      // view may already be removed
    }
  }

  clearAll(): void {
    this.mountedViews.clear();
    this.mountedGlanceView = null;
    this.mountedApiInspectorView = null;
    this.leftView = null;
    this.rightView = null;
    this.lastZMode = 'none';
  }

  setActiveViews(left: WebContentsView | null, right: WebContentsView | null, state: LayoutState): void {
    if (this.win.isDestroyed()) return;
    if (left) this.ensureMounted(left);
    if (right) this.ensureMounted(right);

    for (const view of this.mountedViews) {
      const shouldShow = state.htmlFullScreenView
        ? view === state.htmlFullScreenView
        : view === left || view === right;
      this.setViewVisible(view, shouldShow);
    }

    this.leftView = left;
    this.rightView = right;
    this.layout(state);
  }

  getContentAreaBounds(state: LayoutState): Rectangle {
    if (this.win.isDestroyed()) {
      return { x: 0, y: 0, width: 0, height: 0 };
    }
    const [winWidth, winHeight] = this.win.getContentSize();
    const insets = getWindowFrameInsets(
      state.windowBezel,
      state.windowOuterCornerRadius,
      state.windowBezelWidth
    );
    const offset = Math.max(0, Math.round(state.sidebarOffset));

    const x = offset + insets.left;
    const y = insets.top;
    const width = Math.max(120, winWidth - x - insets.right);
    const height = Math.max(120, winHeight - y - insets.bottom);

    return { x, y, width, height };
  }

  /**
   * Returns Glance frame coordinates relative to the content area (i.e. inside overlayView
   * when overlayView is scoped to the content area so the sidebar remains uncovered & clickable).
   */
  getGlanceBounds(state: LayoutState): GlanceBounds {
    const content = this.getContentAreaBounds(state);
    return computeGlanceFrame(content.width, content.height);
  }

  layout(state: LayoutState): void {
    if (this.win.isDestroyed()) return;
    const [winWidth, winHeight] = this.win.getContentSize();
    if (winWidth <= 0 || winHeight <= 0) return;

    // Show macOS traffic lights while sidebar is opening/open; hide once fully closed or fullscreen
    const targetShown = !state.sidebarCollapsed || state.sidebarPeeking;
    const buttonsVisible =
      !state.htmlFullScreenView && (targetShown || state.sidebarOffset > 24);
    if (this.lastWindowButtonsVisible !== buttonsVisible) {
      this.lastWindowButtonsVisible = buttonsVisible;
      this.win.setWindowButtonVisibility(buttonsVisible);
    }

    const insets = getWindowFrameInsets(
      state.windowBezel,
      state.windowOuterCornerRadius,
      state.windowBezelWidth
    );

    const fullRect: Rectangle = { x: 0, y: 0, width: winWidth, height: winHeight };
    const offset = Math.max(0, Math.round(state.sidebarOffset));
    const content: Rectangle = {
      x: offset + insets.left,
      y: insets.top,
      width: Math.max(120, winWidth - (offset + insets.left) - insets.right),
      height: Math.max(120, winHeight - insets.top - insets.bottom)
    };

    // Layer 1: Shell fills full window
    this.setViewBounds(this.shellView, fullRect);

    // Layer 2: Active Content View(s) + optional docked Inspect API panel (or single true fullscreen HTML5 element)
    const dockedInspector =
      !state.htmlFullScreenView &&
      state.apiInspectorView &&
      state.apiInspectorDockSide &&
      state.apiInspectorDockSide !== 'detached'
        ? state.apiInspectorView
        : null;

    let pageArea: Rectangle = content;
    if (dockedInspector && state.apiInspectorDockSide && state.apiInspectorDockSide !== 'detached') {
      if (this.mountedApiInspectorView !== dockedInspector) {
        this.mountApiInspector(dockedInspector);
      }
      const split = computeDockedApiInspectorLayout(
        content,
        state.apiInspectorDockSide,
        state.apiInspectorSizeRatio ?? 0.42
      );
      pageArea = split.pageRect;
      this.setViewRadius(dockedInspector, insets.borderRadius);
      this.setViewBounds(dockedInspector, split.inspectorRect);
      this.setViewVisible(dockedInspector, true);
    } else if (this.mountedApiInspectorView) {
      this.setViewVisible(this.mountedApiInspectorView, false);
    }

    if (state.htmlFullScreenView && state.htmlFullScreenView !== state.glanceView) {
      this.setViewRadius(state.htmlFullScreenView, 0);
      this.setViewBounds(state.htmlFullScreenView, fullRect);
    } else if (this.leftView && this.rightView && this.leftView !== this.rightView) {
      const clampedRatio = Math.max(0.2, Math.min(0.8, state.splitRatio));
      const leftWidth = Math.max(120, Math.round((pageArea.width - SPLIT_GAP) * clampedRatio));
      const rightWidth = Math.max(120, pageArea.width - SPLIT_GAP - leftWidth);

      this.setViewRadius(this.leftView, insets.borderRadius);
      this.setViewBounds(this.leftView, {
        x: pageArea.x,
        y: pageArea.y,
        width: leftWidth,
        height: pageArea.height
      });
      this.setViewRadius(this.rightView, insets.borderRadius);
      this.setViewBounds(this.rightView, {
        x: pageArea.x + leftWidth + SPLIT_GAP,
        y: pageArea.y,
        width: rightWidth,
        height: pageArea.height
      });
    } else if (this.leftView) {
      this.setViewRadius(this.leftView, insets.borderRadius);
      this.setViewBounds(this.leftView, pageArea);
    } else if (this.rightView) {
      this.setViewRadius(this.rightView, insets.borderRadius);
      this.setViewBounds(this.rightView, pageArea);
    }

    // Layer 3 & 4: Overlay view + optional floating Glance WebContentsView
    const glanceView = state.glanceView;
    const peekingOnly =
      state.sidebarCollapsed &&
      (state.sidebarPeeking || state.sidebarPeekClosing) &&
      !state.overlayVisible &&
      !state.draggingResize &&
      !glanceView &&
      !state.htmlFullScreenView;
    const needOverlay =
      state.overlayVisible || state.draggingResize || Boolean(glanceView) || peekingOnly;

    if (glanceView) {
      if (this.mountedGlanceView !== glanceView) {
        this.mountGlance(glanceView);
      }

      if (state.htmlFullScreenView === glanceView) {
        const modalAboveFullscreen = state.overlayVisible || state.draggingResize;
        this.setViewRadius(glanceView, 0);
        this.setViewBounds(glanceView, fullRect);
        this.setViewVisible(glanceView, true);
        if (modalAboveFullscreen) {
          this.setViewRadius(this.overlayView, 0);
          this.setViewBounds(this.overlayView, fullRect);
          this.setViewVisible(this.overlayView, true);
          if (this.lastZMode !== 'glance-fs-over') {
            this.lastZMode = 'glance-fs-over';
            this.win.contentView.addChildView(glanceView);
            this.win.contentView.addChildView(this.overlayView);
          }
        } else {
          this.setViewVisible(this.overlayView, false);
          if (this.lastZMode !== 'glance-fs-only') {
            this.lastZMode = 'glance-fs-only';
            this.win.contentView.addChildView(glanceView);
          }
        }
        return;
      }

      const gb = computeGlanceFrame(content.width, content.height);
      const viewport: Rectangle = {
        x: content.x + gb.x + GLANCE_INSET,
        y: content.y + gb.y + gb.headerHeight,
        width: Math.max(120, gb.width - GLANCE_INSET * 2),
        height: Math.max(100, gb.height - gb.headerHeight - GLANCE_INSET)
      };

      const modalAboveGlance = state.overlayVisible || state.draggingResize;

      this.setViewRadius(this.overlayView, modalAboveGlance ? 0 : insets.borderRadius);
      this.setViewBounds(this.overlayView, modalAboveGlance ? fullRect : content);
      this.setViewVisible(this.overlayView, true);
      this.setViewRadius(glanceView, 10);
      this.setViewBounds(glanceView, viewport);
      this.setViewVisible(glanceView, true);

      const nextZMode: LayerZMode = modalAboveGlance ? 'glance-over' : 'glance-under';
      if (this.lastZMode !== nextZMode) {
        this.lastZMode = nextZMode;
        if (modalAboveGlance) {
          this.win.contentView.addChildView(glanceView);
          this.win.contentView.addChildView(this.overlayView);
        } else {
          this.win.contentView.addChildView(this.overlayView);
          this.win.contentView.addChildView(glanceView);
        }
      }
      return;
    }

    if (needOverlay) {
      this.setViewRadius(this.overlayView, 0);
      if (this.lastZMode !== 'overlay') {
        this.lastZMode = 'overlay';
        this.win.contentView.addChildView(this.overlayView);
      }
      const overlayRect =
        state.overlayType === 'find' && !state.draggingResize
          ? computeFindBarBounds(content)
          : peekingOnly
            ? (() => {
                const p = computePeekSidebarBounds(
                  winWidth,
                  winHeight,
                  state.sidebarWidth,
                  insets
                );
                return { x: p.x, y: p.y, width: p.width, height: p.height };
              })()
            : fullRect;
      this.setViewBounds(this.overlayView, overlayRect);
      this.setViewVisible(this.overlayView, true);
    } else {
      this.setViewVisible(this.overlayView, false);
    }
  }
}
