/**
 * Self-contained interactive Element Picker script executed inside a sandboxed
 * web page via `webContents.executeJavaScript()`.
 *
 * Uses an isolated Shadow DOM overlay so page styles cannot interfere with the
 * DevTools-style highlight box or HUD pill. Returns a Promise resolving to a
 * durable CSS selector string when clicked, or `null` when cancelled (Esc / Cancel).
 */
export const ELEMENT_PICKER_ISOLATED_WORLD_ID = 992;

export const ELEMENT_PICKER_SCRIPT = `(() => {
  return new Promise((resolve) => {
    const HOST_ID = '__velvy_element_picker_host__';
    const prev = document.getElementById(HOST_ID);
    if (prev) {
      prev.dispatchEvent(new CustomEvent('velvy-cancel-picker'));
      prev.remove();
    }

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const cssText = \`
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; }
      .box {
        position: fixed;
        pointer-events: none;
        background: rgba(244, 63, 94, 0.18);
        border: 2px solid #f43f5e;
        border-radius: 4px;
        transition: all 45ms ease-out;
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), 0 4px 20px rgba(244, 63, 94, 0.25);
        display: none;
      }
      .tag {
        position: fixed;
        pointer-events: none;
        background: #0a0b0f;
        color: #f8fafc;
        border: 1px solid rgba(244, 63, 94, 0.55);
        border-radius: 6px;
        padding: 3px 8px;
        font-size: 11px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        white-space: nowrap;
        max-width: 360px;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65);
        display: none;
      }
      .tag .dim { color: #94a3b8; margin-left: 6px; }
      .hud {
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 12px;
        border-radius: 9999px;
        background: rgba(10, 11, 15, 0.96);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #f1f5f9;
        font-size: 12px;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.75);
        backdrop-filter: blur(8px);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #f43f5e;
        box-shadow: 0 0 8px #f43f5e;
      }
      .hint { color: rgba(255, 255, 255, 0.55); font-size: 11px; }
      .cancel {
        appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.15);
        background: rgba(255, 255, 255, 0.08);
        color: #e2e8f0;
        border-radius: 9999px;
        padding: 3px 10px;
        font-size: 11px;
        cursor: pointer;
      }
      .cancel:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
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
      const style = document.createElement('style');
      style.textContent = cssText;
      shadow.appendChild(style);
    }

    const box = document.createElement('div');
    box.className = 'box';

    const tag = document.createElement('div');
    tag.className = 'tag';

    const hud = document.createElement('div');
    hud.className = 'hud';
    hud.innerHTML =
      '<span class="dot"></span>' +
      '<strong>Remove an Element</strong>' +
      '<span class="hint">Click to hide &bull; ↑/↓ parent/child &bull; Esc cancel</span>' +
      '<button class="cancel" type="button">Cancel</button>';

    shadow.appendChild(box);
    shadow.appendChild(tag);
    shadow.appendChild(hud);
    document.documentElement.appendChild(host);

    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';

    let currentEl = null;
    const childHistory = [];
    let finished = false;

    const isUsableElement = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el === host || el === document.documentElement || el === document.body) return false;
      return true;
    };

    const isStableId = (id) => {
      if (!id || id.length > 64) return false;
      // Avoid obviously random/UUID-like dynamic IDs
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return false;
      if (/^:r[0-9a-z]+:$/i.test(id)) return false;
      if (/\\d{6,}/.test(id)) return false;
      return true;
    };

    const getStableClasses = (el) => {
      if (!el.classList || el.classList.length === 0) return [];
      const out = [];
      for (const cls of el.classList) {
        if (!cls || cls.length > 48) continue;
        // Skip dynamic utility/state prefixes that frequently change
        if (/^(hover:|focus:|active:|is-|has-)/.test(cls)) continue;
        out.push(cls);
        if (out.length >= 2) break;
      }
      return out;
    };

    const isUnique = (sel) => {
      try {
        return document.querySelectorAll(sel).length === 1;
      } catch {
        return false;
      }
    };

    const buildSelector = (target) => {
      if (!isUsableElement(target)) return null;

      // 1. Direct stable ID
      if (isStableId(target.id)) {
        const idSel = '#' + CSS.escape(target.id);
        if (isUnique(idSel)) return idSel;
      }

      // 2. Semantic stable attributes (data-testid, aria-label, data-cy, role+aria-label)
      const escAttrVal = (s) => String(s).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
      for (const attr of ['data-testid', 'data-test', 'data-qa', 'aria-label', 'name']) {
        const val = target.getAttribute(attr);
        if (val && val.length <= 80) {
          const attrSel = target.tagName.toLowerCase() + '[' + attr + '="' + escAttrVal(val) + '"]';
          if (isUnique(attrSel)) return attrSel;
        }
      }

      // 3. Walk up ancestors building concise unique CSS path
      const parts = [];
      let node = target;
      while (node && node.nodeType === 1 && node !== document.documentElement) {
        if (node !== target && isStableId(node.id)) {
          parts.unshift('#' + CSS.escape(node.id));
          const candidate = parts.join(' > ');
          if (isUnique(candidate)) return candidate;
          // Revert non-unique duplicate ID before building tag/class segment for this node
          parts.shift();
        }

        const tagName = node.tagName.toLowerCase();
        const classes = getStableClasses(node);
        let segment = tagName;

        if (classes.length > 0) {
          segment += '.' + classes.map((c) => CSS.escape(c)).join('.');
        }

        const parent = node.parentElement;
        if (parent) {
          const sameTagSiblings = Array.from(parent.children).filter(
            (sib) => sib.tagName === node.tagName
          );
          if (sameTagSiblings.length > 1) {
            const idx = sameTagSiblings.indexOf(node) + 1;
            const segWithNth = segment + ':nth-of-type(' + idx + ')';
            // Prefer without :nth-of-type if classes already uniquely distinguish among siblings
            const matchingSibs = Array.from(parent.children).filter((sib) => {
              try { return sib.matches(segment); } catch { return false; }
            });
            segment = matchingSibs.length === 1 ? segment : segWithNth;
          }
        }

        parts.unshift(segment);
        const candidate = parts.join(' > ');
        if (isUnique(candidate)) return candidate;

        node = parent;
      }

      return parts.join(' > ') || null;
    };

    const describeEl = (el) => {
      let label = el.tagName.toLowerCase();
      if (el.id) label += '#' + el.id;
      else if (el.classList && el.classList.length > 0) {
        label += '.' + Array.from(el.classList).slice(0, 2).join('.');
      }
      return label;
    };

    const updateHighlight = (el) => {
      if (!isUsableElement(el)) {
        currentEl = null;
        box.style.display = 'none';
        tag.style.display = 'none';
        return;
      }
      currentEl = el;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) {
        box.style.display = 'none';
        tag.style.display = 'none';
        return;
      }

      box.style.display = 'block';
      box.style.left = rect.left + 'px';
      box.style.top = rect.top + 'px';
      box.style.width = rect.width + 'px';
      box.style.height = rect.height + 'px';

      tag.style.display = 'block';
      tag.innerHTML = '';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = describeEl(el);
      const dimSpan = document.createElement('span');
      dimSpan.className = 'dim';
      dimSpan.textContent = Math.round(rect.width) + ' × ' + Math.round(rect.height);
      tag.appendChild(nameSpan);
      tag.appendChild(dimSpan);

      const tagTop = rect.top >= 32 ? rect.top - 28 : Math.min(window.innerHeight - 28, rect.bottom + 6);
      const tagLeft = Math.max(8, Math.min(window.innerWidth - 260, rect.left));
      tag.style.left = tagLeft + 'px';
      tag.style.top = tagTop + 'px';
    };

    const cleanup = (result, suppressNextClick = false) => {
      if (finished) return;
      finished = true;
      document.documentElement.style.cursor = prevCursor;
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('beforeunload', onCancel);
      if (suppressNextClick) {
        const blockClick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
          window.removeEventListener('click', blockClick, true);
        };
        window.addEventListener('click', blockClick, true);
        setTimeout(() => window.removeEventListener('click', blockClick, true), 450);
      }
      host.remove();
      resolve(result);
    };

    const onCancel = () => cleanup(null);
    host.addEventListener('velvy-cancel-picker', onCancel);

    const cancelBtn = hud.querySelector('.cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        cleanup(null, true);
      });
    }

    const onMouseMove = (e) => {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (target === host || (target && host.contains(target))) return;
      childHistory.length = 0;
      updateHighlight(target);
    };

    const onScroll = () => {
      if (currentEl) updateHighlight(currentEl);
    };

    const onMouseDown = (e) => {
      if (e.composedPath().includes(hud)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.button !== 0) {
        cleanup(null, true);
        return;
      }
      const picked = currentEl || document.elementFromPoint(e.clientX, e.clientY);
      const selector = buildSelector(picked);
      cleanup(selector, true);
    };

    const onClick = (e) => {
      if (e.composedPath().includes(hud)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };

    const onContextMenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      cleanup(null);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(null);
      } else if (e.key === 'ArrowUp' && currentEl && isUsableElement(currentEl.parentElement)) {
        e.preventDefault();
        e.stopPropagation();
        childHistory.push(currentEl);
        updateHighlight(currentEl.parentElement);
      } else if (e.key === 'ArrowDown' && childHistory.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        updateHighlight(childHistory.pop());
      } else if (e.key === 'Enter' && currentEl) {
        e.preventDefault();
        e.stopPropagation();
        cleanup(buildSelector(currentEl));
      }
    };

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('beforeunload', onCancel);
  });
})()`;

/**
 * Rejects malformed or potentially dangerous CSS payloads (e.g. from a hostile
 * webpage tampering with executeJavaScript) before storing or injecting via insertCSS.
 */
export function sanitizeCssSelector(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (/[{};@]|\/\*|\*\/|<\/|url\s*\(/i.test(trimmed)) return null;
  // Reject trailing unescaped backslash or unbalanced quotes/brackets/parens
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let brackets = 0;
  let parens = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '[') brackets += 1;
    else if (ch === ']') {
      brackets -= 1;
      if (brackets < 0) return null;
    } else if (ch === '(') parens += 1;
    else if (ch === ')') {
      parens -= 1;
      if (parens < 0) return null;
    }
  }
  if (escaped || inSingle || inDouble || brackets !== 0 || parens !== 0) return null;
  return trimmed;
}

export function buildHideElementsCss(selectors: string[]): string {
  const valid = selectors
    .map((s) => sanitizeCssSelector(s))
    .filter((s): s is string => Boolean(s));
  if (valid.length === 0) return '';
  // Emit one rule per selector so a single malformed selector cannot invalidate all others
  return valid
    .map(
      (sel) =>
        `${sel} {\n  display: none !important;\n  visibility: hidden !important;\n  pointer-events: none !important;\n}`
    )
    .join('\n');
}
