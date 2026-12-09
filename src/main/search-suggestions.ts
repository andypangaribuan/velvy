import { net } from 'electron';
import type { SearchEngineId } from '@shared/types';
import { looksLikeUrl } from '@shared/url';

const SUGGEST_TIMEOUT_MS = 2500;
const MAX_SUGGESTIONS = 5;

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
    const clean = val.trim();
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

/**
 * Fetches live autocomplete search suggestions strictly in the Main Process
 * using Electron `net.fetch` (`credentials: 'omit'`).
 * Never sends empty queries, short `< 2` char queries, or URL-like/internal host strings.
 */
export async function fetchSearchSuggestions(
  rawQuery: string,
  engine: SearchEngineId
): Promise<string[]> {
  const query = rawQuery.trim();
  if (query.length < 2 || query.length > 160) return [];
  if (looksLikeUrl(query)) return [];

  const endpoint = buildSuggestEndpoint(query, engine);
  if (!endpoint) return [];

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SUGGEST_TIMEOUT_MS);

  try {
    const res = await net.fetch(endpoint, {
      method: 'GET',
      credentials: 'omit',
      headers: {
        Accept: 'application/json'
      },
      signal: abort.signal
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return parseSuggestPayload(data, query);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
