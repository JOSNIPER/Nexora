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
import { convertScript } from './zhconvert.js';
import { googleTranslateUnit } from './google.js';

/** Which engine runs: 'google' (keyless MT, the reliable default) or 'ai' (the user's LLM providers). */
export function effectiveEngine(settings) {
  const cfg = (settings && settings.translate) || {};
  if (cfg.engine === 'google' || cfg.engine === 'ai') return cfg.engine;
  return usableProviders(settings).length ? 'ai' : 'google';
}

const pieceCache = new Map(); // google engine: identical text pieces repeat across a page

export const SKIP_TAGS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);
const BLOCK_SELECTOR = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'blockquote', 'figcaption',
  '[data-testid="tweetText"]', '[data-testid="twitter-article-title"]',
].join(',');
const MAX_UNITS = 120;
const BATCH_CHARS = 2500;
const BATCH_UNITS = 10;
const LANG_NAMES = { 'zh-CN': 'Simplified Chinese', zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean' };

const pageState = { active: false, blocked: 0 };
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

const LANG_FAMILY = { 'zh-CN': 'zh', zh: 'zh', en: 'en', ja: 'ja', ko: 'ko' };

/** Which language family a unit is written in: 'zh' | 'ja' | 'ko' | 'en' | '' (unknown/too short). */
export function detectUnitLang(text, langAttr = '') {
  const lang = String(langAttr || '').toLowerCase();
  if (lang.startsWith('zh')) return 'zh';
  if (lang.startsWith('ja')) return 'ja';
  if (lang.startsWith('ko')) return 'ko';
  if (lang.startsWith('en')) return 'en';
  const s = scriptStats(text);
  if (s.kana >= 2 && s.kana >= s.han * 0.15) return 'ja';
  if (s.hangul >= 2 && s.han < 2) return 'ko';
  if (s.han >= 2 && s.han >= s.words) return 'zh';
  if (s.words >= 2) return 'en';
  if (s.han >= 2) return 'zh';
  return '';
}

/**
 * Per-unit direction decision (flip-for-x's two direction switches,
 * generalized): foreign units go to the target language when
 * directions.toTarget is on; units already in the target language go to
 * the secondary language (English, or Chinese when the target is
 * English) when directions.fromTarget is on. Returns { code, name } or
 * null when the unit should be left alone.
 */
export function unitTargetFor(text, langAttr, cfg = {}) {
  const targetCode = cfg.targetLang || 'zh-CN';
  const targetFam = LANG_FAMILY[targetCode] || 'zh';
  const lang = detectUnitLang(text, langAttr);
  if (!lang) return null;
  const dirs = cfg.directions || {};
  const secondaryCode = targetCode === 'en' ? 'zh-CN' : 'en';
  if (lang === targetFam) {
    return dirs.fromTarget ? { code: secondaryCode, name: LANG_NAMES[secondaryCode] || secondaryCode } : null;
  }
  return dirs.toTarget !== false ? { code: targetCode, name: LANG_NAMES[targetCode] || targetCode } : null;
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

/**
 * Screen-reader-only / invisible elements: display:none, visibility:
 * hidden, or the classic 1px clip pattern (X hides accessible label
 * duplicates this way). Their text mirrors visible content, so any
 * translation pipeline that reads textContent will sweep it in and
 * produce doubled, scrambled strings — it must never be collected,
 * extracted, or rendered.
 */
export function isVisuallyHidden(el) {
  try {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    if (cs.position === 'absolute'
      && (String(cs.clip || '').replace(/\s/g, '').includes('rect(1px,1px,1px,1px)')
        || String(cs.clipPath || '').replace(/\s/g, '').includes('inset(50%)'))) return true;
  } catch { /* ignore */ }
  return false;
}

function isExcluded(el) {
  if (!el || !el.tagName) return true;
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (isVisuallyHidden(el)) return true;
  if (el.closest('[data-nexora-tr], [data-nexora-inline], [data-nexora-repl], [contenteditable="true"], script, style, noscript')) return true;
  // Accessibility-only subtrees mirror the visible text for screen
  // readers; translating them duplicates content (and their clones can
  // lose the styling that keeps them invisible).
  if (el.closest('[aria-hidden="true"], [hidden]')) return true;
  const cls = typeof el.className === 'string' ? el.className : '';
  if (/\b(sr-only|visually-?hidden|a11y-hidden|screen-reader)\b/i.test(cls)) return true;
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
  // No nesting, ever: a unit inside a unit (or wrapping one) means the
  // same text gets translated and rendered twice — the scrambled,
  // doubled output users saw on X's sidebar cards. Smallest unit wins.
  const nested = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (seen.has(p)) return true;
    for (const s of seen) if (s !== el && el.contains(s)) return true;
    return false;
  };
  const push = (el, tier) => {
    if (seen.has(el) || isExcluded(el) || nested(el)) return;
    seen.add(el);
    units.push({ el, tier });
  };
  doc.querySelectorAll(BLOCK_SELECTOR).forEach((el) => {
    if (el.closest('a, button, [role="button"], [role="link"]')) return;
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
    // Interactive containers (X uses div[role=button] everywhere) get
    // the inline tier: their text is replaced, never cloned below.
    if (el.closest('a, button, [role="button"], [role="link"]')) { push(el, 'inline'); return; }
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
        if (c.getAttribute && c.getAttribute('aria-hidden') === 'true') continue; // screen-reader mirror text
        if (isVisuallyHidden(c)) continue; // display:none / 1px-clipped accessible duplicates
        if (c.tagName === 'A' || c.tagName === 'CODE') { s += `[[L${links.length}]]`; links.push(c); }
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

const SENTENCE_END = new Set(['.', '!', '?', '。', '！', '？', '…']);
const TRAILING_CLOSERS = /[\s」』"'“”‘’）)】》>]+$/u;

function finalPunctOf(s) {
  const t = String(s || '').replace(TRAILING_CLOSERS, '');
  const ch = t.slice(-1);
  return SENTENCE_END.has(ch) ? ch : '';
}

/**
 * Models routinely drop a unit's final punctuation in batch mode (the
 * source ends with a period, the translation just stops). Restore it
 * deterministically: when the source ends a sentence and the translation
 * doesn't, append the target language's matching mark.
 */
export function ensureFinalPunctuation(source, translated, targetLang = 'zh-CN') {
  const srcP = finalPunctOf(source);
  if (!srcP) return translated;
  if (finalPunctOf(translated)) return translated;
  const latinStyle = targetLang === 'en' || targetLang === 'ko';
  const map = latinStyle
    ? { '。': '.', '！': '!', '？': '?', '…': '...' }
    : { '.': '。', '!': '！', '?': '？', '…': '……' };
  return String(translated).replace(/\s+$/, '') + (map[srcP] || srcP);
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

/** Parse an rgb()/rgba() computed color into [r, g, b, a]. */
export function parseColor(str) {
  const m = String(str || '').match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(',').map((s) => parseFloat(s));
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
}

function relLuminance([r, g, b]) {
  const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio between two rgb()/rgba() colors (pure, tested). */
export function contrastRatio(fgStr, bgStr) {
  const fg = parseColor(fgStr); const bg = parseColor(bgStr);
  if (!fg || !bg) return 21;
  const l1 = relLuminance(fg); const l2 = relLuminance(bg);
  const hi = Math.max(l1, l2); const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Keep fg when it reads against bg; otherwise fall back to a near-black
 * or near-white that always does (pure, tested). This is the guarantee
 * that a translation can never blend into the page background.
 */
export function readableColor(fgStr, bgStr) {
  if (contrastRatio(fgStr, bgStr) >= 2.6) return fgStr;
  const bg = parseColor(bgStr);
  const darkBg = bg ? relLuminance(bg) < 0.35 : false;
  return darkBg ? 'rgb(233, 235, 238)' : 'rgb(17, 20, 24)';
}

/** First element at or under el that directly holds visible text. */
function textBearingEl(el) {
  if (!el) return null;
  const hasText = (n) => {
    for (const c of n.childNodes) if (c.nodeType === 3 && c.nodeValue.trim()) return true;
    return false;
  };
  if (hasText(el)) return el;
  for (const c of el.children) {
    const hit = textBearingEl(c);
    if (hit) return hit;
  }
  return el;
}

/** Nearest opaque background at or above el; page default otherwise. */
function effectiveBackground(el) {
  let n = el;
  while (n && n.nodeType === 1) {
    try {
      const bg = getComputedStyle(n).backgroundColor;
      const parsed = parseColor(bg);
      if (parsed && parsed[3] > 0) return bg;
    } catch { /* keep walking */ }
    n = n.parentElement;
  }
  return 'rgb(255, 255, 255)';
}

export function renderBlockUnit(unit, translated, mode) {
  const el = unit.el;
  processedEls.add(el);
  const out = document.createElement(el.tagName);
  out.setAttribute('data-nexora-tr', '');
  out.className = el.className || '';
  out.setAttribute('dir', 'auto');
  // The translation must read like body text. The glyph color lives on
  // the text-bearing descendant (on X the container's own color is the
  // light-theme ink, which vanished into the dark background), so sample
  // THAT color — then verify it against the effective background and
  // swap in a readable fallback when the pair would blend together.
  try {
    const fg = getComputedStyle(textBearingEl(el)).color;
    out.style.color = readableColor(fg, effectiveBackground(el));
  } catch { /* inherit */ }
  fillWithTokens(out, translated, unit.links);
  scrubTokens(out);
  // In a flex/grid row (X trend rows, card headers) the clone would
  // become a sibling item and squeeze the original; span the full row.
  try {
    const pd = el.parentElement ? getComputedStyle(el.parentElement).display : '';
    if (pd === 'flex' || pd === 'inline-flex') out.style.flex = '0 0 100%';
    else if (pd === 'grid' || pd === 'inline-grid') out.style.gridColumn = '1 / -1';
  } catch { /* ignore */ }
  el.after(out);
  if (mode === 'replace') {
    el.setAttribute('data-nexora-orig', '');
    el.style.display = 'none';
  }
  return out;
}

const inlineOriginals = new WeakMap(); // el -> innerHTML before an inline replacement

/**
 * Inline units (short strings in links/buttons/labels) REPLACE their
 * text, in both display modes. The old append-a-suffix rendering is
 * what produced "Show more 显示更多" — original and translation glued
 * together on one line. Element children (icons, badges) are kept:
 * only text nodes are rewritten, the translation lands in the first
 * one. The original innerHTML is snapshotted for restorePage.
 */
export function renderInlineUnit(unit, translated) {
  const el = unit.el;
  processedEls.add(el);
  if (!inlineOriginals.has(el)) inlineOriginals.set(el, el.innerHTML);
  const plain = stripTokenLiterals(String(translated).replace(/\[\[L\d+\]\]/g, (tok) => {
    const i = Number(tok.match(/\d+/)[0]);
    return unit.links[i] ? (unit.links[i].textContent || '') : '';
  }));
  const texts = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) texts.push(c);
      else if (c.nodeType === 1 && String(c.tagName).toLowerCase() !== 'svg') walk(c);
    }
  };
  walk(el);
  if (texts.length) {
    texts[0].nodeValue = plain;
    for (let i = 1; i < texts.length; i += 1) texts[i].nodeValue = '';
  } else {
    el.appendChild(document.createTextNode(plain));
  }
  el.setAttribute('data-nexora-repl', '');
  return el;
}

function hideBlockUnit(unit) {
  const el = unit.el;
  processedEls.add(el);
  el.setAttribute('data-nexora-blocked-orig', '');
  el.style.display = 'none';
  const ph = document.createElement('div');
  ph.setAttribute('data-nexora-blocked', '');
  ph.style.cssText = 'opacity:.55;font-size:.85em;padding:2px 0;cursor:pointer';
  ph.textContent = '已按你的设置隐藏一条谩骂内容，点这里显示';
  ph.addEventListener('click', () => {
    el.style.removeProperty('display');
    el.removeAttribute('data-nexora-blocked-orig');
    ph.remove();
  });
  el.after(ph);
  pageState.blocked += 1;
}

export function getTranslateStats() { return { blocked: pageState.blocked, active: pageState.active }; }

export function restorePage(doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) return { restored: 0 };
  let n = 0;
  doc.querySelectorAll('[data-nexora-tr], span[data-nexora-inline]').forEach((el) => { el.remove(); n += 1; });
  doc.querySelectorAll('[data-nexora-repl]').forEach((el) => {
    const orig = inlineOriginals.get(el);
    if (orig !== undefined) { el.innerHTML = orig; n += 1; }
    el.removeAttribute('data-nexora-repl');
  });
  doc.querySelectorAll('[data-nexora-orig]').forEach((el) => {
    el.style.removeProperty('display');
    el.removeAttribute('data-nexora-orig');
  });
  doc.querySelectorAll('[data-nexora-blocked]').forEach((el) => { el.remove(); n += 1; });
  doc.querySelectorAll('[data-nexora-blocked-orig]').forEach((el) => {
    el.style.removeProperty('display');
    el.removeAttribute('data-nexora-blocked-orig');
  });
  processedEls = new WeakSet();
  pageState.active = false;
  pageState.blocked = 0;
  return { restored: n };
}

// ---------- main flow ----------

export async function translatePage(settings, doc = (typeof document !== 'undefined' ? document : null), opts = {}) {
  const engine = effectiveEngine(settings);
  if (engine === 'ai' && !usableProviders(settings).length) {
    throw new Error('还没配 AI 翻译服务：先去设置页添加，或者在面板的「翻译服务」里切到 Google 免费引擎。');
  }
  if (!doc) throw new Error('translatePage requires a browser document');
  const incremental = Boolean(opts && opts.incremental);
  if (!incremental && pageState.active) restorePage(doc); // never stack translations
  const cfg = settings.translate || {};
  const mode = cfg.mode || 'bilingual';

  const rawUnits = collectUnits(doc);
  const work = [];
  for (const u of rawUnits) {
    if (incremental && processedEls.has(u.el)) continue; // already translated
    const extracted = extractUnit(u.el);
    const links = extracted.links;
    const text = dropStrayTokens(extracted.text, links.length);
    if (!text || text.length < 2) continue;
    const langAttr = (u.el.getAttribute('lang') || (u.el.closest('[lang]') || {}).lang || '');
    const tgt = unitTargetFor(text, langAttr, cfg);
    if (!tgt) continue;
    work.push({ ...u, text, links, langName: tgt.name, targetCode: tgt.code, key: `${tgt.name}\u0001${skeletonKey(text)}` });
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

  const blockOn = Boolean(cfg.blockAbusive) && engine === 'ai';
  function applyResult(u, r) {
    if (!r || !r.text) return;
    if (blockOn && r.abusive) {
      // Judged a personal attack: hide the original instead of showing
      // a translation (block units only; inline UI strings are left).
      if (u.tier === 'block') { try { hideBlockUnit(u); } catch { /* churn */ } }
      return;
    }
    let fixed = ensureFinalPunctuation(u.text, r.text, u.targetCode);
    if (String(u.targetCode).startsWith('zh')) fixed = convertScript(fixed, cfg.chineseScript || 'off');
    cache.set(u.key, fixed);
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    try {
      if (u.tier === 'inline') renderInlineUnit(u, fixed); else renderBlockUnit(u, fixed, mode);
      done += 1;
    } catch { /* element churn */ }
  }

  if (engine === 'google') {
    // Keyless MT: one request per text piece, three at a time. No
    // protocol to drift, so results land unit by unit.
    let gi = 0;
    async function gWorker() {
      while (gi < pending.length) {
        const u = pending[gi]; gi += 1;
        try {
          const text = await googleTranslateUnit(u.text, u.targetCode, undefined, pieceCache);
          applyResult(u, { text, abusive: false });
        } catch (e) { console.warn('[Nexora] google translate failed for a unit', e); }
      }
    }
    await Promise.all([gWorker(), gWorker(), gWorker()]);
  } else {
    // AI providers: batch pending units into @@-protocol requests.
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
      const results = await translateBatchWithFailover(settings, items.map((x) => ({ id: x.id, text: x.unit.text, langName: x.unit.langName })), undefined, { block: blockOn });
      for (const [id, r] of results) applyResult(byId.get(id), r);
    }
    let bi = 0;
    async function worker() {
      while (bi < batches.length) { const b = batches[bi]; bi += 1; await runBatch(b); }
    }
    await Promise.all([worker(), worker()]);
  }

  if (done > 0) pageState.active = true;
  return { translated: done, total, engine, blocked: pageState.blocked, capped: rawUnits.length > total && total >= MAX_UNITS };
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
