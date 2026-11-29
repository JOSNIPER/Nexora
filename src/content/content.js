/*
 * Nexora content entry.
 * MV3 content_scripts cannot use static ESM imports, so this file is a plain
 * script (no import/export statements) that dynamically import()s extension
 * modules via chrome.runtime.getURL(). Those paths are declared in
 * web_accessible_resources. Each feature loads in its own try/catch and is
 * gated by its own settings switch, so failures stay isolated.
 */
(function () {
  'use strict';
  var api = { features: {} };

  function load(path) {
    return import(chrome.runtime.getURL(path));
  }

  function send(type, payload) {
    return chrome.runtime.sendMessage({ type: type, payload: payload || {} });
  }

  // Per-site translation toggle, shared by the popup button, Alt+F and
  // the user-defined shortcut key: ON remembers this hostname and keeps
  // translating new content; OFF forgets it and restores the page.
  async function toggleSiteAuto() {
    var settingsRes = await send('nexora/settings/get');
    var settings = settingsRes && settingsRes.ok ? settingsRes.data : {};
    var tt = await load('src/features/translate/translate.js');
    var host = location.hostname;
    if ((((settings.translate || {}).skipSites) || []).indexOf(host) >= 0) {
      throw new Error('这个站在你的「不翻译名单」里，先在面板的翻译服务里把它移出来');
    }
    var sites = ((settings.translate || {}).autoSites || []).slice();
    if (tt.isAutoActive()) {
      var offRes = tt.stopAutoTranslate();
      await send('nexora/settings/set', { translate: { autoSites: sites.filter(function (h) { return h !== host; }) } });
      return { toggled: 'off', site: host, restored: offRes.restored };
    }
    var onRes = await tt.startAutoTranslate(settings);
    if (sites.indexOf(host) < 0) {
      sites.push(host);
      await send('nexora/settings/set', { translate: { autoSites: sites } });
    }
    return { toggled: 'on', site: host, translated: onRes.translated, total: onRes.total, capped: onRes.capped };
  }

  async function init() {
    var settings;
    try {
      var res = await send('nexora/settings/get');
      settings = res && res.ok ? res.data : null;
    } catch (e) {
      console.warn('[Nexora] settings load failed', e);
    }
    if (!settings) return;
    var enabled = function (name) { return settings.features && settings.features[name]; };

    if (enabled('translate')) {
      try {
        var m = await load('src/features/translate/translate.js');
        api.features.translate = m.initTranslate(settings);
        api.features.translateModule = m;
        // Per-site auto translation: this hostname was switched on before,
        // so start right away — new content keeps translating on its own.
        // Sites on the never-translate list never start.
        var autoSites = (settings.translate && settings.translate.autoSites) || [];
        var skipSites = (settings.translate && settings.translate.skipSites) || [];
        if (autoSites.indexOf(location.hostname) >= 0 && skipSites.indexOf(location.hostname) < 0) {
          m.startAutoTranslate(settings).catch(function (e) {
            console.warn('[Nexora] auto translate start failed', e);
          });
        }
        // User-defined shortcut (Alt + key, default Alt+F; the manifest
        // command covers the default too). Typing in inputs never triggers.
        document.addEventListener('keydown', function (e) {
          try {
            if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            var want = String((settings.translate && settings.translate.toggleKey) || 'f').toLowerCase();
            if (!want || String(e.key || '').toLowerCase() !== want) return;
            var t = e.target;
            var tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
            e.preventDefault();
            toggleSiteAuto().catch(function (err) { console.warn('[Nexora] shortcut toggle failed', err); });
          } catch (err) { /* isolated */ }
        });
        // Remember the last right-clicked editable field: the context
        // menu's "translate this input" acts on it.
        document.addEventListener('contextmenu', function (e) {
          var t = e.target;
          var ed = t && t.closest ? t.closest('textarea, input, [contenteditable="true"], [contenteditable=""]') : null;
          api.lastEditable = ed || null;
        }, true);
      } catch (e) { console.warn('[Nexora] translate init failed', e); }
    }
    if (enabled('aiSummary')) {
      try {
        var ai = await load('src/features/ai/ai.js');
        api.features.ai = ai.initAi(settings);
      } catch (e) { console.warn('[Nexora] ai init failed', e); }
    }
    if (enabled('videoSnapshot')) {
      try {
        var snap = await load('src/features/video/snapshot.js');
        snap.initPlayerButtons();
      } catch (e) { console.warn('[Nexora] snapshot buttons init failed', e); }
    }
    if (enabled('videoSpeed')) {
      try {
        var sp = await load('src/features/video/speed.js');
        sp.initVideoSpeed(settings, function (patch) {
          send('nexora/settings/set', { videoSpeed: patch }).catch(function () {});
        });
      } catch (e) { console.warn('[Nexora] videoSpeed init failed', e); }
    }
    if (enabled('hider')) {
      try {
        var h = await load('src/features/hider/hider.js');
        h.initHider(settings, location.hostname);
        api.features.hider = h;
      } catch (e) { console.warn('[Nexora] hider init failed', e); }
    }
    if (enabled('mediaSniffer')) {
      try {
        var sn = await load('src/features/media/sniffer.js');
        sn.observeMedia(function (_fresh, all) {
          send('nexora/media/report', { resources: all }).catch(function () {});
        });
        api.features.media = sn;
        // The download button lives on each video's own control bar;
        // clicking hands the page URL to Mister Download Manager.
        var vd = await load('src/features/video/videodl.js');
        vd.initVideoDownloadButtons({
          sendToMdm: function (url) { return send('nexora/mdm/add', { url: url }); },
        });
      } catch (e) { console.warn('[Nexora] mediaSniffer init failed', e); }
    }
    // Dynamic content: re-apply hider rules as the page mutates.
    try {
      var pending = false;
      var mo = new MutationObserver(function () {
        if (pending) return;
        pending = true;
        setTimeout(function () {
          pending = false;
          try {
            if (api.features.hider) api.features.hider.initHider(settings, location.hostname);
          } catch (e) { /* isolated */ }
        }, 500);
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { console.warn('[Nexora] MutationObserver failed', e); }
  }

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    (async function () {
      try {
        if (!message || message.type !== 'nexora/action') return { ok: false, error: 'ignored' };
        var settingsRes = await send('nexora/settings/get');
        var settings = settingsRes && settingsRes.ok ? settingsRes.data : {};
        switch (message.action) {
          case 'translate':
          case 'translate-toggle': {
            return { ok: true, data: await toggleSiteAuto() };
          }
          case 'summarize': {
            var a = await load('src/features/ai/ai.js');
            return { ok: true, data: await a.summarizeCurrentPage(settings) };
          }
          case 'save-md': {
            // Save the page (or the current selection) as a Markdown
            // file, downloaded directly. No Obsidian hand-off (removed
            // v0.1.17 at the user's request: "直接保存为一个 MD 即可").
            var exMd = await load('src/features/ai/extractor.js');
            var xpMd = await load('src/features/ai/export.js');
            var selText = '';
            try { selText = String(document.getSelection() || '').trim(); } catch { /* ignore */ }
            if (selText) {
              var mdSel = '# ' + (document.title || '选段') + '\n\n> Source: ' + location.href + '\n\n' + selText + '\n';
              var rSel = xpMd.downloadText(xpMd.safeName(document.title) + '-选段.md', mdSel, 'text/markdown');
              return { ok: true, data: { filename: rSel.filename, kind: 'selection' } };
            }
            var artMd = exMd.extractFromDocument(document, location.href);
            var rPage = xpMd.exportAsMarkdown(artMd);
            return { ok: true, data: { filename: rPage.filename, kind: 'page' } };
          }
          case 'translate-input': {
            var el = api.lastEditable;
            if (!el || !document.contains(el)) throw new Error('没找到输入框：先在输入框里点一下再用右键菜单');
            var isArea = 'value' in el;
            var raw = isArea ? String(el.value || '') : String(el.innerText || el.textContent || '');
            if (!raw.trim()) throw new Error('输入框是空的');
            var pv = await load('src/features/translate/providers.js');
            var ttCfg = settings.translate || {};
            var tgtCode = ttCfg.targetLang || 'zh-CN';
            var outCode;
            if (ttCfg.replyLang === 'en') outCode = 'en';
            else if (ttCfg.replyLang === 'target') outCode = tgtCode;
            else {
              // Follow the other side: text in the target language goes
              // to the secondary language, anything else to the target.
              var ttm = await load('src/features/translate/translate.js');
              var fam = ttm.detectUnitLang(raw, '');
              var tgtFam = tgtCode === 'en' ? 'en' : 'zh';
              outCode = fam === tgtFam ? (tgtCode === 'en' ? 'zh-CN' : 'en') : tgtCode;
            }
            var outName = pv.languageName(outCode);
            var eng = await load('src/features/translate/translate.js');
            var translatedInput;
            if (eng.effectiveEngine(settings) === 'google') {
              var gg = await load('src/features/translate/google.js');
              translatedInput = await gg.googleTranslateText(raw, outCode);
            } else {
              var call = await pv.callWithFailover(settings, [
                { role: 'system', content: 'You are a translation engine. Translate the user text into ' + outName + '. Output only the translation.' },
                { role: 'user', content: raw },
              ]);
              translatedInput = call.text;
            }
            if (isArea) { el.value = translatedInput; } else { el.textContent = translatedInput; }
            el.dispatchEvent(new Event('input', { bubbles: true }));
            return { ok: true, data: { translated: true, chars: translatedInput.length, lang: outName } };
          }
          case 'translate-state': {
            var ts = await load('src/features/translate/translate.js');
            var listed = (((settings.translate || {}).autoSites || []).indexOf(location.hostname) >= 0);
            var skipped = (((settings.translate || {}).skipSites || []).indexOf(location.hostname) >= 0);
            var st = ts.getTranslateStats ? ts.getTranslateStats() : { blocked: 0 };
            return { ok: true, data: { on: Boolean(ts.isAutoActive() || listed), site: location.hostname, skipped: skipped, blocked: st.blocked || 0 } };
          }
          case 'snapshot': {
            var s = await load('src/features/video/snapshot.js');
            return { ok: true, data: await s.snapshotAndDownload() };
          }
          case 'pick-hide': {
            var hd = await load('src/features/hider/hider.js');
            hd.startPickMode(function (selector) {
              var rules = (((settings.hider || {}).rulesByDomain || {})[location.hostname] || []).concat([selector]);
              var byDomain = Object.assign({}, (settings.hider || {}).rulesByDomain || {});
              byDomain[location.hostname] = Array.from(new Set(rules));
              send('nexora/settings/set', { hider: { rulesByDomain: byDomain } }).catch(function () {});
            });
            return { ok: true, data: { picking: true } };
          }
          case 'media-list': {
            var snf = await load('src/features/media/sniffer.js');
            var acc = api.features.media && api.features.media.list ? api.features.media.list() : [];
            return { ok: true, data: { resources: snf.dedupeResources([].concat(acc, snf.collectMedia(document))) } };
          }
          default:
            return { ok: false, error: 'Unknown action: ' + message.action };
        }
      } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) };
      }
    })().then(sendResponse);
    return true;
  });

  init().catch(function (e) { console.warn('[Nexora] content init failed', e); });
})();
