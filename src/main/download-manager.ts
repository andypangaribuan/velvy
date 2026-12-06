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
    { info: DownloadItemInfo; item: DownloadItem | null; isActive: boolean }
  >();

  constructor(private onChanged: () => void) {}

  private resolveUniqueDownloadPath(filename: string): string {
    const downloadsDir = path.resolve(app.getPath('downloads'));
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
    this.reservedPaths.add(candidate);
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

  attachSession(ses: Session): void {
    if (this.attachedSessions.has(ses)) return;
    this.attachedSessions.add(ses);

    ses.on('will-download', (_event, item) => {
      // Save directly to ~/Downloads (auto-deduplicated like Chrome/Arc) without blocking Save-As modal
      const targetPath = this.resolveUniqueDownloadPath(item.getFilename());
      item.setSavePath(targetPath);

      const id = crypto.randomUUID();
      const info: DownloadItemInfo = {
        id,
        filename: path.basename(targetPath),
        url: item.getURL(),
        savePath: targetPath,
        totalBytes: item.getTotalBytes(),
        receivedBytes: item.getReceivedBytes(),
        state: 'progressing',
        startedAt: Date.now()
      };

      this.downloads.set(id, { info, item, isActive: true });
      this.pruneCompletedDownloads();
      this.onChanged();

      item.on('updated', (_e, state) => {
        const entry = this.downloads.get(id);
        if (!entry) return;
        entry.info.savePath = item.getSavePath() || targetPath;
        entry.info.totalBytes = item.getTotalBytes();
        entry.info.receivedBytes = item.getReceivedBytes();
        entry.info.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        this.onChanged();
      });

      item.once('done', (_e, state) => {
        this.reservedPaths.delete(targetPath);
        const entry = this.downloads.get(id);
        if (!entry) return;
        entry.isActive = false;
        entry.item = null;
        entry.info.savePath = item.getSavePath() || targetPath;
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

  list(): DownloadItemInfo[] {
    return Array.from(this.downloads.values())
      .map((d) => ({ ...d.info }))
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 30);
  }

  open(id: string): void {
    const entry = this.downloads.get(id);
    if (entry && entry.info.state === 'completed' && entry.info.savePath) {
      void shell.openPath(entry.info.savePath);
    }
  }

  reveal(id: string): void {
    const entry = this.downloads.get(id);
    if (entry?.info.savePath) {
      shell.showItemInFolder(entry.info.savePath);
    }
  }

  cancel(id: string): void {
    const entry = this.downloads.get(id);
    if (entry && entry.isActive && entry.item) {
      try {
        entry.item.cancel();
      } catch {
        // download may have just finished
      }
    }
  }

  clearCompleted(): void {
    for (const [id, entry] of this.downloads) {
      if (!entry.isActive) {
        this.downloads.delete(id);
      }
    }
    this.onChanged();
  }
}
