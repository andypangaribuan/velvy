import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell, type DownloadItem, type Session } from 'electron';
import type { DownloadItemInfo } from '@shared/types';

const MAX_RETAINED_DOWNLOADS = 50;
const MAX_STEM_LENGTH = 180;
const MAX_EXT_LENGTH = 24;

// Strip ASCII control characters and Unicode BiDi override/isolate spoofing code points
const UNSAFE_CONTROL_AND_BIDI_RE = /[\x00-\x1f\x7f\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Sanitizes an untrusted server-supplied download filename:
 * - strips directory components, control chars, and Unicode BiDi spoofing overrides
 * - prevents dotfiles (`.zshrc`, `.bashrc`) and traversal names (`.`, `..`)
 * - caps stem/extension length safely below macOS APFS 255-byte limits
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

  if (ext.length > MAX_EXT_LENGTH) {
    stem = cleaned;
    ext = '';
  }

  stem = stem.replace(/^\.+/, '').trim().slice(0, MAX_STEM_LENGTH).trim();
  if (!stem) {
    stem = 'download';
  }

  return `${stem}${ext}`;
}

export class DownloadManager {
  private attachedSessions = new WeakSet<Session>();
  private reservedPaths = new Set<string>();
  private downloads = new Map<
    string,
    {
      info: DownloadItemInfo;
      item: DownloadItem | null;
      isActive: boolean;
      privateWindowId: string | null;
    }
  >();

  constructor(
    private onChanged: () => void,
    private getDownloadSettings: () => { downloadDir: string; askWhereToSave: boolean } = () => ({
      downloadDir: '',
      askWhereToSave: false
    })
  ) {}

  resolveBaseDownloadDir(): string {
    const configured = this.getDownloadSettings().downloadDir?.trim();
    if (configured) {
      try {
        const resolved = path.resolve(configured);
        if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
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
      fs.existsSync(candidate) ||
      fs.existsSync(`${candidate}.crdownload`)
    ) {
      candidate = path.join(downloadsDir, `${stem} (${counter})${ext}`);
      counter += 1;
    }
    if (reserve) {
      this.reservedPaths.add(candidate);
    }
    return candidate;
  }

  private pruneCompletedDownloads(): void {
    if (this.downloads.size <= MAX_RETAINED_DOWNLOADS) return;
    const completed = Array.from(this.downloads.entries())
      .filter(([, entry]) => !entry.isActive)
      .sort((a, b) => b[1].info.startedAt - a[1].info.startedAt);

    let activeCount = 0;
    for (const entry of this.downloads.values()) {
      if (entry.isActive) activeCount += 1;
    }
    const maxCompleted = Math.max(0, MAX_RETAINED_DOWNLOADS - activeCount);
    for (const [oldId] of completed.slice(maxCompleted)) {
      this.downloads.delete(oldId);
    }
  }

  attachSession(ses: Session, opts?: { privateWindowId?: string }): void {
    if (this.attachedSessions.has(ses)) return;
    this.attachedSessions.add(ses);
    const privateWindowId = opts?.privateWindowId ?? null;

    ses.on('will-download', (_event, item) => {
      const { askWhereToSave } = this.getDownloadSettings();
      const targetPath = this.resolveUniqueDownloadPath(item.getFilename(), !askWhereToSave);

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

      this.downloads.set(id, { info, item, isActive: true, privateWindowId });
      this.pruneCompletedDownloads();
      this.onChanged();

      item.on('updated', (_e, state) => {
        const entry = this.downloads.get(id);
        if (!entry) return;
        const actualPath = item.getSavePath() || entry.info.savePath || targetPath;
        entry.info.savePath = actualPath;
        if (actualPath) {
          entry.info.filename = path.basename(actualPath);
        }
        entry.info.totalBytes = item.getTotalBytes();
        entry.info.receivedBytes = item.getReceivedBytes();
        entry.info.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        this.onChanged();
      });

      item.once('done', (_e, state) => {
        if (!askWhereToSave) {
          this.reservedPaths.delete(targetPath);
        }
        const entry = this.downloads.get(id);
        if (!entry) return;
        entry.isActive = false;
        entry.item = null;
        const actualPath = item.getSavePath() || entry.info.savePath || targetPath;
        entry.info.savePath = actualPath;
        if (actualPath) {
          entry.info.filename = path.basename(actualPath);
        }
        entry.info.receivedBytes = item.getReceivedBytes();
        entry.info.totalBytes = item.getTotalBytes() || item.getReceivedBytes();
        entry.info.state =
          state === 'completed'
            ? 'completed'
            : state === 'cancelled'
              ? 'cancelled'
              : 'interrupted';
        this.pruneCompletedDownloads();
        this.onChanged();
      });
    });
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
    this.onChanged();
  }

  clearForPrivateWindow(windowId: string): void {
    let changed = false;
    for (const [id, entry] of this.downloads) {
      if (entry.privateWindowId === windowId) {
        if (entry.isActive && entry.item) {
          try {
            entry.item.cancel();
          } catch {
            // ignore
          }
        }
        this.downloads.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.onChanged();
    }
  }
}
