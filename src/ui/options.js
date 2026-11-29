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
  { key: 'videoSpeed', label: '视频倍速', desc: '用快捷键调速，在输入框里打字时不触发' },
  { key: 'videoSnapshot', label: '视频截图', desc: '按视频原始分辨率存一帧，截不了会说明原因' },
  { key: 'hider', label: '元素隐藏', desc: '点哪藏哪，规则按网站分别保存' },
  { key: 'mediaSniffer', label: '媒体嗅探与下载按钮', desc: '在每个视频的进度条上放下载按钮，点一下交给 Mister Download Manager 下载' },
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
    providersState = (s.translate.providers || []).map((x) => ({ ...x }));
    renderProviders(null);
    document.getElementById('target-lang').value = s.translate.targetLang || 'zh-CN';
    document.getElementById('toggle-key').value = String(s.translate.toggleKey || 'f').toUpperCase();
    currentMode = s.translate.mode || 'bilingual';
    renderModeSeg();
    document.getElementById('key-dec').value = String(s.videoSpeed.keys.decrease || '').toUpperCase();
    document.getElementById('key-toggle').value = String(s.videoSpeed.keys.toggle || '').toUpperCase();
    document.getElementById('key-inc').value = String(s.videoSpeed.keys.increase || '').toUpperCase();
    document.getElementById('preset-rules').checked = Boolean(s.hider.presetRulesEnabled);
    document.getElementById('rules-view').textContent = JSON.stringify(s.hider.rulesByDomain || {}, null, 2);
    const mdm = s.mdm || {};
    document.getElementById('mdm-base').value = mdm.base || 'https://127.0.0.1:8463';
    document.getElementById('mdm-state').textContent = mdm.token ? '已配对，视频下载会交给 Mister Download Manager' : '未配对';
  } catch (err) { setStatus(String(err.message || err), true); }
}

// ---- multi-provider list: order = priority, failover follows the order ----
let providersState = [];

async function persistProviders() {
  await setSettings({ translate: { providers: providersState, activeProviderId: providersState[0] ? providersState[0].id : '' } });
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderProviders(openId) {
  const wrap = document.getElementById('providers-list');
  wrap.innerHTML = '';
  if (!providersState.length) {
    wrap.appendChild(el('p', 'prov-empty', '还没配服务，点下面「添加服务」加一个。'));
    return;
  }
  providersState.forEach((prov, idx) => {
    const head = el('div', 'prov-head');
    head.appendChild(el('span', 'prov-order', `${idx + 1}`));
    head.appendChild(el('span', 'prov-name', prov.name || '未命名服务'));
    head.appendChild(el('span', 'prov-model', prov.model || prov.baseURL || ''));
    if (idx === 0) head.appendChild(el('span', 'tag first', '首选'));
    head.appendChild(el('span', 'tag', prov.apiKey ? 'Key 已存' : '缺 Key'));
    const mkBtn = (label, fn, disabled) => {
      const b = el('button', 'mini-btn', label);
      b.type = 'button'; b.disabled = Boolean(disabled);
      b.addEventListener('click', fn);
      return b;
    };
    head.appendChild(mkBtn('上移', async () => {
      if (idx === 0) return;
      [providersState[idx - 1], providersState[idx]] = [providersState[idx], providersState[idx - 1]];
      try { await persistProviders(); renderProviders(null); setStatus('顺序存好了，排第一的先用'); }
      catch (err) { setStatus(String(err.message || err), true); }
    }, idx === 0));
    head.appendChild(mkBtn('下移', async () => {
      if (idx >= providersState.length - 1) return;
      [providersState[idx + 1], providersState[idx]] = [providersState[idx], providersState[idx + 1]];
      try { await persistProviders(); renderProviders(null); setStatus('顺序存好了，排第一的先用'); }
      catch (err) { setStatus(String(err.message || err), true); }
    }, idx >= providersState.length - 1));
    head.appendChild(mkBtn('测试', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      setStatus(`正在测「${prov.name || '未命名服务'}」…`);
      const t0 = performance.now();
      try {
        const m = await import(chrome.runtime.getURL('src/features/translate/providers.js'));
        const text = await m.callChatModel(prov, [{ role: 'user', content: 'Reply with exactly: OK' }]);
        setStatus(`「${prov.name || '未命名服务'}」通了（${Math.round(performance.now() - t0)} ms，模型回了：${String(text).trim().slice(0, 40)}）`);
      } catch (err) {
        setStatus(`「${prov.name || '未命名服务'}」没通：${String((err && err.message) || err)}`, true);
      }
      btn.disabled = false;
    }));
    head.appendChild(mkBtn(openId === prov.id ? '收起' : '编辑', () => renderProviders(openId === prov.id ? null : prov.id)));
    head.appendChild(mkBtn('删除', async () => {
      providersState.splice(idx, 1);
      try { await persistProviders(); renderProviders(null); setStatus('删掉了'); }
      catch (err) { setStatus(String(err.message || err), true); }
    }));
    wrap.appendChild(head);
    if (openId !== prov.id) return;
    const form = el('div', 'prov-form');
    const fields = [
      ['name', '服务名称', 'text', prov.name || '', '随便起个名，方便你认'],
      ['baseURL', '接口地址', 'url', prov.baseURL || '', 'https://api.example.com/v1'],
      ['model', '模型', 'text', prov.model || '', 'gpt-4o-mini'],
      ['apiKey', 'API Key', 'password', '', prov.apiKey ? '已存在本机，留空就不改' : '只存这台设备，不上传'],
    ];
    const inputs = {};
    for (const [key, label, type, val, ph] of fields) {
      const row = el('div', 'fld');
      const lab = el('label', '', label);
      const input = document.createElement('input');
      input.type = type; input.value = val; input.placeholder = ph; input.autocomplete = 'off';
      inputs[key] = input;
      row.append(lab, input);
      form.appendChild(row);
    }
    const actions = el('div', 'card-actions');
    const testBtn = el('button', 'btn-ghost', '测试连接');
    testBtn.type = 'button';
    const testOut = el('span', 'test-out', '');
    testBtn.addEventListener('click', async () => {
      // Test the values currently in the form (unsaved edits included);
      // a blank Key field falls back to the stored one.
      const candidate = {
        id: prov.id,
        name: inputs.name.value.trim(),
        baseURL: inputs.baseURL.value.trim(),
        model: inputs.model.value.trim(),
        apiKey: inputs.apiKey.value.trim() || prov.apiKey || '',
      };
      testOut.textContent = '测试中…';
      const t0 = performance.now();
      try {
        const m = await import(chrome.runtime.getURL('src/features/translate/providers.js'));
        const text = await m.callChatModel(candidate, [{ role: 'user', content: 'Reply with exactly: OK' }]);
        testOut.textContent = `通了（${Math.round(performance.now() - t0)} ms，模型回了：${String(text).trim().slice(0, 40)}）`;
      } catch (err) {
        testOut.textContent = `没通：${String((err && err.message) || err)}`;
      }
    });
    const save = el('button', 'btn-primary', '保存服务');
    save.type = 'button';
    save.addEventListener('click', async () => {
      try {
        prov.name = inputs.name.value.trim() || '未命名服务';
        prov.baseURL = inputs.baseURL.value.trim();
        prov.model = inputs.model.value.trim();
        const k = inputs.apiKey.value.trim();
        if (k) prov.apiKey = k;
        await persistProviders();
        renderProviders(null); // saved -> collapse
        setStatus('存好了，已自动折叠。翻译时按列表顺序用，前面的失效自动换下一个');
      } catch (err) { setStatus(String(err.message || err), true); }
    });
    const cancel = el('button', 'btn-ghost', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', () => renderProviders(null));
    actions.append(testBtn, save, cancel, testOut);
    form.appendChild(actions);
    wrap.appendChild(form);
  });
}

document.getElementById('p-add').addEventListener('click', () => {
  const prov = { id: `provider-${Date.now()}`, name: '', baseURL: '', model: '', apiKey: '' };
  providersState.push(prov);
  renderProviders(prov.id);
});
document.getElementById('toggle-key').addEventListener('change', async (e) => {
  const v = e.target.value.trim().toLowerCase();
  e.target.value = (v || 'f').toUpperCase();
  try { await setSettings({ translate: { toggleKey: v || 'f' } }); setStatus('快捷键存好了，刷新网页后生效'); }
  catch (err) { setStatus(String(err.message || err), true); }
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
document.getElementById('mdm-open').addEventListener('click', () => {
  const base = document.getElementById('mdm-base').value.trim() || 'https://127.0.0.1:8463';
  window.open(base.replace(/\/+$/, '') + '/', '_blank');
  setStatus('在打开的页面里接受证书警告（高级 → 继续前往），然后回 MDM 远程控制里看配对码');
});
document.getElementById('mdm-pair').addEventListener('click', async () => {
  try {
    const base = document.getElementById('mdm-base').value.trim();
    const code = document.getElementById('mdm-code').value.trim();
    if (!code) { setStatus('先填 MDM 显示的配对码', true); return; }
    setStatus('正在配对…');
    await send('nexora/mdm/pair', { base, code });
    document.getElementById('mdm-state').textContent = '已配对，视频下载会交给 Mister Download Manager';
    document.getElementById('mdm-code').value = '';
    setStatus('配对好了，之后点视频上的下载按钮就会交给 Mister Download Manager');
  } catch (err) { setStatus(String(err.message || err), true); }
});
document.getElementById('mdm-unpair').addEventListener('click', async () => {
  try {
    await send('nexora/mdm/unpair');
    document.getElementById('mdm-state').textContent = '未配对';
    setStatus('解除配对了');
  } catch (err) { setStatus(String(err.message || err), true); }
});

init();
