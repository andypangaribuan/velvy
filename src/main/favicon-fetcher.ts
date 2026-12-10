import { nativeImage, type Session, type WebContents } from 'electron';

// Dedicated isolated world for same-origin fallback favicon reading (self-signed TLS / Basic Auth)
// (991 = password autofill, 992 = visual element picker, 993 = link preview, 994 = favicon fallback)
const FAVICON_ISOLATED_WORLD_ID = 994;

const MAX_RAW_FAVICON_BYTES = 512 * 1024;
const MAX_INLINE_RASTER_BYTES = 64 * 1024;
const MAX_INLINE_SVG_BYTES = 32 * 1024;
const MAX_DATA_URI_LENGTH = 64 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const MAX_CACHE_ENTRIES = 256;

const faviconCache = new Map<string, string>();

function cacheGet(key: string): string | undefined {
  const hit = faviconCache.get(key);
  if (hit === undefined) return undefined;
  // Refresh LRU order
  faviconCache.delete(key);
  faviconCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, value: string): void {
  if (faviconCache.has(key)) faviconCache.delete(key);
  faviconCache.set(key, value);
  if (faviconCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = faviconCache.keys().next().value;
    if (oldestKey !== undefined) faviconCache.delete(oldestKey);
  }
}

export function clearFaviconCacheForPartition(partition: string): void {
  const prefix = `${partition}\0`;
  for (const key of Array.from(faviconCache.keys())) {
    if (key.startsWith(prefix)) {
      faviconCache.delete(key);
    }
  }
}

function detectImageMime(buf: Buffer, headerContentType: string): string | null {
  if (buf.length < 4) return null;

  // 1. Magic bytes first (reliable even if reverse proxy serves application/octet-stream)
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00) {
    return 'image/x-icon';
  }

  // 2. SVG detection (strip optional UTF-8 BOM & leading whitespace; strictly reject HTML login pages)
  const headText = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  const lowerHead = headText.toLowerCase();
  if (
    !lowerHead.startsWith('<!doctype html') &&
    !lowerHead.startsWith('<html') &&
    (lowerHead.startsWith('<svg') ||
      (lowerHead.startsWith('<?xml') && buf.subarray(0, Math.min(buf.length, 2048)).toString('utf8').toLowerCase().includes('<svg')) ||
      (headerContentType.toLowerCase().includes('image/svg+xml') && lowerHead.includes('<svg')))
  ) {
    return 'image/svg+xml';
  }

  return null;
}

function normalizeImageBufferToDataUri(buf: Buffer, headerContentType: string): string | null {
  if (buf.length === 0 || buf.length > MAX_RAW_FAVICON_BYTES) return null;
  const mime = detectImageMime(buf, headerContentType);
  if (!mime) return null;

  if (mime === 'image/svg+xml') {
    const rawSvg = buf.toString('utf8');
    // Defense-in-depth sanitization (Chromium <img> also sandboxes SVGs with zero script execution)
    const cleanSvg = rawSvg
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    const cleanBuf = Buffer.from(cleanSvg, 'utf8');
    if (cleanBuf.length === 0 || cleanBuf.length > MAX_INLINE_SVG_BYTES) return null;
    return `data:image/svg+xml;base64,${cleanBuf.toString('base64')}`;
  }

  // Resize large PNG / JPEG icons down to crisp 64x64 (2x Retina) PNG so snapshots & history stay lightweight
  if (mime === 'image/png' || mime === 'image/jpeg') {
    try {
      const img = nativeImage.createFromBuffer(buf);
      if (!img.isEmpty()) {
        const { width, height } = img.getSize();
        if (buf.length > 16 * 1024 || width > 64 || height > 64) {
          const resized = img.resize({ width: 64, height: 64, quality: 'good' }).toPNG();
          if (resized.length > 0 && resized.length <= MAX_INLINE_RASTER_BYTES) {
            return `data:image/png;base64,${resized.toString('base64')}`;
          }
        }
      }
    } catch {
      // fall through to raw buffer check
    }
  }

  if (buf.length > MAX_INLINE_RASTER_BYTES) return null;
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function sanitizeInlineFaviconDataUri(raw: string): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > MAX_DATA_URI_LENGTH) return undefined;
  if (!/^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon|gif|svg\+xml)(;charset=[^;,]+)?(;base64)?,/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

async function readResponseBufferLimited(res: Response, limitBytes: number): Promise<Buffer | null> {
  const cl = Number.parseInt(res.headers.get('content-length') || '', 10);
  if (Number.isFinite(cl) && cl > limitBytes) return null;

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > limitBytes) return null;
    return Buffer.from(ab);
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
      if (total > limitBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return total > 0 ? Buffer.concat(chunks, total) : null;
}

async function fetchViaSession(
  ses: Session,
  url: string,
  pageUrl: string
): Promise<{ dataUri: string | null; transportFailed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let referer: string | undefined;
    try {
      const p = new URL(pageUrl);
      const u = new URL(url);
      if (p.origin === u.origin) referer = pageUrl;
    } catch {
      // ignore
    }

    const res = await ses.fetch(url, {
      method: 'GET',
      credentials: 'include',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        ...(referer ? { Referer: referer } : {})
      }
    });
    if (!res.ok) {
      // 401/403 on self-hosted Basic Auth sites can still succeed via tab-context fallback
      return { dataUri: null, transportFailed: res.status === 401 || res.status === 403 };
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('text/html')) {
      return { dataUri: null, transportFailed: false };
    }
    const buf = await readResponseBufferLimited(res, MAX_RAW_FAVICON_BYTES);
    if (!buf) return { dataUri: null, transportFailed: false };
    return {
      dataUri: normalizeImageBufferToDataUri(buf, contentType),
      transportFailed: false
    };
  } catch {
    // TLS error (self-signed internal cert) or network abort
    return { dataUri: null, transportFailed: true };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSameOriginViaWebContents(
  wc: WebContents,
  candidateUrl: string,
  pageUrl: string
): Promise<string | null> {
  if (wc.isDestroyed()) return null;
  try {
    const p = new URL(pageUrl);
    const u = new URL(candidateUrl);
    if (p.origin !== u.origin) return null;
  } catch {
    return null;
  }

  const safeUrl = JSON.stringify(candidateUrl);
  const code = `(async () => {
    try {
      const target = new URL(${safeUrl}, window.location.href);
      if (target.origin !== window.location.origin) return null;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const res = await fetch(target.href, { credentials: 'same-origin', signal: ctrl.signal });
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') || '';
        if (ct.toLowerCase().includes('text/html')) return null;
        const ab = await res.arrayBuffer();
        if (!ab || ab.byteLength === 0 || ab.byteLength > ${MAX_RAW_FAVICON_BYTES}) return null;
        const bytes = new Uint8Array(ab);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        return { contentType: ct, base64: btoa(binary) };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return null;
    }
  })()`;

  try {
    const raw = (await wc.executeJavaScriptInIsolatedWorld(
      FAVICON_ISOLATED_WORLD_ID,
      [{ code }],
      false
    )) as { contentType?: unknown; base64?: unknown } | null;
    if (!raw || typeof raw !== 'object' || typeof raw.base64 !== 'string' || !raw.base64) {
      return null;
    }
    const buf = Buffer.from(raw.base64, 'base64');
    const ct = typeof raw.contentType === 'string' ? raw.contentType : '';
    return normalizeImageBufferToDataUri(buf, ct);
  } catch {
    return null;
  }
}

/**
 * Discovers `<link rel*="icon">` URLs from the active document inside isolated world 994
 * when Electron's `page-favicon-updated` did not fire or returned no usable candidate.
 */
export async function discoverDocumentFaviconUrls(wc: WebContents, pageUrl: string): Promise<string[]> {
  if (wc.isDestroyed()) return [];
  let origin = '';
  try {
    const parsed = new URL(pageUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return [];
    origin = parsed.origin;
  } catch {
    return [];
  }

  const code = `(() => {
    const urls = [];
    const links = document.querySelectorAll('link[rel*="icon" i][href]');
    for (const link of links) {
      const href = link.getAttribute('href');
      if (!href) continue;
      try {
        const resolved = new URL(href, document.baseURI).href;
        if (!urls.includes(resolved)) urls.push(resolved);
      } catch {}
      if (urls.length >= 4) break;
    }
    return urls;
  })()`;

  const discovered: string[] = [];
  try {
    const list = (await wc.executeJavaScriptInIsolatedWorld(
      FAVICON_ISOLATED_WORLD_ID,
      [{ code }],
      false
    )) as unknown;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (typeof item === 'string' && item.trim()) discovered.push(item.trim());
      }
    }
  } catch {
    // ignore if frame navigated away
  }

  const rootIco = `${origin}/favicon.ico`;
  if (!discovered.includes(rootIco)) discovered.push(rootIco);
  return discovered;
}

/**
 * Fetches & inlines the best working favicon from `rawCandidates` using the tab's own Space
 * session (`ses.fetch`), with same-origin fallback via `wc` for self-signed TLS / Basic Auth.
 *
 * Solves:
 * - Self-hosted apps behind login cookies / SSO / Authelia / Authentik / Cloudflare Access
 * - Reverse proxies sending `Cross-Origin-Resource-Policy: same-origin`
 * - Sites advertising multiple icons (e.g. Gitea's `favicon.svg` + `favicon.png`) where the first fails
 * - Self-signed internal HTTPS certificates
 * - Private windows (fetched strictly inside the ephemeral private session, never `defaultSession`)
 */
export async function resolveTabFaviconDataUri(opts: {
  ses: Session;
  partition: string;
  wc: WebContents;
  pageUrl: string;
  candidates: string[];
}): Promise<string | null> {
  const { ses, partition, wc, pageUrl, candidates } = opts;
  const seen = new Set<string>();
  const uniqueCandidates: string[] = [];

  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    uniqueCandidates.push(trimmed);
    if (uniqueCandidates.length >= 6) break;
  }

  for (const candidate of uniqueCandidates) {
    if (wc.isDestroyed()) return null;

    if (candidate.startsWith('data:image/')) {
      const safeInline = sanitizeInlineFaviconDataUri(candidate);
      if (safeInline) return safeInline;
      continue;
    }

    if (!/^https?:\/\//i.test(candidate) || candidate.length > 2048) {
      continue;
    }

    const cacheKey = `${partition}\0${candidate}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;

    const { dataUri, transportFailed } = await fetchViaSession(ses, candidate, pageUrl);
    if (dataUri) {
      cacheSet(cacheKey, dataUri);
      return dataUri;
    }

    if (transportFailed && !wc.isDestroyed()) {
      const fallbackUri = await fetchSameOriginViaWebContents(wc, candidate, pageUrl);
      if (fallbackUri) {
        cacheSet(cacheKey, fallbackUri);
        return fallbackUri;
      }
    }
  }

  return null;
}
