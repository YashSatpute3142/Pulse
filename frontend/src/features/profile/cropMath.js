/**
 * Square crop geometry. `zoom` >= 1 (1 = the largest square that fits), (cx, cy) = centre of the crop as a
 * fraction 0..1 of the image. Returns the source square { sx, sy, size } in image pixels, kept inside the image.
 */
export function cropRect(imgW, imgH, zoom = 1, cx = 0.5, cy = 0.5) {
  const base = Math.min(imgW, imgH);
  const size = base / Math.max(1, zoom);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sx = clamp(cx * imgW - size / 2, 0, imgW - size);
  const sy = clamp(cy * imgH - size / 2, 0, imgH - size);
  return { sx, sy, size };
}
