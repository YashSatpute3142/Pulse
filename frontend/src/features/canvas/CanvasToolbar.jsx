import { Circle, Eraser, Minus, Pencil, Square, Trash2 } from 'lucide-react';
import { INKS, MAX_SIZE, MIN_SIZE, TOOLS, TOOL_LABELS } from './constants.js';
import { cx } from '../../utils/cx.js';
import { IconButton } from '../../components/ui/IconButton.jsx';
import { Button } from '../../components/ui/Button.jsx';

const ICONS = { pen: Pencil, eraser: Eraser, line: Minus, rect: Square, ellipse: Circle };

/** Bottom-centre on mobile, top-left on desktop (placement is done by the parent). */
export function CanvasToolbar({ tool, onTool, color, onColor, size, onSize, disabled, showClear, onClear }) {
  return (
    <div role="toolbar" aria-label="Canvas tools" className="flex w-fit max-w-full flex-wrap items-center justify-center gap-x-3 max-md:mx-auto gap-y-2 rounded-lg border border-line bg-s2 p-2">
      <div className="flex items-center gap-1" role="group" aria-label="Tool">
        {TOOLS.map((t) => {
          const Icon = ICONS[t];
          const on = tool === t;
          return (
            <IconButton key={t} label={TOOL_LABELS[t]} pressed={on} disabled={disabled} onClick={() => onTool(t)}
              className={cx('relative', on && 'bg-s3 text-ink shadow-[inset_0_-2px_0_var(--accent)]')}>
              <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          );
        })}
      </div>
      <div className="flex items-center gap-1.5" role="group" aria-label="Ink">
        {INKS.map((ink) => (
          <button key={ink.hex} type="button" aria-label={ink.name} aria-pressed={color === ink.hex} disabled={disabled || tool === 'eraser'} onClick={() => onColor(ink.hex)}
            className="hit-coarse grid size-6 place-items-center rounded-full disabled:opacity-40">
            <span className={cx('block size-6 rounded-full', color === ink.hex && tool !== 'eraser' && 'ring-2 ring-control ring-offset-2 ring-offset-s2')} style={{ background: ink.hex }} />
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-xs text-ink-muted">
        Size
        <input type="range" min={MIN_SIZE} max={MAX_SIZE} step={1} value={size} disabled={disabled} aria-label="Brush size" onChange={(e) => onSize(Number(e.target.value))} className="w-24 accent-[var(--accent)]" />
        <span className="w-5 font-mono text-ink">{size}</span>
      </label>
      {showClear && <Button variant="secondary" size="sm" disabled={disabled} onClick={onClear}><Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />Clear</Button>}
    </div>
  );
}
