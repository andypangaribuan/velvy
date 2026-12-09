import type { WebContents } from 'electron';
import type { ResolvedTheme } from '@shared/types';

// Isolated world ID dedicated to the non-interactive link hover URL preview pill
// (991 = password autofill, 992 = visual element picker, 993 = link hover preview)
export const LINK_PREVIEW_ISOLATED_WORLD_ID = 993;

function buildLinkPreviewUpdateScript(url: string, theme: ResolvedTheme): string {
  const urlLit = JSON.stringify(url);
  const themeLit = JSON.stringify(theme);

  return `(() => {
    const url = ${urlLit};
    const theme = ${themeLit};
    const HOST_ATTR = 'data-velvy-link-preview-host';
    const STATE_KEY = '__velvyLinkPreviewState';
    const g = globalThis;
    let state = g[STATE_KEY];

    const ensureMounted = () => {
      if (state && state.host && state.host.isConnected && state.pill) {
        return state;
      }
      const rootEl = document.documentElement || document.body;
      if (!rootEl) return null;

      const host = document.createElement('div');
      host.setAttribute(HOST_ATTR, '1');
      host.style.cssText = [
        'all: initial',
        'position: fixed',
        'left: 8px',
        'bottom: 8px',
        'z-index: 2147483647',
        'pointer-events: none',
        'max-width: min(560px, calc(100vw - 24px))',
        'display: block'
      ].join('; ') + ';';

      const shadow = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = \`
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

      const pill = document.createElement('div');
      pill.className = 'pill';
      pill.setAttribute('data-theme', theme);
      pill.setAttribute('data-visible', '0');

      shadow.appendChild(style);
      shadow.appendChild(pill);
      rootEl.appendChild(host);
      state = { host, pill };
      g[STATE_KEY] = state;
      return state;
    };

    if (!url) {
      if (state && state.pill) {
        state.pill.setAttribute('data-visible', '0');
      }
      return;
    }

    const mounted = ensureMounted();
    if (!mounted) return;
    mounted.pill.setAttribute('data-theme', theme);
    mounted.pill.textContent = url;
    mounted.pill.setAttribute('data-visible', '1');
  })();`;
}

/**
 * Updates or hides the unobtrusive bottom-left link hover URL preview pill
 * inside a web page's isolated world (`993`) without any preload scripts or pointer capture.
 */
export function updateLinkPreviewInWebContents(
  wc: WebContents,
  rawUrl: string,
  theme: ResolvedTheme
): void {
  if (wc.isDestroyed()) return;
  const pageUrl = wc.getURL() || '';
  if (pageUrl.startsWith('chrome-error://')) return;

  const trimmed = (rawUrl || '').trim();
  const displayUrl = trimmed.length > 420 ? `${trimmed.slice(0, 420)}…` : trimmed;
  const code = buildLinkPreviewUpdateScript(displayUrl, theme);
  void wc
    .executeJavaScriptInIsolatedWorld(LINK_PREVIEW_ISOLATED_WORLD_ID, [{ code }], false)
    .catch(() => {
      // Ignore navigation / frame teardown races
    });
}
