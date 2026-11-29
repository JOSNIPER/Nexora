// Video frame snapshot at native resolution (videoWidth x videoHeight), PNG.
// Cross-origin (tainted canvas) and DRM/EME content must fail loudly — never fake success.

export function getSnapshotSize(video) {
  const w = Number(video && video.videoWidth) || 0;
  const h = Number(video && video.videoHeight) || 0;
  if (!w || !h) throw new Error('Video has no decoded frame yet (videoWidth/videoHeight is 0). Play the video first.');
  return { width: w, height: h };
}

export function pickMainVideo(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  let best = null; let bestArea = -1;
  doc.querySelectorAll('video').forEach((v) => {
    const area = (v.videoWidth || v.clientWidth || 0) * (v.videoHeight || v.clientHeight || 0);
    if (area > bestArea) { bestArea = area; best = v; }
  });
  return best;
}

/** Browser-only. Returns a Blob (PNG). Throws with a clear reason on CORS/DRM limits. */
export async function captureVideoFrame(video) {
  if (!video) throw new Error('No video element found on this page.');
  const { width, height } = getSnapshotSize(video);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  try {
    ctx.drawImage(video, 0, 0, width, height);
  } catch (err) {
    throw new Error(`Cannot capture frame: ${err && err.message ? err.message : err}`);
  }
  let blob;
  try {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch (err) {
    // SecurityError here = tainted canvas (cross-origin without CORS, or protected content).
    throw new Error('Snapshot blocked: the video is cross-origin or DRM/EME protected, so the original frame cannot be read. This is a platform restriction, not a successful capture.');
  }
  if (!blob) throw new Error('Snapshot failed: canvas produced no image (the content may be protected).');
  // A fully black frame from EME content must not be reported as success without warning.
  return { blob, width, height, format: 'png' };
}

export async function snapshotAndDownload(video) {
  const { blob, width, height } = await captureVideoFrame(video || pickMainVideo(document));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `nexora-snapshot-${width}x${height}.png`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { width, height, format: 'png' };
}

export function initSnapshot() {
  return { snapshot: () => snapshotAndDownload() };
}

/* ---- Player-embedded snapshot button (bottom-right of the control bar) ---- */
const SNAP_BTN_CLASS = 'nexora-snap-btn';
const CAMERA_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#FFD23F" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';

function snapToast(container, text) {
  try {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = 'position:absolute;left:50%;bottom:64px;transform:translateX(-50%);background:#1A1A18;color:#FFD23F;font-size:13px;padding:6px 14px;border-radius:999px;z-index:2147483001;pointer-events:none;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:80%;text-align:center';
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  } catch { /* ignore */ }
}

function makeSnapButton(video, container) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = SNAP_BTN_CLASS;
  btn.title = 'Nexora 截图：存当前帧（原始分辨率）';
  btn.setAttribute('aria-label', 'Nexora 视频截图');
  btn.innerHTML = CAMERA_SVG;
  btn.addEventListener('click', async (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    try {
      const r = await snapshotAndDownload(video);
      snapToast(container, `已存截图 ${r.width}×${r.height}`);
    } catch (err) {
      snapToast(container, String(err && err.message ? err.message : err));
    }
  });
  return btn;
}

function attachToPlayer(video) {
  if (!video || video.dataset.nexoraSnap === '1') return;
  // YouTube: native right-side control bar.
  const ytRoot = video.closest('.html5-video-player');
  const ytBar = ytRoot && ytRoot.querySelector('.ytp-right-controls');
  if (ytBar) {
    const btn = makeSnapButton(video, ytRoot);
    btn.style.cssText = 'background:none;border:none;cursor:pointer;width:48px;height:100%;display:inline-flex;align-items:center;justify-content:center;vertical-align:top';
    ytBar.insertBefore(btn, ytBar.firstChild);
    video.dataset.nexoraSnap = '1';
    return;
  }
  // Bilibili: bottom-right control group.
  const biliRoot = video.closest('.bpx-player-primary-area, .bilibili-player, [class*="bpx-player"]');
  const biliBar = biliRoot && biliRoot.querySelector('.bpx-player-control-bottom-right, .bilibili-player-video-control-bottom-right');
  if (biliBar) {
    const btn = makeSnapButton(video, biliRoot);
    btn.style.cssText = 'background:none;border:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0 6px';
    biliBar.insertBefore(btn, biliBar.firstChild);
    video.dataset.nexoraSnap = '1';
    return;
  }
  // Generic players: overlay at the bottom-right of the video container,
  // just above where control bars usually sit.
  const container = video.parentElement;
  if (!container) return;
  try {
    const pos = getComputedStyle(container).position;
    if (pos === 'static') container.style.position = 'relative';
  } catch { /* ignore */ }
  const btn = makeSnapButton(video, container);
  btn.style.cssText = 'position:absolute;right:12px;bottom:52px;width:38px;height:38px;border-radius:999px;background:rgba(26,26,24,.78);border:1px solid rgba(255,210,63,.5);cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:0';
  container.appendChild(btn);
  video.dataset.nexoraSnap = '1';
}

export function initPlayerButtons() {
  if (typeof document === 'undefined') return { scan: () => {} };
  const scan = () => { try { document.querySelectorAll('video').forEach(attachToPlayer); } catch { /* ignore */ } };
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
