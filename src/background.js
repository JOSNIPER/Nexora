// Background service worker (MV3, type: module).
// Message routing + feature registry. Every handler is wrapped in try/catch
// so one failing feature never breaks the others.

import { loadSettings, saveSettings, isFeatureEnabled } from './core/settings.js';
import { classifyResource } from './features/media/sniffer.js';
import { normalizeMdmBase, buildPairBody, buildAddBody, mdmErrorZh } from './features/media/mdm.js';

// One call to Mister Download Manager's remote-control API. Mirrors
// MDM's own extension: no cookies, no redirect following, 15s timeout.
// status 0 means the call never completed (app closed / remote control
// off / certificate not accepted in this browser yet).
async function mdmCall(base, path, body, token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(new URL(path, normalizeMdmBase(base) + '/'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: ctrl.signal,
    });
    let json = null;
    try { json = await r.json(); } catch { json = null; }
    return { status: r.status, body: json };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

const mediaByTab = new Map();

const handlers = {
  'nexora/settings/get': async () => loadSettings(),
  'nexora/settings/set': async (payload) => saveSettings(payload || {}),
  'nexora/media/report': async (payload, sender) => {
    const tabId = sender && sender.tab ? sender.tab.id : 0;
    const prev = mediaByTab.get(tabId) || [];
    const seen = new Map(prev.map((r) => [r.url, r]));
    for (const r of payload.resources || []) if (!seen.has(r.url)) seen.set(r.url, r);
    mediaByTab.set(tabId, [...seen.values()]);
    return { count: seen.size };
  },
  'nexora/media/list': async (_payload, sender, message) => {
    const tabId = message.tabId ?? (sender && sender.tab ? sender.tab.id : 0);
    return { resources: mediaByTab.get(tabId) || [] };
  },
  // Mister Download Manager (v0.1.17): pairing + handing page URLs to
  // MDM's remote-control api/add, which downloads the video itself.
  'nexora/mdm/pair': async (payload) => {
    const s = await loadSettings();
    const base = normalizeMdmBase((payload && payload.base) || s.mdm.base);
    const r = await mdmCall(base, 'api/pair', buildPairBody(payload && payload.code, s.mdm.deviceName), '');
    if (r.status === 200 && r.body && r.body.token) {
      await saveSettings({ mdm: { base, token: r.body.token } });
      return { paired: true, name: r.body.name || '' };
    }
    throw new Error(mdmErrorZh(r.status, r.body));
  },
  'nexora/mdm/unpair': async () => {
    const s = await loadSettings();
    if (s.mdm.token) { try { await mdmCall(s.mdm.base, 'api/forget', {}, s.mdm.token); } catch { /* best effort */ } }
    await saveSettings({ mdm: { token: '' } });
    return { paired: false };
  },
  'nexora/mdm/add': async (payload) => {
    if (!payload || !payload.url) throw new Error('缺少页面地址');
    const s = await loadSettings();
    if (!s.mdm.token) throw new Error('还没连接 Mister Download Manager：去 Nexora 设置里完成一次配对，视频下载会交给它');
    const r = await mdmCall(s.mdm.base, 'api/add', buildAddBody(payload.url), s.mdm.token);
    if (r.status === 200 && !(r.body && r.body.error)) return { handed: true };
    throw new Error(mdmErrorZh(r.status, r.body));
  },
  'nexora/feature/status': async () => {
    const s = await loadSettings();
    return { features: s.features };
  },
};

export async function routeMessage(message, sender) {
  const type = message && message.type;
  const handler = handlers[type];
  if (!handler) return { ok: false, error: `Unknown message type: ${type}` };
  // Feature gate: media messages require the sniffer feature to be enabled.
  try {
    if (String(type).startsWith('nexora/media/')) {
      const s = await loadSettings();
      if (!isFeatureEnabled(s, 'mediaSniffer')) return { ok: false, error: 'Media sniffer is disabled' };
    }
  } catch { /* settings gate is best-effort; handler still runs guarded below */ }
  try {
    const data = await handler(message.payload || {}, sender, message);
    return { ok: true, data };
  } catch (err) {
    console.warn('[Nexora] handler failed', type, err);
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    routeMessage(message, sender).then(sendResponse).catch((err) => {
      sendResponse({ ok: false, error: String(err) });
    });
    return true; // async response
  });

  try {
    // The panel is a right-hand side panel (v0.1.13), not a floating
    // popup: clicking the toolbar icon opens it, and it stays open while
    // the user browses — summaries and media lists no longer vanish on
    // the first click elsewhere.
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err) => {
        console.warn('[Nexora] sidePanel behavior failed', err);
      });
    }
    chrome.runtime.onInstalled.addListener(() => {
      try {
        chrome.contextMenus.create({ id: 'nexora-translate', title: 'Nexora: Translate page', contexts: ['page'] });
        chrome.contextMenus.create({ id: 'nexora-summarize', title: 'Nexora: Summarize page', contexts: ['page'] });
        chrome.contextMenus.create({ id: 'nexora-clip', title: 'Nexora: Save as Markdown', contexts: ['page'] });
        chrome.contextMenus.create({ id: 'nexora-hide', title: 'Nexora: Hide element', contexts: ['page'] });
        chrome.contextMenus.create({ id: 'nexora-translate-input', title: 'Nexora: Translate this input', contexts: ['editable'] });
      } catch (err) { console.warn('[Nexora] contextMenus setup failed', err); }
    });
    chrome.contextMenus.onClicked.addListener(async (info, tab) => {
      try {
        if (!tab || !tab.id) return;
        const action = { 'nexora-translate': 'translate', 'nexora-summarize': 'summarize', 'nexora-clip': 'save-md', 'nexora-hide': 'pick-hide', 'nexora-translate-input': 'translate-input' }[info.menuItemId];
        if (action) await chrome.tabs.sendMessage(tab.id, { type: 'nexora/action', action });
      } catch (err) { console.warn('[Nexora] context menu action failed', err); }
    });
    chrome.tabs.onRemoved.addListener((tabId) => mediaByTab.delete(tabId));
    // Network-level media capture (v0.1.9): the page's performance buffer
    // evicts entries quickly on heavy SPAs (X showed 0 resources), so the
    // reliable source is webRequest, classified with the sniffer's rules.
    try {
      chrome.webRequest.onCompleted.addListener(async (details) => {
        try {
          if (!details || details.tabId < 0 || !details.url) return;
          const r = classifyResource(details.url);
          if (!r) return;
          const s = await loadSettings();
          if (!isFeatureEnabled(s, 'mediaSniffer')) return;
          const prev = mediaByTab.get(details.tabId) || [];
          if (prev.some((x) => x.url === r.url)) return;
          mediaByTab.set(details.tabId, [...prev, r].slice(-300));
        } catch { /* isolated */ }
      }, { urls: ['http://*/*', 'https://*/*'] });
    } catch (err) { console.warn('[Nexora] webRequest capture setup failed', err); }
    if (chrome.commands && chrome.commands.onCommand) {
      chrome.commands.onCommand.addListener(async (command) => {
        try {
          if (command !== 'toggle-translate') return;
          const s = await loadSettings();
          if (!isFeatureEnabled(s, 'translate')) return;
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (tab && tab.id) await chrome.tabs.sendMessage(tab.id, { type: 'nexora/action', action: 'translate-toggle' });
        } catch (err) { console.warn('[Nexora] Alt+F toggle failed', err); }
      });
    }
  } catch (err) {
    console.warn('[Nexora] background setup failed', err);
  }
}
