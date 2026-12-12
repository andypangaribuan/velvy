import { isBookmarkFolder, isBookmarkLeaf, MAX_BOOKMARK_FOLDER_DEPTH } from '@shared/bookmarks';
import type { BookmarkNode, SavePasswordInput } from '@shared/types';
import type { StoredPasswordEntry } from './password-store';

export interface ParsedBookmarkLeaf {
  type: 'bookmark';
  title: string;
  url: string;
  createdAt?: string;
}

export interface ParsedBookmarkFolder {
  type: 'folder';
  title: string;
  createdAt?: string;
  children: ParsedBookmarkNode[];
}

export type ParsedBookmarkNode = ParsedBookmarkLeaf | ParsedBookmarkFolder;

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

function findNextTagEnd(html: string, from: number): number {
  const len = html.length;
  let quote: string | null = null;
  for (let i = from; i < len; i += 1) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return i;
    }
  }
  return -1;
}

function parseAddDateAttr(attrs: string): string | undefined {
  const addDateMatch = attrs.match(/(?:^|\s)add_date\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i);
  const addDateRaw = addDateMatch?.[1] ?? addDateMatch?.[2] ?? addDateMatch?.[3];
  if (!addDateRaw) return undefined;
  const num = Number.parseInt(addDateRaw, 10);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  // Support Unix seconds (10 digits), milliseconds (13 digits), and Chromium microseconds (16+ digits)
  const ms = num >= 1e15 ? Math.floor(num / 1000) : num >= 1e12 ? num : num * 1000;
  if (ms >= MIN_VALID_TIMESTAMP_MS && ms <= MAX_VALID_TIMESTAMP_MS) {
    return new Date(ms).toISOString();
  }
  return undefined;
}

function pruneEmptyParsedFolders(nodes: ParsedBookmarkNode[]): ParsedBookmarkNode[] {
  const out: ParsedBookmarkNode[] = [];
  for (const node of nodes) {
    if (node.type === 'folder') {
      const cleaned = pruneEmptyParsedFolders(node.children);
      if (cleaned.length > 0) {
        out.push({ ...node, children: cleaned });
      }
    } else {
      out.push(node);
    }
  }
  return out;
}

/**
 * Strictly linear O(N) Netscape HTML Bookmark parser preserving nested `<H3>` + `<DL>` folders
 * (immune to polynomial ReDoS on malformed HTML).
 * Allows ONLY `http:` and `https:` URLs to prevent `javascript:` / `file:` / `data:` injection.
 */
export function parseNetscapeBookmarksHtml(html: string): {
  nodes: ParsedBookmarkNode[];
  skipped: number;
} {
  const root: ParsedBookmarkNode[] = [];
  const stack: Array<{ list: ParsedBookmarkNode[]; folderDepth: number }> = [
    { list: root, folderDepth: 0 }
  ];
  let pendingFolder: { title: string; createdAt?: string } | null = null;
  const seenUrls = new Set<string>();
  let totalBookmarks = 0;
  let skipped = 0;

  const lower = html.toLowerCase();
  const len = html.length;
  let pos = 0;

  while (pos < len) {
    const lt = lower.indexOf('<', pos);
    if (lt < 0) break;

    const c1 = lower[lt + 1];
    const c2 = lower[lt + 2];
    const c3 = lower[lt + 3];

    const isTagBoundary = (ch: string | undefined): boolean =>
      ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '/';

    // <DL ...>
    if (c1 === 'd' && c2 === 'l' && isTagBoundary(c3)) {
      const tagEnd = findNextTagEnd(html, lt + 3);
      if (tagEnd < 0) break;
      pos = tagEnd + 1;
      const top = stack[stack.length - 1];
      if (pendingFolder) {
        if (top.folderDepth < MAX_BOOKMARK_FOLDER_DEPTH) {
          const folder: ParsedBookmarkFolder = {
            type: 'folder',
            title: pendingFolder.title,
            createdAt: pendingFolder.createdAt,
            children: []
          };
          top.list.push(folder);
          stack.push({ list: folder.children, folderDepth: top.folderDepth + 1 });
        } else {
          // Depth limit reached: flatten deeper folders into current container
          stack.push({ list: top.list, folderDepth: top.folderDepth });
        }
        pendingFolder = null;
      } else {
        stack.push({ list: top.list, folderDepth: top.folderDepth });
      }
      continue;
    }

    // </DL>
    if (c1 === '/' && c2 === 'd' && c3 === 'l' && isTagBoundary(lower[lt + 4])) {
      const tagEnd = findNextTagEnd(html, lt + 4);
      pos = tagEnd >= 0 ? tagEnd + 1 : lt + 4;
      pendingFolder = null;
      if (stack.length > 1) {
        stack.pop();
      }
      continue;
    }

    // <H3 ...>Folder Title</H3>
    if (c1 === 'h' && c2 === '3' && isTagBoundary(c3)) {
      const tagEnd = findNextTagEnd(html, lt + 3);
      if (tagEnd < 0) break;
      const closeIdx = lower.indexOf('</h3', tagEnd + 1);
      if (closeIdx < 0) {
        pos = tagEnd + 1;
        continue;
      }
      const closeEnd = lower.indexOf('>', closeIdx + 4);
      pos = closeEnd >= 0 ? closeEnd + 1 : closeIdx + 4;

      const attrs = html.slice(lt + 3, tagEnd);
      const innerRaw = html.slice(tagEnd + 1, closeIdx);
      const title = decodeHtmlEntities(innerRaw.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_BOOKMARK_TITLE_LEN);
      pendingFolder = {
        title: title || 'Folder',
        createdAt: parseAddDateAttr(attrs)
      };
      continue;
    }

    // <A ...>Bookmark Title</A>
    if (c1 === 'a' && isTagBoundary(c2)) {
      const tagEnd = findNextTagEnd(html, lt + 2);
      if (tagEnd < 0) break;
      const closeIdx = lower.indexOf('</a', tagEnd + 1);
      if (closeIdx < 0) break;
      const nextA = lower.indexOf('<a', tagEnd + 1);
      if (nextA >= 0 && nextA < closeIdx && isTagBoundary(lower[nextA + 2])) {
        pos = nextA;
        continue;
      }
      const closeEnd = lower.indexOf('>', closeIdx + 3);
      pos = closeEnd >= 0 ? closeEnd + 1 : closeIdx + 3;

      const attrs = html.slice(lt + 2, tagEnd);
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
      if (seenUrls.has(dedupeKey) || totalBookmarks >= MAX_IMPORT_BOOKMARKS) {
        skipped += 1;
        continue;
      }
      seenUrls.add(dedupeKey);
      totalBookmarks += 1;

      const strippedTitle = decodeHtmlEntities(innerRaw.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_BOOKMARK_TITLE_LEN);
      const title = strippedTitle || safeUrl.slice(0, MAX_BOOKMARK_TITLE_LEN);

      stack[stack.length - 1].list.push({
        type: 'bookmark',
        title,
        url: safeUrl,
        createdAt: parseAddDateAttr(attrs)
      });
      continue;
    }

    pos = lt + 1;
  }

  let nodes = pruneEmptyParsedFolders(root);
  // Unwrap Velvy's own top-level export container so round-trip imports don't double-nest
  if (nodes.length === 1 && nodes[0].type === 'folder' && nodes[0].title.startsWith('Velvy — ')) {
    nodes = nodes[0].children;
  }

  return { nodes, skipped };
}

/**
 * Serializes Space bookmarks (including nested folders) into standard Netscape Bookmark HTML
 * compatible with Chrome, Safari, Firefox, Edge, and Arc.
 */
export function serializeNetscapeBookmarksHtml(
  spaceName: string,
  bookmarks: BookmarkNode[]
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

  const emitNodes = (nodes: BookmarkNode[], indentLevel: number): void => {
    const pad = '    '.repeat(indentLevel);
    for (const node of nodes) {
      const parsedMs = Date.parse(node.createdAt);
      const addDate = Number.isNaN(parsedMs) ? nowSec : Math.floor(parsedMs / 1000);
      if (isBookmarkFolder(node)) {
        lines.push(
          `${pad}<DT><H3 ADD_DATE="${addDate}" LAST_MODIFIED="${addDate}">${escapeHtml(node.title || 'Folder')}</H3>`
        );
        lines.push(`${pad}<DL><p>`);
        emitNodes(node.children, indentLevel + 1);
        lines.push(`${pad}</DL><p>`);
      } else if (isBookmarkLeaf(node)) {
        const safeUrl = sanitizeHttpUrl(node.url);
        if (!safeUrl) continue;
        lines.push(
          `${pad}<DT><A HREF="${escapeHtml(safeUrl)}" ADD_DATE="${addDate}">${escapeHtml(node.title || safeUrl)}</A>`
        );
        count += 1;
      }
    }
  };

  emitNodes(bookmarks, 2);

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
