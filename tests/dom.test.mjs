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

const { collectUnits, collectUnitsIn, extractUnit, renderInlineUnit, renderBlockUnit, restorePage, isVisuallyHidden, allRoots, translatePage, fillWithTokens } =
  await import('../src/features/translate/translate.js');
const { collectMedia } = await import('../src/features/media/sniffer.js');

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

test('dom: feed titles — heading wrapped in a link is a block unit', () => {
  const doc = fixture('<div><a href="/r/x/comments/1"><h1>Looking for a reliable agent in China</h1></a></div>');
  const units = collectUnits(doc);
  const title = units.find((u) => u.el.tagName === 'H1');
  assert.ok(title && title.tier === 'block', 'wrapped heading must be collected as a block');
  assert.ok(!units.some((u) => u.el.tagName === 'A'), 'the wrapping link itself is not a unit');
  assertNoNesting(units);
});

test('dom: feed titles — heading in a link with extra text stays skipped', () => {
  const doc = fixture('<div><a href="/x"><h1>Some post title here</h1><span>12 comments</span></a></div>');
  const units = collectUnits(doc);
  assert.ok(!units.some((u) => u.el.tagName === 'H1'), 'mixed-content link is navigation chrome, not a title');
});

test('dom: feed titles — bare-text title link is an inline unit, href survives', () => {
  const doc = fixture('<div><a href="/r/Wechat/comments/2">How to get the Chinese version</a></div>');
  const units = collectUnits(doc);
  const link = units.find((u) => u.el.tagName === 'A');
  assert.ok(link && link.tier === 'inline', 'bare title link must be an inline unit');
  renderInlineUnit({ ...link, links: [] }, '如何获取中文版');
  const a = doc.querySelector('a');
  assert.equal(a.textContent, '如何获取中文版');
  assert.equal(a.getAttribute('href'), '/r/Wechat/comments/2');
  restorePage(doc);
  assert.equal(a.textContent, 'How to get the Chinese version');
});

test('dom: link inside a paragraph stays a token, never a separate unit', () => {
  const doc = fixture('<p>A paragraph that mentions <a href="/y">a linked phrase</a> in the middle of its sentence.</p>');
  const units = collectUnits(doc);
  assert.equal(units.length, 1);
  assert.equal(units[0].el.tagName, 'P');
  assert.match(extractUnit(units[0].el).text, /\[\[L0\]\]/);
});

const GTX = [[['译文内容，完整一句。', 'source text']], null, 'en'];
const googleSettings = { translate: { engine: 'google', targetLang: 'zh-CN' } };

test('dom: YouTube grid title — heading wrapping one link translates the link label', async () => {
  const doc = fixture('<h3 class="t"><a id="video-title-link" href="/watch?v=abc"><span id="video-title">Is China becoming the next Japan after all?</span></a></h3>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 1, 'a title that is only a link must still translate');
  const a = doc.querySelector('a#video-title-link');
  assert.equal(a.getAttribute('href'), '/watch?v=abc', 'link target untouched');
  assert.ok(a.hasAttribute('data-nexora-repl'), 'label replaced in place inside the link');
  assert.match(a.textContent, /译文内容/);
  restorePage(doc);
  assert.match(a.textContent, /Is China becoming/);
});

test('dom: YouTube search title — bare-text link inside a heading translates', async () => {
  const doc = fixture('<h3><a id="video-title" href="/watch?v=x">Chinas Robots Are Getting Scarily Human.</a></h3>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 1);
  const a = doc.querySelector('a#video-title');
  assert.match(a.textContent, /译文内容/);
  restorePage(doc);
  assert.match(a.textContent, /Scarily Human/);
});

test('dom: title link wrapping a custom text element is collected as an inline unit', () => {
  const doc = fixture('<div><a href="/watch?v=y"><yt-formatted-string>How much do immigrants actually cost taxpayers?</yt-formatted-string></a></div>');
  const units = collectUnits(doc);
  const link = units.find((u) => u.el.tagName === 'A');
  assert.ok(link && link.tier === 'inline', 'yt-formatted-string child must not disqualify the title link');
});

test('dom: a lone code element is not converted into a link-label unit', async () => {
  const doc = fixture('<pre><code>const answer = computeTotal(items);</code></pre>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 0, 'code stays untranslated');
  restorePage(doc);
});

const aiSettings = { translate: { engine: 'ai', targetLang: 'zh-CN', providers: [{ id: 'p1', name: 'mock', baseURL: 'https://mock.example/v1', apiKey: 'k', model: 'm' }] } };

function batchReply(reqBody) {
  const userMsg = reqBody.messages[reqBody.messages.length - 1].content;
  const ids = [...userMsg.matchAll(/@@(\d+) into /g)].map((m) => Number(m[1]));
  const content = ids.map((id) => `@@${id} OK\n译文内容，完整一句。`).join('\n');
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
}

test('dom: AI batch that fails once is retried within the same run', async () => {
  const doc = fixture('<p>First paragraph that must survive a flaky provider.</p><p>Second paragraph on the same page here.</p>');
  let calls = 0;
  globalThis.fetch = async (url, opts) => {
    calls += 1;
    if (calls === 1) throw new Error('network down');
    return batchReply(JSON.parse(opts.body));
  };
  const r = await translatePage(aiSettings, doc);
  assert.equal(r.translated, 2, 'one transient batch failure must not leave原文 holes');
  assert.ok(calls >= 2, 'the missed units were requested again');
  assert.equal(doc.querySelectorAll('[data-nexora-tr]').length, 2);
  restorePage(doc);
});

test('dom: AI provider fully down still surfaces the error, no spinner left', async () => {
  const doc = fixture('<p>A paragraph whose provider never answers at all.</p>');
  globalThis.fetch = async () => { throw new Error('network down'); };
  await assert.rejects(() => translatePage(aiSettings, doc), /network down/);
  assert.equal(doc.querySelectorAll('[data-nexora-loading]').length, 0);
  restorePage(doc);
});

test('dom: badge style is stretch-proof and fixed-size in a flex unit (Reddit rules case)', () => {
  const doc = fixture('<div class="rule-text" style="display:flex">Do not spam your own website or promote any service unless you have been verified by the moderators first.</div>');
  const el = doc.querySelector('.rule-text');
  const out = renderBlockUnit({ el, text: el.textContent, links: [] }, '未经版主验证，不要刷自己的网站或推广任何服务。');
  const badge = out.querySelector('.nexora-badge');
  assert.ok(badge, 'badge rendered');
  const style = badge.getAttribute('style');
  assert.match(style, /flex:none/, 'badge refuses flex grow/shrink');
  assert.match(style, /align-self:flex-start/, 'badge refuses cross-axis stretch');
  assert.match(style, /height:15px/, 'badge height is pinned');
  assert.match(style, /line-height:15px/);
  restorePage(doc);
});

test('dom: Instagram comment rows — mixed-language <li> decomposes to its leaves', async () => {
  const doc = fixture('<div role="dialog"><ul>'
    + '<li><div><a href="/lewishamilton/">lewishamilton</a> <span dir="auto">Welcome to the club champ</span></div><div><span>3周</span> <span>152,215次赞</span> <span>回复</span></div></li>'
    + '<li><div><a href="/pierregasly/">pierregasly</a> <span dir="auto">Congrats bro!! Incredible year!!</span></div><div><span>3周</span> <span>47,421次赞</span> <span>回复</span></div></li>'
    + '</ul></div>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 2, 'both English comments translate despite the mixed-language <li>');
  assert.equal(doc.querySelectorAll('[data-nexora-tr], [data-nexora-repl]').length >= 2, true);
  assert.match(doc.body.textContent, /152,215次赞/, 'Chinese UI strings stay untouched');
  assert.match(doc.body.textContent, /回复/);
  restorePage(doc);
  assert.match(doc.body.textContent, /Welcome to the club champ/, 'restore brings the comments back');
});

test('dom: already-Chinese comment row is left completely alone', async () => {
  const doc = fixture('<ul><li><div><a href="/u/">某用户</a> <span dir="auto">为你感到骄傲，冠军！恭喜！</span></div><div><span>4周</span> <span>68,015次赞</span> <span>回复</span></div></li></ul>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 0);
  assert.equal(doc.querySelectorAll('[data-nexora-tr], [data-nexora-repl]').length, 0);
  restorePage(doc);
});

test('dom: English-dominant comment <li> is decomposed, meta line keeps its own spans', async () => {
  const doc = fixture('<ul><li><div><a href="/mercedesamgf1/">mercedesamgf1</a> <span dir="auto">What a day, what a season this has been for the whole team back at the factory.</span></div><div><span>4周</span> <span>55,144次赞</span> <span>回复</span></div></li></ul>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 1, 'the comment itself translates');
  const li = doc.querySelector('li');
  assert.ok(!li.hasAttribute('data-nexora-orig'), 'the <li> itself is never wholesale-replaced');
  assert.equal(doc.querySelectorAll('li[data-nexora-tr]').length, 0, 'no flattened <li> clone');
  assert.match(doc.body.textContent, /55,144次赞/, 'meta numbers stay in place');
  restorePage(doc);
  assert.match(doc.body.textContent, /What a day, what a season/);
});

test('dom: one-word foreign comment translates via the decomposition leniency', async () => {
  const doc = fixture('<ul><li><div><a href="/cadillacf1/">cadillacf1</a> <span dir="auto">Congratulations!</span></div><div><span>4周</span> <span>34,273次赞</span> <span>回复</span></div></li></ul>');
  globalThis.fetch = async () => ({ ok: true, json: async () => GTX });
  const r = await translatePage(googleSettings, doc);
  assert.equal(r.translated, 1, 'Congratulations! must not be vetoed by the zh-CN page lang');
  restorePage(doc);
});

test('dom: effectiveBackground composites translucent overlays instead of mistaking them for the base', async () => {
  const { effectiveBackground, readableColor } = await import('../src/features/translate/translate.js');
  const doc = fixture(`
    <div style="background-color:#000">
      <div style="background-color:rgba(255,255,255,0.04)">
        <p id="tgt">Some English text on a dark page under a translucent white tint.</p>
      </div>
    </div>`);
  const bg = effectiveBackground(doc.getElementById('tgt'));
  const [r, g, b] = bg.match(/\d+/g).map(Number);
  assert.ok(r < 40 && g < 40 && b < 40, `translucent white over black must stay near-black, got ${bg}`);
  // 近白前景在这种背景上必须原样保留，绝不能被改成深色（X 深色模式融字根源）。
  assert.equal(readableColor('rgb(231, 233, 234)', bg), 'rgb(231, 233, 234)');
});

test('dom: YouTube comment text in a custom element is collected (not just div/span)', () => {
  const doc = fixture(`
    <div class="comment-renderer"><div class="comment-body"><yt-formatted-string class="content-text">A car that doubles as a smart home, a spa, and a fridge is something I never knew I needed until now.</yt-formatted-string></div></div>
    <div class="comment-renderer"><div class="comment-body"><yt-formatted-string class="content-text">Never been so overwhelmingly impressed by a car before, the attention to detail is on another level entirely.</yt-formatted-string></div></div>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  const comments = units.filter((u) => u.el.tagName === 'YT-FORMATTED-STRING');
  assert.equal(comments.length, 2, 'both comment bodies must be collected as units');
  for (const u of comments) assert.ok(extractUnit(u.el).text.length > 40);
});

test('dom: quoted tweet text inside a role=link card is collected as a block unit', () => {
  const doc = fixture(`
    <article>
      <div data-testid="tweetText"><span>People are raising serious questions about the account bans, and the company finally issued a public statement about it.</span></div>
      <div role="link" tabindex="0">
        <div>Elon Musk · 3h</div>
        <div data-testid="tweetText"><span>If people can't buy food, they're going to starve, and nobody in charge seems to care at all.</span></div>
      </div>
    </article>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  const texts = units.filter((u) => u.tier === 'block').map((u) => extractUnit(u.el).text);
  assert.ok(texts.some((t) => t.includes('account bans')), 'main tweet text collected');
  assert.ok(texts.some((t) => t.includes("can't buy food")), 'quoted tweet text collected');
});

test('dom: BBC card headline (h3 > a > span > p) is collected, minor link text is not', () => {
  const doc = fixture(`
    <ul><li><div data-testid="promo"><div><h3><a href="/news/articles/x1" class="PromoLink"><span role="text"><p class="PromoHeadline"><span aria-hidden="false">Chancellor to advise households to fix energy prices ahead of January increase</span></p></span></a></h3></div>
    <p class="summary">The chancellor will set out the plan in a speech on Monday morning.</p></div></li>
    <li><div data-testid="promo"><div><h3><a href="/news/live/x2" class="PromoLink"><span role="text"><span class="LiveContainer">Live<span class="visually-hidden">. </span></span><p class="PromoHeadline"><span aria-hidden="false">Right-wing parties win majority in Spanish election as PM concedes defeat</span></p></span></a></h3></div></div></li></ul>
    <a href="/section"><p class="kicker">Menu</p><span>A long description of the destination section that dominates this link text completely</span></a>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  const texts = units.map((u) => extractUnit(u.el).text);
  assert.ok(texts.some((t) => t.includes('Chancellor to advise')), 'plain card headline collected');
  assert.ok(texts.some((t) => t.includes('Right-wing parties win')), 'LIVE card headline collected');
  assert.ok(texts.some((t) => t.includes('chancellor will set out')), 'summary outside the link collected');
  const kicker = units.find((u) => u.el.className === 'kicker');
  assert.ok(!kicker, 'minor link fragment must not become a block unit');
});

test('dom: bbc.com card link (a wraps text area, h2 + summary inside) collects both', () => {
  const doc = fixture(`
    <div data-testid="anchor-inner-wrapper"><a href="/news/articles/y1" data-testid="external-anchor"><div>
      <div><div><h2 data-testid="card-headline">Right-wing parties win majority in Spanish election as PM concedes</h2></div></div>
      <p class="summary">The conservative party defeated the socialist-led government in a historic vote.</p>
      <div class="meta"><span>World</span></div>
    </div></a></div>
    <nav><a href="/sport"><span>Sport</span></a><a href="/weather"><span>Weather</span></a></nav>`);
  const units = collectUnits(doc);
  assertNoNesting(units);
  const texts = units.map((u) => extractUnit(u.el).text);
  assert.ok(texts.some((t) => t.includes('Right-wing parties win')), 'heading inside card link collected');
  assert.ok(texts.some((t) => t.includes('conservative party defeated')), 'summary inside card link collected');
});

test('dom: BBC most-read list (li > button > spans) decomposes to the headline leaf, inline', () => {
  const doc = fixture(`
    <ul><li><div><button type="button"><span class="rank">1</span><span class="wrap"><span><span class="PromoHeadline">People's Party leader vows to work for all of Spain after election win</span></span></span></button></div></li></ul>`);
  // <li> 先被收为块单元、翻译时拆解（既有流程）：拆解结果里必须有
  // 标题叶子且是行内层——整条 li 整体翻会把排名数字卷进译文、按钮失效。
  const li = doc.querySelector('li');
  const subs = collectUnitsIn(li);
  const hit = subs.find((u) => extractUnit(u.el).text.includes("People's Party leader"));
  assert.ok(hit, 'headline leaf inside button in li collected on decompose');
  assert.equal(hit.tier, 'inline', 'interactive content stays inline tier');
});

test('fillWithTokens keeps inline links and code at their translated positions', () => {
  const doc = fixture('<p id="c">x</p>');
  const container = doc.getElementById('c');
  const a = document.createElement('a'); a.href = 'https://example.com/a'; a.textContent = '链接甲';
  const code = document.createElement('code'); code.textContent = 'codeB';
  // v0.1.35 回归：令牌匹配正则曾少一个 ]，链接永远匹配不上、被擦除原位堆到段尾。
  fillWithTokens(container, '点击 [[L0]] 查看 [[L1]] 详情', [a, code]);
  const kinds = [...container.childNodes].map((n) => (n.nodeType === 3 ? 'text:' + n.textContent : n.tagName.toLowerCase()));
  assert.deepEqual(kinds, ['text:点击 ', 'a', 'text: 查看 ', 'code', 'text: 详情']);
});

test('collectMedia finds <source> children of a not-yet-loaded video', () => {
  const doc = fixture('<video preload="none"><source src="https://cdn.example.com/movie.mp4"></video>');
  const found = collectMedia(doc);
  // v0.1.35 回归：currentSrc 为空时曾提前 return，source 子标签被漏扫。
  assert.ok(found.some((r) => r.url === 'https://cdn.example.com/movie.mp4'), 'source-only video is collected');
});

test('hider restore keeps the original inline display incl. priority (v0.1.36)', async () => {
  const { applyRules, restoreAll } = await import('../src/features/hider/hider.js');
  const doc = fixture('<div id="keep" style="display: flex !important; gap: 4px">x</div>');
  const el = doc.getElementById('keep');
  applyRules(['#keep']);
  assert.equal(el.style.getPropertyValue('display'), 'none');
  restoreAll();
  assert.equal(el.style.getPropertyValue('display'), 'flex');
  assert.equal(el.style.getPropertyPriority('display'), 'important');
  assert.equal(el.style.getPropertyValue('gap'), '4px');
});

test('block clone carries layout attributes (colspan/title/aria) (v0.1.36)', () => {
  const doc = fixture('<table><tr><td id="cell" colspan="2" rowspan="1" title="提示" aria-label="单元格">Wide cell text here</td></tr></table>');
  const cell = doc.getElementById('cell');
  const clone = renderBlockUnit({ el: cell, text: 'Wide cell text here', links: [] }, '宽单元格译文');
  assert.equal(clone.getAttribute('colspan'), '2');
  assert.equal(clone.getAttribute('title'), '提示');
  assert.equal(clone.getAttribute('aria-label'), '单元格');
  restorePage(doc);
});

test('collectUnits skips ancestors of an inline-replaced node (v0.1.36)', () => {
  const doc = fixture('<p><a id="lnk" href="https://example.com"><span id="in">Follow</span></a></p>');
  const span = doc.getElementById('in');
  renderInlineUnit({ el: span, text: 'Follow', links: [] }, '关注');
  const units = collectUnits(doc);
  assert.ok(!units.some((u) => u.el.id === 'lnk'), 'outer <a> must not be re-collected as a unit');
});
