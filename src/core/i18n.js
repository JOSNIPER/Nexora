// Thin wrapper over chrome.i18n; falls back to the key outside an extension context.

export function t(key, substitutions) {
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getMessage) {
      const msg = chrome.i18n.getMessage(key, substitutions);
      if (msg) return msg;
    }
  } catch {
    // fall through
  }
  return key;
}

export function getUILanguage() {
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getUILanguage) {
      return chrome.i18n.getUILanguage();
    }
  } catch {
    // fall through
  }
  return 'en';
}
