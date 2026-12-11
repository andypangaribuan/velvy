import { net } from 'electron';
import type { SearchEngineId } from '@shared/types';
import { shouldSuppressSearchSuggestions } from '@shared/url';

const SUGGEST_TIMEOUT_MS = 2500;
const MAX_SUGGESTIONS = 5;
const MAX_RESPONSE_BYTES = 64 * 1024; // 64 KB hard response cap
const MAX_SUGGESTION_LEN = 200;
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 32;

const CONTROL_AND_BIDI_RE = /[\x00-\x1f\x7f\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

interface CacheEntry {
  suggestions: string[];
  expiresAt: number;
}

const suggestionCache = new Map<string, CacheEntry>();

function buildSuggestEndpoint(query: string, engine: SearchEngineId): string | null {
  const encoded = encodeURIComponent(query);
  switch (engine) {
    case 'google':
      return `https://suggestqueries.google.com/complete/search?client=firefox&q=${encoded}`;
    case 'duckduckgo':
      return `https://duckduckgo.com/ac/?q=${encoded}&type=list`;
    case 'brave':
      return `https://search.brave.com/api/suggest?q=${encoded}`;
    case 'bing':
      return `https://api.bing.com/osjson.aspx?query=${encoded}`;
    case 'kagi':
      return `https://kagi.com/api/autosuggest?q=${encoded}`;
    case 'perplexity':
    case 'custom':
    default:
      return null;
  }
}

export function parseSuggestPayload(raw: unknown, originalQuery: string): string[] {
  const seen = new Set<string>();
  const normalizedOrig = originalQuery.trim().toLowerCase();
  const results: string[] = [];

  const pushCandidate = (val: unknown): void => {
    if (typeof val !== 'string') return;
    const clean = val.replace(CONTROL_AND_BIDI_RE, '').trim().slice(0, MAX_SUGGESTION_LEN).trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (lower === normalizedOrig || seen.has(lower)) return;
    seen.add(lower);
    results.push(clean);
  };

  // Standard OpenSearch JSON format: [query, [suggestion1, suggestion2, ...]]
  if (Array.isArray(raw)) {
    if (raw.length >= 2 && Array.isArray(raw[1])) {
      for (const item of raw[1]) {
        pushCandidate(item);
        if (results.length >= MAX_SUGGESTIONS) break;
      }
      return results;
    }
    // Fallback object list format: [{ phrase: "..." }, ...]
    for (const item of raw) {
      if (item && typeof item === 'object' && 'phrase' in item) {
        pushCandidate((item as { phrase?: unknown }).phrase);
      } else {
        pushCandidate(item);
      }
      if (results.length >= MAX_SUGGESTIONS) break;
    }
  }

  return results;
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string | null> {
  const contentLen = Number.parseInt(res.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    return null;
  }
  if (!res.body) {
    const text = await res.text();
    return Buffer.byteLength(text, 'utf8') <= maxBytes ? text : null;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
}

/**
 * Fetches live autocomplete search suggestions strictly in the Main Process
 * using Electron `net.fetch` (`credentials: 'omit'`, `redirect: 'error'`, 64 KB body cap).
 * Never sends URLs, schemes (`sftp://`, `ssh://`, etc.), credentials, local/internal hostnames,
 * or Private window queries.
 */
export async function fetchSearchSuggestions(
  rawQuery: string,
  engine: SearchEngineId,
  opts?: {
    signal?: AbortSignal;
    internalHints?: ReadonlySet<string>;
  }
): Promise<string[]> {
  const query = rawQuery.trim();
  if (shouldSuppressSearchSuggestions(query, opts?.internalHints)) return [];

  const endpoint = buildSuggestEndpoint(query, engine);
  if (!endpoint) return [];

  const cacheKey = `${engine}:${query.toLowerCase()}`;
  const now = Date.now();
  const cached = suggestionCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.suggestions;
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SUGGEST_TIMEOUT_MS);
  const onParentAbort = (): void => abort.abort();
  opts?.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await net.fetch(endpoint, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      headers: {
        Accept: 'application/json'
      },
      signal: abort.signal
    });
    if (!res.ok) return [];

    const text = await readBoundedText(res, MAX_RESPONSE_BYTES);
    if (!text) return [];
    const data = JSON.parse(text) as unknown;
    const suggestions = parseSuggestPayload(data, query);

    if (suggestionCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = suggestionCache.keys().next().value;
      if (oldestKey) suggestionCache.delete(oldestKey);
    }
    suggestionCache.set(cacheKey, {
      suggestions,
      expiresAt: Date.now() + CACHE_TTL_MS
    });

    return suggestions;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onParentAbort);
  }
}
