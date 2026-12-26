import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { useSocket } from '../../socket/useSocket.js';
import { useToast } from '../../components/ui/Toast.jsx';
import { IconButton } from '../../components/ui/IconButton.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Skeleton } from '../../components/ui/Skeleton.jsx';
import { uuid } from '../../utils/uuid.js';
import { DEFAULT_INK, DEFAULT_SIZE } from './constants.js';
import { createCanvasController } from './CanvasController.js';
import { CanvasBoard } from './CanvasBoard.jsx';
import { CanvasToolbar } from './CanvasToolbar.jsx';
import { canClear, canDraw } from './permissions.js';

/**
 * Full-pane canvas overlay opened from a header icon. Esc leaves it.
 * props: { open, onClose, title, ownerType: 'conversation'|'room', ownerId, meId, conversation?, room?, nameOf(userId) }
 */
export function CanvasPanel({ open, onClose, title, ownerType, ownerId, meId, conversation, room, nameOf }) {
  if (!open) return null;
  return <Live onClose={onClose} title={title} ownerType={ownerType} ownerId={ownerId} meId={meId} conversation={conversation} room={room} nameOf={nameOf} />;
}

function Live({ onClose, title, ownerType, ownerId, meId, conversation, room, nameOf }) {
  const { status, send, subscribe } = useSocket();
  const toast = useToast();
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(DEFAULT_INK);
  const [size, setSize] = useState(DEFAULT_SIZE);
  const [confirm, setConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);

  const controller = useMemo(() => createCanvasController({
    ownerType, ownerId, meId, send, subscribe, uuid, onError: (m) => toast.error(m),
  }), [ownerType, ownerId, meId, send, subscribe, toast]);

  useEffect(() => { controller.start(); return () => controller.stop(); }, [controller]);
  useEffect(() => { controller.setConnected(status === 'open'); }, [controller, status]);

  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const drawable = canDraw({ ownerType, room });
  const ready = snapshot.phase === 'ready' && drawable;
  const showClear = canClear({ ownerType, conversation, room, meId });

  const doClear = async () => {
    setClearing(true);
    try { await controller.clear(); setConfirm(false); } catch (e) { toast.error(e?.message || 'Could not clear the canvas'); } finally { setClearing(false); }
  };

  let note = null;
  if (status !== 'open' || snapshot.phase === 'offline') note = 'Reconnecting… drawing is paused.';
  else if (snapshot.phase === 'error') note = snapshot.error;
  else if (!drawable) note = 'This room is closed. You can look, but not draw.';

  return (
    <section role="region" aria-label={`${title} canvas`} className="fixed inset-0 z-30 flex flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{title} · Canvas</h2>
        <IconButton label="Close canvas" onClick={onClose}><X size={18} strokeWidth={1.5} aria-hidden="true" /></IconButton>
      </header>
      {note && <p role="status" className="border-b border-line bg-s2 px-4 py-2 text-sm text-ink-muted">{note}</p>}
      {/* The toolbar has its own row (top-left on desktop, bottom on mobile) so it never covers the drawing surface. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {snapshot.phase === 'joining' && <div className="absolute inset-0 z-10 grid place-items-center bg-canvas"><Skeleton className="h-40 w-64" /></div>}
        <div className="order-2 shrink-0 p-2 md:order-1 md:px-4 md:pb-0 md:pt-3">
          <CanvasToolbar tool={tool} onTool={setTool} color={color} onColor={setColor} size={size} onSize={setSize} disabled={!ready} showClear={showClear && drawable} onClear={() => setConfirm(true)} />
        </div>
        <div className="order-1 flex min-h-0 flex-1 flex-col p-3 md:order-2 md:p-4">
          <CanvasBoard controller={controller} snapshot={snapshot} tool={tool} color={color} size={size} disabled={!ready} nameOf={nameOf} />
        </div>
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Clear the canvas?"
        footer={(<><Button variant="ghost" onClick={() => setConfirm(false)}>Keep drawing</Button><Button variant="danger" onClick={doClear} loading={clearing}>Clear canvas</Button></>)}>
        <p className="text-sm text-ink-muted">This removes every stroke for everyone. It cannot be undone.</p>
      </Modal>
    </section>
  );
}
