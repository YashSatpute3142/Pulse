import { C2S, S2C } from '../../constants/eventTypes.js';
import * as v from '../../validators/ws.validators.js';
import * as canvas from '../../services/canvas.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { roomKey } from '../roomManager.js';

/**
 * Shared canvas (CONTRACT_DECISIONS Section C, H3, H4; protocol Section 12a). The service decides access and stores strokes; these handlers
 * only relay frames and remember, per socket and canvas, the strokes that are still being drawn.
 *  - CANVAS_JOIN / CANVAS_CLEAR: authorized through the service.
 *  - CANVAS_UPDATE `start` / `move`: only check that this socket is already in the canvas room (no database read except the epoch on `start`).
 *  - CANVAS_UPDATE `end`: authorize (write) then persistStroke(authorId, ownerType, ownerId, stroke, epochAtStart).
 * Stroke state is per socket (in memory); a clear voids every in-flight stroke of the canvas, whose later frames are dropped and not relayed.
 */
const MAX_NUMBERS = 2000;   // 1000 points per stroke
const MAX_IN_FLIGHT = 8;    // strokes one socket may be drawing at once on one canvas (a second finger, a stuck client): the oldest is evicted
const MAX_ENDED = 32;       // remembered finished strokeIds, so a retried `end` is acknowledged silently
const SHAPES = new Set(['line', 'rect', 'ellipse']);

const keyOf = (t, id) => roomKey.canvas(t, id);
const canvasStateOf = (socket, key) => {
  if (!socket.meta.canvas) socket.meta.canvas = new Map();
  let st = socket.meta.canvas.get(key);
  if (!st) { st = { strokes: new Map(), ended: [] }; socket.meta.canvas.set(key, st); }
  return st;
};

/** Takes the user's sockets out of a canvas room (they left the conversation or room). */
export function leaveCanvas(ctx, userId, ownerType, ownerId) {
  const key = keyOf(ownerType, ownerId);
  for (const s of ctx.connections.socketsOf(userId)) { ctx.rooms.leave(key, s); s.meta.canvas?.delete(key); }
}

function checkFrame(p) {
  const n = p.points.length;
  if (n === 0 && p.phase !== 'end') throw ApiError.validation('points may be empty only on the end frame.', { points: 'Required.' });
  if (n % 2 !== 0) throw ApiError.validation('points must be x,y pairs.', { points: 'Odd length.' });
  if (SHAPES.has(p.tool) && n !== 0 && n !== 4) throw ApiError.validation('line, rect and ellipse need exactly [x0,y0,x1,y1].', { points: 'Expected 4 numbers.' });
}

const same = (b, p) => b.tool === p.tool && b.size === p.size && (p.tool === 'eraser' || b.color === p.color);

export const canvasHandlers = [
  {
    type: C2S.CANVAS_JOIN, schema: v.canvasOwnerPayload,
    async run(ctx, { ownerType, ownerId }) {
      await canvas.authorize(ctx.userId, ownerType, ownerId);
      const key = keyOf(ownerType, ownerId);
      // Join before reading the state: a stroke that ends in between is then in the state AND relayed (clients ignore an end for a known strokeId)
      // instead of being missed.
      ctx.rooms.join(key, ctx.socket);
      canvasStateOf(ctx.socket, key);
      let state;
      try { state = await canvas.getState(ownerType, ownerId); } catch (err) { ctx.rooms.leave(key, ctx.socket); ctx.socket.meta.canvas?.delete(key); throw err; }
      return { data: state, after: () => ctx.broadcast.toSocket(ctx.socket, S2C.CANVAS_STATE, state) };
    },
  },
  {
    type: C2S.CANVAS_LEAVE, schema: v.canvasOwnerPayload,
    run(ctx, { ownerType, ownerId }) {
      const key = keyOf(ownerType, ownerId);
      ctx.rooms.leave(key, ctx.socket); ctx.socket.meta.canvas?.delete(key);
      return {};
    },
  },
  {
    // No ACK. Failures are reported as an ERROR whose replyTo is the frame id (Section C item 8).
    type: C2S.CANVAS_UPDATE, schema: v.canvasUpdatePayload, ack: false, reportErrors: true,
    async run(ctx, p) {
      const { ownerType, ownerId, strokeId, phase } = p;
      const key = keyOf(ownerType, ownerId);
      if (!ctx.rooms.has(key, ctx.socket)) throw ApiError.forbidden('Join the canvas first.');
      checkFrame(p);
      const st = canvasStateOf(ctx.socket, key);
      const relay = () => ctx.broadcast.toRoom(key, S2C.CANVAS_UPDATED, { ...p, userId: ctx.userId }, { except: ctx.socket });

      if (phase === 'start') {
        if (st.strokes.has(strokeId) || st.ended.includes(strokeId)) throw ApiError.validation('strokeId was already used.', { strokeId: 'Duplicate.' });
        const epoch = await canvas.currentEpoch(ownerType, ownerId); // remembered with the buffered points (H4)
        if (!ctx.rooms.has(key, ctx.socket)) return; // left while we waited
        if (st.strokes.size >= MAX_IN_FLIGHT) st.strokes.delete(st.strokes.keys().next().value);
        st.strokes.set(strokeId, { epoch, tool: p.tool, color: p.color, size: p.size, points: [...p.points], voided: false });
        relay();
        return;
      }

      const buf = st.strokes.get(strokeId);
      if (!buf) {
        if (phase === 'end' && st.ended.includes(strokeId)) return; // a retried end: already handled, acknowledged silently
        throw ApiError.validation('This stroke was not started.', { strokeId: 'Unknown.' });
      }
      if (buf.voided) { if (phase === 'end') st.strokes.delete(strokeId); return; } // a clear happened mid-stroke: drop silently, relay nothing
      if (!same(buf, p)) { st.strokes.delete(strokeId); throw ApiError.validation('tool, color and size cannot change within a stroke.'); }

      if (SHAPES.has(buf.tool)) { if (p.points.length) buf.points = [...p.points]; } // shapes keep the LAST frame's four numbers
      else buf.points.push(...p.points);
      if (buf.points.length > MAX_NUMBERS) { buf.voided = true; throw ApiError.validation('A stroke can have at most 1000 points.', { points: 'Too many.' }); }

      if (phase === 'move') { relay(); return; }

      // end: authorize (write) first, then persist. The buffer is gone either way; the client learns the outcome from an ERROR or nothing.
      st.strokes.delete(strokeId);
      await canvas.authorize(ctx.userId, ownerType, ownerId, { write: true });
      const stroke = { strokeId, tool: buf.tool, color: buf.tool === 'eraser' ? undefined : buf.color, size: buf.size, points: buf.points };
      const r = await canvas.persistStroke(ctx.userId, ownerType, ownerId, stroke, buf.epoch);
      st.ended.push(strokeId); if (st.ended.length > MAX_ENDED) st.ended.shift();
      if (r.status === 'created') relay(); // duplicate and dropped are silent
    },
  },
  {
    type: C2S.CANVAS_CLEAR, schema: v.canvasOwnerPayload,
    async run(ctx, { ownerType, ownerId }) {
      const { epoch } = await canvas.clearAs(ctx.userId, ownerType, ownerId);
      const key = keyOf(ownerType, ownerId);
      // Strokes being drawn right now belong to the old epoch: void them so their remaining frames are dropped, not relayed.
      for (const s of ctx.rooms.members(key)) for (const b of s.meta.canvas?.get(key)?.strokes.values() || []) b.voided = true;
      return { data: { epoch }, after: () => ctx.broadcast.toRoom(key, S2C.CANVAS_CLEARED, { ownerType, ownerId, userId: ctx.userId, epoch }) };
    },
  },
];
