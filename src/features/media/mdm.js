// Mister Download Manager (MDM) integration — v0.1.17.
//
// Nexora no longer downloads video itself. The in-player button hands
// the PAGE URL to MDM through its documented remote-control HTTPS API
// (the same api/add its own extension uses for a remote MDM), and MDM
// does the video extraction with its built-in yt-dlp support, at the
// best quality with audio. No MDM code is used here (it is GPL-3.0);
// this module only speaks its public HTTP API.
//
// Setup (one time, in Nexora's options): enable Remote Control in MDM,
// open its remote page once in this browser and accept the certificate,
// then enter the pairing code MDM shows — POST /api/pair returns a
// token that is stored locally and sent as a Bearer token afterwards.

export const DEFAULT_MDM_BASE = 'https://127.0.0.1:8463';

/** Normalize a user-entered remote-control base URL (pure, tested). */
export function normalizeMdmBase(base) {
  let s = String(base || '').trim().replace(/\/+$/, '');
  if (!s) return DEFAULT_MDM_BASE;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s;
}

/** Body for POST /api/pair (pure, tested). */
export function buildPairBody(code, name) {
  return { code: String(code || '').replace(/\D/g, ''), name: String(name || 'Nexora').slice(0, 60) };
}

/** Body for POST /api/add: the page URL, started immediately (pure, tested). */
export function buildAddBody(url) {
  return { url: String(url || ''), start: true };
}

/**
 * Map a failed MDM call to a user-readable reason (pure, tested).
 * status 0 = the request never completed (MDM closed, remote control
 * off, or the browser has not accepted MDM's certificate yet).
 */
export function mdmErrorZh(status, body) {
  if (!status) return '连不上 Mister Download Manager：确认它正在运行且开启了「远程控制」，并先在浏览器里打开一次它的远程页、接受证书警告';
  if (status === 401) return '和 Mister Download Manager 的配对失效了，去 Nexora 设置里重新配对';
  const code = body && (body.error || body.why);
  if (code) return `Mister Download Manager 拒绝了这次下载（${code}）`;
  return `Mister Download Manager 返回了 HTTP ${status}`;
}
