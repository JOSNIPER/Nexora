// Free machine translation via Google's public gtx endpoint — the same
// keyless fallback flip-for-x ships. One plain-text request per text
// piece, plain text back: no batch protocol, no headers to echo, no
// punctuation drift. This is the reliability baseline; the AI providers
// remain available as an opt-in engine for style.

const TL = { 'zh-CN': 'zh-CN', zh: 'zh-CN', en: 'en', ja: 'ja', ko: 'ko' };

export function googleTl(targetCode) { return TL[targetCode] || targetCode || 'zh-CN'; }

/** Parse a translate_a/single response body into plain text (pure). */
export function parseGtxResponse(data) {
  try {
    const parts = (data && data[0]) || [];
    return parts.map((p) => (p && p[0]) || '').join('');
  } catch { return ''; }
}

export async function googleTranslateText(text, targetCode, fetchImpl) {
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) throw new Error('fetch is unavailable in this context');
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(googleTl(targetCode))}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await doFetch(url);
  if (!res.ok) throw new Error(`Google 翻译请求失败：HTTP ${res.status}`);
  const out = parseGtxResponse(await res.json());
  if (!out) throw new Error('Google 翻译返回为空');
  return out;
}

const TOKEN_SPLIT = /(\[\[L\d+\]\])/;

/**
 * Translate a unit's token-bearing text piece by piece: link tokens are
 * never sent to the engine, only the text between them, and the result
 * is rejoined into the same token form the renderer already consumes.
 * Whitespace/punctuation-only pieces pass through untouched.
 */
export async function googleTranslateUnit(tokenText, targetCode, fetchImpl, cache) {
  const parts = String(tokenText || '').split(TOKEN_SPLIT);
  const out = [];
  for (const part of parts) {
    if (!part) continue;
    if (/^\[\[L\d+\]\]$/.test(part) || !/[^\s\p{P}]/u.test(part)) { out.push(part); continue; }
    const key = `${targetCode}\u0001${part}`;
    let hit = cache && cache.get(key);
    if (!hit) {
      hit = await googleTranslateText(part, targetCode, fetchImpl);
      if (cache) { cache.set(key, hit); if (cache.size > 3000) cache.delete(cache.keys().next().value); }
    }
    out.push(hit);
  }
  return out.join('');
}
