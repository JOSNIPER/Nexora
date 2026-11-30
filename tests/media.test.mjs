// 媒体嗅探分类 + HLS 列表解析/合并编排（v0.1.29 猫抓式列表）。
// 真转封装（mux.js）在浏览器里验，这里用假 muxjs 验编排逻辑。
import test from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../src/features/media/sniffer.js');
const H = await import('../src/features/media/hls.js');

test('media: classify by extension, mime param and content-type', () => {
  assert.equal(S.classifyResource('https://cdn.x.com/v/clip.mp4?t=1').kind, 'video');
  // v0.1.32：mime 分段保留完整 mime 并把 itag 写进名字，分得清音视频。
  const seg = S.classifyResource('https://rr.googlevideo.com/videoplayback?id=x&itag=137&mime=video%2Fmp4');
  assert.equal(seg.kind, 'segment');
  assert.equal(seg.mime, 'video/mp4');
  assert.ok(seg.name.includes('itag 137'));
  const aseg = S.classifyResource('https://rr.googlevideo.com/videoplayback?id=x&itag=140&mime=audio%2Fmp4');
  assert.equal(aseg.mime, 'audio/mp4');
  assert.equal(S.classifyResource('https://cdn.x.com/a/song.m4a').kind, 'audio');
  assert.equal(S.classifyResource('https://video.twimg.com/amplify/123/pl/abc.m3u8?tag=29').format, 'm3u8');
  assert.equal(S.classifyResource('https://x.com/dash/manifest.mpd').format, 'dash');
  assert.equal(S.classifyResource('https://x.com/seg-1.m4s').kind, 'segment');
  assert.equal(S.classifyResource('https://x.com/chunk.ts').kind, 'segment');
  // YouTube 式 mime 参数 = 分段，不再误标 stream
  assert.equal(S.classifyResource('https://r1.googlevideo.com/videoplayback?mime=video%2Fmp4&itag=137').kind, 'segment');
  // 无扩展名靠 Content-Type
  assert.equal(S.classifyResource('https://x.com/media/98765', 'video/mp4').kind, 'video');
  assert.equal(S.classifyResource('https://x.com/media/98765', 'application/x-mpegurl').format, 'm3u8');
  assert.equal(S.classifyResource('https://x.com/media/98765', 'audio/mpeg').kind, 'audio');
  assert.equal(S.classifyResource('https://x.com/page.html', 'text/html'), null);
  assert.equal(S.classifyResource('blob:https://x.com/uuid'), null);
});

test('media: name and size formatting', () => {
  assert.equal(S.nameForUrl('https://cdn.x.com/v/%E6%B5%8B%E8%AF%95%20clip.mp4?x=1'), '测试 clip.mp4');
  assert.equal(S.nameForUrl('https://cdn.x.com/'), 'cdn.x.com');
  assert.equal(S.formatSize(512), '512B');
  assert.equal(S.formatSize(2048), '2.0KB');
  assert.equal(S.formatSize(23.4 * 1024 * 1024), '23.4MB');
  assert.equal(S.formatSize(undefined), '');
  const r = S.classifyResource('https://cdn.x.com/v/clip.mp4');
  assert.equal(r.name, 'clip.mp4');
});

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720
hi/index.m3u8
`;
const MEDIA = `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXTINF:2.0,
seg0.ts
#EXTINF:2.0,
seg1.ts
#EXT-X-ENDLIST
`;

test('hls: parse master picks variants, media sums duration', () => {
  const m = H.parsePlaylist(MASTER, 'https://cdn.x.com/live/master.m3u8');
  assert.equal(m.type, 'master');
  assert.equal(m.variants[0].url, 'https://cdn.x.com/live/hi/index.m3u8');
  const md = H.parsePlaylist(MEDIA, 'https://cdn.x.com/live/hi/index.m3u8');
  assert.equal(md.type, 'media');
  assert.deepEqual(md.segments, ['https://cdn.x.com/live/hi/seg0.ts', 'https://cdn.x.com/live/hi/seg1.ts']);
  assert.equal(md.duration, 4);
  assert.equal(md.encrypted, false);
  assert.throws(() => H.parsePlaylist('not a playlist', 'https://x/'), /不是有效的/);
});

function fakeFetch(map) {
  return async (url) => {
    const v = map[url];
    if (v === undefined) return { ok: false, status: 404, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
    if (typeof v === 'string') return { ok: true, status: 200, text: async () => v, arrayBuffer: async () => new TextEncoder().encode(v).buffer };
    return { ok: true, status: 200, text: async () => '', arrayBuffer: async () => v };
  };
}

test('hls: merge follows master, fetches in order, reports progress', async () => {
  const tsA = new Uint8Array([0x47, 1, 2]).buffer;
  const tsB = new Uint8Array([0x47, 3, 4]).buffer;
  const fetchImpl = fakeFetch({
    'https://cdn.x.com/live/master.m3u8': MASTER,
    'https://cdn.x.com/live/hi/index.m3u8': MEDIA,
    'https://cdn.x.com/live/hi/seg0.ts': tsA,
    'https://cdn.x.com/live/hi/seg1.ts': tsB,
  });
  const seen = [];
  const fakeMux = { mp4: { Transmuxer: class {
    on(ev, fn) { if (ev === 'data') this._d = fn; if (ev === 'done') this._done = fn; }
    push(u8) { seen.push(u8[1]); this._d && this._d({ initSegment: new Uint8Array([9]), data: u8 }); }
    flush() { this._done && this._done(); }
  } } };
  const progress = [];
  const out = await H.mergeHlsToMp4('https://cdn.x.com/live/master.m3u8', { fetchImpl, muxjs: fakeMux, onProgress: (d, t) => progress.push(`${d}/${t}`) });
  assert.deepEqual(seen, [1, 3], 'segments pushed in playlist order');
  assert.deepEqual(progress, ['1/2', '2/2']);
  assert.equal(out.blob.type, 'video/mp4');
  assert.equal(out.segments, 2);
  // v0.1.35 回归：flush 在循环里逐片调会让 blob 在首片就定格（内容截断），
  // 且每片都压一份 initSegment。合并结果必须是 init 一份 + 全部片段。
  const bytes = [...new Uint8Array(await out.blob.arrayBuffer())];
  assert.deepEqual(bytes, [9, 0x47, 1, 2, 0x47, 3, 4], 'blob = one init segment + all segments in order');
});

test('hls: encrypted playlist is rejected, fMP4 passes through with its init segment', async () => {
  const enc = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.key"\n#EXTINF:2.0,\ns0.ts\n';
  await assert.rejects(
    H.mergeHlsToMp4('https://x.com/e.m3u8', { fetchImpl: fakeFetch({ 'https://x.com/e.m3u8': enc }), muxjs: {} }),
    /加密/,
  );
  const fmp4 = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2.0,\ns0.m4s\n#EXT-X-ENDLIST\n';
  const init = new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]).buffer; // ....ftyp
  const seg = new Uint8Array([0, 0, 0, 8, 0x6d, 0x6f, 0x6f, 0x66]).buffer; // ....moof
  const out = await H.mergeHlsToMp4('https://x.com/f.m3u8', {
    fetchImpl: fakeFetch({ 'https://x.com/f.m3u8': fmp4, 'https://x.com/init.mp4': init, 'https://x.com/s0.m4s': seg }),
    muxjs: {},
  });
  assert.equal(out.passthrough, true);
  assert.equal(out.blob.size, 16, 'init + segment concatenated');
});
