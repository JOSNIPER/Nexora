// Translation / AI providers: OpenAI-compatible BYOK structure.
// Multi-provider idea validated by the user in flip-for-x; this code is written for Nexora.
// No API key configured -> explicit error, never a fake translation.

export function getActiveProvider(settings) {
  const cfg = (settings && settings.translate) || {};
  const list = cfg.providers || [];
  return list.find((p) => p.id === cfg.activeProviderId) || list[0] || null;
}

export function assertProvider(provider) {
  if (!provider) throw new Error('No translation provider configured. Add a provider and API key in Options.');
  if (!provider.apiKey) throw new Error('Provider API key is not configured. Add it in Options (stored locally in chrome.storage.local).');
  if (!provider.baseURL) throw new Error('Provider baseURL is not configured.');
  return provider;
}

export function chatCompletionsUrl(baseURL) {
  return `${String(baseURL).replace(/\/+$/, '')}/chat/completions`;
}

/**
 * Call an OpenAI-compatible chat completions endpoint.
 * fetchImpl is injectable for tests / non-browser contexts.
 */
export async function callChatModel(provider, messages, fetchImpl) {
  assertProvider(provider);
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) throw new Error('fetch is unavailable in this context');
  const res = await doFetch(chatCompletionsUrl(provider.baseURL), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({ model: provider.model || 'gpt-4o-mini', messages, temperature: 0.2 }),
  });
  if (!res.ok) throw new Error(`Provider request failed: HTTP ${res.status}`);
  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error('Provider returned an empty response');
  return text;
}

export async function translateText(provider, text, { sourceLang = 'auto', targetLang = 'zh-CN' } = {}, fetchImpl) {
  const messages = [
    { role: 'system', content: `You are a translation engine. Translate from ${sourceLang} to ${targetLang}. Preserve terminology, numbers and formatting. Output only the translation.` },
    { role: 'user', content: String(text || '') },
  ];
  return callChatModel(provider, messages, fetchImpl);
}

/*
 * Batch translation protocol, adapted from flip-for-x's design (MIT,
 * alchaincyf/flip-for-x; see docs/LICENSE_AUDIT.md): many units go in one
 * request, each headed "@@<id> into <language>"; the model answers with
 * "@@<id> OK" headers followed by each translation. Links, @mentions and
 * #hashtags travel as [[L<n>]] tokens and must be copied verbatim.
 */
export const BATCH_SYSTEM = [
  'You are a translation engine for web pages. You receive several independent text units.',
  'Each unit starts with a header line "@@<id> into <language>" naming the language to write that unit in, followed by the unit text.',
  'Translate every unit into its named language. Never return a unit unchanged in its source language.',
  'Write naturally, the way native speakers actually write online: no translationese, keep the author\'s tone and register.',
  'Tokens like [[L0]] stand for links, @mentions and #hashtags. Copy every token exactly once into the translation, in the position where it belongs. Never translate, alter or drop a token.',
  'Never translate product, company or model names, code, commands, numbers or emoji. Keep line breaks.',
  'Output format, for every unit in input order: a header line "@@<id> OK", then the translation on the following lines. Nothing else: no notes, no code fences.',
].join('\n');

export function buildBatchUserMsg(items) {
  return items.map((it) => `@@${it.id} into ${it.langName}\n${it.text}`).join('\n');
}

const BATCH_HEADER = /^@@(\d+)\s+OK\s*$/gm;

export function parseBatchResponse(text, ids) {
  const out = new Map();
  if (!text) return out;
  const heads = [...String(text).matchAll(BATCH_HEADER)];
  heads.forEach((h, i) => {
    const id = Number(h[1]);
    if (!ids.includes(id)) return;
    const next = heads[i + 1];
    const body = String(text).slice(h.index + h[0].length, next ? next.index : undefined).replace(/^\n/, '').replace(/\s+$/, '');
    if (body) out.set(id, body);
  });
  return out;
}

export async function translateBatch(provider, items, fetchImpl) {
  if (!items.length) return new Map();
  const messages = [
    { role: 'system', content: BATCH_SYSTEM },
    { role: 'user', content: buildBatchUserMsg(items) },
  ];
  const raw = await callChatModel(provider, messages, fetchImpl);
  const parsed = parseBatchResponse(raw, items.map((it) => it.id));
  if (parsed.size === items.length) return parsed;
  // Format drift: fall back to one-by-one for the missing units only.
  for (const it of items) {
    if (parsed.has(it.id)) continue;
    try {
      const one = await translateText(provider, it.text, { sourceLang: 'auto', targetLang: it.langName }, fetchImpl);
      if (one && one.trim()) parsed.set(it.id, one.trim());
    } catch { /* that unit stays untranslated */ }
  }
  return parsed;
}

/*
 * Multi-provider failover (v0.1.8): the providers array order IS the
 * priority order. Calls try each configured provider in turn; the first
 * one that answers takes the job, the rest stay as standbys.
 */
export function orderedProviders(settings) {
  const cfg = (settings && settings.translate) || {};
  return (cfg.providers || []).filter((p) => p && p.baseURL);
}

export function usableProviders(settings) {
  return orderedProviders(settings).filter((p) => p.apiKey);
}

export async function callWithFailover(settings, messages, fetchImpl) {
  const list = usableProviders(settings);
  if (!list.length) throw new Error('还没配翻译服务：先去设置页填接口地址、模型和 API Key。');
  let lastErr = null;
  for (const provider of list) {
    try {
      const text = await callChatModel(provider, messages, fetchImpl);
      return { text, provider };
    } catch (err) {
      lastErr = err;
      console.warn('[Nexora] provider failed, failing over', provider.name || provider.id, err);
    }
  }
  throw lastErr || new Error('All providers failed');
}

export async function translateBatchWithFailover(settings, items, fetchImpl) {
  const list = usableProviders(settings);
  if (!list.length) throw new Error('还没配翻译服务：先去设置页填接口地址、模型和 API Key。');
  let lastErr = null;
  for (const provider of list) {
    try {
      const parsed = await translateBatch(provider, items, fetchImpl);
      if (parsed.size > 0 || items.length === 0) return parsed;
      lastErr = new Error('Provider returned no usable translations');
    } catch (err) {
      lastErr = err;
      console.warn('[Nexora] batch provider failed, failing over', provider.name || provider.id, err);
    }
  }
  throw lastErr || new Error('All providers failed');
}
