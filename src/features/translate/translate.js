// Page translation engine v2 (v0.1.7), architecture adapted from
// flip-for-x (MIT, alchaincyf/flip-for-x; see docs/LICENSE_AUDIT.md):
//  - translation works on BLOCK UNITS (paragraphs, posts, headings, list
//    items, leaf blocks), never on raw text nodes scattered through
//    inline elements — that was the root of the layout breakage;
//  - links / @mentions / #hashtags inside a unit travel as [[L<n>]]
//    tokens and are restored as real cloned links in the output;
//  - units are language-checked one by one (script statistics + lang
//    attribute), batched into @@-protocol requests, and cached by a
//    text skeleton so re-runs and re-renders are free;
//  - rendering clones the unit element: in replace mode the clone takes
//    over and the original is hidden; in bilingual mode the clone sits
//    right below the original. The page's own layout is never edited
//    from the inside, so nothing can be pushed out of place.
// Short strings inside links/buttons/navigation are the one exception:
// they get an inline muted suffix on the same line (tier 2).

import { usableProviders, translateBatchWithFailover } from './providers.js';

export const SKIP_TAGS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);
const BLOCK_SELECTOR = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'blockquote', 'figcaption',
  '[data-testid="tweetText"]', '[data-testid="twitter-article-title"]',
].join(',');
const MAX_UNITS = 120;
const BATCH_CHARS = 2500;
const BATCH_UNITS = 10;
const LANG_NAMES = { 'zh-CN': 'Simplified Chinese', zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean' };

const pageState = { active: false };
const cache = new Map();
let processedEls = new WeakSet(); // elements that already carry a translation

// ---------- pure helpers (unit-tested) ----------

export function shouldSkipNode({ tagName = '', isContentEditable = false, alreadyTranslated = false, inTranslation = false, text = '' } = {}) {
  if (alreadyTranslated || inTranslation || isContentEditable) return true;
  if (SKIP_TAGS.has(String(tagName).toUpperCase())) return true;
  if (!String(text).trim()) return true;
  return false;
}

export function detectLanguage(doc, fallback = 'auto') {
  try {
    const lang = (doc && doc.documentElement && doc.documentElement.lang) || '';
    if (lang) return lang;
  } catch { /* ignore */ }
  return fallback;
}

const HAN = /[\u3400-\u9fff\uf900-\ufaff]/g;
const KANA = /[\u3040-\u30ff]/g;
const HANGUL = /[\uac00-\ud7af]/g;
const WORD = /[A-Za-z]{2,}/g;
const count = (s, re) => (String(s).match(re) || []).length;

/** Script statistics for one unit of text. */
export function scriptStats(text) {
  const t = String(text || '').replace(/\[\[L\d+\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  return { han: count(t, HAN), kana: count(t, KANA), hangul: count(t, HANGUL), words: count(t, WORD) };
}

/**
 * Does this unit need translating into targetLang? Returns false for
 * units already in the target language and for Japanese/Korean units
 * when the target is Chinese (script overlap makes them look Chinese).
 */
export function needsTranslation(text, targetLang = 'zh-CN', langAttr = '') {
  const lang = String(langAttr || '').toLowerCase();
  const s = scriptStats(text);
  const letters = s.han + s.kana + s.hangul + s.words;
  if (letters < 2 && s.han < 2) return false;
  if (targetLang === 'en') {
    if (lang.startsWith('en')) return false;
    return s.han >= 2 || s.kana >= 2 || s.hangul >= 2;
  }
  // target: Chinese (default)
  if (lang.startsWith('zh')) return false;
  if (lang.startsWith('ja') || lang.startsWith('ko')) return false;
  if (s.kana >= 2 && s.kana >= s.han * 0.15) return false; // Japanese text
  if (s.hangul >= 2 && s.han < 2) return false; // Korean text
  if (s.han >= 2 && s.han >= s.words) return false; // already Chinese
  return s.words >= 2 || s.han >= 2;
}

/** Cache key: the text skeleton, insensitive to links/mentions/whitespace. */
export function skeletonKey(text) {
  return String(text || '')
    .replace(/\[\[L\d+\]\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[@#$][\w\u4e00-\u9fff]+/g, '')
    .replace(/[\s\u200b\ufe0f]+/g, '');
}

// ---------- DOM: unit extraction ----------

function isExcluded(el) {
  if (!el || !el.tagName) return true;
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (el.closest('[data-nexora-tr], [data-nexora-inline], [contenteditable="true"], script, style, noscript')) return true;
  return false;
}

function hasBlockChild(el) {
  for (const c of el.children) {
    try {
      const d = getComputedStyle(c).display;
      if (d === 'block' || d === 'flex' || d === 'grid' || d === 'list-item' || d === 'table' || d === 'table-row') return true;
    } catch { /* ignore */ }
  }
  return false;
}

/**
 * Collect translation units:
 *  tier 'block'  — block elements and leaf blocks (no block children)
 *  tier 'inline' — short leaf elements inside links/buttons/labels
 */
export function collectUnits(doc = document) {
  const units = [];
  const seen = new Set();
  const push = (el, tier) => {
    if (seen.has(el) || isExcluded(el)) return;
    seen.add(el);
    units.push({ el, tier });
  };
  doc.querySelectorAll(BLOCK_SELECTOR).forEach((el) => {
    if (el.closest('a, button')) return;
    if (el.querySelector(BLOCK_SELECTOR)) return; // outer element wins
    push(el, 'block');
  });
  // Leaf blocks: divs/spans holding only inline content (X trend rows,
  // cards, captions on sites without semantic paragraphs).
  doc.querySelectorAll('div, span').forEach((el) => {
    if (seen.has(el) || isExcluded(el)) return;
    if (el.closest(BLOCK_SELECTOR)) return;
    if (el.children.length && hasBlockChild(el)) return;
    const text = (el.textContent || '').trim();
    if (text.length < 2 || text.length > 500) return;
    // must own at least one direct text node (not just wrap other elements)
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) return;
    if (el.closest('a, button')) { push(el, 'inline'); return; }
    push(el, 'block');
  });
  return units;
}

/** Extract unit text with [[L<n>]] tokens for links (flip-for-x style). */
export function extractUnit(el) {
  const links = [];
  let s = '';
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) s += c.nodeValue;
      else if (c.nodeType === 1) {
        if (c.hasAttribute && (c.hasAttribute('data-nexora-tr') || c.hasAttribute('data-nexora-inline'))) continue;
        if (c.tagName === 'A') { s += `[[L${links.length}]]`; links.push(c); }
        else if (c.tagName === 'IMG') s += c.alt || '';
        else if (c.tagName === 'BR') s += '\n';
        else walk(c);
      }
    }
  };
  walk(el);
  return { text: s.replace(/\s+\n/g, '\n').trim(), links };
}

// ---------- rendering ----------

function fillWithTokens(container, translated, links) {
  container.textContent = '';
  const used = new Set();
  for (const part of String(translated).split(/(\[\[L\d+\]\])/)) {
    const m = part.match(/^\[\[L(\d+)\]$/);
    if (m) {
      const i = Number(m[1]);
      if (links[i] && !used.has(i)) {
        used.add(i);
        container.appendChild(links[i].cloneNode(true));
      } else if (links[i]) {
        container.appendChild(document.createTextNode(links[i].textContent || ''));
      }
    } else if (part) {
      container.appendChild(document.createTextNode(part));
    }
  }
  links.forEach((a, i) => { if (!used.has(i)) container.append(' ', a.cloneNode(true)); });
}

/** Remove any literal [[L<n>]] tokens from a string (pure, unit-tested). */
export function stripTokenLiterals(text) {
  return String(text || '').replace(/\[\[L\d+\]\]/g, '');
}

/** Drop tokens that point past the unit's real links (model-invented or stale). */
export function dropStrayTokens(text, linkCount) {
  return String(text || '').replace(/\[\[L(\d+)\]\]/g, (m, i) => (Number(i) < linkCount ? m : ''));
}

function scrubTokens(root) {
  // Belt and braces: whatever path a translation took to the DOM, a raw
  // [[L<n>]] token must never be what the reader sees.
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      if (n.nodeValue && n.nodeValue.includes('[[L')) n.nodeValue = stripTokenLiterals(n.nodeValue);
    }
  } catch { /* isolated */ }
}

function renderBlockUnit(unit, translated, mode) {
  const el = unit.el;
  processedEls.add(el);
  const out = document.createElement(el.tagName);
  out.setAttribute('data-nexora-tr', '');
  out.className = el.className || '';
  out.setAttribute('dir', 'auto');
  if (mode === 'bilingual') {
    // The translation must read like body text: same color as the
    // original element's own text, so it works on dark and light pages
    // alike (a fixed gray disappeared into dark backgrounds).
    try { out.style.color = getComputedStyle(el).color; } catch { /* inherit */ }
  }
  fillWithTokens(out, translated, unit.links);
  scrubTokens(out);
  el.after(out);
  if (mode === 'replace') {
    el.setAttribute('data-nexora-orig', '');
    el.style.display = 'none';
  }
  return out;
}

function renderInlineUnit(unit, translated) {
  processedEls.add(unit.el);
  const span = document.createElement('span');
  span.setAttribute('data-nexora-inline', '');
  span.style.cssText = 'color:inherit;font-size:.9em';
  const plain = stripTokenLiterals(String(translated).replace(/\[\[L\d+\]\]/g, (tok) => {
    const i = Number(tok.match(/\d+/)[0]);
    return unit.links[i] ? (unit.links[i].textContent || '') : '';
  }));
  span.textContent = ` ${plain}`;
  unit.el.appendChild(span);
  return span;
}

export function restorePage(doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) return { restored: 0 };
  let n = 0;
  doc.querySelectorAll('[data-nexora-tr], [data-nexora-inline]').forEach((el) => { el.remove(); n += 1; });
  doc.querySelectorAll('[data-nexora-orig]').forEach((el) => {
    el.style.removeProperty('display');
    el.removeAttribute('data-nexora-orig');
  });
  processedEls = new WeakSet();
  pageState.active = false;
  return { restored: n };
}

// ---------- main flow ----------

export async function translatePage(settings, doc = (typeof document !== 'undefined' ? document : null), opts = {}) {
  if (!usableProviders(settings).length) {
    throw new Error('还没配翻译服务：先去设置页填接口地址、模型和 API Key。');
  }
  if (!doc) throw new Error('translatePage requires a browser document');
  const incremental = Boolean(opts && opts.incremental);
  if (!incremental && pageState.active) restorePage(doc); // never stack translations
  const cfg = settings.translate || {};
  const mode = cfg.mode || 'bilingual';
  const targetLang = cfg.targetLang || 'zh-CN';
  const langName = LANG_NAMES[targetLang] || targetLang;

  const rawUnits = collectUnits(doc);
  const work = [];
  for (const u of rawUnits) {
    if (incremental && processedEls.has(u.el)) continue; // already translated
    const extracted = extractUnit(u.el);
    const links = extracted.links;
    const text = dropStrayTokens(extracted.text, links.length);
    if (!text || text.length < 2) continue;
    const langAttr = (u.el.getAttribute('lang') || (u.el.closest('[lang]') || {}).lang || '');
    if (!needsTranslation(text, targetLang, langAttr)) continue;
    work.push({ ...u, text, links, key: `${targetLang}\u0001${skeletonKey(text)}` });
    if (work.length >= MAX_UNITS) break;
  }
  const total = work.length;
  let done = 0;

  const pending = [];
  for (const u of work) {
    const hit = cache.get(u.key);
    if (hit) {
      try {
        if (u.tier === 'inline') renderInlineUnit(u, hit); else renderBlockUnit(u, hit, mode);
        done += 1;
      } catch { /* element churn */ }
    } else pending.push(u);
  }

  // Batch pending units into @@-protocol requests.
  const batches = [];
  let cur = [];
  let len = 0;
  for (const u of pending) {
    if (cur.length && (len + u.text.length > BATCH_CHARS || cur.length >= BATCH_UNITS)) { batches.push(cur); cur = []; len = 0; }
    cur.push(u); len += u.text.length;
  }
  if (cur.length) batches.push(cur);

  let seq = 0;
  async function runBatch(batch) {
    const items = batch.map((u) => ({ id: seq++, unit: u }));
    const byId = new Map(items.map((x) => [x.id, x.unit]));
    const results = await translateBatchWithFailover(settings, items.map((x) => ({ id: x.id, text: x.unit.text, langName })));
    for (const [id, translated] of results) {
      const u = byId.get(id);
      if (!u || !translated) continue;
      cache.set(u.key, translated);
      if (cache.size > 2000) cache.delete(cache.keys().next().value);
      try {
        if (u.tier === 'inline') renderInlineUnit(u, translated); else renderBlockUnit(u, translated, mode);
        done += 1;
      } catch { /* element churn */ }
    }
  }
  let bi = 0;
  async function worker() {
    while (bi < batches.length) { const b = batches[bi]; bi += 1; await runBatch(b); }
  }
  await Promise.all([worker(), worker()]);

  if (done > 0) pageState.active = true;
  return { translated: done, total, capped: rawUnits.length > total && total >= MAX_UNITS };
}

export async function togglePage(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  if (pageState.active) {
    const r = restorePage(doc);
    return { toggled: 'off', ...r };
  }
  const r = await translatePage(settings, doc);
  return { toggled: 'on', ...r };
}

// ---------- per-site auto mode ----------
// Once the user turns translation on for a site, it stays on for that
// hostname (settings.translate.autoSites): the first pass translates
// what's on screen, and a MutationObserver feeds every later change —
// infinite-scroll loads, SPA route swaps, lazy comments — through the
// incremental path, which only touches elements not yet translated.

const autoState = { on: false, observer: null, timer: null, running: false };

export function isAutoActive() { return autoState.on; }

function scheduleAutoPass(settings, doc) {
  if (!autoState.on || autoState.running || autoState.timer) return;
  autoState.timer = setTimeout(async () => {
    autoState.timer = null;
    if (!autoState.on || autoState.running) return;
    autoState.running = true;
    try { await translatePage(settings, doc, { incremental: true }); }
    catch (e) { console.warn('[Nexora] auto translate pass failed', e); }
    autoState.running = false;
    // Mutations that arrived while this pass ran get one follow-up pass.
    scheduleAutoPass(settings, doc);
  }, 800);
}

export async function startAutoTranslate(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) throw new Error('startAutoTranslate requires a browser document');
  if (autoState.on) return { translated: 0, total: 0, alreadyOn: true };
  const first = await translatePage(settings, doc, { incremental: true });
  autoState.on = true;
  try {
    autoState.observer = new MutationObserver(() => scheduleAutoPass(settings, doc));
    autoState.observer.observe(doc.documentElement, { childList: true, subtree: true });
  } catch (e) { console.warn('[Nexora] auto translate observer failed', e); }
  return first;
}

export function stopAutoTranslate(doc = (typeof document !== 'undefined' ? document : null)) {
  autoState.on = false;
  if (autoState.observer) { try { autoState.observer.disconnect(); } catch { /* ignore */ } autoState.observer = null; }
  if (autoState.timer) { clearTimeout(autoState.timer); autoState.timer = null; }
  return restorePage(doc);
}

export function initTranslate(settings) {
  // Translation is user-triggered (popup / context menu / Alt+F), not automatic on load.
  return { translatePage: () => translatePage(settings), togglePage: () => togglePage(settings) };
}
