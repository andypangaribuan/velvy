import {
  DEFAULT_SECURE_DNS_CONFIG,
  SECURE_DNS_MODES,
  SECURE_DNS_PROVIDER_IDS,
  type SecureDnsConfig,
  type SecureDnsMode,
  type SecureDnsProviderId
} from './types';

export interface SecureDnsProviderOption {
  id: SecureDnsProviderId;
  name: string;
  description: string;
  template: string;
}

/**
 * Built-in DNS-over-HTTPS (RFC 8484) providers matching Chrome's Secure DNS provider list
 * plus popular privacy-focused DoH resolvers.
 */
export const SECURE_DNS_PROVIDERS: ReadonlyArray<SecureDnsProviderOption> = [
  {
    id: 'cloudflare',
    name: 'Cloudflare (1.1.1.1)',
    description: 'Fast, privacy-first DNS-over-HTTPS resolver',
    template: 'https://cloudflare-dns.com/dns-query'
  },
  {
    id: 'google',
    name: 'Google (Public DNS)',
    description: 'Global anycast Public DNS by Google',
    template: 'https://dns.google/dns-query{?dns}'
  },
  {
    id: 'quad9',
    name: 'Quad9 (9.9.9.9)',
    description: 'Security-focused DNS blocking known malicious domains',
    template: 'https://dns.quad9.net/dns-query'
  },
  {
    id: 'opendns',
    name: 'OpenDNS',
    description: 'Cisco OpenDNS encrypted resolver',
    template: 'https://doh.opendns.com/dns-query{?dns}'
  },
  {
    id: 'nextdns',
    name: 'NextDNS',
    description: 'Modern encrypted DNS (use Custom for your personal NextDNS ID)',
    template: 'https://dns.nextdns.io/dns-query'
  },
  {
    id: 'adguard',
    name: 'AdGuard DNS',
    description: 'Blocks ads, trackers, and phishing at the DNS level',
    template: 'https://dns.adguard-dns.com/dns-query'
  },
  {
    id: 'cleanbrowsing',
    name: 'CleanBrowsing (Family Filter)',
    description: 'Family-safe filtering for adult & malicious domains',
    template: 'https://doh.cleanbrowsing.org/doh/family-filter/'
  },
  {
    id: 'custom',
    name: 'Add custom DNS service provider',
    description: 'Enter one or more HTTPS RFC 8484 DoH template URLs',
    template: ''
  }
];

const PROVIDER_BY_ID = new Map<SecureDnsProviderId, SecureDnsProviderOption>(
  SECURE_DNS_PROVIDERS.map((p) => [p.id, p])
);

const MAX_CUSTOM_TEMPLATES = 4;
const MAX_TEMPLATE_LEN = 512;

export function getSecureDnsProvider(id: SecureDnsProviderId): SecureDnsProviderOption {
  return PROVIDER_BY_ID.get(id) ?? SECURE_DNS_PROVIDERS[0];
}

export function isValidDohTemplate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TEMPLATE_LEN) return false;
  // Disallow ASCII control characters, whitespace, or backslashes
  if (/[\u0000-\u0020\u007F\\]/.test(trimmed)) return false;

  // RFC 8484 § 3 allows an optional `{?dns}` (or `{&dns}` if query already exists) URI template variable.
  // Reject any other unrecognized `{...}` placeholders.
  const withoutDnsVar = trimmed.replaceAll('{?dns}', '').replaceAll('{&dns}', '');
  if (withoutDnsVar.includes('{') || withoutDnsVar.includes('}')) return false;

  try {
    const parsed = new URL(withoutDnsVar);
    if (parsed.protocol !== 'https:') return false;
    if (!parsed.hostname) return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

export function parseCustomDohTemplates(raw: string): {
  valid: string[];
  invalid: string[];
} {
  const tokens = raw
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, MAX_CUSTOM_TEMPLATES);

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    if (isValidDohTemplate(token)) {
      if (!seen.has(token)) {
        seen.add(token);
        valid.push(token);
      }
    } else {
      invalid.push(token);
    }
  }

  return { valid, invalid };
}

export function normalizeSecureDnsConfig(
  raw: Partial<SecureDnsConfig> | undefined,
  fallback: SecureDnsConfig = DEFAULT_SECURE_DNS_CONFIG
): SecureDnsConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }

  const mode: SecureDnsMode = (SECURE_DNS_MODES as readonly string[]).includes(raw.mode as string)
    ? (raw.mode as SecureDnsMode)
    : fallback.mode;

  const provider: SecureDnsProviderId = (SECURE_DNS_PROVIDER_IDS as readonly string[]).includes(
    raw.provider as string
  )
    ? (raw.provider as SecureDnsProviderId)
    : fallback.provider;

  const customTemplates =
    typeof raw.customTemplates === 'string'
      ? raw.customTemplates.trim().slice(0, MAX_TEMPLATE_LEN * MAX_CUSTOM_TEMPLATES)
      : fallback.customTemplates;

  return {
    mode,
    provider,
    customTemplates
  };
}

export interface ResolvedHostResolverConfig {
  enableBuiltInResolver: boolean;
  secureDnsMode: SecureDnsMode;
  secureDnsServers: string[];
  fallbackToAutomatic: boolean;
}

/**
 * Converts persisted `SecureDnsConfig` into safe Electron `app.configureHostResolver` options.
 * Never passes `secureDnsMode: 'secure'` with an empty server list (which would break all DNS).
 */
export function resolveHostResolverConfig(config: SecureDnsConfig): ResolvedHostResolverConfig {
  if (config.mode === 'off') {
    return {
      enableBuiltInResolver: true,
      secureDnsMode: 'off',
      secureDnsServers: [],
      fallbackToAutomatic: false
    };
  }

  if (config.mode === 'automatic') {
    return {
      enableBuiltInResolver: true,
      secureDnsMode: 'automatic',
      secureDnsServers: [],
      fallbackToAutomatic: false
    };
  }

  // mode === 'secure'
  if (config.provider === 'custom') {
    const parsed = parseCustomDohTemplates(config.customTemplates);
    if (parsed.valid.length > 0 && parsed.invalid.length === 0) {
      return {
        enableBuiltInResolver: true,
        secureDnsMode: 'secure',
        secureDnsServers: parsed.valid,
        fallbackToAutomatic: false
      };
    }
    return {
      enableBuiltInResolver: true,
      secureDnsMode: 'automatic',
      secureDnsServers: [],
      fallbackToAutomatic: true
    };
  }

  const preset = getSecureDnsProvider(config.provider);
  if (preset.template && isValidDohTemplate(preset.template)) {
    return {
      enableBuiltInResolver: true,
      secureDnsMode: 'secure',
      secureDnsServers: [preset.template],
      fallbackToAutomatic: false
    };
  }

  return {
    enableBuiltInResolver: true,
    secureDnsMode: 'automatic',
    secureDnsServers: [],
    fallbackToAutomatic: true
  };
}
