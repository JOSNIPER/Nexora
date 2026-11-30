// Stress tests for the translate DOM engine: many real-world page shapes,
// simulated full passes (collect -> extract -> render), and the strongest
// invariant — restorePage must return every root to its exact original
// markup. Fake translations echo the [[L]] tokens so link handling is
// exercised without any network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.NodeFilter = dom.window.NodeFilter;

const T = await import('../src/features/translate/translate.js');
const { collectUnits, extractUnit, renderBlockUnit, renderInlineUnit, restorePage, allRoots } = T;

function fixture(html) {
  restorePage(document);
  document.body.innerHTML = html;
  return document;
}

function fakeTranslate(text) {
  const tokens = text.match(/\[\[L\d+\]\]/g) || [];
  return '译文内容，完整一句。' + tokens.join('');
}

function fullPass(doc) {
  const units = collectUnits(doc);
  let rendered = 0;
  for (const u of units) {
    const { text, links } = extractUnit(u.el);
    if (!text || text.trim().length < 2) continue;
    const unit = { ...u, links };
    if (u.tier === 'inline') renderInlineUnit(unit, fakeTranslate(text));
    else renderBlockUnit(unit, fakeTranslate(text));
    rendered += 1;
  }
  return { units, rendered };
}

function assertNoTokenLeak(doc) {
  for (const root of allRoots(doc)) {
    root.querySelectorAll('[data-nexora-tr]').forEach((el) => {
      assert.ok(!el.textContent.includes('[[L'), `token leaked into: ${el.textContent.slice(0, 60)}`);
    });
  }
}

function assertNoNesting(units) {
  for (const a of units) for (const b of units) {
    if (a !== b && a.el !== b.el) {
      // contains() does not cross shadow boundaries, which matches the
      // engine's own per-tree nesting semantics.
      assert.ok(!a.el.contains(b.el), 'units must never nest');
    }
  }
}

function assertNoUnitIsTranslation(units) {
  for (const u of units) assert.ok(!u.el.hasAttribute('data-nexora-tr'), 'a translation clone was re-collected as a unit');
}

test('stress: shadow-DOM post (Reddit shape) full pass + exact restore', () => {
  const doc = fixture('<div id="host"></div>');
  const shadow = doc.getElementById('host').attachShadow({ mode: 'open' });
  shadow.innerHTML = '<article><h2>Is HSBC taking us for granted?</h2>' +
    '<p>Been a customer for over twenty years, getting screwed by the high fees and poor service.</p>' +
    '<p>Back in the day, you could use RewardCash to redeem hotel buffets and electronics.</p></article>';
  const before = shadow.innerHTML;
  const { units, rendered } = fullPass(doc);
  assert.ok(rendered >= 3, `expected >=3 rendered units in shadow, got ${rendered}`);
  assert.equal(shadow.querySelectorAll('[data-nexora-tr]').length, rendered);
  assertNoTokenLeak(doc);
  restorePage(doc);
  assert.equal(shadow.innerHTML, before, 'shadow tree must restore exactly');
});

test('stress: closed shadow DOM stays unreachable (documented platform limit)', () => {
  const doc = fixture('<div id="host"></div><p>Visible light paragraph with enough English text.</p>');
  const closed = doc.getElementById('host').attachShadow({ mode: 'closed' });
  closed.innerHTML = '<p>Closed shadow paragraph that no extension can reach.</p>';
  const { units } = fullPass(doc);
  assert.ok(units.every((u) => !extractUnit(u.el).text.includes('Closed shadow')), 'closed shadow text must not be collected');
});

test('stress: X-style feed rows — no glue, no a11y duplicates, exact restore', () => {
  const doc = fixture(`
  <div>
    <div style="display:flex"><div><span>IEEE Power and Energy Society</span> <span>@ieee_pes</span></div>
    <div role="button"><span>Follow</span><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)">Click to follow @ieee_pes</span></div></div>
    <div style="display:flex"><div><span>Markets rally as chip stocks surge in early trading today</span></div>
    <div role="button"><span>Show more</span></div></div>
    <div><span>Use the new build pipeline before opening the pull request please</span></div>
  </div>`);
  const before = doc.body.innerHTML;
  const { units } = fullPass(doc);
  assertNoNesting(units);
  // The hidden span legitimately exists in the raw DOM (that is how the
  // site ships it); it must simply never enter any translation output.
  const trText = [...doc.querySelectorAll('[data-nexora-tr]')].map((el) => el.textContent).join('');
  assert.ok(!trText.includes('Click to follow'), 'screen-reader-only text must never be translated');
  assert.ok(!doc.body.textContent.includes('Follow 译'), 'inline originals must be replaced, not glued');
  assertNoTokenLeak(doc);
  assertNoUnitIsTranslation(collectUnits(doc));
  restorePage(doc);
  assert.equal(doc.body.innerHTML, before, 'feed must restore exactly');
});

test('stress: article with links and code — tokens survive, code blocks untouched', () => {
  const doc = fixture(`
    <article>
      <h1>Why inference efficiency matters for serving</h1>
      <p>Modern models spend most of their budget moving tensors around, see <a href="https://example.com/x">the study</a> for the raw numbers and details.</p>
      <pre><code>const cache = new Map(); // never translate code blocks at all</code></pre>
      <p>Run <code>npm run build</code> first, then check the output folder carefully before deploying anywhere.</p>
    </article>`);
  const before = doc.body.innerHTML;
  const { units } = fullPass(doc);
  assert.ok(units.every((u) => !extractUnit(u.el).text.includes('never translate code')), 'pre/code content must not be a unit');
  const tr = doc.querySelector('[data-nexora-tr] a');
  assert.ok(tr, 'the link must be cloned into the translation');
  assert.equal(tr.getAttribute('href'), 'https://example.com/x');
  assertNoTokenLeak(doc);
  restorePage(doc);
  assert.equal(doc.body.innerHTML, before);
});

test('stress: tables, lists, blockquote, nested blocks', () => {
  const doc = fixture(`
    <div>
      <table><tr><td>Revenue grew steadily</td><td>Costs fell sharply</td></tr>
      <tr><td>Users doubled this year</td><td>Churn stayed flat</td></tr></table>
      <ul><li>First item explains the plan</li><li>Second item lists the risks</li></ul>
      <blockquote><p>A quoted paragraph that carries the main argument of the whole piece.</p></blockquote>
      <div><div><p>Deeply nested paragraph that should be collected exactly once here.</p></div></div>
    </div>`);
  const before = doc.body.innerHTML;
  const { units, rendered } = fullPass(doc);
  assertNoNesting(units);
  const nested = units.filter((u) => extractUnit(u.el).text.includes('Deeply nested'));
  assert.equal(nested.length, 1, 'nested paragraph collected exactly once');
  assert.ok(rendered >= 6, `expected >=6 units, got ${rendered}`);
  restorePage(doc);
  assert.equal(doc.body.innerHTML, before);
});

test('stress: replace mode hides originals and restore unhides them', () => {
  const doc = fixture('<p>A plain article paragraph that will be replaced by its translation.</p><p>Second paragraph follows the same replacement path here.</p>');
  const { rendered } = fullPass(doc);
  assert.equal(rendered, 2);
  doc.querySelectorAll('[data-nexora-orig]').forEach((el) => assert.equal(el.style.display, 'none'));
  restorePage(doc);
  doc.querySelectorAll('p').forEach((el) => assert.notEqual(el.style.display, 'none'));
  assert.equal(doc.querySelectorAll('[data-nexora-tr]').length, 0);
});

test('stress: 60-row feed — full pass, recollect safety, exact restore', () => {
  const rows = Array.from({ length: 60 }, (_, i) =>
    `<div style="display:flex"><div><span>Post number ${i} about serving models and cache efficiency</span></div><div role="button"><span>Follow</span></div></div>`).join('');
  const doc = fixture(`<div>${rows}</div>`);
  const before = doc.body.innerHTML;
  const { rendered } = fullPass(doc);
  assert.ok(rendered >= 60, `expected >=60 rendered, got ${rendered}`);
  assertNoUnitIsTranslation(collectUnits(doc));
  assertNoTokenLeak(doc);
  restorePage(doc);
  assert.equal(doc.body.innerHTML, before, '60-row feed must restore exactly');
});

test('stress: slotted paragraph — replace clone carries the slot, original hides', () => {
  const doc = fixture('<div><p slot="text-body">This paragraph is distributed through a slot into the component.</p></div>');
  fullPass(doc);
  const host = doc.querySelector('p[slot="text-body"]');
  const out = doc.querySelector('[data-nexora-tr]');
  assert.ok(out, 'slotted paragraph must produce a translation clone');
  assert.equal(out.getAttribute('slot'), 'text-body', 'clone must carry the slot or it never gets projected');
  assert.equal(host.style.display, 'none');
  restorePage(doc);
  assert.equal(doc.querySelector('[data-nexora-tr]'), null);
  assert.equal(host.style.display, '');
});
