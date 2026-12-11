import type {
  BrowserSnapshot,
  SitePermissionRule,
  SitePermissionType
} from './types';
import { normalizeSiteHost } from './url';

export type CanonicalSitePermissionType = Exclude<SitePermissionType, 'media'>;

export interface SitePermissionMeta {
  id: CanonicalSitePermissionType;
  label: string;
  shortLabel: string;
  description: string;
  /** Security invariant: external protocol launchers never support blanket persistent allow. */
  blockOnly?: boolean;
  /** Private Network Access is auto-allowed on localhost/LAN origins. */
  autoAllowOnLocal?: boolean;
}

export const SITE_PERMISSION_CATALOG: ReadonlyArray<SitePermissionMeta> = [
  {
    id: 'geolocation',
    label: 'Location',
    shortLabel: 'Location',
    description: 'Know your physical location.'
  },
  {
    id: 'camera',
    label: 'Camera',
    shortLabel: 'Camera',
    description: 'Use your Mac camera for video calls or capture.'
  },
  {
    id: 'microphone',
    label: 'Microphone',
    shortLabel: 'Microphone',
    description: 'Use your microphone for voice calls or recording.'
  },
  {
    id: 'notifications',
    label: 'Notifications',
    shortLabel: 'Notifications',
    description: 'Show macOS desktop notifications.'
  },
  {
    id: 'display-capture',
    label: 'Screen Share',
    shortLabel: 'Screen Share',
    description: 'Capture your screen, window, or browser tab.'
  },
  {
    id: 'clipboard-read',
    label: 'Clipboard',
    shortLabel: 'Clipboard',
    description: 'Read text and images copied to your clipboard.'
  },
  {
    id: 'midi',
    label: 'MIDI Devices',
    shortLabel: 'MIDI',
    description: 'Access connected MIDI musical instruments and controllers.'
  },
  {
    id: 'sensors',
    label: 'Motion Sensors',
    shortLabel: 'Sensors',
    description: 'Read motion, accelerometer, and orientation sensors.'
  },
  {
    id: 'window-management',
    label: 'Window Management',
    shortLabel: 'Windows',
    description: 'Detect connected displays and position windows across screens.'
  },
  {
    id: 'idle-detection',
    label: 'Idle Detection',
    shortLabel: 'Idle',
    description: 'Detect when your Mac is idle or screen-locked.'
  },
  {
    id: 'speaker-selection',
    label: 'Audio Output',
    shortLabel: 'Speakers',
    description: 'Select specific audio output devices.'
  },
  {
    id: 'local-network',
    label: 'Local Network',
    shortLabel: 'Local Net',
    description: 'Connect to localhost or devices on your local network.',
    autoAllowOnLocal: true
  },
  {
    id: 'openExternal',
    label: 'External Applications',
    shortLabel: 'External Apps',
    description: 'Launch external macOS apps via custom URL schemes (always asks unless blocked).',
    blockOnly: true
  }
];

export const CANONICAL_SITE_PERMISSION_SET = new Set<string>(
  SITE_PERMISSION_CATALOG.map((item) => item.id)
);

export const SITE_PERMISSION_META_BY_ID: Record<CanonicalSitePermissionType, SitePermissionMeta> =
  SITE_PERMISSION_CATALOG.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<CanonicalSitePermissionType, SitePermissionMeta>
  );

export function getSitePermissionLabel(permission: SitePermissionType): string {
  if (permission === 'media') return 'Camera & Microphone';
  return SITE_PERMISSION_META_BY_ID[permission]?.label ?? permission;
}

export function getSitePermissionShortLabel(permission: SitePermissionType): string {
  if (permission === 'media') return 'Camera & Mic';
  return SITE_PERMISSION_META_BY_ID[permission]?.shortLabel ?? permission;
}

export function normalizePermissionHost(urlOrHost: string): string {
  return normalizeSiteHost(urlOrHost) ?? '';
}

/**
 * Expands any legacy `'media'` rule into `'camera'` + `'microphone'` without overriding
 * explicit per-device rules, and overlays Private-window session rules on top of persisted rules.
 */
export function getEffectiveSitePermissions(
  snapshot: Pick<BrowserSnapshot, 'config' | 'isPrivateWindow' | 'sessionSitePermissions'>
): SitePermissionRule[] {
  const map = new Map<string, SitePermissionRule>();

  const applyList = (list: SitePermissionRule[] | undefined): void => {
    if (!Array.isArray(list)) return;
    // First apply legacy 'media' entries so explicit 'camera'/'microphone' entries win
    for (const rule of list) {
      if (rule.permission !== 'media') continue;
      const host = rule.host.trim().toLowerCase();
      if (!host) continue;
      for (const expanded of ['camera', 'microphone'] as const) {
        const key = `${host}::${expanded}`;
        if (!map.has(key)) {
          map.set(key, {
            host,
            permission: expanded,
            decision: rule.decision,
            updatedAt: rule.updatedAt
          });
        }
      }
    }
    for (const rule of list) {
      if (rule.permission === 'media') continue;
      if (!CANONICAL_SITE_PERMISSION_SET.has(rule.permission)) continue;
      const host = rule.host.trim().toLowerCase();
      if (!host) continue;
      map.set(`${host}::${rule.permission}`, {
        host,
        permission: rule.permission,
        decision: rule.decision,
        updatedAt: rule.updatedAt
      });
    }
  };

  if (snapshot.isPrivateWindow && Array.isArray(snapshot.sessionSitePermissions)) {
    applyList(snapshot.sessionSitePermissions);
  } else {
    applyList(snapshot.config.sitePermissions);
  }

  return Array.from(map.values());
}

export function getPermissionsForHost(
  rules: ReadonlyArray<SitePermissionRule>,
  host: string
): SitePermissionRule[] {
  const cleanHost = host.trim().toLowerCase();
  if (!cleanHost) return [];
  const orderIndex = new Map<string, number>(
    SITE_PERMISSION_CATALOG.map((item, idx) => [item.id, idx])
  );
  return rules
    .filter((r) => r.host.toLowerCase() === cleanHost)
    .sort((a, b) => (orderIndex.get(a.permission) ?? 99) - (orderIndex.get(b.permission) ?? 99));
}
