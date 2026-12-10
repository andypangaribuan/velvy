import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Columns2,
  Copy,
  CopyX,
  Globe,
  Maximize2,
  RotateCw,
  Shield,
  ShieldOff,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { computeGlanceFrame } from '@shared/layout';
import type { AdBlockerConfig, GlanceInfo } from '@shared/types';
import {
  getDisplayHost,
  isHostBlockedForNewTabs,
  isInternalOrLocalHostname,
  normalizeBlockerHost,
  normalizeSiteHost
} from '@shared/url';

interface Props {
  glance: GlanceInfo;
  adBlocker: AdBlockerConfig;
  blockNewTabsGlobal: boolean;
  blockNewTabsHosts: string[];
  blockNewTabsAllowedHosts: string[];
}

export const GlanceOverlay: React.FC<Props> = ({
  glance,
  adBlocker,
  blockNewTabsGlobal,
  blockNewTabsHosts,
  blockNewTabsAllowedHosts
}) => {
  const [copied, setCopied] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [frame, setFrame] = useState(() => glance.bounds);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setFaviconFailed(false);
  }, [glance.favicon]);

  useEffect(() => {
    setFrame(glance.bounds);
  }, [glance.bounds.x, glance.bounds.y, glance.bounds.width, glance.bounds.height]);

  // Keep Glance card frame locked pixel-for-pixel at 120Hz during sidebar slide & window resize
  useEffect(() => {
    const syncFrame = (): void => {
      if (window.innerWidth > 0 && window.innerHeight > 0) {
        setFrame(computeGlanceFrame(window.innerWidth, window.innerHeight));
      }
    };
    window.addEventListener('resize', syncFrame);
    return () => window.removeEventListener('resize', syncFrame);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = (): void => {
    void window.velvy.glanceCopyUrl();
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
  };

  const bounds = frame;
  const host = getDisplayHost(glance.url);

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          void window.velvy.closeGlance();
        }
      }}
      className="h-full w-full relative bg-[var(--velvy-scrim-soft)] backdrop-blur-[3px] select-none"
    >
      {/* Floating Glance Container aligned pixel-for-pixel with native glanceView */}
      <div
        style={{
          left: bounds.x,
          top: bounds.y,
          width: bounds.width,
          height: bounds.height
        }}
        className="absolute rounded-2xl border border-white/[0.13] bg-[var(--velvy-surface-glass)] shadow-[0_28px_90px_rgba(0,0,0,0.88)] overflow-hidden flex flex-col"
      >
        {/* Glance Top Control Bar */}
        <div
          style={{ height: bounds.headerHeight }}
          className="px-3 flex items-center justify-between gap-2.5 border-b border-white/[0.08] bg-[var(--velvy-sidebar-bar)] shrink-0"
        >
          {/* Left: Back / Forward / Reload */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={!glance.canGoBack}
              onClick={() => void window.velvy.glanceGoBack()}
              title="Back (⌘[)"
              className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 disabled:opacity-25 disabled:pointer-events-none transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!glance.canGoForward}
              onClick={() => void window.velvy.glanceGoForward()}
              title="Forward (⌘])"
              className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 disabled:opacity-25 disabled:pointer-events-none transition-colors"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                if (glance.isLoading) {
                  void window.velvy.glanceStop();
                } else {
                  void window.velvy.glanceReload(e.shiftKey);
                }
              }}
              title={glance.isLoading ? 'Stop loading' : 'Reload (⌘R)'}
              aria-label={glance.isLoading ? 'Stop loading' : 'Reload'}
              className="group p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 transition-colors"
            >
              {glance.isLoading ? (
                <>
                  <RotateCw className="w-3.5 h-3.5 animate-spin text-indigo-300 group-hover:hidden group-focus-visible:hidden" />
                  <X className="w-3.5 h-3.5 hidden group-hover:block group-focus-visible:block" />
                </>
              ) : (
                <RotateCw className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Center: Glance badge + Favicon + Title + Host */}
          <div className="flex items-center gap-2 min-w-0 flex-1 justify-center px-2">
            <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/18 border border-indigo-400/30 text-[10px] font-medium text-indigo-200 shrink-0">
              Glance
            </span>
            {glance.favicon && !faviconFailed ? (
              <img
                src={glance.favicon}
                alt=""
                onError={() => setFaviconFailed(true)}
                className="w-3.5 h-3.5 rounded-sm object-contain shrink-0"
              />
            ) : (
              <Globe className="w-3.5 h-3.5 text-white/40 shrink-0" />
            )}
            <span className="text-xs font-medium text-white/90 truncate max-w-[320px]">
              {glance.title || host}
            </span>
            {host && glance.title && glance.title !== host && (
              <span className="text-[11px] font-mono text-white/40 truncate max-w-[200px] hidden sm:inline">
                {host}
              </span>
            )}
            {(glance.isAudible || glance.isMuted) && (
              <button
                type="button"
                onClick={() => void window.velvy.glanceToggleMute()}
                title={glance.isMuted ? 'Unmute Glance' : 'Mute Glance'}
                className={`p-1 rounded-md hover:bg-white/10 shrink-0 ${
                  glance.isMuted ? 'text-rose-300' : 'text-emerald-300'
                }`}
              >
                {glance.isMuted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>

          {/* Right: Ad Blocker / Copy URL / Open in Split / Expand to Full Tab / Close */}
          <div className="flex items-center gap-1 shrink-0">
            {(glance.url.startsWith('http://') || glance.url.startsWith('https://')) &&
              (() => {
                const hostname = normalizeBlockerHost(glance.url);
                if (!hostname || isInternalOrLocalHostname(hostname)) return null;
                const pausedOnHost = adBlocker.disabledHosts.includes(hostname);
                const blocked = glance.blockedCount ?? 0;
                const isOff = !adBlocker.enabled || pausedOnHost;
                return (
                  <button
                    type="button"
                    onClick={() => void window.velvy.showAdBlockerMenu()}
                    title={
                      !adBlocker.enabled
                        ? 'Built-in Ad Blocker is Off — Click to manage'
                        : pausedOnHost
                          ? `Ad Blocker paused on ${hostname} — Click to resume`
                          : `Ad & Tracker Blocker (${blocked} blocked) — Click to toggle`
                    }
                    className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-white/10 transition-colors ${
                      !adBlocker.enabled
                        ? 'text-white/30 hover:text-white/70'
                        : pausedOnHost
                          ? 'text-amber-300/85 hover:text-amber-200'
                          : blocked > 0
                            ? 'text-emerald-300 hover:text-emerald-200'
                            : 'text-white/55 hover:text-white'
                    }`}
                  >
                    {isOff ? (
                      <ShieldOff className="w-3.5 h-3.5" />
                    ) : (
                      <Shield className="w-3.5 h-3.5" />
                    )}
                    {!isOff && blocked > 0 && (
                      <span className="text-[10px] font-mono leading-none">
                        {blocked > 99 ? '99+' : blocked}
                      </span>
                    )}
                  </button>
                );
              })()}
            {(glance.url.startsWith('http://') || glance.url.startsWith('https://')) &&
              (() => {
                const siteHost = normalizeSiteHost(glance.url);
                if (!siteHost) return null;
                const isBlocked = isHostBlockedForNewTabs(
                  siteHost,
                  blockNewTabsGlobal,
                  blockNewTabsHosts,
                  blockNewTabsAllowedHosts
                );
                if (!isBlocked && !blockNewTabsGlobal) return null;
                const blockedPopups = glance.blockedPopupsCount ?? 0;
                return (
                  <button
                    type="button"
                    onClick={() => void window.velvy.showBlockNewTabsMenu()}
                    title={
                      !isBlocked
                        ? `Auto new tabs allowed on ${siteHost} (exception) — Click to block again`
                        : blockedPopups > 0
                          ? `Auto new tabs blocked on ${siteHost} (${blockedPopups} blocked) — Click to manage`
                          : blockNewTabsGlobal
                            ? `Auto new tabs blocked on all sites — Click to manage ${siteHost}`
                            : `Auto new tabs blocked on ${siteHost} — Click to manage`
                    }
                    aria-label={
                      isBlocked
                        ? `Auto new tabs blocked on ${siteHost}`
                        : `Auto new tabs allowed on ${siteHost}`
                    }
                    className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-white/10 transition-colors ${
                      !isBlocked
                        ? 'text-white/30 hover:text-white/70'
                        : blockedPopups > 0 || !blockNewTabsGlobal
                          ? 'text-amber-300 hover:text-amber-200'
                          : 'text-white/55 hover:text-white'
                    }`}
                  >
                    <CopyX className="w-3.5 h-3.5" />
                    {isBlocked && blockedPopups > 0 && (
                      <span className="text-[10px] font-mono leading-none">
                        {blockedPopups > 99 ? '99+' : blockedPopups}
                      </span>
                    )}
                  </button>
                );
              })()}
            <button
              type="button"
              onClick={handleCopy}
              title="Copy Glance URL (⌘⇧C)"
              className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void window.velvy.expandGlance(true)}
              title="Open in Split View"
              className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void window.velvy.expandGlance(false)}
              title="Expand to Full Tab"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/32 border border-indigo-400/35 text-[11px] font-medium text-indigo-100 transition-colors"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Expand</span>
            </button>
            <button
              type="button"
              onClick={() => void window.velvy.closeGlance()}
              title="Close Glance (Esc)"
              className="p-1.5 rounded-lg text-white/55 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Native Glance WebContentsView renders inside this area */}
        <div className="flex-1 bg-[var(--velvy-surface)]" />
      </div>
    </div>
  );
};
