// Clipping export: HTML and Markdown are real downloadable implementations.
// PDF: print channel (open a clean print view and call window.print()).
// DOCX: Phase 2, pending library evaluation — intentionally not faked.

export function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function blocksToMarkdown(blocks, meta = {}) {
  const lines = [];
  if (meta.title) lines.push(`# ${meta.title}`, '');
  if (meta.sourceUrl) lines.push(`> Source: ${meta.sourceUrl}`, '');
  for (const b of blocks || []) {
    if (b.type === 'heading') lines.push(`${'#'.repeat(Math.min(6, Math.max(1, b.level || 2)))} ${b.text}`, '');
    else if (b.type === 'paragraph') lines.push(b.text, '');
    else if (b.type === 'list-item') lines.push(`- ${b.text}`);
    else if (b.type === 'image') lines.push(`![${b.alt || ''}](${b.src})`, '');
    else if (b.type === 'link') lines.push(`[${b.text}](${b.href})`, '');
    else if (b.type === 'table') {
      for (const row of b.rows || []) lines.push(`| ${row.join(' | ')} |`);
      lines.push('');
    }
  }
  return lines.join('\n').trim() + '\n';
}

export function markdownFrontmatter(meta = {}) {
  const esc = (v) => String(v || '').replace(/"/g, '\\"');
  return ['---', `title: "${esc(meta.title)}"`, `source: "${esc(meta.sourceUrl)}"`, `clipped: "${esc(meta.clippedAt || new Date().toISOString())}"`, '---', ''].join('\n');
}

export function blocksToHtml(blocks, meta = {}) {
  const parts = [`<h1>${escapeHtml(meta.title || '')}</h1>`];
  if (meta.sourceUrl) parts.push(`<p><a href="${escapeHtml(meta.sourceUrl)}">${escapeHtml(meta.sourceUrl)}</a></p>`);
  for (const b of blocks || []) {
    if (b.type === 'heading') parts.push(`<h${b.level || 2}>${escapeHtml(b.text)}</h${b.level || 2}>`);
    else if (b.type === 'paragraph') parts.push(`<p>${escapeHtml(b.text)}</p>`);
    else if (b.type === 'list-item') parts.push(`<ul><li>${escapeHtml(b.text)}</li></ul>`);
    else if (b.type === 'image') parts.push(`<img src="${escapeHtml(b.src)}" alt="${escapeHtml(b.alt || '')}">`);
    else if (b.type === 'link') parts.push(`<p><a href="${escapeHtml(b.href)}">${escapeHtml(b.text)}</a></p>`);
    else if (b.type === 'table') {
      parts.push('<table>' + (b.rows || []).map((r) => '<tr>' + r.map((c) => `<td>${escapeHtml(c)}</td>`).join('') + '</tr>').join('') + '</table>');
    }
  }
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(meta.title || 'Nexora clip')}</title></head><body>\n${parts.join('\n')}\n</body></html>\n`;
}

/** Real download via Blob + anchor / chrome.downloads when available. Browser-only. */
export function downloadText(filename, text, mime = 'text/plain') {
  if (typeof document === 'undefined') throw new Error('downloadText requires a browser document');
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { filename, bytes: blob.size };
}

export function exportAsMarkdown(article) {
  const md = markdownFrontmatter(article) + blocksToMarkdown(article.blocks, article);
  return downloadText(`${safeName(article.title)}.md`, md, 'text/markdown');
}

export function exportAsHtml(article) {
  return downloadText(`${safeName(article.title)}.html`, blocksToHtml(article.blocks, article), 'text/html');
}

/** PDF via the print channel: caller opens the HTML in a print view, then window.print(). */
export function exportAsPdf(article) {
  return { method: 'print', html: blocksToHtml(article.blocks, article), note: 'Open the returned HTML in a print view and choose "Save as PDF" via window.print().' };
}

/** DOCX is Phase 2 pending a library evaluation; do not fake an export. */
export function exportAsDocx() {
  throw new Error('DOCX export is not implemented yet (Phase 2, pending library evaluation).');
}

export function safeName(title) {
  return String(title || 'nexora-clip').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'nexora-clip';
}

/** Build an obsidian:// URI for a Markdown note (Phase 3 refinement). */
export function obsidianUri(vault, file, content) {
  const params = new URLSearchParams({ vault: vault || '', file: file || '', content: content || '' });
  return `obsidian://new?${params.toString()}`;
}
