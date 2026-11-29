// Nexora 悬浮窗：两页签——本页（页面动作 + 媒体计数）、
// 翻译服务（引擎/方向/供应商）。全部功能常开，没有功能开关。
import { callChatModel } from '../features/translate/providers.js';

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

// 悬浮窗是独立窗口：它操作的是普通浏览器窗口的活动标签，不是自己。
async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true });
  for (const t of tabs) {
    try {
      const w = await chrome.windows.get(t.windowId);
      if (w && w.type === 'normal') return t;
    } catch { /* ignore */ }
  }
  return tabs[0] || null;
}
async function sendAction(action) {
  const tab = await activeTab();
  if (!tab || !tab.id) throw new Error('找不到当前标签页');
  const res = await chrome.tabs.sendMessage(tab.id, { type: 'nexora/action', action });
  if (!res || !res.ok) throw new Error((res && res.error) || '这一步没做成');
  return res.data;
}

// ---------- 本页 ----------

let lastSummary = null; // { summary, title }

async function runAction(action) {
  setStatus('处理中…');
  try {
    const data = await sendAction(action);
    if (action === 'translate') {
      if (data && data.toggled === 'off') setStatus('本站自动翻译关了，页面已还原，这个站以后不再自动翻');
      else if (data) setStatus(`本站自动翻译开了：先翻 ${data.translated}/${data.total} 段，往下刷、切页出现的新内容会自动翻${data.capped ? '（内容很多，靠后的滚动到再翻）' : ''}`);
      refreshTranslateState();
    } else if (action === 'summarize' && data && data.summary) {
      const tab = await activeTab();
      lastSummary = { summary: data.summary, title: (tab && tab.title) || '全文总结' };
      $('summary-body').textContent = data.summary + (data.complete ? '' : '\n\n（注：本页正文没能完整提取，这份总结可能不全）');
      $('summary-card').hidden = false;
      setStatus('总结好了，在上面这块里看，也能下载为 MD');
    } else if (action === 'save-md' && data) {
      setStatus(`已下载 ${data.filename}（${data.kind === 'selection' ? '选中文字' : '整页'}）`);
    } else if (action === 'pick-hide') setStatus('在页面上点一下要藏的东西就行，点错了去设置里删规则');
    else if (action === 'snapshot') setStatus('截好了，已存到下载文件夹');
    else setStatus('好了');
  } catch (err) { setStatus(String(err.message || err), true); }
}

async function refreshMedia() {
  // 面板只显示计数（v0.1.17 起没有列表）：内容脚本扫描 + background
  // webRequest 捕获两路合并。
  try {
    let merged = [];
    try {
      const data = await sendAction('media-list');
      if (data && Array.isArray(data.resources)) merged = data.resources;
    } catch { /* background 那路可能还有 */ }
    try {
      const tab = await activeTab();
      const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId: tab && tab.id });
      if (res && res.ok && res.data && Array.isArray(res.data.resources)) {
        const seen = new Set(merged.map((r) => r.url));
        merged = merged.concat(res.data.resources.filter((r) => !seen.has(r.url)));
      }
    } catch { /* 只用实时扫描 */ }
    $('media-count').textContent = String(merged.length);
  } catch { /* 计数尽力而为 */ }
}

async function refreshHidden() {
  try {
    const settings = await getSettings();
    const tab = await activeTab();
    const host = tab && tab.url ? new URL(tab.url).hostname : '';
    const rules = (settings.hider && settings.hider.rulesByDomain && settings.hider.rulesByDomain[host]) || [];
    $('hero-sub').textContent = `本站隐藏规则 ${rules.length} 条`;
  } catch { /* best-effort */ }
}

// ---------- 翻译服务 ----------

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
    updateSkipButton();
  } catch (err) { setStatus(String(err.message || err), true); }
}

function updateSkipButton() {
  const btn = $('btn-skip-site');
  btn.textContent = trState.skipped ? '移出名单' : '加入名单';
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

async function refreshTranslateState() {
  try {
    const data = await sendAction('translate-state');
    trState = { on: Boolean(data && data.on), site: (data && data.site) || '', skipped: Boolean(data && data.skipped) };
    // 本站开关是胶囊按钮本体（面上写开/关），不是状态文字。
    document.querySelectorAll('#site-toggle, #site-toggle-2').forEach((el) => {
      el.textContent = trState.on ? '开' : '关';
      el.classList.toggle('on', trState.on);
      el.setAttribute('aria-pressed', String(trState.on));
      el.title = trState.skipped ? '本站在不翻译名单里' : (trState.on ? '本站翻译已开启，点一下关闭' : '本站翻译未开启，点一下开启');
    });
    const bn = $('blocked-note');
    if (bn) bn.textContent = data && data.blocked ? `，已挡下谩骂 ${data.blocked} 条` : '';
    updateSkipButton();
  } catch { /* 本页内容脚本还没就绪 */ }
}

// ---------- 接线 ----------

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('panel-page').hidden = tab.dataset.tab !== 'page';
    $('panel-translate').hidden = tab.dataset.tab !== 'translate';
    if (tab.dataset.tab === 'page') refreshMedia();
    if (tab.dataset.tab === 'translate') { renderTranslatePanel(); refreshTranslateState(); }
  });
});

document.querySelectorAll('#site-toggle, #site-toggle-2').forEach((btn) => {
  btn.addEventListener('click', () => runAction('translate'));
});
document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => runAction(btn.dataset.action));
});
$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('btn-manage-providers').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('summary-download').addEventListener('click', () => {
  if (!lastSummary) return;
  const safe = lastSummary.title.replace(/[\\/:*?"<>|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '全文总结';
  const url = URL.createObjectURL(new Blob([`# ${lastSummary.title}\n\n${lastSummary.summary}\n`], { type: 'text/markdown' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${safe}-总结.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  setStatus('总结已下载为 MD');
});

refreshHidden();
renderTranslatePanel();
refreshMedia();
refreshTranslateState();

// 悬浮窗开着时用户继续浏览：活动标签切换/加载完成时刷新本页数据。
if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(() => { refreshMedia(); refreshTranslateState(); refreshHidden(); });
  chrome.tabs.onUpdated.addListener((_tabId, info) => {
    if (info && info.status === 'complete') { refreshMedia(); refreshTranslateState(); }
  });
}
