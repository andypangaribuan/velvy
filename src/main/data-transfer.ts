import type { BookmarkEntry, SavePasswordInput } from '@shared/types';
import type { StoredPasswordEntry } from './password-store';

export interface ParsedBookmarkItem {
  title: string;
  url: string;
  createdAt?: string;
}

export const MAX_IMPORT_BOOKMARKS = 10_000;
export const MAX_IMPORT_PASSWORDS = 5_000;
const MAX_BOOKMARK_TITLE_LEN = 512;
const MAX_BOOKMARK_URL_LEN = 4_096;
const MAX_PASSWORD_USERNAME_LEN = 512;
const MAX_PASSWORD_NOTE_LEN = 1_000;

const MIN_VALID_TIMESTAMP_MS = Date.UTC(1990, 0, 1);
const MAX_VALID_TIMESTAMP_MS = Date.UTC(2100, 0, 1);

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
};

/**
 * Single-pass HTML entity decoder — prevents double-unescaping (e.g. `&#38;lt;` -> `&lt;`, never `<`).
 */
function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-zA-Z]{2,6}));/g, (full, hex?: string, dec?: string, named?: string) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    if (named) {
      const lower = named.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)) {
        return NAMED_HTML_ENTITIES[lower];
      }
    }
    return full;
  });
}

function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_BOOKMARK_URL_LEN) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href.length <= MAX_BOOKMARK_URL_LEN ? parsed.href : null;
  } catch {
    return null;
  }
}

function findNextAnchorOpen(lower: string, from: number): number {
  const len = lower.length;
  let idx = from;
  while (idx < len) {
    const found = lower.indexOf('<a', idx);
    if (found < 0) return -1;
    const ch = lower[found + 2];
    if (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      return found;
    }
    idx = found + 2;
  }
  return -1;
}

/**
 * Strictly linear O(N) Netscape HTML Bookmark parser (immune to polynomial ReDoS on malformed HTML).
 * Uses monotonic cursors for `<a` and `</a` so every character in the input is scanned at most a
 * constant number of times even on adversarial inputs with tens of thousands of unclosed tags.
 * Allows ONLY `http:` and `https:` URLs to prevent `javascript:` / `file:` / `data:` injection.
 */
export function parseNetscapeBookmarksHtml(html: string): {
  items: ParsedBookmarkItem[];
  skipped: number;
} {
  const items: ParsedBookmarkItem[] = [];
  const seenUrls = new Set<string>();
  let skipped = 0;

  const lower = html.toLowerCase();
  const len = html.length;
  let pos = 0;
  let cachedNextOpen = findNextAnchorOpen(lower, 0);
  let cachedNextClose = lower.indexOf('</a', 0);

  while (pos < len) {
    if (cachedNextOpen < pos) {
      cachedNextOpen = findNextAnchorOpen(lower, pos);
    }
    const openIdx = cachedNextOpen;
    if (openIdx < 0) break;

    const afterA = openIdx + 2;

    // Scan forward to closing `>` of opening tag while respecting single/double quoted attribute values
    let tagEnd = -1;
    let quote: string | null = null;
    for (let i = afterA; i < len; i += 1) {
      const c = html[i];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        tagEnd = i;
        break;
      }
    }
    if (tagEnd < 0) break;

    // Advance monotonic `</a` and next `<a` cursors past `tagEnd`
    if (cachedNextClose !== -1 && cachedNextClose <= tagEnd) {
      cachedNextClose = lower.indexOf('</a', tagEnd + 1);
    }
    // No closing `</a>` remains anywhere in the document -> stop immediately in O(1)
    if (cachedNextClose < 0) break;

    if (cachedNextOpen <= tagEnd) {
      cachedNextOpen = findNextAnchorOpen(lower, tagEnd + 1);
    }

    // If another `<a` opens before the next `</a>`, this anchor is unclosed -> skip in O(1)
    if (cachedNextOpen >= 0 && cachedNextOpen < cachedNextClose) {
      pos = cachedNextOpen;
      continue;
    }

    const closeIdx = cachedNextClose;
    const closeTagEnd = lower.indexOf('>', closeIdx + 3);
    pos = closeTagEnd >= 0 ? closeTagEnd + 1 : closeIdx + 3;

    const attrs = html.slice(afterA, tagEnd);
    const innerRaw = html.slice(tagEnd + 1, closeIdx);

    // Match standalone `href` attribute only (never `data-href` or `xlink:href`)
    const hrefMatch = attrs.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = decodeHtmlEntities(
      (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim()
    );
    const safeUrl = sanitizeHttpUrl(rawHref);
    if (!safeUrl) {
      skipped += 1;
      continue;
    }

    const dedupeKey = safeUrl.toLowerCase();
    if (seenUrls.has(dedupeKey)) {
      skipped += 1;
      continue;
    }

    if (items.length >= MAX_IMPORT_BOOKMARKS) {
      skipped += 1;
      continue;
    }
    seenUrls.add(dedupeKey);

    const strippedTitle = decodeHtmlEntities(innerRaw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_BOOKMARK_TITLE_LEN);
    const title = strippedTitle || safeUrl.slice(0, MAX_BOOKMARK_TITLE_LEN);

    let createdAt: string | undefined;
    const addDateMatch = attrs.match(/(?:^|\s)add_date\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i);
    const addDateRaw = addDateMatch?.[1] ?? addDateMatch?.[2] ?? addDateMatch?.[3];
    if (addDateRaw) {
      const num = Number.parseInt(addDateRaw, 10);
      if (Number.isFinite(num) && num > 0) {
        // Support Unix seconds (10 digits), milliseconds (13 digits), and Chromium microseconds (16+ digits)
        const ms = num >= 1e15 ? Math.floor(num / 1000) : num >= 1e12 ? num : num * 1000;
        if (ms >= MIN_VALID_TIMESTAMP_MS && ms <= MAX_VALID_TIMESTAMP_MS) {
          createdAt = new Date(ms).toISOString();
        }
      }
    }

    items.push({ title, url: safeUrl, createdAt });
  }

  return { items, skipped };
}

/**
 * Serializes Space bookmarks into standard Netscape Bookmark HTML format
 * compatible with Chrome, Safari, Firefox, Edge, and Arc.
 */
export function serializeNetscapeBookmarksHtml(
  spaceName: string,
  bookmarks: BookmarkEntry[]
): { html: string; count: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. It will be read and overwritten. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    `    <DT><H3 ADD_DATE="${nowSec}" LAST_MODIFIED="${nowSec}">Velvy — ${escapeHtml(spaceName)}</H3>`,
    '    <DL><p>'
  ];

  let count = 0;
  for (const bm of bookmarks) {
    const safeUrl = sanitizeHttpUrl(bm.url);
    if (!safeUrl) continue;
    const parsedMs = Date.parse(bm.createdAt);
    const addDate = Number.isNaN(parsedMs) ? nowSec : Math.floor(parsedMs / 1000);
    lines.push(
      `        <DT><A HREF="${escapeHtml(safeUrl)}" ADD_DATE="${addDate}">${escapeHtml(bm.title || safeUrl)}</A>`
    );
    count += 1;
  }

  lines.push('    </DL><p>', '</DL><p>', '');
  return { html: lines.join('\n'), count };
}

/**
 * RFC 4180 compliant CSV parser handling UTF-8 BOM, quoted fields, escaped quotes (`""`),
 * embedded commas, and embedded CRLF/LF newlines.
 */
export function parseCsvRows(rawText: string): string[][] {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      if (text[i + 1] === '\n') i += 1;
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) {
    rows.push(row);
  }
  return rows;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

/**
 * Parses password CSV files exported from Chrome, Safari, Edge, Brave, Arc, Firefox,
 * Bitwarden, or 1Password into normalized `SavePasswordInput` items.
 */
export function parsePasswordsCsv(csvText: string): {
  items: SavePasswordInput[];
  skipped: number;
  error?: string;
} {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { items: [], skipped: 0, error: 'CSV file does not contain any password rows.' };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s_-]+/g, ''));
  const findCol = (candidates: string[]): number => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const urlIdx = findCol(['url', 'loginuri', 'uri', 'website', 'origin', 'hostname', 'host']);
  const userIdx = findCol(['username', 'loginusername', 'user', 'email', 'login']);
  const passIdx = findCol(['password', 'loginpassword', 'pass']);
  const noteIdx = findCol(['note', 'notes', 'comment', 'comments']);
  const nameIdx = findCol(['name', 'title']);

  if (urlIdx < 0 || userIdx < 0 || passIdx < 0) {
    return {
      items: [],
      skipped: 0,
      error:
        'Unrecognized CSV header. Expected columns like url, username, and password (Chrome / Bitwarden / Safari / Firefox format).'
    };
  }

  const items: SavePasswordInput[] = [];
  let skipped = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const rawUrl = (r[urlIdx] ?? '').trim().slice(0, MAX_BOOKMARK_URL_LEN);
    const username = (r[userIdx] ?? '').trim().slice(0, MAX_PASSWORD_USERNAME_LEN);
    const password = (r[passIdx] ?? '').slice(0, 4096);
    const rawNote = noteIdx >= 0 ? (r[noteIdx] ?? '').trim() : '';
    const rawName = nameIdx >= 0 ? (r[nameIdx] ?? '').trim() : '';

    if (!rawUrl || !username || !password) {
      skipped += 1;
      continue;
    }

    if (items.length >= MAX_IMPORT_PASSWORDS) {
      skipped += 1;
      continue;
    }

    const rawLabel = rawNote || (rawName && rawName !== rawUrl ? rawName : '');
    const note = rawLabel ? rawLabel.slice(0, MAX_PASSWORD_NOTE_LEN) : undefined;
    items.push({
      urlOrHost: rawUrl,
      username,
      password,
      note
    });
  }

  return { items, skipped };
}

/**
 * Serializes decrypted vault entries into Chrome-compatible RFC 4180 CSV (`name,url,username,password,note`).
 */
export function serializePasswordsCsv(entries: StoredPasswordEntry[]): string {
  const lines: string[] = ['name,url,username,password,note'];
  for (const entry of entries) {
    const cells = [
      escapeCsvCell(entry.host),
      escapeCsvCell(entry.origin || `https://${entry.host}`),
      escapeCsvCell(entry.username),
      escapeCsvCell(entry.password),
      escapeCsvCell(entry.note ?? '')
    ];
    lines.push(cells.join(','));
  }
  return `${lines.join('\n')}\n`;
}
