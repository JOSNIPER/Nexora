// AI summary: extract full article -> chunk -> summarize chunks -> merge.
// Incomplete extraction is always labelled; a partial summary is never
// presented as a full-text summary.

import { extractFromDocument } from './extractor.js';
import { usableProviders, callWithFailover, languageName } from '../translate/providers.js';

export function chunkText(text, maxChars = 6000) {
  const s = String(text || '');
  const chunks = [];
  for (let i = 0; i < s.length; i += maxChars) chunks.push(s.slice(i, i + maxChars));
  return chunks.length ? chunks : [''];
}

export function articleToText(article) {
  return (article.blocks || []).map((b) => b.text || (b.rows ? b.rows.map((r) => r.join(' ')).join('\n') : '')).filter(Boolean).join('\n\n');
}

export function buildSummaryPrompt(text, complete, langName = 'Simplified Chinese') {
  return [
    'Summarize the following article. Extract core claims, key facts, figures, people, dates and conclusions.',
    `Write the whole summary in ${langName}, regardless of the article's language.`,
    'Use a structured format with headings and bullet points. Preserve terminology.',
    complete ? '' : 'NOTE: the extracted content may be incomplete; state that clearly in the summary.',
    '',
    text,
  ].join('\n');
}

export async function summarizeArticle(article, settings, fetchImpl) {
  if (!usableProviders(settings).length) {
    throw new Error('还没配服务：先去设置页填接口地址、模型和 API Key。');
  }
  const text = articleToText(article);
  // Summary language follows the translation target language setting.
  const langName = languageName((settings.translate || {}).targetLang || 'zh-CN');
  const chunks = chunkText(text);
  const partials = [];
  for (const chunk of chunks) {
    partials.push((await callWithFailover(settings, [{ role: 'user', content: buildSummaryPrompt(chunk, article.complete, langName) }], fetchImpl)).text);
  }
  let summary = partials.join('\n\n');
  if (partials.length > 1) {
    summary = (await callWithFailover(settings, [{
      role: 'user',
      content: `Merge these partial summaries into one structured summary, removing duplication. Write the merged summary in ${langName}:\n\n${summary}`,
    }], fetchImpl)).text;
  }
  return {
    summary,
    complete: Boolean(article.complete),
    completenessNote: article.complete ? '' : (article.completenessNote || 'Content may be incomplete.'),
    chunks: chunks.length,
  };
}

export async function summarizeCurrentPage(settings) {
  const article = extractFromDocument(document, location.href);
  return summarizeArticle(article, settings);
}

export function initAi(settings) {
  return { summarizeCurrentPage: () => summarizeCurrentPage(settings) };
}
