// 视频倍速：A −0.1、D +0.1、S 在 1.0 与上次速度间切换（键位可在设置页改）。
// 纯倍率逻辑导出供测试；DOM 接线有守卫。

export const MIN_RATE = 0.1;
export const MAX_RATE = 4.0;

export function clampRate(rate, min = MIN_RATE, max = MAX_RATE) {
  const n = Number.isFinite(rate) ? rate : 1.0;
  return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
}

export function nextRate(current, delta) {
  return clampRate((Number(current) || 1.0) + delta);
}

/** S 键：1.0 时回上次速度；否则记住当前并回 1.0。 */
export function toggleRate(current, lastRate) {
  const cur = clampRate(current);
  const last = clampRate(lastRate || 1.0);
  if (cur === 1.0) return { rate: last, lastRate: last };
  return { rate: 1.0, lastRate: cur };
}

/** 按键 → 倍速动作（decrease / toggle / increase），不匹配返回 null。键位可配。 */
export function speedKeyAction(key, keys) {
  const k = String(key || '').toLowerCase();
  if (!k || !keys) return null;
  if (k === keys.decrease) return 'decrease';
  if (k === keys.increase) return 'increase';
  if (k === keys.toggle) return 'toggle';
  return null;
}

/**
 * 一次按键要不要交给倍速处理（纯判定，供单测）：带任何修饰键（含 Shift）、
 * 在可编辑元素里、或页面根本没有 <video> 时都不要——无视频的页面（GitHub /
 * Gmail / 游戏等）有自己的 A/S/D 快捷键，倍速不该在那儿吞键、弹 OSD、还顺手
 * 改掉其他标签正在播的全局倍率。
 */
export function shouldHandleSpeedKey(evLike, keys) {
  if (!evLike) return null;
  if (evLike.ctrlKey || evLike.metaKey || evLike.altKey || evLike.shiftKey) return null;
  if (evLike.editable || !evLike.hasVideo) return null;
  return speedKeyAction(evLike.key, keys);
}

export function isEditableTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

const state = { rate: 1.0, lastRate: 1.0, keys: { decrease: 'a', toggle: 's', increase: 'd' }, step: 0.1 };
let osdEl = null;

// 全屏时浏览器只渲染全屏元素的子树：OSD 挂在 documentElement 上会被
// 整个挡掉（实报：全屏下速度提示不显示）。挂到全屏元素里；全屏的是
// 裸 <video> 时它没有可渲染的子节点位置，退回根元素（平台限制）。
function osdHost() {
  const fs = document.fullscreenElement;
  if (fs && fs.tagName !== 'VIDEO') return fs;
  return document.documentElement;
}

function showOsd(rate) {
  if (typeof document === 'undefined') return;
  try {
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.setAttribute('data-nexora-osd', '');
      osdEl.style.cssText = 'position:fixed;top:16px;left:16px;z-index:2147483647;background:#1A1A18;color:#FFD23F;padding:6px 14px;border-radius:999px;font:600 14px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;pointer-events:none';
    }
    const host = osdHost();
    if (osdEl.parentNode !== host) host.appendChild(osdEl);
    osdEl.textContent = `${rate.toFixed(1)}×`;
    osdEl.style.display = 'block';
    clearTimeout(showOsd._t);
    showOsd._t = setTimeout(() => { if (osdEl) osdEl.style.display = 'none'; }, 1200);
  } catch { /* OSD 尽力而为 */ }
}

export function applyRate(rate) {
  state.rate = clampRate(rate);
  if (typeof document !== 'undefined') {
    document.querySelectorAll('video').forEach((v) => { try { v.playbackRate = state.rate; } catch { /* per-player */ } });
  }
  showOsd(state.rate);
  return state.rate;
}

export function initVideoSpeed(settings, onRateChange) {
  if (typeof document === 'undefined') return () => {};
  const cfg = (settings && settings.videoSpeed) || {};
  if (cfg.keys) state.keys = { ...state.keys, ...cfg.keys };
  if (cfg.step) state.step = cfg.step;
  if (cfg.lastRate) state.lastRate = cfg.lastRate;
  if (cfg.currentRate) state.rate = cfg.currentRate;

  // 倍速键与站点自己的快捷键冲突时以倍速为准（用户要求）：不少播放器把
  // A/D 或用户改键后的同一批键用作快退/快进，一次按键不能既调速又跳进度。
  // 捕获阶段先于页面处理，命中倍速键就整段吞掉事件（preventDefault +
  // stopPropagation + stopImmediatePropagation），页面不会再收到这次按键。
  const swallow = (ev) => {
    try { ev.preventDefault(); } catch { /* ignore */ }
    try { ev.stopPropagation(); } catch { /* ignore */ }
    try { ev.stopImmediatePropagation(); } catch { /* ignore */ }
  };
  const matched = (ev) => {
    // 捕获阶段 ev.target 可能是 Shadow DOM 的宿主元素，真实目标在
    // composedPath 首项——不取它，影子里的输入框打字会丢 a/s/d。
    const realTarget = (typeof ev.composedPath === 'function' && ev.composedPath()[0]) || ev.target;
    return shouldHandleSpeedKey({
      key: ev.key,
      ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey, shiftKey: ev.shiftKey,
      editable: isEditableTarget(realTarget),
      hasVideo: Boolean(document.querySelector('video')),
    }, state.keys);
  };
  const onKey = (ev) => {
    try {
      const action = matched(ev);
      if (!action) return;
      if (action === 'decrease') applyRate(nextRate(state.rate, -state.step));
      else if (action === 'increase') applyRate(nextRate(state.rate, state.step));
      else {
        const r = toggleRate(state.rate, state.lastRate);
        state.lastRate = r.lastRate; applyRate(r.rate);
      }
      swallow(ev);
      if (typeof onRateChange === 'function') {
        onRateChange({ currentRate: state.rate, lastRate: state.lastRate });
      }
    } catch (err) {
      console.warn('[Nexora] videoSpeed key handler failed', err);
    }
  };
  // 个别播放器在 keypress / keyup 上做快进快退，命中倍速键的这两个阶段也一并吞掉，
  // 只吞不调速（调速只在 keydown 发生一次）。
  const onSwallowOnly = (ev) => { try { if (matched(ev)) swallow(ev); } catch { /* ignore */ } };
  // 全屏切换时把正显示着的 OSD 迁进/迁出全屏子树，别让它留在外面被挡。
  document.addEventListener('fullscreenchange', () => {
    if (osdEl && osdEl.style.display !== 'none') {
      const host = osdHost();
      if (osdEl.parentNode !== host) host.appendChild(osdEl);
    }
  });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keypress', onSwallowOnly, true);
  document.addEventListener('keyup', onSwallowOnly, true);
  // 页面里已有的 video 立刻跟上全局倍率（静态写在 HTML 里的 video 不会触发
  // 下面的 MutationObserver，不补这一步它们要等下一次按键才变速）。
  document.querySelectorAll('video').forEach((v) => { try { v.playbackRate = state.rate; } catch { /* ignore */ } });
  // 倍速全局共享（用户定版）：倍率持久化在设置里，任一标签/框架改速都会写存储；
  // 这里监听存储变化，把别处改的倍率实时同步到本页所有 video，不必等刷新。
  // 同步路径只应用不回写，不会形成回环；本页自己改速触发的变化因数值相等自动跳过。
  let onStorage = null;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      onStorage = (changes, area) => {
        try {
          if (area !== 'local') return;
          const vs = changes.nexoraSettings && changes.nexoraSettings.newValue
            ? changes.nexoraSettings.newValue.videoSpeed : null;
          if (!vs) return;
          if (vs.keys) state.keys = { ...state.keys, ...vs.keys };
          if (typeof vs.step === 'number' && vs.step > 0) state.step = vs.step;
          if (typeof vs.lastRate === 'number') state.lastRate = clampRate(vs.lastRate);
          if (typeof vs.currentRate === 'number' && clampRate(vs.currentRate) !== state.rate) {
            applyRate(vs.currentRate);
          }
        } catch { /* ignore */ }
      };
      chrome.storage.onChanged.addListener(onStorage);
    }
  } catch { /* ignore */ }
  // 动态新增的 video 也跟上已保存倍率。回调节流：重型 SPA 里 DOM 变化成串
  // 出现，每次都全量 querySelectorAll 是无谓开销，200ms 内合并成一次。
  let moTimer = null;
  const mo = new MutationObserver(() => {
    if (moTimer) return;
    moTimer = setTimeout(() => {
      moTimer = null;
      document.querySelectorAll('video').forEach((v) => {
        if (v.playbackRate !== state.rate) { try { v.playbackRate = state.rate; } catch { /* ignore */ } }
      });
    }, 200);
  });
  try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch { /* ignore */ }
  return () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('keypress', onSwallowOnly, true);
    document.removeEventListener('keyup', onSwallowOnly, true);
    if (onStorage) { try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* ignore */ } }
    if (moTimer) { clearTimeout(moTimer); moTimer = null; }
    mo.disconnect();
  };
}
