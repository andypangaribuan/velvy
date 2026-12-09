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

export const MAX_CUSTOM_DOH_TEMPLATES = 4;
const MAX_SPLIT_TOKENS = 32;
const MAX_TEMPLATE_LEN = 512;
const MAX_RAW_TEMPLATES_LEN = 2560;
const RFC8484_TEST_QUERY = 'AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE';

// Reject ASCII controls, whitespace, C1 controls, zero-width/BOM, backslash, and RFC 6570 unsafe chars
const UNSAFE_TEMPLATE_CHARS_RE = /[\u0000-\u0020\u007F-\u009F\u200B-\u200F\uFEFF\\<>^`|"']/;
const INVALID_PERCENT_RE = /%(?![0-9A-Fa-f]{2})/;
const EMPTY_PORT_RE = /^https:\/\/(?:\[[^\]]+\]|[^/:?#]+):(?=\/|$|\?)/i;

export function getSecureDnsProvider(id: SecureDnsProviderId): SecureDnsProviderOption {
  return PROVIDER_BY_ID.get(id) ?? SECURE_DNS_PROVIDERS[0];
}

/**
 * Strictly validates and canonicalizes a single RFC 8484 DoH URI template so it matches
 * Chromium's `net::DnsOverHttpsServerConfig::FromString` requirements:
 * - HTTPS only, non-empty host, no credentials, no fragment (`#...`), no port `0` or empty port
 * - At most one `{?dns}` or `{&dns}` placeholder strictly at the end, consistent with `?` presence
 * - Passes a real RFC 8484 query test expansion
 * Returns the canonicalized template string (lowercased scheme/host, punycode IDN) or `null`.
 */
export function normalizeDohTemplate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TEMPLATE_LEN) return null;
  if (UNSAFE_TEMPLATE_CHARS_RE.test(trimmed)) return null;
  if (INVALID_PERCENT_RE.test(trimmed)) return null;

  let suffix: '' | '{?dns}' | '{&dns}' = '';
  let base = trimmed;
  if (trimmed.endsWith('{?dns}')) {
    suffix = '{?dns}';
    base = trimmed.slice(0, -6);
  } else if (trimmed.endsWith('{&dns}')) {
    suffix = '{&dns}';
    base = trimmed.slice(0, -6);
  }

  // Disallow any remaining/duplicate/mid-URI `{...}` expressions
  if (base.includes('{') || base.includes('}')) return null;
  if (EMPTY_PORT_RE.test(base)) return null;

  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.hash) return null;
  if (parsed.port === '0') return null;

  // Enforce RFC 8484 query-string consistency with `{?dns}` vs `{&dns}`
  if (suffix === '{?dns}' && base.includes('?')) return null;
  if (suffix === '{&dns}' && (!base.includes('?') || parsed.search.length <= 1)) return null;

  const canonicalBase = parsed.href;
  const canonical = `${canonicalBase}${suffix}`;
  if (canonical.length > MAX_TEMPLATE_LEN) return null;

  // Verify Chromium-equivalent test expansion for GET templates
  if (suffix) {
    const expandedStr =
      suffix === '{?dns}'
        ? `${canonicalBase}?dns=${RFC8484_TEST_QUERY}`
        : `${canonicalBase}&dns=${RFC8484_TEST_QUERY}`;
    try {
      const expanded = new URL(expandedStr);
      if (
        expanded.protocol !== 'https:' ||
        expanded.hash ||
        expanded.searchParams.get('dns') !== RFC8484_TEST_QUERY
      ) {
        return null;
      }
    } catch {
      return null;
    }
  }

  return canonical;
}

export function isValidDohTemplate(raw: string): boolean {
  return normalizeDohTemplate(raw) !== null;
}

export function parseCustomDohTemplates(raw: string): {
  valid: string[];
  invalid: string[];
  overflowCount: number;
} {
  const allTokens = raw
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const tokens = allTokens.slice(0, MAX_SPLIT_TOKENS);
  let extraTruncated = Math.max(0, allTokens.length - MAX_SPLIT_TOKENS);

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  let overflowCount = extraTruncated;

  for (const token of tokens) {
    const canonical = normalizeDohTemplate(token);
    if (!canonical) {
      invalid.push(token);
      continue;
    }
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    if (valid.length < MAX_CUSTOM_DOH_TEMPLATES) {
      valid.push(canonical);
    } else {
      overflowCount += 1;
    }
  }

  return { valid, invalid, overflowCount };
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
      ? raw.customTemplates.trim().slice(0, MAX_RAW_TEMPLATES_LEN)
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
    if (parsed.valid.length > 0 && parsed.invalid.length === 0 && parsed.overflowCount === 0) {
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
  const canonicalPreset = preset.template ? normalizeDohTemplate(preset.template) : null;
  if (canonicalPreset) {
    return {
      enableBuiltInResolver: true,
      secureDnsMode: 'secure',
      secureDnsServers: [canonicalPreset],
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
