// Nexora 悬浮窗：本页动作、媒体计数与独立媒体页入口、翻译服务
// （引擎/方向/供应商）。全部功能常开，没有功能开关。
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
async function sendAction(action, payload) {
  const tab = await activeTab();
  if (!tab || !tab.id) throw new Error('找不到当前标签页');
  // 重型页面上内容脚本注册监听较晚，首发消息会撞上「接收端不存在」；
  // 这种错误重试几次通常就通了，别让用户觉得按钮没反应。
  let lastErr = null;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'nexora/action', action, payload });
      if (!res || !res.ok) throw new Error((res && res.error) || '这一步没做成');
      return res.data;
    } catch (e) {
      lastErr = e;
      if (!/Receiving end does not exist|Could not establish connection/.test(String((e && e.message) || e))) throw e;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  throw lastErr;
}

// ---------- 本页 ----------

async function runAction(action) {
  setStatus('处理中…');
  try {
    const data = await sendAction(action);
    if (action === 'translate') {
      if (data && data.toggled === 'off') setStatus('这一页的翻译关了，页面已还原');
      else if (data) setStatus(`翻译开了：先翻 ${data.translated}/${data.total} 段，这页新出现的内容也会跟着翻；关掉或离开这页就停${data.capped ? '（内容很多，靠后的滚动到再翻）' : ''}`);
      refreshTranslateState();
    } else if (action === 'pick-hide') setStatus('在页面上点一下要藏的东西就行，点错了去设置里删规则');
    else setStatus('好了');
  } catch (err) { setStatus(String(err.message || err), true); }
}

// ---------- 媒体（v0.1.30 起独立成页，面板只留计数与入口） ----------

async function refreshMediaCount() {
  try {
    const urls = new Set();
    try {
      const data = await sendAction('media-list');
      if (data && Array.isArray(data.resources)) data.resources.forEach((r) => { if (r && r.url) urls.add(r.url); });
    } catch { /* background 那路可能还有 */ }
    try {
      const tab = await activeTab();
      const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId: tab && tab.id });
      if (res && res.ok && res.data && Array.isArray(res.data.resources)) res.data.resources.forEach((r) => { if (r && r.url) urls.add(r.url); });
    } catch { /* 只用实时扫描 */ }
    $('media-count').textContent = String(urls.size);
  } catch { /* 计数尽力而为 */ }
}

async function openMediaPage() {
  try {
    const tab = await activeTab();
    const url = chrome.runtime.getURL('src/ui/media.html') + (tab && tab.id ? `?tab=${tab.id}` : '');
    await chrome.tabs.create({ url });
  } catch (e) { setStatus(String(e.message || e), true); }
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
    segWire('seg-engine', t.engine || 'google', async (v) => { await setSettings({ translate: { engine: v } }); setStatus(v === 'google' ? '翻译引擎切到免费引擎（Google/微软双通道），刷新网页生效' : '翻译引擎切到 AI 服务，刷新网页生效'); });
    segWire('seg-script', t.chineseScript || 'off', async (v) => { await setSettings({ translate: { chineseScript: v } }); setStatus('简繁设置改了，重新翻译后生效'); });
    segWire('seg-reply', t.replyLang || 'follow', async (v) => { await setSettings({ translate: { replyLang: v } }); setStatus('回复语言改了'); });
    // 只传变更的字段，mergeSettings 会深合并——展开渲染时捕获的旧 directions
    // 会把另一个方向开关刚改的值覆盖还原（连续切换两开关时必现）。
    $('dir-to').onchange = async (e) => { await setSettings({ translate: { directions: { toTarget: e.target.checked } } }); setStatus('方向开关改了，重新翻译后生效'); };
    $('dir-from').onchange = async (e) => { await setSettings({ translate: { directions: { fromTarget: e.target.checked } } }); setStatus('方向开关改了，重新翻译后生效'); };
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
    p.textContent = '还没配 AI 服务。不配也能用免费引擎（Google/微软双通道）翻译；想用 AI 引擎翻译就配一个。';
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
    trState = { on: Boolean(data && data.on), always: Boolean(data && data.always), site: (data && data.site) || '', skipped: Boolean(data && data.skipped) };
    // 两个开关是「本站始终翻译」（持久）；「翻译此页」按钮只管这一次，
    // 它的文案随本页会话状态走。
    document.querySelectorAll('#site-toggle-2').forEach((el) => { el.checked = trState.always; });
    const tb = document.querySelector('[data-action="translate"]');
    if (tb) tb.textContent = trState.on ? '还原原文' : '翻译此页';
    const bn = $('blocked-note');
    if (bn) bn.textContent = data && data.blocked ? `，已挡下谩骂 ${data.blocked} 条` : '';
    updateSkipButton();
  } catch { /* 本页内容脚本还没就绪 */ }
}

async function runAlwaysTranslate(on) {
  setStatus('处理中…');
  try {
    const data = await sendAction('translate-always', { on });
    if (data && data.always) setStatus('本站始终翻译开了：以后每次打开这个站都会自动翻');
    else setStatus('本站始终翻译关了：以后打开这个站默认不翻，要翻点「翻译此页」或按 Alt+T');
  } catch (err) { setStatus(String(err.message || err), true); }
  refreshTranslateState();
}

// ---------- 接线 ----------

document.querySelectorAll('#site-toggle-2').forEach((box) => {
  box.addEventListener('change', () => runAlwaysTranslate(box.checked));
});
document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => runAction(btn.dataset.action));
});
$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('btn-manage-providers').addEventListener('click', () => chrome.runtime.openOptionsPage());

$('open-media').addEventListener('click', openMediaPage);

refreshHidden();
renderTranslatePanel();
refreshMediaCount();
refreshTranslateState();

// 悬浮窗开着时用户继续浏览：活动标签切换/加载完成时刷新本页数据。
if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(() => { refreshMediaCount(); refreshTranslateState(); refreshHidden(); });
  chrome.tabs.onUpdated.addListener((_tabId, info) => {
    if (info && info.status === 'complete') { refreshMediaCount(); refreshTranslateState(); }
  });
}
