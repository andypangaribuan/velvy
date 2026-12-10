import React, { useEffect, useRef, useState } from 'react';
import { Columns2, Globe, Moon, Pin, Star, Terminal } from 'lucide-react';
import type { BrowserSnapshot, TabSwitcherEntry } from '@shared/types';
import { getDisplayHost } from '@shared/url';

function formatMemoryKb(kb: number): string {
  if (!Number.isFinite(kb) || kb <= 0) return '0 MB';
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

function memoryBadgeTone(kb: number): string {
  const mb = kb / 1024;
  if (mb >= 600) return 'bg-rose-500/15 text-rose-300 border-rose-400/30';
  if (mb >= 250) return 'bg-amber-500/15 text-amber-300 border-amber-400/30';
  return 'bg-white/[0.05] text-white/60 border-white/[0.09]';
}

const SwitcherFavicon: React.FC<{
  src?: string;
  customIcon?: string;
  fallback: React.ReactNode;
}> = ({ src, customIcon, fallback }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        className="w-4 h-4 object-contain"
        onError={() => setFailed(true)}
      />
    );
  }
  if (customIcon) {
    return <span className="text-[11px] font-semibold text-white/90">{customIcon}</span>;
  }
  return <>{fallback}</>;
};

interface Props {
  snapshot: BrowserSnapshot;
  entries: TabSwitcherEntry[];
  selectedIndex: number;
}

export const TabSwitcherModal: React.FC<Props> = ({ snapshot, entries, selectedIndex }) => {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeSpace =
    snapshot.config.spaces.find((s) => s.id === snapshot.activeSpaceId) ||
    snapshot.config.spaces[0];

  useEffect(() => {
    const el = itemRefs.current[selectedIndex];
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!activeSpace) return null;

  const totalMemoryKb = entries.reduce((sum, entry) => sum + (entry.memoryKb ?? 0), 0);

  const kindMeta = (entry: TabSwitcherEntry): { label: string; color: string; icon: React.ReactNode } => {
    if (entry.kind === 'favorite') {
      return {
        label: 'Favorite',
        color: 'bg-amber-500/15 text-amber-300 border-amber-400/25',
        icon: <Star className="w-3 h-3 text-amber-300" />
      };
    }
    if (entry.kind === 'pinned') {
      return {
        label: entry.folderTitle ? `Pinned • ${entry.folderTitle}` : 'Pinned',
        color: 'bg-indigo-500/15 text-indigo-200 border-indigo-400/25',
        icon: <Pin className="w-3 h-3 text-indigo-300" />
      };
    }
    return {
      label: 'Today',
      color: 'bg-white/[0.06] text-white/60 border-white/10',
      icon: <Globe className="w-3 h-3 text-white/45" />
    };
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.velvy.hideOverlay();
      }}
      className="h-full w-full flex items-center justify-center p-6 bg-[var(--velvy-scrim)] backdrop-blur-[4px]"
    >
      <div className="w-full max-w-xl rounded-2xl border border-white/[0.1] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.9)] overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className="w-6 h-6 rounded-lg flex items-center justify-center text-sm border border-white/10"
              style={{ backgroundColor: `${activeSpace.accentColor}26` }}
            >
              {activeSpace.icon}
            </span>
            <div>
              <h2 className="text-xs font-semibold text-white">{activeSpace.name} — Switch Page</h2>
              <p className="text-[10px] text-white/45">
                Active Favorites, Pinned &amp; Today pages (sidebar order)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {totalMemoryKb > 0 && (
              <span
                title="Total RAM used by open pages in this Space"
                className="text-[10px] px-2 py-0.5 rounded-md bg-white/[0.06] text-white/60 font-mono tabular-nums"
              >
                {formatMemoryKb(totalMemoryKb)}
              </span>
            )}
            <span className="text-[10px] px-2 py-0.5 rounded-md bg-white/[0.06] text-white/55 tabular-nums">
              {entries.length} {entries.length === 1 ? 'page' : 'pages'}
            </span>
          </div>
        </div>

        {/* Page List */}
        <div className="max-h-[58vh] overflow-y-auto velvy-scroll p-2 space-y-1">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-white/45">
              No active open pages in <strong>{activeSpace.name}</strong> right now. Press{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-white/75">⌘T</kbd> to open one.
            </div>
          ) : (
            entries.map((entry, idx) => {
              const selected = idx === selectedIndex;
              const meta = kindMeta(entry);
              return (
                <button
                  key={entry.key}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onMouseEnter={() => void window.velvy.setTabSwitcherIndex(idx)}
                  onClick={(e) => void window.velvy.commitTabSwitcher(idx, e.altKey || e.shiftKey)}
                  style={
                    selected
                      ? {
                          backgroundColor: `${activeSpace.accentColor}28`,
                          borderColor: `${activeSpace.accentColor}66`
                        }
                      : undefined
                  }
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left transition-all ${
                    selected
                      ? 'text-white shadow-sm'
                      : 'border-transparent text-white/75 hover:bg-white/[0.04]'
                  }`}
                >
                  {/* Icon / Favicon + Live Dot */}
                  <div className="relative w-8 h-8 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center shrink-0">
                    <div className="w-full h-full rounded-lg overflow-hidden flex items-center justify-center">
                      <SwitcherFavicon
                        src={entry.favicon}
                        customIcon={entry.customIcon}
                        fallback={meta.icon}
                      />
                    </div>
                    {entry.isOpen && (
                      <span
                        title="Live in memory"
                        className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-[var(--velvy-surface)]"
                      />
                    )}
                  </div>

                  {/* Title & Host */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium truncate">{entry.title}</span>
                      {entry.isActive && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 shrink-0">
                          {entry.isSplitRight ? 'Split R' : 'Current'}
                        </span>
                      )}
                      {entry.isSleeping && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-white/8 text-white/50 shrink-0">
                          <Moon className="w-2.5 h-2.5" /> Sleep
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-white/45 truncate mt-0.5">
                      {getDisplayHost(entry.url)}
                    </div>
                  </div>

                  {/* Badges */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {entry.isOpen && typeof entry.memoryKb === 'number' && entry.memoryKb > 0 && (
                      <span
                        title={`RAM used by this page: ${formatMemoryKb(entry.memoryKb)}`}
                        className={`text-[10px] px-1.5 py-0.5 rounded border font-mono tabular-nums ${memoryBadgeTone(entry.memoryKb)}`}
                      >
                        {formatMemoryKb(entry.memoryKb)}
                      </span>
                    )}
                    {entry.appMode && (
                      <span
                        title="IDE Shortcut Passthrough Mode"
                        className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/30"
                      >
                        <Terminal className="w-2.5 h-2.5" /> IDE
                      </span>
                    )}
                    <span className={`text-[9px] px-1.5 py-0.5 rounded border ${meta.color}`}>
                      {meta.label}
                    </span>
                    {!entry.isOpen && !entry.isSleeping && (
                      <span className="text-[9px] text-white/35">Unopened</span>
                    )}
                    {selected && (
                      <span
                        title="Option+Click or Shift+Enter for Split View"
                        className="p-1 rounded-md bg-white/10 text-white/70"
                      >
                        <Columns2 className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-white/[0.08] bg-[var(--velvy-input)] flex items-center justify-between text-[10px] text-white/45">
          <span>
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌃Tab</kbd> /{' '}
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌃⇧Tab</kbd> Cycle &bull;{' '}
            Release <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌃</kbd> or{' '}
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">↵</kbd> Switch
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⇧↵</kbd> Split &bull;{' '}
            <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">Esc</kbd> Cancel
          </span>
        </div>
      </div>
    </div>
  );
};
