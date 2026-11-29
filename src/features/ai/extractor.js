// Self-written article extractor.
// Pure string -> structure logic is exported for Node tests; DOM entry is guarded.

const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'TD', 'TH', 'PRE']);

export function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function textDensity(htmlFragment) {
  const text = stripTags(htmlFragment);
  const linkText = (String(htmlFragment || '').match(/<a[^>]*>([\s\S]*?)<\/a>/gi) || [])
    .map((m) => stripTags(m)).join(' ');
  if (!text.length) return 0;
  return text.length - linkText.length; // link-heavy blocks score lower
}

/**
 * Parse an HTML string into a simple block structure.
 * Returns { title, blocks: [{type, level?, text, href?, src?, alt?, rows?}] , complete, textLength }
 * This is a heuristic parser for tests / simple pages; the DOM path below
 * handles live pages.
 */
export function extractFromHtml(html, sourceUrl = '') {
  const src = String(html || '');
  const titleMatch = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || src.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : '';
  const blocks = [];
  const tokenRe = /<(h[1-6]|p|li|blockquote|img|a|table)[^>]*?(?:\s+href="([^"]*)")?(?:\s+src="([^"]*)")?(?:\s+alt="([^"]*)")?[^>]*>([\s\S]*?)(?:<\/\1>|\/?>)/gi;
  let m;
  while ((m = tokenRe.exec(src)) !== null) {
    const tag = m[1].toLowerCase();
    const inner = m[5] || '';
    if (tag.startsWith('h')) {
      const text = stripTags(inner);
      if (text) blocks.push({ type: 'heading', level: Number(tag[1]), text });
    } else if (tag === 'img') {
      const imgSrc = m[3] || (m[0].match(/src="([^"]*)"/i) || [])[1] || '';
      if (imgSrc) blocks.push({ type: 'image', src: imgSrc, alt: m[4] || '' });
    } else if (tag === 'table') {
      const rows = [];
      for (const rowHtml of inner.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []) {
        rows.push((rowHtml.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || []).map((c) => stripTags(c)));
      }
      if (rows.length) blocks.push({ type: 'table', rows });
    } else if (tag === 'a') {
      // Standalone links only; inline links stay inside paragraphs.
      const text = stripTags(inner);
      const href = m[2] || (m[0].match(/href="([^"]*)"/i) || [])[1] || '';
      if (text && href && inner.trim() === text) blocks.push({ type: 'link', text, href });
    } else {
      const text = stripTags(inner);
      if (text) blocks.push({ type: tag === 'li' ? 'list-item' : 'paragraph', text });
    }
  }
  const textLength = blocks.reduce((n, b) => n + (b.text ? b.text.length : 0), 0);
  return {
    title,
    sourceUrl,
    blocks,
    textLength,
    // Heuristic completeness signal: very short extraction is likely incomplete.
    complete: textLength >= 200,
    completenessNote: textLength >= 200 ? '' : 'Extracted text is short; the page content may be incomplete.',
  };
}

/** Score a DOM element by text density; returns the best main-content candidate. */
export function pickMainNode(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return null;
  let best = null;
  let bestScore = -1;
  const candidates = root.querySelectorAll('article, main, section, div');
  candidates.forEach((el) => {
    const score = textDensity(el.innerHTML || '');
    if (score > bestScore) { bestScore = score; best = el; }
  });
  return best || root.body || null;
}

export function extractFromDocument(doc, sourceUrl = '') {
  if (!doc) return extractFromHtml('', sourceUrl);
  const main = pickMainNode(doc);
  const html = main ? main.innerHTML : (doc.body ? doc.body.innerHTML : '');
  const result = extractFromHtml(html, sourceUrl || (doc.location ? doc.location.href : ''));
  if (!result.title && doc.title) result.title = doc.title;
  return result;
}

export { BLOCK_TAGS };
