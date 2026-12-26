// INTEGRATION (real MongoDB + real Express + real multer). The ONLY mock is the storage adapter (createFakeStorage): nothing talks to
// Cloudinary, so these tests prove validation, authorisation, claim/release and sweeper wiring, not Cloudinary behaviour.
// Covers API_CONTRACT 4.2a and CONTRACT_DECISIONS J1/J2: purpose=avatar uploads, claiming on PATCH /users/me, retiring the old file,
// the sweeper keeping a claimed avatar (Rules A and B), and GET /users/:id.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestApp, resetDb, registerUser, befriend, bearer, createFakeStorage, mongoose } from '../helpers/app.js';
import { Upload, UPLOAD_UNUSED_TTL_SEC } from '../../src/models/Upload.js';
import { User } from '../../src/models/User.js';
import { Friendship } from '../../src/models/Friendship.js';
import { setStorage } from '../../src/services/storage/index.js';
import { createUploadSweeper } from '../../src/jobs/uploadSweeper.js';
import { pairKey } from '../../src/utils/ids.js';

let t; let storage;
const http = () => t.http();
const HOUR = 3600_000;
const TTL_MS = UPLOAD_UNUSED_TTL_SEC * 1000;
beforeAll(async () => { t = await startTestApp({ upload: 50 }); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await t.stop(); });
beforeEach(async () => { await resetDb(); storage = createFakeStorage(); setStorage(storage); });

const bytes = {
  png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]),
  jpg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]),
  webp: Buffer.from('RIFF\0\0\0\0WEBPVP8 ' + '\0'.repeat(40), 'latin1'),
  gif: Buffer.from('GIF89a' + '\0'.repeat(40), 'latin1'),
  pdf: Buffer.from('%PDF-1.7\n' + 'x'.repeat(50)),
  svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
};
const quiet = { info() {}, warn() {}, error() {} };
const sweeper = (o = {}) => createUploadSweeper({ logger: quiet, ...o });
const up = (u, key = 'png', purpose = 'avatar') => {
  const r = http().post('/api/v1/uploads').set(bearer(u.accessToken));
  if (purpose) r.field('purpose', purpose);
  return r.attach('file', bytes[key], `p.${key}`);
};
const avatarOf = async (u) => (await up(u)).body.data;
const patch = (u, body) => http().patch('/api/v1/users/me').set(bearer(u.accessToken)).send(body);
const row = (att) => Upload.findOne({ url: att.url }).lean();
const dbAvatar = async (u) => (await User.findById(u.user.id).lean()).avatarUrl ?? null;
const age = (att, hours) => Upload.collection.updateOne({ url: att.url }, { $set: { createdAt: new Date(Date.now() - hours * HOUR), expiresAt: new Date(Date.now() - hours * HOUR + TTL_MS) } });
const ageUsed = (att, hours) => Upload.collection.updateOne({ url: att.url }, { $set: { usedAt: new Date(Date.now() - hours * HOUR) } });

// ---- the first thing Chat 00 asked for: prove the existing sweeper already cleans up an avatar nobody claimed -------------------------------
describe('unused avatar upload is swept after 24 h (confirmation requested before building)', () => {
  it('Rule A destroys the file and deletes the row; a young one is left alone', async () => {
    const u = await registerUser(http);
    const old = await avatarOf(u); const young = await avatarOf(u);
    await age(old, 25); await age(young, 1);
    const stats = await sweeper().runOnce();
    expect(stats).toMatchObject({ unusedDestroyed: 1, failed: 0 });
    expect(await row(old)).toBeNull();
    expect(await row(young)).toBeTruthy();
    expect(storage.destroyed.map((d) => d.publicId)).toEqual([expect.stringContaining(`pulse/${u.user.id}/`)]);
  });
});

describe('POST /uploads purpose=avatar', () => {
  it.each([['png', 'image/png'], ['jpg', 'image/jpeg'], ['webp', 'image/webp']])('accepts %s and returns the normal Attachment shape', async (key, mime) => {
    const u = await registerUser(http);
    const r = await up(u, key);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ kind: 'image', mime });
    expect(r.body.data.url).toContain(`/pulse/${u.user.id}/`);
    expect(r.body.data.publicId).toBeUndefined();
    expect(await row(r.body.data)).toMatchObject({ usedAt: null }); // registered, unclaimed
  });
  it.each([['gif', 415], ['pdf', 415], ['svg', 415]])('rejects %s with %i and stores nothing', async (key, status) => {
    const u = await registerUser(http);
    const r = await up(u, key);
    expect(r.status).toBe(status);
    expect(r.body.error.code).toBe('UNSUPPORTED_MEDIA');
    expect(storage.uploaded).toHaveLength(0);
  });
  it('rejects more than 2 MB with 413 PAYLOAD_TOO_LARGE, while the same bytes are fine as a chat attachment', async () => {
    const u = await registerUser(http);
    const big = Buffer.concat([bytes.png, Buffer.alloc(2 * 1024 * 1024)]);
    const r = await http().post('/api/v1/uploads').set(bearer(u.accessToken)).field('purpose', 'avatar').attach('file', big, 'big.png');
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(storage.uploaded).toHaveLength(0);
    const ok = await http().post('/api/v1/uploads').set(bearer(u.accessToken)).attach('file', big, 'big.png');
    expect(ok.status).toBe(201);
  });
  it('purpose defaults to attachment, so existing clients are unchanged (a gif still works)', async () => {
    const u = await registerUser(http);
    expect((await up(u, 'gif', null)).status).toBe(201);
    expect((await up(u, 'gif', 'attachment')).status).toBe(201);
  });
  it('rejects an unknown purpose and purpose=avatar combined with conversationId (VALIDATION_ERROR on the field)', async () => {
    const u = await registerUser(http);
    const bad = await up(u, 'png', 'banner');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.fields.purpose).toBeTruthy();
    const both = await http().post('/api/v1/uploads').set(bearer(u.accessToken)).field('purpose', 'avatar').field('conversationId', '507f1f77bcf86cd799439011').attach('file', bytes.png, 'p.png');
    expect(both.status).toBe(400);
    expect(both.body.error.code).toBe('VALIDATION_ERROR');
    expect(storage.uploaded).toHaveLength(0);
  });
});

describe('PATCH /users/me avatarUrl: claim', () => {
  it('sets an own avatar upload, claims the registry row, and the profile shows it', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    const r = await patch(u, { avatarUrl: a.url });
    expect(r.status).toBe(200);
    expect(r.body.data.avatarUrl).toBe(a.url);
    expect(await dbAvatar(u)).toBe(a.url);
    const rw = await row(a);
    expect(rw.usedAt).toBeTruthy();
    expect(rw.expiresAt).toBeUndefined();
  });
  it('an upload can be claimed once: setting the same unused photo a second time on another account is refused', async () => {
    const [a, b] = [await registerUser(http), await registerUser(http)];
    const att = await avatarOf(a);
    expect((await patch(a, { avatarUrl: att.url })).status).toBe(200);
    expect((await patch(b, { avatarUrl: att.url })).status).toBe(400); // not b's path
    expect(await dbAvatar(b)).toBeNull();
  });
  it('two users cannot claim each other\'s uploads (400 on avatarUrl, nothing claimed, nothing changed)', async () => {
    const [a, b] = [await registerUser(http), await registerUser(http)];
    const [pa, pb] = [await avatarOf(a), await avatarOf(b)];
    const r1 = await patch(a, { avatarUrl: pb.url });
    const r2 = await patch(b, { avatarUrl: pa.url });
    for (const r of [r1, r2]) { expect(r.status).toBe(400); expect(r.body.error.code).toBe('VALIDATION_ERROR'); expect(r.body.error.details.fields.avatarUrl).toBeTruthy(); }
    expect((await row(pa)).usedAt).toBeNull();
    expect((await row(pb)).usedAt).toBeNull();
    expect(await dbAvatar(a)).toBeNull();
    expect(await dbAvatar(b)).toBeNull();
  });
  it('an external URL is VALIDATION_ERROR on avatarUrl', async () => {
    const u = await registerUser(http);
    for (const avatarUrl of ['https://example.com/me.png', 'https://res.cloudinary.com/other/image/upload/v1/pulse/someoneelse/abcdefgh12.png', 'http://x.example/a.png', 'javascript:alert(1)']) {
      const r = await patch(u, { avatarUrl });
      expect(r.status, avatarUrl).toBe(400);
      expect(r.body.error.details.fields.avatarUrl).toBeTruthy();
    }
    expect(await dbAvatar(u)).toBeNull();
  });
  it('an own-path URL that was never uploaded (no registry row) is 403 FORBIDDEN', async () => {
    const u = await registerUser(http);
    const r = await patch(u, { avatarUrl: `https://res.cloudinary.com/testcloud/image/upload/v1700000000/pulse/${u.user.id}/neverUploaded1.png` });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
    expect(await dbAvatar(u)).toBeNull();
  });
  it('a photo that is already in use (claimed) cannot be claimed again by a different request', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    await Upload.updateOne({ url: a.url }, { $set: { usedAt: new Date() } }); // e.g. already attached to a chat message
    const r = await patch(u, { avatarUrl: a.url });
    expect(r.status).toBe(403);
    expect(await dbAvatar(u)).toBeNull();
  });
  it('sending the unchanged avatarUrl claims nothing and destroys nothing', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    await patch(u, { avatarUrl: a.url });
    const usedAt = (await row(a)).usedAt;
    const r = await patch(u, { avatarUrl: a.url, bio: 'same photo' });
    expect(r.status).toBe(200);
    expect(r.body.data.avatarUrl).toBe(a.url);
    expect((await row(a)).usedAt).toEqual(usedAt);
    expect(storage.destroyAttempts).toHaveLength(0);
  });
  it('a profile with a legacy avatar (not in the registry) can still change its bio without touching the avatar', async () => {
    const u = await registerUser(http);
    const legacy = 'https://legacy.example/old.png';
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(u.user.id) }, { $set: { avatarUrl: legacy } });
    const r = await patch(u, { avatarUrl: legacy, bio: 'hi' });
    expect(r.status).toBe(200);
    expect(await dbAvatar(u)).toBe(legacy);
  });
  it('replacing a legacy avatar works and leaves nothing to destroy', async () => {
    const u = await registerUser(http);
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(u.user.id) }, { $set: { avatarUrl: 'https://legacy.example/old.png' } });
    const a = await avatarOf(u);
    expect((await patch(u, { avatarUrl: a.url })).status).toBe(200);
    expect(storage.destroyAttempts).toHaveLength(0);
  });
  it('a failed save releases the claim and leaves the old avatar (claim failure leaves the old avatar)', async () => {
    const u = await registerUser(http);
    const first = await avatarOf(u);
    await patch(u, { avatarUrl: first.url });
    const next = await avatarOf(u);
    const orig = User.prototype.save;
    User.prototype.save = async function boom() { throw new Error('db down'); };
    let r;
    try { r = await patch(u, { avatarUrl: next.url }); } finally { User.prototype.save = orig; }
    expect(r.status).toBe(500);
    expect(await dbAvatar(u)).toBe(first.url);
    expect((await row(next)).usedAt).toBeNull();   // claim released, the upload can be used again
    expect(await row(first)).toBeTruthy();          // old one untouched
    expect(storage.destroyAttempts).toHaveLength(0);
    expect((await patch(u, { avatarUrl: next.url })).status).toBe(200); // and it still works afterwards
  });
  it('a rejected claim (403) leaves the old avatar in place and destroys nothing', async () => {
    const u = await registerUser(http);
    const first = await avatarOf(u);
    await patch(u, { avatarUrl: first.url });
    const r = await patch(u, { avatarUrl: `https://res.cloudinary.com/testcloud/image/upload/v1700000000/pulse/${u.user.id}/neverUploaded2.png` });
    expect(r.status).toBe(403);
    expect(await dbAvatar(u)).toBe(first.url);
    expect(storage.destroyAttempts).toHaveLength(0);
  });
  it('a gif uploaded as a chat attachment cannot be used as an avatar (extension rule)', async () => {
    const u = await registerUser(http);
    const gif = (await up(u, 'gif', null)).body.data;
    const r = await patch(u, { avatarUrl: gif.url });
    expect(r.status).toBe(400);
    expect(await dbAvatar(u)).toBeNull();
  });
});

describe('replace / remove destroys the old file', () => {
  it('replacing destroys the OLD file and its row, keeps the NEW one', async () => {
    const u = await registerUser(http);
    const [a1, a2] = [await avatarOf(u), await avatarOf(u)];
    await patch(u, { avatarUrl: a1.url });
    const id1 = (await row(a1)).publicId; const id2 = (await row(a2)).publicId;
    const r = await patch(u, { avatarUrl: a2.url });
    expect(r.status).toBe(200);
    expect(await dbAvatar(u)).toBe(a2.url);
    expect(storage.destroyed.map((d) => d.publicId)).toEqual([id1]);
    expect(await row(a1)).toBeNull();
    expect((await row(a2)).usedAt).toBeTruthy();
    expect(storage.destroyed.map((d) => d.publicId)).not.toContain(id2);
  });
  it('removing (avatarUrl: null) destroys the file and its row', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    await patch(u, { avatarUrl: a.url });
    const id = (await row(a)).publicId;
    const r = await patch(u, { avatarUrl: null });
    expect(r.status).toBe(200);
    expect(r.body.data.avatarUrl).toBeNull();
    expect(await dbAvatar(u)).toBeNull();
    expect(storage.destroyed.map((d) => d.publicId)).toEqual([id]);
    expect(await row(a)).toBeNull();
  });
  it('a storage outage during retire does not fail the request; the old row stays and Rule B destroys the file later', async () => {
    const u = await registerUser(http);
    const [a1, a2] = [await avatarOf(u), await avatarOf(u)];
    await patch(u, { avatarUrl: a1.url });
    const id1 = (await row(a1)).publicId;
    storage.failDestroy = new Set([id1]);
    const r = await patch(u, { avatarUrl: a2.url });
    expect(r.status).toBe(200);
    expect(await dbAvatar(u)).toBe(a2.url);
    expect(await row(a1)).toBeTruthy(); // kept for retry
    storage.failDestroy = false;
    await ageUsed(a1, 3);
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(1);
    expect(await row(a1)).toBeNull();
    expect(storage.destroyed.map((d) => d.publicId)).toContain(id1);
    expect(await row(a2)).toBeTruthy();
    expect(storage.destroyed.map((d) => d.publicId)).not.toContain((await row(a2)).publicId);
  });
});

describe('a claimed avatar survives the sweeper (J2)', () => {
  it('Rule A: still there after the 24 h unused window, even if the row is old', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    await patch(u, { avatarUrl: a.url });
    await age(a, 30); // createdAt far in the past; used rows have no expiresAt, but age() sets one, which must NOT matter once usedAt is set
    await Upload.collection.updateOne({ url: a.url }, { $unset: { expiresAt: 1 } });
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.unusedDestroyed).toBe(0);
    expect(await row(a)).toBeTruthy();
    expect(storage.destroyed).toHaveLength(0);
  });
  it('Rule B: a used avatar that no message references is NOT an orphan, because the user still points at it', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    await patch(u, { avatarUrl: a.url });
    await ageUsed(a, 3);
    const stats = await sweeper({ orphanGraceMs: 0 }).runOnce();
    expect(stats.orphansDestroyed).toBe(0);
    expect(await row(a)).toBeTruthy();
    expect(storage.destroyed).toHaveLength(0);
  });
  it('Rule B: once the user removes it elsewhere (row kept by an outage) it IS an orphan', async () => {
    const u = await registerUser(http);
    const a = await avatarOf(u);
    await patch(u, { avatarUrl: a.url });
    storage.failDestroy = true;
    await patch(u, { avatarUrl: null });
    storage.failDestroy = false;
    await ageUsed(a, 3);
    expect((await sweeper({ orphanGraceMs: 0 }).runOnce()).orphansDestroyed).toBe(1);
  });
});

describe('GET /users/:id (public profile)', () => {
  const KEYS = ['avatarUrl', 'bio', 'createdAt', 'displayName', 'friendship', 'id', 'username'];
  it('any signed-in user sees exactly the public fields plus friendship, never email/settings/lastSeenAt/presence', async () => {
    const [me, other, stranger] = [await registerUser(http), await registerUser(http), await registerUser(http)];
    const att = await avatarOf(other);
    await patch(other, { avatarUrl: att.url, bio: 'hello there' });
    for (const viewer of [me, stranger]) {
      const r = await http().get(`/api/v1/users/${other.user.id}`).set(bearer(viewer.accessToken));
      expect(r.status).toBe(200);
      expect(Object.keys(r.body.data).sort()).toEqual(KEYS);
      expect(r.body.data).toMatchObject({ id: other.user.id, avatarUrl: att.url, bio: 'hello there' });
      for (const k of ['email', 'settings', 'lastSeenAt', 'presence', 'passwordHash', 'tokenVersion']) expect(r.body.data[k]).toBeUndefined();
    }
  });
  it('reports the friendship state for a friend', async () => {
    const [me, other] = [await registerUser(http), await registerUser(http)];
    await befriend(http, me, other);
    const r = await http().get(`/api/v1/users/${other.user.id}`).set(bearer(me.accessToken));
    expect(r.status).toBe(200);
    expect(r.body.data.friendship).toBeTruthy();
  });
  it('404 for a disabled user and for a user who has blocked the viewer', async () => {
    const [me, off, blocker] = [await registerUser(http), await registerUser(http), await registerUser(http)];
    await User.updateOne({ _id: off.user.id }, { $set: { disabledAt: new Date() } });
    const [userA, userB] = pairKey(me.user.id, blocker.user.id);
    await Friendship.create({ userA, userB, requestedBy: blocker.user.id, status: 'blocked', blockedBy: blocker.user.id });
    for (const id of [off.user.id, blocker.user.id]) {
      const r = await http().get(`/api/v1/users/${id}`).set(bearer(me.accessToken));
      expect(r.status, id).toBe(404);
    }
  });
  it('404 for an unknown id', async () => {
    const me = await registerUser(http);
    expect((await http().get('/api/v1/users/507f1f77bcf86cd799439011').set(bearer(me.accessToken))).status).toBe(404);
  });
});

describe('PATCH /users/me displayName rules', () => {
  it('trims, and rejects empty-after-trim and control characters', async () => {
    const u = await registerUser(http);
    expect((await patch(u, { displayName: '   Ada  ' })).body.data.displayName).toBe('Ada');
    for (const displayName of ['   ', 'a\u0000b', 'a\nb', 'a\u007fb']) expect((await patch(u, { displayName })).status, JSON.stringify(displayName)).toBe(400);
    expect((await patch(u, { bio: '' })).status).toBe(200); // bio may be empty
  });
});
