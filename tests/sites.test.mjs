// Site-shape stress: many website DOM patterns x both display modes.
// 对照 (bilingual): original stays visible, exactly one translation right
// after it. 覆盖 (replace): original hidden, translation in place. Both:
// no token leaks, no nesting, restore leaves no residue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.NodeFilter = dom.window.NodeFilter;

const { collectUnits, extractUnit, renderBlockUnit, renderInlineUnit, restorePage, allRoots } =
  await import('../src/features/translate/translate.js');

function fakeTranslate(text) {
  const tokens = text.match(/\[\[L\d+\]\]/g) || [];
  return '译文内容，完整一句。' + tokens.join('');
}

function fullPass(doc, mode) {
  const units = collectUnits(doc);
  let blocks = 0; let inlines = 0;
  for (const u of units) {
    const { text, links } = extractUnit(u.el);
    if (!text || text.trim().length < 2) continue;
    if (u.tier === 'inline') { renderInlineUnit({ ...u, links }, fakeTranslate(text)); inlines += 1; }
    else { renderBlockUnit({ ...u, links }, fakeTranslate(text), mode); blocks += 1; }
  }
  return { units, blocks, inlines };
}

function checkShape(name, html, mode) {
  restorePage(document);
  document.body.innerHTML = html;
  const before = document.body.innerHTML;
  const { units, blocks } = fullPass(document, mode);
  assert.ok(blocks >= 2, `${name}/${mode}: expected several block units, got ${blocks}`);
  for (const a of units) for (const b of units) {
    if (a !== b && a.el !== b.el) assert.ok(!a.el.contains(b.el), `${name}/${mode}: units nest`);
  }
  for (const root of allRoots(document)) {
    root.querySelectorAll('[data-nexora-tr]').forEach((el) => {
      assert.ok(!el.textContent.includes('[[L'), `${name}/${mode}: token leak`);
      assert.ok(el.textContent.includes('译文内容'), `${name}/${mode}: translation body missing`);
    });
  }
  if (mode === 'bilingual') {
    document.querySelectorAll('[data-nexora-orig]').forEach((el) =>
      assert.fail(`${name}/bilingual: original must not be hidden`));
    // Placement: every bilingual translation lives INSIDE its original
    // element (never a sibling clone, never nested in another translation).
    document.querySelectorAll('[data-nexora-tr]').forEach((el) => {
      assert.ok(el.parentElement && !el.parentElement.hasAttribute('data-nexora-tr'),
        `${name}/bilingual: translation must sit inside the original, unnested`);
    });
  } else {
    const hidden = document.querySelectorAll('[data-nexora-orig]');
    assert.equal(hidden.length, blocks, `${name}/replace: every block original hidden`);
    hidden.forEach((el) => assert.equal(el.style.display, 'none', `${name}/replace: original display`));
  }
  restorePage(document);
  assert.equal(document.body.innerHTML, before, `${name}/${mode}: restore must be exact`);
  assert.equal(document.querySelectorAll('[data-nexora-tr], [data-nexora-orig], [data-nexora-repl]').length, 0,
    `${name}/${mode}: restore residue`);
}

const SITES = {
  wikipedia: `<h1>Photosynthesis</h1>
    <div><ul><li><a href="#s1">1 Overview of the process</a></li><li><a href="#s2">2 History of discovery</a></li></ul></div>
    <p>Photosynthesis is a biological process used by many cellular organisms to convert light energy into chemical energy, see <a href="/wiki/Leaf">leaf structure</a> for the anatomical details involved.</p>
    <p>In most cases, oxygen is released as a waste product. Photosynthesis is largely responsible for producing and maintaining the oxygen content of the Earth atmosphere over geological time.</p>
    <table><tr><th>Organism</th><th>Main pigment</th></tr><tr><td>Land plants</td><td>Chlorophyll a and b</td></tr></table>`,

  github: `<div style="background:#0d1117;color:#e6edf3">
    <div style="display:flex"><span>WRM-FW / Nexora</span><span>Public repository</span><button type="button">Star this project</button></div>
    <table><tr><td>src</td><td>Rewrite the whole extension on the current spec</td></tr>
    <tr><td>tests</td><td>Add DOM level coverage for shadow trees</td></tr></table>
    <article><h2>About this project</h2>
    <p>A Chromium extension that translates pages, speeds up videos and hides distracting elements, with every setting stored locally on your own machine.</p>
    <pre><code>npm test -- --watch=false</code></pre></article></div>`,

  youtube: `<h1>LoongServe: Efficiently Serving Long-Context Large Language Models</h1>
    <div style="display:flex"><span>Paper Explained</span><span>128K subscribers</span><div role="button"><span>Subscribe</span></div></div>
    <div><p>This video walks through elastic sequence parallelism and why disaggregated prefill changes the serving cost curve for long prompts in production clusters.</p></div>
    <div><div style="display:flex"><span>@inference_fan</span></div><p>The section on KV cache eviction finally made the tradeoffs click for me, great explanation overall.</p></div>
    <div><div style="display:flex"><span>@serving_daily</span></div><p>Would love a follow up comparing this against plain tensor parallelism on the same hardware.</p></div>`,

  news: `<h1>Central banks signal a slower path for rate cuts this year</h1>
    <div><span>By Jane Reporter</span> <span>Updated 12 minutes ago</span></div>
    <p><strong>Markets fell sharply on Tuesday</strong> after officials warned that inflation remains stubborn, pushing traders to unwind bets on early easing across major economies.</p>
    <p>The comments mark a shift from last month, when policymakers had hinted that borrowing costs could start falling as soon as the spring quarter.</p>
    <blockquote><p>We need to see a sustained run of softer data before anyone should relax.</p></blockquote>
    <ul><li><a href="/a">Why bond yields are climbing again</a></li><li><a href="/b">What the decision means for mortgages</a></li></ul>`,

  product: `<h1>Trail Runner Pro — Lightweight Road Shoes</h1>
    <div><span>$129.99</span> <span>Free shipping over fifty dollars</span></div>
    <ul><li>Breathable engineered mesh upper keeps feet cool</li><li>High rebound foam midsole for daily training miles</li><li>Durable rubber outsole with multi surface grip</li></ul>
    <div style="display:flex"><button type="button">Add to cart now</button><button type="button">Buy it immediately</button></div>
    <table><tr><td>Weight</td><td>240 grams per shoe</td></tr><tr><td>Drop</td><td>8 millimeters heel to toe</td></tr></table>`,

  qa: `<h2>Why does my fetch request fail with a CORS error in the browser?</h2>
    <div><p>I am calling an API from my page and the console shows a blocked request. The same call works fine from curl, so the server itself seems healthy and reachable.</p>
    <pre><code>fetch('https://api.example.com/data')</code></pre>
    <p>Any idea what configuration I am missing on the client side here?</p></div>
    <div><p>The server must send an Access-Control-Allow-Origin header matching your origin. Browsers enforce this because the request carries your credentials and ambient authority.</p></div>
    <div style="display:flex"><span>javascript</span><span>cors</span><span>fetch-api</span></div>`,

  docs: `<div style="display:flex">
    <nav><ul><li>Getting started guide</li><li>Configuration reference</li><li>Deployment checklist</li></ul></nav>
    <main><h2>Configuring the cache layer</h2>
    <p>Set the <code>cache.ttl</code> option to control how long rendered fragments stay warm between deploys, and pair it with <code>cache.stale</code> for graceful degradation during outages.</p>
    <p>Changes take effect on the next worker restart. Existing entries are not invalidated automatically, so plan a manual purge for breaking schema updates.</p></main></div>`,
};

for (const [name, html] of Object.entries(SITES)) {
  test(`sites: ${name} — bilingual`, () => checkShape(name, html, 'bilingual'));
  test(`sites: ${name} — replace`, () => checkShape(name, html, 'replace'));
}

test('sites: mode switch sequence leaves zero residue', () => {
  restorePage(document);
  document.body.innerHTML = SITES.news;
  const before = document.body.innerHTML;
  fullPass(document, 'bilingual');
  restorePage(document);
  fullPass(document, 'replace');
  restorePage(document);
  assert.equal(document.body.innerHTML, before);
  fullPass(document, 'bilingual');
  assert.ok(document.querySelectorAll('[data-nexora-tr]').length >= 2);
  restorePage(document);
  assert.equal(document.body.innerHTML, before);
});

test('sites: inline buttons are replaced, never glued, in both modes', () => {
  for (const mode of ['bilingual', 'replace']) {
    restorePage(document);
    document.body.innerHTML = '<div style="display:flex"><div><span>Some channel name here</span></div><div role="button"><span>Subscribe</span></div></div><p>A paragraph with enough English text to translate in this mode.</p>';
    fullPass(document, mode);
    const btnText = [...document.querySelectorAll('span')].map((s) => s.textContent).join('|');
    assert.ok(!(btnText.includes('Subscribe') && btnText.includes('译文内容，完整一句。') && btnText.includes('Subscribe译')),
      `${mode}: glued inline text`);
    restorePage(document);
  }
});
