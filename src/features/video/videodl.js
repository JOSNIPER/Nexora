// In-player download button (v0.1.16): the download affordance lives on
// the video's own control bar — YouTube/Bilibili native bars, or an
// overlay just above the bar on other players — not in the panel list.
// One click gets the best MP4 with audio: the progressive file the page
// offers at the highest quality, or the best HLS variant merged to MP4.

/** Rough quality score from a URL's resolution tokens (1080p > 720p > ...). */
export function qualityScore(url) {
  const s = String(url || '');
  const m = s.match(/(\d{3,4})\s*p/i) || s.match(/(?:^|[^0-9])(2160|1440|1080|720|540|480|360|240)(?:[^0-9]|$)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Pick the single best downloadable source for a video.
 * resources: sniffer entries { url, format }. currentSrc: video.currentSrc.
 * Returns { type: 'file' | 'hls', url } or null.
 * Rules: a direct http(s) currentSrc is what is actually playing (with
 * audio when progressive) — only beaten by a clearly higher-quality MP4
 * among the sniffed resources. For MSE/blob playback (adaptive), prefer
 * HLS (its variants carry audio), else the best MP4.
 */
export function pickBestMp4(resources, currentSrc) {
  const list = (resources || []).filter((r) => r && r.url && /^https?:/i.test(r.url));
  const mp4s = list.filter((r) => String(r.format || '').toLowerCase() === 'mp4');
  const bestMp4 = mp4s.slice().sort((a, b) => qualityScore(b.url) - qualityScore(a.url))[0] || null;
  const src = String(currentSrc || '');
  if (/^https?:/i.test(src)) {
    if (/\.m3u8(\?|#|$)/i.test(src)) return { type: 'hls', url: src };
    if (bestMp4 && qualityScore(bestMp4.url) > qualityScore(src) && bestMp4.url !== src) {
      return { type: 'file', url: bestMp4.url };
    }
    return { type: 'file', url: src };
  }
  const hls = list.find((r) => String(r.format || '').toLowerCase() === 'm3u8');
  if (hls) return { type: 'hls', url: hls.url };
  if (bestMp4) return { type: 'file', url: bestMp4.url };
  return null;
}

const DL_BTN_CLASS = 'nexora-vdl-btn';
const DL_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

function dlToast(container, text) {
  try {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = 'position:absolute;left:50%;bottom:64px;transform:translateX(-50%);background:#1A1A18;color:#FFD23F;font-size:13px;padding:6px 14px;border-radius:999px;z-index:2147483001;pointer-events:none;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:80%;text-align:center';
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  } catch { /* ignore */ }
}

export function initVideoDownloadButtons(deps) {
  // deps: { collect: () => resources, downloadFile: (url) => Promise, downloadHls: (url) => any }
  if (typeof document === 'undefined') return { scan: () => {} };

  function makeButton(video, container) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = DL_BTN_CLASS;
    btn.title = 'Nexora 下载：最高画质 MP4（带音频）';
    btn.setAttribute('aria-label', 'Nexora 下载视频（最高画质 MP4）');
    btn.innerHTML = DL_SVG;
    btn.addEventListener('click', async (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      try {
        const resources = deps.collect ? deps.collect() : [];
        const pick = pickBestMp4(resources, video.currentSrc || '');
        if (!pick) { dlToast(container, '没找到可下载的 MP4 源，播放一会儿再试'); return; }
        if (pick.type === 'hls') {
          deps.downloadHls(pick.url);
          dlToast(container, '正在合成最高画质 MP4，进度看页面左下角');
        } else {
          await deps.downloadFile(pick.url);
          dlToast(container, '开始下载最高画质 MP4');
        }
      } catch (err) {
        dlToast(container, String(err && err.message ? err.message : err));
      }
    });
    return btn;
  }

  function attach(video) {
    if (!video || video.dataset.nexoraVdl === '1') return;
    const ytRoot = video.closest('.html5-video-player');
    const ytBar = ytRoot && ytRoot.querySelector('.ytp-right-controls');
    if (ytBar) {
      const btn = makeButton(video, ytRoot);
      btn.style.cssText = 'background:none;border:none;cursor:pointer;width:48px;height:100%;display:inline-flex;align-items:center;justify-content:center;vertical-align:top';
      ytBar.insertBefore(btn, ytBar.firstChild);
      video.dataset.nexoraVdl = '1';
      return;
    }
    const biliRoot = video.closest('.bpx-player-primary-area, .bilibili-player, [class*="bpx-player"]');
    const biliBar = biliRoot && biliRoot.querySelector('.bpx-player-control-bottom-right, .bilibili-player-video-control-bottom-right');
    if (biliBar) {
      const btn = makeButton(video, biliRoot);
      btn.style.cssText = 'background:none;border:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0 6px';
      biliBar.insertBefore(btn, biliBar.firstChild);
      video.dataset.nexoraVdl = '1';
      return;
    }
    const container = video.parentElement;
    if (!container) return;
    try {
      const pos = getComputedStyle(container).position;
      if (pos === 'static') container.style.position = 'relative';
    } catch { /* ignore */ }
    const btn = makeButton(video, container);
    // Sit right above the progress/control bar, at its right end.
    btn.style.cssText = 'position:absolute;right:60px;bottom:52px;width:38px;height:38px;background:transparent;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:0;filter:drop-shadow(0 1px 3px rgba(0,0,0,.65))';
    container.appendChild(btn);
    video.dataset.nexoraVdl = '1';
  }

  const scan = () => { try { document.querySelectorAll('video').forEach(attach); } catch { /* ignore */ } };
  scan();
  let pending = false;
  try {
    const mo = new MutationObserver(() => {
      if (pending) return; pending = true;
      setTimeout(() => { pending = false; scan(); }, 800);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch { /* ignore */ }
  return { scan };
}
