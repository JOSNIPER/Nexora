// Options page: providers + key (chrome.storage.local), language, mode,
// speed keys, hider rule management, feature switches.
// Message protocol with the background worker is unchanged.

const statusEl = document.getElementById('status');
function setStatus(text, isError = false) {
  statusEl.textContent = text || '';
  statusEl.classList.toggle('error', Boolean(isError && text));
}

async function send(type, payload) {
  const res = await chrome.runtime.sendMessage({ type, payload });
  if (!res || !res.ok) throw new Error((res && res.error) || '请求没成，再试一次');
  return res.data;
}
const getSettings = () => send('nexora/settings/get');
const setSettings = (patch) => send('nexora/settings/set', patch);

const FEATURES = [
  { key: 'translate', label: '网页翻译', desc: '对照或覆盖显示译文，代码块和输入框不会被翻' },
  { key: 'aiSummary', label: 'AI 总结', desc: '把全文提出来，提炼要点和结论' },
  { key: 'clip', label: '网页剪藏', desc: '把正文存成 HTML / Markdown 文件到本地' },
  { key: 'videoSpeed', label: '视频倍速', desc: '用快捷键调速，在输入框里打字时不触发' },
  { key: 'videoSnapshot', label: '视频截图', desc: '按视频原始分辨率存一帧，截不了会说明原因' },
  { key: 'hider', label: '元素隐藏', desc: '点哪藏哪，规则按网站分别保存' },
  { key: 'mediaSniffer', label: '媒体嗅探', desc: '找出本页的视频和音频，列出来给你下载' },
];

let currentMode = 'bilingual';
function renderModeSeg() {
  document.querySelectorAll('#mode-seg button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === currentMode);
  });
}

async function init() {
  try {
    const s = await getSettings();
    const wrap = document.getElementById('features');
    wrap.innerHTML = '';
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
      box.type = 'checkbox'; box.className = 'tgl-input'; box.checked = Boolean(s.features[key]);
      const tgl = document.createElement('span'); tgl.className = 'tgl';
      box.addEventListener('change', async () => {
        try { await setSettings({ features: { [key]: box.checked } }); setStatus('存好了'); }
        catch (err) { setStatus(String(err.message || err), true); }
      });
      tglWrap.append(box, tgl);
      row.append(text, tglWrap);
      wrap.appendChild(row);
    }
    const active = (s.translate.providers || []).find((p) => p.id === s.translate.activeProviderId) || (s.translate.providers || [])[0];
    document.getElementById('p-current').textContent = active
      ? `现在用的是：${active.name}（${active.baseURL}，${active.model}）—— Key ${active.apiKey ? '已存在本机' : '还没填，没填翻译和总结用不了'}`
      : '还没配翻译服务，翻译和总结会提示你先来这里填。';
    if (active) {
      document.getElementById('p-name').value = active.name || '';
      document.getElementById('p-base').value = active.baseURL || '';
      document.getElementById('p-model').value = active.model || '';
    }
    document.getElementById('target-lang').value = s.translate.targetLang || 'zh-CN';
    currentMode = s.translate.mode || 'bilingual';
    renderModeSeg();
    document.getElementById('key-dec').value = String(s.videoSpeed.keys.decrease || '').toUpperCase();
    document.getElementById('key-toggle').value = String(s.videoSpeed.keys.toggle || '').toUpperCase();
    document.getElementById('key-inc').value = String(s.videoSpeed.keys.increase || '').toUpperCase();
    document.getElementById('preset-rules').checked = Boolean(s.hider.presetRulesEnabled);
    document.getElementById('rules-view').textContent = JSON.stringify(s.hider.rulesByDomain || {}, null, 2);
  } catch (err) { setStatus(String(err.message || err), true); }
}

document.getElementById('p-save').addEventListener('click', async () => {
  try {
    const s = await getSettings();
    const provider = {
      id: 'provider-1',
      name: document.getElementById('p-name').value.trim() || '我的服务',
      baseURL: document.getElementById('p-base').value.trim(),
      model: document.getElementById('p-model').value.trim(),
      apiKey: document.getElementById('p-key').value.trim(),
    };
    const providers = [provider, ...(s.translate.providers || []).filter((p) => p.id !== provider.id)];
    await setSettings({ translate: { providers, activeProviderId: provider.id } });
    setStatus('服务存好了，Key 只在这台设备上');
    init();
  } catch (err) { setStatus(String(err.message || err), true); }
});
document.getElementById('target-lang').addEventListener('change', async (e) => {
  try { await setSettings({ translate: { targetLang: e.target.value } }); setStatus('存好了'); }
  catch (err) { setStatus(String(err.message || err), true); }
});
document.querySelectorAll('#mode-seg button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    currentMode = btn.dataset.mode;
    renderModeSeg();
    try { await setSettings({ translate: { mode: currentMode } }); setStatus('存好了'); }
    catch (err) { setStatus(String(err.message || err), true); }
  });
});
document.getElementById('keys-save').addEventListener('click', async () => {
  try {
    const keys = {
      decrease: document.getElementById('key-dec').value.toLowerCase() || 'a',
      toggle: document.getElementById('key-toggle').value.toLowerCase() || 's',
      increase: document.getElementById('key-inc').value.toLowerCase() || 'd',
    };
    await setSettings({ videoSpeed: { keys } });
    setStatus('键位存好了，刷新网页后生效');
  } catch (err) { setStatus(String(err.message || err), true); }
});
document.getElementById('preset-rules').addEventListener('change', async (e) => {
  try { await setSettings({ hider: { presetRulesEnabled: e.target.checked } }); setStatus('存好了'); }
  catch (err) { setStatus(String(err.message || err), true); }
});
document.getElementById('rules-clear').addEventListener('click', async () => {
  try {
    await setSettings({ hider: { rulesByDomain: {} } });
    document.getElementById('rules-view').textContent = '{}';
    setStatus('隐藏规则全清了，之前藏的东西刷新后会回来');
  } catch (err) { setStatus(String(err.message || err), true); }
});

init();
