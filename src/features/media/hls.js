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
    const audios = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/.test(l)) {
        const g = /GROUP-ID="([^"]+)"/.exec(l);
        const u = /URI="([^"]+)"/.exec(l);
        const n = /NAME="([^"]+)"/.exec(l);
        // 没有 URI 的音轨是混流在视频里的，不用单独拉。
        if (g && u) audios.push({ groupId: g[1], name: n ? n[1] : '', url: resolve(u[1]) });
        continue;
      }
      if (!l.startsWith('#EXT-X-STREAM-INF')) continue;
      const bw = /BANDWIDTH=(\d+)/.exec(l);
      const ag = /AUDIO="([^"]+)"/.exec(l);
      const rs = /RESOLUTION=(\d+)x(\d+)/.exec(l);
      const uri = lines.slice(i + 1).find((x) => !x.startsWith('#'));
      if (uri) variants.push({ url: resolve(uri), bandwidth: bw ? parseInt(bw[1], 10) : 0, audioGroup: ag ? ag[1] : null, width: rs ? parseInt(rs[1], 10) : 0, height: rs ? parseInt(rs[2], 10) : 0 });
    }
    if (!variants.length) throw new Error('主列表里没有可用的变体');
    variants.sort((a, b) => b.bandwidth - a.bandwidth);
    return { type: 'master', variants, audios };
  }
  const segments = [];
  let duration = 0;
  let encrypted = false;
  let byteRange = false;
  let mapUri = null;
  let aesKey = null;
  let mediaSequence = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) mediaSequence = parseInt(l.slice('#EXT-X-MEDIA-SEQUENCE:'.length), 10) || 0;
    if (l.startsWith('#EXT-X-KEY')) {
      if (/METHOD=NONE/.test(l)) { aesKey = null; }
      else if (/METHOD=AES-128/.test(l)) {
        const ku = /URI="([^"]+)"/.exec(l);
        const iv = /IV=0x([0-9a-fA-F]+)/.exec(l);
        if (ku) aesKey = { uri: resolve(ku[1]), iv: iv ? iv[1] : null };
        else encrypted = true;
      } else encrypted = true; // SAMPLE-AES 等内容保护方案不解
    }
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
  // 没有结束标记的是直播清单：分片还在增长，合并出来必然是截断的假完整。
  const live = !lines.some((l) => l.startsWith('#EXT-X-ENDLIST'));
  return { type: 'media', segments, duration, encrypted, byteRange, mapUri, live, aesKey, mediaSequence };
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw new Error('已取消合并');
}

async function fetchText(url, fetchImpl, signal) {
  throwIfAborted(signal);
  const res = await fetchImpl(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`拉取失败 HTTP ${res.status}`);
  return res.text();
}

async function fetchBuf(url, fetchImpl, timeoutMs = 30000, signal) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    throwIfAborted(signal);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    try {
      const res = await Promise.race([
        fetchImpl(url, { credentials: 'include', signal: controller ? controller.signal : undefined }),
        new Promise((_, reject) => { timer = setTimeout(() => { try { if (controller) controller.abort(); } catch { /* ignore */ } reject(new Error('分片拉取超时')); }, timeoutMs); }),
      ]);
      if (!res.ok) throw new Error(`分片拉取失败 HTTP ${res.status}`);
      return await res.arrayBuffer();
    } catch (e) { lastErr = e; } finally { if (timer) clearTimeout(timer); }
  }
  throw lastErr || new Error('分片拉取失败');
}

// 并发拉分片并保持顺序，onProgress(done, total)。
async function fetchSegments(urls, fetchImpl, onProgress, signal) {
  const bufs = new Array(urls.length);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < urls.length) {
      throwIfAborted(signal);
      const i = next++;
      bufs[i] = await fetchBuf(urls[i], fetchImpl, 30000, signal);
      done += 1;
      if (typeof onProgress === 'function') onProgress(done, urls.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, () => worker()));
  return bufs;
}

// mux.js 转封装产物的 mvhd/tkhd 时长是占位值（ffprobe 会报出几万秒），
// 工具侧看起来像文件损坏。按清单 EXTINF 总时长回写（固定偏移字段）。
export async function patchMp4Durations(blob, seconds) {
  if (!blob || !Number.isFinite(seconds) || seconds <= 0) return blob;
  try {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const view = new DataView(buf);
    const typeAt = (off) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
    let movieTimescale = 0;
    let movieDuration = 0;
    for (let i = 0; i + 8 < bytes.length; i += 1) {
      if (typeAt(i) !== 'mvhd') continue;
      const c = i + 4; // 内容起点（跳过 type，size 在 type 前 4 字节）
      const version = bytes[c];
      if (version === 1) {
        movieTimescale = view.getUint32(c + 20);
        if (movieTimescale > 0 && movieTimescale <= 1000000) {
          movieDuration = Math.round(seconds * movieTimescale);
          view.setUint32(c + 24, Math.floor(movieDuration / 4294967296));
          view.setUint32(c + 28, movieDuration % 4294967296);
        }
      } else if (version === 0) {
        movieTimescale = view.getUint32(c + 12);
        if (movieTimescale > 0 && movieTimescale <= 1000000) {
          movieDuration = Math.round(seconds * movieTimescale);
          view.setUint32(c + 16, movieDuration);
        }
      }
      break;
    }
    if (movieTimescale && movieDuration) {
      for (let i = 0; i + 8 < bytes.length; i += 1) {
        if (typeAt(i) !== 'tkhd') continue;
        const c = i + 4;
        const version = bytes[c];
        if (version === 1) {
          view.setUint32(c + 28, Math.floor(movieDuration / 4294967296));
          view.setUint32(c + 32, movieDuration % 4294967296);
        } else if (version === 0) {
          view.setUint32(c + 20, movieDuration);
        }
      }
    }
    return new Blob([buf], { type: 'video/mp4' });
  } catch { return blob; }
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

/** 清晰度选项的展示名：1080p · 4.2Mbps。 */
export function variantLabel(v) {
  const parts = [];
  if (v && v.height) parts.push(`${v.height}p`);
  else if (v && v.width) parts.push(`${v.width}x?`);
  if (v && v.bandwidth) parts.push(`${(v.bandwidth / 1000000).toFixed(1)}Mbps`);
  return parts.join(' · ') || '默认清晰度';
}

function ivForSegment(aesKey, sequence) {
  if (aesKey.iv) {
    const hex = aesKey.iv.padStart(32, '0').slice(-32);
    const iv = new Uint8Array(16);
    for (let i = 0; i < 16; i += 1) iv[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return iv;
  }
  // 无 IV 时按 HLS 规范用媒体序列号（大端 128 位）。
  const iv = new Uint8Array(16);
  let n = BigInt(sequence);
  for (let i = 15; i >= 0 && n > 0n; i -= 1) { iv[i] = Number(n & 0xffn); n >>= 8n; }
  return iv;
}

/** 标准 AES-128（明文 key URI）分片解密：公开站点/课程站常见，DRM 不在此列。 */
export async function decryptSegments(bufs, aesKey, mediaSequence, fetchImpl) {
  const subtle = (typeof crypto !== 'undefined' && crypto.subtle) || null;
  if (!subtle) throw new Error('当前环境没有 WebCrypto，无法解密 AES-128 分片');
  const keyBuf = await fetchBuf(aesKey.uri, fetchImpl || fetch);
  if (keyBuf.byteLength !== 16) throw new Error('AES-128 密钥长度不对（应为 16 字节）');
  const key = await subtle.importKey('raw', keyBuf, { name: 'AES-CBC' }, false, ['decrypt']);
  const out = [];
  for (let i = 0; i < bufs.length; i += 1) {
    out.push(await subtle.decrypt({ name: 'AES-CBC', iv: ivForSegment(aesKey, (mediaSequence || 0) + i) }, key, bufs[i]));
  }
  return out;
}

export async function mergeHlsToMp4(url, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const muxjs = opts.muxjs || (typeof window !== 'undefined' ? window.muxjs : undefined);
  const signal = opts.signal || null;
  let text = await fetchText(url, fetchImpl, signal);
  let parsed = parsePlaylist(text, url);
  let audioParsed = null;
  if (parsed.type === 'master') {
    const variant = (opts.variantUrl && parsed.variants.find((v) => v.url === opts.variantUrl)) || parsed.variants[0];
    const audio = variant.audioGroup ? (parsed.audios || []).find((a) => a.groupId === variant.audioGroup) : null;
    text = await fetchText(variant.url, fetchImpl, signal);
    parsed = parsePlaylist(text, variant.url);
    if (audio) {
      // 外挂音轨必须一起合：只合视频轨会交付一个没声音的 MP4。
      audioParsed = parsePlaylist(await fetchText(audio.url, fetchImpl, signal), audio.url);
      if (audioParsed.type !== 'media') audioParsed = null;
    }
  }
  if (parsed.encrypted || (audioParsed && audioParsed.encrypted)) throw new Error('这个视频用了内容保护加密（如 SAMPLE-AES/DRM），无法在线合并');
  if (parsed.byteRange || (audioParsed && audioParsed.byteRange)) throw new Error('这个播放列表用字节范围分片，无法在线合并');
  if (parsed.live || (audioParsed && audioParsed.live)) throw new Error('这是直播流，没有结束标记，无法在线合并');
  let bufs = await fetchSegments(parsed.segments, fetchImpl, opts.onProgress, signal);
  if (parsed.aesKey) bufs = await decryptSegments(bufs, parsed.aesKey, parsed.mediaSequence, fetchImpl);
  let audioBufs = null;
  if (audioParsed) {
    if (audioParsed.mapUri) throw new Error('fMP4 外挂音轨暂不支持合并（只合视频会没声音）');
    audioBufs = await fetchSegments(audioParsed.segments, fetchImpl, null, signal);
    if (audioParsed.aesKey) audioBufs = await decryptSegments(audioBufs, audioParsed.aesKey, audioParsed.mediaSequence, fetchImpl);
    if (!audioBufs.length || new Uint8Array(audioBufs[0])[0] !== 0x47) {
      throw new Error('外挂音轨不是 TS 格式，无法在线合并（只合视频会没声音）');
    }
  }
  // fMP4（有 EXT-X-MAP 初始化段，或分片本身是 MP4 box）：转封装不适用，
  // 初始化段 + 分片原样拼接即是完整 MP4。
  const boxType = (b) => { const h = new Uint8Array(b.slice(0, 8)); return String.fromCharCode(h[4], h[5], h[6], h[7]); };
  if (parsed.mapUri || ['ftyp', 'styp', 'moof', 'sidx'].includes(boxType(bufs[0]))) {
    if (audioBufs) throw new Error('fMP4 外挂音轨暂不支持合并（只合视频会没声音）');
    const parts = [];
    if (parsed.mapUri) {
      const res = await fetchImpl(parsed.mapUri, { credentials: 'include' });
      if (!res.ok) throw new Error(`初始化段拉取失败 HTTP ${res.status}`);
      parts.push(await res.arrayBuffer());
    }
    parts.push(...bufs);
    return { blob: new Blob(parts, { type: 'video/mp4' }), duration: parsed.duration, segments: parsed.segments.length, passthrough: true };
  }
  // 音视频分片交错喂给同一个 Transmuxer（mux.js 按 PID 分轨 remux）。
  let feed = bufs;
  if (audioBufs) {
    feed = [];
    const n = Math.max(bufs.length, audioBufs.length);
    for (let i = 0; i < n; i += 1) {
      if (bufs[i]) feed.push(bufs[i]);
      if (audioBufs[i]) feed.push(audioBufs[i]);
    }
  }
  const blob = await patchMp4Durations(await transmuxToMp4(feed, muxjs), parsed.duration);
  return { blob, duration: parsed.duration, segments: parsed.segments.length };
}
