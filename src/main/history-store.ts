import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HistoryClearRange, HistoryEntry, HistoryQueryResult } from '@shared/types';
import { VELVY_CONFIG_DIR } from './config-store';

export const VELVY_HISTORY_PATH = path.join(VELVY_CONFIG_DIR, 'history.json');

const MAX_HISTORY_ENTRIES = 5000;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const METADATA_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const FLUSH_DEBOUNCE_MS = 2500;
const MAX_URL_LEN = 4096;
const MAX_TITLE_LEN = 512;
const MAX_FAVICON_LEN = 2048;

interface HistoryFilePayload {
  schemaVersion: 1;
  entries: HistoryEntry[];
}

interface InternalHistoryEntry extends HistoryEntry {
  visitedAtMs: number;
}

function isRecordableUrl(url: string): boolean {
  if (!url || url.length > MAX_URL_LEN) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Keeps only compact, safe favicons (small `data:image/` icons or short URLs <= 2 KB)
 * so huge inline SVG/PNG data URLs never bloat `history.json`.
 */
function sanitizeHistoryFavicon(favicon?: string): string | undefined {
  if (typeof favicon !== 'string') return undefined;
  const trimmed = favicon.trim();
  if (!trimmed || trimmed.length > MAX_FAVICON_LEN) return undefined;
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  ) {
    return trimmed;
  }
  return undefined;
}

export function getHistoryRangeCutoffMs(range: HistoryClearRange, nowMs = Date.now()): number | null {
  switch (range) {
    case 'hour':
      return nowMs - 60 * 60 * 1000;
    case 'today': {
      const startOfDay = new Date(nowMs);
      startOfDay.setHours(0, 0, 0, 0);
      return startOfDay.getTime();
    }
    case 'week':
      return nowMs - 7 * 24 * 60 * 60 * 1000;
    case 'all':
      return null;
  }
}

export class HistoryStore {
  private entries: InternalHistoryEntry[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private writeChain: Promise<void> = Promise.resolve();
  private dirEnsured = false;

  constructor() {
    this.entries = this.load();
  }

  private load(): InternalHistoryEntry[] {
    if (!fs.existsSync(VELVY_HISTORY_PATH)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(VELVY_HISTORY_PATH, 'utf8')) as Partial<HistoryFilePayload>;
      if (!Array.isArray(raw.entries)) return [];
      const loaded: InternalHistoryEntry[] = [];
      for (const e of raw.entries) {
        if (!e || typeof e !== 'object') continue;
        if (typeof e.id !== 'string' || !e.id) continue;
        if (typeof e.url !== 'string' || !isRecordableUrl(e.url)) continue;
        if (typeof e.visitedAt !== 'string') continue;
        const ts = Date.parse(e.visitedAt);
        const visitedAtMs = Number.isNaN(ts) ? 0 : ts;
        loaded.push({
          id: e.id,
          url: e.url,
          title:
            typeof e.title === 'string' && e.title.trim()
              ? e.title.trim().slice(0, MAX_TITLE_LEN)
              : e.url.slice(0, MAX_TITLE_LEN),
          favicon: sanitizeHistoryFavicon(e.favicon),
          spaceId: typeof e.spaceId === 'string' && e.spaceId ? e.spaceId : 'space-work',
          visitedAt: e.visitedAt,
          visitedAtMs
        });
        if (loaded.length >= MAX_HISTORY_ENTRIES) break;
      }
      return loaded;
    } catch (err) {
      console.error('[velvy] Failed to read history.json, starting empty:', err);
      return [];
    }
  }

  private serializePayload(): string {
    const payload: HistoryFilePayload = {
      schemaVersion: 1,
      entries: this.entries.map(({ id, url, title, favicon, spaceId, visitedAt }) =>
        favicon
          ? { id, url, title, favicon, spaceId, visitedAt }
          : { id, url, title, spaceId, visitedAt }
      )
    };
    // Compact JSON avoids 2-3x whitespace bloat & keeps Main Process serialization fast
    return `${JSON.stringify(payload)}\n`;
  }

  private ensureDirSync(): void {
    if (this.dirEnsured) return;
    fs.mkdirSync(VELVY_CONFIG_DIR, { recursive: true });
    this.dirEnsured = true;
  }

  private writeAtomicSync(): void {
    const content = this.serializePayload();
    const tmpPath = `${VELVY_HISTORY_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      this.ensureDirSync();
      fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, VELVY_HISTORY_PATH);
      this.dirty = false;
    } catch (err) {
      // Retry once if directory was removed externally
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.dirEnsured = false;
        try {
          this.ensureDirSync();
          fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
          fs.renameSync(tmpPath, VELVY_HISTORY_PATH);
          this.dirty = false;
          return;
        } catch {
          // fall through to cleanup
        }
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      console.error('[velvy] Failed to write history.json:', err);
    }
  }

  private flushAsync(): void {
    const content = this.serializePayload();
    this.dirty = false;
    const job = this.writeChain.then(async () => {
      const tmpPath = `${VELVY_HISTORY_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        if (!this.dirEnsured) {
          await fs.promises.mkdir(VELVY_CONFIG_DIR, { recursive: true });
          this.dirEnsured = true;
        }
        await fs.promises.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
        await fs.promises.rename(tmpPath, VELVY_HISTORY_PATH);
      } catch (err) {
        try {
          await fs.promises.unlink(tmpPath);
        } catch {
          // ignore
        }
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          this.dirEnsured = false;
        }
        console.error('[velvy] Failed async history.json flush:', err);
      }
    });
    this.writeChain = job.catch(() => {});
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.dirty) {
        this.flushAsync();
      }
    }, FLUSH_DEBOUNCE_MS);
  }

  flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.dirty || !fs.existsSync(VELVY_HISTORY_PATH)) {
      if (this.dirty || this.entries.length > 0) {
        this.writeAtomicSync();
      }
    }
  }

  record(input: { url: string; title?: string; favicon?: string; spaceId: string }): void {
    const url = input.url.trim();
    if (!isRecordableUrl(url)) return;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanTitle = ((input.title || '').trim() || url).slice(0, MAX_TITLE_LEN);
    const cleanFavicon = sanitizeHistoryFavicon(input.favicon);

    // Entries are sorted newest-first — stop immediately once outside the 5-minute dedupe window (O(1) typical)
    let recentIdx = -1;
    for (let i = 0; i < this.entries.length; i += 1) {
      const e = this.entries[i];
      if (nowMs - e.visitedAtMs > DEDUPE_WINDOW_MS) break;
      if (e.url === url && e.spaceId === input.spaceId) {
        recentIdx = i;
        break;
      }
    }

    if (recentIdx >= 0) {
      const existing = this.entries[recentIdx];
      const updated: InternalHistoryEntry = {
        ...existing,
        title: cleanTitle !== url ? cleanTitle : existing.title || url,
        favicon: cleanFavicon ?? existing.favicon,
        visitedAt: nowIso,
        visitedAtMs: nowMs
      };
      this.entries.splice(recentIdx, 1);
      this.entries.unshift(updated);
      this.scheduleFlush();
      return;
    }

    const entry: InternalHistoryEntry = {
      id: `hist-${crypto.randomUUID().slice(0, 12)}`,
      url,
      title: cleanTitle,
      favicon: cleanFavicon,
      spaceId: input.spaceId,
      visitedAt: nowIso,
      visitedAtMs: nowMs
    };
    this.entries.unshift(entry);
    if (this.entries.length > MAX_HISTORY_ENTRIES) {
      this.entries.length = MAX_HISTORY_ENTRIES;
    }
    this.scheduleFlush();
  }

  updateMetadata(url: string, patch: { title?: string; favicon?: string }): void {
    if (!isRecordableUrl(url)) return;
    const nowMs = Date.now();
    let match: InternalHistoryEntry | null = null;

    // Entries are sorted newest-first — stop immediately outside the 10-minute metadata window
    for (let i = 0; i < this.entries.length; i += 1) {
      const e = this.entries[i];
      if (nowMs - e.visitedAtMs > METADATA_WINDOW_MS) break;
      if (e.url === url) {
        match = e;
        break;
      }
    }
    if (!match) return;

    let changed = false;
    if (patch.title && patch.title.trim()) {
      const nextTitle = patch.title.trim().slice(0, MAX_TITLE_LEN);
      if (match.title !== nextTitle) {
        match.title = nextTitle;
        changed = true;
      }
    }
    if (patch.favicon) {
      const cleanFav = sanitizeHistoryFavicon(patch.favicon);
      if (cleanFav && match.favicon !== cleanFav) {
        match.favicon = cleanFav;
        changed = true;
      }
    }
    if (changed) {
      this.scheduleFlush();
    }
  }

  query(search = '', limit = 300): HistoryQueryResult {
    const clean = search.trim().toLowerCase();
    const cappedLimit = Math.max(1, Math.min(1000, Math.round(limit)));
    const toPublic = ({ id, url, title, favicon, spaceId, visitedAt }: InternalHistoryEntry): HistoryEntry =>
      favicon
        ? { id, url, title, favicon, spaceId, visitedAt }
        : { id, url, title, spaceId, visitedAt };

    if (!clean) {
      return {
        entries: this.entries.slice(0, cappedLimit).map(toPublic),
        totalCount: this.entries.length
      };
    }
    const matched: HistoryEntry[] = [];
    for (const entry of this.entries) {
      if (
        entry.title.toLowerCase().includes(clean) ||
        entry.url.toLowerCase().includes(clean)
      ) {
        matched.push(toPublic(entry));
        if (matched.length >= cappedLimit) break;
      }
    }
    return {
      entries: matched,
      totalCount: this.entries.length
    };
  }

  deleteEntry(id: string): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length === before) return false;
    this.dirty = true;
    this.flushNow();
    return true;
  }

  clearRange(range: HistoryClearRange): { removed: number; cutoffMs: number | null } {
    const cutoffMs = getHistoryRangeCutoffMs(range);
    const before = this.entries.length;
    if (cutoffMs === null) {
      this.entries = [];
    } else {
      this.entries = this.entries.filter((e) => e.visitedAtMs === 0 || e.visitedAtMs < cutoffMs);
    }
    const removed = before - this.entries.length;
    this.dirty = true;
    this.flushNow();
    return { removed, cutoffMs };
  }
}
