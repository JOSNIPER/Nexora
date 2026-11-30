/*
 * Nexora 内容脚本入口。MV3 的 content_scripts 不能用静态 ESM import，
 * 所以本文件是普通脚本（无 import/export），经 chrome.runtime.getURL()
 * 动态 import() 扩展模块（路径已在 web_accessible_resources 声明）。
 * 每个功能独立 try/catch 初始化，互不影响。
 */
(function () {
  'use strict';

  var load = function (path) { return import(chrome.runtime.getURL(path)); };
  var send = function (type, payload) { return chrome.runtime.sendMessage({ type: type, payload: payload || {} }); };
  var getSettings = async function () {
    var res = await send('nexora/settings/get');
    return res && res.ok ? res.data : null;
  };

  var state = { hider: null, media: null, lastEditable: null };

  // 本站翻译开关：面板按钮、Alt+F、自定义快捷键共用。开 = 记住本站域名并
  // 持续翻译新内容；关 = 忘掉域名并还原页面。
  async function toggleSiteAuto() {
    var settings = (await getSettings()) || {};
    var tt = await load('src/features/translate/translate.js');
    var host = location.hostname;
    var tc = settings.translate || {};
    if ((tc.skipSites || []).indexOf(host) >= 0) {
      throw new Error('这个站在你的「不翻译名单」里，先在面板的翻译服务里把它移出来');
    }
    var sites = (tc.autoSites || []).slice();
    // 开/关按设置里的名单判定，不按内容脚本的内存状态：首遍翻译要跑
    // 几秒，内存状态滞后时按它判定会把「关」误判成「开」再开一遍。
    if (sites.indexOf(host) >= 0) {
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
    var settings = await getSettings();
    if (!settings) return;

    try {
      var tt = await load('src/features/translate/translate.js');
      var tc = settings.translate || {};
      // 本站此前开过自动翻译且不在不翻译名单：直接启动，新内容自动翻。
      if ((tc.autoSites || []).indexOf(location.hostname) >= 0 && (tc.skipSites || []).indexOf(location.hostname) < 0) {
        tt.startAutoTranslate(settings).catch(function (e) { console.warn('[Nexora] auto translate start failed', e); });
      }
      // 自定义快捷键（修饰键 Alt/Ctrl/Shift + 键，默认 Alt+F；
      // manifest 命令覆盖默认值）。在输入框里打字时不触发。
      document.addEventListener('keydown', function (e) {
        try {
          var mod = String(tc.toggleModifier || 'alt').toLowerCase();
          var modDown = mod === 'ctrl' ? e.ctrlKey : mod === 'shift' ? e.shiftKey : e.altKey;
          if (!modDown || e.metaKey) return;
          if (mod !== 'alt' && e.altKey) return;
          if (mod !== 'ctrl' && e.ctrlKey) return;
          if (mod !== 'shift' && e.shiftKey) return;
          var want = String(tc.toggleKey || 'f').toLowerCase();
          if (!want || String(e.key || '').toLowerCase() !== want) return;
          var t = e.target;
          var tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
          if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
          e.preventDefault();
          toggleSiteAuto().catch(function (err) { console.warn('[Nexora] shortcut toggle failed', err); });
        } catch (err) { /* isolated */ }
      });
      // 记住最后右键点过的可编辑区：右键菜单「翻译这个输入框」对它下手。
      document.addEventListener('contextmenu', function (e) {
        var t = e.target;
        state.lastEditable = (t && t.closest)
          ? t.closest('textarea, input, [contenteditable="true"], [contenteditable=""]')
          : null;
      }, true);
    } catch (e) { console.warn('[Nexora] translate init failed', e); }

    try {
      var snap = await load('src/features/video/snapshot.js');
      snap.initPlayerButtons();
    } catch (e) { console.warn('[Nexora] snapshot buttons init failed', e); }

    try {
      var sp = await load('src/features/video/speed.js');
      sp.initVideoSpeed(settings, function (patch) {
        send('nexora/settings/set', { videoSpeed: patch }).catch(function () {});
      });
    } catch (e) { console.warn('[Nexora] videoSpeed init failed', e); }

    try {
      var h = await load('src/features/hider/hider.js');
      h.initHider(settings, location.hostname);
      state.hider = h;
    } catch (e) { console.warn('[Nexora] hider init failed', e); }

    try {
      var sn = await load('src/features/media/sniffer.js');
      state.media = sn.observeMedia(function (_fresh, all) {
        send('nexora/media/report', { resources: all }).catch(function () {});
      });
    } catch (e) { console.warn('[Nexora] mediaSniffer init failed', e); }

    // 页面变化时重应用隐藏规则（SPA 换页、懒加载）。
    try {
      var pending = false;
      var mo = new MutationObserver(function () {
        if (pending) return;
        pending = true;
        setTimeout(function () {
          pending = false;
          try { if (state.hider) state.hider.initHider(settings, location.hostname); } catch (e) { /* isolated */ }
        }, 500);
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { console.warn('[Nexora] MutationObserver failed', e); }
  }

  // 输入框翻译：replyLang 决定目标语言（follow = 与对方语言互译）。
  async function translateInput(settings) {
    var el = state.lastEditable;
    if (!el || !document.contains(el)) throw new Error('没找到输入框：先在输入框里点一下再用右键菜单');
    var isArea = 'value' in el;
    var raw = isArea ? String(el.value || '') : String(el.innerText || el.textContent || '');
    if (!raw.trim()) throw new Error('输入框是空的');
    var tc = settings.translate || {};
    var tgtCode = tc.targetLang || 'zh-CN';
    var outCode;
    if (tc.replyLang === 'en') outCode = 'en';
    else if (tc.replyLang === 'target') outCode = tgtCode;
    else {
      var tt = await load('src/features/translate/translate.js');
      var fam = tt.detectUnitLang(raw, '');
      var tgtFam = tgtCode === 'en' ? 'en' : 'zh';
      outCode = fam === tgtFam ? (tgtCode === 'en' ? 'zh-CN' : 'en') : tgtCode;
    }
    var translated;
    var pv = await load('src/features/translate/providers.js');
    var eng = await load('src/features/translate/translate.js');
    if (eng.effectiveEngine(settings) === 'google') {
      var gg = await load('src/features/translate/google.js');
      translated = await gg.googleTranslateText(raw, outCode);
    } else {
      var call = await pv.callWithFailover(settings, [
        { role: 'system', content: 'You are a translation engine. Translate the user text into ' + pv.languageName(outCode) + '. Output only the translation.' },
        { role: 'user', content: raw },
      ]);
      translated = call.text;
    }
    if (isArea) el.value = translated; else el.textContent = translated;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { translated: true, chars: translated.length, lang: pv.languageName(outCode) };
  }

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    (async function () {
      try {
        if (!message || message.type !== 'nexora/action') return { ok: false, error: 'ignored' };
        var settings = (await getSettings()) || {};
        switch (message.action) {
          case 'translate':
          case 'translate-toggle':
            return { ok: true, data: await toggleSiteAuto() };
          case 'translate-input':
            return { ok: true, data: await translateInput(settings) };
          case 'translate-state': {
            var ts = await load('src/features/translate/translate.js');
            var tc2 = settings.translate || {};
            var st = ts.getTranslateStats();
            return {
              ok: true,
              data: {
                on: Boolean(ts.isAutoActive() || (tc2.autoSites || []).indexOf(location.hostname) >= 0),
                site: location.hostname,
                skipped: (tc2.skipSites || []).indexOf(location.hostname) >= 0,
                blocked: st.blocked || 0,
              },
            };
          }
          case 'snapshot': {
            var s = await load('src/features/video/snapshot.js');
            return { ok: true, data: await s.snapshotAndDownload() };
          }
          case 'pick-hide': {
            var hd = await load('src/features/hider/hider.js');
            hd.startPickMode(function (selector) {
              var byDomain = Object.assign({}, (settings.hider || {}).rulesByDomain || {});
              var rules = (byDomain[location.hostname] || []).concat([selector]);
              byDomain[location.hostname] = Array.from(new Set(rules));
              send('nexora/settings/set', { hider: { rulesByDomain: byDomain } }).catch(function () {});
            });
            return { ok: true, data: { picking: true } };
          }
          case 'media-list': {
            var snf = await load('src/features/media/sniffer.js');
            var acc = state.media && state.media.list ? state.media.list() : [];
            return { ok: true, data: { resources: snf.dedupeResources([].concat(acc, snf.collectMedia(document))) } };
          }
          case 'media-clear': {
            // 清空捕捉：停掉观察器再重建（当页仍在的媒体会被重新扫到，
            // 网络历史在 background 那边清）。
            try {
              if (state.media && state.media.stop) state.media.stop();
              var sn2 = await load('src/features/media/sniffer.js');
              state.media = sn2.observeMedia(function (_fresh, all) {
                send('nexora/media/report', { resources: all }).catch(function () {});
              });
            } catch (e) { /* 重建失败不阻塞清空 */ }
            return { ok: true, data: { cleared: true } };
          }
          case 'media-videos': {
            var ctl = await load('src/features/video/control.js');
            return { ok: true, data: { videos: ctl.listVideos(document) } };
          }
          case 'media-control': {
            var ctl2 = await load('src/features/video/control.js');
            return { ok: true, data: await ctl2.applyVideoCommand(document, message.payload || {}) };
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
