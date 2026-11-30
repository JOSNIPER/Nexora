// Nexora 媒体页（独立标签页，v0.1.30 自悬浮窗拆出）：猫抓式嗅探列表
// （筛选/预览/复制/下载/HLS 合并）+ 页面视频媒体控制。
// 操作对象是打开本页时所在的标签（URL ?tab= 指定），不是本页自己。
import { formatSize } from '../features/media/sniffer.js';
import { mergeHlsToMp4, parsePlaylist, variantLabel } from '../features/media/hls.js';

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
const mediaCancel = new Map(); // url -> {aborted} 取消令牌
let variantChoices = null; // { url, variants } 待选清晰度的主列表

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
    const mseHint = $('media-mse-hint');
    if (mseHint) mseHint.hidden = !(mediaAll.length > 0 && mediaAll.every((x) => x.kind === 'segment'));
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
  if (mediaBusy.has(r.url)) {
    const btnCancel = document.createElement('button');
    btnCancel.className = 'mini'; btnCancel.type = 'button'; btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => { const t = mediaCancel.get(r.url); if (t) t.aborted = true; });
    row.appendChild(btnCancel);
  }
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
    p.textContent = 'HLS 播放列表：点「下载」会在线合并成一个 MP4。主列表有多档清晰度时会先让你选。';
    d.appendChild(p);
    if (variantChoices && variantChoices.url === r.url) {
      const box = document.createElement('div');
      box.className = 'mc-btns';
      for (const v of variantChoices.variants) {
        const b = document.createElement('button');
        b.className = 'mini'; b.type = 'button';
        b.textContent = `合并 ${variantLabel(v)}`;
        b.addEventListener('click', () => downloadResource(r, v.url).catch((e) => setStatus(String(e.message || e), true)));
        box.appendChild(b);
      }
      d.appendChild(box);
    }
  }
  return d;
}

// 下载文件名：资源名是 playlist/index 这类通用名时，用网页标题命名。
const GENERIC_NAMES = new Set(['playlist', 'index', 'master', 'manifest', 'videoplayback', 'media', 'stream', 'play']);
function downloadName(r, ext) {
  let base = String(r.name || '').replace(/\.[a-z0-9]{2,5}$/i, '');
  if ((!base || GENERIC_NAMES.has(base.toLowerCase())) && mediaPageTitle) base = mediaPageTitle.slice(0, 80);
  return safeFilename(base || 'media', ext);
}

function safeFilename(name, fallbackExt) {
  let n = String(name || 'media').replace(/[\\/:*?"<>|]/g, '_').trim() || 'media';
  if (fallbackExt && !/\.[a-z0-9]{2,5}$/i.test(n)) n += '.' + fallbackExt;
  return n;
}

async function downloadResource(r, variantUrl) {
  if (r.format === 'm3u8') {
    // 主列表有多档清晰度时先让用户选，不写死最高码率（大文件吃内存）。
    if (!variantUrl) {
      try {
        const text = await (await fetch(r.url, { credentials: 'include' })).text();
        const parsed = parsePlaylist(text, r.url);
        if (parsed.type === 'master' && parsed.variants.length > 1) {
          variantChoices = { url: r.url, variants: parsed.variants };
          mediaExpanded = r.url;
          renderMediaList();
          setStatus('这个列表有多档清晰度，在展开区选一档再合并');
          return;
        }
      } catch { /* 探测失败就按默认（最高码率）直接合 */ }
    }
    const token = { aborted: false };
    mediaCancel.set(r.url, token);
    mediaBusy.set(r.url, '合并中 0%');
    renderMediaList();
    try {
      const out = await mergeHlsToMp4(r.url, {
        variantUrl,
        signal: token,
        onProgress: (done, total) => { mediaBusy.set(r.url, `合并中 ${Math.round((done / total) * 100)}%`); renderMediaList(); },
      });
      const blobUrl = URL.createObjectURL(out.blob);
      await chrome.downloads.download({ url: blobUrl, filename: downloadName(r, 'mp4') });
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      setStatus(`合并完成：${out.segments} 个分片${out.duration ? `，时长约 ${fmtTime(out.duration)}` : ''}，已开始下载`);
    } catch (e) {
      if (token.aborted) setStatus('合并已取消');
      else throw e;
    } finally {
      mediaBusy.delete(r.url);
      mediaCancel.delete(r.url);
      renderMediaList();
    }
    return;
  }
  await chrome.downloads.download({ url: r.url, filename: downloadName(r, r.ext) });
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

// ---------- 接线 ----------

$('media-filter').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    mediaFilter = b.dataset.v;
    $('media-filter').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderMediaList();
  });
});
$('btn-refresh').addEventListener('click', () => { refreshMedia(); });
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

refreshMedia();
// 资源会随着来源页播放不断新增：没展开预览、没在合并时，轻量自动刷新。
setInterval(() => { if (mediaExpanded === null && mediaBusy.size === 0) refreshMedia(); }, 4000);
