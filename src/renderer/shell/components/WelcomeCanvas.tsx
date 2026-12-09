import React from 'react';
import { Command, EyeOff, Plus } from 'lucide-react';
import type { SpaceConfig } from '@shared/types';
import { getDisplayHost } from '@shared/url';

interface Props {
  activeSpace: SpaceConfig;
  isPrivateWindow?: boolean;
}

export const WelcomeCanvas: React.FC<Props> = ({ activeSpace, isPrivateWindow = false }) => {
  return (
    <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center relative overflow-hidden bg-[var(--velvy-canvas)]">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(circle at 50% 22%, ${activeSpace.accentColor}16, transparent 58%)`
        }}
      />

      <div className="relative z-10 max-w-xl w-full flex flex-col items-center">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Velvy <span className="text-white/40 font-normal">/ {activeSpace.name}</span>
          </h1>
          {isPrivateWindow && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-purple-500/20 text-purple-200 border border-purple-400/35">
              <EyeOff className="w-3 h-3" />
              Private
            </span>
          )}
        </div>

        {/* Quick Command Bar Trigger */}
        <button
          onClick={() =>
            void window.velvy.showOverlay({
              type: 'command-bar',
              initialQuery: '',
              target: 'new-tab'
            })
          }
          className="mt-6 w-full max-w-md flex items-center justify-between px-4 py-3 rounded-xl bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.08] text-sm text-white/65 hover:text-white transition-all shadow-lg"
        >
          <span className="flex items-center gap-2.5">
            <Command className="w-4 h-4 text-white/50" />
            <span>
              {isPrivateWindow
                ? 'Browse privately — enter a URL or search…'
                : 'Search the web, open a URL, or run a command…'}
            </span>
          </span>
          <kbd className="text-[11px] px-1.5 py-0.5 rounded bg-white/10 text-white/60">⌘T</kbd>
        </button>

        {isPrivateWindow ? (
          <p className="mt-5 text-xs text-white/45 max-w-sm">
            Tabs, cookies, cache, and browsing history in this window are kept in memory only and
            cleared when you close it.
          </p>
        ) : (
        /* Favorites Quick Launch */
        <div className="mt-7 w-full">
          <div className="flex items-center justify-between mb-2.5 px-1">
            <span className="text-[11px] uppercase tracking-wider font-medium text-white/45">
              Space Favorites
            </span>
            <button
              onClick={() =>
                void window.velvy.showOverlay({
                  type: 'favorite-editor',
                  spaceId: activeSpace.id
                })
              }
              className="flex items-center gap-1 text-[11px] text-white/60 hover:text-white transition-colors"
            >
              <Plus className="w-3 h-3" /> Add Favorite
            </button>
          </div>

          {activeSpace.favorites.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {activeSpace.favorites.map((fav, idx) => (
                <button
                  key={fav.id}
                  onClick={() => void window.velvy.openFavorite(activeSpace.id, fav.id)}
                  className="group flex flex-col items-start p-3 rounded-xl bg-[var(--velvy-surface-elevated)] hover:bg-[var(--velvy-surface-hover)] border border-white/[0.07] hover:border-white/15 transition-all text-left"
                >
                  <div className="w-full flex items-center justify-between mb-2">
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold text-white border border-white/10"
                      style={{ background: `${activeSpace.accentColor}35` }}
                    >
                      {fav.customIcon || fav.title.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="flex items-center gap-1">
                      {fav.appMode && (
                        <span
                          title="IDE Shortcut Passthrough Mode enabled"
                          className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/25"
                        >
                          IDE
                        </span>
                      )}
                      {idx < 9 && (
                        <kbd className="text-[10px] text-white/35 group-hover:text-white/60">
                          ⌘{idx + 1}
                        </kbd>
                      )}
                    </div>
                  </div>
                  <div className="text-xs font-medium text-white/90 truncate w-full">
                    {fav.title}
                  </div>
                  <div className="text-[10px] text-white/45 truncate w-full mt-0.5">
                    {getDisplayHost(fav.url)}
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="p-5 rounded-xl border border-dashed border-white/12 bg-white/[0.015] flex flex-col items-center gap-3">
              <p className="text-xs text-white/50 max-w-sm">
                No favorites in this Space yet. Pin your daily web apps, dashboards, or local dev
                tools for <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌘1</kbd>–
                <kbd className="px-1 py-0.5 rounded bg-white/10 text-white/70">⌘9</kbd> instant
                access.
              </p>
              <button
                onClick={() =>
                  void window.velvy.showOverlay({
                    type: 'favorite-editor',
                    spaceId: activeSpace.id
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/12 text-xs font-medium text-white/90 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Add Favorite
              </button>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
};
