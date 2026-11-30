// 免费翻译双通道：Google gtx 端点与微软翻译（Edge 免 Key 通道）。
// 国内网络里 translate.googleapis.com 常不可达、要等 15 秒超时才失败，
// 新用户第一次点翻译就吃闭门羹。freeTranslateText 在两条通道间自动
// 切换：先用上次成功的那条，失败立即换另一条，两条都挂才抛错。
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

export const GOOGLE_TIMEOUT_MS = 15000;

/** 按句切块：整段塞 GET 的 URL 有长度上限，长段落会被网关拒绝。
 * 每块 ≤800 字符、在句末标点处断开（中英标点都认），无标点时硬切。 */
export function splitForGoogle(text, max = 800) {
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

async function googleTranslateChunk(text, targetCode, fetchImpl, timeoutMs) {
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) throw new Error('fetch is unavailable in this context');
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(googleTl(targetCode))}&dt=t&q=${encodeURIComponent(text)}`;
  // 与 AI 供应商同一纪律：请求必须有超时，挂死不能堵住整页翻译。
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { if (controller) controller.abort(); } catch { /* ignore */ }
      reject(new Error(`Google 翻译请求超时（${timeoutMs}ms）`));
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([doFetch(url, { signal: controller ? controller.signal : undefined }), timeout]);
    if (!res.ok) throw new Error(`Google 翻译请求失败：HTTP ${res.status}`);
    const out = parseGtxResponse(await Promise.race([res.json(), timeout]));
    if (!out) throw new Error('Google 翻译返回为空');
    return out;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const TOKEN_SPLIT = /(\[\[L\d+\]\])/;

/**
 * 逐片翻译带令牌的单元文本：令牌不发给引擎，只翻令牌之间的文本，
 * 结果按原令牌形态拼回。纯空白/标点片段原样通过。
 */
import { microsoftTranslateText } from './microsoft.js';

let freeOrder = ['google', 'microsoft'];

/** 免费双通道：粘性优先上次成功的通道，失败自动换另一条。 */
export async function freeTranslateText(text, targetCode, fetchImpl, timeoutMs) {
  let lastErr = null;
  for (const ch of [...freeOrder]) {
    try {
      const out = ch === 'google'
        ? await googleTranslateText(text, targetCode, fetchImpl, timeoutMs)
        : await microsoftTranslateText(text, targetCode, fetchImpl, timeoutMs);
      freeOrder = [ch, ...freeOrder.filter((x) => x !== ch)];
      return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('免费翻译通道都不可用（Google 与微软都连不上）');
}

export async function googleTranslateUnit(tokenText, targetCode, fetchImpl, cache) {
  const out = [];
  for (const part of String(tokenText || '').split(TOKEN_SPLIT)) {
    if (!part) continue;
    if (/^\[\[L\d+\]\]$/.test(part) || !/[^\s\p{P}]/u.test(part)) { out.push(part); continue; }
    const key = `${targetCode}\u0001${part}`;
    let hit = cache && cache.get(key);
    if (!hit) {
      hit = await freeTranslateText(part, targetCode, fetchImpl);
      if (cache) { cache.set(key, hit); if (cache.size > 3000) cache.delete(cache.keys().next().value); }
    }
    out.push(hit);
  }
  return out.join('');
}

export async function googleTranslateText(text, targetCode, fetchImpl, timeoutMs = GOOGLE_TIMEOUT_MS) {
  const parts = splitForGoogle(text);
  if (parts.length === 1) return googleTranslateChunk(parts[0], targetCode, fetchImpl, timeoutMs);
  const out = [];
  for (const p of parts) out.push(await googleTranslateChunk(p, targetCode, fetchImpl, timeoutMs));
  return out.join('');
}
