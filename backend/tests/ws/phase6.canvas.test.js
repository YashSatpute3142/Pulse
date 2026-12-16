import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { registerUser, befriend, makeDm, makeGroup, bearer } from '../helpers/app.js';
import { startWsApp, startExtra, connect, until } from './wsHelpers.js';
import * as focusService from '../../src/services/focus.service.js';
import { CanvasSession } from '../../src/models/CanvasSession.js';
import { CanvasStroke } from '../../src/models/CanvasStroke.js';
import { FocusRoom } from '../../src/models/FocusRoom.js';

// Canvas handlers (CONTRACT_DECISIONS Section C, H3, H4) against a real server, real `ws` clients and real MongoDB.
let ctx; let alice; let bob; let carol; let dave; let group; let dm;
let a1; let a2; let b1; let c1; let d1;
let n = 0;
const sid = () => `stroke-${String(++n).padStart(8, '0')}`;
const conv = (id) => ({ ownerType: 'conversation', ownerId: id });
// The group does not exist when the describe blocks are declared, so the owner is resolved lazily (spreading copies the getter values).
const G = { get ownerType() { return 'conversation'; }, get ownerId() { return group.id; } };
const upd = (c, o, strokeId, phase, points, over = {}) => c.frame('CANVAS_UPDATE', { ...o, strokeId, phase, tool: 'pen', color: '#112233', size: 4, points, ...over });
const errorFor = (c, id, ms = 2000) => c.waitFor((f) => f.type === 'ERROR' && f.payload.replyTo === id, ms);
const noErrorFor = async (c, id, ms = 300) => { await c.quiet(ms); expect(c.ofType('ERROR').filter((f) => f.payload.replyTo === id)).toHaveLength(0); };
const relayed = (c, strokeId, phase) => c.ofType('CANVAS_UPDATED').filter((f) => f.payload.strokeId === strokeId && (!phase || f.payload.phase === phase));
const join = (c, o) => c.request('CANVAS_JOIN', o);
// Draw a whole pen stroke and wait until the server has persisted it (the other side receives the relayed `end` only after persisting).
async function draw(c, other, o, strokeId, points = [0.1, 0.1, 0.2, 0.2, 0.3, 0.1]) {
  upd(c, o, strokeId, 'start', points.slice(0, 2));
  upd(c, o, strokeId, 'move', points.slice(2));
  const endId = upd(c, o, strokeId, 'end', []);
  await other.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === strokeId && f.payload.phase === 'end');
  return endId;
}

beforeAll(async () => {
  ctx = await startWsApp({ rateGroups: { canvas: { capacity: 5000, windowMs: 1000 } } }); // the 30 frames/s limit is tested separately below
  [alice, bob, carol, dave] = [await registerUser(ctx.http), await registerUser(ctx.http), await registerUser(ctx.http), await registerUser(ctx.http)];
  await befriend(ctx.http, alice, bob); await befriend(ctx.http, alice, carol);
  group = await makeGroup(ctx.http, alice, [bob, carol]); // alice owner, bob and carol members
  dm = await makeDm(ctx.http, alice, bob);
  a1 = await connect(ctx, alice); a2 = await connect(ctx, alice); b1 = await connect(ctx, bob); c1 = await connect(ctx, carol); d1 = await connect(ctx, dave);
});
afterAll(async () => { await ctx.stop(); });

describe('CANVAS_JOIN: access and state', () => {
  it('a member joins an empty canvas: ACK and CANVAS_STATE carry the same { ownerType, ownerId, strokes, seq, epoch }', async () => {
    const st = a1.nextOf('CANVAS_STATE');
    const r = await join(a1, conv(group.id));
    expect(r.type).toBe('ACK');
    expect(r.payload.data).toEqual({ ownerType: 'conversation', ownerId: group.id, strokes: [], seq: 0, epoch: 0 });
    expect((await st).payload).toEqual(r.payload.data);
    expect(ctx.wsServer.rooms.size(`canvas:conversation:${group.id}`)).toBe(1);
  });
  it('a stranger is refused (NOT_FOUND for a conversation) and is not placed in the canvas room', async () => {
    const r = await join(d1, conv(group.id));
    expect(r.type).toBe('ERROR'); expect(r.payload.code).toBe('NOT_FOUND');
    expect(ctx.wsServer.rooms.size(`canvas:conversation:${group.id}`)).toBe(1);
    expect((await join(d1, { ownerType: 'conversation', ownerId: 'a'.repeat(24) })).payload.code).toBe('NOT_FOUND');
  });
  it('bad payloads are a VALIDATION_ERROR', async () => {
    expect((await join(a1, { ownerType: 'planet', ownerId: group.id })).payload.code).toBe('VALIDATION_ERROR');
    expect((await join(a1, { ownerType: 'conversation', ownerId: 'nope' })).payload.code).toBe('VALIDATION_ERROR');
  });
  it('drawing before joining is refused with an ERROR whose replyTo is the frame id, and nothing is relayed', async () => {
    await join(a1, conv(group.id));
    const id = upd(d1, conv(group.id), sid(), 'start', [0.1, 0.1]);
    expect((await errorFor(d1, id)).payload.code).toBe('FORBIDDEN');
    await a1.quiet(200);
    expect(a1.ofType('CANVAS_UPDATED')).toHaveLength(0);
  });
});

describe('two users drawing, replay and late joiner', () => {
  const o = G;
  let s1; let s2;
  beforeAll(async () => { await join(b1, o); await join(a2, o); });

  it('every phase is relayed to the other participants (and the author\'s other tab) with userId, never to the sender', async () => {
    s1 = sid();
    const errorsBefore = a1.ofType('ERROR').length;
    upd(a1, o, s1, 'start', [0.1, 0.1]); upd(a1, o, s1, 'move', [0.2, 0.2, 0.3, 0.1]); upd(a1, o, s1, 'end', []);
    for (const c of [b1, a2]) {
      await c.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === s1 && f.payload.phase === 'end');
      expect(relayed(c, s1).map((f) => f.payload.phase)).toEqual(['start', 'move', 'end']);
      expect(relayed(c, s1, 'start')[0].payload).toMatchObject({ ...o, strokeId: s1, tool: 'pen', color: '#112233', size: 4, points: [0.1, 0.1], userId: alice.user.id });
    }
    await a1.quiet(150);
    expect(relayed(a1, s1)).toHaveLength(0);
    expect(a1.ofType('ERROR')).toHaveLength(errorsBefore); // no ACK, no error for a good frame
  });
  it('the second user draws too; strokes are stored in seq order with the author', async () => {
    s2 = sid();
    await draw(b1, a1, o, s2, [0.5, 0.5, 0.6, 0.6]);
    const st = (await join(c1, o)).payload.data;
    expect(st.strokes.map((s) => [s.strokeId, s.authorId, s.seq])).toEqual([[s1, alice.user.id, 1], [s2, bob.user.id, 2]]);
    expect(st.strokes[0]).toMatchObject({ tool: 'pen', color: '#112233', size: 4, points: [0.1, 0.1, 0.2, 0.2, 0.3, 0.1] });
    expect(st.seq).toBe(2);
  });
  it('a late joiner replays everything in order; leaving and rejoining gives the same state', async () => {
    const late = await connect(ctx, carol);
    const st = (await join(late, o)).payload.data;
    expect(st.strokes.map((s) => s.strokeId)).toEqual([s1, s2]);
    const before = ctx.wsServer.rooms.size(`canvas:conversation:${group.id}`);
    await late.request('CANVAS_LEAVE', o);
    expect(ctx.wsServer.rooms.size(`canvas:conversation:${group.id}`)).toBe(before - 1);
    expect((await join(late, o)).payload.data.strokes.map((s) => s.strokeId)).toEqual([s1, s2]);
  });
  it('a retried end is acknowledged silently (no error, no second stroke, no second relay)', async () => {
    const id = sid();
    await draw(a1, b1, o, id);
    const before = relayed(b1, id, 'end').length;
    const e = upd(a1, o, id, 'end', []);
    await noErrorFor(a1, e);
    expect(relayed(b1, id, 'end')).toHaveLength(before);
    expect(await CanvasStroke.countDocuments({ strokeId: id })).toBe(1);
  });
});

describe('stroke rules', () => {
  const o = G;
  beforeAll(async () => { await join(a1, o); await join(b1, o); });

  it('shape tools store the LAST frame\'s four numbers', async () => {
    const id = sid();
    const shape = (phase, points) => upd(a1, o, id, phase, points, { tool: 'rect' });
    shape('start', [0.1, 0.1, 0.1, 0.1]); shape('move', [0.1, 0.1, 0.5, 0.5]); shape('move', [0.1, 0.1, 0.6, 0.7]); shape('end', []);
    await b1.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === id && f.payload.phase === 'end');
    const st = (await join(c1, o)).payload.data;
    expect(st.strokes.find((s) => s.strokeId === id)).toMatchObject({ tool: 'rect', points: [0.1, 0.1, 0.6, 0.7] });
  });
  it('an end frame that carries points adds them; the eraser needs no colour', async () => {
    const id = sid();
    upd(a1, o, id, 'start', [0.1, 0.1], { tool: 'eraser', color: undefined });
    upd(a1, o, id, 'end', [0.2, 0.2], { tool: 'eraser', color: undefined });
    await b1.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === id && f.payload.phase === 'end');
    expect((await join(c1, o)).payload.data.strokes.find((s) => s.strokeId === id)).toMatchObject({ tool: 'eraser', color: null, points: [0.1, 0.1, 0.2, 0.2] });
  });
  it('invalid frames get an ERROR with replyTo = the frame id and are not relayed', async () => {
    const bad = [
      ['pen without a colour', (id) => upd(a1, o, id, 'start', [0.1, 0.1], { color: undefined })],
      ['bad colour', (id) => upd(a1, o, id, 'start', [0.1, 0.1], { color: 'red' })],
      ['size 0', (id) => upd(a1, o, id, 'start', [0.1, 0.1], { size: 0 })],
      ['size 33', (id) => upd(a1, o, id, 'start', [0.1, 0.1], { size: 33 })],
      ['coordinate above 1', (id) => upd(a1, o, id, 'start', [0.1, 1.5])],
      ['odd number of coordinates', (id) => upd(a1, o, id, 'start', [0.1, 0.2, 0.3])],
      ['empty points on start', (id) => upd(a1, o, id, 'start', [])],
      ['more than 100 points in a frame', (id) => upd(a1, o, id, 'start', Array(202).fill(0.5))],
      ['a rect with six numbers', (id) => upd(a1, o, id, 'start', [0, 0, 1, 1, 0, 0], { tool: 'rect' })],
      ['unknown tool', (id) => upd(a1, o, id, 'start', [0.1, 0.1], { tool: 'spray' })],
      ['bad strokeId', () => upd(a1, o, 'x', 'start', [0.1, 0.1])],
      ['move for a stroke that was never started', (id) => upd(a1, o, id, 'move', [0.1, 0.1])],
    ];
    const ids = [];
    for (const [, send] of bad) ids.push(send(sid()));
    for (const [i, id] of ids.entries()) expect((await errorFor(a1, id)).payload.code, bad[i][0]).toBe('VALIDATION_ERROR');
    await b1.quiet(150);
    expect(b1.ofType('CANVAS_UPDATED').filter((f) => f.payload.userId === alice.user.id && f.payload.points?.length === 202)).toHaveLength(0);
  });
  it('a stroke cannot change tool or size mid-way, and cannot exceed 1000 points', async () => {
    const id = sid();
    upd(a1, o, id, 'start', [0.1, 0.1]);
    const e1 = upd(a1, o, id, 'move', [0.2, 0.2], { size: 9 });
    expect((await errorFor(a1, e1)).payload.code).toBe('VALIDATION_ERROR');
    const big = sid();
    upd(a1, o, big, 'start', [0.1, 0.1]);
    const moves = [];
    for (let i = 0; i < 11; i += 1) moves.push(upd(a1, o, big, 'move', Array(200).fill(0.5))); // 1 + 100 per move: the 10th move passes 1000 points
    expect((await errorFor(a1, moves[9])).payload.code).toBe('VALIDATION_ERROR');
    await noErrorFor(a1, moves[10]); // the stroke is void now: later frames are dropped silently
    const fin = upd(a1, o, big, 'end', []);
    await noErrorFor(a1, fin); // a voided stroke is dropped silently
    expect(await CanvasStroke.countDocuments({ strokeId: big })).toBe(0);
  });
});

describe('clear', () => {
  const o = G;
  beforeAll(async () => { await join(a1, o); await join(b1, o); await join(c1, o); });

  it('a plain member cannot clear (FORBIDDEN) and nothing is broadcast', async () => {
    const before = c1.ofType('CANVAS_CLEARED').length;
    const r = await b1.request('CANVAS_CLEAR', o);
    expect(r.payload.code).toBe('FORBIDDEN');
    await c1.quiet(150);
    expect(c1.ofType('CANVAS_CLEARED')).toHaveLength(before);
  });
  it('the group owner clears: ACK { epoch }, CANVAS_CLEARED { ownerType, ownerId, userId, epoch } to everyone in the canvas room, state is empty at the new epoch', async () => {
    const pb = b1.nextOf('CANVAS_CLEARED'); const pa = a1.nextOf('CANVAS_CLEARED');
    const r = await a1.request('CANVAS_CLEAR', o);
    expect(r.type).toBe('ACK'); expect(r.payload.data).toEqual({ epoch: 1 });
    for (const f of [await pb, await pa]) expect(f.payload).toEqual({ ...o, userId: alice.user.id, epoch: 1 });
    const st = (await join(b1, o)).payload.data;
    expect(st).toMatchObject({ strokes: [], seq: 0, epoch: 1 });
    expect(await CanvasStroke.countDocuments({ sessionId: (await CanvasSession.findOne({ ownerId: group.id }))._id })).toBe(0);
  });
  it('a stroke that was still being drawn during a clear is dropped silently: no error, not stored, its later frames are not relayed', async () => {
    const id = sid();
    upd(b1, o, id, 'start', [0.1, 0.1]);
    await a1.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === id && f.payload.phase === 'start');
    await a1.request('CANVAS_CLEAR', o);
    await b1.waitFor((f) => f.type === 'CANVAS_CLEARED' && f.payload.epoch === 2);
    upd(b1, o, id, 'move', [0.2, 0.2]);
    const e = upd(b1, o, id, 'end', []);
    await noErrorFor(b1, e, 400);
    expect(relayed(a1, id, 'move')).toHaveLength(0);
    expect(relayed(a1, id, 'end')).toHaveLength(0);
    expect(await CanvasStroke.countDocuments({ strokeId: id })).toBe(0);
    expect((await join(c1, o)).payload.data).toMatchObject({ strokes: [], seq: 0, epoch: 2 });
  });
  it('the service race path also drops: a stroke started in an older epoch than the canvas now has (other server instance / lost buffer)', async () => {
    // Simulates a clear that this process did not see: bump the epoch directly while the stroke is buffered.
    const id = sid();
    upd(b1, o, id, 'start', [0.1, 0.1]);
    await a1.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === id && f.payload.phase === 'start');
    await CanvasSession.updateOne({ ownerType: 'conversation', ownerId: group.id }, { $inc: { epoch: 1 }, $set: { seq: 0 } });
    const e = upd(b1, o, id, 'end', []);
    await noErrorFor(b1, e, 400);
    expect(await CanvasStroke.countDocuments({ strokeId: id })).toBe(0);
    expect(relayed(a1, id, 'end')).toHaveLength(0);
  });
  it('in a direct conversation both members can use the canvas and either may clear it (CONTRACT_DECISIONS I3); a stranger cannot', async () => {
    const o2 = conv(dm.id);
    await join(a1, o2); await join(b1, o2);
    const id = sid();
    await draw(a1, b1, o2, id);
    expect((await join(c1, o2)).payload.code).toBe('NOT_FOUND'); // carol is not in the DM
    const pb = b1.nextOf('CANVAS_CLEARED');
    const r = await a1.request('CANVAS_CLEAR', o2);
    expect(r.type).toBe('ACK'); expect(r.payload.data).toEqual({ epoch: 1 });
    expect((await pb).payload).toMatchObject({ ...o2, userId: alice.user.id, epoch: 1 });
    expect((await b1.request('CANVAS_CLEAR', o2)).payload.data).toEqual({ epoch: 2 }); // the other member too
    expect((await d1.request('CANVAS_CLEAR', o2)).payload.code).toBe('NOT_FOUND');
  });
});

describe('full canvas', () => {
  it('the 2000th stroke is stored; the next one is an ERROR CONFLICT "Canvas is full" with replyTo = the end frame id', async () => {
    const g = await makeGroup(ctx.http, alice, [bob, carol]); const o = conv(g.id);
    await join(a1, o); await join(b1, o);
    await CanvasSession.updateOne({ ownerType: 'conversation', ownerId: g.id }, { $set: { seq: 1999 } });
    await draw(a1, b1, o, sid());
    const id = sid();
    upd(a1, o, id, 'start', [0.1, 0.1]);
    const endId = upd(a1, o, id, 'end', []);
    const e = await errorFor(a1, endId);
    expect(e.payload).toMatchObject({ code: 'CONFLICT', message: 'Canvas is full' });
    expect(relayed(b1, id, 'end')).toHaveLength(0);
    expect(await CanvasStroke.countDocuments({ strokeId: id })).toBe(0);
  });
});

describe('room canvas: access, closed room, leaving', () => {
  let host; let member; let outsider; let h1; let m1; let x1; let room; let o;
  beforeAll(async () => {
    [host, member, outsider] = [await registerUser(ctx.http), await registerUser(ctx.http), await registerUser(ctx.http)];
    await befriend(ctx.http, host, member);
    [h1, m1, x1] = [await connect(ctx, host), await connect(ctx, member), await connect(ctx, outsider)];
    room = (await h1.request('ROOM_CREATE', { title: 'Sketch', durationSec: 1500, inviteUserIds: [member.user.id] })).payload.data.room;
    o = { ownerType: 'room', ownerId: room.id };
    await h1.request('ROOM_JOIN', { roomId: room.id }); await m1.request('ROOM_JOIN', { roomId: room.id });
  });

  it('the host and a participant may use it; a stranger gets FORBIDDEN', async () => {
    expect((await join(h1, o)).type).toBe('ACK');
    expect((await join(m1, o)).type).toBe('ACK');
    const r = await join(x1, o);
    expect(r.payload.code).toBe('FORBIDDEN');
    expect(ctx.wsServer.rooms.size(`canvas:room:${room.id}`)).toBe(2);
    const id = sid();
    await draw(m1, h1, o, id);
    expect((await join(h1, o)).payload.data.strokes.map((s) => s.strokeId)).toContain(id);
  });
  it('only the host clears a room canvas', async () => {
    expect((await m1.request('CANVAS_CLEAR', o)).payload.code).toBe('FORBIDDEN');
    expect((await h1.request('CANVAS_CLEAR', o)).payload.data).toEqual({ epoch: 1 });
  });
  it('once the room is completed or cancelled, reading still works but a stroke end is an ERROR CONFLICT "Room is closed" and the host\'s clear is refused', async () => {
    const id = sid();
    upd(m1, o, id, 'start', [0.1, 0.1]);
    await h1.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.strokeId === id && f.payload.phase === 'start');
    await FocusRoom.updateOne({ _id: room.id }, { $set: { status: 'completed' } });
    const endId = upd(m1, o, id, 'end', []);
    expect((await errorFor(m1, endId)).payload).toMatchObject({ code: 'CONFLICT', message: 'Room is closed' });
    expect(relayed(h1, id, 'end')).toHaveLength(0);
    expect((await h1.request('CANVAS_CLEAR', o)).payload).toMatchObject({ code: 'CONFLICT', message: 'Room is closed' });
    expect((await join(m1, o)).type).toBe('ACK'); // read access stays
  });
  it('leaving the room removes the user\'s sockets from its canvas room', async () => {
    await FocusRoom.updateMany({ hostId: host.user.id, status: { $in: ['lobby', 'running'] } }, { $set: { status: 'cancelled' } }); // setup: the service allows 3 open rooms per host
    const rm = (await h1.request('ROOM_CREATE', { title: 'Sketch 3', durationSec: 1500, inviteUserIds: [member.user.id] })).payload.data.room;
    const o2 = { ownerType: 'room', ownerId: rm.id };
    await m1.request('ROOM_JOIN', { roomId: rm.id }); await join(m1, o2);
    expect(ctx.wsServer.rooms.size(`canvas:room:${rm.id}`)).toBe(1);
    expect((await m1.request('ROOM_LEAVE', { roomId: rm.id })).type).toBe('ACK');
    expect(ctx.wsServer.rooms.size(`canvas:room:${rm.id}`)).toBe(0);
    const id = sid();
    const f = upd(m1, o2, id, 'start', [0.1, 0.1]);
    expect((await errorFor(m1, f)).payload.code).toBe('FORBIDDEN');
    expect((await join(m1, o2)).payload.code).toBe('FORBIDDEN'); // no longer an active participant
  });
});

describe('a participant who leaves a room over HTTP (service event room:membership)', () => {
  it('is taken out of focus:<id> and canvas:room:<id>, and can no longer relay start or move', async () => {
    const [host, member] = [await registerUser(ctx.http), await registerUser(ctx.http)];
    await befriend(ctx.http, host, member);
    const [h1, m1, m2] = [await connect(ctx, host), await connect(ctx, member), await connect(ctx, member)];
    const room = (await h1.request('ROOM_CREATE', { title: 'Leave test', durationSec: 1500, inviteUserIds: [member.user.id] })).payload.data.room;
    const o = { ownerType: 'room', ownerId: room.id };
    await h1.request('ROOM_JOIN', { roomId: room.id }); await m1.request('ROOM_JOIN', { roomId: room.id }); await m2.request('ROOM_JOIN', { roomId: room.id });
    await join(h1, o); await join(m1, o); await join(m2, o);
    const before = upd(m1, o, sid(), 'start', [0.1, 0.1]);
    await h1.waitFor((f) => f.type === 'CANVAS_UPDATED' && f.payload.points?.[0] === 0.1);
    void before;
    expect(ctx.wsServer.rooms.size(`canvas:room:${room.id}`)).toBe(3);
    // No HTTP route calls it yet; the service is the path any HTTP handler will take, and it is what emits the event.
    const r = await focusService.leaveRoom(member.user.id, room.id);
    expect(r.left).toBe(true);
    expect(await until(() => ctx.wsServer.rooms.size(`canvas:room:${room.id}`) === 1)).toBe(true);
    expect(ctx.wsServer.rooms.size(`focus:${room.id}`)).toBe(1); // only the host's socket is left
    for (const c of [m1, m2]) {
      const f = upd(c, o, sid(), 'start', [0.3, 0.3]);
      expect((await errorFor(c, f)).payload.code).toBe('FORBIDDEN');
    }
    await h1.quiet(200);
    expect(h1.ofType('CANVAS_UPDATED').filter((f) => f.payload.points?.[0] === 0.3)).toHaveLength(0);
    expect((await join(m1, o)).payload.code).toBe('FORBIDDEN');
  });
});

describe('leaving a conversation removes the socket from its canvas', () => {
  it('after the member is removed, the socket is out of the canvas room and can no longer draw or join', async () => {
    const g = await makeGroup(ctx.http, alice, [bob, carol]); const o = conv(g.id);
    await join(c1, o); await join(a1, o);
    expect(ctx.wsServer.rooms.size(`canvas:conversation:${g.id}`)).toBe(2);
    const rm = await ctx.http().delete(`/api/v1/conversations/${g.id}/members/${carol.user.id}`).set(bearer(alice.accessToken));
    expect(rm.status).toBeLessThan(300);
    await c1.waitFor((f) => f.type === 'CONVERSATION_REMOVED');
    expect(ctx.wsServer.rooms.size(`canvas:conversation:${g.id}`)).toBe(1);
    const id = upd(c1, o, sid(), 'start', [0.1, 0.1]);
    expect((await errorFor(c1, id)).payload.code).toBe('FORBIDDEN');
    expect((await join(c1, o)).payload.code).toBe('NOT_FOUND');
  });
});

describe('rate limit (30 frames/s sustained, burst 40, protocol Section 4)', () => {
  it('a flood of canvas frames is cut off: only the burst of 40 is relayed, extra frames get no reply, and abuse closes the socket with 1008', async () => {
    const ctx2 = await startExtra(ctx); // default rate groups
    try {
      const g = await makeGroup(ctx.http, alice, [bob, carol]); const o = conv(g.id);
      const f = await connect(ctx2, alice); const w = await connect(ctx2, bob);
      await join(f, o); await join(w, o);
      for (let i = 0; i < 120; i += 1) upd(f, o, sid(), 'start', [0.1, 0.1]);
      expect((await f.closed())?.code).toBe(1008);
      const got = w.ofType('CANVAS_UPDATED').length;
      expect(got).toBeGreaterThanOrEqual(35); expect(got).toBeLessThanOrEqual(60); // the burst of 40 (plus a little refill), not 120
    } finally { await ctx2.stop(); }
  });
});

describe('canvas rate bucket (unit, injected clock)', () => {
  it('allows a burst of 40, then 30 per second sustained, and flags abuse on the third rejection within 60 s', async () => {
    const { createRateLimiter } = await import('../../src/ws/rateLimiter.js');
    let t = 1_000_000; const rl = createRateLimiter({ now: () => t });
    for (let i = 0; i < 40; i += 1) expect(rl.take('CANVAS_UPDATE').ok, `burst ${i}`).toBe(true);
    expect(rl.take('CANVAS_UPDATE')).toEqual({ ok: false, abusive: false });          // 41st
    t += 1000;                                                                          // one second refills 30 tokens (not 40)
    let ok = 0; for (let i = 0; i < 40; i += 1) if (rl.take('CANVAS_UPDATE').ok) ok += 1;
    expect(ok).toBe(30);
    expect(rl.take('CANVAS_UPDATE').abusive).toBe(true);                               // 3rd rejection inside 60 s (41st, 31st..., this one)
    // sustained: 30 frames every second for 10 s never trips the limit
    t += 60_000; const rl2 = createRateLimiter({ now: () => t });
    for (let s = 0; s < 10; s += 1) { for (let i = 0; i < 30; i += 1) expect(rl2.take('CANVAS_UPDATE').ok).toBe(true); t += 1000; }
  });
});
