// Options page: providers + key (chrome.storage.local), language, mode,
// speed keys, hider rule management, feature switches.

const statusEl = document.getElementById('status');
const setStatus = (t) => { statusEl.textContent = t || ''; };

async function send(type, payload) {
  const res = await chrome.runtime.sendMessage({ type, payload });
  if (!res || !res.ok) throw new Error((res && res.error) || 'request failed');
  return res.data;
}
const getSettings = () => send('nexora/settings/get');
const setSettings = (patch) => send('nexora/settings/set', patch);

const FEATURE_LABELS = {
  translate: 'Translate', ai: 'AI summary / clip', videoSpeed: 'Video speed',
  videoSnapshot: 'Video snapshot', hider: 'Element hider', mediaSniffer: 'Media sniffer',
};

async function init() {
  try {
    const s = await getSettings();
    const wrap = document.getElementById('features');
    for (const [key, label] of Object.entries(FEATURE_LABELS)) {
      const row = document.createElement('label');
      row.className = 'row';
      const box = document.createElement('input'); box.type = 'checkbox'; box.checked = Boolean(s.features[key]);
      box.addEventListener('change', async () => { await setSettings({ features: { [key]: box.checked } }); setStatus('Saved.'); });
      row.append(box, document.createTextNode(label));
      wrap.appendChild(row);
    }
    const active = (s.translate.providers || []).find((p) => p.id === s.translate.activeProviderId) || (s.translate.providers || [])[0];
    document.getElementById('p-current').textContent = active
      ? `Current provider: ${active.name} (${active.baseURL}, ${active.model}) — key ${active.apiKey ? 'saved locally' : 'missing'}`
      : 'No provider configured. Translation and AI summary will report “not configured”.';
    if (active) {
      document.getElementById('p-name').value = active.name || '';
      document.getElementById('p-base').value = active.baseURL || '';
      document.getElementById('p-model').value = active.model || '';
    }
    document.getElementById('target-lang').value = s.translate.targetLang || 'zh-CN';
    document.getElementById('mode').value = s.translate.mode || 'bilingual';
    document.getElementById('key-dec').value = s.videoSpeed.keys.decrease;
    document.getElementById('key-toggle').value = s.videoSpeed.keys.toggle;
    document.getElementById('key-inc').value = s.videoSpeed.keys.increase;
    document.getElementById('preset-rules').checked = Boolean(s.hider.presetRulesEnabled);
    document.getElementById('rules-view').textContent = JSON.stringify(s.hider.rulesByDomain || {}, null, 2);
  } catch (err) { setStatus(String(err.message || err)); }
}

document.getElementById('p-save').addEventListener('click', async () => {
  try {
    const s = await getSettings();
    const provider = {
      id: 'provider-1',
      name: document.getElementById('p-name').value.trim() || 'Provider',
      baseURL: document.getElementById('p-base').value.trim(),
      model: document.getElementById('p-model').value.trim(),
      apiKey: document.getElementById('p-key').value.trim(),
    };
    const providers = [provider, ...(s.translate.providers || []).filter((p) => p.id !== provider.id)];
    await setSettings({ translate: { providers, activeProviderId: provider.id } });
    setStatus('Provider saved locally.');
    init();
  } catch (err) { setStatus(String(err.message || err)); }
});
document.getElementById('target-lang').addEventListener('change', async (e) => { await setSettings({ translate: { targetLang: e.target.value } }); setStatus('Saved.'); });
document.getElementById('mode').addEventListener('change', async (e) => { await setSettings({ translate: { mode: e.target.value } }); setStatus('Saved.'); });
document.getElementById('keys-save').addEventListener('click', async () => {
  const keys = {
    decrease: document.getElementById('key-dec').value.toLowerCase() || 'a',
    toggle: document.getElementById('key-toggle').value.toLowerCase() || 's',
    increase: document.getElementById('key-inc').value.toLowerCase() || 'd',
  };
  await setSettings({ videoSpeed: { keys } });
  setStatus('Keys saved.');
});
document.getElementById('preset-rules').addEventListener('change', async (e) => { await setSettings({ hider: { presetRulesEnabled: e.target.checked } }); setStatus('Saved.'); });
document.getElementById('rules-clear').addEventListener('click', async () => {
  await setSettings({ hider: { rulesByDomain: {} } });
  document.getElementById('rules-view').textContent = '{}';
  setStatus('All hider rules cleared.');
});

init();
