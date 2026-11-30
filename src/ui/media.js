// Nexora 媒体页（独立标签页，v0.1.30 自悬浮窗拆出）：猫抓式嗅探列表
// （筛选/预览/复制/下载/HLS 合并）+ 页面视频媒体控制。
// 操作对象是打开本页时所在的标签（URL ?tab= 指定），不是本页自己。
import { formatSize } from '../features/media/sniffer.js';
import { mergeHlsToMp4 } from '../features/media/hls.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
function setStatus(text, isError = false) {
  statusEl.textContent = text || '';
  statusEl.classList.toggle('error', Boolean(isError && text));
}

// ---------- 目标标签 ----------

const wantedTabId = Number(new URLSearchParams(location.search).get('tab')) || null;
let tabId = null;
let mediaPageTitle = '';

async function resolveTab() {
  if (tabId) return tabId;
  if (wantedTabId) {
    try { const t = await chrome.tabs.get(wantedTabId); if (t) { tabId = t.id; mediaPageTitle = t.title || ''; return tabId; } } catch { /* 标签已关，退回活动标签 */ }
  }
  const tabs = await chrome.tabs.query({ active: true });
  for (const t of tabs) {
    try {
      const w = await chrome.windows.get(t.windowId);
      if (w && w.type === 'normal') { tabId = t.id; mediaPageTitle = t.title || ''; return tabId; }
    } catch { /* ignore */ }
  }
  if (tabs[0]) { tabId = tabs[0].id; mediaPageTitle = tabs[0].title || ''; }
  return tabId;
}

async function sendAction(action, payload) {
  const id = await resolveTab();
  if (!id) throw new Error('找不到来源标签页');
  let lastErr = null;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await chrome.tabs.sendMessage(id, { type: 'nexora/action', action, payload });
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

// ---------- 媒体资源（猫抓式列表） ----------

const KIND_LABEL = { video: '视频', audio: '音频', stream: '列表', segment: '分段' };
let mediaAll = [];
let mediaFilter = 'all';
let mediaPaused = false;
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
    let pausedKnown = false;
    try {
      const id = await resolveTab();
      try { const t = await chrome.tabs.get(id); if (t && t.title) mediaPageTitle = t.title; } catch { /* ignore */ }
      const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId: id });
      if (res && res.ok && res.data) {
        if (Array.isArray(res.data.resources)) res.data.resources.forEach(put);
        mediaPaused = Boolean(res.data.paused);
        pausedKnown = true;
      }
    } catch { /* 只用实时扫描 */ }
    // 暂停捕捉时内容脚本通道也必须停：否则页面侧嗅探的新资源照样并进
    // 列表，「暂停」形同虚设（background 那路早已停了）。
    if (!(pausedKnown && mediaPaused)) {
      try {
        const data = await sendAction('media-list');
        if (data && Array.isArray(data.resources)) data.resources.forEach(put);
      } catch { /* background 那路可能还有 */ }
    }
    // 可直接下载/播放的排前面，分段沉底——否则 YouTube/B 站一打开就是
    // 满屏分段，真正的视频文件反而找不到。
    const KIND_RANK = { video: 0, audio: 1, stream: 2, segment: 3 };
    mediaAll = [...byUrl.values()].sort((a, b) => (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9));
    for (const u of [...mediaSelected]) if (!byUrl.has(u)) mediaSelected.delete(u);
    $('media-count').textContent = String(mediaAll.length);
    $('media-pause').textContent = mediaPaused ? '继续捕捉' : '暂停捕捉';
    $('page-title').textContent = mediaPageTitle ? `来源：${mediaPageTitle}` : '';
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
    empty.textContent = mediaAll.length ? '这个分类下没有资源' : '还没捕捉到媒体资源，播放一下来源页面里的视频/音频再看';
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
  const segKind = r.kind === 'segment' && r.mime ? (r.mime.startsWith('audio/') ? '音频分段' : '视频分段') : '';
  sub.textContent = [segKind, r.format || r.ext || '', formatSize(r.size), r.duration ? fmtTime(r.duration) : '', (r.vw && r.vh) ? `${r.vw}x${r.vh}` : ''].filter(Boolean).join(' · ');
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
    // 倍速与全局倍速是同一件事：写回设置，其他标签/框架跟着同步，
    // 也免得页面 DOM 一变就被全局倍率的 MutationObserver 改回去。
    if (cmd === 'rate' && st) {
      try { await chrome.runtime.sendMessage({ type: 'nexora/settings/set', payload: { videoSpeed: { currentRate: st.rate } } }); } catch { /* 同步尽力而为 */ }
    }
    return true;
  } catch (e) { setStatus(String(e.message || e), true); return false; }
}

// ---------- 接线 ----------

$('media-filter').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    mediaFilter = b.dataset.v;
    $('media-filter').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderMediaList();
  });
});
$('btn-refresh').addEventListener('click', () => { refreshMedia(); refreshMediaControl(); });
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
    const id = await resolveTab();
    try { await sendAction('media-clear'); } catch { /* 内容脚本不在也照常清后台 */ }
    await chrome.runtime.sendMessage({ type: 'nexora/media/clear', tabId: id });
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

$('mc-select').addEventListener('change', (e) => { mcIndex = Number(e.target.value) || 0; renderMcState(); });
$('mc-toggle').addEventListener('click', () => mcCommand('toggle'));
$('mc-rate-down').addEventListener('click', () => { const v = mcVideos[mcIndex]; if (v) mcCommand('rate', Math.max(0.1, Math.round(((v.rate || 1) - 0.1) * 10) / 10)); });
$('mc-rate-up').addEventListener('click', () => { const v = mcVideos[mcIndex]; if (v) mcCommand('rate', Math.min(4, Math.round(((v.rate || 1) + 0.1) * 10) / 10)); });
$('mc-mute').addEventListener('click', () => mcCommand('mute'));
$('mc-loop').addEventListener('click', () => mcCommand('loop'));
$('mc-pip').addEventListener('click', () => mcCommand('pip'));
// 全屏不发命令：经消息转发的 requestFullscreen 没有用户激活、浏览器
// 必拒。点了一律给说明，让用户去页面播放器里全屏。
$('mc-fs').addEventListener('click', () => setStatus('全屏请在页面播放器里操作（浏览器不许扩展代劳）'));
$('mc-snap').addEventListener('click', async () => { const ok = await mcCommand('snap'); if (ok) setStatus('已截图（看浏览器下载）'); });
$('mc-seek').addEventListener('change', (e) => mcCommand('seek', Number(e.target.value)));
$('mc-volume').addEventListener('input', (e) => mcCommand('volume', Number(e.target.value) / 100));

refreshMedia();
refreshMediaControl();
setInterval(() => { if (!$('mc-card').hidden) refreshMediaControl(false); }, 1500);
// 资源会随着来源页播放不断新增：没展开预览、没在合并时，轻量自动刷新。
setInterval(() => { if (mediaExpanded === null && mediaBusy.size === 0) refreshMedia(); }, 4000);
