// Google 免费翻译：公开 gtx 端点，无 Key（同 flip-for-x 的无 Key 兜底）。
// 纯文本进、纯文本出：没有批量协议、没有头可回抄、没有标点漂移，是可靠性基线；
// AI 供应商是可选的风格引擎。

const TL = { 'zh-CN': 'zh-CN', zh: 'zh-CN', en: 'en', ja: 'ja', ko: 'ko' };

export function googleTl(targetCode) { return TL[targetCode] || targetCode || 'zh-CN'; }

/** 解析 translate_a/single 响应为纯文本（纯函数）。 */
export function parseGtxResponse(data) {
  try {
    return ((data && data[0]) || []).map((p) => (p && p[0]) || '').join('');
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
 * 逐片翻译带令牌的单元文本：令牌不发给引擎，只翻令牌之间的文本，
 * 结果按原令牌形态拼回。纯空白/标点片段原样通过。
 */
export async function googleTranslateUnit(tokenText, targetCode, fetchImpl, cache) {
  const out = [];
  for (const part of String(tokenText || '').split(TOKEN_SPLIT)) {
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
