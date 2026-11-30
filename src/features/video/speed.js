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

export function isEditableTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

const state = { rate: 1.0, lastRate: 1.0, keys: { decrease: 'a', toggle: 's', increase: 'd' }, step: 0.1 };
let osdEl = null;

function showOsd(rate) {
  if (typeof document === 'undefined') return;
  try {
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.setAttribute('data-nexora-osd', '');
      osdEl.style.cssText = 'position:fixed;top:16px;left:16px;z-index:2147483647;background:#1A1A18;color:#FFD23F;padding:6px 14px;border-radius:999px;font:600 14px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;pointer-events:none';
      document.documentElement.appendChild(osdEl);
    }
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
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
    if (isEditableTarget(ev.target)) return null;
    return speedKeyAction(ev.key, state.keys);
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
          if (typeof vs.lastRate === 'number') state.lastRate = clampRate(vs.lastRate);
          if (typeof vs.currentRate === 'number' && clampRate(vs.currentRate) !== state.rate) {
            applyRate(vs.currentRate);
          }
        } catch { /* ignore */ }
      };
      chrome.storage.onChanged.addListener(onStorage);
    }
  } catch { /* ignore */ }
  // 动态新增的 video 也跟上已保存倍率。
  const mo = new MutationObserver(() => {
    document.querySelectorAll('video').forEach((v) => {
      if (v.playbackRate !== state.rate) { try { v.playbackRate = state.rate; } catch { /* ignore */ } }
    });
  });
  try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch { /* ignore */ }
  return () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('keypress', onSwallowOnly, true);
    document.removeEventListener('keyup', onSwallowOnly, true);
    if (onStorage) { try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* ignore */ } }
    mo.disconnect();
  };
}
