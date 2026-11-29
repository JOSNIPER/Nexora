// Popup: feature switch overview + current-page quick actions.

const FEATURE_LABELS = {
  translate: 'Translate',
  ai: 'AI summary / clip',
  videoSpeed: 'Video speed',
  videoSnapshot: 'Video snapshot',
  hider: 'Element hider',
  mediaSniffer: 'Media sniffer',
};

const statusEl = document.getElementById('status');
function setStatus(text) { statusEl.textContent = text || ''; }

async function getSettings() {
  const res = await chrome.runtime.sendMessage({ type: 'nexora/settings/get' });
  if (!res || !res.ok) throw new Error((res && res.error) || 'settings unavailable');
  return res.data;
}

async function renderFeatures() {
  const wrap = document.getElementById('features');
  wrap.innerHTML = '';
  try {
    const settings = await getSettings();
    for (const [key, label] of Object.entries(FEATURE_LABELS)) {
      const row = document.createElement('label');
      row.className = 'feature-row';
      const span = document.createElement('span'); span.textContent = label;
      const box = document.createElement('input'); box.type = 'checkbox';
      box.checked = Boolean(settings.features[key]);
      box.addEventListener('change', async () => {
        try {
          await chrome.runtime.sendMessage({ type: 'nexora/settings/set', payload: { features: { [key]: box.checked } } });
          setStatus(`${label}: ${box.checked ? 'on' : 'off'} (reload page to apply)`);
        } catch (err) { setStatus(String(err.message || err)); }
      });
      row.append(span, box);
      wrap.appendChild(row);
    }
  } catch (err) {
    setStatus(String(err.message || err));
  }
}

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab && tab.id;
}

async function runAction(action) {
  setStatus('Working…');
  try {
    const tabId = await activeTabId();
    if (!tabId) throw new Error('No active tab');
    const res = await chrome.tabs.sendMessage(tabId, { type: 'nexora/action', action });
    if (!res || !res.ok) throw new Error((res && res.error) || 'Action failed');
    if (action === 'summarize' && res.data && res.data.summary) setStatus(res.data.summary.slice(0, 600));
    else setStatus('Done.');
  } catch (err) {
    setStatus(String(err.message || err));
  }
}

async function refreshMediaCount() {
  try {
    const tabId = await activeTabId();
    if (!tabId) return;
    const res = await chrome.runtime.sendMessage({ type: 'nexora/media/list', tabId });
    const n = res && res.ok ? (res.data.resources || []).length : 0;
    document.getElementById('media-count').textContent = `Media on this page: ${n}`;
  } catch { /* count is best-effort */ }
}

document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => runAction(btn.dataset.action));
});
document.getElementById('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
renderFeatures();
refreshMediaCount();
