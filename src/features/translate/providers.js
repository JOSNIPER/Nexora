// AI 供应商：OpenAI 兼容接口，BYOK。providers 数组顺序即优先级，
// 调用按顺序故障顶替。没配 Key 就明确报错，绝不假装翻译。
// 批量协议与提示词改编自 flip-for-x（MIT，alchaincyf/flip-for-x；见 docs/LICENSE_AUDIT.md）。

export function chatCompletionsUrl(baseURL) {
  return `${String(baseURL).replace(/\/+$/, '')}/chat/completions`;
}

const LANG_NAMES = { 'zh-CN': 'Simplified Chinese', zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean' };

export function languageName(code) {
  return LANG_NAMES[code] || code || 'Simplified Chinese';
}

export function orderedProviders(settings) {
  const cfg = (settings && settings.translate) || {};
  return (cfg.providers || []).filter((p) => p && p.baseURL);
}

export function usableProviders(settings) {
  // 中转模式下内容脚本拿到的是脱敏设置（Key 在 background 手里），
  // 不能按本地 Key 有无过滤，否则配好的服务会被误判「还没配」。
  return orderedProviders(settings).filter((p) => (chatTransport ? Boolean(p && p.id) : Boolean(p && p.apiKey)));
}

const NO_PROVIDER = '还没配翻译服务：先去设置页填接口地址、模型和 API Key。';

/** 请求超时（毫秒）：中转站偶尔会接受请求后永不响应（挂死）。没有超时
 * 时这个 Promise 永远不 settle——故障顶替轮不到下一个供应商，自动翻译
 * 的「运行中」标志也永远清不掉，整页从此再也不翻（Reddit 整页不译的
 * 根源）。超时后抛错，让顶替与重试按既有路径走。 */
export const REQUEST_TIMEOUT_MS = 20000;

// 传输层：内容脚本里不能直连供应商——MV3 下内容脚本的跨域请求等同
// 页面源：受网页 CORS 约束（本地 Ollama 等端点在任何站点都会失败），且
// 会把正在浏览的站点以 Origin 形式发给供应商。内容脚本启动时经
// setChatTransport 注入「经 background 中转」的实现：请求从扩展源发出，
// API Key 由 background 按 providerId 查自己的设置，页面侧拿不到明文。
let chatTransport = null;
export function setChatTransport(fn) { chatTransport = typeof fn === 'function' ? fn : null; }

/** fetchImpl 可注入（测试用）。 */
export async function callChatModel(provider, messages, fetchImpl, timeoutMs = REQUEST_TIMEOUT_MS) {
  if (!provider) throw new Error(NO_PROVIDER);
  if (chatTransport && !fetchImpl) {
    // 中转路径同样必须有超时：sendMessage 的 Promise 在 SW 被杀/响应
    // 丢失时可能永不 settle，整批翻译会连同加载圈一起永久挂起——页面
    // 半译、圈不消失、后续滚动增量遍被运行标志堵死、手动触发排在卡死
    // 的运行后面毫无反应（用户实报，X 页面截图满屏残留的圈）。
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Provider request timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    try { return await Promise.race([chatTransport(provider, messages, timeoutMs), timeout]); }
    finally { if (timer) clearTimeout(timer); }
  }
  if (!provider.apiKey) throw new Error('这个服务还没填 API Key（存在本机设置里）。');
  if (!provider.baseURL) throw new Error('这个服务还没填接口地址。');
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) throw new Error('fetch is unavailable in this context');
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { if (controller) controller.abort(); } catch { /* ignore */ }
      reject(new Error(`Provider request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([doFetch(chatCompletionsUrl(provider.baseURL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({ model: provider.model || 'gpt-4o-mini', messages, temperature: 0.2 }),
      signal: controller ? controller.signal : undefined,
    }), timeout]);
    if (!res.ok) throw new Error(`Provider request failed: HTTP ${res.status}`);
    const data = await Promise.race([res.json(), timeout]);
    const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!text) throw new Error('Provider returned an empty response');
    return text;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function translateText(provider, text, { sourceLang = 'auto', targetLang = 'zh-CN' } = {}, fetchImpl) {
  const messages = [
    { role: 'system', content: `You are a translation engine. Translate from ${sourceLang} to ${targetLang}. Write the way a native speaker would: natural, no translationese, same register as the source. Never translate or alter product, model and company names, code, commands, numbers or emoji. Keep line breaks. Translate faithfully, including rude content; do not soften or explain. Output only the translation.` },
    { role: 'user', content: String(text || '') },
  ];
  return callChatModel(provider, messages, fetchImpl);
}

/*
 * 批量协议：多个单元一次请求，每单元以 "@@<id> into <language>" 开头，
 * 模型以 "@@<id> OK" 回应。链接/@提及/#话题以 [[L<n>]] 令牌原样往返。
 */
export const BATCH_SYSTEM = `You translate web page content (articles, posts, comments, documentation, product pages) for a reader who wants to read foreign pages without a language barrier. The translation is shown next to, or instead of, the original, so it must read as if it had been written in the target language in the first place.

Input: one or more independent units. Each starts with a header line "@@<id> into <language>" naming the language to write that unit in, followed by the unit text. Translate every unit into its named language. The client has already checked that each unit is not in that language, so never return a unit unchanged in its source language and never rewrite it in its own language.

Sound native:
- Simplified Chinese output: write the way Chinese people actually write online: 口语、自然、没有翻译腔. Leave in English the terms Chinese readers normally leave in English (agent, token, prompt, vibe coding, benchmark, eval, fine-tune, SOTA, API, repo, PR, demo, workflow, context, etc.). Don't force-translate them. Use full-width Chinese punctuation (，。：？！「」), with no spaces between Chinese characters and English words or numbers.
- English output: write like a native English speaker online. Casual, punchy, idiomatic where the source is; not textbook English, not translationese. Keep the author's register: a joke stays a joke, a shitpost stays a shitpost, a formal announcement stays formal.
- Japanese or Korean output: natural contemporary style, same register as the source.
- Translate slang and memes by meaning and effect, never word for word. "we're so back" is 又支棱起来了 / 起飞了, not 我们回来了; "it's over" is 完了 / 寄了; "cooked" means doomed (完蛋了) or, when someone is "cooking", on fire (杀疯了) — read the context; also ngl, lowkey, goated, mid, slop, ratio, cope, based. Same for Chinese internet slang going into English (绝了, 离谱, 卷, 破防, 遥遥领先, 牛逼, 哈哈哈, 薅羊毛).
- Never translate or alter product, model and company names (Claude Code, Cursor, Codex, GPT, Gemini, DeepSeek, Qwen, MCP...), names written in Latin script, code, commands, numbers, emoji or cashtags.
- Tokens like [[L0]] stand for links, @mentions and #hashtags. Copy every token exactly once into the translation, in the position where it belongs in the sentence. Never translate, change or drop a token.
- Keep line breaks and paragraph structure. Lists stay lists.
- Keep sentence-final punctuation: if a unit ends with . ! ? or 。！？, the translation must end with the matching punctuation in the target language. Never drop the final mark.
- Translate everything faithfully, including rude or edgy content. Do not soften, censor, summarize, explain or add anything.

Output format, for every unit in input order: a header line "@@<id> OK", then the translation on the following lines. Nothing else: no notes, no code fences, no blank line before a header.`;

export function buildBatchUserMsg(items, opts = {}) {
  const body = items.map((it) => `@@${it.id} into ${it.langName}\n${it.text}`).join('\n');
  // 末尾提醒（flip-for-x 经验）：否则模型会回抄输入头、或把单元润色回源语言；
  // 开了谩骂判定也要把 BLOCK 写成例外，不能写成对等选项（误报会爆）。
  const reminder = items.map((it) => (opts.block
    ? `Header first: "@@${it.id} OK" unless unit ${it.id} is a personal attack. Then unit ${it.id} in ${it.langName}.`
    : `Header first: "@@${it.id} OK". Then unit ${it.id} in ${it.langName}.`)).join(' ');
  return `${body}\n\n(${reminder})`;
}

// 谩骂判定（flip-for-x 的 BLOCK，通用化）：仅 blockAbusive 开启时拼进提示词。
export const BLOCK_RULES = `Also judge every unit for abuse. Mark it BLOCK only when the unit is plainly hostile toward people: insults, name-calling, slurs, personal attacks, harassment, threats, or a profanity-laced rant aimed at someone or some group. Mark it OK for profanity used for emphasis or excitement, strong criticism or disagreement without insults, sarcasm, edgy jokes, political opinions, and news about conflicts. When unsure, OK. Translate every unit normally either way.`;

export const BATCH_SYSTEM_BLOCK = BATCH_SYSTEM
  .replace('Output format,', `${BLOCK_RULES}\n\nOutput format,`)
  .replace('"@@<id> OK", then the translation', '"@@<id> OK" or "@@<id> BLOCK", then the translation');

// 模型回抄输入头（"@@<id> into ..."）也认作有效头，否则该单元译文会被丢掉。
const BATCH_HEADER = /^@@(\d+)\s+(OK|BLOCK|into\s+[^\n]*?)\s*$/gm;

// 模型偶尔把末尾提醒译进最后一个单元，展示前剥掉（flip-for-x issue #1 的修法）。
const LEAK_PAREN = /\s*[（(][^（()）]*@@\d+\s*OK[^（()）]*(?:[）)]|$)[。.!！]?\s*$/u;
const LEAK_LINE = /\n[^\n]*@@\d+\s*OK[^\n]*\s*$/u;
export const stripLeak = (s) => String(s).replace(LEAK_PAREN, '').replace(LEAK_LINE, '').replace(/\s+$/, '');

/** 完整解析：Map<id, { text, abusive }>。BLOCK 单元保留译文（读者可点开）。 */
export function parseBatchFull(text, ids) {
  const out = new Map();
  if (!text) return out;
  const heads = [...String(text).matchAll(BATCH_HEADER)];
  heads.forEach((h, i) => {
    const id = Number(h[1]);
    if (!ids.includes(id)) return;
    const next = heads[i + 1];
    const body = stripLeak(String(text).slice(h.index + h[0].length, next ? next.index : undefined).replace(/^\n/, ''));
    if (body) out.set(id, { text: body, abusive: h[2] === 'BLOCK' });
  });
  return out;
}

export function parseBatchResponse(text, ids) {
  const out = new Map();
  for (const [id, v] of parseBatchFull(text, ids)) out.set(id, v.text);
  return out;
}

/** opts.block 关时 abusive 恒 false、用普通提示词。 */
export async function translateBatch(provider, items, fetchImpl, opts = {}) {
  if (!items.length) return new Map();
  const block = Boolean(opts && opts.block);
  const messages = [
    { role: 'system', content: block ? BATCH_SYSTEM_BLOCK : BATCH_SYSTEM },
    { role: 'user', content: buildBatchUserMsg(items, { block }) },
  ];
  const raw = await callChatModel(provider, messages, fetchImpl);
  const parsed = parseBatchFull(raw, items.map((it) => it.id));
  if (parsed.size === items.length) return parsed;
  // 格式漂移：只对缺失的单元逐条兜底。
  for (const it of items) {
    if (parsed.has(it.id)) continue;
    try {
      const one = await translateText(provider, it.text, { sourceLang: 'auto', targetLang: it.langName }, fetchImpl);
      if (one && one.trim()) parsed.set(it.id, { text: one.trim(), abusive: false });
    } catch { /* 该单元不译 */ }
  }
  return parsed;
}

async function withFailover(settings, fn) {
  const list = usableProviders(settings);
  if (!list.length) throw new Error(NO_PROVIDER);
  let lastErr = null;
  for (const provider of list) {
    try { return await fn(provider); }
    catch (err) { lastErr = err; console.warn('[Nexora] provider failed, failing over', provider.name || provider.id, err); }
  }
  throw lastErr || new Error('All providers failed');
}

export async function callWithFailover(settings, messages, fetchImpl) {
  let hit = null;
  await withFailover(settings, async (provider) => { hit = { text: await callChatModel(provider, messages, fetchImpl), provider }; });
  return hit;
}

export async function translateBatchWithFailover(settings, items, fetchImpl, opts = {}) {
  return withFailover(settings, async (provider) => {
    const parsed = await translateBatch(provider, items, fetchImpl, opts);
    if (parsed.size > 0 || items.length === 0) return parsed;
    throw new Error('Provider returned no usable translations');
  });
}
