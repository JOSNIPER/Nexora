// Loading spinner + translation badge: while a unit waits for its
// translation, a spinner sits at the end of where the translation will
// appear; once rendered, the translation carries a small light badge.
// Failure and restore paths must never leave a spinner behind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://example.com/' });
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.NodeFilter = dom.window.NodeFilter;

const T = await import('../src/features/translate/translate.js');
const { translatePage, restorePage, showLoading, hideLoading } = T;

const GTX = [[['译文内容，完整一句。', 'source text']], null, 'en'];
const settings = { translate: { engine: 'google', targetLang: 'zh-CN' } };
const flush = () => new Promise((r) => setTimeout(r, 0));

function fixture(html) {
  restorePage(document);
  document.body.innerHTML = html;
  return document;
}

test('loading: spinner at the end of the unit while pending, badge after render', async () => {
  const doc = fixture('<p id="a">Been a customer for over twenty years.</p><p id="b">Getting screwed by the high fees lately.</p>');
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) await gate;
    return { ok: true, json: async () => GTX };
  };
  const p = translatePage(settings, doc);
  await flush(); await flush();
  const spinners = doc.querySelectorAll('[data-nexora-loading]');
  assert.ok(spinners.length >= 1, 'at least one spinner while the first request is in flight');
  for (const sp of spinners) {
    assert.equal(sp.parentElement.tagName, 'P', 'spinner sits inside the unit element');
    assert.equal(sp.parentElement.lastElementChild, sp, 'spinner is at the last position');
  }
  assert.equal(doc.querySelectorAll('style[data-nexora-fx]').length, 0, 'no stylesheet is injected into the page');
  release();
  const r = await p;
  assert.ok(r.translated >= 1);
  assert.equal(doc.querySelectorAll('[data-nexora-loading]').length, 0, 'no spinner left after render');
  const trs = doc.querySelectorAll('[data-nexora-tr]');
  assert.ok(trs.length >= 1);
  for (const tr of trs) {
    const badge = tr.querySelector(':scope > .nexora-badge');
    assert.ok(badge, 'translation carries the badge');
    assert.equal(badge.textContent, '译');
    assert.equal(tr.lastElementChild, badge, 'badge is at the end of the translation');
  }
  restorePage(doc);
  assert.equal(doc.querySelectorAll('[data-nexora-badge]').length, 0, 'restore removes badges with translations');
  assert.equal(doc.querySelectorAll('[data-nexora-loading]').length, 0);
});

test('loading: overlapping translate runs never render a unit twice', async () => {
  const doc = fixture('<p>First paragraph of the overlap test page.</p><p>Second paragraph of the overlap test page.</p>');
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls <= 2) await gate;
    return { ok: true, json: async () => GTX };
  };
  // Auto-start pass and a manual/observer pass fired at the same time.
  const p1 = translatePage(settings, doc, { incremental: true });
  const p2 = translatePage(settings, doc, { incremental: true });
  await flush();
  release();
  await Promise.all([p1, p2]);
  assert.equal(doc.querySelectorAll('[data-nexora-tr]').length, 2, 'each paragraph translated exactly once');
  assert.equal(doc.querySelectorAll('[data-nexora-badge]').length, 2);
  assert.equal(doc.querySelectorAll('[data-nexora-loading]').length, 0);
  restorePage(doc);
});

test('loading: failed requests leave no spinner behind', async () => {
  const doc = fixture('<p>Some English paragraph that will fail to translate.</p>');
  globalThis.fetch = async () => { throw new Error('network down'); };
  // v0.1.36 契约：全部请求失败必须 reject 给调用方（面板才能报错），
  // 不再假装成功 resolve；加载圈仍须在 finally 里清干净。
  await assert.rejects(() => translatePage(settings, doc), /network down/);
  assert.equal(doc.querySelectorAll('[data-nexora-loading]').length, 0, 'spinner cleaned up on failure');
});

test('loading: rendered clone carries the badge at its end', async () => {
  const doc = fixture('<p id="x">Replace mode paragraph for badge check.</p>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  await translatePage({ translate: { engine: 'google', targetLang: 'zh-CN' } }, doc);
  const clone = doc.querySelector('[data-nexora-tr]');
  assert.ok(clone, 'replace clone rendered');
  const badge = clone.querySelector(':scope > .nexora-badge');
  assert.ok(badge && badge.textContent === '译');
  assert.equal(clone.lastElementChild, badge);
  restorePage(doc);
});

test('loading: spinner works inside a shadow root without any injected stylesheet', () => {
  const doc = fixture('<div id="host"></div>');
  const host = doc.getElementById('host');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<p id="s">Shadow paragraph text.</p>';
  const p = root.querySelector('#s');
  const unit = { el: p };
  showLoading(unit);
  const sp = root.querySelector('[data-nexora-loading]');
  assert.ok(sp, 'spinner inside shadow tree');
  assert.equal(p.lastElementChild, sp);
  assert.ok(sp.querySelector('svg'), 'spinner is a self-contained SVG (no stylesheet needed)');
  assert.equal(root.querySelectorAll('style').length, 0, 'no style element added to the shadow root');
  hideLoading(unit);
  assert.equal(root.querySelectorAll('[data-nexora-loading]').length, 0);
});

test('loading: English text under a zh-CN lang ancestor still translates (Reddit case)', async () => {
  // The user's Reddit UI is Chinese, so <html lang="zh-CN"> wraps English
  // posts. The inherited lang attribute once classified every unit as
  // "already Chinese" and the whole page silently translated zero units.
  const doc = fixture('<div lang="zh-CN"><p>Been a customer for over twenty years, getting screwed by the high fees.</p><p>Maybe in the New Year I should finally switch to another bank.</p></div>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(settings, doc);
  assert.equal(r.translated, 2);
  assert.equal(doc.querySelectorAll('[data-nexora-tr]').length, 2);
  restorePage(doc);
});

test('loading: turning auto off mid-flight drops the in-flight results (toggle race)', async () => {
  const doc = fixture('<p>First mid-flight paragraph for the stop race check.</p><p>Second mid-flight paragraph for the stop race check.</p>');
  let release;
  const gate = new Promise((r) => { release = r; });
  globalThis.fetch = async () => { await gate; return { ok: true, json: async () => GTX }; };
  const p = T.startAutoTranslate(settings, doc);
  await flush(); await flush();
  assert.equal(T.isAutoActive(), true, 'auto is on while the first pass is still running');
  // 用户在首遍还没跑完时点关：还原之后，在途结果不许再把译文刷回来。
  T.stopAutoTranslate(doc);
  release();
  await p;
  assert.equal(doc.querySelectorAll('[data-nexora-tr]').length, 0, 'nothing renders after stop');
  assert.equal(doc.querySelectorAll('[data-nexora-loading]').length, 0, 'no spinner left');
  assert.equal(T.isAutoActive(), false);
});

test('loading: an auto pass queued before stop is a no-op', async () => {
  const doc = fixture('<p>A paragraph that a stale queued pass must never touch.</p>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await T.translatePage(settings, doc, { incremental: true, autoPass: true });
  assert.equal(r.translated, 0, 'auto pass refuses to run while auto is off');
  assert.equal(doc.querySelectorAll('[data-nexora-tr]').length, 0);
  restorePage(doc);
});
