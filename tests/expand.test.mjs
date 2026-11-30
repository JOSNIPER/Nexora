// X (Twitter) truncated posts: with auto-translate on, "Show more"
// expanders are clicked first so the full text gets translated. If a
// block was already translated in truncated form, the content-change
// fingerprint makes the next incremental pass re-translate it whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://x.com/home' });
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.MutationObserver = dom.window.MutationObserver;

const T = await import('../src/features/translate/translate.js');
const { expandTruncatedPosts, translatePage, startAutoTranslate, stopAutoTranslate, restorePage } = T;

const settings = { translate: { engine: 'google', targetLang: 'zh-CN' } };

function fixture(html) {
  restorePage(document);
  document.body.innerHTML = html;
  return document;
}

// Google stub: echoes the query back as its "translation" so tests can
// see exactly which source text was sent.
function stubFetchEcho(counter) {
  globalThis.fetch = async (url) => {
    if (counter) counter.n += 1;
    const q = new URL(url).searchParams.get('q') || '';
    return { ok: true, json: async () => [[['译:' + q, 'src']]] };
  };
}

test('expand: testid expander and text-matched button are clicked once', () => {
  const doc = fixture(`
    <article data-testid="tweet">
      <div data-testid="tweetText">A long post that was truncated somewhere in the middle of it all</div>
      <button data-testid="tweet-text-show-more-link">Show more</button>
    </article>
    <article data-testid="tweet">
      <div data-testid="tweetText">Another truncated post from the timeline here</div>
      <button type="button">Show more</button>
      <button type="button">Follow</button>
    </article>`);
  let clicks = 0;
  doc.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { clicks += 1; }));
  assert.equal(expandTruncatedPosts(doc), 2, 'both expanders clicked, Follow untouched');
  assert.equal(clicks, 2);
  assert.equal(expandTruncatedPosts(doc), 0, 'already-clicked expanders are not clicked again');
  assert.equal(clicks, 2);
});

test('expand: host gate — other sites are never touched', () => {
  const fake = { location: { hostname: 'example.com' }, querySelectorAll: () => [] };
  assert.equal(expandTruncatedPosts(fake), 0);
  const fakeX = { location: { hostname: 'twitter.com' }, querySelectorAll: () => [] };
  assert.equal(expandTruncatedPosts(fakeX), 0, 'x/twitter hosts pass the gate (no candidates, no crash)');
});

test('expand: content change after translation re-translates the whole block', async () => {
  const doc = fixture('<p id="post">Truncated post text here</p><p id="stable">A stable paragraph that never changes at all.</p>');
  const counter = { n: 0 };
  stubFetchEcho(counter);
  const r1 = await translatePage(settings, doc, { incremental: true });
  assert.equal(r1.translated, 2);
  const callsAfterFirst = counter.n;
  assert.ok(callsAfterFirst >= 2);
  // The post expands in place: same element, longer text.
  doc.getElementById('post').textContent = 'Truncated post text here, plus the full remainder that was hidden behind the expander all along.';
  const r2 = await translatePage(settings, doc, { incremental: true });
  assert.equal(r2.translated, 1, 'only the changed block is re-translated');
  assert.equal(counter.n, callsAfterFirst + 1, 'the unchanged paragraph is not re-fetched');
  const clones = doc.querySelectorAll('[data-nexora-tr]');
  assert.equal(clones.length, 2, 'still exactly one clone per block');
  const postClone = [...clones].find((c) => c.textContent.includes('full remainder'));
  assert.ok(postClone, 'the new clone carries the translation of the full text');
  restorePage(doc);
});

test('expand: startAutoTranslate expands first, then translates the full text', async () => {
  const doc = fixture(`
    <article data-testid="tweet">
      <div data-testid="tweetText">Opening of a very long post that continues</div>
      <button data-testid="tweet-text-show-more-link">Show more</button>
    </article>`);
  const btn = doc.querySelector('[data-testid="tweet-text-show-more-link"]');
  btn.addEventListener('click', () => {
    doc.querySelector('[data-testid="tweetText"]').textContent = 'Full text of the long post, every last word of it included here.';
    btn.remove();
  });
  stubFetchEcho(null);
  const r = await startAutoTranslate(settings, doc);
  assert.ok(r.translated >= 1);
  const clone = doc.querySelector('[data-nexora-tr]');
  assert.ok(clone, 'translation rendered');
  assert.ok(clone.textContent.includes('every last word'), 'the FULL text was translated, not the truncated opening');
  stopAutoTranslate(doc);
});
