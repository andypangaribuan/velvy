import type { WebContents } from 'electron';
import type { ResolvedTheme } from '@shared/types';

// Isolated world ID dedicated to the non-interactive link hover URL preview pill
// (991 = password autofill, 992 = visual element picker, 993 = link hover preview)
export const LINK_PREVIEW_ISOLATED_WORLD_ID = 993;

const CONTROL_AND_BIDI_RE = /[\x00-\x1f\x7f\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Bootstrapped once per document on the first non-empty link hover so subsequent hovers
// send only a tiny ~50-byte function call instead of re-parsing 3 KB of CSS/JS on every event.
const BOOTSTRAP_LINK_PREVIEW_SCRIPT = `(() => {
  const g = globalThis;
  if (typeof g.__velvySetLinkPreview === 'function') return;

  const HOST_CSS = [
    'all: initial',
    'position: fixed',
    'left: 8px',
    'bottom: 8px',
    'z-index: 2147483647',
    'pointer-events: none',
    'max-width: min(560px, calc(100vw - 24px))',
    'display: block',
    'visibility: visible',
    'opacity: 1'
  ].join(' !important; ') + ' !important;';

  const createHostEl = () => {
    try {
      return document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    } catch {
      return document.createElement('div');
    }
  };

  let state = null;

  const ensureMounted = (theme) => {
    const rootEl = document.documentElement || document.body;
    if (!rootEl) return null;
    if (state && state.host && state.pill) {
      if (state.host.parentNode !== rootEl) {
        try {
          rootEl.appendChild(state.host);
        } catch {
          return null;
        }
      }
      state.host.style.cssText = HOST_CSS;
      return state;
    }

    const host = createHostEl();
    if (!host || !host.style || typeof host.attachShadow !== 'function') return null;
    host.style.cssText = HOST_CSS;

    const shadow = host.attachShadow({ mode: 'closed' });
    const cssText = \`
      .pill {
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
        font-size: 11px;
        line-height: 1.35;
        font-weight: 450;
        letter-spacing: -0.005em;
        padding: 3px 9px;
        border-radius: 7px;
        max-width: 100%;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        box-sizing: border-box;
        pointer-events: none;
        user-select: none;
        opacity: 0;
        transform: translateY(2px);
        transition: opacity 90ms ease, transform 90ms ease;
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
      }
      .pill[data-visible="1"] {
        opacity: 1;
        transform: translateY(0);
      }
      .pill[data-theme="dark"] {
        background: rgba(14, 16, 22, 0.92);
        color: #e4e6ee;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
      }
      .pill[data-theme="light"] {
        background: rgba(255, 255, 255, 0.96);
        color: #0f172a;
        border: 1px solid rgba(15, 23, 42, 0.14);
        box-shadow: 0 4px 16px rgba(15, 23, 42, 0.14);
      }
    \`;

    let adopted = false;
    try {
      if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        shadow.adoptedStyleSheets = [sheet];
        adopted = true;
      }
    } catch {}
    if (!adopted) {
      const style = document.createElementNS('http://www.w3.org/1999/xhtml', 'style');
      style.textContent = cssText;
      shadow.appendChild(style);
    }

    const pill = createHostEl();
    pill.className = 'pill';
    pill.setAttribute('data-theme', theme);
    pill.setAttribute('data-visible', '0');

    shadow.appendChild(pill);
    try {
      rootEl.appendChild(host);
    } catch {
      return null;
    }
    state = { host, pill };
    g.__velvyLinkPreviewState = state;
    return state;
  };

  g.__velvySetLinkPreview = (url, theme) => {
    if (!url) {
      if (state && state.pill) {
        state.pill.setAttribute('data-visible', '0');
      }
      return;
    }
    const mounted = ensureMounted(theme);
    if (!mounted) return;
    mounted.pill.setAttribute('data-theme', theme);
    mounted.pill.textContent = url;
    mounted.pill.setAttribute('data-visible', '1');
  };
})();`;

const bootstrappedWcIds = new Set<number>();

export function forgetLinkPreviewWebContents(wcId: number): void {
  bootstrappedWcIds.delete(wcId);
}

/**
 * Updates or hides the unobtrusive bottom-left link hover URL preview pill
 * inside a web page's isolated world (`993`) without any preload scripts or pointer capture.
 * - Lazily creates world `993` ONLY on the first non-empty hover.
 * - Strips control & Unicode BiDi spoofing characters before display.
 * - Re-asserts host styles & parent attachment on every show so page JS cannot hide it.
 */
export function updateLinkPreviewInWebContents(
  wc: WebContents,
  rawUrl: string,
  theme: ResolvedTheme
): void {
  if (wc.isDestroyed()) return;
  const pageUrl = wc.getURL() || '';
  if (pageUrl.startsWith('chrome-error://')) return;

  const wcId = wc.id;
  const sanitized = (rawUrl || '').replace(CONTROL_AND_BIDI_RE, '').trim();
  const displayUrl = sanitized.length > 420 ? `${sanitized.slice(0, 420)}…` : sanitized;

  // Never spin up isolated world 993 just to hide a pill that was never mounted on this document
  if (!displayUrl && !bootstrappedWcIds.has(wcId)) {
    return;
  }

  const callCode = `globalThis.__velvySetLinkPreview?.(${JSON.stringify(displayUrl)}, ${JSON.stringify(theme)});`;
  const needsBootstrap = !bootstrappedWcIds.has(wcId);
  const code = needsBootstrap ? `${BOOTSTRAP_LINK_PREVIEW_SCRIPT}\n${callCode}` : callCode;
  if (needsBootstrap) {
    bootstrappedWcIds.add(wcId);
  }

  void wc
    .executeJavaScriptInIsolatedWorld(LINK_PREVIEW_ISOLATED_WORLD_ID, [{ code }], false)
    .catch(() => {
      bootstrappedWcIds.delete(wcId);
    });
}
