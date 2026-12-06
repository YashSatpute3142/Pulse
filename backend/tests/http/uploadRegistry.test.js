// INTEGRATION (real MongoDB + real Express + real multer). Only the storage adapter is faked (createFakeStorage).
// Covers DATABASE_SCHEMA 3.11 / CONTRACT_DECISIONS A5 + F2: write on upload, atomic claim on send, dedupe BEFORE claim, release on failure.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestApp, resetDb, registerUser, befriend, makeDm, bearer, createFakeStorage, mongoose } from '../helpers/app.js';
import { Upload, UPLOAD_UNUSED_TTL_SEC } from '../../src/models/Upload.js';
import { Message } from '../../src/models/Message.js';
import { Conversation } from '../../src/models/Conversation.js';
import { setStorage } from '../../src/services/storage/index.js';
import * as svc from '../../src/services/message.service.js';

let t; let storage;
const http = () => t.http();
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await t.stop(); });
beforeEach(async () => { await resetDb(); storage = createFakeStorage(); setStorage(storage); vi.restoreAllMocks(); });

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const upload = async (u, name = 'p.png', buf = png()) => {
  const r = await http().post('/api/v1/uploads').set(bearer(u.accessToken)).attach('file', buf, name);
  expect(r.status).toBe(201);
  return r.body.data;
};
async function pair() {
  const [a, b] = await Promise.all([registerUser(http), registerUser(http)]);
  await befriend(http, a, b);
  return { a, b, dm: await makeDm(http, a, b) };
}
let n = 0;
const key = () => `reg-key-${Date.now()}-${n += 1}`;
const send = (u, dm, attachments, clientId = key()) => svc.sendMessage(u.user.id, { conversationId: dm.id, clientId, text: '', attachments });
const row = (att) => Upload.findOne({ url: att.url }).lean();

describe('write on POST /uploads', () => {
  it('inserts { uploaderId, kind, url, publicId } unused, with a 48 h expiry; the response never contains publicId', async () => {
    const [a] = await Promise.all([registerUser(http)]);
    const att = await upload(a);
    expect(att.publicId).toBeUndefined();
    const r = await row(att);
    expect(r).toMatchObject({ kind: 'image', url: att.url, usedAt: null });
    expect(String(r.uploaderId)).toBe(a.user.id);
    expect(r.publicId).toBe(storage.uploaded[0].publicId);
    expect(r.publicId).toMatch(new RegExp(`^pulse/${a.user.id}/`));
    expect(Math.abs(r.expiresAt.getTime() - r.createdAt.getTime() - UPLOAD_UNUSED_TTL_SEC * 1000)).toBeLessThan(1000); // default is set a hair before createdAt
    const doc = await upload(a, 'd.pdf', Buffer.from('%PDF-1.7\n' + 'x'.repeat(50)));
    expect((await row(doc)).kind).toBe('file');
    expect(await Upload.countDocuments({})).toBe(2);
  });

  it('A4: conversationId may come before or after the file field', async () => {
    const { a, dm } = await pair();
    const before = await http().post('/api/v1/uploads').set(bearer(a.accessToken)).field('conversationId', dm.id).attach('file', png(), 'p.png');
    const after = await http().post('/api/v1/uploads').set(bearer(a.accessToken)).attach('file', png(), 'p.png').field('conversationId', dm.id);
    expect([before.status, after.status]).toEqual([201, 201]);
  });

  it('if the registry row cannot be written, the file is removed from storage and the request fails', async () => {
    const [a] = await Promise.all([registerUser(http)]);
    vi.spyOn(Upload, 'create').mockRejectedValueOnce(new Error('db down'));
    const r = await http().post('/api/v1/uploads').set(bearer(a.accessToken)).attach('file', png(), 'p.png');
    expect(r.status).toBe(500);
    expect(storage.uploaded).toHaveLength(1);
    expect(storage.destroyed.map((d) => d.publicId)).toEqual([storage.uploaded[0].publicId]);
    expect(await Upload.countDocuments({})).toBe(0);
  });
});

describe('claim on send', () => {
  it('claims atomically: usedAt set, expiresAt removed, and the stored publicId/kind come from the REGISTRY row', async () => {
    const { a, dm } = await pair();
    const att = await upload(a);
    const before = await row(att);
    const forged = { ...att, publicId: 'pulse/someone-else/forged', kind: 'image' }; // extra client field must be ignored
    const res = await send(a, dm, [forged]);
    const after = await row(att);
    expect(after.usedAt).toBeInstanceOf(Date);
    expect(after).not.toHaveProperty('expiresAt');
    const stored = await Message.findById(res.message.id).lean();
    expect(stored.attachments[0].publicId).toBe(before.publicId);
    expect(res.message.attachments[0].publicId).toBeUndefined();
  });

  it('single use: the same file cannot ride on a second message, and the first message keeps its file', async () => {
    const { a, b, dm } = await pair();
    const att = await upload(a);
    const first = await send(a, dm, [att]);
    await expect(send(a, dm, [att])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(send(b, dm, [att])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await Message.countDocuments({ type: 'image' })).toBe(1);
    // deleting the only message destroys the file once, and the file can never be reused afterwards
    await svc.deleteMessage(a.user.id, first.message.id);
    expect(storage.destroyed).toHaveLength(1);
    await expect(send(a, dm, [att])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await Upload.countDocuments({ url: att.url })).toBe(0); // dead evidence removed once the file was destroyed
  });

  it('registry is the authority: a well-formed own-path URL that was never uploaded is FORBIDDEN', async () => {
    const { a, dm } = await pair();
    const real = await upload(a);
    const fake = { ...real, url: real.url.replace(/\/[^/]+\.png$/, '/AAAAAAAAAAAAAAAA.png') };
    await expect(send(a, dm, [fake])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await Message.countDocuments({})).toBe(0);
    expect((await row(real)).usedAt).toBeNull(); // untouched
  });

  it("another user's upload is FORBIDDEN and stays unclaimed for its owner", async () => {
    const { a, b, dm } = await pair();
    const theirs = await upload(b);
    await expect(send(a, dm, [theirs])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await row(theirs)).usedAt).toBeNull();
    expect((await send(b, dm, [theirs])).message.type).toBe('image'); // the owner can still use it
  });

  it('several attachments: all are claimed; a duplicate url in one message is refused with nothing claimed', async () => {
    const { a, dm } = await pair();
    const [x, y] = [await upload(a), await upload(a, 'q.png')];
    await expect(send(a, dm, [x, x])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await row(x)).usedAt).toBeNull();
    const ok = await send(a, dm, [x, y]);
    expect(ok.message.attachments).toHaveLength(2);
    expect((await Upload.find({ url: { $in: [x.url, y.url] } }).lean()).every((r) => r.usedAt)).toBe(true);
  });

  it('partial failure releases the claims ALREADY MADE (good file, then an own-path url that was never registered)', async () => {
    const { a, dm } = await pair();
    const mine = await upload(a);
    const unregistered = { ...mine, url: mine.url.replace(/\/[^/]+\.png$/, '/BBBBBBBBBBBBBBBB.png') }; // passes the path check, fails the registry
    await expect(send(a, dm, [mine, unregistered])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const r = await row(mine);
    expect(r.usedAt).toBeNull();                                                              // the claim on `mine` really happened, then was released
    expect(r.expiresAt.getTime()).toBe(r.createdAt.getTime() + UPLOAD_UNUSED_TTL_SEC * 1000); // expiry restored
    expect((await send(a, dm, [mine])).message.type).toBe('image');                           // and it is usable again
  });

  it("a foreign file in the list is refused by the cheap path check before anything is claimed", async () => {
    const { a, b, dm } = await pair();
    const mine = await upload(a);
    const theirs = await upload(b);
    await expect(send(a, dm, [mine, theirs])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await row(mine)).usedAt).toBeNull();
    expect((await row(theirs)).usedAt).toBeNull();
  });

  it('release on insert failure: if Message.create throws after the claim, the file is claimable again', async () => {
    const { a, dm } = await pair();
    const att = await upload(a);
    vi.spyOn(Message, 'create').mockRejectedValueOnce(new Error('insert failed'));
    await expect(send(a, dm, [att])).rejects.toThrow('insert failed');
    const r = await row(att);
    expect(r.usedAt).toBeNull();
    expect(r.expiresAt.getTime()).toBe(r.createdAt.getTime() + UPLOAD_UNUSED_TTL_SEC * 1000);
    expect(await Message.countDocuments({})).toBe(0);
    expect((await send(a, dm, [att])).message.attachments).toHaveLength(1);
  });

  it('validation errors that happen before the claim (bad replyTo, too many, empty) never touch the registry', async () => {
    const { a, dm } = await pair();
    const att = await upload(a);
    await expect(svc.sendMessage(a.user.id, { conversationId: dm.id, clientId: key(), text: 'x', attachments: [att], replyTo: new mongoose.Types.ObjectId().toString() })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(svc.sendMessage(a.user.id, { conversationId: dm.id, clientId: key(), text: 'x', attachments: Array(6).fill(att) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await row(att)).usedAt).toBeNull();
  });
});

describe('dedupe BEFORE claim (F2.3)', () => {
  it('REPLAY: send with an attachment, replay the same clientId => the same message, duplicate:true, no error, claimed once, unread once', async () => {
    const { a, b, dm } = await pair();
    const att = await upload(a);
    const cid = 'replay-key-0001';
    const first = await send(a, dm, [att], cid);
    const again = await send(a, dm, [att], cid);
    expect(first.duplicate).toBe(false);
    expect(again.duplicate).toBe(true);
    expect(again.message.id).toBe(first.message.id);
    expect(again.message.attachments).toHaveLength(1);
    expect(await Message.countDocuments({ conversationId: dm.id })).toBe(1);
    const conv = await Conversation.findById(dm.id).lean();
    expect(conv.members.find((m) => String(m.user) === b.user.id).unreadCount).toBe(1);
    expect(storage.destroyed).toHaveLength(0); // nothing was released or destroyed by the replay
    expect((await row(att)).usedAt).toBeTruthy();
  });

  it('race: 12 simultaneous identical sends (same clientId + attachment) => one message, everyone gets its id, no FORBIDDEN', async () => {
    const { a, dm } = await pair();
    const att = await upload(a);
    const rs = await Promise.all(Array.from({ length: 12 }, () => send(a, dm, [att], 'race-claim-key-1')));
    expect(rs.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(new Set(rs.map((r) => r.message.id)).size).toBe(1);
    expect(await Message.countDocuments({ conversationId: dm.id })).toBe(1);
  });

  it('race: two DIFFERENT messages (different clientIds) claim the same file at once => exactly one wins', async () => {
    const { a, dm } = await pair();
    const att = await upload(a);
    const rs = await Promise.allSettled([send(a, dm, [att]), send(a, dm, [att]), send(a, dm, [att]), send(a, dm, [att])]);
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(rs.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'FORBIDDEN')).toBe(true);
    expect(await Message.countDocuments({ type: 'image' })).toBe(1);
  });
});
