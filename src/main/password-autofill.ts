/**
 * Isolated-world (V8 world 991) login form detection, capture, and autofill scripts.
 * Executed strictly from the Main Process via `webContents.executeJavaScriptInIsolatedWorld`
 * so untrusted web page scripts cannot intercept or tamper with credential autofill.
 */
export const PASSWORD_ISOLATED_WORLD_ID = 991;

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
    return filled > 0;
  })()`;
}
