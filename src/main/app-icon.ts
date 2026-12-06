import fs from 'node:fs';
import path from 'node:path';
import { app, nativeImage } from 'electron';
import { APP_ICON_IDS, DEFAULT_APP_ICON, type AppIconId } from '@shared/types';

export function isValidAppIconId(value: unknown): value is AppIconId {
  return typeof value === 'string' && (APP_ICON_IDS as readonly string[]).includes(value);
}

export function normalizeAppIconId(value: unknown): AppIconId {
  return isValidAppIconId(value) ? value : DEFAULT_APP_ICON;
}

export function resolveAppIconPath(iconId: AppIconId): string | null {
  const filename = `${iconId}.png`;
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'icons', filename),
    path.resolve(__dirname, '../../resources/icons', filename)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Applies the user's chosen Velvy icon to the macOS Dock & Application Switcher immediately.
 * Works identically in `npm run dev` and inside packaged `Velvy.app` (`app.asar`).
 */
export function applyMacDockIcon(iconId: AppIconId): boolean {
  if (process.platform !== 'darwin' || !app.dock) return false;
  const safeId = normalizeAppIconId(iconId);
  const iconPath = resolveAppIconPath(safeId);
  if (!iconPath) return false;
  try {
    const buffer = fs.readFileSync(iconPath);
    const img = nativeImage.createFromBuffer(buffer);
    if (img.isEmpty()) return false;
    app.dock.setIcon(img);
    return true;
  } catch (err) {
    console.error('[velvy] Failed to update macOS Dock icon:', err);
    return false;
  }
}
