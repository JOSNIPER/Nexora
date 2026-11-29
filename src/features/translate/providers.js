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
