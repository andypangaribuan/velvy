import {
  DEFAULT_WINDOW_BEZEL_WIDTH,
  MAX_WINDOW_BEZEL_WIDTH,
  MIN_WINDOW_BEZEL_WIDTH,
  type GlanceBounds
} from './types';

export { DEFAULT_WINDOW_BEZEL_WIDTH, MAX_WINDOW_BEZEL_WIDTH, MIN_WINDOW_BEZEL_WIDTH };

export const GLANCE_HEADER_HEIGHT = 40;
export const GLANCE_INSET = 4;
export const FIND_BAR_WIDTH = 448;
export const FIND_BAR_HEIGHT = 104;
export const PEEK_SIDEBAR_SHADOW_PAD = 28;
export const PEEK_SIDEBAR_EDGE_MARGIN = 6;

export const WINDOW_BEZEL_WIDTH = DEFAULT_WINDOW_BEZEL_WIDTH;
export const WINDOW_BEZEL_TOP = WINDOW_BEZEL_WIDTH;
export const WINDOW_BEZEL_SIDE = WINDOW_BEZEL_WIDTH;
export const WINDOW_BEZEL_BOTTOM = WINDOW_BEZEL_WIDTH;
export const MACOS_WINDOW_OUTER_RADIUS = 16; // macOS 26+ (Tahoe/27) native NSWindow corner radius
export const MACOS_LEGACY_WINDOW_OUTER_RADIUS = 12; // macOS 13–15 (Ventura–Sequoia)
export const WINDOW_BEZEL_MIN_INNER_RADIUS = 4;
export const SPLIT_GAP = 4;

export interface WindowFrameInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
  borderRadius: number;
}

export function clampWindowBezelWidth(width: number): number {
  if (typeof width !== 'number' || !Number.isFinite(width)) {
    return DEFAULT_WINDOW_BEZEL_WIDTH;
  }
  return Math.max(MIN_WINDOW_BEZEL_WIDTH, Math.min(MAX_WINDOW_BEZEL_WIDTH, Math.round(width)));
}

/**
 * Apple HIG concentric corner radius principle:
 *   innerRadius = outerRadius - bezelInset
 * Keeps the bezel thickness mathematically uniform around every 90° window corner
 * (sharing the exact center of curvature with the native macOS NSWindow).
 */
export function computeConcentricRadius(
  outerRadius: number,
  inset: number,
  minRadius = WINDOW_BEZEL_MIN_INNER_RADIUS
): number {
  return Math.max(minRadius, Math.round(outerRadius - inset));
}

/**
 * Shared frame geometry for Velvy's configurable Window Bezel ("With Bezel" vs "Bezel-less").
 * Used identically by LayoutManager (Main Process), ShellApp, and OverlayApp so native
 * WebContentsViews, CSS frame chrome, and Split View drag math stay pixel-aligned.
 */
export function getWindowFrameInsets(
  windowBezel: boolean,
  outerCornerRadius = MACOS_WINDOW_OUTER_RADIUS,
  bezelWidth = DEFAULT_WINDOW_BEZEL_WIDTH
): WindowFrameInsets {
  if (!windowBezel) {
    return { top: 0, right: 0, bottom: 0, left: 0, borderRadius: 0 };
  }
  const width = clampWindowBezelWidth(bezelWidth);
  return {
    top: width,
    right: width,
    bottom: width,
    left: width,
    borderRadius: computeConcentricRadius(outerCornerRadius, width)
  };
}

/**
 * Deterministic pixel frame for the floating Glance card inside the content area.
 * Shared between LayoutManager (Main Process) and GlanceOverlay (Renderer) so both
 * stay pixel-aligned at 120Hz during window resize and sidebar slide animations.
 */
export function computeGlanceFrame(
  containerWidth: number,
  containerHeight: number
): GlanceBounds {
  const availW = Math.max(360, containerWidth);
  const availH = Math.max(300, containerHeight);

  const marginX = Math.max(24, Math.round(availW * 0.06));
  const marginY = Math.max(24, Math.round(availH * 0.06));

  const width = Math.max(340, Math.min(1240, availW - marginX * 2));
  const height = Math.max(280, Math.min(880, availH - marginY * 2));

  const x = Math.max(8, Math.round((containerWidth - width) / 2));
  const y = Math.max(8, Math.round((containerHeight - height) / 2));

  return {
    x,
    y,
    width,
    height,
    headerHeight: GLANCE_HEADER_HEIGHT
  };
}

/**
 * Compact top-right floating bounds for the Find Bar (`Cmd+F`) inside the
 * content area so Layer 3 never blocks trackpad/wheel scrolling or mouse clicks
 * on the webpage underneath.
 */
export function computeFindBarBounds(content: {
  x: number;
  y: number;
  width: number;
  height: number;
}): { x: number; y: number; width: number; height: number } {
  const width = Math.min(FIND_BAR_WIDTH, Math.max(240, content.width));
  const height = Math.min(FIND_BAR_HEIGHT, Math.max(64, content.height));
  return {
    x: content.x + Math.max(0, content.width - width),
    y: content.y,
    width,
    height
  };
}

export interface PeekSidebarBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  cardLeft: number;
  cardTop: number;
  cardBottom: number;
  cardWidth: number;
  cardRadius: number;
}

/**
 * Compact left-edge floating bounds for the Hover-to-Peek Sidebar rendered in
 * Layer 3 (`overlayView` / `overlay_web_view_`) ABOVE Layer 2 web views so the
 * webpage underneath NEVER resizes or reflows when hovering to peek.
 */
export function computePeekSidebarBounds(
  winWidth: number,
  winHeight: number,
  sidebarWidth: number,
  insets: WindowFrameInsets
): PeekSidebarBounds {
  const cardLeft =
    insets.left > 0
      ? Math.min(8, Math.max(PEEK_SIDEBAR_EDGE_MARGIN, insets.left))
      : PEEK_SIDEBAR_EDGE_MARGIN;
  const cardTop =
    insets.top > 0
      ? Math.min(8, Math.max(PEEK_SIDEBAR_EDGE_MARGIN, insets.top))
      : PEEK_SIDEBAR_EDGE_MARGIN;
  const cardBottom =
    insets.bottom > 0
      ? Math.min(8, Math.max(PEEK_SIDEBAR_EDGE_MARGIN, insets.bottom))
      : PEEK_SIDEBAR_EDGE_MARGIN;
  const cardWidth = Math.max(190, Math.min(400, Math.round(sidebarWidth)));
  const width = Math.min(Math.max(0, winWidth), cardLeft + cardWidth + PEEK_SIDEBAR_SHADOW_PAD);
  const height = Math.max(120, winHeight);
  const cardRadius = insets.borderRadius > 0 ? Math.max(10, insets.borderRadius) : 12;
  return {
    x: 0,
    y: 0,
    width,
    height,
    cardLeft,
    cardTop,
    cardBottom,
    cardWidth,
    cardRadius
  };
}

export interface RectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Splits `content` between the inspected web page(s) and a docked Inspect API panel
 * on the right, bottom, or left with a clean `gap` divider.
 */
export function computeDockedApiInspectorLayout(
  content: RectBounds,
  dockSide: 'right' | 'bottom' | 'left',
  sizeRatio: number,
  gap = SPLIT_GAP
): { pageRect: RectBounds; inspectorRect: RectBounds } {
  const clamped = Math.max(0.2, Math.min(0.78, Number.isFinite(sizeRatio) ? sizeRatio : 0.42));
  if (dockSide === 'bottom') {
    const availH = Math.max(240, content.height - gap);
    const minInsp = Math.min(180, Math.floor(availH / 2));
    const minPage = Math.min(160, Math.floor(availH / 2));
    const inspH = Math.max(minInsp, Math.min(availH - minPage, Math.round(availH * clamped)));
    const pageH = Math.max(100, content.height - gap - inspH);
    return {
      pageRect: { x: content.x, y: content.y, width: content.width, height: pageH },
      inspectorRect: { x: content.x, y: content.y + pageH + gap, width: content.width, height: inspH }
    };
  }

  const availW = Math.max(280, content.width - gap);
  const minInsp = Math.min(280, Math.floor(availW / 2));
  const minPage = Math.min(220, Math.floor(availW / 2));
  const inspW = Math.max(minInsp, Math.min(availW - minPage, Math.round(availW * clamped)));
  const pageW = Math.max(120, content.width - gap - inspW);
  if (dockSide === 'left') {
    return {
      inspectorRect: { x: content.x, y: content.y, width: inspW, height: content.height },
      pageRect: { x: content.x + inspW + gap, y: content.y, width: pageW, height: content.height }
    };
  }
  return {
    pageRect: { x: content.x, y: content.y, width: pageW, height: content.height },
    inspectorRect: { x: content.x + pageW + gap, y: content.y, width: inspW, height: content.height }
  };
}
