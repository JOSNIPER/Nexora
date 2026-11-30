// 媒体控制：面板远程操作页面里的 <video>（猫抓「媒体控制」的形态，
// 自行实现）。选视频、播放/暂停、进度、倍速、音量、静音、循环、
// 画中画、全屏、截图。画中画/全屏受浏览器用户手势策略限制，从面板
// 触发可能被拒，届时把错误原样回给面板提示。

import { snapshotAndDownload } from './snapshot.js';

function videosOf(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  return [...doc.querySelectorAll('video')].filter((v) => v.isConnected !== false);
}

export function listVideos(doc) {
  return videosOf(doc).map((v, i) => ({
    i,
    src: (v.currentSrc || v.src || '').slice(0, 120),
    duration: Number.isFinite(v.duration) ? v.duration : 0,
    currentTime: v.currentTime || 0,
    paused: Boolean(v.paused),
    rate: v.playbackRate || 1,
    volume: v.volume,
    muted: Boolean(v.muted),
    loop: Boolean(v.loop),
    vw: v.videoWidth || 0,
    vh: v.videoHeight || 0,
  }));
}

export async function applyVideoCommand(doc, payload) {
  const list = videosOf(doc);
  const v = list[payload && payload.i] || list[0];
  if (!v) throw new Error('这一页没有视频元素');
  const cmd = payload && payload.cmd;
  const value = payload && payload.value;
  switch (cmd) {
    case 'play': await v.play(); break;
    case 'pause': v.pause(); break;
    case 'toggle': if (v.paused) await v.play(); else v.pause(); break;
    case 'seek': v.currentTime = Math.max(0, Math.min(Number(value) || 0, Number.isFinite(v.duration) ? v.duration : Number(value) || 0)); break;
    case 'rate': v.playbackRate = Math.max(0.1, Math.min(4, Number(value) || 1)); break;
    case 'volume': v.volume = Math.max(0, Math.min(1, Number(value))); if (v.volume > 0) v.muted = false; break;
    case 'mute': v.muted = !v.muted; break;
    case 'loop': v.loop = !v.loop; break;
    case 'pip': {
      if (doc.pictureInPictureElement) await doc.exitPictureInPicture();
      else if (v.requestPictureInPicture) await v.requestPictureInPicture();
      else throw new Error('这个视频不支持画中画');
      break;
    }
    case 'fullscreen': {
      if (doc.fullscreenElement) await doc.exitFullscreen();
      else if (v.requestFullscreen) await v.requestFullscreen();
      else throw new Error('这个视频不支持全屏');
      break;
    }
    case 'snap': await snapshotAndDownload(v); break;
    default: throw new Error('Unknown media command: ' + cmd);
  }
  return listVideos(doc).find((x) => x.i === (payload && payload.i)) || listVideos(doc)[0] || null;
}
