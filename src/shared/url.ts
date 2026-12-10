import type { SearchEngineId, SpaceRoutingRule } from './types';

export interface SearchEngineDefinition {
  id: SearchEngineId;
  name: string;
  urlTemplate: string; // Uses %s placeholder
}

export const SEARCH_ENGINES: SearchEngineDefinition[] = [
  { id: 'google', name: 'Google', urlTemplate: 'https://www.google.com/search?q=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', urlTemplate: 'https://duckduckgo.com/?q=%s' },
  { id: 'brave', name: 'Brave Search', urlTemplate: 'https://search.brave.com/search?q=%s' },
  { id: 'bing', name: 'Bing', urlTemplate: 'https://www.bing.com/search?q=%s' },
  { id: 'kagi', name: 'Kagi', urlTemplate: 'https://kagi.com/search?q=%s' },
  { id: 'perplexity', name: 'Perplexity', urlTemplate: 'https://www.perplexity.ai/search?q=%s' },
  { id: 'custom', name: 'Custom', urlTemplate: 'https://www.google.com/search?q=%s' }
];

const SAFE_EXPLICIT_SCHEMES = new Set(['http:', 'https:', 'file:', 'about:', 'chrome-extension:']);

export function getSearchEngineLabel(engine?: SearchEngineId): string {
  const def = SEARCH_ENGINES.find((e) => e.id === engine);
  return def ? def.name : 'Google';
}

export function buildSearchUrl(
  query: string,
  engine: SearchEngineId = 'google',
  customTemplate?: string
): string {
  const encoded = encodeURIComponent(query);
  if (engine === 'custom') {
    const trimmed = (customTemplate ?? '').trim();
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed.includes('%s') ? trimmed.replaceAll('%s', encoded) : `${trimmed}${encoded}`;
    }
  }
  const def = SEARCH_ENGINES.find((e) => e.id === engine) ?? SEARCH_ENGINES[0];
  return def.urlTemplate.replaceAll('%s', encoded);
}

function getSafeExplicitScheme(input: string): string | null {
  const match = input.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!match) return null;
  const scheme = `${match[1].toLowerCase()}:`;
  if (scheme === 'about:') return scheme;
  if (input.slice(scheme.length).startsWith('//') && SAFE_EXPLICIT_SCHEMES.has(scheme)) {
    return scheme;
  }
  return null;
}

export function looksLikeUrl(raw: string): boolean {
  const input = raw.trim();
  if (!input) return false;
  if (getSafeExplicitScheme(input)) return true;
  // Block dangerous schemes (javascript:, vbscript:, data:) from being treated as navigable URLs
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) return false;
  if (/^\[[0-9a-fA-F:]+\](:\d+)?([/?#].*)?$/.test(input)) return true;
  if (
    /^localhost(:\d+)?([/?#].*)?$/i.test(input) ||
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?([/?#].*)?$/.test(input)
  ) {
    return true;
  }
  if (/^:\d+([/?#].*)?$/.test(input)) return true;
  if (!/\s/.test(input) && (/^[^/?#]+:\d+([/?#].*)?$/.test(input) || /^[^/?#]+\.[^/?#]+/.test(input))) {
    return true;
  }
  if (!/\s/.test(input) && input.endsWith('/')) return true;
  return false;
}

/**
 * Returns true if the input should NEVER be sent to a third-party search-suggestion endpoint:
 * - any URL, port, IPv4/IPv6 address, or explicit scheme (including `sftp://`, `ssh://`, `postgres://`, `javascript:`, `data:`)
 * - strings containing `://`, `//`, `@`, `\`, or leading `:` (credentials, paths, ports)
 * - single-token internal hostnames matching configured internal apps/rules/certs
 */
export function shouldSuppressSearchSuggestions(
  raw: string,
  internalHints?: ReadonlySet<string>
): boolean {
  const input = raw.trim();
  if (input.length < 2 || input.length > 160) return true;
  if (looksLikeUrl(input)) return true;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input)) return true;
  if (input.startsWith(':') || input.includes('://') || input.includes('//') || input.includes('@') || input.includes('\\')) {
    return true;
  }
  // Unbracketed IPv6 or host:port-like tokens
  if (!/\s/.test(input) && /[0-9a-fA-F]*:[0-9a-fA-F]*:/.test(input)) {
    return true;
  }
  if (internalHints && internalHints.size > 0 && !/\s/.test(input)) {
    const lower = input.toLowerCase();
    if (internalHints.has(lower)) return true;
  }
  return false;
}

export function normalizeUrlInput(
  raw: string,
  searchEngine: SearchEngineId = 'google',
  customSearchUrl?: string
): string {
  const input = raw.trim();
  if (!input) return 'about:blank';

  // Explicit allowlisted schemes only (never allow javascript://, vbscript://, data://)
  if (getSafeExplicitScheme(input)) {
    return input;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
    return buildSearchUrl(input, searchEngine, customSearchUrl);
  }

  // Bracketed IPv6 with optional port/path/query/fragment
  if (/^\[[0-9a-fA-F:]+\](:\d+)?([/?#].*)?$/.test(input)) {
    const portMatch = input.match(/\]:(\d+)/);
    const port = portMatch ? Number(portMatch[1]) : 80;
    const scheme = port === 443 ? 'https' : 'http';
    return `${scheme}://${input}`;
  }

  // localhost or IPv4 with optional port/path/query/fragment
  if (
    /^localhost(:\d+)?([/?#].*)?$/i.test(input) ||
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?([/?#].*)?$/.test(input)
  ) {
    const portMatch = input.match(/^[^/?#]+:(\d+)/);
    const port = portMatch ? Number(portMatch[1]) : 80;
    const scheme = port === 443 ? 'https' : 'http';
    return `${scheme}://${input}`;
  }

  // Bare port shortcut like ":8080" or ":8080?folder=/app" -> http://localhost:8080...
  if (/^:\d+([/?#].*)?$/.test(input)) {
    const portMatch = input.match(/^:(\d+)/);
    const port = portMatch ? Number(portMatch[1]) : 80;
    return `${port === 443 ? 'https' : 'http'}://localhost${input}`;
  }

  // Internal/external hostname with dot or port and no whitespace
  if (!/\s/.test(input) && (/^[^/?#]+:\d+([/?#].*)?$/.test(input) || /^[^/?#]+\.[^/?#]+/.test(input))) {
    const portMatch = input.match(/^[^/?#]+:(\d+)/);
    if (portMatch) {
      const port = Number(portMatch[1]);
      return `${port === 443 ? 'https' : 'http'}://${input}`;
    }
    return `https://${input}`;
  }

  // Single internal hostname word with trailing slash e.g. "sftpgo/"
  if (!/\s/.test(input) && input.endsWith('/')) {
    return `http://${input}`;
  }

  // Fallback search query using configured search engine
  return buildSearchUrl(input, searchEngine, customSearchUrl);
}

/**
 * Validates web-content-initiated navigation targets (e.g. `window.open`, `target="_blank"`,
 * page context menu "Open Link / Image in New Tab / Glance / Split View") so untrusted
 * `http:` / `https:` pages cannot escalate via the Main Process into `file://`,
 * `chrome-extension://`, `chrome://`, `javascript:`, or `data:` URLs.
 */
export function isAllowedWebOriginTarget(targetUrl: string, openerUrl = ''): boolean {
  const raw = targetUrl.trim();
  if (!raw) return false;

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return false;
  }

  const proto = target.protocol.toLowerCase();
  if (proto === 'http:' || proto === 'https:') {
    return true;
  }
  if (proto === 'about:') {
    return raw.toLowerCase() === 'about:blank';
  }
  if (proto === 'chrome-extension:') {
    try {
      const opener = new URL(openerUrl);
      const targetExtId = target.host.toLowerCase();
      const openerExtId = opener.host.toLowerCase();
      return (
        opener.protocol === 'chrome-extension:' &&
        /^[a-p]{32}$/.test(targetExtId) &&
        openerExtId === targetExtId
      );
    } catch {
      return false;
    }
  }
  if (proto === 'file:') {
    try {
      return new URL(openerUrl).protocol === 'file:';
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Extracts a normalized lowercase hostname (without port or trailing dot) from an
 * HTTP(S)/WS(S) URL or hostname string. Preserves IPv6 bracketed hostname safely.
 */
export function normalizeBlockerHost(urlOrHost: string): string | null {
  const input = urlOrHost.trim();
  if (!input) return null;
  try {
    let withScheme: string;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
      withScheme = input;
    } else if (input.includes(':') && !input.startsWith('[') && /^[0-9a-fA-F:]+$/.test(input)) {
      // Bare IPv6 address without brackets
      withScheme = `https://[${input}]`;
    } else {
      withScheme = `https://${input}`;
    }
    const parsed = new URL(withScheme);
    if (
      parsed.protocol !== 'http:' &&
      parsed.protocol !== 'https:' &&
      parsed.protocol !== 'ws:' &&
      parsed.protocol !== 'wss:'
    ) {
      return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Extracts a normalized lowercase `host` (`hostname` + optional non-default `:port`,
 * without trailing dot) from an HTTP(S) URL or bare host[:port] string.
 * Returns `null` for non-HTTP(S) schemes (`about:`, `file:`, `chrome-extension:`, `javascript:`, etc.).
 */
export function normalizeSiteHost(urlOrHost: string): string | null {
  const input = urlOrHost.trim();
  if (!input) return null;
  try {
    let withScheme: string;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
      withScheme = input;
    } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input) && !/^[^:/]+:\d+(?:[/?#]|$)/.test(input)) {
      if (input.includes(':') && !input.startsWith('[') && /^[0-9a-fA-F:]+$/.test(input)) {
        withScheme = `https://[${input}]`;
      } else {
        return null;
      }
    } else if (input.includes(':') && !input.startsWith('[') && /^[0-9a-fA-F:]+$/.test(input)) {
      withScheme = `https://[${input}]`;
    } else {
      withScheme = `https://${input}`;
    }
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!hostname) return null;
    return parsed.port ? `${hostname}:${parsed.port}` : hostname;
  } catch {
    return null;
  }
}

/**
 * Shared truth table for whether automatic new tabs / popups are blocked on `host`.
 * When `globalEnabled` is true, all HTTP(S) hosts are blocked except those in `allowedHosts`.
 * When `globalEnabled` is false, only hosts in `blockedHosts` are blocked.
 */
export function isHostBlockedForNewTabs(
  host: string | null,
  globalEnabled: boolean,
  blockedHosts: readonly string[],
  allowedHosts: readonly string[]
): boolean {
  if (!host) return false;
  return globalEnabled ? !allowedHosts.includes(host) : blockedHosts.includes(host);
}

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale / RFC 6598 CGNAT
  return false;
}

/**
 * Returns true for localhost, loopback, private LAN/Tailscale IPs (including IPv4-mapped IPv6),
 * and internal self-hosted hostnames so internal tools (code-server, sftpgo, Grafana, Proxmox)
 * are never disrupted by community ad lists. Shared between Main Process and Renderers.
 */
export function isInternalOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '::' || host === '0.0.0.0') return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.ts.net')
  ) {
    return true;
  }

  // Single-label intranet hostnames (no dots, not IPv6)
  if (!host.includes('.') && !host.includes(':')) return true;

  // IPv4 private / loopback / link-local / CGNAT ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    return isPrivateIpv4Octets(Number(ipv4[1]), Number(ipv4[2]));
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10: fe80..febf), and IPv4-mapped (::ffff:...)
  if (host.includes(':')) {
    if (/^(fc|fd|fe[89ab])/i.test(host)) return true;
    const mappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
    }
    const mappedV4 = host.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i);
    if (mappedV4) {
      return isPrivateIpv4Octets(Number(mappedV4[1]), Number(mappedV4[2]));
    }
  }

  return false;
}

export function extractChromeExtensionId(raw: string): string | null {
  const input = raw.trim();
  // Direct 32-char extension ID (lowercase a-p)
  if (/^[a-p]{32}$/.test(input)) {
    return input;
  }
  // Chrome Web Store URL formats:
  // https://chromewebstore.google.com/detail/<name>/<id>
  // https://chrome.google.com/webstore/detail/<name>/<id>
  const match = input.match(/\/detail\/(?:[^/?#]+\/)?([a-p]{32})(?:[/?#]|$)/i);
  if (match) {
    return match[1].toLowerCase();
  }
  // Fallback: any 32-char a-p segment in URL path
  const seg = input.match(/(?:^|\/)([a-p]{32})(?:[/?#]|$)/i);
  return seg ? seg[1].toLowerCase() : null;
}

export function getDisplayHost(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'about:') return url;
    return parsed.host || url;
  } catch {
    return url;
  }
}

export function matchesAppModePattern(url: string, patterns: string[]): boolean {
  if (!url || !patterns.length) return false;
  const lower = url.toLowerCase();
  return patterns.some((pat) => {
    if (typeof pat !== 'string') return false;
    const clean = pat.trim().toLowerCase();
    if (!clean) return false;
    return lower.includes(clean);
  });
}

/**
 * Matches a URL against a Space Auto-Routing pattern.
 * Supports host wildcards (`*.internal`, `*.internal:8080`), URL/path wildcards
 * (`https://github.com/myorg/*`), and plain substrings (`localhost:8080`, `grafana`).
 */
export function matchesSpaceRoutingPattern(url: string, pattern: string): boolean {
  const clean = pattern.trim().toLowerCase();
  if (!clean || !url) return false;
  const lowerUrl = url.toLowerCase();

  let host = '';
  let hostname = '';
  let hostAndPath = '';
  try {
    const parsed = new URL(url);
    host = parsed.host.toLowerCase();
    hostname = parsed.hostname.toLowerCase();
    hostAndPath = `${host}${parsed.pathname.toLowerCase()}${parsed.search.toLowerCase()}`;
  } catch {
    // non-URL fallback
  }

  if (clean.includes('*')) {
    const escaped = clean.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
    const regex = new RegExp(`^${escaped}$`, 'i');
    const isHostOnlyPattern = !clean.includes('://') && !clean.includes('/');

    if (isHostOnlyPattern) {
      // Host-only wildcards (e.g. "*.internal") must ONLY match host/hostname — never query strings!
      if (host && regex.test(host)) return true;
      if (hostname && regex.test(hostname)) return true;
      if (clean.startsWith('*.')) {
        const apex = clean.slice(2);
        if (hostname === apex || host === apex) return true;
      }
      return false;
    }

    if (regex.test(lowerUrl)) return true;
    if (hostAndPath && regex.test(hostAndPath)) return true;
    return false;
  }

  return lowerUrl.includes(clean);
}

export function findMatchingSpaceRoute(
  url: string,
  rules: SpaceRoutingRule[],
  validSpaceIds: Set<string>
): string | null {
  if (!url || !rules.length) return null;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!validSpaceIds.has(rule.spaceId)) continue;
    if (matchesSpaceRoutingPattern(url, rule.pattern)) {
      return rule.spaceId;
    }
  }
  return null;
}
