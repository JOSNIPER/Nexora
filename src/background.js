// Background service worker (MV3, type: module).
// Message routing + feature registry. Every handler is wrapped in try/catch
// so one failing feature never breaks the others.

import { loadSettings, saveSettings, isFeatureEnabled } from './core/settings.js';
import { classifyResource } from './features/media/sniffer.js';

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
  'nexora/media/download': async (payload) => {
    if (!payload || !payload.url) throw new Error('Missing download url');
    const id = await chrome.downloads.download({ url: payload.url });
    return { downloadId: id };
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
        chrome.contextMenus.create({ id: 'nexora-clip', title: 'Nexora: Save to Obsidian', contexts: ['page'] });
        chrome.contextMenus.create({ id: 'nexora-hide', title: 'Nexora: Hide element', contexts: ['page'] });
        chrome.contextMenus.create({ id: 'nexora-translate-input', title: 'Nexora: Translate this input', contexts: ['editable'] });
      } catch (err) { console.warn('[Nexora] contextMenus setup failed', err); }
    });
    chrome.contextMenus.onClicked.addListener(async (info, tab) => {
      try {
        if (!tab || !tab.id) return;
        const action = { 'nexora-translate': 'translate', 'nexora-summarize': 'summarize', 'nexora-clip': 'clip-obsidian', 'nexora-hide': 'pick-hide', 'nexora-translate-input': 'translate-input' }[info.menuItemId];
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
