/**
 * Self-contained interactive Element Picker script executed inside a sandboxed
 * web page via `webContents.executeJavaScript()`.
 *
 * Uses an isolated Shadow DOM overlay so page styles cannot interfere with the
 * DevTools-style highlight box or HUD pill. Returns a Promise resolving to a
 * durable CSS selector string when clicked, or `null` when cancelled (Esc / Cancel).
 */
export const ELEMENT_PICKER_ISOLATED_WORLD_ID = 992;

export function buildElementPickerScript(showHud: boolean): string {
  return `(() => {
  return new Promise((resolve) => {
    const SHOW_HUD = ${showHud ? 'true' : 'false'};
    const HOST_ID = '__velvy_element_picker_host__';
    const prev = document.getElementById(HOST_ID);
    if (prev) {
      prev.dispatchEvent(new CustomEvent('velvy-cancel-picker'));
      prev.remove();
    }

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.position = 'fixed';
    host.style.inset = '0';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';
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

    shadow.appendChild(box);
    shadow.appendChild(tag);

    // Pure DOM construction (zero innerHTML) so strict Trusted Types CSP
    // (e.g. antigravity.google.com) never blocks the Element Picker HUD.
    let hud = null;
    let cancelBtn = null;
    if (SHOW_HUD) {
      hud = document.createElement('div');
      hud.className = 'hud';
      const dot = document.createElement('span');
      dot.className = 'dot';
      const titleEl = document.createElement('strong');
      titleEl.textContent = 'Remove an Element';
      const hintEl = document.createElement('span');
      hintEl.className = 'hint';
      hintEl.textContent = 'Click to hide \u2022 \u2191/\u2193 parent/child \u2022 Esc cancel';
      cancelBtn = document.createElement('button');
      cancelBtn.className = 'cancel';
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      hud.appendChild(dot);
      hud.appendChild(titleEl);
      hud.appendChild(hintEl);
      hud.appendChild(cancelBtn);
      shadow.appendChild(hud);
    }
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
      // Avoid obviously random/UUID-like or framework-generated dynamic IDs
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return false;
      if (/^:r[0-9a-z]+:$/i.test(id)) return false;
      if (/^(cdk-|mat-|mdc-|ng-)/i.test(id)) return false;
      if (/\\d{5,}/.test(id)) return false;
      return true;
    };

    const getStableClasses = (el) => {
      if (!el.classList || el.classList.length === 0) return [];
      const out = [];
      for (const cls of el.classList) {
        if (!cls || cls.length > 48) continue;
        // Skip dynamic utility/state and Angular/Material runtime classes
        if (/^(hover:|focus:|active:|is-|has-|ng-tns-|ng-trigger-|ng-star-inserted|_ngcontent-|_nghost-|cdk-focused|cdk-mouse-focused|cdk-program-focused)/.test(cls)) continue;
        out.push(cls);
        if (out.length >= 2) break;
      }
      return out;
    };

    const getParentAcrossShadow = (el) => {
      if (!el) return null;
      if (el.parentElement) return el.parentElement;
      const root = el.getRootNode && el.getRootNode();
      if (root && root instanceof ShadowRoot && root.host) return root.host;
      return null;
    };

    const deepElementFromPoint = (x, y) => {
      let el = document.elementFromPoint(x, y);
      let guard = 0;
      while (el && el.shadowRoot && guard < 8) {
        guard += 1;
        const inner = el.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === el) break;
        el = inner;
      }
      return el;
    };

    const buildSelectorInRoot = (target, root) => {
      if (!isUsableElement(target)) return null;
      const isUniqueInRoot = (sel) => {
        try {
          return root.querySelectorAll(sel).length === 1;
        } catch {
          return false;
        }
      };

      // 1. Direct stable ID
      if (isStableId(target.id)) {
        const idSel = '#' + CSS.escape(target.id);
        if (isUniqueInRoot(idSel)) return idSel;
      }

      // 2. Semantic stable attributes
      const escAttrVal = (s) => String(s).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
      for (const attr of ['data-testid', 'data-test', 'data-qa', 'aria-label', 'name']) {
        const val = target.getAttribute(attr);
        if (val && val.length <= 80) {
          const attrSel = target.tagName.toLowerCase() + '[' + attr + '="' + escAttrVal(val) + '"]';
          if (isUniqueInRoot(attrSel)) return attrSel;
        }
      }

      // 3. Walk up ancestors within this root building a concise unique CSS path
      const parts = [];
      let node = target;
      while (node && node.nodeType === 1 && node !== document.documentElement) {
        if (node !== target && isStableId(node.id)) {
          parts.unshift('#' + CSS.escape(node.id));
          const candidate = parts.join(' > ');
          if (isUniqueInRoot(candidate)) return candidate;
          parts.shift();
        }

        const tagName = node.tagName.toLowerCase();
        const classes = getStableClasses(node);
        let segment = tagName;

        if (classes.length > 0) {
          segment += '.' + classes.map((c) => CSS.escape(c)).join('.');
        }

        const parent = node.parentElement || (node.parentNode === root ? root : null);
        if (parent && parent.children) {
          const sameTagSiblings = Array.from(parent.children).filter(
            (sib) => sib.tagName === node.tagName
          );
          if (sameTagSiblings.length > 1) {
            const idx = sameTagSiblings.indexOf(node) + 1;
            const segWithNth = segment + ':nth-of-type(' + idx + ')';
            const matchingSibs = Array.from(parent.children).filter((sib) => {
              try { return sib.matches(segment); } catch { return false; }
            });
            segment = matchingSibs.length === 1 ? segment : segWithNth;
          }
        }

        parts.unshift(segment);
        const candidate = parts.join(' > ');
        if (isUniqueInRoot(candidate)) return candidate;

        node = node.parentElement;
      }

      return parts.join(' > ') || null;
    };

    const buildSelector = (target) => {
      if (!isUsableElement(target)) return null;
      const chain = [];
      let cur = target;
      let guard = 0;
      while (cur && guard < 8) {
        guard += 1;
        const root = (cur.getRootNode && cur.getRootNode()) || document;
        const part = buildSelectorInRoot(cur, root);
        if (!part) return null;
        chain.unshift(part);
        if (root instanceof ShadowRoot && root.host) {
          cur = root.host;
        } else {
          break;
        }
      }
      return chain.join(' >>> ') || null;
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
      const nameSpan = document.createElement('span');
      nameSpan.textContent = describeEl(el);
      const dimSpan = document.createElement('span');
      dimSpan.className = 'dim';
      dimSpan.textContent = Math.round(rect.width) + ' × ' + Math.round(rect.height);
      tag.replaceChildren(nameSpan, dimSpan);

      const tagTop = rect.top >= 32 ? rect.top - 28 : Math.min(window.innerHeight - 28, rect.bottom + 6);
      const tagLeft = Math.max(8, Math.min(window.innerWidth - 260, rect.left));
      tag.style.left = tagLeft + 'px';
      tag.style.top = tagTop + 'px';
    };

    const hideHighlight = () => {
      currentEl = null;
      box.style.display = 'none';
      tag.style.display = 'none';
    };

    const isEventOnHud = (e) => {
      if (!hud) return false;
      if (e.target === host) return true;
      if (typeof e.composedPath === 'function' && e.composedPath().includes(host)) return true;
      if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        const r = hud.getBoundingClientRect();
        if (
          r.width > 0 &&
          r.height > 0 &&
          e.clientX >= r.left - 4 &&
          e.clientX <= r.right + 4 &&
          e.clientY >= r.top - 4 &&
          e.clientY <= r.bottom + 4
        ) {
          return true;
        }
      }
      return false;
    };

    const cleanup = (result, suppressNextClick = false) => {
      if (finished) return;
      finished = true;
      document.documentElement.style.cursor = prevCursor;
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', hideHighlight);
      document.removeEventListener('mouseleave', hideHighlight);
      window.removeEventListener('beforeunload', onCancel);
      if (suppressNextClick) {
        const blockTrailing = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
        };
        const detachTrailing = () => {
          window.removeEventListener('mousedown', blockTrailing, true);
          window.removeEventListener('mouseup', blockTrailing, true);
          window.removeEventListener('click', blockTrailing, true);
        };
        window.addEventListener('mousedown', blockTrailing, true);
        window.addEventListener('mouseup', blockTrailing, true);
        window.addEventListener('click', blockTrailing, true);
        setTimeout(detachTrailing, 450);
      }
      host.remove();
      resolve(result);
    };

    const onCancel = () => cleanup(null);
    host.addEventListener('velvy-cancel-picker', onCancel);

    if (cancelBtn) {
      const onCancelClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        cleanup(null, true);
      };
      cancelBtn.addEventListener('pointerdown', onCancelClick);
      cancelBtn.addEventListener('mousedown', onCancelClick);
      cancelBtn.addEventListener('click', onCancelClick);
    }

    const onMouseMove = (e) => {
      if (isEventOnHud(e)) {
        hideHighlight();
        return;
      }
      const target = deepElementFromPoint(e.clientX, e.clientY);
      if (!target || target === host || host.contains(target)) {
        hideHighlight();
        return;
      }
      childHistory.length = 0;
      updateHighlight(target);
    };

    const onScroll = () => {
      if (currentEl) updateHighlight(currentEl);
    };

    const handlePick = (e) => {
      if (finished || isEventOnHud(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.button !== 0) {
        cleanup(null, true);
        return;
      }
      const picked = currentEl || deepElementFromPoint(e.clientX, e.clientY);
      const selector = buildSelector(picked);
      cleanup(selector, true);
    };

    const onPointerDown = handlePick;
    const onMouseDown = handlePick;

    const onMouseUp = (e) => {
      if (isEventOnHud(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };

    const onClick = (e) => {
      if (isEventOnHud(e)) return;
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
      } else if (e.key === 'ArrowUp' && currentEl) {
        const up = getParentAcrossShadow(currentEl);
        if (isUsableElement(up)) {
          e.preventDefault();
          e.stopPropagation();
          childHistory.push(currentEl);
          updateHighlight(up);
        }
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
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', hideHighlight);
    document.addEventListener('mouseleave', hideHighlight);
    window.addEventListener('beforeunload', onCancel);
  });
})()`;
}

export const ELEMENT_PICKER_SCRIPT = buildElementPickerScript(true);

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

export function frameHostMatchesRule(ruleHost: string, actualHost: string): boolean {
  if (ruleHost === '*') return true;
  if (ruleHost === actualHost) return true;
  const rdot = ruleHost.indexOf('.');
  const adot = actualHost.indexOf('.');
  return rdot >= 12 && adot >= 12 && ruleHost.slice(rdot) === actualHost.slice(adot);
}

export function buildHideElementsCss(selectors: string[]): string {
  const valid = selectors
    .map((s) => sanitizeCssSelector(s))
    .filter((s): s is string => typeof s === 'string' && !s.includes('>>>') && !s.startsWith('frame['));
  if (valid.length === 0) return '';
  // Emit one rule per selector so a single malformed selector cannot invalidate all others
  return valid
    .map(
      (sel) =>
        `${sel} {\n  display: none !important;\n  visibility: hidden !important;\n  pointer-events: none !important;\n}`
    )
    .join('\n');
}

export function buildFrameHideElementsScript(selectors: string[], isMainFrame: boolean, frameHost: string): string {
  const matched: string[] = [];
  for (const raw of selectors) {
    const clean = sanitizeCssSelector(raw);
    if (!clean) continue;
    const isFrameRule = clean.startsWith('frame[');
    if (isMainFrame) {
      if (isFrameRule) continue;
      if (clean.includes('>>>')) matched.push(clean);
    } else {
      if (!isFrameRule) continue;
      const sep = clean.indexOf(']::');
      if (sep < 0) continue;
      const ruleHost = clean.slice(6, sep);
      if (!frameHostMatchesRule(ruleHost, frameHost)) continue;
      const inner = clean.slice(sep + 3).trim();
      if (inner) matched.push(inner);
    }
  }
  const lightCss = isMainFrame
    ? ''
    : matched
        .filter((s) => !s.includes('>>>'))
        .map((sel) => `${sel} { display: none !important; visibility: hidden !important; pointer-events: none !important; }`)
        .join('\n');
  const shadowChains = matched
    .filter((s) => s.includes('>>>'))
    .map((s) => s.split('>>>').map((part) => part.trim()).filter(Boolean))
    .filter((parts) => parts.length >= 2);
  return `(() => {
    const lightCss = ${JSON.stringify(lightCss)};
    const chains = ${JSON.stringify(shadowChains)};
    if (window.__velvyFrameModSheet && Array.isArray(document.adoptedStyleSheets)) {
      try { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== window.__velvyFrameModSheet); } catch {}
      window.__velvyFrameModSheet = null;
    }
    const prevEl = document.getElementById('__velvy_frame_mods__');
    if (prevEl) prevEl.remove();
    if (lightCss) {
      let adopted = false;
      try {
        if (typeof CSSStyleSheet === 'function' && Array.isArray(document.adoptedStyleSheets)) {
          const sh = new CSSStyleSheet();
          sh.replaceSync(lightCss);
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sh];
          window.__velvyFrameModSheet = sh;
          adopted = true;
        }
      } catch {}
      if (!adopted) {
        const el = document.createElement('style');
        el.id = '__velvy_frame_mods__';
        el.textContent = lightCss;
        (document.head || document.documentElement).appendChild(el);
      }
    }
    const prevSheets = window.__velvyShadowModSheets || [];
    for (const item of prevSheets) {
      try {
        if (item.root && Array.isArray(item.root.adoptedStyleSheets)) {
          item.root.adoptedStyleSheets = item.root.adoptedStyleSheets.filter((s) => s !== item.sheet);
        }
      } catch {}
    }
    window.__velvyShadowModSheets = [];
    if (window.__velvyShadowModObserver) {
      try { window.__velvyShadowModObserver.disconnect(); } catch {}
      window.__velvyShadowModObserver = null;
    }
    if (!chains.length) return;
    const apply = () => {
      const applied = window.__velvyShadowModSheets || [];
      for (const chain of chains) {
        let roots = [document];
        for (let i = 0; i < chain.length - 1; i++) {
          const next = [];
          for (const r of roots) {
            try {
              r.querySelectorAll(chain[i]).forEach((el) => {
                if (el && el.shadowRoot) next.push(el.shadowRoot);
              });
            } catch {}
          }
          roots = next;
          if (!roots.length) break;
        }
        const leaf = chain[chain.length - 1];
        const css = leaf + ' { display: none !important; visibility: hidden !important; pointer-events: none !important; }';
        for (const sr of roots) {
          if (applied.some((x) => x.root === sr && x.css === css)) continue;
          try {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(css);
            sr.adoptedStyleSheets = [...sr.adoptedStyleSheets, sheet];
            applied.push({ root: sr, sheet, css });
          } catch {}
        }
      }
      window.__velvyShadowModSheets = applied;
    };
    apply();
    let timer = null;
    const obs = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; apply(); }, 180);
    });
    obs.observe(document.documentElement || document, { childList: true, subtree: true });
    window.__velvyShadowModObserver = obs;
  })();`;
}

export function buildShadowHideElementsScript(selectors: string[]): string {
  return buildFrameHideElementsScript(selectors, true, '');
}
