import crypto from 'node:crypto';
import type { Certificate, AuthInfo, WebContents } from 'electron';
import type {
  OverlayState,
  SitePermissionDecision,
  SitePermissionRule,
  SitePermissionType
} from '@shared/types';
import { CANONICAL_SITE_PERMISSION_SET, normalizePermissionHost } from '@shared/permissions';
import { isInternalOrLocalHostname } from '@shared/url';
import type { ConfigStore } from './config-store';

const AUTO_ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
  'mediaKeySystem',
  'pointerLock'
]);

// Chromium Private Network Access (PNA): auto-allowed ONLY for internal/local/LAN origins
// and Chrome extensions; public internet origins require explicit user confirmation.
const PNA_PERMISSIONS = new Set([
  'local-network',
  'local-network-access',
  'loopback-network'
]);

const PROMPTABLE_RAW_PERMISSION_MAP: Record<string, SitePermissionType> = {
  'display-capture': 'display-capture',
  notifications: 'notifications',
  'clipboard-read': 'clipboard-read',
  'deprecated-sync-clipboard-read': 'clipboard-read',
  geolocation: 'geolocation',
  'geolocation-approximate': 'geolocation',
  midi: 'midi',
  midiSysex: 'midi',
  sensors: 'sensors',
  'window-management': 'window-management',
  'idle-detection': 'idle-detection',
  'speaker-selection': 'speaker-selection',
  openExternal: 'openExternal'
};

interface PendingCertEntry {
  wc: WebContents | null;
  callback: (isTrusted: boolean) => void;
  onDestroyed?: () => void;
}

interface PendingCertRequest {
  requestId: string;
  host: string;
  url: string;
  error: string;
  fingerprint: string;
  issuerName: string;
  subjectName: string;
  validStart: number;
  validExpiry: number;
  previouslyTrustedFingerprint?: string;
  entries: PendingCertEntry[];
}

interface PendingAuthRequest {
  requestId: string;
  storageKey: string;
  host: string;
  realm: string;
  url: string;
  isProxy: boolean;
  hasSavedCredential: boolean;
  wc: WebContents | null;
  onDestroyed?: () => void;
  resolving: boolean;
  settled: boolean;
  cancelled: boolean;
  callback: (username?: string, password?: string) => void;
}

interface PendingPermissionEntry {
  wc: WebContents;
  callback: (granted: boolean) => void;
  onDestroyed?: () => void;
}

interface PendingPermissionRequest {
  requestId: string;
  host: string;
  url: string;
  permission: SitePermissionType;
  mediaTypes?: string[];
  targetUrl?: string;
  externalScheme?: string;
  entries: PendingPermissionEntry[];
}

interface PendingExtensionPermissionRequest {
  requestId: string;
  extensionId: string;
  extensionName: string;
  permissions: string[];
  origins: string[];
  resolve: (granted: boolean) => void;
}

function buildBasicAuthStorageKey(url: string, authInfo: AuthInfo): string {
  let scheme = authInfo.scheme ? authInfo.scheme.toLowerCase() : 'http:';
  try {
    scheme = new URL(url).protocol.toLowerCase();
  } catch {
    if (!scheme.endsWith(':')) scheme = `${scheme}:`;
  }
  const host = (authInfo.host || url).toLowerCase();
  const port = typeof authInfo.port === 'number' && authInfo.port > 0 ? `:${authInfo.port}` : '';
  const scope = authInfo.isProxy ? 'proxy' : scheme.replace(/:$/, '');
  const realm = authInfo.realm || '';
  return `${scope}://${host}${port}::${realm}`;
}

function extractSchemeLabel(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const match = rawUrl.trim().match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  return match ? `${match[1].toLowerCase()}:` : undefined;
}

function detachDestroyedListener(wc: WebContents | null, listener?: () => void): void {
  if (!wc || !listener || wc.isDestroyed()) return;
  try {
    wc.removeListener('destroyed', listener);
  } catch {
    // ignore if webContents already torn down
  }
}

export class CertAndAuthManager {
  private pendingCerts = new Map<string, PendingCertRequest>();
  private sessionTrustedHosts = new Map<string, string>(); // host -> fingerprint (trust once / private)
  private sessionPermissions = new Map<string, SitePermissionRule>(); // `${host}::${permission}` (private window session-only)
  private sessionRevokedPermissions = new Set<string>(); // `${host}::${permission}` explicitly reset in private window
  private pendingAuths = new Map<string, PendingAuthRequest>();
  private pendingPermissions = new Map<string, PendingPermissionRequest>();
  private pendingExtensionPermissions = new Map<string, PendingExtensionPermissionRequest>();
  private activePromptId: string | null = null;

  constructor(
    private configStore: ConfigStore,
    private showOverlay: (state: OverlayState) => void,
    private onConfigChanged: () => void,
    private isPrivateWindow = false
  ) {}

  private settleAuthRequest(req: PendingAuthRequest, username?: string, password?: string): void {
    detachDestroyedListener(req.wc, req.onDestroyed);
    req.onDestroyed = undefined;
    if (req.settled) return;
    req.settled = true;
    if (username !== undefined) {
      req.callback(username, password ?? '');
    } else {
      req.callback();
    }
  }

  private resolveCertEntries(req: PendingCertRequest, trusted: boolean): void {
    for (const entry of req.entries) {
      detachDestroyedListener(entry.wc, entry.onDestroyed);
      entry.onDestroyed = undefined;
      entry.callback(trusted);
    }
  }

  private resolvePermissionEntries(req: PendingPermissionRequest, granted: boolean): void {
    for (const entry of req.entries) {
      detachDestroyedListener(entry.wc, entry.onDestroyed);
      entry.onDestroyed = undefined;
      entry.callback(granted);
    }
  }

  private resolvePermissionPolicy(
    rawPermission: string,
    url: string,
    mediaHint?: { mediaTypes?: Array<'video' | 'audio'>; mediaType?: 'video' | 'audio' | 'unknown' }
  ): { autoAllow: boolean; permissions: SitePermissionType[] } {
    if (AUTO_ALLOWED_PERMISSIONS.has(rawPermission)) {
      return { autoAllow: true, permissions: [] };
    }
    if (PNA_PERMISSIONS.has(rawPermission)) {
      if (url.startsWith('chrome-extension://')) {
        return { autoAllow: true, permissions: [] };
      }
      try {
        const parsed = new URL(url);
        if (parsed.hostname && isInternalOrLocalHostname(parsed.hostname)) {
          return { autoAllow: true, permissions: [] };
        }
      } catch {
        return { autoAllow: false, permissions: [] };
      }
      return { autoAllow: false, permissions: ['local-network'] };
    }
    if (rawPermission === 'media') {
      if (mediaHint?.mediaTypes && mediaHint.mediaTypes.length > 0) {
        const wantsVideo = mediaHint.mediaTypes.includes('video');
        const wantsAudio = mediaHint.mediaTypes.includes('audio');
        if (wantsVideo && wantsAudio) {
          return { autoAllow: false, permissions: ['camera', 'microphone'] };
        }
        if (wantsVideo) return { autoAllow: false, permissions: ['camera'] };
        if (wantsAudio) return { autoAllow: false, permissions: ['microphone'] };
      }
      if (mediaHint?.mediaType === 'video') {
        return { autoAllow: false, permissions: ['camera'] };
      }
      if (mediaHint?.mediaType === 'audio') {
        return { autoAllow: false, permissions: ['microphone'] };
      }
      return { autoAllow: false, permissions: ['camera', 'microphone'] };
    }
    const mapped = PROMPTABLE_RAW_PERMISSION_MAP[rawPermission];
    if (mapped) {
      return { autoAllow: false, permissions: [mapped] };
    }
    return { autoAllow: false, permissions: [] };
  }

  private getEffectiveRule(host: string, permission: SitePermissionType): SitePermissionRule | undefined {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return undefined;
    const key = `${cleanHost}::${permission}`;
    if (this.isPrivateWindow) {
      const override = this.sessionPermissions.get(key);
      if (override) return override;
      if (this.sessionRevokedPermissions.has(key)) return undefined;
    }
    const persisted = this.configStore.getSitePermission(cleanHost, permission);
    if (persisted) return persisted;
    if (permission === 'camera' || permission === 'microphone') {
      const legacyKey = `${cleanHost}::media`;
      if (this.isPrivateWindow) {
        const legacyOverride = this.sessionPermissions.get(legacyKey);
        if (legacyOverride) return legacyOverride;
        if (this.sessionRevokedPermissions.has(legacyKey)) return undefined;
      }
      return this.configStore.getSitePermission(cleanHost, 'media');
    }
    return undefined;
  }

  getEffectiveSitePermissionsForPrivateWindow(): SitePermissionRule[] {
    if (!this.isPrivateWindow) return [];
    const map = new Map<string, SitePermissionRule>();
    for (const rule of this.configStore.get().sitePermissions) {
      const host = normalizePermissionHost(rule.host) || rule.host.trim().toLowerCase();
      if (!host) continue;
      const key = `${host}::${rule.permission}`;
      if (this.sessionRevokedPermissions.has(key)) continue;
      map.set(key, { ...rule, host });
    }
    for (const [key, rule] of this.sessionPermissions) {
      map.set(key, { ...rule });
    }
    return Array.from(map.values());
  }

  hasPendingPrompts(): boolean {
    return (
      this.pendingCerts.size > 0 ||
      this.pendingAuths.size > 0 ||
      this.pendingPermissions.size > 0 ||
      this.pendingExtensionPermissions.size > 0
    );
  }

  presentNextPendingPrompt(): void {
    const nextCert = this.pendingCerts.values().next().value as PendingCertRequest | undefined;
    if (nextCert) {
      this.activePromptId = nextCert.requestId;
      this.showOverlay({
        type: 'cert-prompt',
        requestId: nextCert.requestId,
        host: nextCert.host,
        url: nextCert.url,
        error: nextCert.error,
        fingerprint: nextCert.fingerprint,
        issuerName: nextCert.issuerName,
        subjectName: nextCert.subjectName,
        validStart: nextCert.validStart,
        validExpiry: nextCert.validExpiry,
        previouslyTrustedFingerprint: nextCert.previouslyTrustedFingerprint
      });
      return;
    }

    const nextAuth = Array.from(this.pendingAuths.values()).find((r) => !r.resolving);
    if (nextAuth) {
      this.activePromptId = nextAuth.requestId;
      this.showOverlay({
        type: 'auth-prompt',
        requestId: nextAuth.requestId,
        host: nextAuth.host,
        realm: nextAuth.realm,
        url: nextAuth.url,
        isProxy: nextAuth.isProxy,
        hasSavedCredential: nextAuth.hasSavedCredential
      });
      return;
    }

    const nextPerm = this.pendingPermissions.values().next().value as
      | PendingPermissionRequest
      | undefined;
    if (nextPerm) {
      this.activePromptId = nextPerm.requestId;
      this.showOverlay({
        type: 'permission-prompt',
        requestId: nextPerm.requestId,
        host: nextPerm.host,
        url: nextPerm.url,
        permission: nextPerm.permission,
        mediaTypes: nextPerm.mediaTypes,
        targetUrl: nextPerm.targetUrl,
        externalScheme: nextPerm.externalScheme
      });
      return;
    }

    const nextExtPerm = this.pendingExtensionPermissions.values().next().value as
      | PendingExtensionPermissionRequest
      | undefined;
    if (nextExtPerm) {
      this.activePromptId = nextExtPerm.requestId;
      this.showOverlay({
        type: 'extension-permission-prompt',
        requestId: nextExtPerm.requestId,
        extensionId: nextExtPerm.extensionId,
        extensionName: nextExtPerm.extensionName,
        permissions: nextExtPerm.permissions,
        origins: nextExtPerm.origins
      });
      return;
    }

    this.activePromptId = null;
    this.showOverlay(null);
  }

  /**
   * Called by BrowserController if a prompt overlay is dismissed externally (e.g. Escape or replaced)
   * so Chromium callbacks/promises never leak or hang. Does NOT advance the queue unless caller
   * explicitly invokes `presentNextPendingPrompt()`.
   */
  cancelIfPending(requestId: string): void {
    if (this.pendingCerts.has(requestId)) {
      const req = this.pendingCerts.get(requestId)!;
      this.pendingCerts.delete(requestId);
      if (this.activePromptId === requestId) this.activePromptId = null;
      this.resolveCertEntries(req, false);
      return;
    }
    if (this.pendingAuths.has(requestId)) {
      const req = this.pendingAuths.get(requestId)!;
      req.cancelled = true;
      this.pendingAuths.delete(requestId);
      if (this.activePromptId === requestId) this.activePromptId = null;
      this.settleAuthRequest(req);
      return;
    }
    if (this.pendingPermissions.has(requestId)) {
      const req = this.pendingPermissions.get(requestId)!;
      this.pendingPermissions.delete(requestId);
      if (this.activePromptId === requestId) this.activePromptId = null;
      this.resolvePermissionEntries(req, false);
      return;
    }
    if (this.pendingExtensionPermissions.has(requestId)) {
      const req = this.pendingExtensionPermissions.get(requestId)!;
      this.pendingExtensionPermissions.delete(requestId);
      if (this.activePromptId === requestId) this.activePromptId = null;
      req.resolve(false);
    }
  }

  /**
   * Resolves/denies every queued prompt without touching overlays — called during window close
   * so closing the app never crashes on destroyed overlay/shell WebContents.
   */
  cancelAllPending(): void {
    this.activePromptId = null;
    for (const req of this.pendingCerts.values()) {
      this.resolveCertEntries(req, false);
    }
    this.pendingCerts.clear();

    for (const req of this.pendingAuths.values()) {
      req.cancelled = true;
      this.settleAuthRequest(req);
    }
    this.pendingAuths.clear();

    for (const req of this.pendingPermissions.values()) {
      this.resolvePermissionEntries(req, false);
    }
    this.pendingPermissions.clear();

    for (const req of this.pendingExtensionPermissions.values()) {
      req.resolve(false);
    }
    this.pendingExtensionPermissions.clear();
  }

  handleCertificateError(
    event: Electron.Event,
    url: string,
    error: string,
    certificate: Certificate,
    callback: (isTrusted: boolean) => void,
    wc?: WebContents | null
  ): void {
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      // keep raw url
    }

    const fingerprint = certificate.fingerprint;
    const saved = this.configStore.getTrustedCert(host);

    if (saved && saved.fingerprint === fingerprint) {
      event.preventDefault();
      callback(true);
      return;
    }

    if (this.sessionTrustedHosts.get(host) === fingerprint) {
      event.preventDefault();
      callback(true);
      return;
    }

    event.preventDefault();

    const entry: PendingCertEntry = { wc: wc ?? null, callback };

    const attachDestroyCleanup = (requestId: string): void => {
      if (!wc || wc.isDestroyed()) return;
      const onDestroyed = (): void => {
        entry.onDestroyed = undefined;
        const pending = this.pendingCerts.get(requestId);
        if (!pending) return;
        const idx = pending.entries.indexOf(entry);
        if (idx === -1) return;
        pending.entries.splice(idx, 1);
        entry.callback(false);
        if (pending.entries.length === 0) {
          this.pendingCerts.delete(requestId);
          const wasActive = this.activePromptId === requestId;
          if (wasActive) {
            this.activePromptId = null;
            this.presentNextPendingPrompt();
          }
        }
      };
      entry.onDestroyed = onDestroyed;
      wc.once('destroyed', onDestroyed);
    };

    // Coalesce multiple parallel subresource cert errors for the same host+fingerprint
    for (const [, existing] of this.pendingCerts) {
      if (existing.host === host && existing.fingerprint === fingerprint) {
        existing.entries.push(entry);
        attachDestroyCleanup(existing.requestId);
        return;
      }
    }

    const requestId = crypto.randomUUID();
    this.pendingCerts.set(requestId, {
      requestId,
      host,
      url,
      error,
      fingerprint,
      issuerName: certificate.issuerName || 'Unknown Issuer',
      subjectName: certificate.subjectName || host,
      validStart: certificate.validStart,
      validExpiry: certificate.validExpiry,
      previouslyTrustedFingerprint: saved?.fingerprint,
      entries: [entry]
    });
    attachDestroyCleanup(requestId);

    if (!this.activePromptId) {
      this.presentNextPendingPrompt();
    }
  }

  respondCertPrompt(requestId: string, decision: 'trust-permanent' | 'trust-once' | 'deny'): void {
    const req = this.pendingCerts.get(requestId);
    if (!req) return;
    this.pendingCerts.delete(requestId);
    if (this.activePromptId === requestId) this.activePromptId = null;

    if (decision === 'trust-permanent') {
      if (this.isPrivateWindow) {
        // Never persist visited hostnames or TLS fingerprints from a Private window to config.json
        this.sessionTrustedHosts.set(req.host, req.fingerprint);
        this.resolveCertEntries(req, true);
      } else {
        this.configStore.upsertTrustedCert({
          host: req.host,
          fingerprint: req.fingerprint,
          issuerName: req.issuerName,
          subjectName: req.subjectName,
          validExpiry: req.validExpiry,
          trustedAt: new Date().toISOString()
        });
        this.onConfigChanged();
        this.resolveCertEntries(req, true);
      }
    } else if (decision === 'trust-once') {
      this.sessionTrustedHosts.set(req.host, req.fingerprint);
      this.resolveCertEntries(req, true);
    } else {
      this.resolveCertEntries(req, false);
    }

    this.presentNextPendingPrompt();
  }

  revokeTrustedCert(host: string): void {
    this.sessionTrustedHosts.delete(host);
    this.configStore.revokeTrustedCert(host);
    this.onConfigChanged();
  }

  handleBasicAuth(
    event: Electron.Event,
    url: string,
    authInfo: AuthInfo,
    callback: (username?: string, password?: string) => void,
    wc?: WebContents | null
  ): void {
    event.preventDefault();

    const displayHost =
      authInfo.host && authInfo.port && authInfo.port !== 80 && authInfo.port !== 443
        ? `${authInfo.host}:${authInfo.port}`
        : authInfo.host || url;
    const realm = authInfo.realm || '';
    const storageKey = buildBasicAuthStorageKey(url, authInfo);
    const hasSaved = this.configStore.hasSavedBasicAuth(storageKey);

    const requestId = crypto.randomUUID();
    const req: PendingAuthRequest = {
      requestId,
      storageKey,
      host: displayHost,
      realm,
      url,
      isProxy: authInfo.isProxy,
      hasSavedCredential: hasSaved,
      wc: wc ?? null,
      resolving: false,
      settled: false,
      cancelled: false,
      callback
    };
    this.pendingAuths.set(requestId, req);

    if (wc && !wc.isDestroyed()) {
      const onDestroyed = (): void => {
        req.onDestroyed = undefined;
        if (!this.pendingAuths.has(requestId)) return;
        const wasActive = this.activePromptId === requestId;
        this.cancelIfPending(requestId);
        if (wasActive) {
          this.presentNextPendingPrompt();
        }
      };
      req.onDestroyed = onDestroyed;
      wc.once('destroyed', onDestroyed);
    }

    if (!this.activePromptId) {
      this.presentNextPendingPrompt();
    }
  }

  respondAuthPrompt(
    requestId: string,
    payload: {
      cancelled?: boolean;
      useSaved?: boolean;
      username?: string;
      password?: string;
      remember?: boolean;
    }
  ): void {
    const req = this.pendingAuths.get(requestId);
    if (!req || req.resolving) return;

    if (payload.cancelled) {
      req.cancelled = true;
      this.pendingAuths.delete(requestId);
      if (this.activePromptId === requestId) this.activePromptId = null;
      this.settleAuthRequest(req);
      this.presentNextPendingPrompt();
      return;
    }

    if (payload.useSaved) {
      // Keep request tracked & activePromptId held while awaiting Keychain unlock
      // so cancelAllPending()/tab close cleanly cancels without racing the next prompt.
      req.resolving = true;
      void this.configStore
        .getSavedBasicAuth(req.storageKey)
        .then((saved) => {
          if (req.cancelled) return;
          this.pendingAuths.delete(requestId);
          if (this.activePromptId === requestId) this.activePromptId = null;
          if (saved) {
            this.settleAuthRequest(req, saved.username, saved.password);
          } else {
            this.settleAuthRequest(req);
          }
          this.presentNextPendingPrompt();
        })
        .catch(() => {
          if (req.cancelled) return;
          this.pendingAuths.delete(requestId);
          if (this.activePromptId === requestId) this.activePromptId = null;
          this.settleAuthRequest(req);
          this.presentNextPendingPrompt();
        });
      return;
    }

    this.pendingAuths.delete(requestId);
    if (this.activePromptId === requestId) this.activePromptId = null;

    const username = payload.username ?? '';
    const password = payload.password ?? '';
    // Never write Basic Auth host keys/credentials to disk from a Private browsing window
    if (!this.isPrivateWindow && payload.remember && username) {
      void this.configStore.saveBasicAuth(req.storageKey, username, password);
    }
    this.settleAuthRequest(req, username, password);
    this.presentNextPendingPrompt();
  }

  checkPermission(
    wc: WebContents | null,
    rawPermission: string,
    requestingOrigin: string,
    details?: { securityOrigin?: string; mediaType?: 'video' | 'audio' | 'unknown' }
  ): boolean {
    const url =
      details?.securityOrigin ||
      requestingOrigin ||
      (wc && !wc.isDestroyed() ? wc.getURL() : '');

    const policy = this.resolvePermissionPolicy(rawPermission, url, {
      mediaType: details?.mediaType
    });
    if (policy.autoAllow) return true;
    if (policy.permissions.length === 0) return false;

    if (url.startsWith('chrome-extension://')) {
      return true;
    }

    let host = '';
    try {
      host = new URL(url).host.toLowerCase();
    } catch {
      host = '';
    }
    if (!host) return false;

    // For unknown mediaType checks (e.g. enumerateDevices labels), grant if either camera or mic is allowed.
    if (rawPermission === 'media' && (!details?.mediaType || details.mediaType === 'unknown')) {
      return policy.permissions.some((p) => this.getEffectiveRule(host, p)?.decision === 'allow');
    }

    return policy.permissions.every((p) => {
      if (p === 'openExternal') return false;
      return this.getEffectiveRule(host, p)?.decision === 'allow';
    });
  }

  handlePermissionRequest(
    wc: WebContents,
    rawPermission: string,
    callback: (permissionGranted: boolean) => void,
    details?: {
      requestingUrl?: string;
      securityOrigin?: string;
      mediaTypes?: Array<'video' | 'audio'>;
      targetUrl?: string;
    }
  ): void {
    const url =
      details?.securityOrigin ||
      details?.requestingUrl ||
      (!wc.isDestroyed() ? wc.getURL() : '');

    const policy = this.resolvePermissionPolicy(rawPermission, url, {
      mediaTypes: details?.mediaTypes
    });
    if (policy.autoAllow) {
      callback(true);
      return;
    }
    if (policy.permissions.length === 0) {
      callback(false);
      return;
    }

    if (url.startsWith('chrome-extension://')) {
      callback(true);
      return;
    }

    let host = '';
    try {
      const parsed = new URL(url);
      host = parsed.host.toLowerCase();
    } catch {
      host = '';
    }

    if (!host) {
      callback(false);
      return;
    }

    // Evaluate all requested permissions (handles split camera / microphone cleanly)
    const unresolved: SitePermissionType[] = [];
    for (const perm of policy.permissions) {
      const saved = this.getEffectiveRule(host, perm);
      if (saved) {
        // Never honor a broad persisted `allow` for external protocol launches
        if (perm === 'openExternal' && saved.decision === 'allow') {
          unresolved.push(perm);
        } else if (saved.decision === 'deny') {
          callback(false);
          return;
        }
        // if saved.decision === 'allow', this permission is already satisfied
      } else {
        unresolved.push(perm);
      }
    }

    if (unresolved.length === 0) {
      callback(true);
      return;
    }

    const permission: SitePermissionType =
      unresolved.length > 1 ? 'media' : unresolved[0];
    const effectiveMediaTypes: Array<'video' | 'audio'> | undefined =
      permission === 'media'
        ? ['video', 'audio']
        : permission === 'camera'
          ? ['video']
          : permission === 'microphone'
            ? ['audio']
            : details?.mediaTypes
              ? Array.from(new Set(details.mediaTypes))
              : undefined;

    const targetUrl = permission === 'openExternal' ? details?.targetUrl : undefined;
    const externalScheme = permission === 'openExternal' ? extractSchemeLabel(targetUrl) : undefined;
    const entry: PendingPermissionEntry = { wc, callback };

    const attachDestroyCleanup = (requestId: string): void => {
      if (wc.isDestroyed()) return;
      const onDestroyed = (): void => {
        entry.onDestroyed = undefined;
        const pending = this.pendingPermissions.get(requestId);
        if (!pending) return;
        const idx = pending.entries.indexOf(entry);
        if (idx === -1) return;
        // Only cancel THIS tab's callback; keep the prompt alive if another tab coalesced into it
        pending.entries.splice(idx, 1);
        entry.callback(false);
        if (pending.entries.length === 0) {
          this.pendingPermissions.delete(requestId);
          const wasActive = this.activePromptId === requestId;
          if (wasActive) {
            this.activePromptId = null;
            this.presentNextPendingPrompt();
          }
        }
      };
      entry.onDestroyed = onDestroyed;
      wc.once('destroyed', onDestroyed);
    };

    // Coalesce concurrent requests for the same host + permission.
    // Never coalesce distinct `openExternal` target URLs so schemes/destinations are never hidden.
    for (const [, existing] of this.pendingPermissions) {
      const sameTarget = permission !== 'openExternal' || existing.targetUrl === targetUrl;
      if (existing.host === host && existing.permission === permission && sameTarget) {
        existing.entries.push(entry);
        if (effectiveMediaTypes?.length) {
          const mergedTypes = Array.from(
            new Set([...(existing.mediaTypes ?? []), ...effectiveMediaTypes])
          );
          const changed = mergedTypes.length !== (existing.mediaTypes?.length ?? 0);
          existing.mediaTypes = mergedTypes;
          if (changed && this.activePromptId === existing.requestId) {
            this.showOverlay({
              type: 'permission-prompt',
              requestId: existing.requestId,
              host: existing.host,
              url: existing.url,
              permission: existing.permission,
              mediaTypes: existing.mediaTypes,
              targetUrl: existing.targetUrl,
              externalScheme: existing.externalScheme
            });
          }
        }
        attachDestroyCleanup(existing.requestId);
        return;
      }
    }

    const requestId = crypto.randomUUID();
    this.pendingPermissions.set(requestId, {
      requestId,
      host,
      url,
      permission,
      mediaTypes: effectiveMediaTypes,
      targetUrl,
      externalScheme,
      entries: [entry]
    });
    attachDestroyCleanup(requestId);

    if (!this.activePromptId) {
      this.presentNextPendingPrompt();
    }
  }

  respondPermissionPrompt(
    requestId: string,
    decision: 'allow-always' | 'allow-once' | 'deny-always' | 'deny-once'
  ): void {
    const req = this.pendingPermissions.get(requestId);
    if (!req) return;
    this.pendingPermissions.delete(requestId);
    if (this.activePromptId === requestId) this.activePromptId = null;

    if (decision === 'allow-always') {
      // Never persist blanket `allow-always` for external protocol handlers (`ssh:`, `vscode:`, etc.)
      if (req.permission !== 'openExternal') {
        this.setSitePermission(req.host, req.permission, 'allow');
      }
      this.resolvePermissionEntries(req, true);
    } else if (decision === 'allow-once') {
      // Strictly one-time grant for this prompt only (no session-wide elevation)
      this.resolvePermissionEntries(req, true);
    } else if (decision === 'deny-always') {
      this.setSitePermission(req.host, req.permission, 'deny');
      this.resolvePermissionEntries(req, false);
    } else {
      this.resolvePermissionEntries(req, false);
    }

    this.presentNextPendingPrompt();
  }

  setSitePermission(
    host: string,
    permission: SitePermissionType,
    decision: SitePermissionDecision
  ): void {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return;
    if (permission !== 'media' && !CANONICAL_SITE_PERMISSION_SET.has(permission)) return;
    // Security invariant: never persist blanket 'allow' for external protocol handlers
    if (permission === 'openExternal' && decision === 'allow') return;

    if (this.isPrivateWindow) {
      const targets: SitePermissionType[] =
        permission === 'media' ? ['camera', 'microphone'] : [permission];
      const now = new Date().toISOString();
      for (const perm of targets) {
        const key = `${cleanHost}::${perm}`;
        this.sessionRevokedPermissions.delete(key);
        this.sessionPermissions.set(key, {
          host: cleanHost,
          permission: perm,
          decision,
          updatedAt: now
        });
      }
      this.onConfigChanged();
      return;
    }

    this.configStore.upsertSitePermission(cleanHost, permission, decision);
    this.onConfigChanged();
  }

  revokeSitePermission(host: string, permission: SitePermissionType): void {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return;
    if (this.isPrivateWindow) {
      const dropList: SitePermissionType[] =
        permission === 'media'
          ? ['media', 'camera', 'microphone']
          : permission === 'camera' || permission === 'microphone'
            ? [permission, 'media']
            : [permission];
      for (const perm of dropList) {
        const key = `${cleanHost}::${perm}`;
        this.sessionPermissions.delete(key);
        this.sessionRevokedPermissions.add(key);
      }
      this.onConfigChanged();
      return;
    }

    this.configStore.revokeSitePermission(cleanHost, permission);
    this.onConfigChanged();
  }

  resetSitePermissions(host: string): void {
    const cleanHost = normalizePermissionHost(host) || host.trim().toLowerCase();
    if (!cleanHost) return;
    if (this.isPrivateWindow) {
      for (const key of Array.from(this.sessionPermissions.keys())) {
        if (key.startsWith(`${cleanHost}::`)) {
          this.sessionPermissions.delete(key);
        }
      }
      for (const perm of CANONICAL_SITE_PERMISSION_SET) {
        this.sessionRevokedPermissions.add(`${cleanHost}::${perm}`);
      }
      this.sessionRevokedPermissions.add(`${cleanHost}::media`);
      this.onConfigChanged();
      return;
    }

    this.configStore.resetSitePermissions(cleanHost);
    this.onConfigChanged();
  }

  requestExtensionPermissions(
    extensionId: string,
    extensionName: string,
    permissions: string[],
    origins: string[]
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const requestId = crypto.randomUUID();
      this.pendingExtensionPermissions.set(requestId, {
        requestId,
        extensionId,
        extensionName,
        permissions,
        origins,
        resolve
      });
      if (!this.activePromptId) {
        this.presentNextPendingPrompt();
      }
    });
  }

  respondExtensionPermissionPrompt(requestId: string, granted: boolean): void {
    const req = this.pendingExtensionPermissions.get(requestId);
    if (!req) return;
    this.pendingExtensionPermissions.delete(requestId);
    if (this.activePromptId === requestId) this.activePromptId = null;
    req.resolve(granted);
    this.presentNextPendingPrompt();
  }
}
