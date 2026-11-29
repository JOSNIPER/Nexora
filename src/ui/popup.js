// Popup: feature switch overview + current-page quick actions.
// Message protocol with background / content scripts is unchanged.

const FEATURES = [
  { key: 'translate', label: '网页翻译', desc: '对照或覆盖显示译文，快捷键开关本站（默认 Alt+F，设置里可改），代码块和输入框不会被翻' },
  { key: 'aiSummary', label: 'AI 总结', desc: '把全文提出来，提炼要点和结论' },
  { key: 'clip', label: '网页剪藏', desc: '把正文存成 Markdown 文件到本地，文件名就是页面标题' },
  { key: 'videoSpeed', label: '视频倍速', desc: 'A 减速、D 加速、S 在 1 倍速和上次速度间切换' },
  { key: 'videoSnapshot', label: '视频截图', desc: '播放器右下角有截图按钮，也能在这里截，按原始分辨率存' },
  { key: 'hider', label: '元素隐藏', desc: '点哪藏哪，广告和弹窗不再挡住内容' },
  { key: 'mediaSniffer', label: '媒体嗅探', desc: '找出本页的视频和音频，列出来给你下载' },
];

const statusEl = document.getElementById('status');
function setStatus(text, isError = false) {
  statusEl.textContent = text || '';
  statusEl.classList.toggle('error', Boolean(isError && text));
}

async function getSettings() {
  const res = await chrome.runtime.sendMessage({ type: 'nexora/settings/get' });
  if (!res || !res.ok) throw new Error((res && res.error) || '设置读不到，先去设置页看看');
  return res.data;
}

function updatePill(settings) {
  const pill = document.getElementById('state-pill');
  const anyOn = FEATURES.some(({ key }) => settings.features && settings.features[key]);
  pill.textContent = anyOn ? '运行中' : '已停用';
  pill.classList.toggle('off', !anyOn);
}

async function renderFeatures() {
  const wrap = document.getElementById('features');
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
          await chrome.runtime.sendMessage({ type: 'nexora/settings/set', payload: { features: { [key]: box.checked } } });
          const fresh = await getSettings();
          updatePill(fresh);
          setStatus(`${label}已${box.checked ? '打开' : '关掉'}，刷新网页后生效`);
        } catch (err) { setStatus(String(err.message || err), true); }
      });
      tglWrap.append(box, tgl);
      row.append(text, tglWrap);
      wrap.appendChild(row);
    }
    renderHiddenCount(settings);
  } catch (err) {
    setStatus(String(err.message || err), true);
  }
}

async function renderHiddenCount(settings) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const host = tab && tab.url ? new URL(tab.url).hostname : '';
    const rules = (settings.hider && settings.hider.rulesByDomain && settings.hider.rulesByDomain[host]) || [];
    document.getElementById('hidden-count').textContent = `本站隐藏规则 ${rules.length} 条`;
  } catch { /* best-effort */ }
}

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab && tab.id;
}

async function runAction(action) {
  setStatus('处理中…');
  try {
    const tabId = await activeTabId();
    if (!tabId) throw new Error('找不到当前标签页');
    const res = await chrome.tabs.sendMessage(tabId, { type: 'nexora/action', action });
    if (!res || !res.ok) throw new Error((res && res.error) || '这一步没做成');
    if (action === 'translate' && res.data && res.data.toggled === 'off') setStatus('本站自动翻译关了，页面已还原，这个站以后不再自动翻');
    else if (action === 'translate' && res.data) setStatus(`本站自动翻译开了：先翻 ${res.data.translated}/${res.data.total} 段，往下刷、切页出现的新内容会自动翻${res.data.capped ? '（内容很多，靠后的滚动到再翻）' : ''}`);
    else if (action === 'summarize' && res.data && res.data.summary) {
      const card = document.getElementById('summary-card');
      document.getElementById('summary-text').textContent = res.data.summary + (res.data.complete ? '' : '\n\n（注：本页正文没能完整提取，这份总结可能不全）');
      card.classList.remove('hidden');
      setStatus('总结好了，在上面这块里看');
    }
    else if (action === 'pick-hide') setStatus('在页面上点一下要藏的东西就行，点错了去设置里删规则');
    else setStatus('好了');
  } catch (err) {
    setStatus(String(err.message || err), true);
  }
}

function fileNameOf(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop();
    return last ? decodeURIComponent(last) : u.hostname;
  } catch { return String(url).slice(0, 60); }
}

function renderMediaList(resources) {
  const list = document.getElementById('media-list');
  list.innerHTML = '';
  document.getElementById('media-count').textContent = String(resources.length);
  if (!resources.length) {
    const li = document.createElement('li');
    li.className = 'media-empty';
    li.textContent = '还没嗅探到媒体资源，播放一下视频再看看';
    list.appendChild(li);
    return;
  }
  for (const r of resources) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'media-name'; name.textContent = fileNameOf(r.url); name.title = r.url;
    const fmt = document.createElement('span');
    fmt.className = 'media-fmt'; fmt.textContent = r.format || r.kind || 'media';
    const btn = document.createElement('button');
    btn.className = 'mini-btn'; btn.type = 'button'; btn.textContent = '下载';
    btn.addEventListener('click', async () => {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'nexora/media/download', payload: { url: r.url } });
        if (!res || !res.ok) throw new Error((res && res.error) || '下载没开始');
        setStatus('开始下载了，去浏览器下载列表里看进度');
      } catch (err) { setStatus(String(err.message || err), true); }
    });
    li.append(name, fmt, btn);
    if (String(r.format || '').toLowerCase() === 'm3u8') {
      const mp4 = document.createElement('button');
      mp4.className = 'mini-btn'; mp4.type = 'button'; mp4.textContent = '下MP4';
      mp4.title = '把 M3U8 分片合成一个 MP4 再下载';
      mp4.addEventListener('click', async () => {
        try {
          const tabId = await activeTabId();
          if (!tabId) throw new Error('找不到当前标签页');
          const res = await chrome.tabs.sendMessage(tabId, { type: 'nexora/action', action: 'download-mp4', url: r.url });
          if (!res || !res.ok) throw new Error((res && res.error) || '这一步没做成');
          setStatus('正在页面里合成 MP4，进度看页面左下角，好了会自动下载');
        } catch (err) { setStatus(String(err.message || err), true); }
      });
      li.appendChild(mp4);
    }
    list.appendChild(li);
  }
}

async function refreshMedia() {
  try {
    const tabId = await activeTabId();
    if (!tabId) return;
    // Merge the content script's live scan with the background's
    // webRequest capture list — either source alone misses entries.
    let merged = [];
    try {
      const live = await chrome.tabs.sendMessage(tabId, { type: 'nexora/action', action: 'media-list' });
      if (live && live.ok && live.data && Array.isArray(live.data.resources)) merged = live.data.resources;
    } catch { /* background list may still have data */ }
    try {
      const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId });
      if (res && res.ok && res.data && Array.isArray(res.data.resources)) {
        const seen = new Set(merged.map((r) => r.url));
        merged = merged.concat(res.data.resources.filter((r) => !seen.has(r.url)));
      }
    } catch { /* keep live scan */ }
    renderMediaList(merged);
  } catch { /* count is best-effort */ }
}

// Capsule tabs
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t === tab);
      t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
    });
    document.getElementById('panel-features').classList.toggle('hidden', tab.dataset.tab !== 'features');
    document.getElementById('panel-page').classList.toggle('hidden', tab.dataset.tab !== 'page');
    if (tab.dataset.tab === 'page') refreshMedia();
  });
});

async function refreshTranslateState() {
  try {
    const tabId = await activeTabId();
    if (!tabId) return;
    const res = await chrome.tabs.sendMessage(tabId, { type: 'nexora/action', action: 'translate-state' });
    const pill = document.getElementById('tr-state');
    if (!pill) return;
    const on = Boolean(res && res.ok && res.data && res.data.on);
    pill.textContent = on ? '本站已开启' : '本站未开启';
    pill.classList.toggle('off', !on);
  } catch { /* content script not ready on this page */ }
}

document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await runAction(btn.dataset.action);
    if (btn.dataset.action === 'translate') refreshTranslateState();
  });
});
document.getElementById('summary-close').addEventListener('click', () => {
  document.getElementById('summary-card').classList.add('hidden');
});
document.getElementById('media-refresh').addEventListener('click', refreshMedia);
document.getElementById('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
renderFeatures();
refreshMedia();
refreshTranslateState();
