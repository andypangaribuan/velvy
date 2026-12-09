import type { BookmarkEntry, SavePasswordInput } from '@shared/types';
import type { StoredPasswordEntry } from './password-store';

export interface ParsedBookmarkItem {
  title: string;
  url: string;
  createdAt?: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&');
}

function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Parses standard Netscape HTML Bookmark exports (Chrome, Safari, Firefox, Edge, Arc, Brave).
 * Strictly allows ONLY `http:` and `https:` URLs to prevent `javascript:` / `file:` / `data:` injection.
 */
export function parseNetscapeBookmarksHtml(html: string): {
  items: ParsedBookmarkItem[];
  skipped: number;
} {
  const items: ParsedBookmarkItem[] = [];
  const seenUrls = new Set<string>();
  let skipped = 0;

  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const innerRaw = match[2] ?? '';

    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = decodeHtmlEntities((hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim());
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
    seenUrls.add(dedupeKey);

    const strippedTitle = decodeHtmlEntities(innerRaw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    const title = strippedTitle || safeUrl;

    let createdAt: string | undefined;
    const addDateMatch = attrs.match(/\badd_date\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i);
    const addDateRaw = addDateMatch?.[1] ?? addDateMatch?.[2] ?? addDateMatch?.[3];
    if (addDateRaw) {
      const num = Number.parseInt(addDateRaw, 10);
      if (Number.isFinite(num) && num > 0) {
        // Netscape uses Unix seconds; guard against milliseconds/microseconds
        const ms = num > 1e12 ? Math.floor(num / 1000) : num * 1000;
        const d = new Date(ms);
        if (!Number.isNaN(d.getTime())) {
          createdAt = d.toISOString();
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
): string {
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

  for (const bm of bookmarks) {
    const safeUrl = sanitizeHttpUrl(bm.url);
    if (!safeUrl) continue;
    const parsedMs = Date.parse(bm.createdAt);
    const addDate = Number.isNaN(parsedMs) ? nowSec : Math.floor(parsedMs / 1000);
    lines.push(
      `        <DT><A HREF="${escapeHtml(safeUrl)}" ADD_DATE="${addDate}">${escapeHtml(bm.title || safeUrl)}</A>`
    );
  }

  lines.push('    </DL><p>', '</DL><p>', '');
  return lines.join('\n');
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
    const rawUrl = (r[urlIdx] ?? '').trim();
    const username = (r[userIdx] ?? '').trim();
    const password = r[passIdx] ?? '';
    const rawNote = noteIdx >= 0 ? (r[noteIdx] ?? '').trim() : '';
    const rawName = nameIdx >= 0 ? (r[nameIdx] ?? '').trim() : '';

    if (!rawUrl || !username || !password) {
      skipped += 1;
      continue;
    }

    const note = rawNote || (rawName && rawName !== rawUrl ? rawName : undefined);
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
