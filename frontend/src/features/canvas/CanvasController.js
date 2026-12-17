import { C2S, S2C } from '../../constants/eventTypes.js';
import {
  BATCH_MS, COORD_DECIMALS, MAX_POINTS_PER_FRAME, MAX_POINTS_PER_STROKE, REMOTE_STALE_MS, SHAPE_TOOLS, SWEEP_MS,
} from './constants.js';
import {
  applyCleared, applyRemote, beginOwn, collaborators, commitOwn, emptyState, expireStale, findByEndFrame,
  removeStroke, replaceState, updateOwn,
} from './model.js';

const FRAME_MEMORY = 300;
const q = (v) => { const c = Math.min(1, Math.max(0, Number(v) || 0)); const k = 10 ** COORD_DECIMALS; return Math.round(c * k) / k; };

/**
 * One controller per open canvas pane. Owns the wire protocol and the pure model (model.js).
 * deps: { ownerType, ownerId, meId, send(type, payload, opts), subscribe(type, handler) -> unsubscribe,
 *         uuid(), now?(), onError?(message) }
 * Lifecycle: start() subscribes; joins when setConnected(true) is called; setConnected(bool) is called on every socket status change
 * (a transition to open re-sends CANVAS_JOIN and replaces all local state); stop() sends CANVAS_LEAVE and cleans up.
 */
export function createCanvasController({ ownerType, ownerId, meId, send, subscribe, uuid, now = Date.now, onError }) {
  let state = emptyState();
  let phase = 'idle'; // idle | joining | ready | error | offline
  let error = null;
  let connected = false;
  let started = false;
  let joinSeq = 0;
  let snap = { state, phase, error };
  let revision = 0;
  const listeners = new Set();
  const unsubs = [];
  let sweepTimer = null;
  let draft = null; // own stroke being drawn: { strokeId, tool, color, size, points, sentCount, buffer: number[], timer }
  const ownFrames = new Map(); // frameId -> strokeId for ERROR matching

  const owner = () => ({ ownerType, ownerId });
  const mine = (p) => p && p.ownerType === ownerType && p.ownerId === ownerId;

  function publish() { revision += 1; snap = { state, phase, error, revision }; listeners.forEach((l) => l()); }
  function setState(next) { if (next !== state) { state = next; publish(); } }
  function setPhase(p, err = null) { phase = p; error = err; publish(); }

  function remember(frameId, strokeId) {
    ownFrames.set(frameId, strokeId);
    if (ownFrames.size > FRAME_MEMORY) ownFrames.delete(ownFrames.keys().next().value);
  }
  function emit(frame, frameId) {
    const strokeId = frame.strokeId;
    remember(frameId, strokeId);
    send(C2S.CANVAS_UPDATE, { ...owner(), ...frame }, { id: frameId }).catch(() => { /* connection loss is handled by setConnected */ });
  }

  /* ---- join / leave ---- */
  async function join() {
    const mineSeq = ++joinSeq;
    abandonDraft();
    setPhase('joining');
    try {
      const data = await send(C2S.CANVAS_JOIN, owner());
      if (mineSeq !== joinSeq) return; // a newer join superseded this one
      state = replaceState(state, data || {});
      setPhase('ready');
    } catch (e) {
      if (mineSeq !== joinSeq) return;
      setPhase(connected ? 'error' : 'offline', connected ? (e?.message || 'Could not open the canvas') : null);
    }
  }

  function onState(payload) {
    if (!mine(payload)) return;
    state = replaceState(state, payload);
    abandonDraft();
    if (phase !== 'ready') phase = 'ready';
    publish();
  }
  function onUpdated(payload) {
    if (!mine(payload)) return;
    setState(applyRemote(state, payload, now()));
  }
  function onCleared(payload) {
    if (!mine(payload)) return;
    abandonDraft(); // own in-flight stroke is voided too
    state = applyCleared(state, payload);
    publish();
  }
  function onServerError(payload) {
    const frameId = payload?.replyTo;
    if (!frameId) return;
    const committed = findByEndFrame(state, frameId);
    const strokeId = committed?.strokeId ?? ownFrames.get(frameId);
    if (!strokeId) return;
    if (draft?.strokeId === strokeId) abandonDraft();
    setState(removeStroke(state, strokeId));
    onError?.(payload.message || 'The canvas could not save that stroke');
  }

  function sweep() { setState(expireStale(state, now(), REMOTE_STALE_MS)); }

  /* ---- drawing (own strokes) ---- */
  const ready = () => phase === 'ready' && connected;

  function abandonDraft() { if (draft) { clearTimeout(draft.timer); draft = null; } }

  function flush(d) {
    clearTimeout(d.timer); d.timer = null;
    if (SHAPE_TOOLS.has(d.tool)) {
      if (d.dirty) { d.dirty = false; emit({ strokeId: d.strokeId, phase: 'move', tool: d.tool, color: d.color, size: d.size, points: d.points.slice() }, uuid()); }
      return;
    }
    while (d.buffer.length) {
      const chunk = d.buffer.splice(0, MAX_POINTS_PER_FRAME * 2);
      emit({ strokeId: d.strokeId, phase: 'move', tool: d.tool, color: d.color, size: d.size, points: chunk }, uuid());
    }
  }

  function begin({ tool, color, size }, x, y) {
    if (!ready() || draft) return null;
    const strokeId = uuid();
    const px = q(x); const py = q(y);
    const pts = SHAPE_TOOLS.has(tool) ? [px, py, px, py] : [px, py];
    draft = { strokeId, tool, color, size, points: pts, buffer: [], timer: null, dirty: false };
    state = beginOwn(state, { strokeId, authorId: meId, tool, color, size, points: pts }, now());
    publish();
    emit({ strokeId, phase: 'start', tool, color, size, points: pts }, uuid()); // start is sent at once
    return strokeId;
  }

  function schedule(d) {
    if (d.timer) return;
    d.timer = setTimeout(() => { d.timer = null; if (draft === d) flush(d); }, BATCH_MS);
  }

  function extend(x, y) {
    const d = draft;
    if (!d) return;
    if (!state.inflight[d.strokeId]) { abandonDraft(); return; } // voided (for example by a clear)
    const px = q(x); const py = q(y);
    if (SHAPE_TOOLS.has(d.tool)) {
      d.points = [d.points[0], d.points[1], px, py];
      d.dirty = true;
      setState(updateOwn(state, d.strokeId, d.points, now()));
      schedule(d);
      return;
    }
    const n = d.points.length;
    if (d.points[n - 2] === px && d.points[n - 1] === py) return;
    d.points = d.points.concat(px, py);
    d.buffer.push(px, py);
    setState(updateOwn(state, d.strokeId, d.points, now()));
    if (d.points.length / 2 >= MAX_POINTS_PER_STROKE) { // stroke cap: finish this one and carry on in a new stroke
      const style = { tool: d.tool, color: d.color, size: d.size };
      end();
      begin(style, px, py);
      return;
    }
    schedule(d);
  }

  /** Flushes buffered moves, then sends `end` at once. Returns the committed strokeId (or null). */
  function end() {
    const d = draft;
    if (!d) return null;
    draft = null;
    flush(d);
    const endId = uuid();
    const shape = SHAPE_TOOLS.has(d.tool);
    setState(commitOwn(state, d.strokeId, d.points, endId));
    emit({ strokeId: d.strokeId, phase: 'end', tool: d.tool, color: d.color, size: d.size, points: shape ? d.points.slice() : [] }, endId);
    return d.strokeId;
  }

  function cancelDraft() { // pointer cancelled: finish what was drawn rather than leave the stroke dangling
    return end();
  }

  async function clear() {
    abandonDraft();
    const data = await send(C2S.CANVAS_CLEAR, owner());
    state = applyCleared(state, { epoch: data?.epoch });
    publish();
  }

  /* ---- lifecycle ---- */
  function setConnected(isOpen) {
    const was = connected;
    connected = !!isOpen;
    if (!started) return;
    if (connected && !was) join(); // first open or a reconnect: join again, replace all local state
    else if (!connected && was) { abandonDraft(); joinSeq += 1; setPhase('offline'); }
  }

  return {
    start() {
      if (started) return;
      started = true;
      unsubs.push(subscribe(S2C.CANVAS_STATE, onState), subscribe(S2C.CANVAS_UPDATED, onUpdated), subscribe(S2C.CANVAS_CLEARED, onCleared), subscribe(S2C.ERROR, onServerError));
      sweepTimer = setInterval(sweep, SWEEP_MS);
      connected = false;
    },
    stop() {
      if (!started) return;
      started = false;
      abandonDraft();
      joinSeq += 1;
      unsubs.splice(0).forEach((u) => u());
      clearInterval(sweepTimer);
      if (connected) send(C2S.CANVAS_LEAVE, owner()).catch(() => {});
      listeners.clear();
    },
    setConnected,
    begin, extend, end, cancelDraft, clear, sweep,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    getSnapshot: () => snap,
    getCollaborators: () => collaborators(state),
  };
}
