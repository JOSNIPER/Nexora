// DOM-level tests with jsdom, using fixtures modeled on real sites
// (X sidebar cards, trend rows, article pages). These cover the
// collection/rendering layer that pure-function tests cannot: unit
// nesting, screen-reader-only duplicates, inline replacement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.NodeFilter = dom.window.NodeFilter;

const { collectUnits, extractUnit, renderInlineUnit, renderBlockUnit, restorePage, isVisuallyHidden, allRoots } =
  await import('../src/features/translate/translate.js');

function fixture(html) {
  document.body.innerHTML = html;
  return document;
}

function assertNoNesting(units) {
  for (const a of units) for (const b of units) {
    if (a !== b) assert.ok(!a.el.contains(b.el), 'a unit must never contain another unit');
  }
}

test('dom: X who-to-follow cell — hidden label never collected or extracted', () => {
  const doc = fixture(`
    <div class="cell">
      <a href="/ieee_pes"><div><span>IEEE Power &amp; Energy Society</span></div><div><span>@ieee_pes</span></div></a>
      <div role="button"><div>
        <span>Follow</span>
        <span style="position:absolute;width:1px;height:1px;clip:rect(1px,1px,1px,1px)">Click to follow @ieee_pes</span>
      </div></div>
    </div>`);
  const hidden = doc.querySelectorAll('span')[3];
  assert.equal(isVisuallyHidden(hidden), true);
  const units = collectUnits(doc);
  assertNoNesting(units);
  assert.ok(!units.some((u) => u.el === hidden), 'clipped screen-reader span must not be a unit');
  for (const u of units) {
    assert.ok(!extractUnit(u.el).text.includes('Click to follow'), `unit text leaked hidden label: ${extractUnit(u.el).text}`);
  }
  // The visible Follow label is an inline unit; rendering replaces it.
  const follow = units.find((u) => u.el.textContent.trim() === 'Follow');
  assert.ok(follow, 'Follow span should be collected');
  assert.equal(follow.tier, 'inline');
  renderInlineUnit({ ...follow, links: [] }, '关注');
  assert.equal(follow.el.textContent, '关注');
  restorePage(doc);
  assert.equal(follow.el.textContent, 'Follow');
});

test('dom: "Show more" link — translation replaces, never appends', () => {
  const doc = fixture('<a href="/more"><span>Show more</span></a>');
  const units = collectUnits(doc);
  const u = units.find((x) => x.el.textContent.includes('Show more'));
  assert.ok(u);
  renderInlineUnit({ ...u, links: [] }, '显示更多');
  const link = doc.querySelector('a');
  assert.equal(link.textContent.trim(), '显示更多');
  assert.ok(!link.textContent.includes('Show more'));
  restorePage(doc);
  assert.equal(link.textContent.trim(), 'Show more');
});

test('dom: nested leaf blocks collapse to the smallest unit', () => {
  const doc = fixture('<div class="row">Trending <div><span>Samantha Power is trending now</span></div></div>');
  const units = collectUnits(doc);
  assertNoNesting(units);
  const texts = units.map((u) => extractUnit(u.el).text);
  // The combined row text must be translated exactly once across units:
  const joined = texts.join('|');
  assert.equal((joined.match(/Samantha Power/g) || []).length, 1);
});

test('dom: article paragraphs are block units, links become tokens', () => {
  const doc = fixture(`<article>
    <p>First paragraph of the story with enough words to matter.</p>
    <p>Second one links to <a href="https://example.com/x">the report</a> for details.</p>
  </article>`);
  const units = collectUnits(doc);
  assert.equal(units.length, 2);
  assert.ok(units.every((u) => u.tier === 'block'));
  const second = extractUnit(units[1].el);
  assert.match(second.text, /\[\[L0\]\]/);
  assert.equal(second.links.length, 1);
  // Replace render: a clone takes the original's place, the original hides.
  renderBlockUnit({ ...units[0], links: [] }, '故事的第一段。');
  assert.ok(doc.querySelector('[data-nexora-tr]'));
  assert.equal(units[0].el.style.display, 'none');
  restorePage(doc);
  assert.equal(doc.querySelector('[data-nexora-tr]'), null);
  assert.equal(units[0].el.style.display, '');
});

test('dom: YouTube-style comment — nested divs, one unit, no duplication', () => {
  const doc = fixture(`
    <div id="comment">
      <div><span>@someuser</span><span>2 hours ago</span></div>
      <div><span>This video finally explains it clearly, thank you so much for sharing</span></div>
      <div><span>1.2K</span><span>Reply</span></div>
    </div>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  const body = units.filter((u) => extractUnit(u.el).text.includes('finally explains'));
  assert.equal(body.length, 1);
});

test('dom: GitHub-style markdown — code protected as a token, pre never a unit', () => {
  const doc = fixture(`<div class="markdown-body">
    <p>Run <code>npm install nexora</code> to set it up locally first.</p>
    <pre><code>const x = 1; // never translate this block</code></pre>
    <ul><li>First checklist item here</li><li>Second checklist item here</li></ul>
  </div>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  assert.ok(!units.some((u) => u.el.tagName === 'PRE'));
  assert.ok(!units.some((u) => extractUnit(u.el).text.includes('never translate')));
  const p = units.find((u) => u.el.tagName === 'P');
  const ex = extractUnit(p.el);
  assert.match(ex.text, /Run \[\[L0\]\] to set it up/);
  assert.equal(ex.links[0].tagName, 'CODE');
  assert.equal(units.filter((u) => u.el.tagName === 'LI').length, 2);
});

test('dom: flex row units — replace clone takes the unit place, original hides', () => {
  const doc = fixture('<div style="display:flex"><div>Trending topic number one</div><div>· · ·</div></div>');
  const row = doc.querySelector('div');
  const units = collectUnits(doc);
  const u = units.find((x) => extractUnit(x.el).text.includes('Trending topic'));
  assert.ok(u);
  const out = renderBlockUnit({ ...u, links: [] }, '热门话题第一名');
  // The clone sits exactly where the original was and the original hides,
  // so the row's visible layout is unchanged; nothing is appended inside.
  assert.equal(out.parentElement, row);
  assert.equal(out.previousElementSibling, u.el);
  assert.equal(u.el.style.display, 'none');
  assert.equal(u.el.querySelector('[data-nexora-tr]'), null);
  restorePage(doc);
  assert.equal(u.el.style.display, '');
  assert.equal(doc.querySelector('[data-nexora-tr]'), null);
});

test('dom: table cells and a Reddit-style card', () => {
  const doc = fixture(`
    <table><tr><td>Release date</td><td>March 4, 2027</td></tr></table>
    <div class="post-card">
      <div><span>Posted by u/traveler 5 hours ago</span></div>
      <h3>My trip report from the mountains last weekend</h3>
      <div><span>We started early and the weather held for most of the climb</span></div>
    </div>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  assert.equal(units.filter((u) => u.el.tagName === 'TD').length, 2);
  assert.ok(units.some((u) => u.el.tagName === 'H3'));
});

test('dom: aria-hidden duplicates are invisible to collection', () => {
  const doc = fixture('<div><span>Visible headline text</span><span aria-hidden="true">Visible headline text</span></div>');
  const units = collectUnits(doc);
  const headlineUnits = units.filter((u) => extractUnit(u.el).text.includes('Visible headline'));
  assert.equal(headlineUnits.length, 1);
});

test('dom: open shadow DOM content is collected and rendered (Reddit shreddit case)', () => {
  const doc = fixture('<div id="host"></div><p>Light DOM paragraph stays reachable too.</p>');
  const host = doc.getElementById('host');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<p>Been a customer for over twenty years, screwed by high fees.</p>';
  assert.equal(allRoots(doc).length, 2);
  const units = collectUnits(doc);
  const shadowP = shadow.querySelector('p');
  assert.ok(units.some((u) => u.el === shadowP), 'shadow paragraph must be a unit');
  const unit = units.find((u) => u.el === shadowP);
  const { text } = extractUnit(shadowP);
  assert.match(text, /Been a customer/);
  renderBlockUnit({ ...unit, links: [] }, '当了二十多年客户，被高额费用坑惨了。');
  const out = shadow.querySelector('[data-nexora-tr]');
  assert.ok(out, 'translation must render inside the shadow tree');
  assert.match(out.textContent, /二十多年客户/);
  assert.equal(shadowP.style.display, 'none', 'original inside shadow tree hides');
  restorePage(doc);
  assert.equal(shadow.querySelector('[data-nexora-tr]'), null, 'restore must reach into shadow trees');
});

test('dom: slotted content — replace clone carries the slot attribute', () => {
  const doc = fixture('<div><p slot="text-body">A slotted body paragraph with enough text.</p></div>');
  const p = doc.querySelector('p');
  const clone = renderBlockUnit({ el: p, tier: 'block', links: [] }, '带 slot 的正文段落译文。');
  assert.equal(clone.getAttribute('slot'), 'text-body');
  assert.equal(p.style.display, 'none');
  restorePage(doc);
  assert.equal(p.style.display, '');
});

test('dom: short inline badges go inline tier, long inline text stays block', () => {
  const doc = fixture('<div><span style="display:inline-block">Public</span><span style="display:inline-block">This is a much longer inline note that reads like a real sentence fragment.</span></div>');
  const units = collectUnits(doc);
  const badge = units.find((u) => extractUnit(u.el).text === 'Public');
  const long = units.find((u) => extractUnit(u.el).text.startsWith('This is a much longer'));
  assert.ok(badge && badge.tier === 'inline', 'short badge must be inline tier');
  assert.ok(long && long.tier === 'block', 'long inline text must stay block tier');
  restorePage(doc);
});
