// Settings: defaults + chrome.storage read/write.
// Pure defaults are exported so Node tests / non-extension contexts can use them.

export const DEFAULT_SETTINGS = Object.freeze({
  features: {
    translate: true,
    ai: true,
    videoSpeed: true,
    videoSnapshot: true,
    hider: true,
    mediaSniffer: true,
  },
  translate: {
    targetLang: 'zh-CN',
    sourceLang: 'auto',
    mode: 'bilingual', // 'bilingual' (对照) | 'replace' (覆盖)
    providers: [], // [{ id, name, baseURL, apiKey, model }]
    activeProviderId: '',
  },
  videoSpeed: {
    keys: { decrease: 'a', toggle: 's', increase: 'd' },
    step: 0.1,
    min: 0.1,
    max: 4.0,
    lastRate: 1.0,
    currentRate: 1.0,
  },
  hider: {
    rulesByDomain: {}, // { [hostname]: string[] /* CSS selectors */ }
    presetRulesEnabled: false,
  },
  ai: {
    providerId: '', // falls back to translate.activeProviderId
  },
});

function storageArea() {
  try {
    return typeof chrome !== 'undefined' && chrome.storage ? chrome.storage.local : null;
  } catch {
    return null;
  }
}

export function mergeSettings(base, patch) {
  if (!patch || typeof patch !== 'object') return { ...base };
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = mergeSettings(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export async function loadSettings() {
  const area = storageArea();
  if (!area) return structuredClone(DEFAULT_SETTINGS);
  try {
    const data = await area.get('nexoraSettings');
    return mergeSettings(structuredClone(DEFAULT_SETTINGS), data.nexoraSettings || {});
  } catch (err) {
    console.warn('[Nexora] loadSettings failed, using defaults', err);
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export async function saveSettings(patch) {
  const current = await loadSettings();
  const next = mergeSettings(current, patch || {});
  const area = storageArea();
  if (area) {
    try {
      await area.set({ nexoraSettings: next });
    } catch (err) {
      console.warn('[Nexora] saveSettings failed', err);
    }
  }
  return next;
}

export function isFeatureEnabled(settings, name) {
  return Boolean(settings && settings.features && settings.features[name]);
}
