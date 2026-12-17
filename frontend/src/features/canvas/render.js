import { CANVAS_RATIO, SIZE_UNITS } from './constants.js';

/** Draws one stroke. Width is size * canvasWidthPx / 1000. Points are normalized 0..1. Safe with a null ctx (jsdom). */
export function drawStroke(ctx, stroke, W, H) {
  if (!ctx || !stroke || !Array.isArray(stroke.points) || !stroke.points.length) return;
  const p = stroke.points;
  const lw = Math.max(1, (stroke.size * W) / SIZE_UNITS);
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = lw;
  ctx.strokeStyle = stroke.color; ctx.fillStyle = stroke.color;
  if (stroke.tool === 'eraser') { ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = '#000'; ctx.fillStyle = '#000'; }
  const X = (i) => p[i] * W; const Y = (i) => p[i + 1] * H;

  if (stroke.tool === 'pen' || stroke.tool === 'eraser') {
    if (p.length < 4) { ctx.beginPath(); ctx.arc(X(0), Y(0), lw / 2, 0, Math.PI * 2); ctx.fill(); } else {
      ctx.beginPath(); ctx.moveTo(X(0), Y(0));
      for (let i = 2; i < p.length - 2; i += 2) ctx.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 2)) / 2, (Y(i) + Y(i + 2)) / 2);
      ctx.lineTo(X(p.length - 2), Y(p.length - 2));
      ctx.stroke();
    }
  } else if (p.length >= 4) {
    const [x0, y0, x1, y1] = [X(0), Y(0), X(2), Y(2)];
    ctx.beginPath();
    if (stroke.tool === 'line') { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); } else if (stroke.tool === 'rect') ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    else if (stroke.tool === 'ellipse') ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Committed strokes are cached in an offscreen layer; appending strokes only draws the new ones.
 * `cache` is a mutable object owned by the caller: { layer, w, h, count, first, last }.
 */
export function paint(ctx, strokes, inflight, W, H, cache, makeLayer) {
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  if (strokes.length) {
    const reusable = cache.layer && cache.w === W && cache.h === H && strokes.length >= cache.count && cache.count > 0
      && strokes[0] === cache.first && strokes[cache.count - 1] === cache.last;
    if (!reusable) { cache.layer = makeLayer(W, H); cache.count = 0; }
    const lctx = cache.layer?.getContext?.('2d');
    if (lctx) {
      for (let i = cache.count; i < strokes.length; i++) drawStroke(lctx, strokes[i], W, H);
      cache.count = strokes.length; cache.first = strokes[0]; cache.last = strokes[strokes.length - 1]; cache.w = W; cache.h = H;
      ctx.drawImage(cache.layer, 0, 0);
    } else for (const s of strokes) drawStroke(ctx, s, W, H);
  } else { cache.layer = null; cache.count = 0; }
  for (const s of inflight) drawStroke(ctx, s, W, H);
}

/** Largest CANVAS_RATIO rectangle that fits inside w x h (letterbox). */
export function fitRatio(w, h, ratio = CANVAS_RATIO) {
  if (!(w > 0) || !(h > 0)) return { width: 0, height: 0 };
  return w / h > ratio ? { width: Math.floor(h * ratio), height: h } : { width: w, height: Math.floor(w / ratio) };
}

