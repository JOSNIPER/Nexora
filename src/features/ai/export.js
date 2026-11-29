// Clipping export: Markdown only. The downloaded file is named after the
// page title. HTML / PDF / DOCX export are out of scope (HTML removed
// 2026-11-29 at the user's request; PDF/DOCX removed earlier).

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

export function safeName(title) {
  return String(title || 'nexora-clip').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'nexora-clip';
}

/** Build an obsidian:// URI for a Markdown note. */
export function obsidianUri(vault, file, content) {
  const params = new URLSearchParams({ vault: vault || '', file: file || '', content: content || '' });
  return `obsidian://new?${params.toString()}`;
}
