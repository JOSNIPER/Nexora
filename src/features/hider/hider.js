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

export function applyRules(selectors) {
  if (typeof document === 'undefined') return 0;
  let hidden = 0;
  for (const sel of selectors || []) {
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

/** Pick mode: hover highlights, click hides and reports the selector. Browser-only. */
export function startPickMode(onPick) {
  if (typeof document === 'undefined') throw new Error('startPickMode requires a browser document');
  let last = null;
  const clearHighlight = (el) => {
    el.style.outline = el._nexoraOutline || '';
    el.style.backgroundColor = el._nexoraBg || '';
  };
  const onMove = (ev) => {
    if (last) clearHighlight(last);
    last = ev.target;
    last._nexoraOutline = last.style.outline || '';
    last._nexoraBg = last.style.backgroundColor || '';
    last.style.outline = '2px solid #FFD23F';
    last.style.backgroundColor = 'rgba(255, 210, 63, .18)';
  };
  const onClick = (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const desc = describeElement(ev.target);
    const selector = generateSelector(desc);
    stop();
    if (selector) { applyRules([selector]); if (onPick) onPick(selector); }
  };
  const stop = () => {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    if (last) clearHighlight(last);
  };
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  return stop;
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
