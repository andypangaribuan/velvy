import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CopyX,
  Eraser,
  Globe,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X
} from 'lucide-react';
import {
  getEffectiveSitePermissions,
  getPermissionsForHost,
  getSitePermissionShortLabel,
  normalizePermissionHost,
  SITE_PERMISSION_CATALOG,
  type CanonicalSitePermissionType
} from '@shared/permissions';
import {
  isHostBlockedForNewTabs,
  isInternalOrLocalHostname,
  normalizeBlockerHost,
  normalizeSiteHost
} from '@shared/url';
import type { BrowserSnapshot, SitePermissionRule } from '@shared/types';
import { renderPermissionIcon } from './SecurityModals';

type PermissionStatusFilter = 'all' | 'allowed' | 'denied';
type DetailPermissionFilter = 'all' | 'custom' | 'allowed' | 'denied';

interface SiteSummary {
  host: string;
  permissions: SitePermissionRule[];
  allowedCount: number;
  deniedCount: number;
  hasPinnedCert: boolean;
  adBlockerPaused: boolean;
  hasNewTabOverride: boolean;
  hiddenElementsCount: number;
  isCurrentTab: boolean;
}

export const SiteSettingsPanel: React.FC<{
  snapshot: BrowserSnapshot;
  selectedHost: string | null;
  onSelectHost: (host: string | null) => void;
}> = ({ snapshot, selectedHost, onSelectHost }) => {
  const [siteQuery, setSiteQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PermissionStatusFilter>('all');
  const [detailFilter, setDetailFilter] = useState<DetailPermissionFilter>('all');
  const [addHostDraft, setAddHostDraft] = useState('');
  const [clearedHost, setClearedHost] = useState<string | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    };
  }, []);

  // Reset detail filter when switching between sites
  useEffect(() => {
    setDetailFilter('all');
  }, [selectedHost]);

  const effectivePermissions = useMemo(
    () => getEffectiveSitePermissions(snapshot),
    [snapshot]
  );

  const activeFocusedTab = useMemo(() => {
    const spaceTabs = snapshot.tabs.filter((t) => t.spaceId === snapshot.activeSpaceId);
    const leftTab = spaceTabs.find((t) => t.id === snapshot.activeTabId) ?? null;
    const rightTab = spaceTabs.find((t) => t.id === snapshot.splitRightTabId) ?? null;
    const focused = snapshot.focusedPane === 'right' && rightTab ? rightTab : leftTab;
    if (!focused) return null;
    if (!focused.url.startsWith('http://') && !focused.url.startsWith('https://')) return null;
    const host = normalizeSiteHost(focused.url);
    if (!host) return null;
    return { tab: focused, host };
  }, [
    snapshot.tabs,
    snapshot.activeSpaceId,
    snapshot.activeTabId,
    snapshot.splitRightTabId,
    snapshot.focusedPane
  ]);

  const blockNewTabsGlobal = snapshot.config.blockNewTabsGlobal ?? false;
  const blockedNewTabsSet = useMemo(
    () => new Set(snapshot.blockNewTabsHosts.map((h) => h.toLowerCase())),
    [snapshot.blockNewTabsHosts]
  );
  const allowedNewTabsSet = useMemo(
    () => new Set(snapshot.blockNewTabsAllowedHosts.map((h) => h.toLowerCase())),
    [snapshot.blockNewTabsAllowedHosts]
  );
  const adBlockerPausedSet = useMemo(
    () => new Set(snapshot.config.adBlocker.disabledHosts.map((h) => h.toLowerCase())),
    [snapshot.config.adBlocker.disabledHosts]
  );
  const certMap = useMemo(() => {
    const map = new Map<string, (typeof snapshot.config.trustedCerts)[number]>();
    for (const c of snapshot.config.trustedCerts) {
      map.set(c.host.toLowerCase(), c);
    }
    return map;
  }, [snapshot.config.trustedCerts]);
  const pageModMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of snapshot.config.pageModifications) {
      map.set(m.host.toLowerCase(), m.selectors.length);
    }
    return map;
  }, [snapshot.config.pageModifications]);

  const siteSummaries = useMemo<SiteSummary[]>(() => {
    const hostSet = new Set<string>();
    for (const r of effectivePermissions) hostSet.add(r.host.toLowerCase());
    for (const h of snapshot.blockNewTabsHosts) hostSet.add(h.toLowerCase());
    for (const h of snapshot.blockNewTabsAllowedHosts) hostSet.add(h.toLowerCase());
    for (const h of snapshot.config.adBlocker.disabledHosts) hostSet.add(h.toLowerCase());
    for (const c of snapshot.config.trustedCerts) hostSet.add(c.host.toLowerCase());
    for (const m of snapshot.config.pageModifications) hostSet.add(m.host.toLowerCase());

    const list: SiteSummary[] = [];
    for (const host of hostSet) {
      if (!host) continue;
      const perms = getPermissionsForHost(effectivePermissions, host);
      const allowedCount = perms.filter((p) => p.decision === 'allow').length;
      const deniedCount = perms.filter((p) => p.decision === 'deny').length;
      const blockerHost = normalizeBlockerHost(host);
      const effectiveRuleHost = blockerHost || host;
      const hasNewTabOverride = blockNewTabsGlobal
        ? allowedNewTabsSet.has(effectiveRuleHost)
        : blockedNewTabsSet.has(effectiveRuleHost);

      list.push({
        host,
        permissions: perms,
        allowedCount,
        deniedCount,
        hasPinnedCert: certMap.has(host) || Boolean(blockerHost && certMap.has(blockerHost)),
        adBlockerPaused: Boolean(blockerHost && adBlockerPausedSet.has(blockerHost)),
        hasNewTabOverride,
        hiddenElementsCount:
          pageModMap.get(host) ?? (blockerHost ? pageModMap.get(blockerHost) : undefined) ?? 0,
        isCurrentTab: activeFocusedTab?.host === host
      });
    }

    list.sort((a, b) => {
      if (a.isCurrentTab !== b.isCurrentTab) return a.isCurrentTab ? -1 : 1;
      if (a.permissions.length !== b.permissions.length) {
        return b.permissions.length - a.permissions.length;
      }
      return a.host.localeCompare(b.host);
    });
    return list;
  }, [
    effectivePermissions,
    snapshot.blockNewTabsHosts,
    snapshot.blockNewTabsAllowedHosts,
    snapshot.config.adBlocker.disabledHosts,
    snapshot.config.trustedCerts,
    snapshot.config.pageModifications,
    blockNewTabsGlobal,
    allowedNewTabsSet,
    blockedNewTabsSet,
    certMap,
    adBlockerPausedSet,
    pageModMap,
    activeFocusedTab?.host
  ]);

  const totalAllowedRules = useMemo(
    () => effectivePermissions.filter((r) => r.decision === 'allow').length,
    [effectivePermissions]
  );
  const totalDeniedRules = useMemo(
    () => effectivePermissions.filter((r) => r.decision === 'deny').length,
    [effectivePermissions]
  );

  const filteredSummaries = useMemo(() => {
    const q = siteQuery.trim().toLowerCase();
    return siteSummaries.filter((site) => {
      if (statusFilter === 'allowed' && site.allowedCount === 0) return false;
      if (statusFilter === 'denied' && site.deniedCount === 0) return false;
      if (!q) return true;
      if (site.host.includes(q)) return true;
      return site.permissions.some((p) => {
        const label = getSitePermissionShortLabel(p.permission).toLowerCase();
        return (
          label.includes(q) ||
          p.permission.toLowerCase().includes(q) ||
          p.decision.toLowerCase().includes(q)
        );
      });
    });
  }, [siteSummaries, siteQuery, statusFilter]);

  const handleClearHostData = async (host: string): Promise<void> => {
    const targetUrl =
      activeFocusedTab?.host === host ? activeFocusedTab.tab.url : `https://${host}`;
    await window.velvy.clearSiteData(targetUrl, snapshot.activeSpaceId);
    if (!mountedRef.current) return;
    setClearedHost(host);
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    clearTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setClearedHost(null);
    }, 2200);
  };

  const handleSetPermission = (
    host: string,
    permission: CanonicalSitePermissionType,
    next: 'allow' | 'deny' | 'ask'
  ): void => {
    if (next === 'ask') {
      void window.velvy.revokeSitePermission(host, permission);
    } else {
      void window.velvy.setSitePermission(host, permission, next);
    }
  };

  const handleOpenCustomHost = (e: React.FormEvent): void => {
    e.preventDefault();
    const cleaned = normalizePermissionHost(addHostDraft);
    if (!cleaned) return;
    setAddHostDraft('');
    onSelectHost(cleaned);
  };

  // ===========================================================================
  // MODE 1: SITE DETAIL VIEW (specific host selected)
  // ===========================================================================
  if (selectedHost) {
    const cleanHost = normalizePermissionHost(selectedHost) || selectedHost.trim().toLowerCase();
    const hostPerms = getPermissionsForHost(effectivePermissions, cleanHost);
    const permById = new Map<string, SitePermissionRule>(
      hostPerms.map((r) => [r.permission, r])
    );
    const allowedCount = hostPerms.filter((r) => r.decision === 'allow').length;
    const deniedCount = hostPerms.filter((r) => r.decision === 'deny').length;
    const isCurrentTab = activeFocusedTab?.host === cleanHost;
    const isHttpsTab = Boolean(isCurrentTab && activeFocusedTab?.tab.url.startsWith('https://'));
    const blockerHost = normalizeBlockerHost(cleanHost);
    const hostnameOnly = blockerHost || cleanHost;
    const isLocalHost = isInternalOrLocalHostname(hostnameOnly);
    const adBlocker = snapshot.config.adBlocker;
    const adBlockerPaused = Boolean(blockerHost && adBlockerPausedSet.has(blockerHost));
    const isNewTabsBlocked = isHostBlockedForNewTabs(
      blockerHost || cleanHost,
      blockNewTabsGlobal,
      snapshot.blockNewTabsHosts,
      snapshot.blockNewTabsAllowedHosts
    );
    const pinnedCert =
      certMap.get(cleanHost) ?? (blockerHost ? certMap.get(blockerHost) : undefined);
    const hiddenElementsCount =
      pageModMap.get(cleanHost) ?? (blockerHost ? pageModMap.get(blockerHost) : undefined) ?? 0;

    const visibleCatalog = SITE_PERMISSION_CATALOG.filter((meta) => {
      const rule = permById.get(meta.id);
      if (detailFilter === 'custom') return Boolean(rule);
      if (detailFilter === 'allowed') return rule?.decision === 'allow';
      if (detailFilter === 'denied') return rule?.decision === 'deny';
      return true;
    });

    return (
      <div className="space-y-4">
        {/* Site Header Card */}
        <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/[0.09] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => onSelectHost(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/80 hover:text-white text-[11px] font-medium transition-colors shrink-0"
              >
                <ArrowLeft className="w-3 h-3" />
                All Sites
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  {isHttpsTab ? (
                    <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Globe className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                  )}
                  <h3 className="text-[13.5px] font-semibold text-white truncate">{cleanHost}</h3>
                  {isCurrentTab && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/30 text-[9.5px] font-medium text-indigo-200 shrink-0">
                      Current Tab
                    </span>
                  )}
                  {snapshot.isPrivateWindow && (
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/20 border border-purple-400/30 text-[9.5px] font-medium text-purple-200 shrink-0">
                      Private Window
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 font-medium">
                    {allowedCount} Allowed
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/25 text-rose-300 font-medium">
                    {deniedCount} Denied
                  </span>
                  <span className="text-white/45">
                    • {SITE_PERMISSION_CATALOG.length - hostPerms.length} Default (Ask)
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleClearHostData(cleanHost)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-white/75 hover:text-rose-200 text-[11px] font-medium transition-colors"
              >
                {clearedHost === cleanHost ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-300" />
                    <span className="text-emerald-200">Cleared</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3 h-3" />
                    Clear data
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={hostPerms.length === 0}
                onClick={() => void window.velvy.resetSitePermissions(cleanHost)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.13] disabled:opacity-35 disabled:pointer-events-none text-white/80 hover:text-white text-[11px] font-medium transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Reset permissions
              </button>
            </div>
          </div>
        </div>

        {/* Permissions List */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
              Permissions ({hostPerms.length} customized)
            </span>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08]">
              {(
                [
                  { id: 'all', label: `All (${SITE_PERMISSION_CATALOG.length})` },
                  { id: 'custom', label: `Custom (${hostPerms.length})` },
                  { id: 'allowed', label: `Allowed (${allowedCount})` },
                  { id: 'denied', label: `Denied (${deniedCount})` }
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setDetailFilter(pill.id)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                    detailFilter === pill.id
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-white/55 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {visibleCatalog.length === 0 ? (
            <div className="p-5 rounded-xl border border-dashed border-white/12 text-center text-[11px] text-white/45">
              No {detailFilter} permissions for <code className="text-white/75">{cleanHost}</code>.
            </div>
          ) : (
            <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
              {visibleCatalog.map((meta) => {
                const rule = permById.get(meta.id);
                const state: 'ask' | 'allow' | 'deny' = rule ? rule.decision : 'ask';
                const isLocalAutoAllow = Boolean(meta.autoAllowOnLocal && isLocalHost);

                return (
                  <div
                    key={meta.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] flex items-center justify-center shrink-0 mt-0.5">
                        {renderPermissionIcon(meta.id, 'w-3.5 h-3.5')}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] font-medium text-white truncate">
                            {meta.label}
                          </span>
                          {state === 'allow' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/25 text-[9.5px] font-medium text-emerald-300">
                              Allowed
                            </span>
                          )}
                          {state === 'deny' && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/25 text-[9.5px] font-medium text-rose-300">
                              Denied
                            </span>
                          )}
                          {isLocalAutoAllow && state === 'ask' && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/25 text-[9.5px] font-medium text-sky-300">
                              Local auto-allow
                            </span>
                          )}
                        </div>
                        <p className="text-[10.5px] text-white/45 leading-snug mt-0.5">
                          {meta.description}
                        </p>
                      </div>
                    </div>

                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSetPermission(cleanHost, meta.id, 'ask')}
                        className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors ${
                          state === 'ask'
                            ? 'bg-white/[0.14] text-white shadow-sm'
                            : 'text-white/45 hover:text-white'
                        }`}
                      >
                        Ask
                      </button>
                      {!meta.blockOnly && (
                        <button
                          type="button"
                          onClick={() => handleSetPermission(cleanHost, meta.id, 'allow')}
                          className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors ${
                            state === 'allow'
                              ? 'bg-emerald-600 text-white shadow-sm'
                              : 'text-white/55 hover:text-white'
                          }`}
                        >
                          Allow
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSetPermission(cleanHost, meta.id, 'deny')}
                        className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors ${
                          state === 'deny'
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
          )}
        </div>

        {/* Site Protections & Overrides */}
        <div className="space-y-2">
          <span className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
            Site Controls &amp; Protections
          </span>
          <div className="rounded-xl bg-white/[0.025] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
            {/* Prevent Automatic New Tabs */}
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] flex items-center justify-center shrink-0 mt-0.5">
                  <CopyX
                    className={`w-3.5 h-3.5 ${isNewTabsBlocked ? 'text-amber-300' : 'text-white/55'}`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-white">
                    Prevent Automatic New Tabs &amp; Pop-ups
                  </div>
                  <p className="text-[10.5px] text-white/45 mt-0.5">
                    {isNewTabsBlocked
                      ? 'Blocks automatic script pop-ups while allowing ⌘+Click and right-click Open in New Tab.'
                      : 'Allows this website to open new tabs automatically.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isNewTabsBlocked}
                aria-label={`Prevent automatic new tabs on ${cleanHost}`}
                onClick={() => void window.velvy.toggleBlockNewTabsForHost(cleanHost)}
                className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                  isNewTabsBlocked ? 'bg-amber-500' : 'bg-[var(--velvy-switch-off)]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                    isNewTabsBlocked ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Built-in Ad Blocker */}
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] flex items-center justify-center shrink-0 mt-0.5">
                  {!adBlocker.enabled || adBlockerPaused ? (
                    <ShieldOff className="w-3.5 h-3.5 text-amber-300" />
                  ) : (
                    <Shield className="w-3.5 h-3.5 text-emerald-300" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-white">
                    Built-in Ad &amp; Tracker Blocker
                  </div>
                  <p className="text-[10.5px] text-white/45 mt-0.5">
                    {isLocalHost
                      ? 'Automatically bypassed on localhost and private LAN hosts.'
                      : !adBlocker.enabled
                        ? 'Built-in blocker is disabled globally (Chrome Extension mode).'
                        : snapshot.isPrivateWindow
                          ? 'Per-site exceptions are disabled in Private Windows.'
                          : adBlockerPaused
                            ? 'Paused on this website.'
                            : 'Actively blocking ads and trackers on this website.'}
                  </p>
                </div>
              </div>
              {!isLocalHost && adBlocker.enabled && (
                <button
                  type="button"
                  role="switch"
                  disabled={snapshot.isPrivateWindow}
                  aria-checked={!adBlockerPaused}
                  aria-label={`Enable Ad Blocker on ${cleanHost}`}
                  title={
                    snapshot.isPrivateWindow
                      ? 'Per-site Ad Blocker exceptions are disabled in Private Windows'
                      : undefined
                  }
                  onClick={() => {
                    if (snapshot.isPrivateWindow) return;
                    void window.velvy.toggleAdBlockerForHost(cleanHost);
                  }}
                  className={`relative w-9 h-5 rounded-full transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                    !adBlockerPaused ? 'bg-emerald-600' : 'bg-[var(--velvy-switch-off)]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      !adBlockerPaused ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              )}
            </div>

            {/* Pinned TLS Certificate */}
            {pinnedCert && (
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0 mt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-white">
                      Trusted Self-Signed Certificate
                    </div>
                    <p className="text-[10px] font-mono text-white/45 truncate mt-0.5">
                      {pinnedCert.fingerprint}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void window.velvy.revokeTrustedCert(pinnedCert.host)}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-[10.5px] font-medium shrink-0 transition-colors"
                >
                  Revoke
                </button>
              </div>
            )}

            {/* Element Zapper Rules */}
            {hiddenElementsCount > 0 && (
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] flex items-center justify-center shrink-0 mt-0.5">
                    <Eraser className="w-3.5 h-3.5 text-indigo-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-white">
                      Hidden Page Elements ({hiddenElementsCount})
                    </div>
                    <p className="text-[10.5px] text-white/45 mt-0.5">
                      CSS selectors hidden permanently via Remove an Element.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void window.velvy.clearPageModifications(cleanHost)}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-white/75 hover:text-rose-200 text-[10.5px] font-medium shrink-0 transition-colors"
                >
                  Restore All
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // MODE 2: ALL SITES OVERVIEW
  // ===========================================================================
  const currentTabPerms = activeFocusedTab
    ? getPermissionsForHost(effectivePermissions, activeFocusedTab.host)
    : [];
  const currentTabAllowed = currentTabPerms.filter((p) => p.decision === 'allow').length;
  const currentTabDenied = currentTabPerms.filter((p) => p.decision === 'deny').length;

  return (
    <div className="space-y-4">
      {/* Current Active Tab Quick Banner */}
      {activeFocusedTab && (
        <div className="p-3.5 rounded-2xl bg-indigo-500/10 border border-indigo-400/25 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
              {activeFocusedTab.tab.url.startsWith('https://') ? (
                <Lock className="w-4 h-4 text-emerald-400" />
              ) : (
                <Globe className="w-4 h-4 text-indigo-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-indigo-300">
                  Current Tab
                </span>
                <span className="text-[12.5px] font-semibold text-white truncate">
                  {activeFocusedTab.host}
                </span>
              </div>
              <div className="text-[11px] text-white/55 mt-0.5">
                {currentTabPerms.length > 0
                  ? `${currentTabAllowed} allowed, ${currentTabDenied} denied permission${currentTabPerms.length === 1 ? '' : 's'}`
                  : 'Using default permissions (Ask before granting access)'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectHost(activeFocusedTab.host)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium shrink-0 transition-colors"
          >
            Manage site
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search + Status Filter + Quick Add Host */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={siteQuery}
              onChange={(e) => setSiteQuery(e.target.value)}
              placeholder="Filter sites or permissions (e.g. permission.site, camera, denied)…"
              className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.1] text-[11.5px] text-white placeholder-white/35 outline-none focus:border-indigo-400 select-text"
            />
            {siteQuery && (
              <button
                type="button"
                onClick={() => setSiteQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-white/40 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] shrink-0">
            {(
              [
                { id: 'all', label: `All (${siteSummaries.length})` },
                { id: 'allowed', label: `Allowed (${totalAllowedRules})` },
                { id: 'denied', label: `Denied (${totalDeniedRules})` }
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-2.5 py-1 rounded-md text-[10.5px] font-medium transition-colors ${
                  statusFilter === f.id
                    ? f.id === 'allowed'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : f.id === 'denied'
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-indigo-600 text-white shadow-sm'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Pre-configure any site */}
        <form onSubmit={handleOpenCustomHost} className="flex items-center gap-2">
          <input
            value={addHostDraft}
            onChange={(e) => setAddHostDraft(e.target.value)}
            placeholder="Configure any website by host or URL (e.g. permission.site, meet.google.com)…"
            className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--velvy-input)] border border-white/[0.08] text-[11px] font-mono text-white placeholder-white/35 outline-none focus:border-indigo-400 select-text"
          />
          <button
            type="submit"
            disabled={!normalizePermissionHost(addHostDraft)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-35 disabled:pointer-events-none text-white/85 text-[11px] font-medium shrink-0 transition-colors"
          >
            <Plus className="w-3 h-3" />
            Configure Site
          </button>
        </form>
      </div>

      {/* Sites List */}
      {filteredSummaries.length === 0 ? (
        <div className="p-6 rounded-2xl border border-dashed border-white/12 text-center space-y-1.5">
          <div className="text-[12px] font-medium text-white/75">
            {siteSummaries.length === 0
              ? 'No custom site permissions yet'
              : 'No websites match your filter'}
          </div>
          <p className="text-[11px] text-white/45 max-w-md mx-auto leading-relaxed">
            {siteSummaries.length === 0
              ? 'When you Allow or Deny permissions on any website — or click the Tune button on the left of the URL bar — they appear here for one-click management.'
              : 'Try clearing your search or switching the All / Allowed / Denied filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredSummaries.map((site) => {
            const visiblePerms =
              statusFilter === 'allowed'
                ? site.permissions.filter((p) => p.decision === 'allow')
                : statusFilter === 'denied'
                  ? site.permissions.filter((p) => p.decision === 'deny')
                  : site.permissions;

            return (
              <div
                key={site.host}
                className="p-3.5 rounded-xl bg-white/[0.025] hover:bg-white/[0.04] border border-white/[0.08] transition-colors space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectHost(site.host)}
                    className="flex items-center gap-2 min-w-0 text-left group"
                  >
                    <Globe className="w-3.5 h-3.5 text-white/45 group-hover:text-indigo-300 shrink-0 transition-colors" />
                    <span className="text-[12.5px] font-semibold text-white group-hover:text-indigo-200 truncate transition-colors">
                      {site.host}
                    </span>
                    {site.isCurrentTab && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/30 text-[9px] font-medium text-indigo-200 shrink-0">
                        Current Tab
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {site.permissions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void window.velvy.resetSitePermissions(site.host)}
                        title={`Reset all permissions for ${site.host}`}
                        className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-rose-500/20 text-white/60 hover:text-rose-200 text-[10px] font-medium transition-colors"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectHost(site.host)}
                      className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-md bg-white/[0.07] hover:bg-indigo-500/25 text-white/80 hover:text-indigo-200 text-[10.5px] font-medium transition-colors"
                    >
                      Manage
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Permission & Protection Badges */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {visiblePerms.map((rule) => (
                    <span
                      key={rule.permission}
                      className={`inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-lg text-[10.5px] font-medium border ${
                        rule.decision === 'allow'
                          ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                          : 'bg-rose-500/12 border-rose-400/25 text-rose-200'
                      }`}
                    >
                      <span>{rule.decision === 'allow' ? 'Allow' : 'Denied'}:</span>
                      <span className="text-white/90">
                        {getSitePermissionShortLabel(rule.permission)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void window.velvy.revokeSitePermission(site.host, rule.permission)
                        }
                        title={`Reset ${getSitePermissionShortLabel(rule.permission)} on ${site.host}`}
                        aria-label={`Reset ${getSitePermissionShortLabel(rule.permission)} on ${site.host}`}
                        className="p-0.5 rounded hover:bg-white/15 text-white/55 hover:text-white transition-colors"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </span>
                  ))}

                  {statusFilter === 'all' && site.hasNewTabOverride && (
                    <span className="px-2 py-0.5 rounded-lg bg-amber-500/12 border border-amber-400/25 text-[10px] font-medium text-amber-200">
                      {blockNewTabsGlobal ? 'Auto new tabs allowed' : 'Auto new tabs blocked'}
                    </span>
                  )}
                  {statusFilter === 'all' && site.adBlockerPaused && (
                    <span className="px-2 py-0.5 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[10px] text-white/65">
                      Ad blocker paused
                    </span>
                  )}
                  {statusFilter === 'all' && site.hasPinnedCert && (
                    <span className="px-2 py-0.5 rounded-lg bg-amber-500/12 border border-amber-400/25 text-[10px] font-medium text-amber-200">
                      Trusted cert
                    </span>
                  )}
                  {statusFilter === 'all' && site.hiddenElementsCount > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[10px] text-white/65">
                      {site.hiddenElementsCount} hidden element
                      {site.hiddenElementsCount === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
