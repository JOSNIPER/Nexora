// Settings: defaults + chrome.storage.local read/write (via background).
// Stored under one key; loadSettings deep-merges stored values over defaults.

export const DEFAULT_SETTINGS = {
  translate: {
    targetLang: 'zh-CN',
    engine: 'google', // 'google' 免费无 Key（默认）| 'ai' 下面的供应商链
    directions: { toTarget: true, fromTarget: false }, // 外文→目标 / 目标→外文
    chineseScript: 'off', // 'off' | 'simp' | 'trad'，本地转换不调模型
    blockAbusive: false, // 谩骂隐藏（仅 AI 引擎）
    replyLang: 'follow', // 输入框右键翻译：'follow' | 'en' | 'target'
    autoSites: [], // 本站自动翻译的域名
    skipSites: [], // 不翻译名单
    toggleModifier: 'alt', // 开关本站翻译的修饰键：'alt' | 'ctrl' | 'shift'
    toggleKey: 'f', // 修饰键 + 此键开关本站翻译
    providers: [], // [{ id, name, baseURL, apiKey, model }]，顺序即优先级
  },
  videoSpeed: {
    keys: { decrease: 'a', toggle: 's', increase: 'd' },
    step: 0.1,
    lastRate: 1.0,
    currentRate: 1.0,
  },
  hider: {
    rulesByDomain: {}, // { [hostname]: string[] CSS selectors }
    presetRulesEnabled: false,
  },
};

export function mergeSettings(base, patch) {
  if (!patch || typeof patch !== 'object') return { ...base };
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object'
      ? mergeSettings(base[k], v)
      : v;
  }
  return out;
}

export function migrateSettings(settings) {
  // v0.1.19 起没有功能开关：旧版本存下的 features 整块丢弃。
  if (settings && typeof settings === 'object') delete settings.features;
  // v0.1.27 起只有覆盖式翻译：旧的显示方式设置一并丢弃。
  if (settings && settings.translate && typeof settings.translate === 'object') delete settings.translate.mode;
  return settings;
}

function storageArea() {
  try { return typeof chrome !== 'undefined' && chrome.storage ? chrome.storage.local : null; }
  catch { return null; }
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
  const next = mergeSettings(await loadSettings(), patch || {});
  const area = storageArea();
  if (area) {
    try { await area.set({ nexoraSettings: next }); }
    catch (err) { console.warn('[Nexora] saveSettings failed', err); }
  }
  return next;
}
