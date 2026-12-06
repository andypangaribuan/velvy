import type { GlanceBounds } from './types';

export const GLANCE_HEADER_HEIGHT = 40;
export const GLANCE_INSET = 4;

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
