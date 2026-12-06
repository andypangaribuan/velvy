import type { BaseWindow, Rectangle, WebContentsView } from 'electron';
import { computeGlanceFrame, GLANCE_INSET } from '@shared/layout';
import type { GlanceBounds } from '@shared/types';

export const FRAME_PADDING = 0;
export const SPLIT_GAP = 4;
export const SIDEBAR_HANDLE_GAP = 0;

export interface LayoutState {
  sidebarCollapsed: boolean;
  sidebarPeeking: boolean;
  sidebarWidth: number;
  sidebarOffset: number; // Animated current width: 0 .. sidebarWidth
  splitRatio: number; // 0.2 .. 0.8
  overlayVisible: boolean;
  draggingResize: boolean;
  glanceView: WebContentsView | null;
  htmlFullScreenView: WebContentsView | null;
}

export class LayoutManager {
  private shellView: WebContentsView;
  private overlayView: WebContentsView;
  private leftView: WebContentsView | null = null;
  private rightView: WebContentsView | null = null;
  private mountedViews = new Set<WebContentsView>();
  private mountedGlanceView: WebContentsView | null = null;
  private lastWindowButtonsVisible: boolean | null = null;

  constructor(
    private win: BaseWindow,
    shellView: WebContentsView,
    overlayView: WebContentsView
  ) {
    this.shellView = shellView;
    this.overlayView = overlayView;

    this.win.contentView.addChildView(this.shellView);
    this.win.contentView.addChildView(this.overlayView);
    this.overlayView.setVisible(false);
  }

  ensureMounted(view: WebContentsView): void {
    if (this.win.isDestroyed()) return;
    if (this.mountedViews.has(view)) return;
    this.mountedViews.add(view);
    view.setBorderRadius(0);
    view.setVisible(false);
    this.win.contentView.addChildView(view);
    // Keep overlayView (and active glanceView, if any) above tab content views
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
    view.setBorderRadius(10);
    view.setVisible(false);
    this.win.contentView.addChildView(view);
  }

  unmountGlance(view: WebContentsView): void {
    if (this.mountedGlanceView === view) {
      this.mountedGlanceView = null;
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

  setActiveViews(left: WebContentsView | null, right: WebContentsView | null, state: LayoutState): void {
    if (this.win.isDestroyed()) return;
    if (left) this.ensureMounted(left);
    if (right) this.ensureMounted(right);

    for (const view of this.mountedViews) {
      const shouldShow = state.htmlFullScreenView
        ? view === state.htmlFullScreenView
        : view === left || view === right;
      view.setVisible(shouldShow);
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
    const offset = Math.max(0, Math.round(state.sidebarOffset));

    const x = offset > 0 ? offset + SIDEBAR_HANDLE_GAP : FRAME_PADDING;
    const y = FRAME_PADDING;
    const width = Math.max(120, winWidth - x - FRAME_PADDING);
    const height = Math.max(120, winHeight - y - FRAME_PADDING);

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

    // Layer 1: Shell fills full window
    this.shellView.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight });

    // Layer 2: Active Content View(s) (or single true fullscreen HTML5 video/element)
    if (state.htmlFullScreenView && state.htmlFullScreenView !== state.glanceView) {
      state.htmlFullScreenView.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight });
    } else {
      const content = this.getContentAreaBounds(state);
      if (this.leftView && this.rightView && this.leftView !== this.rightView) {
        const clampedRatio = Math.max(0.2, Math.min(0.8, state.splitRatio));
        const leftWidth = Math.max(120, Math.round((content.width - SPLIT_GAP) * clampedRatio));
        const rightWidth = Math.max(120, content.width - SPLIT_GAP - leftWidth);

        this.leftView.setBounds({
          x: content.x,
          y: content.y,
          width: leftWidth,
          height: content.height
        });
        this.rightView.setBounds({
          x: content.x + leftWidth + SPLIT_GAP,
          y: content.y,
          width: rightWidth,
          height: content.height
        });
      } else if (this.leftView) {
        this.leftView.setBounds(content);
      } else if (this.rightView) {
        this.rightView.setBounds(content);
      }
    }

    // Layer 3 & 4: Overlay view + optional floating Glance WebContentsView
    const glanceView = state.glanceView;
    const needOverlay = state.overlayVisible || state.draggingResize || Boolean(glanceView);

    if (glanceView) {
      if (this.mountedGlanceView !== glanceView) {
        this.mountGlance(glanceView);
      }

      if (state.htmlFullScreenView === glanceView) {
        // HTML5 fullscreen video inside Glance occupies entire window,
        // unless a modal overlay (e.g. Cert/Auth/Permission prompt, Command Bar) needs to float on top
        const modalAboveFullscreen = state.overlayVisible || state.draggingResize;
        glanceView.setBorderRadius(0);
        glanceView.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight });
        glanceView.setVisible(true);
        if (modalAboveFullscreen) {
          this.overlayView.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight });
          this.overlayView.setVisible(true);
          this.win.contentView.addChildView(glanceView);
          this.win.contentView.addChildView(this.overlayView);
        } else {
          this.overlayView.setVisible(false);
          this.win.contentView.addChildView(glanceView);
        }
        return;
      }

      const content = this.getContentAreaBounds(state);
      const gb = computeGlanceFrame(content.width, content.height);
      const viewport: Rectangle = {
        x: content.x + gb.x + GLANCE_INSET,
        y: content.y + gb.y + gb.headerHeight,
        width: Math.max(120, gb.width - GLANCE_INSET * 2),
        height: Math.max(100, gb.height - gb.headerHeight - GLANCE_INSET)
      };

      // When a modal overlay (Command Bar, Settings, Cert/Auth/Permission, Find) or resize drag
      // is active, overlayView covers the full window ABOVE glanceView.
      // During normal Glance viewing, overlayView covers ONLY the content area (right of the sidebar)
      // so the sidebar stays bright, uncovered, and fully interactive (including Hover-to-Peek)!
      const modalAboveGlance = state.overlayVisible || state.draggingResize;

      this.overlayView.setBounds(
        modalAboveGlance ? { x: 0, y: 0, width: winWidth, height: winHeight } : content
      );
      this.overlayView.setVisible(true);
      glanceView.setBorderRadius(10);
      glanceView.setBounds(viewport);
      glanceView.setVisible(true);

      if (modalAboveGlance) {
        this.win.contentView.addChildView(glanceView);
        this.win.contentView.addChildView(this.overlayView);
      } else {
        this.win.contentView.addChildView(this.overlayView);
        this.win.contentView.addChildView(glanceView);
      }
      return;
    }

    if (needOverlay) {
      // Ensure overlay stays top-most above all content views
      this.win.contentView.addChildView(this.overlayView);
      this.overlayView.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight });
      this.overlayView.setVisible(true);
    } else {
      this.overlayView.setVisible(false);
    }
  }
}
