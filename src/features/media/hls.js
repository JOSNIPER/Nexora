// HLS（m3u8）在线合并：解析播放列表 → 并发拉分片 → mux.js 转封装为
// 一个 MP4 Blob。逻辑按 HLS 规范（RFC 8216）自行实现，未用猫抓代码
// （GPL-3.0 只借鉴功能形态）；转封装用 mux.js（Apache-2.0，见 vendor）。
// AES 加密与 EXT-X-BYTERANGE 列表直接报错，不静默产坏文件。

export function parsePlaylist(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length || !lines[0].startsWith('#EXTM3U')) throw new Error('不是有效的 m3u8 播放列表');
  const resolve = (u) => new URL(u, baseUrl).href;
  // 主列表：挑码率最高的一条变体。
  if (lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'))) {
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const bw = /BANDWIDTH=(\d+)/.exec(lines[i]);
      const uri = lines.slice(i + 1).find((l) => !l.startsWith('#'));
      if (uri) variants.push({ url: resolve(uri), bandwidth: bw ? parseInt(bw[1], 10) : 0 });
    }
    if (!variants.length) throw new Error('主列表里没有可用的变体');
    variants.sort((a, b) => b.bandwidth - a.bandwidth);
    return { type: 'master', variants };
  }
  const segments = [];
  let duration = 0;
  let encrypted = false;
  let byteRange = false;
  let mapUri = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('#EXT-X-KEY')) { if (!/METHOD=NONE/.test(l)) encrypted = true; }
    if (l.startsWith('#EXT-X-BYTERANGE')) byteRange = true;
    if (l.startsWith('#EXT-X-MAP')) { const m = /URI="([^"]+)"/.exec(l); if (m) mapUri = resolve(m[1]); }
    if (l.startsWith('#EXTINF:')) {
      const d = parseFloat(l.slice('#EXTINF:'.length));
      if (Number.isFinite(d)) duration += d;
      const uri = lines.slice(i + 1).find((x) => !x.startsWith('#'));
      if (uri) segments.push(resolve(uri));
    }
  }
  if (!segments.length) throw new Error('播放列表里没有分片');
  return { type: 'media', segments, duration, encrypted, byteRange, mapUri };
}

async function fetchText(url, fetchImpl) {
  const res = await fetchImpl(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`拉取失败 HTTP ${res.status}`);
  return res.text();
}

// 并发拉分片并保持顺序，onProgress(done, total)。
async function fetchSegments(urls, fetchImpl, onProgress) {
  const bufs = new Array(urls.length);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < urls.length) {
      const i = next++;
      const res = await fetchImpl(urls[i], { credentials: 'include' });
      if (!res.ok) throw new Error(`分片拉取失败 HTTP ${res.status}`);
      bufs[i] = await res.arrayBuffer();
      done += 1;
      if (typeof onProgress === 'function') onProgress(done, urls.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, () => worker()));
  return bufs;
}

// TS 分片 → MP4 Blob（mux.js）。muxjs 由面板页以经典脚本预先载入为全局。
export function transmuxToMp4(bufs, muxjs) {
  if (!muxjs || !muxjs.mp4 || !muxjs.mp4.Transmuxer) throw new Error('转封装组件未载入');
  return new Promise((resolvePromise, reject) => {
    try {
      const parts = [];
      const tx = new muxjs.mp4.Transmuxer({ remux: true });
      // initSegment 只收一次：每个 data 事件都带一份，重复写入会让 MP4 里
      // 出现多个 ftyp/moov。flush 只能在全部 push 完后调一次——mux.js 每次
      // flush 都触发 done，在循环里调会让 Promise 在首片就 resolve、截断后续。
      let initPushed = false;
      tx.on('data', (seg) => {
        if (!initPushed && seg.initSegment) { parts.push(seg.initSegment); initPushed = true; }
        if (seg.data) parts.push(seg.data);
      });
      tx.on('done', () => resolvePromise(new Blob(parts, { type: 'video/mp4' })));
      tx.on('error', (e) => reject(new Error('转封装失败：' + (e && e.message ? e.message : '未知错误'))));
      for (const b of bufs) tx.push(new Uint8Array(b));
      tx.flush();
    } catch (e) { reject(e); }
  });
}

export async function mergeHlsToMp4(url, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const muxjs = opts.muxjs || (typeof window !== 'undefined' ? window.muxjs : undefined);
  let text = await fetchText(url, fetchImpl);
  let parsed = parsePlaylist(text, url);
  if (parsed.type === 'master') {
    const variant = parsed.variants[0];
    text = await fetchText(variant.url, fetchImpl);
    parsed = parsePlaylist(text, variant.url);
  }
  if (parsed.encrypted) throw new Error('这个视频是加密的（AES），无法在线合并');
  if (parsed.byteRange) throw new Error('这个播放列表用字节范围分片，无法在线合并');
  const bufs = await fetchSegments(parsed.segments, fetchImpl, opts.onProgress);
  // fMP4（有 EXT-X-MAP 初始化段，或分片本身是 MP4 box）：转封装不适用，
  // 初始化段 + 分片原样拼接即是完整 MP4。
  const boxType = (b) => { const h = new Uint8Array(b.slice(0, 8)); return String.fromCharCode(h[4], h[5], h[6], h[7]); };
  if (parsed.mapUri || ['ftyp', 'styp', 'moof', 'sidx'].includes(boxType(bufs[0]))) {
    const parts = [];
    if (parsed.mapUri) {
      const res = await fetchImpl(parsed.mapUri, { credentials: 'include' });
      if (!res.ok) throw new Error(`初始化段拉取失败 HTTP ${res.status}`);
      parts.push(await res.arrayBuffer());
    }
    parts.push(...bufs);
    return { blob: new Blob(parts, { type: 'video/mp4' }), duration: parsed.duration, segments: parsed.segments.length, passthrough: true };
  }
  const blob = await transmuxToMp4(bufs, muxjs);
  return { blob, duration: parsed.duration, segments: parsed.segments.length };
}
