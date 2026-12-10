import type { ResolvedTheme } from '@shared/types';

/**
 * Isolated-world (V8 world 991) login form detection, capture, inline autofill UI, and autofill scripts.
 * Executed strictly from the Main Process via `webContents.executeJavaScriptInIsolatedWorld`
 * so untrusted web page scripts cannot intercept or tamper with credential autofill.
 */
export const PASSWORD_ISOLATED_WORLD_ID = 991;

export interface AutofillSuggestionItem {
  id: string;
  username: string;
}

export interface AutofillPopoverPayload {
  host: string;
  theme: ResolvedTheme;
  locked: boolean;
  touchIdAvailable?: boolean;
  items: AutofillSuggestionItem[];
  autoOpen?: boolean;
}

const COLLECT_INPUTS_HELPER = `
  const collectInputs = (root, out = [], seen = new Set()) => {
    if (!root) return out;
    const walker = (node) => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (node.tagName === 'INPUT') {
        out.push(node);
      }
      if (node.shadowRoot) {
        walker(node.shadowRoot);
      }
      const children = node.children;
      if (children) {
        for (let i = 0; i < children.length; i += 1) {
          walker(children[i]);
        }
      }
    };
    if (root instanceof HTMLFormElement) {
      const elements = root.elements;
      if (elements) {
        for (let i = 0; i < elements.length; i += 1) {
          const el = elements[i];
          if (el && el.tagName === 'INPUT' && !seen.has(el)) {
            seen.add(el);
            out.push(el);
          }
        }
      }
      walker(root);
      return out;
    }
    walker(root === document ? document.documentElement : root);
    return out;
  };
`;

export const HAS_PASSWORD_FIELD_SCRIPT = `(() => {
  ${COLLECT_INPUTS_HELPER}
  const inputs = collectInputs(document).filter(
    (el) => (el.getAttribute('type') || '').toLowerCase() === 'password'
  );
  for (const el of inputs) {
    if (el.disabled || el.readOnly) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return true;
  }
  return false;
})()`;

const FIND_FIELDS_HELPER = `
  ${COLLECT_INPUTS_HELPER}
  const isVisibleInput = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const isUsernameCandidate = (el) => {
    if (!isVisibleInput(el)) return false;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (!['text', 'email', 'tel', ''].includes(type)) return false;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('one-time-code') || ac.includes('cc-')) return false;
    return true;
  };

  const scoreUsernameInput = (el) => {
    let score = 0;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    const meta = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (ac.includes('username') || ac.includes('email')) score += 10;
    if (el.type === 'email') score += 8;
    if (/\\b(user|username|email|e-mail|login|account|uid|userid)\\b/.test(meta)) score += 6;
    if (/\\b(search|filter|query|otp|totp|code|captcha)\\b/.test(meta)) score -= 12;
    return score;
  };

  const getDeepActiveElement = () => {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  };

  const findLoginPair = (preferFilledPassword) => {
    const docInputs = collectInputs(document);
    const pwInputs = docInputs.filter(
      (el) => (el.getAttribute('type') || '').toLowerCase() === 'password' && isVisibleInput(el)
    );
    let pw = null;
    if (preferFilledPassword) {
      pw = pwInputs.find((el) => el.value && el.value.length > 0) || pwInputs[0] || null;
    } else {
      const active = getDeepActiveElement();
      pw = (active && active.tagName === 'INPUT' && (active.getAttribute('type') || '').toLowerCase() === 'password' && isVisibleInput(active))
        ? active
        : pwInputs[0] || null;
    }

    const scope = (pw && pw.form) ? pw.form : document;
    const allInputs = scope === document ? docInputs : collectInputs(scope);
    const pwIdx = pw ? allInputs.indexOf(pw) : -1;

    let user = null;
    if (pw) {
      // Only accept preceding visible text/email inputs that aren't search/OTP boxes
      const preceding = allInputs
        .map((el, idx) => ({ el, idx, score: scoreUsernameInput(el) }))
        .filter((item) => (pwIdx < 0 || item.idx < pwIdx) && isUsernameCandidate(item.el) && item.score >= 0);

      if (preceding.length > 0) {
        // Highest score wins; on tie, closest preceding input to the password field wins
        preceding.sort((a, b) => (b.score - a.score) || (b.idx - a.idx));
        user = preceding[0].el;
      }
    } else {
      // No password field on page (e.g. step 1 of multi-step login): require positive username/email signal
      const scored = allInputs
        .map((el) => ({ el, score: scoreUsernameInput(el) }))
        .filter((item) => isUsernameCandidate(item.el) && item.score > 0);
      if (scored.length > 0) {
        scored.sort((a, b) => b.score - a.score);
        user = scored[0].el;
      }
    }

    return { user, pw };
  };
`;

export const READ_LOGIN_FORM_SCRIPT = `(() => {
  ${FIND_FIELDS_HELPER}
  const { user, pw } = findLoginPair(true);
  const username = user && typeof user.value === 'string' ? user.value.trim() : '';
  const password = pw && typeof pw.value === 'string' ? pw.value : '';
  if (!username && !password) return null;
  return { username, password };
})()`;

/**
 * Isolated-world (991) login-submit watcher.
 * Waits idempotently for a user-submitted password form (supports classic POST forms like
 * code-server, Enter key inside password inputs, and SPA submit buttons) and resolves the
 * returned Promise directly back to Main Process over Electron's private IPC bridge —
 * zero preload scripts, zero console messages, and zero page-visible DOM state.
 */
export const WAIT_FOR_LOGIN_SUBMIT_SCRIPT = `new Promise((resolve) => {
  ${FIND_FIELDS_HELPER}
  if (typeof globalThis.__velvyPwWatchCleanup === 'function') {
    try { globalThis.__velvyPwWatchCleanup(); } catch {}
  }

  let settled = false;
  let dirtyPassword = false;

  const cleanup = () => {
    document.removeEventListener('input', onInput, true);
    document.removeEventListener('submit', onSubmit, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('click', onClick, true);
    window.removeEventListener('pagehide', onPageHide, true);
    if (globalThis.__velvyPwWatchCleanup === cleanup) {
      globalThis.__velvyPwWatchCleanup = null;
    }
  };
  globalThis.__velvyPwWatchCleanup = cleanup;

  const finish = (payload) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolve(payload);
  };

  const captureFromPair = (scopeForm) => {
    let pw = null;
    let user = null;
    if (scopeForm && scopeForm instanceof HTMLFormElement) {
      const formInputs = collectInputs(scopeForm);
      pw = formInputs.find(
        (el) => (el.getAttribute('type') || '').toLowerCase() === 'password' && isVisibleInput(el) && el.value && el.value.length > 0
      ) || null;
      if (pw) {
        const pwIdx = formInputs.indexOf(pw);
        const preceding = formInputs
          .map((el, idx) => ({ el, idx, score: scoreUsernameInput(el) }))
          .filter((item) => (pwIdx < 0 || item.idx < pwIdx) && isUsernameCandidate(item.el) && item.score >= 0);
        if (preceding.length > 0) {
          preceding.sort((a, b) => (b.score - a.score) || (b.idx - a.idx));
          user = preceding[0].el;
        }
      }
    }
    if (!pw) {
      const pair = findLoginPair(true);
      pw = pair.pw;
      user = pair.user;
    }
    if (!pw || typeof pw.value !== 'string' || pw.value.length === 0) return null;
    const username = user && typeof user.value === 'string' ? user.value.trim() : '';
    return {
      username,
      password: pw.value,
      host: (window.location && typeof window.location.host === 'string' ? window.location.host : '').toLowerCase(),
      origin: (window.location && typeof window.location.origin === 'string' ? window.location.origin : '').toLowerCase(),
      url: window.location && typeof window.location.href === 'string' ? window.location.href : ''
    };
  };

  const getEventTarget = (e) => {
    if (!e) return null;
    if (typeof e.composedPath === 'function') {
      const path = e.composedPath();
      if (path && path.length > 0) return path[0];
    }
    return e.target || null;
  };

  const onInput = (e) => {
    const t = getEventTarget(e);
    if (t && t.tagName === 'INPUT' && (t.getAttribute('type') || '').toLowerCase() === 'password') {
      if (t.value && t.value.length > 0) dirtyPassword = true;
    }
  };

  const onSubmit = (e) => {
    const form = e && e.target instanceof HTMLFormElement ? e.target : null;
    const data = captureFromPair(form);
    if (data) finish({ ...data, trigger: 'submit' });
  };

  const onKeyDown = (e) => {
    if (!e || e.key !== 'Enter') return;
    const t = getEventTarget(e);
    if (!t || t.tagName !== 'INPUT') return;
    const form = t.form || null;
    const data = captureFromPair(form);
    if (data) finish({ ...data, trigger: 'enter' });
  };

  const isToggleOrClearButton = (el) => {
    const meta = [
      el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('title'),
      el.textContent
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return /\\b(show|hide|toggle|visibility|reveal|eye|clear|cancel|close|back)\\b/.test(meta);
  };

  const onClick = (e) => {
    const t = getEventTarget(e);
    if (!t || typeof t.closest !== 'function') return;
    const btn = t.closest('button, input[type="submit"], input[type="button"], [role="button"]');
    if (!btn) return;
    const btnType = (btn.getAttribute('type') || '').toLowerCase();
    if (btnType === 'button' && isToggleOrClearButton(btn)) return;
    if (btnType !== 'submit' && isToggleOrClearButton(btn)) return;
    const form = btn.form || (typeof btn.closest === 'function' ? btn.closest('form') : null);
    const data = captureFromPair(form);
    if (data) finish({ ...data, trigger: 'click' });
  };

  const onPageHide = () => {
    if (!dirtyPassword) return;
    const data = captureFromPair(null);
    if (data) finish({ ...data, trigger: 'pagehide' });
  };

  document.addEventListener('input', onInput, true);
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('click', onClick, true);
  window.addEventListener('pagehide', onPageHide, true);
})`;

export function buildAutofillLoginScript(
  username: string,
  password: string,
  expectedHost?: string,
  requireHttps = false
): string {
  const safeUser = JSON.stringify(username);
  const safePass = JSON.stringify(password);
  const safeHost = JSON.stringify(expectedHost ? expectedHost.trim().toLowerCase() : '');
  return `(() => {
    const expectedHost = ${safeHost};
    if (expectedHost) {
      const currentHost = (window.location && typeof window.location.host === 'string'
        ? window.location.host
        : ''
      ).toLowerCase();
      if (currentHost !== expectedHost) return false;
    }
    if (${requireHttps ? 'true' : 'false'}) {
      if (!window.location || window.location.protocol !== 'https:') return false;
    }
    ${FIND_FIELDS_HELPER}
    const setNativeValue = (el, val) => {
      if (!el) return false;
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (desc && desc.set) {
        desc.set.call(el, val);
      } else {
        el.value = val;
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    };

    const { user, pw } = findLoginPair(false);
    let filled = 0;
    if (user && ${safeUser}) {
      if (setNativeValue(user, ${safeUser})) filled += 1;
    }
    if (pw && ${safePass}) {
      if (setNativeValue(pw, ${safePass})) filled += 1;
      try { pw.focus(); } catch {}
    } else if (user) {
      try { user.focus(); } catch {}
    }
    if (filled > 0 && typeof globalThis.__velvyAutofillHide === 'function') {
      try { globalThis.__velvyAutofillHide(); } catch {}
    }
    return filled > 0;
  })()`;
}

export const HIDE_AUTOFILL_POPOVER_SCRIPT = `(() => {
  if (typeof globalThis.__velvyAutofillCleanup === 'function') {
    try { globalThis.__velvyAutofillCleanup(true); } catch {}
  }
})()`;

/**
 * Mounts a sleek, non-intrusive inline Autofill suggestion popover inside Isolated World 991
 * using a `mode: 'closed'` ShadowRoot anchored below the focused login input.
 *
 * Security invariants:
 * - Plaintext passwords are NEVER passed into this script or rendered in the popover DOM.
 * - Only non-secret labels (`{ id, username }` or `{ locked: true }`) are shown.
 * - Returns a Promise resolved directly over Electron's private `executeJavaScriptInIsolatedWorld`
 *   IPC channel when the user clicks/selects a suggestion (zero preload scripts, zero page bridges).
 */
export function buildAutofillPopoverScript(payload: AutofillPopoverPayload): string {
  const safePayload = JSON.stringify({
    host: payload.host.trim().toLowerCase(),
    theme: payload.theme === 'light' ? 'light' : 'dark',
    locked: Boolean(payload.locked),
    touchIdAvailable: Boolean(payload.touchIdAvailable),
    items: payload.items.slice(0, 8).map((item) => ({
      id: item.id,
      username: item.username
    })),
    autoOpen: Boolean(payload.autoOpen)
  });

  return `new Promise((resolve) => {
    const config = ${safePayload};
    const currentHost = (window.location && typeof window.location.host === 'string'
      ? window.location.host
      : ''
    ).toLowerCase();
    if (!config.host || currentHost !== config.host) {
      resolve(null);
      return;
    }
    if (!config.locked && (!Array.isArray(config.items) || config.items.length === 0)) {
      if (typeof globalThis.__velvyAutofillCleanup === 'function') {
        try { globalThis.__velvyAutofillCleanup(true); } catch {}
      }
      resolve(null);
      return;
    }

    if (typeof globalThis.__velvyAutofillCleanup === 'function') {
      try { globalThis.__velvyAutofillCleanup(true); } catch {}
    }

    ${FIND_FIELDS_HELPER}

    const createEl = (tag) => {
      try {
        return document.createElementNS('http://www.w3.org/1999/xhtml', tag);
      } catch {
        return document.createElement(tag);
      }
    };

    const createSvgIcon = (kind) => {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', kind === 'arrow' ? '13' : '15');
      svg.setAttribute('height', kind === 'arrow' ? '13' : '15');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      if (kind === 'touchid') {
        const paths = [
          'M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4',
          'M14 13.12c0 2.38 0 6.38-1 8.88',
          'M17.29 21.02c.12-.6.43-2.3.5-3.02',
          'M2 12a10 10 0 0 1 18-6',
          'M2 16h.01',
          'M21.8 16c.2-2 .131-5.354 0-6',
          'M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2',
          'M8.65 22c.21-.66.45-1.32.57-2',
          'M9 6.8a6 6 0 0 1 9 5.2v2'
        ];
        for (const d of paths) {
          const p = document.createElementNS(svgNS, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        }
      } else if (kind === 'lock') {
        const rect = document.createElementNS(svgNS, 'rect');
        rect.setAttribute('x', '4');
        rect.setAttribute('y', '11');
        rect.setAttribute('width', '16');
        rect.setAttribute('height', '10');
        rect.setAttribute('rx', '2.5');
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', 'M8 11V7a4 4 0 0 1 8 0v4');
        svg.appendChild(rect);
        svg.appendChild(path);
      } else if (kind === 'arrow') {
        const p1 = document.createElementNS(svgNS, 'path');
        p1.setAttribute('d', 'M9 10l-5 5 5 5');
        const p2 = document.createElementNS(svgNS, 'path');
        p2.setAttribute('d', 'M20 4v7a4 4 0 0 1-4 4H4');
        svg.appendChild(p1);
        svg.appendChild(p2);
      } else {
        const circle = document.createElementNS(svgNS, 'circle');
        circle.setAttribute('cx', '7.5');
        circle.setAttribute('cy', '15.5');
        circle.setAttribute('r', '5.5');
        const p1 = document.createElementNS(svgNS, 'path');
        p1.setAttribute('d', 'm21 2-9.6 9.6');
        const p2 = document.createElementNS(svgNS, 'path');
        p2.setAttribute('d', 'm15.5 7.5 3 3L22 7l-3-3');
        svg.appendChild(circle);
        svg.appendChild(p1);
        svg.appendChild(p2);
      }
      return svg;
    };

    const HOST_BASE_CSS = [
      'all: initial',
      'position: fixed',
      'z-index: 2147483647',
      'display: none',
      'pointer-events: auto',
      'visibility: visible',
      'opacity: 1'
    ].join(' !important; ') + ' !important;';

    const hostEl = createEl('div');
    if (!hostEl || !hostEl.style || typeof hostEl.attachShadow !== 'function') {
      resolve(null);
      return;
    }
    hostEl.style.cssText = HOST_BASE_CSS;

    const shadow = hostEl.attachShadow({ mode: 'closed' });
    const cssText = \`
      *, *::before, *::after {
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeLegibility;
      }
      .card {
        min-width: 272px;
        max-width: 368px;
        border-radius: 14px;
        overflow: hidden;
        user-select: none;
      }
      .card[data-theme="dark"] {
        background: #12141c;
        color: #f4f6fb;
        border: 1px solid rgba(255, 255, 255, 0.11);
        box-shadow:
          0 0 0 0.5px rgba(255, 255, 255, 0.06) inset,
          0 18px 42px -6px rgba(0, 0, 0, 0.72),
          0 4px 12px rgba(0, 0, 0, 0.36);
      }
      .card[data-theme="light"] {
        background: #ffffff;
        color: #0f172a;
        border: 1px solid rgba(15, 23, 42, 0.12);
        box-shadow:
          0 16px 38px -6px rgba(15, 23, 42, 0.18),
          0 4px 12px rgba(15, 23, 42, 0.07);
      }
      .list {
        padding: 6px;
        display: flex;
        flex-direction: column;
        gap: 2px;
        max-height: 244px;
        overflow-y: auto;
      }
      .row {
        appearance: none;
        -webkit-appearance: none;
        margin: 0;
        border: 0;
        background: transparent;
        width: 100%;
        text-align: left;
        padding: 8px 10px;
        border-radius: 10px;
        display: flex;
        align-items: center;
        gap: 11px;
        cursor: pointer;
        color: inherit;
        outline: none;
        transition: background-color 110ms ease;
      }
      .card[data-theme="dark"] .row:hover,
      .card[data-theme="dark"] .row[data-active="1"] {
        background: rgba(99, 102, 241, 0.2);
      }
      .card[data-theme="light"] .row:hover,
      .card[data-theme="light"] .row[data-active="1"] {
        background: rgba(79, 70, 229, 0.09);
      }
      .badge {
        width: 32px;
        height: 32px;
        border-radius: 9px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .card[data-theme="dark"] .badge {
        background: linear-gradient(145deg, rgba(16, 185, 129, 0.22), rgba(16, 185, 129, 0.1));
        border: 1px solid rgba(52, 211, 153, 0.28);
        color: #6ee7b7;
      }
      .card[data-theme="light"] .badge {
        background: linear-gradient(145deg, rgba(16, 185, 129, 0.16), rgba(16, 185, 129, 0.08));
        border: 1px solid rgba(5, 150, 105, 0.24);
        color: #047857;
      }
      .card[data-theme="dark"] .badge.lock {
        background: linear-gradient(145deg, rgba(99, 102, 241, 0.24), rgba(99, 102, 241, 0.12));
        border: 1px solid rgba(129, 140, 248, 0.3);
        color: #a5b4fc;
      }
      .card[data-theme="light"] .badge.lock {
        background: linear-gradient(145deg, rgba(79, 70, 229, 0.14), rgba(79, 70, 229, 0.07));
        border: 1px solid rgba(79, 70, 229, 0.24);
        color: #4338ca;
      }
      .meta {
        min-width: 0;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .title {
        font-size: 13px;
        font-weight: 560;
        line-height: 1.25;
        letter-spacing: -0.012em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sub {
        font-size: 11px;
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sub.dots {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        letter-spacing: 0.08em;
        font-size: 10.5px;
      }
      .card[data-theme="dark"] .sub {
        color: rgba(244, 246, 251, 0.52);
      }
      .card[data-theme="light"] .sub {
        color: rgba(15, 23, 42, 0.56);
      }
      .enter-icon {
        width: 24px;
        height: 24px;
        border-radius: 7px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        opacity: 0.45;
        transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
      }
      .card[data-theme="dark"] .enter-icon {
        color: rgba(244, 246, 251, 0.7);
      }
      .card[data-theme="light"] .enter-icon {
        color: rgba(15, 23, 42, 0.65);
      }
      .card[data-theme="dark"] .row:hover .enter-icon,
      .card[data-theme="dark"] .row[data-active="1"] .enter-icon {
        opacity: 1;
        background: rgba(99, 102, 241, 0.28);
        color: #c7d2fe;
      }
      .card[data-theme="light"] .row:hover .enter-icon,
      .card[data-theme="light"] .row[data-active="1"] .enter-icon {
        opacity: 1;
        background: rgba(79, 70, 229, 0.14);
        color: #4338ca;
      }
      .ftr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 12px;
        font-size: 10.5px;
        font-weight: 500;
      }
      .card[data-theme="dark"] .ftr {
        background: rgba(255, 255, 255, 0.025);
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        color: rgba(244, 246, 251, 0.44);
      }
      .card[data-theme="light"] .ftr {
        background: #f8fafc;
        border-top: 1px solid rgba(15, 23, 42, 0.07);
        color: rgba(15, 23, 42, 0.5);
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .brand-dot {
        width: 6px;
        height: 6px;
        border-radius: 9999px;
        background: #10b981;
        flex-shrink: 0;
      }
      .brand-dot.locked {
        background: #6366f1;
      }
      .kbd {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10px;
        font-weight: 500;
        padding: 1.5px 5.5px;
        border-radius: 5px;
        line-height: 1.3;
        flex-shrink: 0;
      }
      .card[data-theme="dark"] .kbd {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: rgba(244, 246, 251, 0.58);
      }
      .card[data-theme="light"] .kbd {
        background: #ffffff;
        border: 1px solid rgba(15, 23, 42, 0.12);
        color: rgba(15, 23, 42, 0.58);
      }
    \`;

    // Use Constructable CSSStyleSheet (adoptedStyleSheets) so strict page CSP headers
    // (e.g. code-server / GitHub style-src 'self' without 'unsafe-inline') NEVER strip our styles.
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
      const style = createEl('style');
      style.textContent = cssText;
      shadow.appendChild(style);
    }

    const card = createEl('div');
    card.className = 'card';
    card.setAttribute('data-theme', config.theme);

    const list = createEl('div');
    list.className = 'list';

    const ftr = createEl('div');
    ftr.className = 'ftr';
    const brand = createEl('span');
    brand.className = 'brand';
    const brandDot = createEl('span');
    brandDot.className = config.locked ? 'brand-dot locked' : 'brand-dot';
    const brandLabel = createEl('span');
    brandLabel.textContent = 'Velvy Keychain';
    brand.appendChild(brandDot);
    brand.appendChild(brandLabel);

    const ftrKbd = createEl('span');
    ftrKbd.className = 'kbd';
    ftrKbd.textContent = '⌘⇧\\\\';
    ftr.appendChild(brand);
    ftr.appendChild(ftrKbd);

    const rowEntries = [];
    let settled = false;
    let visible = false;
    let anchorInput = null;
    let activeIndex = -1;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup(false);
      resolve(result);
    };

    const updateActiveRow = () => {
      for (let i = 0; i < rowEntries.length; i += 1) {
        rowEntries[i].btn.setAttribute('data-active', i === activeIndex ? '1' : '0');
      }
    };

    const addRow = (opts) => {
      const btn = createEl('button');
      btn.type = 'button';
      btn.className = 'row';
      btn.setAttribute('data-active', '0');

      const badge = createEl('span');
      badge.className = opts.kind === 'lock' || opts.kind === 'touchid' ? 'badge lock' : 'badge';
      badge.appendChild(createSvgIcon(opts.kind));

      const meta = createEl('span');
      meta.className = 'meta';
      const title = createEl('span');
      title.className = 'title';
      title.textContent = opts.title;
      const sub = createEl('span');
      sub.className = opts.isDots ? 'sub dots' : 'sub';
      sub.textContent = opts.subtitle;
      meta.appendChild(title);
      meta.appendChild(sub);

      const enterIcon = createEl('span');
      enterIcon.className = 'enter-icon';
      enterIcon.appendChild(createSvgIcon('arrow'));

      btn.appendChild(badge);
      btn.appendChild(meta);
      btn.appendChild(enterIcon);

      const idx = rowEntries.length;
      let lastMoveX = -1;
      let lastMoveY = -1;
      btn.addEventListener('mousemove', (e) => {
        if (e.clientX === lastMoveX && e.clientY === lastMoveY) return;
        lastMoveX = e.clientX;
        lastMoveY = e.clientY;
        if (activeIndex !== idx) {
          activeIndex = idx;
          updateActiveRow();
        }
      });
      // Use mousedown + preventDefault so clicking never blurs the input or triggers page form click handlers
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        finish(opts.result);
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      });

      list.appendChild(btn);
      rowEntries.push({ btn, result: opts.result });
    };

    if (config.locked) {
      addRow({
        kind: config.touchIdAvailable ? 'touchid' : 'lock',
        title: config.touchIdAvailable ? 'Unlock with Touch ID' : 'Unlock Keychain to Autofill',
        subtitle: config.host,
        isDots: false,
        result: { action: 'unlock' }
      });
    } else {
      for (const item of config.items) {
        addRow({
          kind: 'key',
          title: item.username ? item.username : 'Saved password',
          subtitle: item.username ? '••••••••••••' : config.host,
          isDots: Boolean(item.username),
          result: { action: 'autofill', id: item.id }
        });
      }
    }

    card.appendChild(list);
    card.appendChild(ftr);
    shadow.appendChild(card);

    const mountHost = () => {
      const rootEl = document.documentElement || document.body;
      if (!rootEl) return false;
      if (hostEl.parentNode !== rootEl) {
        try {
          rootEl.appendChild(hostEl);
        } catch {
          return false;
        }
      }
      return true;
    };

    const getLoginTargets = () => {
      const { user, pw } = findLoginPair(false);
      return { user, pw };
    };

    const isLoginTarget = (el) => {
      if (!el || el.tagName !== 'INPUT') return false;
      const { user, pw } = getLoginTargets();
      return el === pw || el === user;
    };

    const positionFor = (inputEl) => {
      if (!inputEl || !inputEl.isConnected) {
        hide();
        return;
      }
      const rect = inputEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        hide();
        return;
      }
      if (!mountHost()) return;
      const desiredWidth = Math.max(272, Math.min(368, Math.round(rect.width)));
      card.style.width = desiredWidth + 'px';

      hostEl.style.setProperty('display', 'block', 'important');
      const cardRect = card.getBoundingClientRect();
      const cardHeight = cardRect.height || 86;
      const margin = 8;
      let left = Math.round(rect.left);
      if (left + desiredWidth > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - desiredWidth - margin);
      }
      if (left < margin) left = margin;

      let top = Math.round(rect.bottom + 8);
      if (top + cardHeight > window.innerHeight - margin && rect.top - cardHeight - 8 >= margin) {
        top = Math.round(rect.top - cardHeight - 8);
      }

      hostEl.style.setProperty('left', left + 'px', 'important');
      hostEl.style.setProperty('top', top + 'px', 'important');
    };

    const hide = () => {
      visible = false;
      activeIndex = -1;
      updateActiveRow();
      hostEl.style.setProperty('display', 'none', 'important');
    };

    const showFor = (inputEl) => {
      if (settled || !inputEl) return;
      anchorInput = inputEl;
      activeIndex = -1;
      updateActiveRow();
      visible = true;
      positionFor(inputEl);
    };

    const getEventTarget = (e) => {
      if (!e) return null;
      if (typeof e.composedPath === 'function') {
        const path = e.composedPath();
        if (path && path.length > 0) return path[0];
      }
      return e.target || null;
    };

    const isInsideHost = (e) => {
      if (!e) return false;
      if (typeof e.composedPath === 'function') {
        const path = e.composedPath();
        if (path && (path.includes(hostEl) || path.includes(shadow))) return true;
      }
      return e.target === hostEl;
    };

    const onFocusIn = (e) => {
      const target = getEventTarget(e);
      if (isLoginTarget(target)) {
        if (!target.value) {
          showFor(target);
        }
      } else if (visible && !isInsideHost(e)) {
        hide();
      }
    };

    const onMouseDownDoc = (e) => {
      if (isInsideHost(e)) return;
      const target = getEventTarget(e);
      if (isLoginTarget(target)) {
        if (!target.value) {
          showFor(target);
        }
      } else if (visible) {
        hide();
      }
    };

    const onInputDoc = (e) => {
      const target = getEventTarget(e);
      if (!target || target !== anchorInput) return;
      if (target.value && target.value.length > 0) {
        hide();
      } else if (getDeepActiveElement() === target) {
        showFor(target);
      }
    };

    const onKeyDownDoc = (e) => {
      if (!visible) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hide();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        activeIndex = (activeIndex + 1) % rowEntries.length;
        updateActiveRow();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        activeIndex = activeIndex <= 0 ? rowEntries.length - 1 : activeIndex - 1;
        updateActiveRow();
        return;
      }
      if (e.key === 'Enter' && activeIndex >= 0 && rowEntries[activeIndex]) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        finish(rowEntries[activeIndex].result);
        return;
      }
      if (e.key === 'Tab') {
        hide();
      }
    };

    const onReposition = () => {
      if (visible && anchorInput) {
        positionFor(anchorInput);
      }
    };

    const onWindowFocus = () => {
      if (settled || visible) return;
      const active = getDeepActiveElement();
      if (isLoginTarget(active) && !active.value) {
        showFor(active);
      }
    };

    const onPageHide = () => finish(null);

    const cleanup = (resolveNull = true) => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('mousedown', onMouseDownDoc, true);
      document.removeEventListener('input', onInputDoc, true);
      document.removeEventListener('keydown', onKeyDownDoc, true);
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition, true);
      window.removeEventListener('focus', onWindowFocus, true);
      window.removeEventListener('pagehide', onPageHide, true);
      try { hostEl.remove(); } catch {}
      if (globalThis.__velvyAutofillCleanup === cleanup) {
        globalThis.__velvyAutofillCleanup = null;
      }
      if (globalThis.__velvyAutofillHide === hide) {
        globalThis.__velvyAutofillHide = null;
      }
      if (resolveNull && !settled) {
        settled = true;
        resolve(null);
      }
    };

    globalThis.__velvyAutofillCleanup = cleanup;
    globalThis.__velvyAutofillHide = hide;

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('mousedown', onMouseDownDoc, true);
    document.addEventListener('input', onInputDoc, true);
    document.addEventListener('keydown', onKeyDownDoc, true);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition, true);
    window.addEventListener('focus', onWindowFocus, true);
    window.addEventListener('pagehide', onPageHide, true);

    // If a login field is already focused & empty (e.g. code-server autofocus), show immediately!
    const initialActive = getDeepActiveElement();
    if (isLoginTarget(initialActive) && !initialActive.value) {
      showFor(initialActive);
    } else if (config.autoOpen) {
      const { user, pw } = getLoginTargets();
      const target = (user && !user.value) ? user : pw;
      if (target) {
        try { target.focus(); } catch {}
        showFor(target);
      }
    }
  })`;
}
