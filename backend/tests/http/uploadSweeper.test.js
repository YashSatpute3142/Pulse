// INTEGRATION (real MongoDB; storage adapter faked). Covers jobs/uploadSweeper.js: unused rule, orphan rule, failure/retry, races.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestApp, resetDb, registerUser, befriend, makeDm, bearer, createFakeStorage, mongoose } from '../helpers/app.js';
import { Upload, UPLOAD_UNUSED_TTL_SEC } from '../../src/models/Upload.js';
import { Message } from '../../src/models/Message.js';
import { setStorage } from '../../src/services/storage/index.js';
import { claimAttachments } from '../../src/services/attachment.service.js';
import * as svc from '../../src/services/message.service.js';
import { createUploadSweeper, SWEEPER_DEFAULTS } from '../../src/jobs/uploadSweeper.js';

let t; let storage; let logs;
const http = () => t.http();
const HOUR = 3600_000;
const TTL_MS = UPLOAD_UNUSED_TTL_SEC * 1000;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await t.stop(); });
beforeEach(async () => { await resetDb(); storage = createFakeStorage(); setStorage(storage); logs = []; });

const logger = () => ({ info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]), error: (...a) => logs.push(['error', ...a]) });
const sweeper = (o = {}) => createUploadSweeper({ logger: logger(), ...o });
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const upload = async (u) => (await http().post('/api/v1/uploads').set(bearer(u.accessToken)).attach('file', png(), 'p.png')).body.data;
const row = (att) => Upload.findOne({ url: att.url }).lean();
/** Pretend the upload happened `hours` ago (createdAt is immutable through Mongoose, so write through the driver). */
const age = (att, hours) => Upload.collection.updateOne({ url: att.url }, { $set: { createdAt: new Date(Date.now() - hours * HOUR), expiresAt: new Date(Date.now() - hours * HOUR + TTL_MS) } });
let n = 0;
async function setup() {
  const [a, b] = await Promise.all([registerUser(http), registerUser(http)]);
  await befriend(http, a, b);
  return { a, b, dm: await makeDm(http, a, b) };
}
const send = (u, dm, attachments) => svc.sendMessage(u.user.id, { conversationId: dm.id, clientId: `sweep-key-${Date.now()}-${n += 1}`, text: '', attachments });

describe('construction', () => {
  it('refuses a cutoff that is not shorter than the 48 h TTL backstop', () => {
    expect(() => createUploadSweeper({ unusedAfterMs: TTL_MS })).toThrow(/shorter/);
    expect(SWEEPER_DEFAULTS.unusedAfterMs).toBe(24 * HOUR);
    expect(SWEEPER_DEFAULTS.unusedAfterMs).toBeLessThan(TTL_MS);
    expect(SWEEPER_DEFAULTS.intervalMs).toBe(HOUR);
  });
});

describe('Rule A: unused uploads older than 24 h', () => {
  it('destroys the file THEN deletes the row; leaves young, used and other users\' rows alone', async () => {
    const { a, b, dm } = await setup();
    const [old, young, borderline, used, otherOld] = [await upload(a), await upload(a), await upload(a), await upload(a), await upload(b)];
    await send(a, dm, [used]);
    await age(old, 25); await age(otherOld, 30); await age(borderline, 23); await age(used, 60); await age(young, 1);
    const stats = await sweeper().runOnce();
    expect(stats).toMatchObject({ unusedDestroyed: 2, failed: 0, skipped: null });
    expect(storage.destroyed.map((d) => d.publicId).sort()).toEqual([(await Upload.countDocuments({}), storage.uploaded[0].publicId), storage.uploaded[4].publicId].sort());
    expect(await row(old)).toBeNull();
    expect(await row(otherOld)).toBeNull();
    expect(await row(young)).not.toBeNull();
    expect(await row(borderline)).not.toBeNull(); // 23 h: not yet
    expect((await row(used)).usedAt).toBeTruthy(); // used rows are kept, however old
    expect(storage.destroyed.some((d) => d.publicId === storage.uploaded[3].publicId)).toBe(false);
  });

  it('handles more rows than one batch', async () => {
    const { a } = await setup();
    const atts = [];
    for (let i = 0; i < 7; i += 1) atts.push(await upload(a));
    for (const x of atts) await age(x, 26);
    const stats = await sweeper({ batch: 3 }).runOnce();
    expect(stats.unusedDestroyed).toBe(7);
    expect(await Upload.countDocuments({})).toBe(0);
  });

  it('storage failure: nothing is lost, the row stays claimable and is retried (and finished) next run; the run never throws', async () => {
    const { a, dm } = await setup();
    const att = await upload(a);
    await age(att, 25);
    storage.failDestroy = true;
    const sw = sweeper();
    const s1 = await sw.runOnce();
    expect(s1).toMatchObject({ unusedDestroyed: 0, failed: 1 });
    const r = await row(att);
    expect(r).not.toBeNull();
    expect(r.usedAt).toBeNull();                                   // claim released
    expect(r.expiresAt.getTime()).toBe(r.createdAt.getTime() + TTL_MS); // backstop restored
    expect(logs.some((l) => l[0] === 'warn')).toBe(true);
    expect((await send(a, dm, [att])).message.type).toBe('image'); // still usable by its owner meanwhile
    // a second file, healthy storage next hour
    const att2 = await upload(a);
    await age(att2, 25);
    storage.failDestroy = false;
    const s2 = await sw.runOnce();
    expect(s2).toMatchObject({ unusedDestroyed: 1, failed: 0 });
    expect(await row(att2)).toBeNull();
  });

  it('a storage adapter that throws is treated as a failure, not a crash', async () => {
    const { a } = await setup();
    const att = await upload(a);
    await age(att, 25);
    storage.destroy = async () => { throw new Error('boom'); };
    expect(await sweeper().runOnce()).toMatchObject({ unusedDestroyed: 0, failed: 1 });
    expect((await row(att)).usedAt).toBeNull();
  });

  it('with no storage configured it skips quietly', async () => {
    const stats = await sweeper({ getStorage: () => null }).runOnce();
    expect(stats.skipped).toBe('no storage configured');
  });

  it('RACE: a message claiming an old file while the sweeper runs => never both (a sent message never loses its file)', async () => {
    const { a, dm } = await setup();
    for (let i = 0; i < 15; i += 1) {
      storage.destroyed.length = 0;
      const att = await upload(a);
      await age(att, 25);
      const pid = (await row(att)).publicId;
      const [msg, sweep] = await Promise.allSettled([send(a, dm, [att]), sweeper().runOnce()]);
      expect(sweep.status).toBe('fulfilled');
      const destroyed = storage.destroyed.some((d) => d.publicId === pid);
      if (msg.status === 'fulfilled') {
        expect(destroyed).toBe(false);                 // message won: file intact
        expect((await row(att)).usedAt).toBeTruthy();
        expect(await Message.countDocuments({ _id: msg.value.message.id })).toBe(1);
      } else {
        expect(msg.reason.code).toBe('FORBIDDEN');     // sweeper won: file gone and the send was refused
        expect(destroyed).toBe(true);
        expect(await row(att)).toBeNull();
      }
    }
  });

  it('two sweepers at once (two server instances) are safe: each file is handled once', async () => {
    const { a } = await setup();
    const atts = [await upload(a), await upload(a), await upload(a)];
    for (const x of atts) await age(x, 25);
    const [s1, s2] = await Promise.all([sweeper().runOnce(), sweeper().runOnce()]);
    expect(s1.unusedDestroyed + s2.unusedDestroyed).toBe(3);
    expect(await Upload.countDocuments({})).toBe(0);
  });
});

describe('Rule B: orphans (usedAt set, no message references the file)', () => {
  const claimOnly = async (u, att) => (await claimAttachments(u.user.id, [att])); // claim without ever inserting a message = the crash case

  it('destroys and deletes a claim whose message was never inserted, but only after the grace period', async () => {
    const { a } = await setup();
    const att = await upload(a);
    await claimOnly(a, att);
    expect(await sweeper().runOnce()).toMatchObject({ orphansDestroyed: 0 }); // default grace 10 min: it could still be in flight
    expect(await row(att)).not.toBeNull();
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(1);
    expect(await row(att)).toBeNull();
    expect(storage.destroyed).toHaveLength(1);
  });

  it('keeps a used file that a message really references', async () => {
    const { a, dm } = await setup();
    const att = await upload(a);
    await send(a, dm, [att]);
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(0);
    expect(await row(att)).not.toBeNull();
    expect(storage.destroyed).toHaveLength(0);
  });

  it('a message created LONG after the claim still counts as a reference (no time-window assumption; P1 index lookup)', async () => {
    const { a, dm } = await setup();
    const att = await upload(a);
    await send(a, dm, [att]);
    // Pretend the claim happened 3 hours before the message was created (the old 120 s window would have called this an orphan).
    await Upload.collection.updateOne({ url: att.url }, { $set: { usedAt: new Date(Date.now() - 3 * HOUR) } });
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(0);
    expect(await row(att)).not.toBeNull();
    expect(storage.destroyed).toHaveLength(0);
  });

  it('an unrelated message created at the same moment does not protect an orphan', async () => {
    const { a, dm } = await setup();
    const orphan = await upload(a);
    const other = await upload(a);
    await claimOnly(a, orphan);
    await send(a, dm, [other]); // a different file, created right after the orphan's claim
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(1);
    expect(await row(orphan)).toBeNull();
    expect(await row(other)).not.toBeNull();
    expect(storage.destroyed.map((d) => d.publicId)).toEqual([storage.uploaded[0].publicId]);
  });

  it('only a 26 h look-back: older orphans are left to the weekly job', async () => {
    const { a } = await setup();
    const att = await upload(a);
    await claimOnly(a, att);
    await Upload.collection.updateOne({ url: att.url }, { $set: { usedAt: new Date(Date.now() - 30 * HOUR) } });
    expect((await sweeper({ orphanGraceMs: 0 }).runOnce()).orphansDestroyed).toBe(0);
    expect(await row(att)).not.toBeNull();
  });

  it('finishes the job when deleteMessage could not destroy the file (storage outage): row kept, then swept', async () => {
    const { a, dm } = await setup();
    const att = await upload(a);
    const m = await send(a, dm, [att]);
    storage.failDestroy = true;
    await svc.deleteMessage(a.user.id, m.message.id);
    expect((await Message.findById(m.message.id).lean()).attachments).toHaveLength(0);
    expect(await row(att)).not.toBeNull();            // evidence kept because the file is still in storage
    storage.failDestroy = false;
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(1);
    expect(await row(att)).toBeNull();
    expect(storage.destroyed).toHaveLength(1);
  });

  it('a failed orphan deletion is retried on the next run (row bumped, never dropped)', async () => {
    const { a } = await setup();
    const att = await upload(a);
    await claimOnly(a, att);
    const sw = sweeper({ orphanGraceMs: 0 });
    storage.failDestroy = true;
    expect(await sw.runOnce()).toMatchObject({ orphansDestroyed: 0, failed: 1 });
    expect(await row(att)).not.toBeNull();
    storage.failDestroy = false;
    expect(await sw.runOnce()).toMatchObject({ orphansDestroyed: 1, failed: 0 });
    expect(await row(att)).toBeNull();
  });

  it('recovers a row the sweeper itself had claimed and then crashed on (usedAt set, no expiresAt, never deleted)', async () => {
    const { a } = await setup();
    const att = await upload(a);
    await Upload.collection.updateOne({ url: att.url }, { $set: { usedAt: new Date(Date.now() - HOUR) }, $unset: { expiresAt: 1 } });
    expect((await sweeper().runOnce()).orphansDestroyed).toBe(1);
    expect(await row(att)).toBeNull();
  });
});

describe('scheduling', () => {
  it('runs one sweep at a time and returns the same promise to concurrent callers', async () => {
    const sw = sweeper();
    const [p1, p2] = [sw.runOnce(), sw.runOnce()];
    expect(await p1).toBe(await p2);
  });

  it('start() runs on a timer and stop() halts it and waits for a run in progress', async () => {
    const { a } = await setup();
    const att = await upload(a);
    await age(att, 25);
    const sw = sweeper({ initialDelayMs: 10, intervalMs: 40 });
    sw.start();
    sw.start(); // idempotent
    await new Promise((r) => { setTimeout(r, 400); });
    expect(await row(att)).toBeNull();
    await sw.stop();
    const att2 = await upload(a);
    await age(att2, 25);
    await new Promise((r) => { setTimeout(r, 200); });
    expect(await row(att2)).not.toBeNull(); // stopped: nothing ran
  });
});
