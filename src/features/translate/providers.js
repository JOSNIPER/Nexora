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

const LANG_NAMES = { 'zh-CN': 'Simplified Chinese', zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean' };

/** Display name of a language code, for prompts that must name the output language. */
export function languageName(code) {
  return LANG_NAMES[code] || code || 'Simplified Chinese';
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
    { role: 'system', content: `You are a translation engine. Translate from ${sourceLang} to ${targetLang}. Write the way a native speaker would: natural, no translationese, same register as the source. Never translate or alter product, model and company names, code, commands, numbers or emoji. Keep line breaks. Translate faithfully, including rude content; do not soften or explain. Output only the translation.` },
    { role: 'user', content: String(text || '') },
  ];
  return callChatModel(provider, messages, fetchImpl);
}

/*
 * Batch translation protocol + prompts, adapted from flip-for-x
 * (MIT, alchaincyf/flip-for-x; see docs/LICENSE_AUDIT.md): its READ_SYSTEM
 * native-style rules, slang-by-meaning handling and header discipline,
 * generalized from X posts to arbitrary web pages and stripped of its
 * X-only abuse-moderation (BLOCK) feature, which Nexora does not have.
 * Many units go in one request, each headed "@@<id> into <language>";
 * the model answers with "@@<id> OK" headers followed by each
 * translation. Links, @mentions and #hashtags travel as [[L<n>]] tokens
 * and must be copied verbatim.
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
  // Trailing reminder, flip-for-x style: models otherwise echo the input
  // headers or "polish" a unit into its own language (their 60-case test:
  // format errors 17/60 -> 0/60, wrong-language 37/60 -> 8/60). With
  // abuse judging on, BLOCK is phrased as the exception, never as an
  // equal option — flip-for-x measured a false-positive explosion
  // otherwise (16/16 normal posts flagged).
  const reminder = items.map((it) => (opts.block
    ? `Header first: "@@${it.id} OK" unless unit ${it.id} is a personal attack. Then unit ${it.id} in ${it.langName}.`
    : `Header first: "@@${it.id} OK". Then unit ${it.id} in ${it.langName}.`)).join(' ');
  return `${body}\n\n(${reminder})`;
}

// Abuse judging (flip-for-x's BLOCK feature, generalized): only used
// when the user enables blockAbusive; the default prompt never mentions
// BLOCK so ordinary runs are unaffected.
export const BLOCK_RULES = `Also judge every unit for abuse. Mark it BLOCK only when the unit is plainly hostile toward people: insults, name-calling, slurs, personal attacks, harassment, threats, or a profanity-laced rant aimed at someone or some group. Mark it OK for profanity used for emphasis or excitement, strong criticism or disagreement without insults, sarcasm, edgy jokes, political opinions, and news about conflicts. When unsure, OK. Translate every unit normally either way.`;

export const BATCH_SYSTEM_BLOCK = BATCH_SYSTEM
  .replace('Output format,', `${BLOCK_RULES}\n\nOutput format,`)
  .replace('"@@<id> OK", then the translation', '"@@<id> OK" or "@@<id> BLOCK", then the translation');

// Also accept a model echoing the input header ("@@<id> into ...") as a
// valid header, otherwise that unit's translation would be thrown away.
const BATCH_HEADER = /^@@(\d+)\s+(OK|BLOCK|into\s+[^\n]*?)\s*$/gm;

// Models occasionally translate the trailing reminder into the last
// unit's body; strip it before display (flip-for-x issue #1 fix).
const LEAK_PAREN = /\s*[（(][^（()）]*@@\d+\s*OK[^（()）]*(?:[）)]|$)[。.!！]?\s*$/u;
const LEAK_LINE = /\n[^\n]*@@\d+\s*OK[^\n]*\s*$/u;
export const stripLeak = (s) => String(s).replace(LEAK_PAREN, '').replace(LEAK_LINE, '').replace(/\s+$/, '');

/** Full parse: Map<id, { text, abusive }>. BLOCK units keep their translation (the reader can reveal them). */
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

/**
 * Returns Map<id, { text, abusive }>. With opts.block off, abusive is
 * always false and the plain prompt is used.
 */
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
  // Format drift: fall back to one-by-one for the missing units only.
  for (const it of items) {
    if (parsed.has(it.id)) continue;
    try {
      const one = await translateText(provider, it.text, { sourceLang: 'auto', targetLang: it.langName }, fetchImpl);
      if (one && one.trim()) parsed.set(it.id, { text: one.trim(), abusive: false });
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

export async function translateBatchWithFailover(settings, items, fetchImpl, opts = {}) {
  const list = usableProviders(settings);
  if (!list.length) throw new Error('还没配翻译服务：先去设置页填接口地址、模型和 API Key。');
  let lastErr = null;
  for (const provider of list) {
    try {
      const parsed = await translateBatch(provider, items, fetchImpl, opts);
      if (parsed.size > 0 || items.length === 0) return parsed;
      lastErr = new Error('Provider returned no usable translations');
    } catch (err) {
      lastErr = err;
      console.warn('[Nexora] batch provider failed, failing over', provider.name || provider.id, err);
    }
  }
  throw lastErr || new Error('All providers failed');
}
