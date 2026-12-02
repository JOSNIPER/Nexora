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
  if (video.readyState < 2) throw new Error('视频还没解码出画面，先播放一下再截。');
  const ctx = canvas.getContext('2d');
  try {
    ctx.drawImage(video, 0, 0, width, height);
  } catch (err) {
    throw new Error(`截图失败：${err && err.message ? err.message : err}`);
  }
  // 黑帧检测：Widevine 等 EME 内容 drawImage 不抛异常、画布也不污染，
  // 只产出一张全黑图——不采样就会把黑屏当截图交付（PRD 红线）。
  try {
    const stepX = Math.max(1, Math.floor(width / 8));
    const stepY = Math.max(1, Math.floor(height / 8));
    let allBlack = true;
    outer: for (let y = stepY >> 1; y < height; y += stepY) {
      for (let x = stepX >> 1; x < width; x += stepX) {
        const px = ctx.getImageData(x, y, 1, 1).data;
        if (px[3] !== 0 && (px[0] !== 0 || px[1] !== 0 || px[2] !== 0)) { allBlack = false; break outer; }
      }
    }
    if (allBlack) throw new Error('截图是黑屏：视频受 DRM 保护、尚未解码，或这一帧本身就是全黑——没有交付图片。');
  } catch (err) {
    if (err && /黑屏/.test(err.message || '')) throw err;
    // getImageData 抛 SecurityError = 画布污染（跨域/受保护）。
    throw new Error('截图被拦下：视频是跨域或 DRM/EME 保护内容，原始帧读不出来。这是平台限制，不算截成功。');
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
  btn._nexoraVideo = video; // 供 scan 清理：视频没了/不配了，按钮跟着撤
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

/**
 * 什么样的视频才配挂截图按钮：页面上没有正经视频时绝不出现按钮
 * （用户明确要求）。隐藏/未渲染的、动图式循环背景（muted+loop 无控制
 * 条）、小尺寸无控制条的短带视频都不算「有视频」；已知播放器主视频
 * 与带控制条的、尺寸够大的视频才算。
 */
export function isButtonWorthy(video) {
  if (!video || !video.isConnected) return false;
  try {
    const cs = getComputedStyle(video);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
  } catch { /* ignore */ }
  const w = video.clientWidth || 0;
  const h = video.clientHeight || 0;
  if (w < 2 || h < 2) return false; // 没在页面上渲染出来的视频
  // 实时流不是可截帧的视频内容：摄像头/屏幕共享/WebRTC 实时视图（如应用
  // 内的代理浏览画面）走 srcObject，永不挂按钮（muse.ai 实报）。
  try { if (video.srcObject) return false; } catch { /* ignore */ }
  // 直播/未就绪门控对所有分支生效：时长未知或无穷（直播）的视频截帧
  // 没有意义，已知播放器分支也不能绕过（此前 YouTube 容器里的直播流
  // 会被提前 return true 放行）。元数据到达后 initPlayerButtons 会靠
  // loadedmetadata 再扫一遍补上。
  const d = video.duration;
  if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) return false;
  if (video.closest('.html5-video-player, .bpx-player-primary-area, .bilibili-player, [class*="bpx-player"], .xgplayer, [class*="xgplayer"]')) return true;
  if (video.muted && video.loop && !video.controls) return false; // 动图/氛围背景
  if (video.controls) return true;
  return w >= 320 && h >= 180;
}

const biliGuardians = new WeakMap(); // video -> { observer, root }

function ensureBiliGuardian(video, root) {
  const prev = biliGuardians.get(video);
  if (prev && prev.root === root) return;
  if (prev) { try { prev.observer.disconnect(); } catch { /* ignore */ } }
  let scheduled = false;
  const check = () => {
    scheduled = false;
    if (!video.isConnected) {
      try { observer.disconnect(); } catch { /* ignore */ }
      biliGuardians.delete(video);
      return;
    }
    const r = video.closest('.bpx-player-primary-area, .bilibili-player, [class*="bpx-player"]');
    if (!r) return;
    const bar = r.querySelector('.bpx-player-control-bottom-right, .bilibili-player-video-control-bottom-right');
    if (!bar) return;
    let btn = null;
    document.querySelectorAll('.nexora-snap-btn').forEach((b) => { if (b._nexoraVideo === video) btn = b; });
    const q = r.querySelector('.bpx-player-ctrl-quality, [class*="ctrl-quality"]');
    if (!btn || !bar.contains(btn)) {
      if (btn) btn.remove();
      delete video.dataset.nexoraSnap;
      attachToPlayer(video);
      return;
    }
    if (q && q.parentElement && btn.nextElementSibling !== q) q.parentElement.insertBefore(btn, q);
  };
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(check, 30);
  });
  observer.observe(root, { childList: true, subtree: true });
  biliGuardians.set(video, { observer, root });
}

function attachToPlayer(video) {
  if (!video || video.dataset.nexoraSnap === '1') return;
  if (!isButtonWorthy(video)) return;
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
  // xgplayer（抖音等字节系播放器）：嵌进底部控制条本体，和原生按钮
  // 排在一起（用户要求——通用悬浮会落在右侧操作栏上，又丑又挡手）。
  // 控制条平时随播放器一起淡入淡出，按钮作为子元素自动跟随。
  const xgRoot = video.closest('.xgplayer, [class*="xgplayer"]');
  if (xgRoot) {
    let xgBar = xgRoot.querySelector('.xgplayer-controls, .xgplayer-control-bar');
    if (!xgBar) {
      // 类名被改版/哈希化时的兜底：根内底部、宽度接近播放器全宽、
      // 含多个子元素的那个条就是控制条。
      const rr = xgRoot.getBoundingClientRect();
      xgBar = [...xgRoot.querySelectorAll('div')].find((el) => {
        if (el.contains(video) || el.children.length < 3) return false;
        const r = el.getBoundingClientRect();
        return r.width > rr.width * 0.7 && Math.abs(r.bottom - rr.bottom) < 24 && r.height < 90;
      }) || null;
    }
    if (xgBar) {
      const btn = makeSnapButton(video, xgRoot);
      // 放右侧（用户指定）：以全屏按钮为锚——它必在控制条最右。
      // 抖音的条是子元素各自定位的布局，把按钮随便塞进条里会落在
      // 左上角和播放键重叠（实报截图）。两种布局分别处理：
      const fsBtn = xgBar.querySelector('.xgplayer-fullscreen, [class*="fullscreen"], [data-e2e*="fullscreen"]');
      let placed = false;
      if (fsBtn && fsBtn.parentElement) {
        let fsPos = 'static';
        try { fsPos = getComputedStyle(fsBtn).position; } catch { /* ignore */ }
        if (fsPos === 'absolute' || fsPos === 'fixed') {
          // 全屏是绝对定位：按钮挂进控制条本体、坐标按条的矩形算，
          // 贴着全屏的左边放、尺寸跟它走。作为条的子元素，条在全屏
          // 里自动淡出/隐藏时按钮严格同步，不会独自留着或先消失。
          // 条本身没定位时才退回最近的已定位祖先作坐标系。
          let frame = xgBar;
          let framePos = 'static';
          try { framePos = getComputedStyle(frame).position; } catch { /* ignore */ }
          if (framePos === 'static') {
            frame = fsBtn.parentElement;
            while (frame && frame !== xgRoot) {
              let p = 'static';
              try { p = getComputedStyle(frame).position; } catch { /* ignore */ }
              if (p !== 'static') break;
              frame = frame.parentElement;
            }
            frame = frame || xgBar;
          }
          const fr = frame.getBoundingClientRect();
          const sr = fsBtn.getBoundingClientRect();
          const w = Math.round(sr.width) || 40;
          const h = Math.round(sr.height) || 40;
          btn.style.cssText = `position:absolute;right:${Math.max(0, Math.round(fr.right - sr.left + 6))}px;top:${Math.max(0, Math.round(sr.top - fr.top))}px;width:${w}px;height:${h}px;background:none;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;z-index:30`;
          frame.appendChild(btn);
          placed = true;
        } else {
          // 流式布局：作为全屏的左邻兄弟插入，天然在右侧不重叠。
          btn.style.cssText = 'background:none;border:none;cursor:pointer;width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center;padding:0';
          fsBtn.parentElement.insertBefore(btn, fsBtn);
          placed = true;
        }
      }
      if (!placed) {
        btn.style.cssText = 'background:none;border:none;cursor:pointer;width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center;padding:0';
        xgBar.appendChild(btn);
      }
      video.dataset.nexoraSnap = '1';
      return;
    }
  }
  // Bilibili：右下控制组。
  const biliRoot = video.closest('.bpx-player-primary-area, .bilibili-player, [class*="bpx-player"]');
  const biliBar = biliRoot && biliRoot.querySelector('.bpx-player-control-bottom-right, .bilibili-player-video-control-bottom-right');
  if (biliBar) {
    const btn = makeSnapButton(video, biliRoot);
    btn.style.cssText = 'background:none;border:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0 6px';
    // 用户指定：放在清晰度（画质）控件前面。B 站右侧组里清晰度不是
    // 第一个元素，插组首到不了它前面——直接锚到清晰度元素本身。
    const quality = biliRoot.querySelector('.bpx-player-ctrl-quality, [class*="ctrl-quality"]');
    if (quality && quality.parentElement) quality.parentElement.insertBefore(btn, quality);
    else biliBar.insertBefore(btn, biliBar.firstChild);
    btn.classList.add('bpx-player-ctrl-btn'); // 与原生控件同类，融进条里
    ensureBiliGuardian(video, biliRoot);
    video.dataset.nexoraSnap = '1';
    return;
  }
  // 通用播放器：浮在视频容器右下、控制条上方。绝不改页面元素的
  // position（把 static 父容器改成 relative 会让页面里绝对定位的浮层
  // 换包含块、整体错位）：父容器已定位才用 absolute 挂进去；否则按钮
  // 自己 fixed 并跟随视频矩形，滚动/缩放时对齐。
  const container = video.parentElement;
  if (!container) return;
  let positioned = false;
  try { positioned = getComputedStyle(container).position !== 'static'; } catch { /* ignore */ }
  const btn = makeSnapButton(video, container);
  if (positioned) {
    btn.style.cssText = 'position:absolute;right:12px;bottom:52px;width:38px;height:38px;background:transparent;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:0;filter:drop-shadow(0 1px 3px rgba(0,0,0,.65))';
    container.appendChild(btn);
  } else {
    btn.style.cssText = 'position:fixed;width:38px;height:38px;background:transparent;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:0;filter:drop-shadow(0 1px 3px rgba(0,0,0,.65))';
    const place = () => {
      if (!btn.isConnected || !video.isConnected) { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); return; }
      const r = video.getBoundingClientRect();
      btn.style.left = `${Math.round(r.right - 50)}px`;
      btn.style.top = `${Math.round(r.bottom - 90)}px`;
    };
    document.body.appendChild(btn);
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
  }
  video.dataset.nexoraSnap = '1';
}

export function initPlayerButtons() {
  if (typeof document === 'undefined') return { scan: () => {} };
  const scan = () => {
    try {
      // 先清理：视频被移除、隐藏或变成氛围背景后，按钮不许留下来。
      document.querySelectorAll('.nexora-snap-btn').forEach((btn) => {
        const v = btn._nexoraVideo;
        if (!v || !v.isConnected || !isButtonWorthy(v)) {
          btn.remove();
          if (v && v.dataset) delete v.dataset.nexoraSnap;
          if (v && biliGuardians.has(v)) {
            try { biliGuardians.get(v).observer.disconnect(); } catch { /* ignore */ }
            biliGuardians.delete(v);
          }
        }
      });
      // 自愈：标记还在、按钮却不在了（播放器重建控制条时被连带
      // 销毁），清掉标记让下面重新挂——否则按钮永久消失。
      const liveBtns = document.querySelectorAll('.nexora-snap-btn');
      document.querySelectorAll('video').forEach((v) => {
        if (v.dataset.nexoraSnap === '1') {
          let alive = false;
          liveBtns.forEach((b) => { if (b._nexoraVideo === v) alive = true; });
          if (!alive) delete v.dataset.nexoraSnap;
        }
      });
      // B 站位置强制：按钮不在清晰度正前方就挪回去（播放器重排
      // 控制条后外来按钮会被挤位，见上）。
      liveBtns.forEach((btn) => {
        const v = btn._nexoraVideo;
        if (!v || !v.isConnected) return;
        const root = v.closest('.bpx-player-primary-area, .bilibili-player, [class*="bpx-player"]');
        if (!root) return;
        const q = root.querySelector('.bpx-player-ctrl-quality, [class*="ctrl-quality"]');
        if (q && q.parentElement && btn.nextElementSibling !== q) q.parentElement.insertBefore(btn, q);
      });
      document.querySelectorAll('video').forEach(attachToPlayer);
    } catch { /* ignore */ }
  };
  scan();
  let pending = false;
  const scheduleScan = () => {
    if (pending) return; pending = true;
    setTimeout(() => { pending = false; scan(); }, 800);
  };
  try {
    const mo = new MutationObserver(scheduleScan);
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch { /* ignore */ }
  // 元数据到达不产生 DOM 变更，但 duration 这时才可知：补一遍扫描，
  // 免得按钮要等页面别处有动静才出现。
  try { document.addEventListener('loadedmetadata', scheduleScan, true); } catch { /* ignore */ }
  return { scan };
}
