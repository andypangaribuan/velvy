import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HistoryClearRange, HistoryEntry, HistoryQueryResult } from '@shared/types';
import { VELVY_CONFIG_DIR } from './config-store';

export const VELVY_HISTORY_PATH = path.join(VELVY_CONFIG_DIR, 'history.json');

const MAX_HISTORY_ENTRIES = 5000;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

interface HistoryFilePayload {
  schemaVersion: 1;
  entries: HistoryEntry[];
}

function isRecordableUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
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
  private entries: HistoryEntry[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor() {
    this.entries = this.load();
  }

  private load(): HistoryEntry[] {
    if (!fs.existsSync(VELVY_HISTORY_PATH)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(VELVY_HISTORY_PATH, 'utf8')) as Partial<HistoryFilePayload>;
      if (!Array.isArray(raw.entries)) return [];
      return raw.entries
        .filter(
          (e): e is HistoryEntry =>
            Boolean(
              e &&
                typeof e === 'object' &&
                typeof e.id === 'string' &&
                typeof e.url === 'string' &&
                isRecordableUrl(e.url) &&
                typeof e.visitedAt === 'string'
            )
        )
        .slice(0, MAX_HISTORY_ENTRIES);
    } catch (err) {
      console.error('[velvy] Failed to read history.json, starting empty:', err);
      return [];
    }
  }

  private writeAtomic(): void {
    fs.mkdirSync(VELVY_CONFIG_DIR, { recursive: true });
    const payload: HistoryFilePayload = {
      schemaVersion: 1,
      entries: this.entries
    };
    const tmpPath = `${VELVY_HISTORY_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      });
      fs.renameSync(tmpPath, VELVY_HISTORY_PATH);
      this.dirty = false;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      console.error('[velvy] Failed to write history.json:', err);
    }
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.dirty) {
        this.writeAtomic();
      }
    }, 350);
  }

  flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.dirty) {
      this.writeAtomic();
    }
  }

  record(input: { url: string; title?: string; favicon?: string; spaceId: string }): void {
    const url = input.url.trim();
    if (!isRecordableUrl(url)) return;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanTitle = (input.title || '').trim() || url;

    // Deduplicate rapid consecutive visits to the same URL within 5 minutes
    const recentIdx = this.entries.findIndex((e) => {
      const ts = Date.parse(e.visitedAt);
      if (Number.isNaN(ts) || nowMs - ts > DEDUPE_WINDOW_MS) return false;
      return e.url === url && e.spaceId === input.spaceId;
    });

    if (recentIdx >= 0) {
      const existing = this.entries[recentIdx];
      const updated: HistoryEntry = {
        ...existing,
        title: cleanTitle !== url ? cleanTitle : existing.title || url,
        favicon: input.favicon || existing.favicon,
        visitedAt: nowIso
      };
      this.entries.splice(recentIdx, 1);
      this.entries.unshift(updated);
      this.scheduleFlush();
      return;
    }

    const entry: HistoryEntry = {
      id: `hist-${crypto.randomUUID().slice(0, 12)}`,
      url,
      title: cleanTitle,
      favicon: input.favicon,
      spaceId: input.spaceId,
      visitedAt: nowIso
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
    // Only update the most recent matching visit from the last 10 minutes
    const match = this.entries.find((e) => {
      const ts = Date.parse(e.visitedAt);
      if (Number.isNaN(ts) || nowMs - ts > 10 * 60 * 1000) return false;
      return e.url === url;
    });
    if (!match) return;

    let changed = false;
    if (patch.title && patch.title.trim() && match.title !== patch.title.trim()) {
      match.title = patch.title.trim();
      changed = true;
    }
    if (patch.favicon && match.favicon !== patch.favicon) {
      match.favicon = patch.favicon;
      changed = true;
    }
    if (changed) {
      this.scheduleFlush();
    }
  }

  query(search = '', limit = 300): HistoryQueryResult {
    const clean = search.trim().toLowerCase();
    const cappedLimit = Math.max(1, Math.min(1000, Math.round(limit)));
    if (!clean) {
      return {
        entries: this.entries.slice(0, cappedLimit).map((e) => ({ ...e })),
        totalCount: this.entries.length
      };
    }
    const matched: HistoryEntry[] = [];
    for (const entry of this.entries) {
      if (
        entry.title.toLowerCase().includes(clean) ||
        entry.url.toLowerCase().includes(clean)
      ) {
        matched.push({ ...entry });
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
      this.entries = this.entries.filter((e) => {
        const ts = Date.parse(e.visitedAt);
        return Number.isNaN(ts) || ts < cutoffMs;
      });
    }
    const removed = before - this.entries.length;
    this.dirty = true;
    this.flushNow();
    return { removed, cutoffMs };
  }
}
