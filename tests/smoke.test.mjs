import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFromHtml } from '../src/features/ai/extractor.js';
import { blocksToMarkdown, blocksToHtml } from '../src/features/ai/export.js';
import { generateSelector, isSafeSelector } from '../src/features/hider/hider.js';
import { nextRate, toggleRate, clampRate, shouldIgnoreKeyEvent } from '../src/features/video/speed.js';
import { classifyResource, dedupeResources } from '../src/features/media/sniffer.js';
import { shouldSkipNode, chooseInsertMode } from '../src/features/translate/translate.js';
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
  const html = blocksToHtml([{ type: 'paragraph', text: '<b>not bold</b>' }], { title: 'T' });
  assert.match(html, /&lt;b&gt;not bold&lt;\/b&gt;/);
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

test('translate: insertion mode keeps flex/inline UI on one line', () => {
  assert.equal(chooseInsertMode({ hasInlineTop: false, containerDisplay: 'block', textLength: 80 }), 'block');
  assert.equal(chooseInsertMode({ hasInlineTop: true, containerDisplay: 'flex', textLength: 80 }), 'inline');
  assert.equal(chooseInsertMode({ hasInlineTop: true, containerDisplay: 'block', textLength: 4 }), 'inline');
  assert.equal(chooseInsertMode({ hasInlineTop: true, containerDisplay: 'block', textLength: 120 }), 'block');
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
});
