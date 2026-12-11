import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell, type DownloadItem, type Session } from 'electron';
import type { DownloadItemInfo } from '@shared/types';

const MAX_RETAINED_DOWNLOADS_PER_SCOPE = 50;
const MAX_STEM_UTF8_BYTES = 180;
const MAX_EXT_UTF8_BYTES = 24;
const PROGRESS_THROTTLE_MS = 150;

// Strip ASCII control characters and Unicode BiDi override/isolate spoofing code points
const UNSAFE_CONTROL_AND_BIDI_RE = /[\x00-\x1f\x7f\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Truncates a string to at most `maxBytes` UTF-8 bytes without splitting surrogate pairs.
 */
function truncateUtf8Bytes(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input;
  let result = '';
  let bytes = 0;
  for (const ch of input) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > maxBytes) break;
    result += ch;
    bytes += chBytes;
  }
  return result;
}

function pathExistsIncludingSymlinks(targetPath: string): boolean {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sanitizes an untrusted server-supplied download filename:
 * - strips directory components, control chars, and Unicode BiDi spoofing overrides
 * - prevents dotfiles (`.zshrc`, `.bashrc`) and traversal names (`.`, `..`)
 * - caps stem/extension UTF-8 byte lengths safely below macOS APFS 255-byte limits
 */
export function sanitizeDownloadFilename(rawFilename: string): string {
  const base = path.basename((rawFilename || '').replace(/\\/g, '/'));
  const cleaned = base
    .replace(UNSAFE_CONTROL_AND_BIDI_RE, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'download';
  }

  let ext = path.extname(cleaned);
  let stem = ext ? cleaned.slice(0, -ext.length) : cleaned;

  if (Buffer.byteLength(ext, 'utf8') > MAX_EXT_UTF8_BYTES) {
    stem = cleaned;
    ext = '';
  }

  stem = truncateUtf8Bytes(stem.replace(/^\.+/, '').trim(), MAX_STEM_UTF8_BYTES).trim();
  if (!stem) {
    stem = 'download';
  }

  return `${stem}${ext}`;
}

export class DownloadManager {
  private sessionListeners = new Map<
    Session,
    (event: Electron.Event, item: DownloadItem, webContents: Electron.WebContents) => void
  >();
  private reservedPaths = new Set<string>();
  private downloads = new Map<
    string,
    {
      info: DownloadItemInfo;
      item: DownloadItem | null;
      isActive: boolean;
      privateWindowId: string | null;
      reservedPath: string | null;
    }
  >();
  private lastNotifyByScope = new Map<string, number>();
  private pendingNotifyTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private onChanged: (privateWindowId?: string | null) => void,
    private getDownloadSettings: () => { downloadDir: string; askWhereToSave: boolean } = () => ({
      downloadDir: '',
      askWhereToSave: false
    })
  ) {}

  private notifyScope(privateWindowId: string | null, immediate = true): void {
    const key = privateWindowId ?? '__normal__';
    if (immediate) {
      const pending = this.pendingNotifyTimers.get(key);
      if (pending) {
        clearTimeout(pending);
        this.pendingNotifyTimers.delete(key);
      }
      this.lastNotifyByScope.set(key, Date.now());
      this.onChanged(privateWindowId);
      return;
    }

    const now = Date.now();
    const last = this.lastNotifyByScope.get(key) ?? 0;
    const elapsed = now - last;
    if (elapsed >= PROGRESS_THROTTLE_MS) {
      this.lastNotifyByScope.set(key, now);
      this.onChanged(privateWindowId);
      return;
    }

    if (!this.pendingNotifyTimers.has(key)) {
      const timer = setTimeout(() => {
        this.pendingNotifyTimers.delete(key);
        this.lastNotifyByScope.set(key, Date.now());
        this.onChanged(privateWindowId);
      }, PROGRESS_THROTTLE_MS - elapsed);
      this.pendingNotifyTimers.set(key, timer);
    }
  }

  resolveBaseDownloadDir(): string {
    const configured = this.getDownloadSettings().downloadDir?.trim();
    if (configured) {
      try {
        const resolved = path.resolve(configured);
        if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
          fs.accessSync(resolved, fs.constants.W_OK);
          return resolved;
        }
      } catch {
        // fallback to system Downloads directory
      }
    }
    return path.resolve(app.getPath('downloads'));
  }

  private resolveUniqueDownloadPath(filename: string, reserve: boolean): string {
    const downloadsDir = this.resolveBaseDownloadDir();
    const safeName = sanitizeDownloadFilename(filename);
    const ext = path.extname(safeName);
    const stem = ext ? safeName.slice(0, -ext.length) : safeName;

    let candidate = path.join(downloadsDir, safeName);
    let counter = 1;
    while (
      path.dirname(candidate) !== downloadsDir ||
      this.reservedPaths.has(candidate) ||
      pathExistsIncludingSymlinks(candidate) ||
      pathExistsIncludingSymlinks(`${candidate}.crdownload`)
    ) {
      candidate = path.join(downloadsDir, `${stem} (${counter})${ext}`);
      counter += 1;
    }
    if (reserve) {
      this.reservedPaths.add(candidate);
    }
    return candidate;
  }

  private pruneCompletedDownloadsForScope(privateWindowId: string | null): void {
    const scopedEntries = Array.from(this.downloads.entries()).filter(
      ([, entry]) => entry.privateWindowId === privateWindowId
    );
    if (scopedEntries.length <= MAX_RETAINED_DOWNLOADS_PER_SCOPE) return;

    const completed = scopedEntries
      .filter(([, entry]) => !entry.isActive)
      .sort((a, b) => b[1].info.startedAt - a[1].info.startedAt);

    let activeCount = 0;
    for (const [, entry] of scopedEntries) {
      if (entry.isActive) activeCount += 1;
    }
    const maxCompleted = Math.max(0, MAX_RETAINED_DOWNLOADS_PER_SCOPE - activeCount);
    for (const [oldId] of completed.slice(maxCompleted)) {
      this.downloads.delete(oldId);
    }
  }

  attachSession(ses: Session, opts?: { privateWindowId?: string }): void {
    if (this.sessionListeners.has(ses)) return;
    const privateWindowId = opts?.privateWindowId ?? null;

    const listener = (_event: Electron.Event, item: DownloadItem): void => {
      const { askWhereToSave } = this.getDownloadSettings();
      const targetPath = this.resolveUniqueDownloadPath(item.getFilename(), !askWhereToSave);
      const reservedPath = askWhereToSave ? null : targetPath;

      if (askWhereToSave) {
        // Show native macOS Save As dialog pre-filled with our sanitized filename & configured folder
        item.setSaveDialogOptions({
          title: 'Save File As',
          defaultPath: targetPath
        });
      } else {
        // Save directly to configured download folder (auto-deduplicated like Chrome/Arc)
        item.setSavePath(targetPath);
      }

      const id = crypto.randomUUID();
      const info: DownloadItemInfo = {
        id,
        filename: path.basename(targetPath),
        url: item.getURL(),
        savePath: askWhereToSave ? '' : targetPath,
        totalBytes: item.getTotalBytes(),
        receivedBytes: item.getReceivedBytes(),
        state: 'progressing',
        startedAt: Date.now()
      };

      this.downloads.set(id, { info, item, isActive: true, privateWindowId, reservedPath });
      this.pruneCompletedDownloadsForScope(privateWindowId);
      this.notifyScope(privateWindowId, true);

      item.on('updated', (_e, state) => {
        const entry = this.downloads.get(id);
        if (!entry) return;
        const actualPath =
          item.getSavePath() || entry.info.savePath || (askWhereToSave ? '' : targetPath);
        entry.info.savePath = actualPath;
        if (actualPath) {
          entry.info.filename = path.basename(actualPath);
        }
        entry.info.totalBytes = item.getTotalBytes();
        entry.info.receivedBytes = item.getReceivedBytes();
        const prevState = entry.info.state;
        entry.info.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        this.notifyScope(privateWindowId, prevState !== entry.info.state);
      });

      item.once('done', (_e, state) => {
        if (reservedPath) {
          this.reservedPaths.delete(reservedPath);
        }
        const entry = this.downloads.get(id);
        if (!entry) return;
        entry.isActive = false;
        entry.item = null;
        entry.reservedPath = null;
        if (state === 'cancelled') {
          entry.info.savePath = '';
        } else {
          const actualPath =
            item.getSavePath() || entry.info.savePath || (askWhereToSave ? '' : targetPath);
          entry.info.savePath = actualPath;
          if (actualPath) {
            entry.info.filename = path.basename(actualPath);
          }
        }
        entry.info.receivedBytes = item.getReceivedBytes();
        entry.info.totalBytes = item.getTotalBytes() || item.getReceivedBytes();
        entry.info.state =
          state === 'completed'
            ? 'completed'
            : state === 'cancelled'
              ? 'cancelled'
              : 'interrupted';
        this.pruneCompletedDownloadsForScope(privateWindowId);
        this.notifyScope(privateWindowId, true);
      });
    };

    this.sessionListeners.set(ses, listener);
    ses.on('will-download', listener);
  }

  detachSession(ses: Session): void {
    const listener = this.sessionListeners.get(ses);
    if (!listener) return;
    this.sessionListeners.delete(ses);
    try {
      ses.removeListener('will-download', listener);
    } catch {
      // session may already be destroyed
    }
  }

  list(privateWindowId: string | null = null): DownloadItemInfo[] {
    return Array.from(this.downloads.values())
      .filter((d) => d.privateWindowId === privateWindowId)
      .map((d) => ({ ...d.info }))
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 30);
  }

  open(id: string, privateWindowId: string | null = null): void {
    const entry = this.downloads.get(id);
    if (
      entry &&
      entry.privateWindowId === privateWindowId &&
      entry.info.state === 'completed' &&
      entry.info.savePath
    ) {
      void shell.openPath(entry.info.savePath);
    }
  }

  reveal(id: string, privateWindowId: string | null = null): void {
    const entry = this.downloads.get(id);
    if (entry && entry.privateWindowId === privateWindowId && entry.info.savePath) {
      shell.showItemInFolder(entry.info.savePath);
    }
  }

  cancel(id: string, privateWindowId: string | null = null): void {
    const entry = this.downloads.get(id);
    if (entry && entry.privateWindowId === privateWindowId && entry.isActive && entry.item) {
      try {
        entry.item.cancel();
      } catch {
        // download may have just finished
      }
    }
  }

  clearCompleted(privateWindowId: string | null = null): void {
    for (const [id, entry] of this.downloads) {
      if (!entry.isActive && entry.privateWindowId === privateWindowId) {
        this.downloads.delete(id);
      }
    }
    this.notifyScope(privateWindowId, true);
  }

  clearForPrivateWindow(windowId: string): void {
    const pending = this.pendingNotifyTimers.get(windowId);
    if (pending) {
      clearTimeout(pending);
      this.pendingNotifyTimers.delete(windowId);
    }
    this.lastNotifyByScope.delete(windowId);

    for (const [id, entry] of this.downloads) {
      if (entry.privateWindowId === windowId) {
        if (entry.reservedPath) {
          this.reservedPaths.delete(entry.reservedPath);
        }
        if (entry.isActive && entry.item) {
          try {
            entry.item.cancel();
          } catch {
            // ignore
          }
        }
        this.downloads.delete(id);
      }
    }
  }
}
