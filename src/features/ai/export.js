// 保存为 MD：正文块 -> Markdown，直接下载，文件名用页面标题。
// HTML / PDF / DOCX 导出不做（用户历次决定）。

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

export function safeName(title) {
  return String(title || 'nexora-clip').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'nexora-clip';
}

/** Blob + a[download] 触发真实下载（浏览器专用）。 */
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
  return downloadText(`${safeName(article.title)}.md`, blocksToMarkdown(article.blocks, article), 'text/markdown');
}
