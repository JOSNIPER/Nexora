// Nexora side panel: three tabs — 本页 (page actions + media),
// 翻译服务 (engine, directions, providers), 功能开关 (feature switches).
import { callChatModel } from '../features/translate/providers.js';

const FEATURES = [
  { key: 'translate', label: '网页翻译', desc: '对照或覆盖显示译文，快捷键开关本站（默认 Alt+F，设置里可改），代码块和输入框不会被翻' },
  { key: 'aiSummary', label: 'AI 总结', desc: '把全文提出来，提炼要点和结论，还能下载为 MD' },
  { key: 'videoSpeed', label: '视频倍速', desc: 'A 减速、D 加速、S 在 1 倍速和上次速度间切换' },
  { key: 'videoSnapshot', label: '视频截图', desc: '播放器右下角有截图按钮，也能在这里截，按原始分辨率存' },
  { key: 'hider', label: '元素隐藏', desc: '点哪藏哪，广告和弹窗不再挡住内容' },
  { key: 'mediaSniffer', label: '媒体嗅探', desc: '找出本页的视频和音频，列出来给你下载' },
];

const LANG_LABEL = { 'zh-CN': '简体中文', en: '英文', ja: '日文', ko: '韩文' };
const $ = (id) => document.getElementById(id);
const statusEl = $('status');
function setStatus(text, isError = false) {
  statusEl.textContent = text || '';
  statusEl.classList.toggle('error', Boolean(isError && text));
}

async function getSettings() {
  const res = await chrome.runtime.sendMessage({ type: 'nexora/settings/get' });
  if (!res || !res.ok) throw new Error((res && res.error) || '设置读不到，先去设置页看看');
  return res.data;
}
async function setSettings(payload) {
  const res = await chrome.runtime.sendMessage({ type: 'nexora/settings/set', payload });
  if (!res || !res.ok) throw new Error((res && res.error) || '没存上');
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}
async function sendAction(action, extra = {}) {
  const tab = await activeTab();
  if (!tab || !tab.id) throw new Error('找不到当前标签页');
  const res = await chrome.tabs.sendMessage(tab.id, { type: 'nexora/action', action, ...extra });
  if (!res || !res.ok) throw new Error((res && res.error) || '这一步没做成');
  return res.data;
}

// ---------- feature switches ----------

function updatePill(settings) {
  const pill = $('run-state');
  const anyOn = FEATURES.some(({ key }) => settings.features && settings.features[key]);
  pill.textContent = anyOn ? '运行中' : '已停用';
  pill.classList.toggle('off', !anyOn);
}

async function renderFeatures() {
  const wrap = $('feature-list');
  wrap.innerHTML = '';
  try {
    const settings = await getSettings();
    updatePill(settings);
    for (const { key, label, desc } of FEATURES) {
      const row = document.createElement('label');
      row.className = 'row';
      const text = document.createElement('span');
      text.className = 'row-text';
      const title = document.createElement('span'); title.className = 'row-title'; title.textContent = label;
      const sub = document.createElement('span'); sub.className = 'row-desc'; sub.textContent = desc;
      text.append(title, sub);
      const tglWrap = document.createElement('span');
      tglWrap.className = 'tgl-wrap';
      const box = document.createElement('input');
      box.type = 'checkbox'; box.className = 'tgl-input';
      box.checked = Boolean(settings.features[key]);
      const tgl = document.createElement('span'); tgl.className = 'tgl';
      box.addEventListener('change', async () => {
        try {
          await setSettings({ features: { [key]: box.checked } });
          updatePill(await getSettings());
          setStatus(`${label}已${box.checked ? '打开' : '关掉'}，刷新网页后生效`);
        } catch (err) { setStatus(String(err.message || err), true); }
      });
      tglWrap.append(box, tgl);
      row.append(text, tglWrap);
      wrap.appendChild(row);
    }
    renderHiddenCount(settings);
  } catch (err) { setStatus(String(err.message || err), true); }
}

async function renderHiddenCount(settings) {
  try {
    const tab = await activeTab();
    const host = tab && tab.url ? new URL(tab.url).hostname : '';
    const rules = (settings.hider && settings.hider.rulesByDomain && settings.hider.rulesByDomain[host]) || [];
    $('hero-sub').textContent = `本站隐藏规则 ${rules.length} 条`;
  } catch { /* best-effort */ }
}

// ---------- translate tab ----------

function segWire(id, current, onPick) {
  const seg = $(id);
  seg.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.v === current);
    b.onclick = async () => {
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      try { await onPick(b.dataset.v); } catch (err) { setStatus(String(err.message || err), true); }
    };
  });
}

let trState = { on: false, site: '', skipped: false };

async function renderTranslatePanel() {
  try {
    const settings = await getSettings();
    const t = settings.translate || {};
    const targetLabel = LANG_LABEL[t.targetLang || 'zh-CN'] || t.targetLang;
    const secondaryLabel = (t.targetLang || 'zh-CN') === 'en' ? '中文' : '英文';
    $('dir-to-label').textContent = `外文 → ${targetLabel}`;
    $('dir-from-label').textContent = `${targetLabel} → ${secondaryLabel}`;
    $('dir-to').checked = !t.directions || t.directions.toTarget !== false;
    $('dir-from').checked = Boolean(t.directions && t.directions.fromTarget);
    $('chk-block').checked = Boolean(t.blockAbusive);
    $('sel-target').value = t.targetLang || 'zh-CN';
    segWire('seg-engine', t.engine || 'google', async (v) => { await setSettings({ translate: { engine: v } }); setStatus(v === 'google' ? '翻译引擎切到 Google 免费，刷新网页生效' : '翻译引擎切到 AI 服务，刷新网页生效'); });
    segWire('seg-mode', t.mode || 'bilingual', async (v) => { await setSettings({ translate: { mode: v } }); setStatus('显示方式改了，重新翻译后生效'); });
    segWire('seg-script', t.chineseScript || 'off', async (v) => { await setSettings({ translate: { chineseScript: v } }); setStatus('简繁设置改了，重新翻译后生效'); });
    segWire('seg-reply', t.replyLang || 'follow', async (v) => { await setSettings({ translate: { replyLang: v } }); setStatus('回复语言改了'); });
    $('dir-to').onchange = async (e) => { await setSettings({ translate: { directions: { ...(t.directions || {}), toTarget: e.target.checked } } }); setStatus('方向开关改了，重新翻译后生效'); };
    $('dir-from').onchange = async (e) => { await setSettings({ translate: { directions: { ...(t.directions || {}), fromTarget: e.target.checked } } }); setStatus('方向开关改了，重新翻译后生效'); };
    $('chk-block').onchange = async (e) => { await setSettings({ translate: { blockAbusive: e.target.checked } }); setStatus(e.target.checked ? '屏蔽谩骂开了（仅 AI 引擎），重新翻译后生效' : '屏蔽谩骂关了'); };
    $('sel-target').onchange = async (e) => { await setSettings({ translate: { targetLang: e.target.value } }); renderTranslatePanel(); setStatus('目标语言改了，重新翻译后生效'); };
    renderProviderList(settings);
    updateSkipButton(settings);
  } catch (err) { setStatus(String(err.message || err), true); }
}

function updateSkipButton(settings) {
  const btn = $('btn-skip-site');
  const t = (settings && settings.translate) || {};
  const listed = (t.skipSites || []).includes(trState.site);
  btn.textContent = listed ? '移出名单' : '加入名单';
  btn.onclick = async () => {
    try {
      const cur = await getSettings();
      const sites = ((cur.translate || {}).skipSites || []).slice();
      const has = sites.includes(trState.site);
      const next = has ? sites.filter((h) => h !== trState.site) : [...sites, trState.site];
      await setSettings({ translate: { skipSites: next } });
      setStatus(has ? '本站已移出不翻译名单' : '本站已加入不翻译名单，自动翻译不会在这站启动');
      refreshTranslateState();
    } catch (err) { setStatus(String(err.message || err), true); }
  };
}

function renderProviderList(settings) {
  const wrap = $('provider-list');
  wrap.innerHTML = '';
  const providers = (settings.translate && settings.translate.providers) || [];
  if (!providers.length) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = '还没配 AI 服务。不配也能用 Google 免费引擎翻译；总结全文需要配一个。';
    wrap.appendChild(p);
    return;
  }
  providers.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    const text = document.createElement('span');
    text.className = 'row-text';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = `${i + 1}. ${p.name || '未命名'}${i === 0 ? '（首选）' : ''}`;
    const sub = document.createElement('span');
    sub.className = 'row-desc'; sub.textContent = p.model || '';
    text.append(title, sub);
    const btn = document.createElement('button');
    btn.className = 'mini'; btn.type = 'button'; btn.textContent = '测试';
    btn.addEventListener('click', async () => {
      setStatus(`正在测 ${p.name || '这个服务'}…`);
      try {
        const t0 = Date.now();
        await callChatModel(p, [{ role: 'user', content: 'ping' }]);
        setStatus(`${p.name || '服务'} 能用，响应 ${Date.now() - t0}ms`);
      } catch (err) { setStatus(String(err.message || err), true); }
    });
    row.append(text, btn);
    wrap.appendChild(row);
  });
}

// ---------- page tab ----------

let lastSummary = null; // { summary, title }

async function runAction(action) {
  setStatus('处理中…');
  try {
    if (action === 'highlight-mode') {
      const st = await sendAction('clip-state');
      const data = await sendAction('highlight-mode', { on: !st.hlOn });
      $('btn-highlight').textContent = data.hlOn ? `高亮模式开（已收 ${data.count} 条）` : '高亮模式';
      setStatus(data.hlOn ? '高亮模式开了：在页面上划选文字就会收进来，收完点「存到 Obsidian」' : '高亮模式关了');
      return;
    }
    const data = await sendAction(action);
    if (action === 'translate') {
      if (data && data.toggled === 'off') setStatus('本站自动翻译关了，页面已还原，这个站以后不再自动翻');
      else if (data) setStatus(`本站自动翻译开了：先翻 ${data.translated}/${data.total} 段，往下刷、切页出现的新内容会自动翻${data.capped ? '（内容很多，靠后的滚动到再翻）' : ''}`);
      refreshTranslateState();
    } else if (action === 'summarize' && data && data.summary) {
      const tab = await activeTab();
      lastSummary = { summary: data.summary, title: (tab && tab.title) || '全文总结', complete: data.complete };
      $('summary-body').textContent = data.summary + (data.complete ? '' : '\n\n（注：本页正文没能完整提取，这份总结可能不全）');
      $('summary-card').hidden = false;
      setStatus('总结好了，在上面这块里看，也能下载为 MD');
    } else if (action === 'clip-obsidian' && data) {
      const kindLabel = { page: '整页', selection: '选中文字', highlights: '高亮' }[data.kind] || data.kind;
      setStatus(data.delivered === 'obsidian' ? `已把${kindLabel}存进 Obsidian：${data.filename}` : `已下载 ${data.filename}（${kindLabel}），放进 Obsidian 仓库就能用`);
      refreshClipButton();
    } else if (action === 'pick-hide') setStatus('在页面上点一下要藏的东西就行，点错了去设置里删规则');
    else if (action === 'snapshot') setStatus('截好了，已存到下载文件夹');
    else setStatus('好了');
  } catch (err) { setStatus(String(err.message || err), true); }
}

async function refreshClipButton() {
  try {
    const st = await sendAction('clip-state');
    if (st.highlights > 0) $('btn-highlight').textContent = `已收高亮 ${st.highlights} 条`;
  } catch { /* page without content script */ }
}

function fileNameOf(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop();
    return last ? decodeURIComponent(last) : u.hostname;
  } catch { return String(url).slice(0, 60); }
}

function renderMediaList(resources) {
  const list = $('media-list');
  list.innerHTML = '';
  $('media-count').textContent = String(resources.length);
  if (!resources.length) {
    const li = document.createElement('div');
    li.className = 'media-empty';
    li.textContent = '还没嗅探到媒体资源，播放一下视频再看看';
    list.appendChild(li);
    return;
  }
  // The list is informational only since v0.1.16: the actual download
  // button sits on each video's own control bar (best MP4 with audio).
  for (const r of resources) {
    const li = document.createElement('div');
    li.className = 'media-row';
    const name = document.createElement('span');
    name.className = 'media-name'; name.textContent = fileNameOf(r.url); name.title = r.url;
    const fmt = document.createElement('span');
    fmt.className = 'media-fmt'; fmt.textContent = r.format || r.kind || 'media';
    li.append(name, fmt);
    list.appendChild(li);
  }
}

async function refreshMedia() {
  try {
    let merged = [];
    try {
      const data = await sendAction('media-list');
      if (data && Array.isArray(data.resources)) merged = data.resources;
    } catch { /* background list may still have data */ }
    try {
      const tab = await activeTab();
      const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId: tab && tab.id });
      if (res && res.ok && res.data && Array.isArray(res.data.resources)) {
        const seen = new Set(merged.map((r) => r.url));
        merged = merged.concat(res.data.resources.filter((r) => !seen.has(r.url)));
      }
    } catch { /* keep live scan */ }
    renderMediaList(merged);
  } catch { /* count is best-effort */ }
}

async function refreshTranslateState() {
  try {
    const data = await sendAction('translate-state');
    trState = { on: Boolean(data && data.on), site: (data && data.site) || '', skipped: Boolean(data && data.skipped) };
    const label = trState.skipped ? '本站不翻译' : (trState.on ? '本站已开启' : '本站未开启');
    document.querySelectorAll('.tr-state').forEach((el) => { el.textContent = label; el.classList.toggle('off', !trState.on); });
    document.querySelectorAll('.tr-state-text').forEach((el) => { el.textContent = label + (data && data.blocked ? `，已挡下谩骂 ${data.blocked} 条` : ''); });
    const settings = await getSettings();
    updateSkipButton(settings);
  } catch { /* content script not ready on this page */ }
}

// ---------- wiring ----------

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('panel-page').hidden = tab.dataset.tab !== 'page';
    $('panel-translate').hidden = tab.dataset.tab !== 'translate';
    $('panel-features').hidden = tab.dataset.tab !== 'features';
    if (tab.dataset.tab === 'page') { refreshMedia(); refreshClipButton(); }
    if (tab.dataset.tab === 'translate') { renderTranslatePanel(); refreshTranslateState(); }
  });
});

document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => runAction(btn.dataset.action));
});
$('media-refresh').addEventListener('click', refreshMedia);
$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('btn-manage-providers').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('summary-download').addEventListener('click', () => {
  if (!lastSummary) return;
  const safe = lastSummary.title.replace(/[\\/:*?"<>|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '全文总结';
  const md = `# ${lastSummary.title}\n\n${lastSummary.summary}\n`;
  const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${safe}-总结.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  setStatus('总结已下载为 MD');
});

renderFeatures();
renderTranslatePanel();
refreshMedia();
refreshTranslateState();
refreshClipButton();

// The side panel stays open while the user browses: when the active tab
// changes or finishes loading, re-read what belongs to the current page.
if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(() => { refreshMedia(); refreshTranslateState(); renderFeatures(); refreshClipButton(); });
  chrome.tabs.onUpdated.addListener((_tabId, info) => {
    if (info && info.status === 'complete') { refreshMedia(); refreshTranslateState(); }
  });
}
