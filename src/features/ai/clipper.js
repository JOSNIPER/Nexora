// Content-side Obsidian clipping (adapted from Obsidian Clipper, MIT):
// collect highlights on the page, then turn the page / the current
// selection / the highlights into one Markdown note and deliver it to
// Obsidian via obsidian://, or as a .md download when that's not viable.

import { extractFromDocument } from './extractor.js';
import { blocksToMarkdown, downloadText, safeName } from './export.js';
import { buildNote, noteName } from './obsidian.js';

const state = { hlOn: false, highlights: [] };

function pageMeta(doc) {
  const q = (sel) => (doc.querySelector(sel) || {}).content || '';
  return {
    url: doc.location ? doc.location.href : '',
    title: doc.title || '',
    author: q('meta[name="author"]') || q('meta[property="article:author"]'),
    published: q('meta[property="article:published_time"]'),
    description: q('meta[name="description"]') || q('meta[property="og:description"]'),
  };
}

function toast(doc, text) {
  const t = doc.createElement('div');
  t.textContent = text;
  t.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483647;background:#1A1A18;color:#F5F3EE;'
    + 'font:13px/1.5 system-ui,sans-serif;padding:8px 12px;border-radius:10px;max-width:70vw';
  doc.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

function onMouseUp(doc) {
  const sel = doc.getSelection ? doc.getSelection() : null;
  const text = sel ? String(sel.toString() || '').trim() : '';
  if (!text) return;
  state.highlights.push(text);
  toast(doc, `已收高亮 ${state.highlights.length} 条，再点面板里的「存到 Obsidian」就能成笔记`);
}

export function setHighlightMode(on, doc = document) {
  state.hlOn = Boolean(on);
  doc.removeEventListener('mouseup', state._handler || (() => {}), true);
  if (state.hlOn) {
    state._handler = () => onMouseUp(doc);
    doc.addEventListener('mouseup', state._handler, true);
  }
  return { hlOn: state.hlOn, count: state.highlights.length };
}

export function clipState(doc = document) {
  const sel = doc.getSelection ? String(doc.getSelection().toString() || '').trim() : '';
  return { hlOn: state.hlOn, highlights: state.highlights.length, hasSelection: sel.length > 0 };
}

export function clearHighlights() { state.highlights = []; return clipState(); }

/**
 * Build and deliver the note. kind: 'auto' (highlights > selection >
 * page) or an explicit 'page' | 'selection' | 'highlights'.
 * opts.getSummary: async () => string, used only when the template
 * contains {{summary}}.
 */
export async function clipToObsidian(settings, kind = 'auto', doc = document, opts = {}) {
  const obs = settings.obsidian || {};
  const meta = pageMeta(doc);
  const selText = doc.getSelection ? String(doc.getSelection().toString() || '').trim() : '';
  let use = kind;
  if (use === 'auto') use = state.highlights.length ? 'highlights' : (selText ? 'selection' : 'page');
  if (use === 'selection' && !selText) throw new Error('先选中一段文字再剪藏');
  if (use === 'highlights' && !state.highlights.length) throw new Error('还没有高亮：打开高亮模式，在页面上划选文字');

  let article = null;
  if (use === 'page') {
    article = extractFromDocument(doc);
    article = { ...article, markdown: blocksToMarkdown(article.blocks) };
  }
  let summaryText = '';
  if (String(obs.template || '').includes('{{summary}}') && opts.getSummary) {
    summaryText = await opts.getSummary();
  }
  const note = buildNote({
    kind: use, article, selectionText: selText,
    highlights: state.highlights, summaryText, meta, settings,
  });
  const name = noteName(obs.namePattern, note.vars, safeName);
  const filename = `${name}.md`;

  const mode = obs.mode || 'auto';
  const fileParam = `${obs.folder ? `${obs.folder.replace(/\/+$/, '')}/` : ''}${name}`;
  const uri = `obsidian://new?vault=${encodeURIComponent(obs.vault || '')}&file=${encodeURIComponent(fileParam)}&content=${encodeURIComponent(note.content)}`;
  if (mode === 'download' || (mode === 'auto' && uri.length > 60000)) {
    downloadText(filename, note.content, doc);
    return { delivered: 'download', filename, kind: use, chars: note.content.length };
  }
  doc.location.href = uri;
  return { delivered: 'obsidian', filename, kind: use, chars: note.content.length };
}
