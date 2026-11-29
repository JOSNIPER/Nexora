// AI summary: extract full article -> chunk -> summarize chunks -> merge.
// Incomplete extraction is always labelled; a partial summary is never
// presented as a full-text summary.

import { extractFromDocument } from './extractor.js';
import { getActiveProvider, callChatModel } from '../translate/providers.js';

export function chunkText(text, maxChars = 3000) {
  const s = String(text || '');
  const chunks = [];
  for (let i = 0; i < s.length; i += maxChars) chunks.push(s.slice(i, i + maxChars));
  return chunks.length ? chunks : [''];
}

export function articleToText(article) {
  return (article.blocks || []).map((b) => b.text || (b.rows ? b.rows.map((r) => r.join(' ')).join('\n') : '')).filter(Boolean).join('\n\n');
}

export function buildSummaryPrompt(text, complete) {
  return [
    'Summarize the following article. Extract core claims, key facts, figures, people, dates and conclusions.',
    'Use a structured format with headings and bullet points. Preserve terminology.',
    complete ? '' : 'NOTE: the extracted content may be incomplete; state that clearly in the summary.',
    '',
    text,
  ].join('\n');
}

export async function summarizeArticle(article, settings, fetchImpl) {
  const provider = getActiveProvider(settings);
  if (!provider || !provider.apiKey) {
    throw new Error('AI provider not configured: add a provider and API key in Options first.');
  }
  const text = articleToText(article);
  const chunks = chunkText(text);
  const partials = [];
  for (const chunk of chunks) {
    partials.push(await callChatModel(provider, [{ role: 'user', content: buildSummaryPrompt(chunk, article.complete) }], fetchImpl));
  }
  let summary = partials.join('\n\n');
  if (partials.length > 1) {
    summary = await callChatModel(provider, [{
      role: 'user',
      content: `Merge these partial summaries into one structured summary, removing duplication:\n\n${summary}`,
    }], fetchImpl);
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
