// Video playback speed control.
// Pure rate logic is exported for Node tests; DOM wiring is guarded.
// Decision (see TECHNICAL_PLAN 5.5): A = -0.1, D = +0.1, S = toggle 1.0 <-> last rate.

export const MIN_RATE = 0.1;
export const MAX_RATE = 4.0;

export function clampRate(rate, min = MIN_RATE, max = MAX_RATE) {
  const n = Number.isFinite(rate) ? rate : 1.0;
  return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
}

export function nextRate(current, delta) {
  return clampRate((Number(current) || 1.0) + delta);
}

/** S key: at 1.0 -> go to lastRate; otherwise remember current and go to 1.0. */
export function toggleRate(current, lastRate) {
  const cur = clampRate(current);
  const last = clampRate(lastRate || 1.0);
  if (cur === 1.0) return { rate: last === 1.0 ? 1.0 : last, lastRate: last };
  return { rate: 1.0, lastRate: cur };
}

export function isEditableTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

/** Pure version for tests: descriptor = { tagName, isContentEditable } */
export function shouldIgnoreKeyEvent(descriptor) {
  return isEditableTarget(descriptor);
}

let state = { rate: 1.0, lastRate: 1.0, keys: { decrease: 'a', toggle: 's', increase: 'd' }, step: 0.1 };
let osdEl = null;

function showOsd(rate) {
  if (typeof document === 'undefined') return;
  try {
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.setAttribute('data-nexora-osd', '');
      osdEl.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;background:#1A1A18;color:#FFD23F;padding:6px 14px;border-radius:999px;font:600 14px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;pointer-events:none';
      document.documentElement.appendChild(osdEl);
    }
    osdEl.textContent = `${rate.toFixed(1)}×`;
    osdEl.style.display = 'block';
    clearTimeout(showOsd._t);
    showOsd._t = setTimeout(() => { if (osdEl) osdEl.style.display = 'none'; }, 1200);
  } catch { /* OSD is best-effort */ }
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

  const onKey = (ev) => {
    try {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isEditableTarget(ev.target)) return;
      const key = String(ev.key || '').toLowerCase();
      let changed = false;
      if (key === state.keys.decrease) { applyRate(nextRate(state.rate, -state.step)); changed = true; }
      else if (key === state.keys.increase) { applyRate(nextRate(state.rate, state.step)); changed = true; }
      else if (key === state.keys.toggle) {
        const r = toggleRate(state.rate, state.lastRate);
        state.lastRate = r.lastRate; applyRate(r.rate); changed = true;
      }
      if (changed && typeof onRateChange === 'function') {
        onRateChange({ currentRate: state.rate, lastRate: state.lastRate });
      }
    } catch (err) {
      console.warn('[Nexora] videoSpeed key handler failed', err);
    }
  };
  document.addEventListener('keydown', onKey, true);
  // Apply persisted rate to dynamically added videos.
  const mo = new MutationObserver(() => {
    document.querySelectorAll('video').forEach((v) => {
      if (v.playbackRate !== state.rate) { try { v.playbackRate = state.rate; } catch { /* ignore */ } }
    });
  });
  try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch { /* ignore */ }
  return () => { document.removeEventListener('keydown', onKey, true); mo.disconnect(); };
}
