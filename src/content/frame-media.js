/*
 * 子框架脚本（v0.1.32 起）：嵌入式播放器（iframe 里的 Vimeo/哔哩哔哩等）
 * 加载的媒体，主框架的 performance 条目和 DOM 都看不见，网络层捕获又会
 * 随 service worker 重启清零。本脚本只在子框架里跑：①一份嗅探器，把资源
 * 报给 background 按标签页合并；②一份倍速（v0.1.34）——倍速全局共享，
 * 嵌入播放器也要跟同一个倍率，且焦点在框架内时 A/S/D 键由框架这份接管。
 * 不响应任何消息，不碰翻译/隐藏。
 */
(function () {
  'use strict';
  if (window.top === window.self) return; // 主框架由 content.js 负责
  (async function () {
    try {
      var sn = await import(chrome.runtime.getURL('src/features/media/sniffer.js'));
      sn.observeMedia(function (_fresh, all) {
        chrome.runtime.sendMessage({ type: 'nexora/media/report', payload: { resources: all } }).catch(function () {});
      });
    } catch (e) { /* 隔离：子框架嗅探失败不影响页面 */ }
    try {
      var st = await import(chrome.runtime.getURL('src/core/settings.js'));
      var sp = await import(chrome.runtime.getURL('src/features/video/speed.js'));
      var settings = await st.loadSettings();
      sp.initVideoSpeed(settings, function (patch) {
        st.saveSettings({ videoSpeed: patch }).catch(function () {});
      });
    } catch (e) { /* 隔离：子框架倍速失败不影响页面 */ }
  })();
})();
