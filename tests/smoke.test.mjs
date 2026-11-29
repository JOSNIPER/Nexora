import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFromHtml } from '../src/features/ai/extractor.js';
import { blocksToMarkdown } from '../src/features/ai/export.js';
import { generateSelector, isSafeSelector } from '../src/features/hider/hider.js';
import { nextRate, toggleRate, clampRate, shouldIgnoreKeyEvent } from '../src/features/video/speed.js';
import { classifyResource, dedupeResources } from '../src/features/media/sniffer.js';
import { shouldSkipNode, needsTranslation, skeletonKey, stripTokenLiterals, dropStrayTokens, ensureFinalPunctuation, detectUnitLang, unitTargetFor, effectiveEngine, contrastRatio, readableColor, parseColor } from '../src/features/translate/translate.js';
import { normalizeMdmBase, buildPairBody, buildAddBody, mdmErrorZh, DEFAULT_MDM_BASE } from '../src/features/media/mdm.js';
import { parseBatchResponse, parseBatchFull, buildBatchUserMsg, stripLeak, callWithFailover, orderedProviders, languageName } from '../src/features/translate/providers.js';
import { toTraditional, toSimplified, convertScript, S2T_SIZE } from '../src/features/translate/zhconvert.js';
import { parseGtxResponse, googleTranslateUnit } from '../src/features/translate/google.js';
import { buildSummaryPrompt } from '../src/features/ai/ai.js';
import { DEFAULT_SETTINGS, mergeSettings, migrateSettings } from '../src/core/settings.js';

test('extractor: HTML -> structure keeps headings, paragraphs and list items', () => {
  const html = `<html><head><title>Sample Title</title></head><body>
    <h1>Sample Title</h1>
    <p>${'A meaningful paragraph with enough text. '.repeat(8)}</p>
    <h2>Section</h2>
    <ul><li>First item</li><li>Second item</li></ul>
  </body></html>`;
  const article = extractFromHtml(html, 'https://example.com/a');
  assert.equal(article.title, 'Sample Title');
  assert.ok(article.blocks.some((b) => b.type === 'heading' && b.level === 1));
  assert.ok(article.blocks.some((b) => b.type === 'paragraph'));
  assert.equal(article.blocks.filter((b) => b.type === 'list-item').length, 2);
  assert.equal(article.complete, true);
});

test('extractor: short page is flagged incomplete', () => {
  const article = extractFromHtml('<p>tiny</p>');
  assert.equal(article.complete, false);
  assert.match(article.completenessNote, /incomplete/i);
});

test('export: blocks -> Markdown', () => {
  const md = blocksToMarkdown([
    { type: 'heading', level: 2, text: 'Head' },
    { type: 'paragraph', text: 'Body text' },
    { type: 'list-item', text: 'Item one' },
    { type: 'image', src: 'https://example.com/x.png', alt: 'pic' },
    { type: 'table', rows: [['a', 'b'], ['1', '2']] },
  ], { title: 'Doc', sourceUrl: 'https://example.com' });
  assert.match(md, /^# Doc/m);
  assert.match(md, /^## Head/m);
  assert.match(md, /^- Item one/m);
  assert.match(md, /!\[pic\]\(https:\/\/example\.com\/x\.png\)/);
  assert.match(md, /\| a \| b \|/);
});

test('hider: selector generation from descriptor', () => {
  assert.equal(generateSelector({ tagName: 'DIV', id: 'ad-top', classList: [] }), '#ad-top');
  assert.equal(generateSelector({ tagName: 'SPAN', classList: ['price', 'big'] }), 'span.price.big');
  assert.equal(
    generateSelector({ tagName: 'P', classList: [], nthOfType: 2, parent: { tagName: 'DIV', id: 'main', classList: [] } }),
    '#main > p:nth-of-type(2)',
  );
});

test('hider: unsafe selectors are rejected', () => {
  assert.equal(isSafeSelector('div'), false);
  assert.equal(isSafeSelector('section'), false);
  assert.equal(isSafeSelector('*'), false);
  assert.equal(isSafeSelector(''), false);
  assert.equal(isSafeSelector('div.css-175oi2r'), true);
  assert.equal(isSafeSelector('#ad-top'), true);
  assert.equal(isSafeSelector('#main > p:nth-of-type(2)'), true);
});

test('speed: rate calculation, clamping and S toggle', () => {
  assert.equal(nextRate(1.0, 0.1), 1.1);
  assert.equal(nextRate(1.0, -0.1), 0.9);
  assert.equal(nextRate(4.0, 0.1), 4.0);
  assert.equal(nextRate(0.1, -0.1), 0.1);
  assert.equal(clampRate(1.25), 1.3);
  assert.deepEqual(toggleRate(1.5, 1.0), { rate: 1.0, lastRate: 1.5 });
  assert.deepEqual(toggleRate(1.0, 1.5), { rate: 1.5, lastRate: 1.5 });
  assert.equal(shouldIgnoreKeyEvent({ tagName: 'INPUT', isContentEditable: false }), true);
  assert.equal(shouldIgnoreKeyEvent({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(shouldIgnoreKeyEvent({ tagName: 'DIV', isContentEditable: false }), false);
});

test('sniffer: classify and dedupe media resources', () => {
  assert.deepEqual(classifyResource('https://cdn.example.com/v.mp4?x=1').format, 'mp4');
  assert.equal(classifyResource('https://cdn.example.com/list.m3u8').kind, 'stream');
  assert.equal(classifyResource('https://cdn.example.com/manifest.mpd').format, 'dash');
  assert.equal(classifyResource('https://example.com/page.html'), null);
  assert.equal(classifyResource('blob:https://example.com/abc'), null);
  assert.equal(dedupeResources(['https://a.com/v.mp4', 'https://a.com/v.mp4', 'https://a.com/a.mp3']).length, 2);
  const yt = classifyResource('https://rr1.googlevideo.com/videoplayback?expire=1&mime=video%2Fmp4&itag=137');
  assert.equal(yt.kind, 'stream');
  assert.equal(yt.format, 'mp4');
  assert.equal(classifyResource('https://cdn.example.com/play?file=x.m3u8&token=1').kind, 'stream');
});

test('translate: skip rules', () => {
  assert.equal(shouldSkipNode({ tagName: 'CODE', text: 'x' }), true);
  assert.equal(shouldSkipNode({ tagName: 'PRE', text: 'x' }), true);
  assert.equal(shouldSkipNode({ tagName: 'P', text: 'hello' }), false);
  assert.equal(shouldSkipNode({ tagName: 'P', text: '   ' }), true);
  assert.equal(shouldSkipNode({ tagName: 'P', text: 'hi', alreadyTranslated: true }), true);
  assert.equal(shouldSkipNode({ tagName: 'SPAN', text: '译文', inTranslation: true }), true);
});

test('translate v2: direction check, skeleton key and batch parsing', () => {
  assert.equal(needsTranslation('Hello world, this is a post', 'zh-CN', 'en'), true);
  assert.equal(needsTranslation('这是一条中文帖子，讲的是技术', 'zh-CN', 'zh'), false);
  assert.equal(needsTranslation('これはテストです、よろしく', 'zh-CN', ''), false);
  assert.equal(needsTranslation('这条帖子需要翻译成英文看看', 'en', 'zh'), true);
  assert.equal(needsTranslation('Already English text here', 'en', 'en'), false);
  assert.equal(skeletonKey('see [[L0]] and @user #tag https://x.com/a'), 'seeand');
  const parsed = parseBatchResponse('@@0 OK\n你好世界\n@@1 OK\n第二段译文', [0, 1]);
  assert.equal(parsed.get(0), '你好世界');
  assert.equal(parsed.get(1), '第二段译文');
});

test('providers: failover follows list order', async () => {
  const settings = { translate: { providers: [
    { id: 'p1', name: 'bad', baseURL: 'https://bad.example/v1', apiKey: 'k1', model: 'm' },
    { id: 'p2', name: 'good', baseURL: 'https://good.example/v1', apiKey: 'k2', model: 'm' },
  ], activeProviderId: 'p1' } };
  assert.deepEqual(orderedProviders(settings).map((x) => x.id), ['p1', 'p2']);
  const fetchImpl = async (url) => {
    if (url.startsWith('https://bad.example')) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'from-good' } }] }) };
  };
  const r = await callWithFailover(settings, [{ role: 'user', content: 'x' }], fetchImpl);
  assert.equal(r.text, 'from-good');
  assert.equal(r.provider.id, 'p2');
});

test('providers: batch protocol hardening (flip-for-x prompts)', () => {
  // Echoed input headers are accepted instead of dropping the unit.
  const echoed = parseBatchResponse('@@0 into Simplified Chinese\n你好世界\n@@1 OK\n第二段', [0, 1]);
  assert.equal(echoed.get(0), '你好世界');
  assert.equal(echoed.get(1), '第二段');
  // A translated copy of the trailing reminder is stripped from the last unit.
  const leaked = parseBatchResponse('@@0 OK\n正文内容（Header first: "@@0 OK". Then unit 0 in Simplified Chinese.）', [0]);
  assert.equal(leaked.get(0), '正文内容');
  assert.equal(stripLeak('abc\nHeader first: "@@3 OK" then unit 3'), 'abc');
  // The user message carries the per-unit reminder trailer.
  const msg = buildBatchUserMsg([{ id: 0, text: 'Hello', langName: 'Simplified Chinese' }]);
  assert.match(msg, /^@@0 into Simplified Chinese\nHello/);
  assert.match(msg, /Header first: "@@0 OK"\. Then unit 0 in Simplified Chinese\./);
});

test('translate: token literals never survive to the reader', () => {
  assert.equal(stripTokenLiterals('[[L0]][[L1]]已关注 [[L12]] 正文'), '已关注  正文');
  assert.equal(stripTokenLiterals('no tokens here'), 'no tokens here');
  assert.equal(dropStrayTokens('a [[L0]] b [[L2]] c', 1), 'a [[L0]] b  c');
  assert.equal(dropStrayTokens('a [[L0]] b [[L1]] c', 2), 'a [[L0]] b [[L1]] c');
});



test('translate: dropped final punctuation is restored (user-reported)', () => {
  // The reported case: source ends with a period, model drops it.
  assert.equal(ensureFinalPunctuation('The records raise a serious question.', '这些记录提出了一个严肃的问题', 'zh-CN'), '这些记录提出了一个严肃的问题。');
  // Already punctuated -> untouched.
  assert.equal(ensureFinalPunctuation('The records raise a serious question.', '这些记录提出了一个严肃的问题。', 'zh-CN'), '这些记录提出了一个严肃的问题。');
  assert.equal(ensureFinalPunctuation('Is this real?', '这是真的吗', 'zh-CN'), '这是真的吗？');
  assert.equal(ensureFinalPunctuation('Watch out!', '小心', 'zh-CN'), '小心！');
  // Closing quote after the mark still counts as punctuated.
  assert.equal(ensureFinalPunctuation('He said "stop."', '他说"停。"', 'zh-CN'), '他说"停。"');
  // Source without sentence-final punctuation -> translation left alone.
  assert.equal(ensureFinalPunctuation('Post your reply', '发表你的回复', 'zh-CN'), '发表你的回复');
  assert.equal(ensureFinalPunctuation('Breaking news:', '突发新闻', 'zh-CN'), '突发新闻');
  // Into English: CJK marks become Latin marks.
  assert.equal(ensureFinalPunctuation('这条帖子需要翻译。', 'This post needs translating', 'en'), 'This post needs translating.');
  assert.equal(ensureFinalPunctuation('真的吗？', 'Really', 'en'), 'Really?');
  // Ellipsis.
  assert.equal(ensureFinalPunctuation('And then…', '然后', 'zh-CN'), '然后……');
  // End-to-end with the batch parser, exactly as runBatch composes them:
  const parsed = parseBatchResponse('@@0 OK\n这些记录提出了一个严肃的问题\n@@1 OK\n第二段也没有句号', [0, 1]);
  assert.equal(ensureFinalPunctuation('The records raise a serious question.', parsed.get(0), 'zh-CN'), '这些记录提出了一个严肃的问题。');
  assert.equal(ensureFinalPunctuation('Second one ends here.', parsed.get(1), 'zh-CN'), '第二段也没有句号。');
});

test('ai: summary prompt pins the output language to the translate target', () => {
  assert.equal(languageName('zh-CN'), 'Simplified Chinese');
  assert.equal(languageName('en'), 'English');
  assert.match(buildSummaryPrompt('body text', true, 'English'), /Write the whole summary in English/);
  assert.match(buildSummaryPrompt('body text', true), /Write the whole summary in Simplified Chinese/);
});

test('manifest: panel is a right side panel, not a popup', async () => {
  const { readFile } = await import('node:fs/promises');
  const m = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(m.side_panel.default_path, 'src/ui/popup.html');
  assert.ok(m.permissions.includes('sidePanel'));
  assert.equal(m.action.default_popup, undefined);
});

test('translate: per-unit direction decisions (flip-style switches)', () => {
  assert.equal(detectUnitLang('Hello world this is a post', ''), 'en');
  assert.equal(detectUnitLang('这是一条中文帖子', ''), 'zh');
  assert.equal(detectUnitLang('これはテストです', ''), 'ja');
  const cfg = { targetLang: 'zh-CN', directions: { toTarget: true, fromTarget: false } };
  assert.deepEqual(unitTargetFor('Hello world this is a post', '', cfg), { code: 'zh-CN', name: 'Simplified Chinese' });
  assert.equal(unitTargetFor('这是一条中文帖子', '', cfg), null); // already Chinese, reverse off
  assert.deepEqual(unitTargetFor('这是一条中文帖子', '', { ...cfg, directions: { toTarget: true, fromTarget: true } }), { code: 'en', name: 'English' });
  assert.equal(unitTargetFor('Hello world this is a post', '', { ...cfg, directions: { toTarget: false, fromTarget: false } }), null);
  // Japanese is foreign content for a Chinese target now (script detection separates it).
  assert.deepEqual(unitTargetFor('これはテストです', '', cfg), { code: 'zh-CN', name: 'Simplified Chinese' });
});

test('translate: abuse verdicts parse from BLOCK headers', () => {
  const full = parseBatchFull('@@0 OK\n正常内容\n@@1 BLOCK\n谩骂内容', [0, 1]);
  assert.equal(full.get(0).abusive, false);
  assert.equal(full.get(0).text, '正常内容');
  assert.equal(full.get(1).abusive, true);
  assert.equal(full.get(1).text, '谩骂内容');
  const msg = buildBatchUserMsg([{ id: 1, text: 'x', langName: 'English' }], { block: true });
  assert.match(msg, /unless unit 1 is a personal attack/);
});

test('zhconvert: simplified <-> traditional common pairs', () => {
  assert.ok(S2T_SIZE > 400);
  assert.equal(toTraditional('这是中国的一个测试'), '這是中國的一個測試');
  assert.equal(toSimplified('這是中國的一個測試'), '这是中国的一个测试');
  assert.equal(convertScript('学习汉语', 'trad'), '學習漢語');
  assert.equal(convertScript('學習漢語', 'simp'), '学习汉语');
  assert.equal(convertScript('学习汉语', 'off'), '学习汉语');
});

test('google engine: gtx response parsing and token-safe unit translation', async () => {
  assert.equal(parseGtxResponse([[['你好', 'Hello', null, null, 1], ['世界', 'world', null, null, 1]], null, 'en']), '你好世界');
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams.get('q');
    return { ok: true, status: 200, json: async () => [[[q.trim() === 'Hello' ? '你好 ' : '链接', q]]] };
  };
  const out = await googleTranslateUnit('Hello [[L0]]', 'zh-CN', fetchImpl, new Map());
  assert.equal(out, '你好 [[L0]]');
  assert.equal(effectiveEngine({ translate: { engine: 'google' } }), 'google');
  assert.equal(effectiveEngine({ translate: {} }), 'google'); // no providers -> keyless default
  assert.equal(effectiveEngine({ translate: { providers: [{ id: 'a', baseURL: 'https://x/v1', apiKey: 'k', model: 'm' }] } }), 'ai');
});





test('translate: translation color can never blend into the background', () => {
  assert.deepEqual(parseColor('rgb(15, 20, 25)'), [15, 20, 25, 1]);
  assert.deepEqual(parseColor('rgba(0, 0, 0, 0.5)'), [0, 0, 0, 0.5]);
  assert.ok(contrastRatio('rgb(0, 0, 0)', 'rgb(255, 255, 255)') > 20);
  assert.ok(contrastRatio('rgb(145, 152, 161)', 'rgb(13, 17, 23)') > 4); // GitHub dark muted on canvas
  // The X/GitHub failure: container ink sampled on a dark page.
  assert.equal(readableColor('rgb(15, 20, 25)', 'rgb(0, 0, 0)'), 'rgb(233, 235, 238)');
  // Light text sampled on a light page flips dark.
  assert.equal(readableColor('rgb(240, 240, 240)', 'rgb(255, 255, 255)'), 'rgb(17, 20, 24)');
  // A readable pair passes through untouched.
  assert.equal(readableColor('rgb(145, 152, 161)', 'rgb(13, 17, 23)'), 'rgb(145, 152, 161)');
  assert.equal(readableColor('rgb(31, 35, 40)', 'rgb(255, 255, 255)'), 'rgb(31, 35, 40)');
});

test('mdm: pairing and add request shapes, error wording', () => {
  assert.equal(normalizeMdmBase(''), DEFAULT_MDM_BASE);
  assert.equal(normalizeMdmBase('127.0.0.1:8463/'), 'https://127.0.0.1:8463');
  assert.equal(normalizeMdmBase('https://192.168.1.9:8463/'), 'https://192.168.1.9:8463');
  assert.deepEqual(buildPairBody('12 34 56 78'), { code: '12345678', name: 'Nexora' });
  assert.deepEqual(buildAddBody('https://www.youtube.com/watch?v=x'), { url: 'https://www.youtube.com/watch?v=x', start: true });
  assert.match(mdmErrorZh(0, null), /连不上/);
  assert.match(mdmErrorZh(401, null), /配对失效/);
  assert.match(mdmErrorZh(400, { error: 'bad-address' }), /bad-address/);
});

test('settings: defaults and deep merge', () => {
  assert.equal(DEFAULT_SETTINGS.videoSpeed.keys.decrease, 'a');
  assert.equal(DEFAULT_SETTINGS.videoSpeed.keys.increase, 'd');
  assert.equal(DEFAULT_SETTINGS.features.aiSummary, true);
  assert.equal(DEFAULT_SETTINGS.features.clip, true);
  const migrated = migrateSettings({ features: { ai: false } });
  assert.equal(migrated.features.aiSummary, false);
  assert.equal(migrated.features.clip, false);
  assert.equal('ai' in migrated.features, false);
  const merged = mergeSettings(structuredClone(DEFAULT_SETTINGS), { translate: { targetLang: 'en' } });
  assert.equal(merged.translate.targetLang, 'en');
  assert.equal(merged.translate.mode, 'bilingual');
  assert.deepEqual(DEFAULT_SETTINGS.translate.autoSites, []);
  assert.equal(DEFAULT_SETTINGS.translate.toggleKey, 'f');
  const withSite = mergeSettings(structuredClone(DEFAULT_SETTINGS), { translate: { autoSites: ['x.com'] } });
  assert.deepEqual(withSite.translate.autoSites, ['x.com']);
});
