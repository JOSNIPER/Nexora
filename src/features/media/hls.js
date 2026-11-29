// HLS (m3u8) -> MP4 download.
// Two stream shapes are supported:
//  - fMP4 playlists (EXT-X-MAP + .m4s/.mp4 segments): the init segment and
//    media segments concatenate into a valid MP4 file directly.
//  - MPEG-TS playlists: segments are transmuxed to fMP4 with the vendored
//    mux.js (Apache-2.0, see docs/LICENSE_AUDIT.md).
// Encrypted playlists (EXT-X-KEY other than NONE) and live playlists
// (no EXT-X-ENDLIST) fail with a clear reason — nothing is faked.

function resolveUrl(ref, base) {
  try { return new URL(ref, base).href; } catch { return ref; }
}

/** Pure playlist parser (unit-tested). */
export function parsePlaylist(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  if (!lines.some((l) => l.startsWith('#EXTM3U'))) throw new Error('不是有效的 M3U8 播放列表');
  const out = {
    isMaster: false, variants: [], encrypted: false, keyMethod: '',
    initUrl: '', segments: [], isFmp4: false, hasEndList: false,
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      out.isMaster = true;
      const bw = /BANDWIDTH=(\d+)/.exec(line);
      const next = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
      if (next) out.variants.push({ url: resolveUrl(next, baseUrl), bandwidth: Number(bw ? bw[1] : 0) });
    } else if (line.startsWith('#EXT-X-KEY')) {
      const m = /METHOD=([^,]+)/.exec(line);
      out.keyMethod = m ? m[1] : '';
      if (out.keyMethod && out.keyMethod !== 'NONE') out.encrypted = true;
    } else if (line.startsWith('#EXT-X-MAP')) {
      const m = /URI="([^"]+)"/.exec(line);
      if (m) { out.initUrl = resolveUrl(m[1], baseUrl); out.isFmp4 = true; }
    } else if (line === '#EXT-X-ENDLIST') {
      out.hasEndList = true;
    } else if (line && !line.startsWith('#')) {
      out.segments.push(resolveUrl(line, baseUrl));
    }
  }
  if (!out.isMaster) {
    if (!out.isFmp4) {
      out.isFmp4 = out.segments.some((u) => /\.(m4s|mp4)(\?|#|$)/i.test(u));
    }
    // Audio-only / video-only rendition groups are out of scope: a media
    // playlist here is treated as one combined stream.
  }
  return out;
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`播放列表取不到（HTTP ${res.status}）`);
  return res.text();
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`分片下载失败（HTTP ${res.status}）：${url.slice(0, 80)}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function fetchAllOrdered(urls, onProgress, concurrency = 4) {
  const parts = new Array(urls.length);
  let next = 0;
  let doneCount = 0;
  async function worker() {
    while (next < urls.length) {
      const i = next; next += 1;
      parts[i] = await fetchBytes(urls[i]);
      doneCount += 1;
      if (onProgress) onProgress(doneCount, urls.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length || 1) }, worker));
  return parts;
}

function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

let muxPromise = null;
function loadMux() {
  if (!muxPromise) {
    muxPromise = (async () => {
      // Same dynamic-import mechanism as every other feature module:
      // no eval (page CSP would block it on strict sites). The UMD build
      // attaches itself to globalThis.muxjs.
      await import(chrome.runtime.getURL('src/vendor/mux.min.js'));
      const mux = globalThis.muxjs;
      if (!mux || !mux.mp4 || typeof mux.mp4.Transmuxer !== 'function') throw new Error('转封装组件加载失败');
      return mux;
    })();
  }
  return muxPromise;
}

async function transmuxTs(segmentParts, onProgress) {
  const mux = await loadMux();
  const transmuxer = new mux.mp4.Transmuxer({ keepOriginalTimestamps: true });
  const chunks = [];
  let init = null;
  const done = new Promise((resolve, reject) => {
    transmuxer.on('data', (segment) => {
      if (segment.initSegment && segment.initSegment.length && !init) init = segment.initSegment;
      if (segment.data && segment.data.length) chunks.push(segment.data);
    });
    transmuxer.on('done', resolve);
    transmuxer.on('error', reject);
  });
  segmentParts.forEach((part, i) => {
    transmuxer.push(part);
    transmuxer.flush();
    if (onProgress) onProgress(i + 1, segmentParts.length);
  });
  transmuxer.flush();
  await done;
  if (!init) throw new Error('转封装没有产出初始化段，流格式可能不受支持');
  return concatBytes([init, ...chunks]);
}

/**
 * Download an HLS stream as one MP4 byte array.
 * onProgress(stage, done, total) with stage 'segments' | 'transmux'.
 */
export async function hlsToMp4(playlistUrl, onProgress) {
  let parsed = parsePlaylist(await fetchText(playlistUrl), playlistUrl);
  if (parsed.isMaster) {
    if (!parsed.variants.length) throw new Error('主播放列表里没有可选清晰度');
    parsed.variants.sort((a, b) => b.bandwidth - a.bandwidth);
    const best = parsed.variants[0].url;
    parsed = parsePlaylist(await fetchText(best), best);
  }
  if (parsed.encrypted) throw new Error(`这个流是加密的（${parsed.keyMethod}），扩展无法解密，已停止`);
  if (!parsed.hasEndList) throw new Error('这是直播流（没有结束标记），暂不支持录制下载');
  if (!parsed.segments.length) throw new Error('播放列表里没有分片');
  const segParts = await fetchAllOrdered(parsed.segments, (d, t) => onProgress && onProgress('segments', d, t));
  if (parsed.isFmp4) {
    const parts = [];
    if (parsed.initUrl) parts.push(await fetchBytes(parsed.initUrl));
    parts.push(...segParts);
    return { bytes: concatBytes(parts), via: 'fmp4', segments: parsed.segments.length };
  }
  const bytes = await transmuxTs(segParts, (d, t) => onProgress && onProgress('transmux', d, t));
  return { bytes, via: 'ts-transmux', segments: parsed.segments.length };
}

// ---------- page-side UX: progress toast + save ----------

function pageToast() {
  let el = document.querySelector('[data-nexora-mp4-toast]');
  if (!el) {
    el = document.createElement('div');
    el.setAttribute('data-nexora-mp4-toast', '');
    el.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483646;background:#1A1A18;color:#F5F3EE;font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;padding:10px 14px;border-radius:12px;max-width:360px;box-shadow:0 6px 24px rgba(0,0,0,.3)';
    document.documentElement.appendChild(el);
  }
  return {
    show(text) { el.style.display = 'block'; el.textContent = text; },
    hide(delay = 4000) { setTimeout(() => { el.style.display = 'none'; }, delay); },
  };
}

function fileBaseFromUrl(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() || 'video';
    return last.replace(/\.(m3u8|mp4)$/i, '').replace(/[^\w.-]+/g, '_') || 'video';
  } catch { return 'video'; }
}

/** Fire-and-forget entry used by the popup action; progress lives in the page toast. */
export function startMp4Download(playlistUrl) {
  const toast = pageToast();
  toast.show('开始把 M3U8 合成 MP4…');
  (async () => {
    try {
      const { bytes, via, segments } = await hlsToMp4(playlistUrl, (stage, d, t) => {
        toast.show(stage === 'segments' ? `下载分片 ${d}/${t}…` : `转封装 ${d}/${t}…`);
      });
      const blob = new Blob([bytes], { type: 'video/mp4' });
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${fileBaseFromUrl(playlistUrl)}.mp4`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 10000);
      toast.show(`好了：MP4 已下载（${segments} 个分片${via === 'ts-transmux' ? '，TS 转封装' : ''}，${(bytes.length / 1048576).toFixed(1)} MB）`);
      toast.hide(6000);
    } catch (err) {
      toast.show(`没下成：${err && err.message ? err.message : err}`);
      toast.hide(9000);
    }
  })();
  return { started: true };
}
