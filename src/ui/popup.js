// Nexora 悬浮窗：本页动作、媒体资源（猫抓式嗅探列表 + 预览/下载/
// 媒体控制）、翻译服务（引擎/方向/供应商）。全部功能常开，没有功能开关。
import { callChatModel } from '../features/translate/providers.js';
import { formatSize } from '../features/media/sniffer.js';
import { mergeHlsToMp4 } from '../features/media/hls.js';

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
      if (data && data.toggled === 'off') setStatus('本站自动翻译关了，页面已还原，这个站以后不再自动翻');
      else if (data) setStatus(`本站自动翻译开了：先翻 ${data.translated}/${data.total} 段，往下刷、切页出现的新内容会自动翻${data.capped ? '（内容很多，靠后的滚动到再翻）' : ''}`);
      refreshTranslateState();
    } else if (action === 'pick-hide') setStatus('在页面上点一下要藏的东西就行，点错了去设置里删规则');
    else setStatus('好了');
  } catch (err) { setStatus(String(err.message || err), true); }
}

// ---------- 媒体资源（猫抓式列表） ----------

const KIND_LABEL = { video: '视频', audio: '音频', stream: '列表', segment: '分段' };
let mediaAll = [];
let mediaFilter = 'all';
let mediaPaused = false;
let mediaPageTitle = '';
const mediaSelected = new Set();
let mediaExpanded = null;
const mediaBusy = new Map(); // url -> 按钮上的进度文案

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

async function refreshMedia() {
  // 内容脚本扫描 + background webRequest 捕获两路合并（按 URL 去重，
  // 后到字段补齐先到的缺项）。
  try {
    const byUrl = new Map();
    const put = (r) => {
      if (!r || !r.url) return;
      const old = byUrl.get(r.url);
      if (!old) { byUrl.set(r.url, { ...r }); return; }
      for (const k of ['size', 'mime', 'duration', 'vw', 'vh', 'name', 'kind', 'ext', 'format']) {
        if ((old[k] === undefined || old[k] === '') && r[k] !== undefined && r[k] !== '') old[k] = r[k];
      }
    };
    try {
      const data = await sendAction('media-list');
      if (data && Array.isArray(data.resources)) data.resources.forEach(put);
    } catch { /* background 那路可能还有 */ }
    try {
      const tab = await activeTab();
      mediaPageTitle = (tab && tab.title) || '';
      const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId: tab && tab.id });
      if (res && res.ok && res.data) {
        if (Array.isArray(res.data.resources)) res.data.resources.forEach(put);
        mediaPaused = Boolean(res.data.paused);
      }
    } catch { /* 只用实时扫描 */ }
    mediaAll = [...byUrl.values()];
    for (const u of [...mediaSelected]) if (!byUrl.has(u)) mediaSelected.delete(u);
    $('media-count').textContent = String(mediaAll.length);
    $('media-pause').textContent = mediaPaused ? '继续捕捉' : '暂停捕捉';
    renderMediaList();
  } catch { /* 列表尽力而为 */ }
}

function visibleMedia() {
  return mediaFilter === 'all' ? mediaAll : mediaAll.filter((r) => r.kind === mediaFilter);
}

function renderMediaList() {
  const box = $('media-list');
  box.textContent = '';
  const rows = visibleMedia();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'media-empty';
    empty.textContent = mediaAll.length ? '这个分类下没有资源' : '还没捕捉到媒体资源，播放一下页面里的视频/音频再看';
    box.appendChild(empty);
  }
  for (const r of rows) box.appendChild(mediaRow(r));
  $('media-sel-note').textContent = `已选 ${mediaSelected.size}`;
  const all = $('media-check-all');
  all.checked = rows.length > 0 && rows.every((r) => mediaSelected.has(r.url));
}

function mediaRow(r) {
  const wrap = document.createElement('div');
  wrap.className = 'media-item';
  const row = document.createElement('div');
  row.className = 'media-row';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = mediaSelected.has(r.url);
  check.addEventListener('change', () => { if (check.checked) mediaSelected.add(r.url); else mediaSelected.delete(r.url); renderMediaList(); });
  const tag = document.createElement('span');
  tag.className = `media-tag media-tag-${r.kind || 'video'}`;
  tag.textContent = KIND_LABEL[r.kind] || r.kind || '媒体';
  const main = document.createElement('div');
  main.className = 'media-main';
  const name = document.createElement('div');
  name.className = 'media-name';
  name.textContent = r.name || r.url;
  name.title = r.url;
  const sub = document.createElement('div');
  sub.className = 'media-sub';
  sub.textContent = [r.format || r.ext || '', formatSize(r.size), r.duration ? fmtTime(r.duration) : '', (r.vw && r.vh) ? `${r.vw}x${r.vh}` : ''].filter(Boolean).join(' · ');
  main.append(name, sub);
  const btnPreview = document.createElement('button');
  btnPreview.className = 'mini'; btnPreview.type = 'button';
  btnPreview.textContent = mediaExpanded === r.url ? '收起' : '预览';
  btnPreview.addEventListener('click', () => { mediaExpanded = mediaExpanded === r.url ? null : r.url; renderMediaList(); });
  const btnCopy = document.createElement('button');
  btnCopy.className = 'mini'; btnCopy.type = 'button'; btnCopy.textContent = '复制';
  btnCopy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(r.url); setStatus('链接已复制'); }
    catch { setStatus('复制失败，展开预览后可手动复制', true); }
  });
  const btnDl = document.createElement('button');
  btnDl.className = 'mini'; btnDl.type = 'button';
  btnDl.textContent = mediaBusy.get(r.url) || '下载';
  btnDl.disabled = mediaBusy.has(r.url);
  btnDl.addEventListener('click', () => downloadResource(r).catch((e) => setStatus(String(e.message || e), true)));
  row.append(check, tag, main, btnPreview, btnCopy, btnDl);
  wrap.appendChild(row);
  if (mediaExpanded === r.url) wrap.appendChild(mediaDetail(r));
  return wrap;
}

function mediaDetail(r) {
  const d = document.createElement('div');
  d.className = 'media-detail';
  const lines = [];
  if (mediaPageTitle) lines.push(`标题：${mediaPageTitle}`);
  if (r.mime) lines.push(`MIME：${r.mime}`);
  lines.push(`格式：${r.format || r.ext || '-'}${r.duration ? ` · 时长 ${fmtTime(r.duration)}` : ''}${(r.vw && r.vh) ? ` · 分辨率 ${r.vw}x${r.vh}` : ''}${r.size ? ` · 大小 ${formatSize(r.size)}` : ''}`);
  for (const t of lines) {
    const p = document.createElement('p');
    p.className = 'media-detail-line';
    p.textContent = t;
    d.appendChild(p);
  }
  const url = document.createElement('p');
  url.className = 'media-url';
  url.textContent = r.url;
  d.appendChild(url);
  if (r.kind === 'video' || r.kind === 'audio') {
    const player = document.createElement(r.kind === 'video' ? 'video' : 'audio');
    player.controls = true;
    player.src = r.url;
    player.className = 'media-preview';
    if (r.kind === 'audio') player.style.height = '36px';
    d.appendChild(player);
  } else if (r.format === 'm3u8') {
    const p = document.createElement('p');
    p.className = 'media-detail-line';
    p.textContent = 'HLS 播放列表：点「下载」会在线合并成一个 MP4。';
    d.appendChild(p);
  }
  return d;
}

function safeFilename(name, fallbackExt) {
  let n = String(name || 'media').replace(/[\\/:*?"<>|]/g, '_').trim() || 'media';
  if (fallbackExt && !/\.[a-z0-9]{2,5}$/i.test(n)) n += '.' + fallbackExt;
  return n;
}

async function downloadResource(r) {
  if (r.format === 'm3u8') {
    mediaBusy.set(r.url, '合并中 0%');
    renderMediaList();
    try {
      const out = await mergeHlsToMp4(r.url, {
        onProgress: (done, total) => { mediaBusy.set(r.url, `合并中 ${Math.round((done / total) * 100)}%`); renderMediaList(); },
      });
      const blobUrl = URL.createObjectURL(out.blob);
      await chrome.downloads.download({ url: blobUrl, filename: safeFilename(String(r.name || 'video').replace(/\.m3u8$/i, ''), 'mp4') });
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      setStatus(`合并完成：${out.segments} 个分片${out.duration ? `，时长约 ${fmtTime(out.duration)}` : ''}，已开始下载`);
    } finally {
      mediaBusy.delete(r.url);
      renderMediaList();
    }
    return;
  }
  await chrome.downloads.download({ url: r.url, filename: safeFilename(r.name, r.ext) });
  if (r.format === 'dash') setStatus('DASH 播放列表已下载（.mpd 本身不是视频，合并暂不支持）');
  else setStatus(`开始下载：${r.name || r.url}`);
}

async function downloadSelected() {
  const rows = mediaAll.filter((r) => mediaSelected.has(r.url));
  if (!rows.length) { setStatus('先勾选要下载的资源', true); return; }
  let ok = 0;
  const errs = [];
  for (const r of rows) {
    try { await downloadResource(r); ok += 1; } catch (e) { errs.push(`${r.name || r.url}：${e.message || e}`); }
  }
  setStatus(errs.length ? `下载 ${ok}/${rows.length}，失败：${errs[0]}` : `已开始下载 ${ok} 个`, errs.length > 0);
}

// ---------- 媒体控制 ----------

let mcVideos = [];
let mcIndex = 0;
let mcTimer = null;

function fmtClock(sec) { return fmtTime(sec); }

async function refreshMediaControl(rebuild = true) {
  let videos;
  try {
    const data = await sendAction('media-videos');
    videos = (data && data.videos) || [];
  } catch { videos = []; }
  const card = $('mc-card');
  if (!videos.length) { card.hidden = true; mcVideos = []; return; }
  card.hidden = false;
  const countChanged = videos.length !== mcVideos.length;
  mcVideos = videos;
  if (mcIndex >= mcVideos.length) mcIndex = 0;
  if (rebuild || countChanged) {
    const sel = $('mc-select');
    sel.textContent = '';
    mcVideos.forEach((v, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `视频 ${i + 1}${v.vw ? `（${v.vw}x${v.vh}）` : ''}`;
      sel.appendChild(o);
    });
    sel.value = String(mcIndex);
  }
  renderMcState();
}

function renderMcState() {
  const v = mcVideos[mcIndex];
  if (!v) return;
  $('mc-toggle').textContent = v.paused ? '播放' : '暂停';
  $('mc-rate').textContent = `${(v.rate || 1).toFixed(1)}x`;
  $('mc-time').textContent = `${fmtClock(v.currentTime)} / ${fmtClock(v.duration)}`;
  const seek = $('mc-seek');
  seek.max = v.duration > 0 ? String(v.duration) : '100';
  if (document.activeElement !== seek) seek.value = String(v.currentTime || 0);
  const vol = $('mc-volume');
  if (document.activeElement !== vol) vol.value = String(Math.round((v.muted ? 0 : v.volume || 0) * 100));
  $('mc-mute').textContent = v.muted ? '取消静音' : '静音';
  $('mc-loop').textContent = v.loop ? '循环中' : '循环';
}

async function mcCommand(cmd, value) {
  try {
    const st = await sendAction('media-control', { i: mcIndex, cmd, value });
    if (st) { mcVideos[mcIndex] = st; renderMcState(); }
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
    segWire('seg-engine', t.engine || 'google', async (v) => { await setSettings({ translate: { engine: v } }); setStatus(v === 'google' ? '翻译引擎切到 Google 免费，刷新网页生效' : '翻译引擎切到 AI 服务，刷新网页生效'); });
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
    // 本站开关与面板其他开关共用同一个滑动开关组件。
    document.querySelectorAll('#site-toggle, #site-toggle-2').forEach((el) => { el.checked = trState.on; });
    const bn = $('blocked-note');
    if (bn) bn.textContent = data && data.blocked ? `，已挡下谩骂 ${data.blocked} 条` : '';
    updateSkipButton();
  } catch { /* 本页内容脚本还没就绪 */ }
}

// ---------- 接线 ----------

document.querySelectorAll('#site-toggle, #site-toggle-2').forEach((box) => {
  box.addEventListener('change', () => runAction('translate'));
});
document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => runAction(btn.dataset.action));
});
$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('btn-manage-providers').addEventListener('click', () => chrome.runtime.openOptionsPage());

// 媒体列表接线
$('media-filter').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    mediaFilter = b.dataset.v;
    $('media-filter').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderMediaList();
  });
});
$('media-pause').addEventListener('click', async () => {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'nexora/media/set-paused', payload: { paused: !mediaPaused } });
    mediaPaused = Boolean(res && res.ok && res.data && res.data.paused);
    $('media-pause').textContent = mediaPaused ? '继续捕捉' : '暂停捕捉';
    setStatus(mediaPaused ? '捕捉暂停了（已捕捉的还在列表里）' : '继续捕捉');
  } catch (e) { setStatus(String(e.message || e), true); }
});
$('media-clear').addEventListener('click', async () => {
  try {
    const tab = await activeTab();
    try { await sendAction('media-clear'); } catch { /* 内容脚本不在也照常清后台 */ }
    await chrome.runtime.sendMessage({ type: 'nexora/media/clear', tabId: tab && tab.id });
    mediaSelected.clear();
    mediaExpanded = null;
    await refreshMedia();
    setStatus('列表清了（页面上还在的媒体会被重新扫到）');
  } catch (e) { setStatus(String(e.message || e), true); }
});
$('media-check-all').addEventListener('change', (e) => {
  for (const r of visibleMedia()) { if (e.target.checked) mediaSelected.add(r.url); else mediaSelected.delete(r.url); }
  renderMediaList();
});
$('media-invert').addEventListener('click', () => {
  for (const r of visibleMedia()) { if (mediaSelected.has(r.url)) mediaSelected.delete(r.url); else mediaSelected.add(r.url); }
  renderMediaList();
});
$('media-download-sel').addEventListener('click', () => downloadSelected().catch((e) => setStatus(String(e.message || e), true)));

// 媒体控制接线
$('mc-select').addEventListener('change', (e) => { mcIndex = Number(e.target.value) || 0; renderMcState(); });
$('mc-toggle').addEventListener('click', () => mcCommand('toggle'));
$('mc-rate-down').addEventListener('click', () => { const v = mcVideos[mcIndex]; if (v) mcCommand('rate', Math.max(0.1, (v.rate || 1) - 0.25)); });
$('mc-rate-up').addEventListener('click', () => { const v = mcVideos[mcIndex]; if (v) mcCommand('rate', Math.min(4, (v.rate || 1) + 0.25)); });
$('mc-mute').addEventListener('click', () => mcCommand('mute'));
$('mc-loop').addEventListener('click', () => mcCommand('loop'));
$('mc-pip').addEventListener('click', () => mcCommand('pip'));
$('mc-fs').addEventListener('click', () => mcCommand('fullscreen'));
$('mc-snap').addEventListener('click', async () => { await mcCommand('snap'); setStatus('已截图（看浏览器下载）'); });
$('mc-seek').addEventListener('change', (e) => mcCommand('seek', Number(e.target.value)));
$('mc-volume').addEventListener('input', (e) => mcCommand('volume', Number(e.target.value) / 100));

refreshHidden();
renderTranslatePanel();
refreshMedia();
refreshTranslateState();
refreshMediaControl();
mcTimer = setInterval(() => { if (!$('mc-card').hidden) refreshMediaControl(false); }, 1500);

// 悬浮窗开着时用户继续浏览：活动标签切换/加载完成时刷新本页数据。
if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(() => { refreshMedia(); refreshTranslateState(); refreshHidden(); refreshMediaControl(); });
  chrome.tabs.onUpdated.addListener((_tabId, info) => {
    if (info && info.status === 'complete') { refreshMedia(); refreshTranslateState(); refreshMediaControl(); }
  });
}
