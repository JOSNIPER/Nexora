// Page translation: bilingual (对照) and replace (覆盖) modes.
// Text-node collection + skip rules are pure-ish and exported; live translation
// requires a configured BYOK provider (see providers.js).

import { getActiveProvider, translateText } from './providers.js';

export const SKIP_TAGS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);

export function shouldSkipNode({ tagName = '', isContentEditable = false, alreadyTranslated = false, text = '' } = {}) {
  if (alreadyTranslated) return true;
  if (isContentEditable) return true;
  if (SKIP_TAGS.has(String(tagName).toUpperCase())) return true;
  if (!String(text).trim()) return true;
  return false;
}

/** Placeholder language detection: page lang attribute first, else 'auto'. Phase 1 replaces this. */
export function detectLanguage(doc, fallback = 'auto') {
  try {
    const lang = (doc && doc.documentElement && doc.documentElement.lang) || '';
    if (lang) return lang;
  } catch { /* ignore */ }
  return fallback;
}

export function collectTextNodes(root) {
  const out = [];
  if (!root || typeof document === 'undefined') return out;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      const skip = shouldSkipNode({
        tagName: parent ? parent.tagName : '',
        isContentEditable: parent ? parent.isContentEditable : false,
        alreadyTranslated: parent ? parent.hasAttribute('data-nexora-translated') : false,
        text: node.nodeValue || '',
      });
      return skip ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  let n;
  while ((n = walker.nextNode())) out.push(n);
  return out;
}

export function applyTranslation(node, translated, mode) {
  const parent = node && node.parentElement;
  if (!parent) return false;
  parent.setAttribute('data-nexora-translated', '');
  if (mode === 'replace') {
    pageState.originals.push({ node, value: node.nodeValue });
    node.nodeValue = translated;
    return true;
  }
  // bilingual: keep original, append the translation below it, marked with a
  // yellow left bar + muted smaller text (see docs/DESIGN.md / TECHNICAL_PLAN).
  const span = document.createElement('span');
  span.setAttribute('data-nexora-translation', '');
  span.style.cssText = 'display:block;color:#66625A;font-size:.92em;line-height:1.5;border-left:3px solid #FFD23F;padding-left:8px;margin-top:2px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
  span.textContent = translated;
  parent.appendChild(span);
  return true;
}

const pageState = { active: false, originals: [] };

export function restorePage(doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) return { restored: 0 };
  let n = 0;
  doc.querySelectorAll('[data-nexora-translation]').forEach((el) => { el.remove(); n += 1; });
  for (const rec of pageState.originals) {
    try { rec.node.nodeValue = rec.value; } catch { /* node may be gone */ }
  }
  doc.querySelectorAll('[data-nexora-translated]').forEach((el) => el.removeAttribute('data-nexora-translated'));
  pageState.originals = [];
  pageState.active = false;
  return { restored: n };
}

export async function togglePage(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  if (pageState.active) {
    const r = restorePage(doc);
    return { toggled: 'off', ...r };
  }
  const r = await translatePage(settings, doc);
  return { toggled: 'on', ...r };
}

export async function translatePage(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  const provider = getActiveProvider(settings);
  if (!provider || !provider.apiKey) {
    throw new Error('Translation provider not configured: add a provider and API key in Options first.');
  }
  if (!doc) throw new Error('translatePage requires a browser document');
  const cfg = settings.translate || {};
  const mode = cfg.mode || 'bilingual';
  const nodes = collectTextNodes(doc.body);
  let done = 0;
  for (const node of nodes) {
    try {
      const translated = await translateText(provider, node.nodeValue, {
        sourceLang: cfg.sourceLang || 'auto',
        targetLang: cfg.targetLang || 'zh-CN',
      });
      applyTranslation(node, translated, mode);
      done += 1;
      if (done > 0) pageState.active = true;
    } catch (err) {
      console.warn('[Nexora] translate node failed, skipping', err);
    }
  }
  return { translated: done, total: nodes.length, mode };
}

export function initTranslate(settings) {
  // Translation is user-triggered (popup / context menu), not automatic on load.
  return { translatePage: () => translatePage(settings) };
}
