// REAL WebSocket (ws client) + real Express + real MongoDB. Only file storage is faked (createFakeStorage).
// Verifies the upload registry through the path the app actually uses: POST /uploads over HTTP, then CHAT_MESSAGE over the socket
// (CONTRACT_DECISIONS F2.3: a replayed clientId returns the original message even though its attachments are already claimed).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { registerUser, befriend, makeDm, bearer, createFakeStorage } from '../helpers/app.js';
import { startWsApp, connect } from './wsHelpers.js';
import { Message } from '../../src/models/Message.js';
import { Upload } from '../../src/models/Upload.js';
import { setStorage } from '../../src/services/storage/index.js';

let ctx; let alice; let bob; let dm; let a1; let b1; let storage;
const uid = () => `cid-${Math.random().toString(36).slice(2, 12)}-${Date.now()}`;
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const upload = async (u) => (await ctx.http().post('/api/v1/uploads').set(bearer(u.accessToken)).attach('file', png(), 'p.png')).body.data;

beforeAll(async () => {
  storage = createFakeStorage();
  setStorage(storage);
  ctx = await startWsApp();
  alice = await registerUser(ctx.http); bob = await registerUser(ctx.http);
  await befriend(ctx.http, alice, bob);
  dm = await makeDm(ctx.http, alice, bob);
  a1 = await connect(ctx, alice); b1 = await connect(ctx, bob);
});
afterAll(async () => { await ctx.stop(); });

describe('CHAT_MESSAGE with attachments over a real socket', () => {
  it('claims the upload, ACKs, pushes to the peer, and never exposes publicId', async () => {
    const att = await upload(alice);
    const pushed = b1.nextOf('MESSAGE_NEW');
    const ack = await a1.request('CHAT_MESSAGE', { conversationId: dm.id, clientId: uid(), text: '', attachments: [att] });
    expect(ack.type).toBe('ACK');
    expect(ack.payload.data.message).toMatchObject({ type: 'image', attachments: [{ kind: 'image', url: att.url }] });
    expect(JSON.stringify(ack.payload)).not.toContain('publicId');
    expect(JSON.stringify((await pushed).payload)).not.toContain('publicId');
    expect((await Upload.findOne({ url: att.url }).lean()).usedAt).toBeTruthy();
  });

  it('REPLAY of the same clientId (lost ACK) returns the same message, no error, one stored row', async () => {
    const att = await upload(alice);
    const clientId = uid();
    const first = await a1.request('CHAT_MESSAGE', { conversationId: dm.id, clientId, text: 'with file', attachments: [att] });
    await b1.quiet(100);
    const seen = b1.ofType('MESSAGE_NEW').length;
    const retry = await a1.request('CHAT_MESSAGE', { conversationId: dm.id, clientId, text: 'with file', attachments: [att] });
    expect(retry.type).toBe('ACK');
    expect(retry.payload.data.message.id).toBe(first.payload.data.message.id);
    await b1.quiet(200);
    expect(b1.ofType('MESSAGE_NEW').length).toBe(seen); // not broadcast twice
    expect(await Message.countDocuments({ conversationId: dm.id, clientId })).toBe(1);
  });

  it('a file cannot be sent twice, and another user\'s file is refused, both as FORBIDDEN', async () => {
    const att = await upload(alice);
    const theirs = await upload(bob);
    await a1.request('CHAT_MESSAGE', { conversationId: dm.id, clientId: uid(), text: '', attachments: [att] });
    const again = await a1.request('CHAT_MESSAGE', { conversationId: dm.id, clientId: uid(), text: '', attachments: [att] });
    expect(again.type).toBe('ERROR');
    expect(again.payload.code).toBe('FORBIDDEN');
    const foreign = await a1.request('CHAT_MESSAGE', { conversationId: dm.id, clientId: uid(), text: '', attachments: [theirs] });
    expect(foreign.payload.code).toBe('FORBIDDEN');
    expect((await Upload.findOne({ url: theirs.url }).lean()).usedAt).toBeNull();
  });
});
