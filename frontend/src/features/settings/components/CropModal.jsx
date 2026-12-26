import { useEffect, useRef, useState } from 'react';
import { Button } from '../../../components/ui/Button.jsx';
import { Modal } from '../../../components/ui/Modal.jsx';
import { loadImage, drawCrop, cropToBlob } from '../../profile/cropImage.js';
import { cropRect } from '../../profile/cropMath.js';

const PREVIEW = 256;
const STEP = 0.05;

/**
 * Crop a chosen image to a square. Drag the picture (or use the arrow keys) to position it, slider to zoom.
 * The 512 px result is made on Save: onSave({ blob, filename }) must return a promise; its error text is shown here.
 */
/** Mounts fresh for every chosen file, so all state starts clean. */
export function CropModal({ file, onClose, onSave }) {
  return file ? <CropDialog key={`${file.name}-${file.size}-${file.lastModified}`} file={file} onClose={onClose} onSave={onSave} /> : null;
}

function CropDialog({ file, onClose, onSave }) {
  const canvasRef = useRef(null);
  const [image, setImage] = useState(null);
  const [view, setView] = useState({ zoom: 1, cx: 0.5, cy: 0.5 });
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const drag = useRef(null);

  useEffect(() => {
    let live = true; let loaded = null;
    loadImage(file).then((img) => { if (live) { loaded = img; setImage(img); } else img.close(); }, (e) => live && setLoadError(e?.message || 'That image could not be read.'));
    return () => { live = false; loaded?.close(); };
  }, [file]);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext?.('2d');
    if (ctx && image) drawCrop(ctx, image, view, PREVIEW);
  }, [image, view]);

  const move = (dx, dy) => setView((v) => {
    if (!image) return v;
    const { size } = cropRect(image.width, image.height, v.zoom, v.cx, v.cy);
    return { ...v, cx: Math.min(1, Math.max(0, v.cx + dx * (size / image.width))), cy: Math.min(1, Math.max(0, v.cy + dy * (size / image.height))) };
  });
  const onPointerDown = (e) => { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    const dx = (drag.current.x - e.clientX) / PREVIEW; const dy = (drag.current.y - e.clientY) / PREVIEW;
    drag.current = { x: e.clientX, y: e.clientY };
    move(dx, dy);
  };
  const onKeyDown = (e) => {
    const d = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key];
    if (d) { e.preventDefault(); move(d[0], d[1]); }
  };

  const save = async () => {
    setSaving(true); setSaveError('');
    try { await onSave(await cropToBlob(image, view)); } catch (e) { setSaveError(e?.message || 'Could not save the photo. Try again.'); setSaving(false); }
  };

  return (
    <Modal
      open onClose={() => !saving && onClose()} title="Crop your photo"
      footer={(<><Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={!image}>Save photo</Button></>)}
    >
      <div className="flex flex-col items-center gap-4">
        {loadError ? <p role="alert" className="text-sm text-danger">{loadError}</p> : (
          <>
            <canvas
              ref={canvasRef} width={PREVIEW} height={PREVIEW} tabIndex={0} role="img"
              aria-label="Photo preview. Drag, or use the arrow keys, to move the picture."
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onKeyDown={onKeyDown}
              style={{ touchAction: 'none', width: PREVIEW, height: PREVIEW, maxWidth: '100%' }}
              className="cursor-grab rounded-full border border-line bg-s2 focus-visible:outline-2 focus-visible:outline-offset-2"
            />
            <label className="flex w-full max-w-[256px] flex-col gap-1.5 text-[13px] font-medium text-ink">
              Zoom
              <input type="range" min={1} max={3} step={STEP} value={view.zoom} aria-label="Zoom" disabled={!image} onChange={(e) => setView((v) => ({ ...v, zoom: Number(e.target.value) }))} className="w-full accent-[var(--accent)]" />
            </label>
          </>
        )}
        <p className="text-center text-[13px] text-ink-muted">Saved as a 512 px square. It shows as a circle everywhere.</p>
        {saveError && <p role="alert" className="text-center text-sm text-danger">{saveError}</p>}
      </div>
    </Modal>
  );
}
