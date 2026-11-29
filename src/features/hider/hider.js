// Element hider: pick-to-hide, per-domain CSS selector rules, restore/manage.
// Pure selector generation is exported for Node tests.

/**
 * Build a CSS selector from an element descriptor:
 * { tagName, id, classList: string[], nthOfType?, parent?: descriptor }
 */
export function generateSelector(desc) {
  if (!desc) return '';
  const tag = String(desc.tagName || '').toLowerCase();
  if (desc.id) return `#${cssEscape(desc.id)}`;
  let sel = tag || '*';
  const classes = (desc.classList || []).filter(Boolean).slice(0, 3);
  if (classes.length) sel += classes.map((c) => `.${cssEscape(c)}`).join('');
  else if (desc.nthOfType) sel += `:nth-of-type(${desc.nthOfType})`;
  if (desc.parent) {
    const parentSel = generateSelector(desc.parent);
    if (parentSel) sel = `${parentSel} > ${sel}`;
  }
  return sel;
}

export function cssEscape(value) {
  return String(value).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
}

export function describeElement(el) {
  if (!el || !el.tagName) return null;
  const siblings = el.parentElement ? [...el.parentElement.children].filter((c) => c.tagName === el.tagName) : [];
  return {
    tagName: el.tagName,
    id: el.id || '',
    classList: [...(el.classList || [])],
    nthOfType: siblings.length > 1 ? siblings.indexOf(el) + 1 : 0,
  };
}

// Generic preset rules are OFF by default and only apply when the user enables them.
export const PRESET_SELECTORS = Object.freeze([
  '[class*="ad-banner"]', '[id*="popup"]', '.modal-backdrop', '[class*="cookie-banner"]',
]);

/**
 * Safety gate for stored rules: a bare tag selector (e.g. "div") or "*"
 * can blank an entire site. v0.1.3 and earlier could generate such rules
 * from a single click; they are ignored from now on.
 */
export function isSafeSelector(sel) {
  if (!sel || typeof sel !== 'string') return false;
  const s = sel.trim();
  if (!s || s === '*') return false;
  if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(s)) return false; // bare tag name
  return true;
}

function segmentFor(el) {
  const tag = el.tagName.toLowerCase();
  if (el.id) return `#${cssEscape(el.id)}`;
  let seg = tag;
  const classes = [...(el.classList || [])].filter(Boolean).slice(0, 2);
  if (classes.length) seg += classes.map((c) => `.${cssEscape(c)}`).join('');
  const parent = el.parentElement;
  if (parent) {
    const sameTag = [...parent.children].filter((c) => c.tagName === el.tagName);
    if (sameTag.length > 1) seg += `:nth-of-type(${sameTag.indexOf(el) + 1})`;
  }
  return seg;
}

/**
 * Build a selector that matches (ideally) exactly the given element:
 * walk up to an id anchor or <body>, composing tag/class/nth-of-type
 * segments, then verify and strengthen with nth-of-type if needed.
 */
export function buildUniqueSelector(el) {
  if (!el || !el.tagName || typeof document === 'undefined') return '';
  const parts = [];
  let cur = el;
  let hops = 0;
  while (cur && cur.tagName && cur.tagName !== 'HTML' && hops < 6) {
    const seg = segmentFor(cur);
    parts.unshift(seg);
    if (seg.startsWith('#')) break;
    cur = cur.parentElement;
    hops += 1;
  }
  let sel = parts.join(' > ');
  try {
    if (document.querySelectorAll(sel).length !== 1) {
      // Strengthen: rebuild with nth-of-type forced at every level.
      const strong = [];
      let c = el; let h = 0;
      while (c && c.tagName && c.tagName !== 'HTML' && h < 8) {
        if (c.id) { strong.unshift(`#${cssEscape(c.id)}`); break; }
        const tag = c.tagName.toLowerCase();
        const parent = c.parentElement;
        let seg = tag;
        if (parent) {
          const sameTag = [...parent.children].filter((x) => x.tagName === c.tagName);
          if (sameTag.length > 1) seg += `:nth-of-type(${sameTag.indexOf(c) + 1})`;
          else if (sameTag.length === 1) seg += `:nth-of-type(1)`;
        }
        strong.unshift(seg);
        c = c.parentElement; h += 1;
      }
      const s2 = strong.join(' > ');
      if (s2 && document.querySelectorAll(s2).length === 1) sel = s2;
    }
  } catch { /* keep best-effort selector */ }
  return sel;
}

export function countMatches(sel) {
  if (typeof document === 'undefined' || !sel) return 0;
  try { return document.querySelectorAll(sel).length; } catch { return 0; }
}

export function applyRules(selectors) {
  if (typeof document === 'undefined') return 0;
  let hidden = 0;
  for (const sel of selectors || []) {
    if (!isSafeSelector(sel)) { console.warn('[Nexora] ignoring unsafe hider selector', sel); continue; }
    try {
      document.querySelectorAll(sel).forEach((el) => {
        el.setAttribute('data-nexora-hidden', '');
        el.style.setProperty('display', 'none', 'important');
        hidden += 1;
      });
    } catch { /* invalid selector: skip that rule only */ }
  }
  return hidden;
}

export function restoreAll() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-nexora-hidden]').forEach((el) => {
    el.removeAttribute('data-nexora-hidden');
    el.style.removeProperty('display');
  });
}

/**
 * Pick mode, AdGuard-style, overlay edition (v0.1.7):
 * The highlight is a single fixed-position overlay box that follows the
 * hovered element — page element styles are NEVER touched, so no outline
 * can get stuck (the v0.1.4 approach mutated el.style and could restore
 * its own highlight). Hovering never hides anything. A click freezes the
 * target and opens a confirmation panel (match count, wider/narrower,
 * preview). Esc, right-click, or the banner's exit button cancels.
 * Only one pick session can be active at a time.
 */
let activePickStop = null;

export function startPickMode(onPick) {
  if (typeof document === 'undefined') throw new Error('startPickMode requires a browser document');
  if (activePickStop) { try { activePickStop(); } catch { /* ignore */ } activePickStop = null; }

  let hovered = null;
  let target = null;
  let chain = [];
  let level = 0;
  let selector = '';
  let previewing = false;

  const overlay = document.createElement('div');
  overlay.setAttribute('data-nexora-overlay', '');
  overlay.style.cssText = 'position:fixed;z-index:2147483645;pointer-events:none;border:2px solid #FFD23F;background:rgba(255,210,63,.14);border-radius:2px;display:none;box-sizing:border-box';
  document.documentElement.appendChild(overlay);

  const chip = document.createElement('div');
  chip.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;background:#1A1A18;color:#FFD23F;font:12px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;padding:3px 8px;border-radius:6px;display:none;max-width:320px;white-space:nowrap;overflow:hidden';
  document.documentElement.appendChild(chip);

  const banner = document.createElement('div');
  banner.setAttribute('data-nexora-panel', '');
  banner.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#1A1A18;color:#F5F3EE;font:13px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;padding:8px 8px 8px 14px;border-radius:999px;display:flex;gap:10px;align-items:center;box-shadow:0 4px 18px rgba(0,0,0,.25)';
  const bannerText = document.createElement('span');
  bannerText.textContent = '点选模式：点击要隐藏的元素';
  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.textContent = '退出 (Esc)';
  exitBtn.style.cssText = 'cursor:pointer;border:none;background:#FFD23F;color:#1A1A18;font:600 12px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;border-radius:999px;padding:4px 10px';
  banner.append(bannerText, exitBtn);
  document.documentElement.appendChild(banner);

  let panel = null;

  const describe = (el) => {
    if (!el || !el.tagName) return '';
    const cls = [...(el.classList || [])].filter(Boolean).slice(0, 2).join('.');
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}`;
  };
  const placeOverlay = (el) => {
    if (!el || !el.getBoundingClientRect) { overlay.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = `${r.left}px`;
    overlay.style.top = `${r.top}px`;
    overlay.style.width = `${Math.max(0, r.width)}px`;
    overlay.style.height = `${Math.max(0, r.height)}px`;
  };
  const unpreview = () => {
    if (!previewing || !selector) return;
    previewing = false;
    try {
      document.querySelectorAll(selector).forEach((el) => {
        if (el.hasAttribute('data-nexora-hidden')) {
          el.removeAttribute('data-nexora-hidden');
          el.style.removeProperty('display');
        }
      });
    } catch { /* ignore */ }
  };
  const preview = () => { unpreview(); if (selector) { applyRules([selector]); previewing = true; } };
  const closePanel = () => { if (panel) { panel.remove(); panel = null; } };

  const refreshPanel = () => {
    if (!panel || !target) return;
    selector = buildUniqueSelector(target);
    const n = countMatches(selector);
    const root = panel.shadowRoot;
    root.getElementById('nx-desc').textContent = describe(target);
    root.getElementById('nx-sel').textContent = selector || '(无法生成选择器)';
    const countEl = root.getElementById('nx-count');
    countEl.textContent = `会命中 ${n} 个元素${n > 1 ? '，范围有点大，建议缩小' : ''}`;
    countEl.style.color = n > 1 ? '#A1301A' : '#66625A';
    if (root.getElementById('nx-preview').checked) preview(); else unpreview();
  };

  const openPanel = () => {
    closePanel();
    banner.style.display = 'none';
    panel = document.createElement('div');
    panel.setAttribute('data-nexora-panel', '');
    const root = panel.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .card{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;width:360px;max-width:calc(100vw - 24px);
          background:#F5F3EE;border-radius:16px;box-shadow:0 8px 32px rgba(30,25,10,.28);padding:14px 16px;
          font:14px/1.55 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1A1A18}
        h3{margin:0 0 4px;font-size:14px}
        .desc{font-weight:600}
        .sel{font:11px/1.5 ui-monospace,Menlo,monospace;color:#66625A;word-break:break-all;background:#fff;border-radius:8px;padding:6px 8px;margin:6px 0}
        .count{font-size:12px;margin:2px 0 8px}
        .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
        button{cursor:pointer;font:inherit;font-size:13px;font-weight:600;border-radius:999px;padding:7px 14px;border:1px solid #EEEAE2;background:#fff;color:#1A1A18}
        button.primary{background:#1A1A18;color:#fff;border-color:#1A1A18}
        label{display:flex;gap:6px;align-items:center;font-size:13px;color:#66625A;cursor:pointer}
      </style>
      <div class="card">
        <h3>隐藏这个元素？</h3>
        <div class="desc" id="nx-desc"></div>
        <div class="sel" id="nx-sel"></div>
        <div class="count" id="nx-count"></div>
        <div class="row">
          <button type="button" id="nx-wider">扩大范围</button>
          <button type="button" id="nx-narrower">缩小范围</button>
          <label><input type="checkbox" id="nx-preview"> 预览隐藏</label>
        </div>
        <div class="row" style="margin-top:10px">
          <button type="button" class="primary" id="nx-confirm">隐藏并保存</button>
          <button type="button" id="nx-cancel">取消</button>
        </div>
      </div>`;
    document.documentElement.appendChild(panel);
    root.getElementById('nx-wider').addEventListener('click', () => {
      if (level < chain.length - 1) { level += 1; target = chain[level]; placeOverlay(target); refreshPanel(); }
    });
    root.getElementById('nx-narrower').addEventListener('click', () => {
      if (level > 0) { level -= 1; target = chain[level]; placeOverlay(target); refreshPanel(); }
    });
    root.getElementById('nx-preview').addEventListener('change', (e) => { if (e.target.checked) preview(); else unpreview(); });
    root.getElementById('nx-confirm').addEventListener('click', () => {
      const sel = selector;
      stopAll();
      if (sel && isSafeSelector(sel)) { applyRules([sel]); if (onPick) onPick(sel); }
    });
    root.getElementById('nx-cancel').addEventListener('click', () => stopAll());
    refreshPanel();
  };

  const onMove = (ev) => {
    if (panel) return;
    const el = ev.target;
    if (!el || !el.tagName || el.tagName === 'HTML' || (el.closest && el.closest('[data-nexora-panel]'))) {
      overlay.style.display = 'none'; chip.style.display = 'none'; return;
    }
    hovered = el;
    placeOverlay(el);
    chip.textContent = `${describe(el)} — 点击选中，Esc 退出`;
    chip.style.display = 'block';
    chip.style.left = `${Math.max(4, Math.min(ev.clientX + 14, window.innerWidth - 330))}px`;
    chip.style.top = `${Math.max(4, Math.min(ev.clientY + 16, window.innerHeight - 40))}px`;
  };
  const onScroll = () => { if (!panel && hovered) placeOverlay(hovered); else if (panel && target) placeOverlay(target); };
  const onClick = (ev) => {
    if (ev.target && ev.target.closest && ev.target.closest('[data-nexora-panel]')) return;
    ev.preventDefault(); ev.stopPropagation();
    target = ev.target;
    chain = [];
    let c = target;
    while (c && c.tagName && c.tagName !== 'HTML' && chain.length < 8) { chain.push(c); c = c.parentElement; }
    level = 0;
    document.removeEventListener('mousemove', onMove, true);
    chip.style.display = 'none';
    placeOverlay(target);
    openPanel();
  };
  const onContext = (ev) => { if (!panel) { ev.preventDefault(); stopAll(); } };
  const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); stopAll(); } };
  const stopAll = () => {
    unpreview();
    closePanel();
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('contextmenu', onContext, true);
    window.removeEventListener('scroll', onScroll, true);
    overlay.remove(); chip.remove(); banner.remove();
    if (activePickStop === stopAll) activePickStop = null;
  };
  exitBtn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); stopAll(); });
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('contextmenu', onContext, true);
  window.addEventListener('scroll', onScroll, true);
  activePickStop = stopAll;
  return stopAll;
}

export function initHider(settings, hostname) {
  try {
    const rules = (settings && settings.hider && settings.hider.rulesByDomain && settings.hider.rulesByDomain[hostname]) || [];
    const all = settings && settings.hider && settings.hider.presetRulesEnabled ? [...PRESET_SELECTORS, ...rules] : [...rules];
    if (all.length) applyRules(all);
  } catch (err) {
    console.warn('[Nexora] hider init failed', err);
  }
  return () => restoreAll();
}
