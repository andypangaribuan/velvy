import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  Cookie,
  CopyX,
  ExternalLink,
  Globe,
  Lock,
  RotateCcw,
  RotateCw,
  Settings,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X
} from 'lucide-react';
import {
  getEffectiveSitePermissions,
  getPermissionsForHost,
  getSitePermissionLabel,
  SITE_PERMISSION_META_BY_ID,
  type CanonicalSitePermissionType
} from '@shared/permissions';
import { getSecureDnsProvider, normalizeSecureDnsConfig } from '@shared/dns';
import {
  isHostBlockedForNewTabs,
  isInternalOrLocalHostname,
  normalizeBlockerHost,
  normalizeSiteHost
} from '@shared/url';
import type { BrowserSnapshot, OverlayState } from '@shared/types';
import { renderPermissionIcon } from './SecurityModals';

type SiteInfoState = Extract<NonNullable<OverlayState>, { type: 'site-info' }>;

type PopoverSubview = 'main' | 'connection' | 'cookies';

export const SiteInfoPopover: React.FC<{
  snapshot: BrowserSnapshot;
  state: SiteInfoState;
}> = ({ snapshot, state }) => {
  const [subview, setSubview] = useState<PopoverSubview>('main');
  const [needsReload, setNeedsReload] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [clearedData, setClearedData] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Escape steps back from subview first before OverlayApp closes the popover
  useEffect(() => {
    if (subview === 'main') return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setSubview('main');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [subview]);

  const host = useMemo(
    () => normalizeSiteHost(state.host || state.url) || state.host.trim().toLowerCase(),
    [state.host, state.url]
  );

  const parsedUrl = useMemo(() => {
    try {
      return new URL(state.url);
    } catch {
      return null;
    }
  }, [state.url]);

  const isHttps = parsedUrl?.protocol === 'https:';
  const blockerHost = normalizeBlockerHost(state.url || host);
  const hostnameOnly = parsedUrl?.hostname?.toLowerCase() ?? blockerHost ?? '';
  const isLocalHost = Boolean(hostnameOnly && isInternalOrLocalHostname(hostnameOnly));

  const effectivePermissions = useMemo(
    () => getEffectiveSitePermissions(snapshot),
    [snapshot]
  );

  const hostPermissions = useMemo(
    () => getPermissionsForHost(effectivePermissions, host),
    [effectivePermissions, host]
  );

  const allowedCount = hostPermissions.filter((r) => r.decision === 'allow').length;
  const deniedCount = hostPermissions.filter((r) => r.decision === 'deny').length;

  const pinnedCert = useMemo(
    () =>
      snapshot.config.trustedCerts.find(
        (c) =>
          c.host.toLowerCase() === host ||
          Boolean(blockerHost && c.host.toLowerCase() === blockerHost)
      ),
    [snapshot.config.trustedCerts, host, blockerHost]
  );

  const activeTab = useMemo(() => {
    if (state.tabId) {
      const byId = snapshot.tabs.find((t) => t.id === state.tabId);
      if (byId) return byId;
    }
    return snapshot.tabs.find((t) => t.id === snapshot.activeTabId) ?? null;
  }, [snapshot.tabs, snapshot.activeTabId, state.tabId]);

  const activeSpace = useMemo(
    () => snapshot.config.spaces.find((s) => s.id === snapshot.activeSpaceId),
    [snapshot.config.spaces, snapshot.activeSpaceId]
  );

  const adBlocker = snapshot.config.adBlocker;
  const adBlockerPaused = Boolean(blockerHost && adBlocker.disabledHosts.includes(blockerHost));
  const adBlockerApplicable = Boolean(blockerHost && !isLocalHost);

  const blockNewTabsGlobal = snapshot.config.blockNewTabsGlobal ?? false;
  const isNewTabsBlocked = isHostBlockedForNewTabs(
    blockerHost || host,
    blockNewTabsGlobal,
    snapshot.blockNewTabsHosts,
    snapshot.blockNewTabsAllowedHosts
  );

  const secureDns = normalizeSecureDnsConfig(snapshot.config.secureDns);
  const secureDnsProvider = getSecureDnsProvider(secureDns.provider);

  // Position cleanly directly below the URL bar Tune button, clamped inside viewport
  const cardWidth = 332;
  const left = Math.max(
    10,
    Math.min(
      typeof state.anchorX === 'number' ? Math.round(state.anchorX) : 10,
      Math.max(10, window.innerWidth - cardWidth - 10)
    )
  );
  const top = Math.max(
    48,
    Math.min(
      typeof state.anchorY === 'number' ? Math.round(state.anchorY) : 80,
      Math.max(48, window.innerHeight - 280)
    )
  );

  const handleSetPermission = (
    permission: CanonicalSitePermissionType,
    next: 'allow' | 'deny' | 'ask'
  ): void => {
    setNeedsReload(true);
    if (next === 'ask') {
      void window.velvy.revokeSitePermission(host, permission);
    } else {
      void window.velvy.setSitePermission(host, permission, next);
    }
  };

  const handleResetAllPermissions = (): void => {
    setNeedsReload(true);
    void window.velvy.resetSitePermissions(host);
  };

  const handleClearSiteData = async (): Promise<void> => {
    if (clearingData) return;
    setClearingData(true);
    try {
      await window.velvy.clearSiteData(state.url || host, snapshot.activeSpaceId);
      if (mountedRef.current) {
        setClearedData(true);
        setNeedsReload(true);
      }
    } finally {
      if (mountedRef.current) setClearingData(false);
    }
  };

  const handleOpenSiteSettings = (): void => {
    void window.velvy.showOverlay({
      type: 'settings',
      initialTab: 'sites',
      initialSiteHost: host
    });
  };

  const handleReloadPage = (): void => {
    void window.velvy.reloadTab(state.tabId);
    void window.velvy.hideOverlay();
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          void window.velvy.hideOverlay();
        }
      }}
      className="h-full w-full relative bg-transparent select-none"
    >
      <div
        role="dialog"
        aria-label={`Site information for ${host}`}
        style={{ left, top, width: cardWidth, maxHeight: `calc(100vh - ${top + 14}px)` }}
        className="absolute flex flex-col rounded-2xl border border-white/[0.12] bg-[var(--velvy-surface-glass)] shadow-[0_24px_80px_rgba(0,0,0,0.82)] overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {subview !== 'main' && (
              <button
                type="button"
                onClick={() => setSubview('main')}
                title="Back"
                aria-label="Back to site information"
                className="p-1 -ml-1 rounded-lg hover:bg-white/10 text-white/65 hover:text-white transition-colors shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <h2 className="text-[13.5px] font-semibold text-white truncate" title={host}>
              {subview === 'connection'
                ? 'Connection security'
                : subview === 'cookies'
                  ? 'Cookies and site data'
                  : host}
            </h2>
            {subview === 'main' && snapshot.isPrivateWindow && (
              <span className="px-1.5 py-0.5 rounded-md bg-purple-500/20 border border-purple-400/30 text-[9px] font-medium text-purple-200 shrink-0">
                Private
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void window.velvy.hideOverlay()}
            title="Close (Esc)"
            aria-label="Close site information"
            className="p-1 rounded-lg hover:bg-white/10 text-white/50 hover:text-white transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto velvy-scroll">
          {subview === 'main' && (
            <div className="py-1.5">
              {/* Active / Configured Permissions for this Site */}
              {hostPermissions.length > 0 && (
                <div className="px-3.5 pt-2 pb-2.5 border-b border-white/[0.08] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                        Permissions
                      </span>
                      {allowedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/25 text-[9px] font-medium text-emerald-300">
                          {allowedCount} allowed
                        </span>
                      )}
                      {deniedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/25 text-[9px] font-medium text-rose-300">
                          {deniedCount} denied
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleResetAllPermissions}
                      title="Reset all permissions for this site to Ask (default)"
                      className="inline-flex items-center gap-1 text-[10px] text-white/50 hover:text-white transition-colors"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Reset
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {hostPermissions.map((rule) => {
                      const permId = rule.permission as CanonicalSitePermissionType;
                      const meta = SITE_PERMISSION_META_BY_ID[permId];
                      const blockOnly = Boolean(meta?.blockOnly);
                      return (
                        <div
                          key={rule.permission}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="shrink-0">
                              {renderPermissionIcon(rule.permission, 'w-3.5 h-3.5')}
                            </span>
                            <span className="text-[11.5px] font-medium text-white/90 truncate">
                              {getSitePermissionLabel(rule.permission)}
                            </span>
                          </div>

                          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0">
                            {!blockOnly && (
                              <button
                                type="button"
                                onClick={() => handleSetPermission(permId, 'allow')}
                                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                                  rule.decision === 'allow'
                                    ? 'bg-emerald-600 text-white shadow-sm'
                                    : 'text-white/55 hover:text-white'
                                }`}
                              >
                                Allow
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleSetPermission(permId, 'ask')}
                              className="px-2 py-0.5 rounded-md text-[10px] font-medium text-white/55 hover:text-white transition-colors"
                            >
                              Ask
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetPermission(permId, 'deny')}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                                rule.decision === 'deny'
                                  ? 'bg-rose-600 text-white shadow-sm'
                                  : 'text-white/55 hover:text-white'
                              }`}
                            >
                              Block
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Reload Hint Banner when user changes a permission or clears data */}
              {needsReload && (
                <div className="mx-3 my-2 px-2.5 py-2 rounded-xl bg-indigo-500/12 border border-indigo-400/25 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-indigo-200 leading-snug">
                    Reload page to apply updated settings.
                  </span>
                  <button
                    type="button"
                    onClick={handleReloadPage}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10.5px] font-medium shrink-0 transition-colors"
                  >
                    <RotateCw className="w-2.5 h-2.5" />
                    Reload
                  </button>
                </div>
              )}

              {/* Row 1: Connection Security (Chrome-style) */}
              <button
                type="button"
                onClick={() => setSubview('connection')}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-white/[0.06] text-left transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {pinnedCert ? (
                    <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
                  ) : isHttps ? (
                    <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : isLocalHost ? (
                    <Globe className="w-4 h-4 text-sky-300 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                  )}
                  <span className="text-[12.5px] font-medium text-white/90 truncate">
                    {pinnedCert
                      ? 'Custom certificate trusted'
                      : isHttps
                        ? 'Connection is secure'
                        : isLocalHost
                          ? 'Local network connection'
                          : 'Connection is not secure'}
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-white/40 shrink-0" />
              </button>

              {/* Row 2: Cookies and site data */}
              <button
                type="button"
                onClick={() => setSubview('cookies')}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-white/[0.06] text-left transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Cookie className="w-4 h-4 text-white/75 shrink-0" />
                  <span className="text-[12.5px] font-medium text-white/90 truncate">
                    Cookies and site data
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-white/40 shrink-0" />
              </button>

              {/* Row 3: Site settings */}
              <button
                type="button"
                onClick={handleOpenSiteSettings}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-white/[0.06] text-left transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Settings className="w-4 h-4 text-white/75 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-white/90 truncate">
                      Site settings
                    </div>
                    {hostPermissions.length === 0 && (
                      <div className="text-[10px] text-white/45 truncate">
                        Manage camera, location, notifications &amp; more
                      </div>
                    )}
                  </div>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-white/40 shrink-0" />
              </button>
            </div>
          )}

          {subview === 'connection' && (
            <div className="p-4 space-y-3 text-xs">
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                {pinnedCert ? (
                  <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                ) : isHttps ? (
                  <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : isLocalHost ? (
                  <Globe className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 min-w-0">
                  <div className="text-[12px] font-semibold text-white">
                    {pinnedCert
                      ? 'Self-signed certificate pinned'
                      : isHttps
                        ? 'Your connection is encrypted (HTTPS)'
                        : isLocalHost
                          ? 'Local or LAN host (HTTP)'
                          : 'Your connection is not encrypted (HTTP)'}
                  </div>
                  <p className="text-[11px] text-white/55 leading-relaxed">
                    {pinnedCert
                      ? `You permanently trusted a custom TLS certificate for ${host} pinned by SHA-256 fingerprint.`
                      : isHttps
                        ? `Information you send or receive on ${host} is private in transit.`
                        : isLocalHost
                          ? `${host} resolves to a local or private LAN service.`
                          : `Avoid entering passwords or sensitive information on unencrypted HTTP pages.`}
                  </p>
                </div>
              </div>

              {pinnedCert && (
                <div className="p-3 rounded-xl bg-[var(--velvy-inset-tint)] border border-white/[0.08] space-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-white/45">Subject</span>
                    <span className="text-white/85 truncate">{pinnedCert.subjectName}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-white/45">Issuer</span>
                    <span className="text-white/85 truncate">{pinnedCert.issuerName}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-white/45">Expires</span>
                    <span className="text-white/85">
                      {new Date(pinnedCert.validExpiry * 1000).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="pt-1 border-t border-white/[0.08]">
                    <div className="text-[10px] text-white/45 mb-0.5">SHA-256 Fingerprint</div>
                    <code className="block text-[10px] font-mono text-emerald-300 break-all select-text">
                      {pinnedCert.fingerprint}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void window.velvy.revokeTrustedCert(pinnedCert.host)}
                    className="mt-1.5 w-full py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-[11px] font-medium transition-colors"
                  >
                    Revoke Trusted Certificate
                  </button>
                </div>
              )}

              <div className="px-3 py-2.5 rounded-xl bg-white/[0.025] border border-white/[0.07] flex items-center justify-between gap-2 text-[11px]">
                <span className="text-white/55">Secure DNS (DoH)</span>
                <span className="font-medium text-white/85">
                  {secureDns.mode === 'off'
                    ? 'Off (OS DNS)'
                    : secureDns.mode === 'automatic'
                      ? 'Automatic'
                      : secureDnsProvider.name}
                </span>
              </div>
            </div>
          )}

          {subview === 'cookies' && (
            <div className="p-4 space-y-3 text-xs">
              <div className="px-3 py-2.5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-white/50">Site</span>
                  <span className="font-mono text-white/90 truncate">{host}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-white/50">Session</span>
                  <span className="text-white/85 truncate flex items-center gap-1.5">
                    <span className="truncate">
                      {snapshot.isPrivateWindow
                        ? 'Private (ephemeral)'
                        : activeSpace
                          ? `${activeSpace.icon} ${activeSpace.name}`
                          : 'Default'}
                    </span>
                    {!snapshot.isPrivateWindow && activeTab?.storagePartition && (
                      <span
                        title={`Chromium storage partition: ${activeTab.storagePartition}`}
                        className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-medium shrink-0 border ${
                          activeTab.storagePartition.startsWith('velvy-space:')
                            ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                            : 'bg-white/[0.06] border-white/[0.10] text-white/60'
                        }`}
                      >
                        {activeTab.storagePartition.startsWith('velvy-space:')
                          ? 'Isolated'
                          : 'Default'}
                      </span>
                    )}
                  </span>
                </div>
              </div>

              {/* Site Protections */}
              <div className="space-y-1.5">
                {adBlockerApplicable && adBlocker.enabled && (
                  <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {adBlockerPaused ? (
                        <ShieldOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      ) : (
                        <Shield className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-white/90">Ad Blocker</div>
                        <div className="text-[10px] text-white/45 truncate">
                          {snapshot.isPrivateWindow
                            ? 'Per-site toggle disabled in Private Window'
                            : adBlockerPaused
                              ? 'Paused on this site'
                              : `${activeTab?.blockedCount ?? 0} blocked on page`}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      disabled={snapshot.isPrivateWindow}
                      aria-checked={!adBlockerPaused}
                      aria-label={`Toggle Ad Blocker on ${host}`}
                      title={
                        snapshot.isPrivateWindow
                          ? 'Per-site Ad Blocker exceptions are disabled in Private Windows'
                          : undefined
                      }
                      onClick={() => {
                        if (snapshot.isPrivateWindow) return;
                        setNeedsReload(true);
                        void window.velvy.toggleAdBlockerForHost(state.url || host);
                      }}
                      className={`relative w-8 h-4.5 rounded-full transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                        !adBlockerPaused ? 'bg-emerald-600' : 'bg-[var(--velvy-switch-off)]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${
                          !adBlockerPaused ? 'translate-x-3.5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                )}

                <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CopyX
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isNewTabsBlocked ? 'text-amber-300' : 'text-white/50'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-white/90">
                        Block auto new tabs
                      </div>
                      <div className="text-[10px] text-white/45 truncate">
                        {isNewTabsBlocked
                          ? `Blocking pop-ups (${activeTab?.blockedPopupsCount ?? 0} blocked)`
                          : 'Websites can open new tabs'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isNewTabsBlocked}
                    aria-label={`Block automatic new tabs on ${host}`}
                    onClick={() => void window.velvy.toggleBlockNewTabsForHost(state.url || host)}
                    className={`relative w-8 h-4.5 rounded-full transition-colors shrink-0 ${
                      isNewTabsBlocked ? 'bg-amber-500' : 'bg-[var(--velvy-switch-off)]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${
                        isNewTabsBlocked ? 'translate-x-3.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={clearingData}
                onClick={() => void handleClearSiteData()}
                className="w-full py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/25 text-rose-200 font-medium flex items-center justify-center gap-1.5 transition-colors"
              >
                {clearedData ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                    <span className="text-emerald-200">Site data cleared</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    {clearingData ? 'Clearing…' : `Clear cookies & site data`}
                  </>
                )}
              </button>

              {needsReload && (
                <button
                  type="button"
                  onClick={handleReloadPage}
                  className="w-full py-1.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RotateCw className="w-3 h-3" />
                  Reload {host}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
