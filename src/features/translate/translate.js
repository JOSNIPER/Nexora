// 网页翻译引擎。架构改编自 flip-for-x（MIT，alchaincyf/flip-for-x；见 docs/LICENSE_AUDIT.md）：
//  - 以块级单元（段落/帖子/标题/列表项/叶子块）为翻译单位，不碰散落的行内文本节点；
//  - 链接/@提及/#话题以 [[L<n>]] 令牌往返，渲染时还原为真实克隆链接；
//  - 单元逐个做语言判定，@@ 协议批量请求，按文本骨架缓存；
//  - 渲染克隆原元素：译文克隆接管原文的位置、原文隐藏（覆盖式，唯一的
//    显示方式）；页面自身布局从不被从内部修改。
// 链接/按钮/导航里的短串是唯一例外（行内单元）：原地替换文本，绝不追加。

import { usableProviders, translateBatchWithFailover, languageName } from './providers.js';
import { convertScript } from './zhconvert.js';
import { googleTranslateUnit } from './google.js';

/** 'google'（免费无 Key，默认）| 'ai'（用户配的供应商链）。 */
export function effectiveEngine(settings) {
  const cfg = (settings && settings.translate) || {};
  if (cfg.engine === 'google' || cfg.engine === 'ai') return cfg.engine;
  return usableProviders(settings).length ? 'ai' : 'google';
}

export const SKIP_TAGS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);
const BLOCK_SELECTOR = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'blockquote', 'figcaption',
  '[data-testid="tweetText"]', '[data-testid="twitter-article-title"]',
].join(',');
const MAX_UNITS = 120;
const BATCH_CHARS = 2500;
const BATCH_UNITS = 10;

const pageState = { active: false, blocked: 0 };
const cache = new Map(); // 骨架键 -> 译文
const pieceCache = new Map(); // Google 引擎：同页重复的文本片段
let processedEls = new WeakSet();
let processedText = new WeakMap(); // el -> 已译原文的骨架键（内容变化检测）

// ---------- 语言判定（纯函数） ----------

const HAN = /[\u3400-\u9fff\uf900-\ufaff]/g;
const KANA = /[\u3040-\u30ff]/g;
const HANGUL = /[\uac00-\ud7af]/g;
const WORD = /[A-Za-z]{2,}/g;
const count = (s, re) => (String(s).match(re) || []).length;

export function scriptStats(text) {
  const t = String(text || '').replace(/\[\[L\d+\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  return { han: count(t, HAN), kana: count(t, KANA), hangul: count(t, HANGUL), words: count(t, WORD) };
}

const LANG_FAMILY = { 'zh-CN': 'zh', zh: 'zh', en: 'en', ja: 'ja', ko: 'ko' };

/** 单元的语言族：'zh' | 'ja' | 'ko' | 'en' | ''（太短/未知）。
 * 文本自身的字形证据优先：lang 属性（含从 <html> 继承的界面语言）只在
 * 证据不足时当裁判。旧实现让属性直接定性——Reddit 界面语言是中文时
 * <html lang="zh-CN">，英文帖子全被判成「已是中文」而跳过，整站翻不了。 */
export function detectUnitLang(text, langAttr = '') {
  const s = scriptStats(text);
  if (s.kana >= 2 && s.kana >= s.han * 0.15) return 'ja';
  if (s.hangul >= 2 && s.han < 2) return 'ko';
  const lang = String(langAttr || '').toLowerCase();
  if (s.han >= 2 && s.han >= s.words) {
    // 汉字主导：纯汉字串在中文与日文间无法靠字形区分，听 lang 属性的。
    return lang.startsWith('ja') ? 'ja' : 'zh';
  }
  // 拉丁词主导且汉字不成规模：就是西文，属性无权翻案。
  if (s.words >= 2 && s.words > s.han * 2) return 'en';
  // 证据不足（极短或混合）：lang 属性当裁判。
  if (lang.startsWith('zh')) return 'zh';
  if (lang.startsWith('ja')) return 'ja';
  if (lang.startsWith('ko')) return 'ko';
  if (lang.startsWith('en')) return 'en';
  if (s.han >= 2) return 'zh';
  if (s.words >= 2) return 'en';
  return '';
}

/**
 * 逐单元方向判定（flip-for-x 的双向开关）：外文单元在 toTarget 开时翻成
 * 目标语言；已是目标语言的单元在 fromTarget 开时翻成第二语言（英文，
 * 目标是英文时则为中文）。返回 { code, name }，不翻则 null。
 */
export function unitTargetFor(text, langAttr, cfg = {}) {
  const targetCode = cfg.targetLang || 'zh-CN';
  const targetFam = LANG_FAMILY[targetCode] || 'zh';
  const lang = detectUnitLang(text, langAttr);
  if (!lang) return null;
  const dirs = cfg.directions || {};
  const secondaryCode = targetCode === 'en' ? 'zh-CN' : 'en';
  if (lang === targetFam) {
    return dirs.fromTarget ? { code: secondaryCode, name: languageName(secondaryCode) } : null;
  }
  return dirs.toTarget !== false ? { code: targetCode, name: languageName(targetCode) } : null;
}

/** 缓存键：文本骨架，对链接/提及/空白不敏感。 */
export function skeletonKey(text) {
  return String(text || '')
    .replace(/\[\[L\d+\]\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[@#$][\w\u4e00-\u9fff]+/g, '')
    .replace(/[\s\u200b\ufe0f]+/g, '');
}

// ---------- 译文后处理（纯函数） ----------

const SENTENCE_END = new Set(['.', '!', '?', '。', '！', '？', '…']);
const TRAILING_CLOSERS = /[\s」』"'“”‘’）)】》>]+$/u;

function finalPunctOf(s) {
  const ch = String(s || '').replace(TRAILING_CLOSERS, '').slice(-1);
  return SENTENCE_END.has(ch) ? ch : '';
}

/**
 * 模型批量模式下常丢单元的句末标点（原文有句号、译文戛然而止）。
 * 确定性补回：原文以句子收尾而译文没有时，补目标语言的对应标点。
 */
export function ensureFinalPunctuation(source, translated, targetLang = 'zh-CN') {
  const srcP = finalPunctOf(source);
  if (!srcP || finalPunctOf(translated)) return translated;
  const latinStyle = targetLang === 'en' || targetLang === 'ko';
  const map = latinStyle
    ? { '。': '.', '！': '!', '？': '?', '…': '...' }
    : { '.': '。', '!': '！', '?': '？', '…': '……' };
  return String(translated).replace(/\s+$/, '') + (map[srcP] || srcP);
}

export function stripTokenLiterals(text) {
  return String(text || '').replace(/\[\[L\d+\]\]/g, '');
}

/** 丢弃指向不存在的链接的令牌（模型臆造或过期）。 */
export function dropStrayTokens(text, linkCount) {
  return String(text || '').replace(/\[\[L(\d+)\]\]/g, (m, i) => (Number(i) < linkCount ? m : ''));
}

// ---------- 译文颜色（纯函数 + DOM 采样） ----------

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

export function contrastRatio(fgStr, bgStr) {
  const fg = parseColor(fgStr); const bg = parseColor(bgStr);
  if (!fg || !bg) return 21;
  const l1 = relLuminance(fg); const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** fg 对 bg 可读就保留，否则换成必可读的近黑/近白——译文永不融进背景。 */
export function readableColor(fgStr, bgStr) {
  if (contrastRatio(fgStr, bgStr) >= 2.6) return fgStr;
  const bg = parseColor(bgStr);
  return bg && relLuminance(bg) < 0.35 ? 'rgb(233, 235, 238)' : 'rgb(17, 20, 24)';
}

/** el 内第一个直接持有可见文本的元素。 */
function textBearingEl(el) {
  if (!el) return null;
  for (const c of el.childNodes) if (c.nodeType === 3 && c.nodeValue.trim()) return el;
  for (const c of el.children) {
    const hit = textBearingEl(c);
    if (hit) return hit;
  }
  return el;
}

/** el 处或向上最近的不透明背景；都没有则页面默认白。 */
function effectiveBackground(el) {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    try {
      const bg = getComputedStyle(n).backgroundColor;
      const parsed = parseColor(bg);
      if (parsed && parsed[3] > 0) return bg;
    } catch { /* 继续向上 */ }
  }
  return 'rgb(255, 255, 255)';
}

// ---------- 单元收集 ----------

/**
 * 屏幕阅读器专用/不可见元素（display:none、visibility:hidden、经典 1px
 * clip 模式——X 用它藏无障碍标签副本）：文本与可见内容镜像，进翻译管线
 * 必然产生重复乱码，绝不收集、抽取或渲染。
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
  // 被我们自己隐藏的原文（覆盖克隆/谩骂隐藏）不算不可见：增量遍要能
  // 重新收集它、比对内容指纹，内容变了（帖子展开）才重翻。
  if (isVisuallyHidden(el) && !el.hasAttribute('data-nexora-orig') && !el.hasAttribute('data-nexora-blocked-orig')) return true;
  if (el.closest('[data-nexora-tr], [data-nexora-inline], [data-nexora-repl], [data-nexora-loading], [contenteditable="true"], script, style, noscript')) return true;
  // 无障碍专用子树镜像可见文本，翻译它们只会重复内容。
  if (el.closest('[aria-hidden="true"], [hidden]')) return true;
  const cls = typeof el.className === 'string' ? el.className : '';
  return /\b(sr-only|visually-?hidden|a11y-hidden|screen-reader)\b/i.test(cls);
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

/** document + 每个 open shadow root（递归）。Reddit 等 Web Components
 * 站点的正文住在 shadow 树里，只查 document 永远翻不到（用户实报）；
 * closed shadowRoot 为 null，是平台硬限制，沉浸式翻译同样不支持。 */
export function allRoots(doc = document) {
  const roots = [doc];
  const walk = (root) => {
    root.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
    });
  };
  walk(doc);
  return roots;
}

/**
 * 收集单元：tier 'block' 块元素与叶子块；tier 'inline' 链接/按钮/标签内的短串。
 * 单元绝不嵌套——嵌套意味着同一文本被翻两遍、渲染两遍（X 侧边栏乱码的根源），最小单元胜出。
 */
export function collectUnits(doc = document) {
  const units = [];
  const seen = new Set();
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
  for (const root of allRoots(doc)) {
  root.querySelectorAll(BLOCK_SELECTOR).forEach((el) => {
    if (el.closest('a, button, [role="button"], [role="link"]')) return;
    if (el.querySelector(BLOCK_SELECTOR)) return; // 外层胜出
    push(el, 'block');
  });
  // 叶子块：只有行内内容的 div/span（X 趋势行、卡片、无语义段落的站点）。
  root.querySelectorAll('div, span').forEach((el) => {
    if (seen.has(el) || isExcluded(el)) return;
    if (el.closest(BLOCK_SELECTOR)) return;
    if (el.children.length && hasBlockChild(el)) return;
    const text = (el.textContent || '').trim();
    if (text.length < 2 || text.length > 500) return;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) return;
    // 交互容器（X 到处用 div[role=button]）走行内层：替换文本，绝不克隆到下方。
    if (el.closest('a, button, [role="button"], [role="link"]')) { push(el, 'inline'); return; }
    // 短小的行内盒（徽章、标签、计数丸）：克隆顶替会把丸撑大、看着
    // 像粘连；按行内层就地替换，和按钮标签一致。长文本不走这条。
    if (text.length <= 40) {
      try {
        const d = getComputedStyle(el).display;
        if (d === 'inline' || d === 'inline-block' || d === 'inline-flex') { push(el, 'inline'); return; }
      } catch { /* ignore */ }
    }
    push(el, 'block');
  });
  }
  return units;
}

/** 抽取单元文本，链接与行内 code 以 [[L<n>]] 令牌表示。 */
export function extractUnit(el) {
  const links = [];
  let s = '';
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) s += c.nodeValue;
      else if (c.nodeType === 1) {
        if (c.hasAttribute && (c.hasAttribute('data-nexora-tr') || c.hasAttribute('data-nexora-inline'))) continue;
        if (c.getAttribute && c.getAttribute('aria-hidden') === 'true') continue;
        if (isVisuallyHidden(c)) continue;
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

// ---------- 渲染 ----------

function fillWithTokens(container, translated, links) {
  container.textContent = '';
  const used = new Set();
  for (const part of String(translated).split(/(\[\[L\d+\]\])/)) {
    const m = part.match(/^\[\[L(\d+)\]$/);
    if (m) {
      const i = Number(m[1]);
      if (links[i] && !used.has(i)) { used.add(i); container.appendChild(links[i].cloneNode(true)); }
      else if (links[i]) container.appendChild(document.createTextNode(links[i].textContent || ''));
    } else if (part) container.appendChild(document.createTextNode(part));
  }
  links.forEach((a, i) => { if (!used.has(i)) container.append(' ', a.cloneNode(true)); });
}

// ---------- 翻译状态提示：加载圈 + 译文标识 ----------
// 等待中的单元在译文将出现的位置末尾挂一个小加载圈，译文落地后换成
// 浅色「译」标识。两者都自带样式（加载圈用 SVG 自带旋转动画），不往页面
// 注入样式表：shadow 树不吃 document 的样式表，注入的 <style> 还会破坏
// 「还原后与原页面逐字节一致」的保证。
const SVGNS = 'http://www.w3.org/2000/svg';

function makeSpinner() {
  const wrap = document.createElement('span');
  wrap.setAttribute('data-nexora-loading', '');
  wrap.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('style', 'display:inline-block;margin-left:6px;vertical-align:-1px');
  const g = document.createElementNS(SVGNS, 'g');
  const track = document.createElementNS(SVGNS, 'circle');
  track.setAttribute('cx', '12'); track.setAttribute('cy', '12'); track.setAttribute('r', '9');
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke', 'rgba(127,127,127,.25)');
  track.setAttribute('stroke-width', '3');
  const arc = document.createElementNS(SVGNS, 'path');
  arc.setAttribute('d', 'M21 12a9 9 0 0 0-9-9');
  arc.setAttribute('fill', 'none');
  arc.setAttribute('stroke', 'rgba(127,127,127,.85)');
  arc.setAttribute('stroke-width', '3');
  arc.setAttribute('stroke-linecap', 'round');
  const anim = document.createElementNS(SVGNS, 'animateTransform');
  anim.setAttribute('attributeName', 'transform');
  anim.setAttribute('type', 'rotate');
  anim.setAttribute('from', '0 12 12');
  anim.setAttribute('to', '360 12 12');
  anim.setAttribute('dur', '0.7s');
  anim.setAttribute('repeatCount', 'indefinite');
  g.append(track, arc, anim);
  svg.appendChild(g);
  wrap.appendChild(svg);
  return wrap;
}

export function showLoading(unit) {
  const el = unit.el;
  try {
    if (unit._loading) return;
    const sp = makeSpinner();
    el.appendChild(sp);
    unit._loading = sp;
  } catch { /* ignore */ }
}

export function hideLoading(unit) {
  try { if (unit._loading) unit._loading.remove(); } catch { /* ignore */ }
  unit._loading = null;
}

function makeBadge() {
  const b = document.createElement('span');
  b.className = 'nexora-badge';
  b.setAttribute('data-nexora-badge', '');
  b.setAttribute('aria-hidden', 'true');
  b.setAttribute('style', 'display:inline-block;margin-left:6px;padding:0 4px;border-radius:4px;background:rgba(127,127,127,.13);color:rgba(127,127,127,.95);font-size:10px;line-height:1.5;font-style:normal;font-weight:400;vertical-align:baseline;user-select:none;white-space:nowrap');
  b.textContent = '译';
  return b;
}

function scrubTokens(root) {
  // 兜底：无论译文走哪条路进 DOM，裸 [[L<n>]] 令牌绝不能被读者看到。
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      if (n.nodeValue && n.nodeValue.includes('[[L')) n.nodeValue = stripTokenLiterals(n.nodeValue);
    }
  } catch { /* isolated */ }
}

export function renderBlockUnit(unit, translated) {
  const el = unit.el;
  processedEls.add(el);
  if (typeof unit.text === 'string') processedText.set(el, skeletonKey(unit.text));
  // 覆盖：克隆顶替原文的位置、原文隐藏，布局里始终只有一个元素。
  const out = document.createElement(el.tagName);
  out.setAttribute('data-nexora-tr', '');
  out.className = el.className || '';
  // 被 slot 分发的元素（如 Reddit 正文容器）：克隆不带 slot 就不会被
  // 投影显示，译文等于没出现——这是「翻了但看不见」的一类根源。
  const slotName = el.getAttribute && el.getAttribute('slot');
  if (slotName) out.setAttribute('slot', slotName);
  out.setAttribute('dir', 'auto');
  try {
    out.style.color = readableColor(getComputedStyle(textBearingEl(el)).color, effectiveBackground(el));
  } catch { /* inherit */ }
  fillWithTokens(out, translated, unit.links);
  scrubTokens(out);
  out.appendChild(makeBadge());
  el.after(out);
  el.setAttribute('data-nexora-orig', '');
  hideEl(el);
  return out;
}

const inlineOriginals = new WeakMap(); // el -> 替换前的 innerHTML（供还原）

// 隐藏原文前记下它本来的 inline display，还原时精确恢复；
// 本来没有的就整段摘掉 style 属性，不留 style="" 残迹。
const origDisplay = new WeakMap();
function hideEl(el) { if (!origDisplay.has(el)) origDisplay.set(el, el.style.display); el.style.display = 'none'; }
function unhideEl(el) {
  const prev = origDisplay.get(el);
  if (prev) el.style.display = prev; else el.style.removeProperty('display');
  if (el.style.length === 0) el.removeAttribute('style');
  origDisplay.delete(el);
}

/**
 * 行内单元在两种模式下都替换文本。旧版追加后缀产生过「Show more 显示更多」
 * 这种原文译文粘连。子元素（图标/徽标）保留：只改文本节点，译文落在第一个。
 */
export function renderInlineUnit(unit, translated) {
  const el = unit.el;
  processedEls.add(el);
  if (typeof unit.text === 'string') processedText.set(el, skeletonKey(unit.text));
  if (!inlineOriginals.has(el)) inlineOriginals.set(el, el.innerHTML);
  const plain = stripTokenLiterals(String(translated).replace(/\[\[L\d+\]\]/g, (tok) => {
    const link = unit.links[Number(tok.match(/\d+/)[0])];
    return link ? (link.textContent || '') : '';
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
  } else el.appendChild(document.createTextNode(plain));
  el.setAttribute('data-nexora-repl', '');
  return el;
}

function hideBlockUnit(unit) {
  const el = unit.el;
  processedEls.add(el);
  if (typeof unit.text === 'string') processedText.set(el, skeletonKey(unit.text));
  el.setAttribute('data-nexora-blocked-orig', '');
  hideEl(el);
  const ph = document.createElement('div');
  ph.setAttribute('data-nexora-blocked', '');
  ph.style.cssText = 'opacity:.55;font-size:.85em;padding:2px 0;cursor:pointer';
  ph.textContent = '已按你的设置隐藏一条谩骂内容，点这里显示';
  ph.addEventListener('click', () => {
    unhideEl(el);
    el.removeAttribute('data-nexora-blocked-orig');
    ph.remove();
  });
  el.after(ph);
  pageState.blocked += 1;
}

export function getTranslateStats() { return { blocked: pageState.blocked, active: pageState.active }; }

/** 摘掉单个元素的译文（内容变化重翻时用）：覆盖克隆、行内替换各还原一遍。 */
function restoreUnitEl(el) {
  try {
    const nx = el.nextElementSibling;
    if (nx && nx.hasAttribute && nx.hasAttribute('data-nexora-tr')) nx.remove();
    if (el.hasAttribute('data-nexora-orig')) { unhideEl(el); el.removeAttribute('data-nexora-orig'); }
    if (el.hasAttribute('data-nexora-repl')) {
      const orig = inlineOriginals.get(el);
      if (orig !== undefined) el.innerHTML = orig;
      el.removeAttribute('data-nexora-repl');
    }
  } catch { /* ignore */ }
}

export function restorePage(doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) return { restored: 0 };
  let n = 0;
  for (const root of allRoots(doc)) {
    root.querySelectorAll('[data-nexora-tr]').forEach((el) => { el.remove(); n += 1; });
    root.querySelectorAll('[data-nexora-repl]').forEach((el) => {
      const orig = inlineOriginals.get(el);
      if (orig !== undefined) { el.innerHTML = orig; n += 1; }
      el.removeAttribute('data-nexora-repl');
    });
    root.querySelectorAll('[data-nexora-orig], [data-nexora-blocked-orig]').forEach((el) => {
      unhideEl(el);
      el.removeAttribute('data-nexora-orig');
      el.removeAttribute('data-nexora-blocked-orig');
    });
    root.querySelectorAll('[data-nexora-blocked]').forEach((el) => { el.remove(); n += 1; });
    root.querySelectorAll('[data-nexora-loading]').forEach((el) => { el.remove(); });
  }
  processedEls = new WeakSet();
  processedText = new WeakMap();
  pageState.active = false;
  pageState.blocked = 0;
  return { restored: n };
}

// ---------- 主流程 ----------

// 翻译运行串行化：本站自动翻译的首遍与手动开关、观察器的增量遍可能
// 在同一页上重叠发起；并发的两遍会在彼此渲染前收集到同一批单元，
// 各自渲染一份，译文成双。排队执行，后到的一遍只补没翻过的元素。
let runChain = Promise.resolve();
export function translatePage(settings, doc = (typeof document !== 'undefined' ? document : null), opts = {}) {
  const run = runChain.then(() => translatePageInner(settings, doc, opts));
  runChain = run.catch(() => {});
  return run;
}

async function translatePageInner(settings, doc = (typeof document !== 'undefined' ? document : null), opts = {}) {
  const engine = effectiveEngine(settings);
  if (engine === 'ai' && !usableProviders(settings).length) {
    throw new Error('还没配 AI 翻译服务：先去设置页添加，或者在面板的「翻译服务」里切到 Google 免费引擎。');
  }
  if (!doc) throw new Error('translatePage requires a browser document');
  const incremental = Boolean(opts && opts.incremental);
  if (!incremental && pageState.active) restorePage(doc); // 绝不叠加翻译
  const cfg = settings.translate || {};

  const rawUnits = collectUnits(doc);
  const work = [];
  for (const u of rawUnits) {
    const { text: rawText, links } = extractUnit(u.el);
    const text = dropStrayTokens(rawText, links.length);
    if (incremental && processedEls.has(u.el)) {
      // 行内单元的内容就是译文自身，不做变化检测。
      if (u.tier === 'inline') continue;
      // 块单元内容变了（帖子展开、就地编辑）：摘掉旧译文，按新内容重翻。
      if (!text || processedText.get(u.el) === skeletonKey(text)) continue;
      restoreUnitEl(u.el);
      processedEls.delete(u.el);
    }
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
        if (u.tier === 'inline') renderInlineUnit(u, hit); else renderBlockUnit(u, hit);
        done += 1;
      } catch { /* element churn */ }
    } else pending.push(u);
  }

  for (const u of pending) showLoading(u);

  const blockOn = Boolean(cfg.blockAbusive) && engine === 'ai';
  function applyResult(u, r) {
    hideLoading(u);
    if (!r || !r.text) return;
    if (blockOn && r.abusive) {
      // 判为人身攻击：隐藏原文而非展示译文（仅块单元；行内 UI 串不动）。
      if (u.tier === 'block') { try { hideBlockUnit(u); } catch { /* churn */ } }
      return;
    }
    let fixed = ensureFinalPunctuation(u.text, r.text, u.targetCode);
    if (String(u.targetCode).startsWith('zh')) fixed = convertScript(fixed, cfg.chineseScript || 'off');
    cache.set(u.key, fixed);
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    try {
      if (u.tier === 'inline') renderInlineUnit(u, fixed); else renderBlockUnit(u, fixed);
      done += 1;
    } catch { /* element churn */ }
  }

  try {
  if (engine === 'google') {
    // 免费引擎逐片请求、三路并发：没有协议可漂移，结果逐单元落地。
    let gi = 0;
    const gWorker = async () => {
      while (gi < pending.length) {
        const u = pending[gi]; gi += 1;
        try {
          const text = await googleTranslateUnit(u.text, u.targetCode, undefined, pieceCache);
          applyResult(u, { text, abusive: false });
        } catch (e) { console.warn('[Nexora] google translate failed for a unit', e); }
      }
    };
    await Promise.all([gWorker(), gWorker(), gWorker()]);
  } else {
    const batches = [];
    let cur = [];
    let len = 0;
    for (const u of pending) {
      if (cur.length && (len + u.text.length > BATCH_CHARS || cur.length >= BATCH_UNITS)) { batches.push(cur); cur = []; len = 0; }
      cur.push(u); len += u.text.length;
    }
    if (cur.length) batches.push(cur);

    let seq = 0;
    let bi = 0;
    const runBatch = async (batch) => {
      const byId = new Map();
      const items = batch.map((u) => { const id = seq++; byId.set(id, u); return { id, text: u.text, langName: u.langName }; });
      const results = await translateBatchWithFailover(settings, items, undefined, { block: blockOn });
      for (const [id, r] of results) applyResult(byId.get(id), r);
    };
    const worker = async () => { while (bi < batches.length) { const b = batches[bi]; bi += 1; await runBatch(b); } };
    await Promise.all([worker(), worker()]);
  }
  } finally {
    // 失败的单元不留加载圈（成功的已在 applyResult 里摘掉，重复摘无副作用）。
    for (const u of pending) hideLoading(u);
  }

  if (done > 0) pageState.active = true;
  return { translated: done, total, engine, blocked: pageState.blocked, capped: rawUnits.length > total && total >= MAX_UNITS };
}

// ---------- 本站自动翻译 ----------
// 用户为某站开启后，该域名保持开启（settings.translate.autoSites）：首遍翻
// 当前屏幕，MutationObserver 把后续变化（无限滚动、SPA 换页、懒加载评论）
// 走增量路径，只碰没翻过的元素。

const autoState = { on: false, observer: null, timer: null, running: false };

export function isAutoActive() { return autoState.on; }

let observedRoots = new WeakSet();

function observeAllRoots(doc) {
  if (!autoState.observer) return;
  for (const r of allRoots(doc)) {
    if (observedRoots.has(r)) continue;
    observedRoots.add(r);
    try { autoState.observer.observe(r === doc ? doc.documentElement : r, { childList: true, subtree: true }); } catch { /* ignore */ }
  }
}

// ---------- X 长帖自动展开 ----------
// 被截断的长帖带一个「Show more」：只在自动翻译开启时点开它，先展开、
// 再翻全文。展开是站方自己的就地渲染，点过的元素记下来不重复点；
// 展开后内容变化由增量遍的内容指纹检测兜底重翻。
const EXPAND_TEXTS = new Set(['Show more', '显示更多', '顯示更多']);
const clickedExpanders = new WeakSet();

export function expandTruncatedPosts(doc = document) {
  let clicked = 0;
  try {
    const host = (doc && doc.location && doc.location.hostname) || '';
    if (!/(^|\.)(x\.com|twitter\.com)$/.test(host)) return 0;
    const candidates = new Set();
    doc.querySelectorAll('[data-testid="tweet-text-show-more-link"]').forEach((el) => candidates.add(el));
    doc.querySelectorAll('article a, article button, article [role="button"], article [role="link"]').forEach((el) => {
      if (EXPAND_TEXTS.has((el.textContent || '').trim())) candidates.add(el);
    });
    for (const el of candidates) {
      if (clickedExpanders.has(el) || !el.isConnected) continue;
      if (el.closest('[data-nexora-tr]')) continue;
      clickedExpanders.add(el);
      try { el.click(); clicked += 1; } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return clicked;
}

function scheduleAutoPass(settings, doc) {
  if (!autoState.on || autoState.running || autoState.timer) return;
  autoState.timer = setTimeout(async () => {
    autoState.timer = null;
    if (!autoState.on || autoState.running) return;
    observeAllRoots(doc); // 新挂载的组件可能带来新的 shadow 树
    expandTruncatedPosts(doc); // 先展开新出现的截断帖，再翻
    autoState.running = true;
    try { await translatePage(settings, doc, { incremental: true }); }
    catch (e) { console.warn('[Nexora] auto translate pass failed', e); }
    autoState.running = false;
    scheduleAutoPass(settings, doc); // 本遍期间来的变化再补一遍
  }, 800);
}

export async function startAutoTranslate(settings, doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) throw new Error('startAutoTranslate requires a browser document');
  if (autoState.on) return { translated: 0, total: 0, alreadyOn: true };
  expandTruncatedPosts(doc); // 先展开截断帖，再翻全文
  const first = await translatePage(settings, doc, { incremental: true });
  autoState.on = true;
  try {
    autoState.observer = new MutationObserver(() => scheduleAutoPass(settings, doc));
    observeAllRoots(doc);
    scheduleAutoPass(settings, doc); // 展开的渲染可能晚于首遍，补一遍兜底
  } catch (e) { console.warn('[Nexora] auto translate observer failed', e); }
  return first;
}

export function stopAutoTranslate(doc = (typeof document !== 'undefined' ? document : null)) {
  autoState.on = false;
  if (autoState.observer) { try { autoState.observer.disconnect(); } catch { /* ignore */ } autoState.observer = null; }
  observedRoots = new WeakSet();
  if (autoState.timer) { clearTimeout(autoState.timer); autoState.timer = null; }
  return restorePage(doc);
}
