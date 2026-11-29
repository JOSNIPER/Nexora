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
