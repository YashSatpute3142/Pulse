import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { collaborators } from './model.js';
import { fitRatio, paint } from './render.js';
import { avatarTone } from '../../utils/initials.js';

const makeLayer = (W, H) => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };

/**
 * Drawing surface. One finger (or mouse/pen) draws; two fingers pan and zoom. All geometry is normalized 0..1.
 * props: { controller, snapshot, tool, color, size, disabled, nameOf(userId) }
 */
export function CanvasBoard({ controller, snapshot, tool, color, size, disabled, nameOf }) {
  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  const cacheRef = useRef({});
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return undefined;
    const measure = () => setBox(fitRatio(el.clientWidth, el.clientHeight));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { state } = snapshot;
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !box.width) return;
    const W = Math.round(box.width * dpr); const H = Math.round(box.height * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    paint(cv.getContext('2d'), state.strokes, Object.values(state.inflight), W, H, cacheRef.current, makeLayer);
  }, [state, box, dpr]);

  const toNorm = useCallback((e) => {
    const r = canvasRef.current.getBoundingClientRect(); // includes the pan/zoom transform
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }, []);

  const finishDraw = () => controller.end();

  const onPointerDown = (e) => {
    if (!box.width) return;
    pointers.current.set(e.pointerId, e);
    if (e.pointerType === 'touch' && pointers.current.size >= 2) { // second finger: stop drawing, start pan/zoom
      finishDraw();
      const [a, b] = [...pointers.current.values()];
      gesture.current = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, mx: (a.clientX + b.clientX) / 2, my: (a.clientY + b.clientY) / 2, view };
      return;
    }
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const [x, y] = toNorm(e);
    controller.begin({ tool, color, size }, x, y);
  };
  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, e);
    if (gesture.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const g = gesture.current;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      const scale = Math.min(4, Math.max(1, g.view.scale * (d / g.d)));
      setView({ scale, x: g.view.x + ((a.clientX + b.clientX) / 2 - g.mx), y: g.view.y + ((a.clientY + b.clientY) / 2 - g.my) });
      return;
    }
    const evs = e.getCoalescedEvents?.() || [];
    for (const ev of (evs.length ? evs : [e])) { const [x, y] = toNorm(ev); controller.extend(x, y); }
  };
  const onPointerUp = (e) => {
    const was = pointers.current.has(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) gesture.current = null;
    if (was && !gesture.current && pointers.current.size === 0) finishDraw();
  };

  const dots = collaborators(state);
  const zoomed = view.scale !== 1 || view.x !== 0 || view.y !== 0;
  return (
    <div ref={hostRef} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden">
      <div className="relative" style={{ width: box.width, height: box.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transformOrigin: 'center' }}>
        <canvas
          ref={canvasRef}
          data-testid="canvas-surface"
          aria-label="Shared canvas"
          role="img"
          className="block rounded-md border border-line bg-s2"
          style={{ width: box.width, height: box.height, touchAction: 'none', cursor: disabled ? 'not-allowed' : 'crosshair' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        {dots.map((d) => (
          <span key={d.strokeId} data-testid="canvas-collaborator" className="pointer-events-none absolute" style={{ left: `${d.x * 100}%`, top: `${d.y * 100}%` }}>
            <span className="absolute -left-1.5 -top-1.5 size-3 rounded-full border border-ink" style={{ background: `var(--av-${avatarTone(String(d.userId || ''))})` }} />
            <span className="absolute left-2 top-2 max-w-[120px] truncate rounded bg-s3 px-1.5 py-0.5 text-[11px] text-ink">{nameOf?.(d.userId) || 'Someone'}</span>
          </span>
        ))}
      </div>
      {zoomed && <button type="button" onClick={() => setView({ scale: 1, x: 0, y: 0 })} className="absolute right-2 top-2 rounded-md border border-control bg-s2 px-2 py-1 text-xs text-ink">Reset view</button>}
    </div>
  );
}
