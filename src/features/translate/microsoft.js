// 微软翻译免费通道：Edge 浏览器自带的免 Key 通道——先向
// edge.microsoft.com 换一张短期 JWT，再调 cognitive translator 端点。
// 国内网络里 Google 端点常不可达，这条通道是免费引擎的兜底（双通道
// 自动切换在 google.js 的 freeTranslateText 里编排）。

const TL = { 'zh-CN': 'zh-Hans', zh: 'zh-Hans', en: 'en', ja: 'ja', ko: 'ko' };

export function msTl(targetCode) { return TL[targetCode] || targetCode || 'zh-Hans'; }

/** 解析 translator 响应为纯文本（纯函数）。 */
export function parseMsResponse(data) {
  try {
    const items = (data && data[0] && data[0].translations) || [];
    return items.map((t) => (t && t.text) || '').join('');
  } catch { return ''; }
}

export const MS_TIMEOUT_MS = 15000;

let tokenCache = { token: '', exp: 0 };

async function msAuthToken(doFetch, timeoutRace) {
  const now = Date.now();
  if (tokenCache.token && tokenCache.exp > now + 30000) return tokenCache.token;
  const res = await timeoutRace(doFetch('https://edge.microsoft.com/translate/auth'));
  if (!res.ok) throw new Error(`微软翻译授权失败：HTTP ${res.status}`);
  const token = (await timeoutRace(res.text())).trim();
  if (!token) throw new Error('微软翻译授权返回为空');
  let exp = now + 5 * 60 * 1000;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload && payload.exp) exp = payload.exp * 1000;
  } catch { /* 解析不了就按 5 分钟缓存 */ }
  tokenCache = { token, exp };
  return token;
}

/** 按句切块（端点单元素有长度上限），与 google.js 同策略。 */
export function splitForMs(text, max = 900) {
  const s = String(text || '');
  if (s.length <= max) return [s];
  const parts = [];
  let rest = s;
  while (rest.length > max) {
    let cut = -1;
    for (let i = Math.min(max, rest.length) - 1; i >= Math.floor(max * 0.4); i -= 1) {
      if ('。！？.!?；;\n'.includes(rest[i])) { cut = i + 1; break; }
    }
    if (cut < 0) cut = max;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);
  return parts;
}

export async function microsoftTranslateText(text, targetCode, fetchImpl, timeoutMs = MS_TIMEOUT_MS) {
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) throw new Error('fetch is unavailable in this context');
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { if (controller) controller.abort(); } catch { /* ignore */ }
      reject(new Error(`微软翻译请求超时（${timeoutMs}ms）`));
    }, timeoutMs);
  });
  const race = (p) => Promise.race([p, timeout]);
  try {
    const token = await msAuthToken(doFetch, race);
    const out = [];
    for (const part of splitForMs(text)) {
      const res = await race(doFetch(`https://api-edge.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${encodeURIComponent(msTl(targetCode))}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify([{ Text: part }]),
        signal: controller ? controller.signal : undefined,
      }));
      if (!res.ok) throw new Error(`微软翻译请求失败：HTTP ${res.status}`);
      const translated = parseMsResponse(await race(res.json()));
      if (!translated) throw new Error('微软翻译返回为空');
      out.push(translated);
    }
    return out.join('');
  } finally {
    if (timer) clearTimeout(timer);
  }
}
