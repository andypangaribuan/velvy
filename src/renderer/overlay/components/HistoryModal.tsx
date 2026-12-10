import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Columns2,
  ExternalLink,
  Globe,
  Search,
  Trash2,
  X
} from 'lucide-react';
import type { HistoryClearRange, HistoryEntry, SpaceConfig } from '@shared/types';
import { getDisplayHost } from '@shared/url';

interface Props {
  spaces: SpaceConfig[];
}

interface HistoryGroup {
  label: string;
  items: HistoryEntry[];
}

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const DATE_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function getBucketLabel(
  iso: string,
  startOfToday: number,
  startOfYesterday: number,
  startOfWeek: number
): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Older';
  if (ts >= startOfToday) return 'Today';
  if (ts >= startOfYesterday) return 'Yesterday';
  if (ts >= startOfWeek) return 'Earlier This Week';
  return 'Older';
}

function formatEntryTime(iso: string, isTodayOrYesterday: boolean): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  return isTodayOrYesterday ? TIME_FMT.format(ts) : DATE_FMT.format(ts);
}

const CLEAR_OPTIONS: Array<{ range: HistoryClearRange; label: string }> = [
  { range: 'hour', label: 'Last Hour' },
  { range: 'today', label: 'Today' },
  { range: 'week', label: 'Last 7 Days' },
  { range: 'all', label: 'All Time' }
];

// Only render inline data:image/ favicons so opening History never leaks visits or fires hundreds of network GETs
const HistoryFavicon: React.FC<{ src?: string }> = ({ src }) => {
  const [failed, setFailed] = useState(false);
  const safeInline =
    typeof src === 'string' &&
    src.length <= 65536 &&
    /^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon|gif|svg\+xml);base64,/i.test(src)
      ? src
      : undefined;
  useEffect(() => {
    setFailed(false);
  }, [safeInline]);
  if (!safeInline || failed) {
    return <Globe className="w-4 h-4 text-white/35 shrink-0" />;
  }
  return (
    <img
      src={safeInline}
      alt=""
      loading="lazy"
      decoding="async"
      className="w-4 h-4 rounded-sm shrink-0 object-contain"
      onError={() => setFailed(true)}
    />
  );
};

export const HistoryModal: React.FC<Props> = React.memo(({ spaces }) => {
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const querySeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      querySeqRef.current += 1;
    };
  }, []);

  const loadHistory = useCallback(async (searchText: string) => {
    const seq = ++querySeqRef.current;
    try {
      const res = await window.velvy.getHistory(searchText, 300);
      if (seq !== querySeqRef.current) return;
      setEntries(res.entries);
      setTotalCount(res.totalCount);
    } catch {
      if (seq !== querySeqRef.current) return;
      setEntries([]);
    } finally {
      if (seq === querySeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 15);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory(query);
    }, query ? 80 : 0);
    return () => clearTimeout(timer);
  }, [query, loadHistory]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (confirmClearAll) {
          setConfirmClearAll(false);
        } else {
          void window.velvy.hideOverlay();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmClearAll]);

  const spaceById = useMemo(() => {
    const map = new Map<string, { name: string; icon: string }>();
    for (const sp of spaces) {
      map.set(sp.id, { name: sp.name, icon: sp.icon });
    }
    return map;
  }, [spaces]);

  const groups = useMemo<HistoryGroup[]>(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
    const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const order = ['Today', 'Yesterday', 'Earlier This Week', 'Older'];
    const map = new Map<string, HistoryEntry[]>();
    for (const label of order) map.set(label, []);
    for (const entry of entries) {
      const label = getBucketLabel(entry.visitedAt, startOfToday, startOfYesterday, startOfWeek);
      const bucket = map.get(label);
      if (bucket) bucket.push(entry);
      else map.set(label, [entry]);
    }
    return order
      .map((label) => ({ label, items: map.get(label) ?? [] }))
      .filter((g) => g.items.length > 0);
  }, [entries]);

  const handleOpenEntry = (entry: HistoryEntry, inSplit: boolean): void => {
    void window.velvy.hideOverlay();
    void window.velvy.openUrl(entry.url, inSplit ? 'split-right' : 'new-tab');
  };

  const handleDeleteEntry = async (id: string): Promise<void> => {
    try {
      const ok = await window.velvy.deleteHistoryEntry(id);
      if (ok && mountedRef.current) {
        setEntries((prev) => prev.filter((e) => e.id !== id));
        setTotalCount((c) => Math.max(0, c - 1));
      }
    } catch {
      if (mountedRef.current) {
        setStatusMessage('Could not remove history entry.');
      }
    }
  };

  const handleClearRange = async (range: HistoryClearRange): Promise<void> => {
    if (range === 'all' && !confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    setConfirmClearAll(false);
    try {
      const res = await window.velvy.clearHistory(range);
      if (!mountedRef.current) return;
      setStatusMessage(
        res.removed > 0
          ? `Cleared ${res.removed} history ${res.removed === 1 ? 'entry' : 'entries'}.`
          : 'No entries matched that time range.'
      );
      await loadHistory(query);
    } catch {
      if (mountedRef.current) {
        setStatusMessage('Failed to clear history.');
      }
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[6px]"
    >
      <div className="w-full max-w-3xl h-[82vh] max-h-[720px] rounded-2xl border border-white/[0.09] bg-[var(--velvy-surface-glass)] shadow-[0_28px_90px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
              <Clock className="w-3.5 h-3.5 text-indigo-300" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white leading-tight">Browsing History</div>
              <div className="text-[11px] text-white/45">
                {totalCount === 0
                  ? 'Stored locally in ~/.config/velvy/history.json'
                  : `${totalCount.toLocaleString()} visited ${totalCount === 1 ? 'page' : 'pages'} • Private windows are never recorded`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void window.velvy.hideOverlay()}
            title="Close History (Esc)"
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/55 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Clear Bar */}
        <div className="px-5 py-3 border-b border-white/[0.08] space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  const firstVisible = groups[0]?.items[0];
                  if (e.key === 'Enter' && firstVisible) {
                    e.preventDefault();
                    handleOpenEntry(firstVisible, e.shiftKey || e.altKey);
                  }
                }}
                placeholder="Search history by page title or URL…"
                className="w-full pl-8 pr-8 py-2 rounded-lg bg-[var(--velvy-input)] border border-white/[0.09] text-xs text-white placeholder-white/40 outline-none focus:border-indigo-400 select-text"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10px] uppercase tracking-wider text-white/40 mr-1">Clear:</span>
              {CLEAR_OPTIONS.map((opt) => (
                <button
                  key={opt.range}
                  type="button"
                  disabled={totalCount === 0}
                  onClick={() => void handleClearRange(opt.range)}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-35 ${
                    opt.range === 'all'
                      ? 'bg-rose-500/12 hover:bg-rose-500/22 border-rose-400/25 text-rose-300'
                      : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-white/70 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {confirmClearAll && (
            <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-rose-500/12 border border-rose-400/30 text-[11px]">
              <span className="text-rose-200">
                Permanently clear all {totalCount.toLocaleString()} history entries and recent URLs?
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-white/80"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearRange('all')}
                  className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium"
                >
                  Clear All History
                </button>
              </div>
            </div>
          )}

          {statusMessage && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-indigo-500/12 border border-indigo-400/25 text-[11px] text-indigo-200">
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                className="text-white/50 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* History List */}
        <div className="flex-1 overflow-y-auto velvy-scroll px-5 py-3 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs text-white/45">Loading history…</div>
          ) : groups.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <Clock className="w-6 h-6 text-white/25 mx-auto" />
              <div className="text-xs font-medium text-white/75">
                {query.trim() ? 'No matching history entries' : 'No browsing history yet'}
              </div>
              <p className="text-[11px] text-white/45 max-w-sm mx-auto">
                {query.trim()
                  ? 'Try a different keyword or domain name.'
                  : 'Pages you visit in normal windows appear here automatically.'}
              </p>
            </div>
          ) : (
            groups.map((group) => {
              const isRecentBucket = group.label === 'Today' || group.label === 'Yesterday';
              return (
                <div key={group.label} className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider font-semibold text-white/40 px-2 pb-1">
                    {group.label}
                  </div>
                  {group.items.map((entry) => {
                    const spaceMeta = spaceById.get(entry.spaceId);
                    return (
                      <div
                        key={entry.id}
                        style={{ contentVisibility: 'auto', containIntrinsicSize: '0 52px' }}
                        onClick={(e) => handleOpenEntry(entry, e.shiftKey || e.altKey)}
                        className="group flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-white/[0.06] cursor-pointer transition-colors"
                      >
                        <HistoryFavicon src={entry.favicon} />

                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-white/90 truncate">
                            {entry.title || getDisplayHost(entry.url)}
                          </div>
                          <div className="text-[11px] text-white/45 truncate">{entry.url}</div>
                        </div>

                        {spaceMeta && (
                          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-white/55 shrink-0">
                            <span>{spaceMeta.icon}</span>
                            <span>{spaceMeta.name}</span>
                          </span>
                        )}

                        <span className="text-[10px] font-mono text-white/40 shrink-0 tabular-nums">
                          {formatEntryTime(entry.visitedAt, isRecentBucket)}
                        </span>

                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEntry(entry, true);
                            }}
                            title="Open in Split View"
                            className="p-1 rounded-md hover:bg-white/12 text-white/55 hover:text-white"
                          >
                            <Columns2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEntry(entry, false);
                            }}
                            title="Open in New Tab"
                            className="p-1 rounded-md hover:bg-white/12 text-white/55 hover:text-white"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteEntry(entry.id);
                            }}
                            title="Remove from History"
                            className="p-1 rounded-md hover:bg-white/12 text-white/55 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-2.5 border-t border-white/[0.08] bg-[var(--velvy-input)] flex items-center justify-between text-[10px] text-white/45 shrink-0">
          <span>
            Click to open in new tab &nbsp;&bull;&nbsp;{' '}
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌥</kbd> /{' '}
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⇧</kbd>+Click for Split
            View
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌘Y</kbd> History
            &nbsp;&bull;&nbsp;{' '}
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">Esc</kbd> Close
          </span>
        </div>
      </div>
    </div>
  );
});
HistoryModal.displayName = 'HistoryModal';
