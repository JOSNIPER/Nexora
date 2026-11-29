// Media sniffer: DOM tags + Performance entries.
// Identifies directly reachable media only. DRM / protected content is never handled.

const EXT_TYPES = Object.freeze({
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video',
  mp3: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', wav: 'audio', flac: 'audio',
  m3u8: 'stream', mpd: 'stream',
});

export function classifyResource(url) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('blob:') || url.startsWith('data:')) return null; // not directly downloadable here
  let pathname = url;
  let params = null;
  try { const u = new URL(url); pathname = u.pathname; params = u.searchParams; } catch { /* keep raw */ }
  const lower = url.toLowerCase();
  // Streaming manifests can hide anywhere in the URL (signed CDN links).
  if (lower.includes('.m3u8')) return { url, ext: 'm3u8', format: 'm3u8', kind: 'stream' };
  if (lower.includes('.mpd')) return { url, ext: 'mpd', format: 'dash', kind: 'stream' };
  // Segmented players (e.g. YouTube) expose media via a mime parameter
  // instead of a file extension; those URLs are stream segments.
  const mime = params ? String(params.get('mime') || '').toLowerCase() : '';
  if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    const subtype = mime.split('/')[1] || 'stream';
    return { url, ext: subtype, format: subtype, kind: 'stream' };
  }
  const ext = (pathname.split('.').pop() || '').toLowerCase().split(/[?#]/)[0];
  const kind = EXT_TYPES[ext];
  if (!kind) return null;
  const format = ext === 'mpd' ? 'dash' : ext;
  return { url, ext, format, kind };
}

export function dedupeResources(list) {
  const seen = new Map();
  for (const item of list || []) {
    const r = typeof item === 'string' ? classifyResource(item) : item;
    if (r && r.url && !seen.has(r.url)) seen.set(r.url, r);
  }
  return [...seen.values()];
}

export function scanDomMedia(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  const urls = [];
  doc.querySelectorAll('video, audio, source').forEach((el) => {
    const u = el.currentSrc || el.src;
    if (u) urls.push(u);
  });
  return dedupeResources(urls);
}

export function scanPerformance() {
  const urls = [];
  try {
    if (typeof performance !== 'undefined' && performance.getEntriesByType) {
      for (const e of performance.getEntriesByType('resource')) if (e.name) urls.push(e.name);
    }
  } catch { /* ignore */ }
  return dedupeResources(urls);
}

export function collectMedia(doc) {
  return dedupeResources([...scanDomMedia(doc), ...scanPerformance()]);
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
      po = new PerformanceObserver((list) => {
        push(dedupeResources(list.getEntries().map((e) => e.name)));
      });
      // buffered: also deliver resource entries recorded before this
      // observer was created (page media often loads before the
      // content script runs at document_idle).
      po.observe({ type: 'resource', buffered: true });
    }
  } catch { /* PerformanceObserver unsupported: DOM scan only */ }
  return { list: () => [...found.values()], stop: () => { try { po && po.disconnect(); } catch { /* ignore */ } } };
}

/** Download via chrome.downloads (background usually performs this). */
export function downloadResource(resource) {
  const r = typeof resource === 'string' ? classifyResource(resource) : resource;
  if (!r) return Promise.reject(new Error('Unsupported or protected media resource'));
  if (typeof chrome !== 'undefined' && chrome.runtime) {
    return chrome.runtime.sendMessage({ type: 'nexora/media/download', payload: { url: r.url } });
  }
  return Promise.reject(new Error('chrome.downloads is unavailable in this context'));
}
