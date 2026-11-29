// 视频帧截图：按原始分辨率（videoWidth × videoHeight）存 PNG。
// 跨域污染画布与 DRM/EME 内容必须明确失败，绝不假装成功。

export function getSnapshotSize(video) {
  const w = Number(video && video.videoWidth) || 0;
  const h = Number(video && video.videoHeight) || 0;
  if (!w || !h) throw new Error('视频还没有解码出画面（videoWidth/videoHeight 为 0），先播放一下再截。');
  return { width: w, height: h };
}

export function pickMainVideo(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  let best = null;
  let bestArea = -1;
  doc.querySelectorAll('video').forEach((v) => {
    const area = (v.videoWidth || v.clientWidth || 0) * (v.videoHeight || v.clientHeight || 0);
    if (area > bestArea) { bestArea = area; best = v; }
  });
  return best;
}

export async function captureVideoFrame(video) {
  if (!video) throw new Error('这一页没有视频元素。');
  const { width, height } = getSnapshotSize(video);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  try {
    ctx.drawImage(video, 0, 0, width, height);
  } catch (err) {
    throw new Error(`截图失败：${err && err.message ? err.message : err}`);
  }
  let blob;
  try {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch {
    // SecurityError = 画布被污染（跨域无 CORS 或受保护内容）。
    throw new Error('截图被拦下：视频是跨域或 DRM/EME 保护内容，原始帧读不出来。这是平台限制，不算截成功。');
  }
  if (!blob) throw new Error('截图失败：画布没有产出图片（内容可能受保护）。');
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

/* ---- 播放器控制条上的截图按钮 ---- */
const CAMERA_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';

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
  btn.className = 'nexora-snap-btn';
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
  // YouTube：右侧控制组。
  const ytRoot = video.closest('.html5-video-player');
  const ytBar = ytRoot && ytRoot.querySelector('.ytp-right-controls');
  if (ytBar) {
    const btn = makeSnapButton(video, ytRoot);
    btn.style.cssText = 'background:none;border:none;cursor:pointer;width:48px;height:100%;display:inline-flex;align-items:center;justify-content:center;vertical-align:top';
    ytBar.insertBefore(btn, ytBar.firstChild);
    video.dataset.nexoraSnap = '1';
    return;
  }
  // Bilibili：右下控制组。
  const biliRoot = video.closest('.bpx-player-primary-area, .bilibili-player, [class*="bpx-player"]');
  const biliBar = biliRoot && biliRoot.querySelector('.bpx-player-control-bottom-right, .bilibili-player-video-control-bottom-right');
  if (biliBar) {
    const btn = makeSnapButton(video, biliRoot);
    btn.style.cssText = 'background:none;border:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0 6px';
    biliBar.insertBefore(btn, biliBar.firstChild);
    video.dataset.nexoraSnap = '1';
    return;
  }
  // 通用播放器：浮在视频容器右下、控制条上方。
  const container = video.parentElement;
  if (!container) return;
  try {
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  } catch { /* ignore */ }
  const btn = makeSnapButton(video, container);
  btn.style.cssText = 'position:absolute;right:12px;bottom:52px;width:38px;height:38px;background:transparent;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:0;filter:drop-shadow(0 1px 3px rgba(0,0,0,.65))';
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
