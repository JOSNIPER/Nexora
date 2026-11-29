// Page translation: bilingual (对照) and replace (覆盖) modes.
// v0.1.3 fixes from real-world testing on X (Twitter):
//  - translations are no longer re-translated (译文节点被二次翻译导致重复)
//  - bilingual text is inserted after the nearest block-level ancestor
//    instead of inside inline elements (塞进行内元素导致布局错位)
//  - posts were never reached because translation ran node-by-node in DOM
//    order; now texts are batched into chunk requests, visible content is
//    translated first, and chunks run concurrently.

import { getActiveProvider, translateText } from './providers.js';

export const SKIP_TAGS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);
const INLINE_TAGS = new Set(['SPAN', 'A', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'LABEL', 'BUTTON', 'FONT', 'SUB', 'SUP', 'MARK', 'TIME']);
const SPLIT_MARK = '\n@@@NEXORA_SPLIT@@@\n';
const MAX_NODES = 600;
const CHUNK_CHARS = 1000;
const CHUNK_NODES = 20;
const CONCURRENCY = 3;

const pageState = { active: false, originals: [] };

export function shouldSkipNode({ tagName = '', isContentEditable = false, alreadyTranslated = false, inTranslation = false, text = '' } = {}) {
  if (alreadyTranslated) return true;
  if (inTranslation) return true;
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

function hasLetters(text) {
  try { return /\p{L}/u.test(text); } catch { return /[A-Za-z\u4e00-\u9fff]/.test(text); }
}

export function collectTextNodes(root) {
  const out = [];
  if (!root || typeof document === 'undefined') return out;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const skip = shouldSkipNode({
        tagName: parent.tagName,
        isContentEditable: parent.isContentEditable,
        alreadyTranslated: Boolean(parent.closest('[data-nexora-translated]')),
        inTranslation: Boolean(parent.closest('[data-nexora-translation]')),
        text: node.nodeValue || '',
      });
      return skip ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  let n;
  while ((n = walker.nextNode())) out.push(n);
  return out;
}

function isInlineHost(el) {
  if (!el || !el.tagName) return false;
  try {
    const d = getComputedStyle(el).display;
    if (d) return d === 'inline' || d === 'inline-block' || d === 'inline-flex' || d === 'inline-grid';
  } catch { /* fall through to tag list */ }
  return INLINE_TAGS.has(el.tagName);
}

/**
 * Bilingual insertion point: never put a block-level translation inside an
 * inline element (links, buttons, nav labels) — that is what wrecked page
 * layouts. Climb past inline ancestors and insert after the outermost one;
 * if the text already lives in a block element, append inside it.
 */
export function translationHost(node) {
  const parent = node && node.parentElement;
  if (!parent) return null;
  let inlineTop = null;
  let host = parent;
  let hops = 0;
  while (host && isInlineHost(host) && host.parentElement && hops < 6) {
    inlineTop = host;
    host = host.parentElement;
    hops += 1;
  }
  if (inlineTop && host) return { container: host, after: inlineTop };
  return { container: parent, after: null };
}

/**
 * Where should a bilingual translation go?
 * Block insertion inside flex rows / tab bars / bylines is what wrecked
 * layouts on X: every label became its own row. Rule:
 *  - text directly in a block element -> block below it (paragraphs, posts)
 *  - text inside inline elements whose block container is flex/grid -> inline
 *  - short inline UI strings (nav, buttons, tabs) -> inline
 *  - long text inside inline elements in a plain block -> block after them
 */
export function chooseInsertMode({ hasInlineTop = false, containerDisplay = '', textLength = 0 } = {}) {
  if (!hasInlineTop) return 'block';
  const d = String(containerDisplay || '');
  if (d === 'flex' || d === 'inline-flex' || d === 'grid' || d === 'inline-grid') return 'inline';
  if (textLength <= 30) return 'inline';
  return 'block';
}

function containerDisplayOf(el) {
  try { return getComputedStyle(el).display || ''; } catch { return ''; }
}

export function applyTranslation(node, translated, mode) {
  const parent = node && node.parentElement;
  if (!parent) return false;
  if (mode === 'replace') {
    parent.setAttribute('data-nexora-translated', '');
    pageState.originals.push({ node, value: node.nodeValue });
    node.nodeValue = translated;
    return true;
  }
  const place = translationHost(node);
  if (!place || !place.container) return false;
  place.container.setAttribute('data-nexora-translated', '');
  const span = document.createElement('span');
  span.setAttribute('data-nexora-translation', '');
  const insertMode = chooseInsertMode({
    hasInlineTop: Boolean(place.after),
    containerDisplay: containerDisplayOf(place.container),
    textLength: (node.nodeValue || '').trim().length,
  });
  if (insertMode === 'inline' && place.after) {
    // Append inside the inline element itself: same line, muted, no box.
    span.style.cssText = 'color:#66625A;font-size:.9em;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
    span.textContent = ` ${translated}`;
    place.after.appendChild(span);
    return true;
  }
  span.style.cssText = 'display:block;color:#66625A;font-size:.92em;line-height:1.5;margin-top:2px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
  span.textContent = translated;
  if (place.after && place.after.parentElement === place.container) {
    place.container.insertBefore(span, place.after.nextSibling);
  } else {
    place.container.appendChild(span);
  }
  return true;
}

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

function sortVisibleFirst(nodes) {
  try {
    const vh = window.innerHeight || 0;
    const scored = nodes.map((node, i) => {
      let score = 2; // unknown / off-screen
      try {
        const el = node.parentElement;
        const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (r && r.bottom > -400 && r.top < vh + 800) score = 0; // in or near viewport
        else if (r) score = 1;
      } catch { /* keep default */ }
      return { node, i, score };
    });
    scored.sort((a, b) => (a.score - b.score) || (a.i - b.i));
    return scored.map((s) => s.node);
  } catch { return nodes; }
}

function buildChunks(nodes) {
  const chunks = [];
  let cur = [];
  let len = 0;
  for (const node of nodes) {
    const t = node.nodeValue || '';
    if (cur.length && (len + t.length > CHUNK_CHARS || cur.length >= CHUNK_NODES)) {
      chunks.push(cur); cur = []; len = 0;
    }
    cur.push(node); len += t.length;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

async function translateChunk(provider, chunk, opts) {
  const texts = chunk.map((n) => n.nodeValue || '');
  if (texts.length === 1) {
    const one = await translateText(provider, texts[0], opts);
    return [one];
  }
  const joined = texts.join(SPLIT_MARK);
  const out = await translateText(provider, joined, opts);
  const parts = String(out).split(/@@@NEXORA_SPLIT@@@/).map((s) => s.trim());
  if (parts.length === texts.length) return parts;
  // Separator was mangled by the model: fall back to per-node requests.
  const res = [];
  for (const t of texts) res.push(await translateText(provider, t, opts));
  return res;
}

export async function translatePage(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  const provider = getActiveProvider(settings);
  if (!provider || !provider.apiKey) {
    throw new Error('还没配翻译服务：先去设置页填接口地址、模型和 API Key。');
  }
  if (!doc) throw new Error('translatePage requires a browser document');
  if (pageState.active) restorePage(doc); // never stack translations
  const cfg = settings.translate || {};
  const mode = cfg.mode || 'bilingual';
  const opts = { sourceLang: cfg.sourceLang || 'auto', targetLang: cfg.targetLang || 'zh-CN' };
  const all = collectTextNodes(doc.body).filter((n) => {
    const t = (n.nodeValue || '').trim();
    return t.length >= 2 && hasLetters(t);
  });
  const total = all.length;
  const nodes = sortVisibleFirst(all).slice(0, MAX_NODES);
  const chunks = buildChunks(nodes);
  let done = 0;
  let idx = 0;
  async function worker() {
    while (idx < chunks.length) {
      const chunk = chunks[idx]; idx += 1;
      try {
        const parts = await translateChunk(provider, chunk, opts);
        chunk.forEach((node, i) => {
          const text = parts[i];
          if (typeof text === 'string' && text.trim()) {
            try { if (applyTranslation(node, text, mode)) done += 1; } catch { /* node churn */ }
          }
        });
      } catch (err) {
        console.warn('[Nexora] translate chunk failed, skipping', err);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length || 1) }, worker));
  if (done > 0) pageState.active = true;
  return { translated: done, total, capped: total > MAX_NODES };
}

export async function togglePage(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  if (pageState.active) {
    const r = restorePage(doc);
    return { toggled: 'off', ...r };
  }
  const r = await translatePage(settings, doc);
  return { toggled: 'on', ...r };
}

export function initTranslate(settings) {
  // Translation is user-triggered (popup / context menu / Alt+F), not automatic on load.
  return { translatePage: () => translatePage(settings), togglePage: () => togglePage(settings) };
}
