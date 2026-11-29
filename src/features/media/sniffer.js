// 媒体嗅探：DOM 标签 + Performance 条目（background 另有 webRequest 一路）。
// 只识别可直接定位的媒体；blob:/data: 与 DRM 内容不处理。面板只用计数。

const EXT_TYPES = Object.freeze({
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video',
  mp3: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', wav: 'audio', flac: 'audio',
  m3u8: 'stream', mpd: 'stream',
});

export function classifyResource(url) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('blob:') || url.startsWith('data:')) return null;
  let pathname = url;
  let params = null;
  try { const u = new URL(url); pathname = u.pathname; params = u.searchParams; } catch { /* keep raw */ }
  const lower = url.toLowerCase();
  // 流媒体清单可藏在 URL 任意位置（签名 CDN 链接）。
  if (lower.includes('.m3u8')) return { url, ext: 'm3u8', format: 'm3u8', kind: 'stream' };
  if (lower.includes('.mpd')) return { url, ext: 'mpd', format: 'dash', kind: 'stream' };
  // 分段播放器（如 YouTube）用 mime 参数而非扩展名暴露媒体，那些是流分段。
  const mime = params ? String(params.get('mime') || '').toLowerCase() : '';
  if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    const subtype = mime.split('/')[1] || 'stream';
    return { url, ext: subtype, format: subtype, kind: 'stream' };
  }
  const ext = (pathname.split('.').pop() || '').toLowerCase().split(/[?#]/)[0];
  const kind = EXT_TYPES[ext];
  if (!kind) return null;
  return { url, ext, format: ext === 'mpd' ? 'dash' : ext, kind };
}

export function dedupeResources(list) {
  const seen = new Map();
  for (const item of list || []) {
    const r = typeof item === 'string' ? classifyResource(item) : item;
    if (r && r.url && !seen.has(r.url)) seen.set(r.url, r);
  }
  return [...seen.values()];
}

export function collectMedia(doc) {
  const urls = [];
  if (doc && typeof doc.querySelectorAll === 'function') {
    doc.querySelectorAll('video, audio, source').forEach((el) => {
      const u = el.currentSrc || el.src;
      if (u) urls.push(u);
    });
  }
  try {
    if (typeof performance !== 'undefined' && performance.getEntriesByType) {
      for (const e of performance.getEntriesByType('resource')) if (e.name) urls.push(e.name);
    }
  } catch { /* ignore */ }
  return dedupeResources(urls);
}

export function observeMedia(onFound) {
  const found = new Map();
  const push = (items) => {
    const fresh = [];
    for (const r of items || []) if (!found.has(r.url)) { found.set(r.url, r); fresh.push(r); }
    if (fresh.length && typeof onFound === 'function') onFound(fresh, [...found.values()]);
  };
  try {
    if (typeof performance !== 'undefined' && performance.setResourceTimingBufferSize) {
      performance.setResourceTimingBufferSize(1000);
    }
  } catch { /* ignore */ }
  push(collectMedia(typeof document !== 'undefined' ? document : null));
  let po = null;
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      po = new PerformanceObserver((list) => push(dedupeResources(list.getEntries().map((e) => e.name))));
      // buffered：补发观察者建立之前的资源条目（页面媒体常在内容脚本前加载）。
      po.observe({ type: 'resource', buffered: true });
    }
  } catch { /* 不支持 PerformanceObserver 时仅 DOM 扫描 */ }
  return { list: () => [...found.values()], stop: () => { try { po && po.disconnect(); } catch { /* ignore */ } } };
}
