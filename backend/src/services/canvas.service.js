import { CanvasSession, CANVAS_MAX_STROKES } from '../models/CanvasSession.js';
import { CanvasStroke } from '../models/CanvasStroke.js';
import { FocusRoom } from '../models/FocusRoom.js';
import { ApiError } from '../utils/ApiError.js';
import { isValidId, toObjectId } from '../utils/ids.js';
import { loadConversationForMember, myMembership, isAdminRole } from './access.service.js';

// Shared canvas, DATABASE_SCHEMA 3.10 (v1.2) service contract + CONTRACT_DECISIONS section C. Like the other WS-facing services, these
// functions are called by Chat 04's handlers, which relay/broadcast what they return (nothing here emits). Chat 03 owns this file; the
// models and indexes are Chat 05's and are not touched.
//
// Concurrency model (no transactions, one atomic counter per session):
//  - `seq` counts strokes persisted since the last clear and caps the canvas at CANVAS_MAX_STROKES (2000) atomically.
//  - `epoch` is bumped by every clear. A stroke remembers the epoch it STARTED in; the slot allocation only succeeds while the session
//    is still in that epoch and below the cap, and the stroke is created with the epoch and seq RETURNED by that allocation. So a stroke
//    that finishes after a clear is either dropped (allocation fails) or, if it allocated just before the clear, lands in the old epoch,
//    is never replayed (replay filters by the current epoch) and is deleted by the next clear. It can never collide with a new stroke
//    because the unique key is { sessionId, epoch, seq }.

export { CANVAS_MAX_STROKES };
const OWNER_TYPES = ['conversation', 'room'];
const WRITABLE_ROOM_STATUSES = ['lobby', 'running'];

const idStr = (v) => String(v);
const isDuplicateKey = (e) => e && (e.code === 11000 || /E11000/.test(e.message || ''));

export const toStroke = (s) => ({
  strokeId: s.strokeId, authorId: idStr(s.authorId), seq: s.seq, tool: s.tool, color: s.color ?? null, size: s.size ?? null, points: s.points,
});

function checkOwner(ownerType, ownerId) {
  if (!OWNER_TYPES.includes(ownerType)) throw ApiError.validation('ownerType must be "conversation" or "room".', { ownerType: 'Invalid.' });
  if (!isValidId(String(ownerId))) throw ApiError.notFound(ownerType === 'room' ? 'Room not found.' : 'Conversation not found.');
}

/**
 * Who may use this canvas, and what they may do. Returns { canClear, canWrite }; throws NOT_FOUND for a conversation the user is not an
 * active member of (existence hidden, same as the HTTP routes) and FORBIDDEN for a room the user is neither host nor active participant of.
 *  - READ (join, state): conversation members; host and active participants of a room in ANY status.
 *  - WRITE (stroke `end`, clear): conversation members; a room only while it is `lobby` or `running`. canWrite is false for a completed or
 *    cancelled room. Pass { write: true } to make authorize throw CONFLICT "Room is closed" instead of returning canWrite: false
 *    (the handler uses that on `end`, before persistStroke).
 *  - canClear: either active member of a direct conversation, a group's admin/owner, or the room host (and, for a room, only while canWrite).
 */
export async function authorize(userId, ownerType, ownerId, { write = false } = {}) {
  checkOwner(ownerType, ownerId);
  if (ownerType === 'conversation') {
    const conv = await loadConversationForMember(ownerId, userId);
    // A direct conversation has no admin: either active member may clear (CONTRACT_DECISIONS I3). Groups: admin or owner.
    return { canClear: conv.type === 'direct' || !!isAdminRole(myMembership(conv, userId)), canWrite: true };
  }
  const room = await FocusRoom.findById(ownerId).lean();
  if (!room) throw ApiError.notFound('Room not found.');
  const host = idStr(room.hostId) === idStr(userId);
  const active = (room.participants || []).some((p) => !p.leftAt && idStr(p.user) === idStr(userId));
  if (!host && !active) throw ApiError.forbidden('Only room participants can use the canvas.');
  const canWrite = WRITABLE_ROOM_STATUSES.includes(room.status);
  if (write && !canWrite) throw ApiError.conflict('Room is closed');
  return { canClear: host && canWrite, canWrite };
}

/** Get-or-create the one session of an owner. Two concurrent first uses both get the same document (E11000 on the unique key is retried once). */
export async function getOrCreateSession(ownerType, ownerId) {
  checkOwner(ownerType, ownerId);
  const q = { ownerType, ownerId: toObjectId(ownerId) };
  const run = () => CanvasSession.findOneAndUpdate(q, { $setOnInsert: { seq: 0, epoch: 0 } }, { upsert: true, new: true });
  try { return await run(); } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    return run();
  }
}

/** CANVAS_JOIN / CANVAS_STATE payload: the strokes of the CURRENT epoch in seq order, plus seq and epoch. Authorization is the caller's (see authorize). */
export async function getState(ownerType, ownerId) {
  const session = await getOrCreateSession(ownerType, ownerId);
  const strokes = await CanvasStroke.find({ sessionId: session._id, epoch: session.epoch }).sort({ seq: 1 }).limit(CANVAS_MAX_STROKES).lean();
  return { ownerType, ownerId: idStr(ownerId), strokes: strokes.map(toStroke), seq: session.seq, epoch: session.epoch };
}

/** The epoch a new stroke starts in. The WS layer reads it on the stroke's `start` frame and hands it back to persistStroke on `end`. */
export async function currentEpoch(ownerType, ownerId) {
  return (await getOrCreateSession(ownerType, ownerId)).epoch;
}

function validationError(e) {
  const fields = {};
  for (const [k, v] of Object.entries(e.errors || {})) fields[k] = v.message;
  return ApiError.validation('Invalid stroke.', fields);
}

/**
 * Persist a finished stroke (`end` phase). `epochAtStart` is REQUIRED: the epoch the stroke started in (see currentEpoch); it throws without it.
 * Returns { status, stroke?, epoch, seq? }:
 *  - 'created'   the stroke is stored; broadcast nothing extra (CANVAS_UPDATED was relayed per frame)
 *  - 'duplicate' this strokeId is already stored (a retried `end`): ACK and ignore
 *  - 'dropped'   a clear happened since the stroke started: drop silently
 * Throws CONFLICT "Canvas is full" when the cap is hit, VALIDATION_ERROR for a bad stroke (checked BEFORE a slot is taken).
 * Authorization is the caller's (see authorize); authorId is stored as given.
 */
export async function persistStroke(authorId, ownerType, ownerId, input, epochAtStart) {
  // Required (CONTRACT_DECISIONS H3, schema 20 finding 1): falling back to the CURRENT epoch would silently void the clear-race protection.
  if (!Number.isInteger(epochAtStart) || epochAtStart < 0) throw new TypeError('persistStroke requires epochAtStart (the epoch read by currentEpoch() when the stroke started).');
  const session = await getOrCreateSession(ownerType, ownerId);
  const startEpoch = epochAtStart;

  // Validate with the model's own rules before allocating, so a bad stroke never burns a slot. seq/epoch are placeholders here.
  const doc = new CanvasStroke({ sessionId: session._id, authorId, strokeId: input?.strokeId, epoch: 0, seq: 1, tool: input?.tool, color: input?.color, size: input?.size, points: input?.points });
  try { await doc.validate(); } catch (e) { throw validationError(e); }

  if (await CanvasStroke.exists({ sessionId: session._id, strokeId: doc.strokeId })) return { status: 'duplicate', epoch: session.epoch };

  const slot = await CanvasSession.findOneAndUpdate(
    { _id: session._id, epoch: startEpoch, seq: { $lt: CANVAS_MAX_STROKES } },
    { $inc: { seq: 1 } },
    { new: true },
  );
  if (!slot) {
    const now = await CanvasSession.findById(session._id).lean();
    if (!now || now.epoch !== startEpoch) return { status: 'dropped', epoch: now?.epoch ?? session.epoch }; // cleared since the stroke started
    throw ApiError.conflict('Canvas is full');
  }

  doc.epoch = slot.epoch; // the epoch and seq RETURNED by the allocation, never the ones read earlier
  doc.seq = slot.seq;
  try { await doc.save(); } catch (e) {
    if (isDuplicateKey(e) && /strokeId/.test(e.message)) return { status: 'duplicate', epoch: slot.epoch }; // concurrent retry won; its slot stays used
    if (e?.name === 'ValidationError') throw validationError(e);
    throw e;
  }
  return { status: 'created', stroke: toStroke(doc), epoch: slot.epoch, seq: slot.seq };
}

/**
 * Clear the canvas: bump the epoch and reset seq in ONE atomic update, then delete every stroke of an older epoch. Order matters: from the
 * moment the update lands, replay (current epoch only) and the allocation guard already exclude the old strokes; the deleteMany is cleanup.
 * Permission is the caller's (authorize(...).canClear). Returns { epoch } for the CANVAS_CLEARED broadcast.
 */
export async function clear(ownerType, ownerId) {
  const session = await getOrCreateSession(ownerType, ownerId);
  const c = await CanvasSession.findOneAndUpdate({ _id: session._id }, { $inc: { epoch: 1 }, $set: { seq: 0, clearedAt: new Date() } }, { new: true });
  await CanvasStroke.deleteMany({ sessionId: session._id, epoch: { $lt: c.epoch } });
  return { epoch: c.epoch };
}

/** Clear with the permission check (what the WS handler needs): conversation admin/owner or room host; CONFLICT "Room is closed" once the room is completed or cancelled. */
export async function clearAs(userId, ownerType, ownerId) {
  const { canClear, canWrite } = await authorize(userId, ownerType, ownerId);
  if (ownerType === 'room' && !canWrite) {
    // A non-host is told FORBIDDEN first (same answer as in an open room); the host learns the room is closed.
    const room = await FocusRoom.findById(ownerId).lean();
    if (idStr(room.hostId) !== idStr(userId)) throw ApiError.forbidden('Only the room host can clear the canvas.');
    throw ApiError.conflict('Room is closed');
  }
  if (!canClear) throw ApiError.forbidden(ownerType === 'room' ? 'Only the room host can clear the canvas.' : 'Only group admins can clear the canvas.');
  return clear(ownerType, ownerId);
}
