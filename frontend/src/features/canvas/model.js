import { SHAPE_TOOLS } from './constants.js';

/**
 * Pure canvas state. Committed strokes are drawn in seq order; in-flight strokes (remote and own) live in `inflight`.
 * state = { epoch, seq, strokes: Stroke[], inflight: { [strokeId]: InFlight } }
 * Stroke   = { strokeId, authorId, seq, tool, color, size, points }
 * InFlight = Stroke fields (seq null) + { own, lastFrameAt }
 */
export const emptyState = () => ({ epoch: 0, seq: 0, strokes: [], inflight: {} });

const has = (state, id) => state.strokes.some((s) => s.strokeId === id);

/** CANVAS_JOIN ACK / CANVAS_STATE: replace everything (also discards in-flight strokes). */
export function replaceState(_state, { strokes = [], seq = 0, epoch = 0 } = {}) {
  const sorted = strokes
    .filter((s) => s && typeof s.strokeId === 'string')
    .map((s) => ({ strokeId: s.strokeId, authorId: s.authorId ?? null, seq: s.seq ?? 0, tool: s.tool, color: s.color, size: s.size, points: Array.isArray(s.points) ? s.points : [] }))
    .sort((a, b) => a.seq - b.seq);
  return { epoch, seq, strokes: sorted, inflight: {} };
}

/** CANVAS_CLEARED: every stroke and every in-flight stroke (remote and own) is discarded. */
export function applyCleared(state, { epoch } = {}) {
  return { epoch: epoch ?? state.epoch + 1, seq: 0, strokes: [], inflight: {} };
}

/** CANVAS_UPDATED relayed from another user (or from the author's other tab). `now` in ms. */
export function applyRemote(state, frame, now) {
  const { strokeId, phase, userId } = frame;
  if (!strokeId) return state;
  if (has(state, strokeId)) return state; // duplicate (for example a repeated end) for a stroke we already hold
  const cur = state.inflight[strokeId];
  const pts = Array.isArray(frame.points) ? frame.points : [];
  if (phase === 'start') {
    const entry = { strokeId, authorId: userId ?? null, seq: null, tool: frame.tool, color: frame.color, size: frame.size, points: pts, own: false, lastFrameAt: now };
    return { ...state, inflight: { ...state.inflight, [strokeId]: entry } };
  }
  if (phase === 'move') {
    if (!cur) return state; // late joiner never saw the start (out of v1)
    const points = SHAPE_TOOLS.has(cur.tool) ? pts : cur.points.concat(pts);
    return { ...state, inflight: { ...state.inflight, [strokeId]: { ...cur, points, lastFrameAt: now } } };
  }
  if (phase === 'end') {
    // A relayed end means the server stored the stroke. Pen/eraser append, shapes replace (last frame is the stored stroke).
    let base = cur;
    if (!base) {
      if (!SHAPE_TOOLS.has(frame.tool) || !pts.length) return state;
      base = { strokeId, authorId: userId ?? null, tool: frame.tool, color: frame.color, size: frame.size, points: [] };
    }
    const points = SHAPE_TOOLS.has(base.tool) ? (pts.length ? pts : base.points) : base.points.concat(pts);
    if (!points.length) { const { [strokeId]: _gone, ...rest } = state.inflight; return { ...state, inflight: rest }; }
    const { [strokeId]: _gone, ...rest } = state.inflight;
    const stroke = { strokeId, authorId: base.authorId, seq: null, tool: base.tool, color: base.color, size: base.size, points };
    return { ...state, strokes: state.strokes.concat(stroke), inflight: rest };
  }
  return state;
}

/** Drop remote in-flight strokes with no frame for `staleMs`. Own strokes are never dropped. Returns same ref if unchanged. */
export function expireStale(state, now, staleMs) {
  let changed = false;
  const inflight = {};
  for (const [id, s] of Object.entries(state.inflight)) {
    if (!s.own && now - s.lastFrameAt > staleMs) changed = true; else inflight[id] = s;
  }
  return changed ? { ...state, inflight } : state;
}

/* ---- own strokes (drawn locally, optimistic) ---- */
export function beginOwn(state, { strokeId, authorId, tool, color, size, points }, now) {
  const entry = { strokeId, authorId, seq: null, tool, color, size, points, own: true, lastFrameAt: now };
  return { ...state, inflight: { ...state.inflight, [strokeId]: entry } };
}
export function updateOwn(state, strokeId, points, now) {
  const cur = state.inflight[strokeId];
  if (!cur) return state;
  return { ...state, inflight: { ...state.inflight, [strokeId]: { ...cur, points, lastFrameAt: now } } };
}
/** Commit locally on end. `pendingEnd` is the end frame id so an ERROR replyTo can remove it. */
export function commitOwn(state, strokeId, points, pendingEnd) {
  const cur = state.inflight[strokeId];
  if (!cur) return state;
  const { [strokeId]: _gone, ...rest } = state.inflight;
  const stroke = { strokeId, authorId: cur.authorId, seq: null, tool: cur.tool, color: cur.color, size: cur.size, points, pendingEnd };
  return { ...state, strokes: state.strokes.concat(stroke), inflight: rest };
}
export function removeStroke(state, strokeId) {
  const inflight = { ...state.inflight }; delete inflight[strokeId];
  return { ...state, strokes: state.strokes.filter((s) => s.strokeId !== strokeId), inflight };
}
export const findByEndFrame = (state, frameId) => state.strokes.find((s) => s.pendingEnd === frameId) || null;

/** Collaborator dots: the last point of each remote in-flight stroke, only while they are drawing. */
export function collaborators(state) {
  const out = [];
  for (const s of Object.values(state.inflight)) {
    if (s.own || !s.points.length || s.points.length < 2) continue;
    const n = s.points.length;
    out.push({ userId: s.authorId, strokeId: s.strokeId, x: s.points[n - 2], y: s.points[n - 1] });
  }
  return out;
}
