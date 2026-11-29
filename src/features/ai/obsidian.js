// Obsidian note building, adapted from Obsidian Clipper (MIT,
// obsidianmd/obsidian-clipper; see docs/LICENSE_AUDIT.md): a clip becomes
// a Markdown note with YAML properties, rendered from a template with
// {{variables}}. Delivery (obsidian:// or file download) lives in
// clipper.js; everything here is pure and unit-tested.

export function yamlValue(v) {
  const s = String(v == null ? '' : v);
  if (!s) return '""';
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Ordered properties block; empty values are omitted except title/source. */
export function buildFrontmatter(props) {
  const lines = ['---'];
  const push = (k, v) => { if (v !== undefined && v !== null && String(v) !== '') lines.push(`${k}: ${yamlValue(v)}`); };
  push('title', props.title);
  push('source', props.source);
  push('author', props.author);
  push('published', props.published);
  push('created', props.created);
  push('description', props.description);
  if (Array.isArray(props.tags) && props.tags.length) {
    lines.push('tags:');
    for (const t of props.tags) lines.push(`  - ${yamlValue(t)}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

const VAR_RE = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;

/** Replace {{title}} {{url}} {{date}} {{content}} {{selection}} {{highlights}} {{summary}} etc. Unknown variables become ''. */
export function renderTemplate(tpl, vars) {
  return String(tpl || '').replace(VAR_RE, (_m, key) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

export function highlightsToMarkdown(list) {
  return (list || []).map((h) => `> ${String(h).replace(/\n+/g, ' ')}\n`).join('\n');
}

/**
 * Assemble the note. kind: 'page' | 'selection' | 'highlights'.
 * A custom template (settings.obsidian.template) wins; otherwise the
 * default layout is frontmatter + the kind's body variable.
 */
export function buildNote({ kind, article, selectionText, highlights, summaryText, meta, settings, now }) {
  const obs = (settings && settings.obsidian) || {};
  const date = (now || new Date()).toISOString().slice(0, 10);
  const vars = {
    title: (article && article.title) || meta.title || '',
    url: meta.url || '',
    date,
    author: meta.author || '',
    published: meta.published || '',
    description: meta.description || '',
    content: article ? article.markdown || '' : '',
    selection: selectionText || '',
    highlights: highlightsToMarkdown(highlights),
    summary: summaryText || '',
  };
  const bodyTpl = String(obs.template || '').trim()
    ? obs.template
    : (kind === 'selection' ? '{{selection}}' : kind === 'highlights' ? '{{highlights}}' : '{{content}}');
  const body = renderTemplate(bodyTpl, vars).trim();
  const fm = buildFrontmatter({
    title: vars.title, source: vars.url, author: vars.author,
    published: vars.published, created: date, description: vars.description,
    tags: ['clippings'],
  });
  return { content: fm + body + '\n', vars };
}

/** Note file name (without extension) from the name pattern, defaulting to the page title. */
export function noteName(pattern, vars, safeNameFn) {
  const raw = renderTemplate(String(pattern || '{{title}}'), vars).trim() || vars.title || 'note';
  return safeNameFn(raw);
}
