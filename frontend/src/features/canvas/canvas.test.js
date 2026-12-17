import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createCanvasController } from './CanvasController.js';
import { applyRemote, collaborators, emptyState, replaceState } from './model.js';
import { canClear, canDraw } from './permissions.js';
import { fitRatio } from './render.js';
import { CANVAS_RATIO, REMOTE_STALE_MS } from './constants.js';

const OWNER = { ownerType: 'conversation', ownerId: 'c1' };
const stroke = (id, seq, extra = {}) => ({ strokeId: id, authorId: 'u2', seq, tool: 'pen', color: '#E2724A', size: 6, points: [0.1, 0.1, 0.2, 0.2], ...extra });

function setup({ joinData = { strokes: [], seq: 0, epoch: 1 }, connected = true } = {}) {
  const handlers = {};
  const sent = [];
  let clock = 1_000_000;
  let n = 0;
  const onError = vi.fn();
  const send = vi.fn(async (type, payload, opts) => {
    sent.push({ type, payload, id: opts?.id });
    if (type === 'CANVAS_JOIN') return typeof joinData === 'function' ? joinData() : joinData;
    if (type === 'CANVAS_CLEAR') return { epoch: 9 };
    return undefined;
  });
  const subscribe = (type, fn) => { (handlers[type] ||= new Set()).add(fn); return () => handlers[type].delete(fn); };
  const c = createCanvasController({ ...OWNER, meId: 'u1', send, subscribe, uuid: () => `id-${String(++n).padStart(8, '0')}`, now: () => clock, onError });
  c.start();
  const fire = (type, payload) => [...(handlers[type] || [])].forEach((fn) => fn(payload));
  const api = {
    c, sent, send, fire, onError,
    tick: (ms) => { clock += ms; },
    state: () => c.getSnapshot().state,
    phase: () => c.getSnapshot().phase,
    frames: (phase) => sent.filter((s) => s.type === 'CANVAS_UPDATE' && (!phase || s.payload.phase === phase)),
    join: async () => { c.setConnected(true); await vi.waitFor(() => expect(c.getSnapshot().phase).toBe('ready')); },
  };
  if (connected) api.c.setConnected(false);
  return api;
}
const remote = (phase, id, points, extra = {}) => ({ ...OWNER, userId: 'u2', strokeId: id, phase, tool: 'pen', color: '#E2724A', size: 6, points, ...extra });

describe('canvas replay (join / CANVAS_STATE)', () => {
  it('JOIN sends owner, then replaces state sorted by seq (gaps are fine)', async () => {
    const t = setup({ joinData: { strokes: [stroke('bbbbbbbb', 7), stroke('aaaaaaaa', 2), stroke('cccccccc', 30)], seq: 30, epoch: 4 } });
    await t.join();
    expect(t.sent[0]).toMatchObject({ type: 'CANVAS_JOIN', payload: OWNER });
    expect(t.state().strokes.map((s) => s.strokeId)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
    expect(t.state()).toMatchObject({ epoch: 4, seq: 30 });
  });
  it('CANVAS_STATE for this canvas replaces local state; for another canvas it is ignored', async () => {
    const t = setup();
    await t.join();
    t.fire('CANVAS_STATE', { ...OWNER, strokes: [stroke('aaaaaaaa', 1)], seq: 1, epoch: 1 });
    expect(t.state().strokes).toHaveLength(1);
    t.fire('CANVAS_STATE', { ownerType: 'room', ownerId: 'c1', strokes: [], seq: 0, epoch: 1 });
    t.fire('CANVAS_UPDATED', { ownerType: 'conversation', ownerId: 'other', userId: 'u2', strokeId: 'zzzzzzzz', phase: 'start', tool: 'pen', color: '#E2724A', size: 6, points: [0, 0] });
    expect(t.state().strokes).toHaveLength(1);
    expect(Object.keys(t.state().inflight)).toHaveLength(0);
  });
  it('a failed JOIN surfaces the message', async () => {
    const t = setup({ joinData: () => { throw Object.assign(new Error('You are not a member'), { code: 'FORBIDDEN' }); } });
    t.c.setConnected(true);
    await vi.waitFor(() => expect(t.phase()).toBe('error'));
    expect(t.c.getSnapshot().error).toBe('You are not a member');
  });
});

describe('remote strokes', () => {
  it('start, move and end build a committed stroke; a duplicate end for a held strokeId is ignored', async () => {
    const t = setup();
    await t.join();
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.1, 0.1]));
    t.fire('CANVAS_UPDATED', remote('move', 'strk0001', [0.2, 0.2, 0.3, 0.3]));
    expect(t.state().inflight.strk0001.points).toEqual([0.1, 0.1, 0.2, 0.2, 0.3, 0.3]);
    t.fire('CANVAS_UPDATED', remote('end', 'strk0001', []));
    expect(t.state().strokes).toHaveLength(1);
    expect(t.state().strokes[0].points).toHaveLength(6);
    t.fire('CANVAS_UPDATED', remote('end', 'strk0001', [0.9, 0.9]));
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.5, 0.5]));
    expect(t.state().strokes).toHaveLength(1);
    expect(t.state().strokes[0].points).toHaveLength(6);
    expect(Object.keys(t.state().inflight)).toHaveLength(0);
  });
  it('a stroke already in the replayed state ignores its relayed end', async () => {
    const t = setup({ joinData: { strokes: [stroke('aaaaaaaa', 1)], seq: 1, epoch: 1 } });
    await t.join();
    t.fire('CANVAS_UPDATED', remote('end', 'aaaaaaaa', [0.5, 0.5]));
    expect(t.state().strokes).toHaveLength(1);
    expect(t.state().strokes[0].points).toEqual([0.1, 0.1, 0.2, 0.2]);
  });
  it('shape frames replace the previous frame; the end frame is the stored stroke', () => {
    let s = emptyState();
    const f = (phase, points) => ({ userId: 'u2', strokeId: 'shape001', phase, tool: 'rect', color: '#5B8FB9', size: 4, points });
    s = applyRemote(s, f('start', [0.1, 0.1, 0.1, 0.1]), 0);
    s = applyRemote(s, f('move', [0.1, 0.1, 0.4, 0.5]), 1);
    expect(s.inflight.shape001.points).toEqual([0.1, 0.1, 0.4, 0.5]);
    s = applyRemote(s, f('end', [0.1, 0.1, 0.6, 0.7]), 2);
    expect(s.strokes[0].points).toEqual([0.1, 0.1, 0.6, 0.7]);
  });
  it('drops a remote in-flight stroke after 10 s without a frame, but keeps it just under, and a frame refreshes the timer', async () => {
    const t = setup();
    await t.join();
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.1, 0.1]));
    t.tick(REMOTE_STALE_MS - 100); t.c.sweep();
    expect(t.state().inflight.strk0001).toBeDefined();
    t.fire('CANVAS_UPDATED', remote('move', 'strk0001', [0.2, 0.2]));
    t.tick(REMOTE_STALE_MS - 100); t.c.sweep();
    expect(t.state().inflight.strk0001).toBeDefined();
    t.tick(200); t.c.sweep();
    expect(t.state().inflight.strk0001).toBeUndefined();
    expect(t.state().strokes).toHaveLength(0); // never stored
  });
  it('collaborator dot only while they draw, at the last point of their frames', async () => {
    const t = setup();
    await t.join();
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.1, 0.1]));
    t.fire('CANVAS_UPDATED', remote('move', 'strk0001', [0.25, 0.75]));
    expect(collaborators(t.state())).toEqual([{ userId: 'u2', strokeId: 'strk0001', x: 0.25, y: 0.75 }]);
    t.fire('CANVAS_UPDATED', remote('end', 'strk0001', []));
    expect(collaborators(t.state())).toEqual([]);
  });
});

describe('own drawing', () => {
  const style = { tool: 'pen', color: '#E2724A', size: 6 };
  it('sends start at once, batches moves at >= 60 ms in <= 100-point frames, then end at once (flat normalized numbers)', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await vi.waitFor(() => {}); t.c.setConnected(true); await vi.advanceTimersByTimeAsync(0);
      expect(t.phase()).toBe('ready');
      t.c.begin(style, 0.1, 0.2);
      expect(t.frames('start')).toHaveLength(1);
      expect(t.frames('start')[0].payload).toMatchObject({ ...OWNER, tool: 'pen', color: '#E2724A', size: 6, points: [0.1, 0.2] });
      for (let i = 1; i <= 250; i++) t.c.extend(0.1 + i / 1000, 0.2);
      expect(t.frames('move')).toHaveLength(0); // nothing before the batch window
      await vi.advanceTimersByTimeAsync(59);
      expect(t.frames('move')).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      const moves = t.frames('move');
      expect(moves.map((m) => m.payload.points.length / 2)).toEqual([100, 100, 50]);
      expect(moves.every((m) => m.payload.points.every((n) => typeof n === 'number' && n >= 0 && n <= 1))).toBe(true);
      t.c.extend(0.9, 0.9);
      const id = t.c.end();
      expect(id).toBeTruthy();
      expect(t.frames('move')).toHaveLength(4); // buffered point flushed before end
      const endFrame = t.frames('end')[0];
      expect(endFrame.payload.points).toEqual([]);
      expect(t.sent.at(-1)).toBe(endFrame); // end is the last frame
      expect(endFrame.payload.strokeId).toBe(t.frames('start')[0].payload.strokeId);
    } finally { vi.useRealTimers(); }
  });
  it('shapes send [x0,y0,x1,y1] and end carries the final frame', async () => {
    const t = setup();
    await t.join();
    t.c.begin({ tool: 'ellipse', color: '#5B8FB9', size: 3 }, 0.2, 0.3);
    expect(t.frames('start')[0].payload.points).toEqual([0.2, 0.3, 0.2, 0.3]);
    t.c.extend(0.6, 0.7);
    t.c.end();
    expect(t.frames('end')[0].payload.points).toEqual([0.2, 0.3, 0.6, 0.7]);
    expect(t.frames('move')[0].payload.points).toEqual([0.2, 0.3, 0.6, 0.7]);
  });
  it('clamps coordinates into 0..1 and rounds to 4 decimals', async () => {
    const t = setup();
    await t.join();
    t.c.begin(style, -0.5, 1.7);
    expect(t.frames('start')[0].payload.points).toEqual([0, 1]);
    t.c.extend(0.123456789, 0.5);
    t.c.end();
    expect(t.state().strokes[0].points).toEqual([0, 1, 0.1235, 0.5]);
  });
  it('splits a stroke at 1000 points into a new stroke', async () => {
    const t = setup();
    await t.join();
    t.c.begin(style, 0, 0);
    for (let i = 1; i < 1000; i++) t.c.extend((i % 1000) / 1000, ((i * 7) % 1000) / 1000);
    expect(t.frames('end')).toHaveLength(1);
    expect(t.frames('start')).toHaveLength(2);
    expect(t.state().strokes[0].points.length / 2).toBeLessThanOrEqual(1000);
    t.c.end();
  });
  it('does not draw while not joined', () => {
    const t = setup();
    expect(t.c.begin(style, 0.1, 0.1)).toBeNull();
    expect(t.frames()).toHaveLength(0);
  });
  it('ERROR whose replyTo is my own end frame id removes my stroke and shows the message', async () => {
    const t = setup();
    await t.join();
    t.c.begin(style, 0.1, 0.1); t.c.extend(0.2, 0.2); t.c.end();
    expect(t.state().strokes).toHaveLength(1);
    const endId = t.frames('end')[0].id;
    t.fire('ERROR', { replyTo: 'someone-elses-frame', code: 'CONFLICT', message: 'nope' });
    expect(t.state().strokes).toHaveLength(1);
    expect(t.onError).not.toHaveBeenCalled();
    t.fire('ERROR', { replyTo: endId, code: 'CONFLICT', message: 'Canvas is full' });
    expect(t.state().strokes).toHaveLength(0);
    expect(t.onError).toHaveBeenCalledWith('Canvas is full');
  });
  it('shows "Room is closed" the same way', async () => {
    const t = setup();
    await t.join();
    t.c.begin(style, 0.1, 0.1); t.c.end();
    t.fire('ERROR', { replyTo: t.frames('end')[0].id, code: 'CONFLICT', message: 'Room is closed' });
    expect(t.onError).toHaveBeenCalledWith('Room is closed');
    expect(t.state().strokes).toHaveLength(0);
  });
});

describe('clear', () => {
  it('CANVAS_CLEARED discards committed, remote in-flight and own in-flight strokes', async () => {
    const t = setup({ joinData: { strokes: [stroke('aaaaaaaa', 1)], seq: 1, epoch: 1 } });
    await t.join();
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.1, 0.1]));
    t.c.begin({ tool: 'pen', color: '#E2724A', size: 6 }, 0.5, 0.5);
    expect(Object.keys(t.state().inflight)).toHaveLength(2);
    t.fire('CANVAS_CLEARED', { ...OWNER, userId: 'u2', epoch: 2 });
    expect(t.state().strokes).toEqual([]);
    expect(t.state().inflight).toEqual({});
    expect(t.state().epoch).toBe(2);
    const before = t.frames().length;
    t.c.extend(0.6, 0.6); // own pointer still down: voided stroke is dropped silently
    t.c.end();
    expect(t.frames().length).toBe(before);
    expect(t.state().strokes).toEqual([]);
    expect(t.onError).not.toHaveBeenCalled();
  });
  it('clear() sends CANVAS_CLEAR and applies the ACK epoch', async () => {
    const t = setup({ joinData: { strokes: [stroke('aaaaaaaa', 1)], seq: 1, epoch: 1 } });
    await t.join();
    await t.c.clear();
    expect(t.sent.at(-1)).toMatchObject({ type: 'CANVAS_CLEAR', payload: OWNER });
    expect(t.state()).toMatchObject({ strokes: [], epoch: 9, seq: 0 });
  });
});

describe('reconnect', () => {
  it('sends CANVAS_JOIN again on every reconnect and replaces all local state, dropping in-flight strokes', async () => {
    let call = 0;
    const t = setup({ joinData: () => (++call === 1 ? { strokes: [stroke('aaaaaaaa', 1)], seq: 1, epoch: 1 } : { strokes: [stroke('bbbbbbbb', 1), stroke('cccccccc', 2)], seq: 2, epoch: 2 }) });
    await t.join();
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.1, 0.1]));
    t.c.setConnected(false);
    expect(t.phase()).toBe('offline');
    t.c.setConnected(true);
    await vi.waitFor(() => expect(t.phase()).toBe('ready'));
    expect(t.sent.filter((s) => s.type === 'CANVAS_JOIN')).toHaveLength(2);
    expect(t.state().strokes.map((s) => s.strokeId)).toEqual(['bbbbbbbb', 'cccccccc']);
    expect(t.state().inflight).toEqual({});
    expect(t.state().epoch).toBe(2);
  });
  it('stop() sends CANVAS_LEAVE and unsubscribes', async () => {
    const t = setup();
    await t.join();
    t.c.stop();
    expect(t.sent.at(-1)).toMatchObject({ type: 'CANVAS_LEAVE', payload: OWNER });
    t.fire('CANVAS_UPDATED', remote('start', 'strk0001', [0.1, 0.1]));
    expect(t.state().inflight).toEqual({});
  });
});

describe('permissions and geometry', () => {
  const group = (role) => ({ type: 'group', members: [{ user: { id: 'u1' }, role }] });
  it('clear: group owner/admin only; direct both; room host while lobby/running', () => {
    expect(canClear({ ownerType: 'conversation', conversation: group('owner'), meId: 'u1' })).toBe(true);
    expect(canClear({ ownerType: 'conversation', conversation: group('admin'), meId: 'u1' })).toBe(true);
    expect(canClear({ ownerType: 'conversation', conversation: group('member'), meId: 'u1' })).toBe(false);
    expect(canClear({ ownerType: 'conversation', conversation: { type: 'direct', members: [{ user: { id: 'u1' }, role: 'member' }] }, meId: 'u1' })).toBe(true);
    expect(canClear({ ownerType: 'room', room: { hostId: 'u1', status: 'running' }, meId: 'u1' })).toBe(true);
    expect(canClear({ ownerType: 'room', room: { hostId: 'u2', status: 'running' }, meId: 'u1' })).toBe(false);
    expect(canClear({ ownerType: 'room', room: { hostId: 'u1', status: 'completed' }, meId: 'u1' })).toBe(false);
  });
  it('drawing is off in a completed or cancelled room', () => {
    expect(canDraw({ ownerType: 'room', room: { status: 'lobby' } })).toBe(true);
    expect(canDraw({ ownerType: 'room', room: { status: 'cancelled' } })).toBe(false);
    expect(canDraw({ ownerType: 'conversation' })).toBe(true);
  });
  it('the 4:3 ratio lives in one constant and letterboxes both ways', () => {
    expect(CANVAS_RATIO).toBeCloseTo(4 / 3);
    expect(fitRatio(800, 300)).toEqual({ width: 400, height: 300 });
    expect(fitRatio(300, 800)).toEqual({ width: 300, height: 225 });
    expect(fitRatio(0, 10)).toEqual({ width: 0, height: 0 });
  });
  it('replaceState on an empty payload gives an empty canvas', () => {
    expect(replaceState(emptyState(), {}).strokes).toEqual([]);
  });
});

beforeEach(() => {});
afterEach(() => { vi.useRealTimers(); });
