import { AVATAR_PX } from './constants.js';
import { cropRect } from './cropMath.js';

/** Decode a File into something drawImage accepts, plus its size. Caller must call .close() when done. */
export async function loadImage(file) {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close?.() };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('That image could not be read.')); i.src = url; });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally { URL.revokeObjectURL(url); }
}

/** Draw the cropped square of `image` onto `ctx` at `px` x `px`. */
export function drawCrop(ctx, image, { zoom, cx, cy }, px) {
  const { sx, sy, size } = cropRect(image.width, image.height, zoom, cx, cy);
  ctx.clearRect(0, 0, px, px);
  ctx.drawImage(image.source, sx, sy, size, size, 0, 0, px, px);
}

/** Crop to a 512 px square and encode (WebP when the browser can, else JPEG). Resolves { blob, filename }. */
export async function cropToBlob(image, view) {
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_PX; canvas.height = AVATAR_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser cannot edit images.');
  const toBlob = (type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));
  drawCrop(ctx, image, view, AVATAR_PX);
  let blob = await toBlob('image/webp', 0.9);
  if (blob && blob.type === 'image/webp') return { blob, filename: 'avatar.webp' };
  ctx.save(); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, AVATAR_PX, AVATAR_PX); ctx.restore(); // JPEG has no transparency
  blob = await toBlob('image/jpeg', 0.9);
  if (!blob) throw new Error('The image could not be prepared.');
  return { blob, filename: 'avatar.jpg' };
}
