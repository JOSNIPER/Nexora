// Settings: defaults + chrome.storage read/write.
// Pure defaults are exported so Node tests / non-extension contexts can use them.

export const DEFAULT_SETTINGS = Object.freeze({
  features: {
    translate: true,
    aiSummary: true,
    clip: true,
    videoSpeed: true,
    videoSnapshot: true,
    hider: true,
    mediaSniffer: true,
  },
  translate: {
    targetLang: 'zh-CN',
    sourceLang: 'auto',
    mode: 'bilingual', // 'bilingual' (对照) | 'replace' (覆盖)
    autoSites: [], // hostnames where translation stays on: new content auto-translates
    toggleKey: 'f', // Alt + this key toggles translation for the current site
    engine: 'google', // 'google' keyless MT (reliable default) | 'ai' the configured LLM providers
    // flip-for-x style reading controls (v0.1.16), generalized to the web:
    directions: { toTarget: true, fromTarget: false }, // foreign -> target / target -> English
    chineseScript: 'off', // 'off' | 'simp' | 'trad' — local conversion of Chinese output
    blockAbusive: false, // hide units the model judges as personal attacks
    replyLang: 'follow', // input-box translation: 'follow' | 'en' | 'target'
    skipSites: [], // hostnames where translation is fully disabled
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
  // Obsidian Clipper integration (v0.1.16): page / selection / highlights
  // become Markdown notes with properties, via obsidian:// or download.
  obsidian: {
    vault: '', // vault name for obsidian:// links; empty = Obsidian's current vault
    folder: '', // folder inside the vault, e.g. Clippings
    mode: 'auto', // 'auto' (obsidian:// when short enough, else download) | 'uri' | 'download'
    template: '', // custom note template with {{variables}}; empty = built-in layout
    namePattern: '{{title}}', // note file name pattern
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

export function migrateSettings(settings) {
  // v0.1.1 and earlier used a single `ai` switch for summary + clipping.
  const f = settings && settings.features;
  if (f && typeof f.ai === 'boolean') {
    if (typeof f.aiSummary !== 'boolean') f.aiSummary = f.ai;
    if (typeof f.clip !== 'boolean') f.clip = f.ai;
    delete f.ai;
  }
  return settings;
}

export async function loadSettings() {
  const area = storageArea();
  if (!area) return structuredClone(DEFAULT_SETTINGS);
  try {
    const data = await area.get('nexoraSettings');
    return migrateSettings(mergeSettings(structuredClone(DEFAULT_SETTINGS), data.nexoraSettings || {}));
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
