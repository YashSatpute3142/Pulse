// canvas.service.js against a REAL MongoDB (schema 3.10 v1.2). Nothing is mocked. Authorization uses real conversations/rooms created through the real services/HTTP API.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestApp, resetDb, registerUser, makeGroup, makeDm, befriend, oid, mongoose } from '../helpers/app.js';
import * as canvas from '../../src/services/canvas.service.js';
import * as focus from '../../src/services/focus.service.js';
import { CanvasSession, CanvasStroke, FocusRoom } from '../../src/models/index.js';

let ctx;
beforeAll(async () => { ctx = await startTestApp(); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await ctx.stop(); });
beforeEach(resetDb);

const pts = [0.1, 0.2, 0.3, 0.4];
const stroke = (strokeId, over = {}) => ({ strokeId, tool: 'pen', color: '#112233', size: 4, points: pts, ...over });
const sid = (n) => `stroke-${String(n).padStart(6, '0')}`;
const owner = () => ({ type: 'conversation', id: oid() });
// epochAtStart is required by the service; the helper plays the WS `start` frame and reads it when a test does not pin one.
const persist = async (o, id, over, epoch) => canvas.persistStroke(oid(), o.type, o.id, stroke(id, over), epoch ?? await canvas.currentEpoch(o.type, o.id));

describe('session get-or-create', () => {
  it('creates seq 0 / epoch 0 once; 20 concurrent first uses all get the SAME session (E11000 retried)', async () => {
    const o = owner();
    const sessions = await Promise.all(Array.from({ length: 20 }, () => canvas.getOrCreateSession(o.type, o.id)));
    expect(new Set(sessions.map((s) => String(s._id))).size).toBe(1);
    expect(await CanvasSession.countDocuments({ ownerType: o.type, ownerId: o.id })).toBe(1);
    expect([sessions[0].seq, sessions[0].epoch]).toEqual([0, 0]);
  });
  it('a conversation and a room with the same id are different sessions; bad owner input is rejected', async () => {
    const id = oid();
    const a = await canvas.getOrCreateSession('conversation', id);
    const b = await canvas.getOrCreateSession('room', id);
    expect(String(a._id)).not.toBe(String(b._id));
    await expect(canvas.getOrCreateSession('team', id)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(canvas.getOrCreateSession('room', 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('persist + replay', () => {
  it('strokes get consecutive seq in the current epoch; replay returns them in seq order with session seq and epoch', async () => {
    const o = owner();
    for (let i = 1; i <= 3; i++) expect((await persist(o, sid(i))).status).toBe('created');
    const st = await canvas.getState(o.type, o.id);
    expect(st.strokes.map((s) => [s.strokeId, s.seq])).toEqual([[sid(1), 1], [sid(2), 2], [sid(3), 3]]);
    expect([st.seq, st.epoch, st.ownerType, st.ownerId]).toEqual([3, 0, o.type, String(o.id)]);
    expect(st.strokes[0]).toEqual({ strokeId: sid(1), authorId: expect.any(String), seq: 1, tool: 'pen', color: '#112233', size: 4, points: pts });
  });
  it('concurrent persists never collide: 30 parallel strokes take seq 1..30 exactly once', async () => {
    const o = owner();
    const res = await Promise.all(Array.from({ length: 30 }, (_, i) => persist(o, sid(i + 1))));
    expect(res.every((r) => r.status === 'created')).toBe(true);
    expect(res.map((r) => r.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect((await canvas.getState(o.type, o.id)).strokes).toHaveLength(30);
  });
  it('a retried `end` (same strokeId) is a duplicate: one stroke, no slot burned; a concurrent double end stores one stroke', async () => {
    const o = owner();
    expect((await persist(o, sid(1))).status).toBe('created');
    expect((await persist(o, sid(1))).status).toBe('duplicate');
    expect((await canvas.getState(o.type, o.id)).seq).toBe(1);
    const race = await Promise.all([persist(o, sid(2)), persist(o, sid(2)), persist(o, sid(2))]);
    expect(race.filter((r) => r.status === 'created')).toHaveLength(1);
    expect(race.every((r) => ['created', 'duplicate'].includes(r.status))).toBe(true);
    expect(await CanvasStroke.countDocuments({ strokeId: sid(2) })).toBe(1);
  });
  it('same strokeId in two different canvases is fine (unique per session)', async () => {
    const a = owner(); const b = owner();
    expect((await persist(a, sid(1))).status).toBe('created');
    expect((await persist(b, sid(1))).status).toBe('created');
  });
  it('invalid strokes are VALIDATION_ERROR and burn NO slot', async () => {
    const o = owner();
    const bad = [
      { strokeId: 'short' }, { strokeId: 'has space in it' }, { tool: 'brush' }, { color: 'red' }, { color: '#12345' }, { size: 0 }, { size: 33 },
      { points: [] }, { points: [0.5] }, { points: [0.1, 1.5] }, { points: [0.1, -0.1] }, { points: [0.1, NaN] }, { points: Array(2002).fill(0.5) },
    ];
    for (const over of bad) {
      await expect(persist(o, sid(9), over), JSON.stringify(over).slice(0, 40)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    expect((await canvas.getState(o.type, o.id)).seq).toBe(0);
    expect((await persist(o, sid(9), { points: Array(2000).fill(0.5) })).status).toBe('created'); // 1000 points is the maximum
  });
});

describe('clear', () => {
  it('bumps the epoch, resets seq, deletes old strokes; new strokes start at seq 1 in the new epoch', async () => {
    const o = owner();
    await persist(o, sid(1)); await persist(o, sid(2));
    const c = await canvas.clear(o.type, o.id);
    expect(c.epoch).toBe(1);
    const s = await CanvasSession.findOne({ ownerType: o.type, ownerId: o.id }).lean();
    expect([s.seq, s.epoch]).toEqual([0, 1]);
    expect(s.clearedAt).toBeInstanceOf(Date);
    expect(await CanvasStroke.countDocuments({ sessionId: s._id })).toBe(0);
    expect((await canvas.getState(o.type, o.id)).strokes).toEqual([]);
    const r = await persist(o, sid(3));
    expect([r.status, r.epoch, r.seq]).toEqual(['created', 1, 1]);
  });
  it('clearing an owner that never had a session works (creates it at epoch 1)', async () => {
    const o = owner();
    expect((await canvas.clear(o.type, o.id)).epoch).toBe(1);
  });
  it('a strokeId of a cleared stroke can be used again (its document is gone)', async () => {
    const o = owner();
    await persist(o, sid(1)); await canvas.clear(o.type, o.id);
    expect((await persist(o, sid(1))).status).toBe('created');
  });
  it('a stroke that STARTED before a clear and ends after it is dropped silently, and stores nothing', async () => {
    const o = owner();
    const startEpoch = await canvas.currentEpoch(o.type, o.id);
    await canvas.clear(o.type, o.id);
    const r = await persist(o, sid(1), {}, startEpoch);
    expect(r.status).toBe('dropped');
    expect(await CanvasStroke.countDocuments({})).toBe(0);
    expect((await canvas.getState(o.type, o.id)).seq).toBe(0);
  });
});

describe('RACE (ported from dbReview): a stroke that allocates a slot, then loses to a clear', () => {
  it('lands in the OLD epoch, never shows in replay, never blocks new strokes; the next clear deletes it; no collision on seq', async () => {
    const o = owner();
    const session = await canvas.getOrCreateSession(o.type, o.id);
    const sessionId = session._id;
    // Stroke A allocates (epoch 0, seq 1) exactly as persistStroke does, but is slow to insert.
    const slow = await CanvasSession.findOneAndUpdate({ _id: sessionId, epoch: 0, seq: { $lt: canvas.CANVAS_MAX_STROKES } }, { $inc: { seq: 1 } }, { new: true });
    expect([slow.epoch, slow.seq]).toEqual([0, 1]);
    const cleared = await canvas.clear(o.type, o.id);                 // the clear runs (epoch 1, seq 0, deleteMany of epoch < 1) ...
    await CanvasStroke.create({ sessionId, authorId: oid(), strokeId: 'stale-A-1', epoch: slow.epoch, seq: slow.seq, points: [0.1, 0.2] }); // ... A is created afterwards in epoch 0
    expect((await persist(o, 'fresh-B-1', {}, cleared.epoch)).seq).toBe(1); // new strokes in epoch 1 take seq 1, 2: no collision with stale seq 1
    expect((await persist(o, 'fresh-B-2', {}, cleared.epoch)).seq).toBe(2);
    const st = await canvas.getState(o.type, o.id);
    expect(st.strokes.map((s) => [s.strokeId, s.seq])).toEqual([['fresh-B-1', 1], ['fresh-B-2', 2]]);
    expect(await CanvasStroke.countDocuments({ sessionId })).toBe(3);  // the stale one is still stored, only invisible
    await canvas.clear(o.type, o.id);                                  // the next clear removes the stale epoch-0 stroke
    expect(await CanvasStroke.countDocuments({ sessionId })).toBe(0);
    expect((await persist(o, 'late-C-1', {}, cleared.epoch)).status).toBe('dropped'); // a stroke still holding epoch 1 is now rejected at allocation
  });
  it('concurrent strokes and a clear: afterwards replay holds only current-epoch strokes with unique consecutive-from-1 seq', async () => {
    for (let round = 0; round < 5; round++) {
      const o = owner();
      await canvas.getOrCreateSession(o.type, o.id);
      const jobs = Array.from({ length: 12 }, (_, i) => persist(o, sid(i + 1)).catch((e) => ({ error: e.code })));
      jobs.splice(6, 0, canvas.clear(o.type, o.id));
      const out = await Promise.all(jobs);
      expect(out.filter((r) => r?.error)).toEqual([]);
      await canvas.clear(o.type, o.id); // settle: stale strokes (allocated before the clear) are removed by the next one
      const s = await CanvasSession.findOne({ ownerType: o.type, ownerId: o.id }).lean();
      expect(await CanvasStroke.countDocuments({ sessionId: s._id, epoch: { $lt: s.epoch } })).toBe(0);
      const st = await canvas.getState(o.type, o.id);
      expect(st.strokes.every((x, i) => x.seq === i + 1)).toBe(true);
    }
  });
});

describe('cap', () => {
  it('2000 strokes is the cap: the 2001st is CONFLICT "Canvas is full", nothing is stored, and a clear frees the canvas', async () => {
    const o = owner();
    const session = await canvas.getOrCreateSession(o.type, o.id);
    // Bulk-fill the first 1999 directly (fast), then go through the service for the last two.
    await CanvasStroke.insertMany(Array.from({ length: 1999 }, (_, i) => ({ sessionId: session._id, authorId: oid(), strokeId: sid(i + 1), epoch: 0, seq: i + 1, points: pts })), { ordered: false });
    await CanvasSession.updateOne({ _id: session._id }, { $set: { seq: 1999 } });
    const last = await persist(o, sid(2000));
    expect([last.status, last.seq]).toEqual(['created', 2000]);
    await expect(persist(o, sid(2001))).rejects.toMatchObject({ code: 'CONFLICT', message: 'Canvas is full' });
    expect(await CanvasStroke.countDocuments({ sessionId: session._id })).toBe(2000);
    expect((await CanvasSession.findById(session._id).lean()).seq).toBe(2000); // the failed attempt did not move the counter
    const st = await canvas.getState(o.type, o.id);
    expect(st.strokes).toHaveLength(2000);
    expect(st.strokes[1999].seq).toBe(2000);
    await canvas.clear(o.type, o.id);
    expect((await persist(o, sid(2001))).status).toBe('created');
  }, 60_000);
  it('racing for the last slots: exactly the free slots succeed, everything else is "Canvas is full"', async () => {
    const o = owner();
    const session = await canvas.getOrCreateSession(o.type, o.id);
    await CanvasSession.updateOne({ _id: session._id }, { $set: { seq: 1996 } }); // 4 slots left (no stroke docs needed for the counter)
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => persist(o, sid(i + 1)).then((r) => r.status, (e) => e.message)));
    expect(res.filter((r) => r === 'created')).toHaveLength(4);
    expect(res.filter((r) => r === 'Canvas is full')).toHaveLength(6);
    expect(await CanvasStroke.countDocuments({ sessionId: session._id })).toBe(4);
  });
});

describe('persistStroke requires epochAtStart', () => {
  it('throws without it (undefined, null, NaN, string, negative) and stores nothing; no fallback to the session epoch', async () => {
    const o = owner();
    for (const bad of [undefined, null, NaN, '0', -1, 1.5]) {
      await expect(canvas.persistStroke(oid(), o.type, o.id, stroke(sid(1)), bad), String(bad)).rejects.toThrow(/epochAtStart/);
    }
    await expect(canvas.persistStroke(oid(), o.type, o.id, stroke(sid(1)))).rejects.toThrow(/epochAtStart/); // argument omitted entirely
    expect(await CanvasStroke.countDocuments({})).toBe(0);
    expect((await canvas.getState(o.type, o.id)).seq).toBe(0);
    expect((await canvas.persistStroke(oid(), o.type, o.id, stroke(sid(1)), 0)).status).toBe('created'); // 0 is a valid epoch
  });
  it('a stale epochAtStart is never "fixed up" to the current one: the stroke is dropped', async () => {
    const o = owner();
    await canvas.clear(o.type, o.id); // epoch 1
    expect((await canvas.persistStroke(oid(), o.type, o.id, stroke(sid(1)), 0)).status).toBe('dropped');
    expect(await CanvasStroke.countDocuments({})).toBe(0);
  });
});

describe('authorize (members / participants, and who can clear)', () => {
  it('conversation: active members may use it, non-members get 404, only group admin/owner can clear; either DM member can (I3)', async () => {
    const [own, mem, mem2, out] = await Promise.all([1, 2, 3, 4].map(() => registerUser(ctx.http)));
    for (const u of [mem, mem2]) await befriend(ctx.http, own, u);
    const g = await makeGroup(ctx.http, own, [mem, mem2]);
    expect(await canvas.authorize(own.user.id, 'conversation', g.id)).toEqual({ canClear: true, canWrite: true });
    expect(await canvas.authorize(mem.user.id, 'conversation', g.id)).toEqual({ canClear: false, canWrite: true });
    await expect(canvas.authorize(out.user.id, 'conversation', g.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(canvas.clearAs(mem.user.id, 'conversation', g.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await persist({ type: 'conversation', id: g.id }, sid(1));
    expect((await canvas.clearAs(own.user.id, 'conversation', g.id)).epoch).toBe(1);
    const dm = await makeDm(ctx.http, own, mem);
    // CONTRACT_DECISIONS I3: a direct conversation has no admin, so either active member may clear. Strangers still get 404.
    expect(await canvas.authorize(mem.user.id, 'conversation', dm.id)).toEqual({ canClear: true, canWrite: true });
    expect(await canvas.authorize(own.user.id, 'conversation', dm.id)).toEqual({ canClear: true, canWrite: true });
    await expect(canvas.authorize(out.user.id, 'conversation', dm.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(canvas.clearAs(out.user.id, 'conversation', dm.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await canvas.clearAs(mem.user.id, 'conversation', dm.id)).epoch).toBe(1);
    expect((await canvas.clearAs(own.user.id, 'conversation', dm.id)).epoch).toBe(2);
  });
  it('conversation: a member who left loses access', async () => {
    const [own, mem, mem2] = await Promise.all([1, 2, 3].map(() => registerUser(ctx.http)));
    for (const u of [mem, mem2]) await befriend(ctx.http, own, u);
    const g = await makeGroup(ctx.http, own, [mem, mem2]);
    expect((await canvas.authorize(mem.user.id, 'conversation', g.id)).canClear).toBe(false);
    const left = await ctx.http().delete(`/api/v1/conversations/${g.id}/members/${mem.user.id}`).set({ Authorization: `Bearer ${mem.accessToken}` }); // leaving = removing yourself
    expect(left.status).toBeLessThan(300);
    await expect(canvas.authorize(mem.user.id, 'conversation', g.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('room: host and active participants may use it, invited-only and strangers may not, only the host can clear', async () => {
    const [host, guest, invitedOnly, stranger] = await Promise.all([1, 2, 3, 4].map(() => registerUser(ctx.http)));
    for (const u of [guest, invitedOnly]) await befriend(ctx.http, host, u);
    const { room } = await focus.createRoom(host.user.id, { title: 'Study', durationSec: 1500, inviteUserIds: [guest.user.id, invitedOnly.user.id] });
    const rid = String(room._id ?? room.id);
    await focus.joinRoom(guest.user.id, rid);
    expect(await canvas.authorize(host.user.id, 'room', rid)).toEqual({ canClear: true, canWrite: true });
    expect(await canvas.authorize(guest.user.id, 'room', rid)).toEqual({ canClear: false, canWrite: true });
    await expect(canvas.authorize(invitedOnly.user.id, 'room', rid)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(canvas.authorize(stranger.user.id, 'room', rid)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(canvas.authorize(host.user.id, 'room', String(oid()))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(canvas.clearAs(guest.user.id, 'room', rid)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await canvas.clearAs(host.user.id, 'room', rid)).epoch).toBe(1);
  });
  for (const status of ['completed', 'cancelled']) {
    it(`room ${status}: host and participants can still READ (authorize, getState); WRITES fail with CONFLICT "Room is closed"`, async () => {
      const [host, guest, stranger] = await Promise.all([1, 2, 3].map(() => registerUser(ctx.http)));
      await befriend(ctx.http, host, guest);
      const { room } = await focus.createRoom(host.user.id, { title: 'Done', durationSec: 600, inviteUserIds: [guest.user.id] });
      const rid = String(room._id ?? room.id);
      await focus.joinRoom(guest.user.id, rid);
      const o = { type: 'room', id: rid };
      await persist(o, sid(1)); // drawn while the room was open
      await FocusRoom.updateOne({ _id: rid }, { $set: { status, ...(status === 'completed' ? { endsAt: new Date() } : {}) } });
      // reads: host and participant, any status
      expect(await canvas.authorize(host.user.id, 'room', rid)).toEqual({ canClear: false, canWrite: false });
      expect(await canvas.authorize(guest.user.id, 'room', rid)).toEqual({ canClear: false, canWrite: false });
      expect((await canvas.getState('room', rid)).strokes.map((x) => x.strokeId)).toEqual([sid(1)]);
      // strangers are still FORBIDDEN, closed or not
      await expect(canvas.authorize(stranger.user.id, 'room', rid)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(canvas.authorize(stranger.user.id, 'room', rid, { write: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      // writes: the stroke-end check and clear
      for (const u of [host, guest]) await expect(canvas.authorize(u.user.id, 'room', rid, { write: true })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Room is closed' });
      await expect(canvas.clearAs(host.user.id, 'room', rid)).rejects.toMatchObject({ code: 'CONFLICT', message: 'Room is closed' });
      await expect(canvas.clearAs(guest.user.id, 'room', rid)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect((await canvas.getState('room', rid)).epoch).toBe(0); // the failed clears changed nothing
      expect((await canvas.getState('room', rid)).strokes).toHaveLength(1);
    });
  }
  it('room lobby and running: canWrite true; { write: true } passes; the host can clear in both', async () => {
    const [host, guest] = await Promise.all([1, 2].map(() => registerUser(ctx.http)));
    await befriend(ctx.http, host, guest);
    const { room } = await focus.createRoom(host.user.id, { title: 'Open', durationSec: 600, inviteUserIds: [guest.user.id] });
    const rid = String(room._id ?? room.id);
    await focus.joinRoom(guest.user.id, rid);
    for (const status of ['lobby', 'running']) {
      await FocusRoom.updateOne({ _id: rid }, { $set: { status } });
      expect(await canvas.authorize(guest.user.id, 'room', rid, { write: true })).toEqual({ canClear: false, canWrite: true });
      expect(await canvas.authorize(host.user.id, 'room', rid, { write: true })).toEqual({ canClear: true, canWrite: true });
      await expect(canvas.clearAs(host.user.id, 'room', rid)).resolves.toMatchObject({ epoch: expect.any(Number) });
    }
  });
});
