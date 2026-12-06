// INTEGRATION (real MongoDB + Express). No mocks. CONTRACT_DECISIONS B4 (Option 1): re-presenting a just-rotated refresh token is a
// benign race when it is within REFRESH_REUSE_LEEWAY_SEC (10 s): rotate again from the family head, up to 3 hops. Everything else is theft.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestApp, resetDb, registerUser, cookieValue, captureEvents, mongoose } from '../helpers/app.js';
import { RefreshToken } from '../../src/models/RefreshToken.js';
import { EVENTS } from '../../src/utils/events.js';

let t;
const http = () => t.http();
const A = '/api/v1/auth';
const refreshWith = (rt) => http().post(`${A}/refresh`).set('Cookie', `pulse_rt=${rt}`);
const next = async (rt) => { const r = await refreshWith(rt); expect(r.status).toBe(200); return cookieValue(r.headers['set-cookie']); };
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await t.stop(); });
beforeEach(resetDb);
/** Make every already-rotated token look like it was rotated `sec` seconds ago. */
const ageRotated = (userId, sec) => RefreshToken.updateMany({ userId, revokedAt: { $ne: null }, replacedBy: { $ne: null } }, { $set: { revokedAt: new Date(Date.now() - sec * 1000) } });
const live = (userId) => RefreshToken.countDocuments({ userId, revokedAt: null });

describe('benign races inside the leeway', () => {
  it('lost response: the client never got the new cookie and retries with the old one => 200 with a fresh token, session intact', async () => {
    const { rt, user } = await registerUser(http);
    await next(rt);                       // server rotated, the response was "lost"
    const retry = await refreshWith(rt);  // client retries with what it still has
    expect(retry.status).toBe(200);
    expect(retry.body.data.accessToken).toBeTruthy();
    const rt3 = cookieValue(retry.headers['set-cookie']);
    expect(rt3).toBeTruthy();
    const docs = await RefreshToken.find({ userId: user.id }).sort({ createdAt: 1 }).lean();
    expect(docs).toHaveLength(3);
    expect(docs.map((d) => !!d.revokedAt)).toEqual([true, true, false]);   // linear chain, exactly one head
    expect(String(docs[0].replacedBy)).toBe(String(docs[1]._id));
    expect(String(docs[1].replacedBy)).toBe(String(docs[2]._id));
    expect(new Set(docs.map((d) => d.familyId)).size).toBe(1);
    expect((await refreshWith(rt3)).status).toBe(200);                      // the new head keeps working
  });

  it('two stale tabs in turn: A rotates, then B (stale) and A (now stale) both get through', async () => {
    const { rt } = await registerUser(http);
    const a = await next(rt);          // tab A rotates rt -> a
    const b = await next(rt);          // tab B still holds rt (1 hop behind) -> rotates again from the head
    expect(b).not.toBe(a);
    expect((await refreshWith(a)).status).toBe(200); // tab A now holds a stale cookie too (1 hop behind the head b)
  });

  it('events: a benign leeway rotation does NOT close sockets or revoke anything', async () => {
    const { rt, user } = await registerUser(http);
    await next(rt);
    const ev = captureEvents(EVENTS.SESSION_REVOKED);
    expect((await refreshWith(rt)).status).toBe(200);
    ev.stop();
    expect(ev.got).toEqual([]);
    expect(await live(user.id)).toBe(1);
  });

  it('up to 3 hops behind the head still works; the 4th hop is reuse', async () => {
    const ok = await registerUser(http);
    const [o0, o1] = [ok.rt, await next(ok.rt)];
    const o2 = await next(o1); const o3 = await next(o2); await next(o3);   // head is o4; o1 is 3 hops behind it (o1>o2>o3>o4)
    expect((await refreshWith(o1)).status).toBe(200);
    void o0;

    const bad = await registerUser(http);
    const b1 = await next(bad.rt); const b2 = await next(b1); const b3 = await next(b2); await next(b3); // head b4; bad.rt is 4 hops behind
    const r = await refreshWith(bad.rt);
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('TOKEN_REUSED');
    expect(await live(bad.user.id)).toBe(0);
  });
});

describe('theft and everything outside the leeway', () => {
  it('replay after the 10 s window => 401 TOKEN_REUSED, whole family revoked, sockets told to close (event), cookie cleared', async () => {
    const { rt, user } = await registerUser(http);
    const rt2 = await next(rt);
    await ageRotated(user.id, 11);
    const ev = captureEvents(EVENTS.SESSION_REVOKED);
    const r = await refreshWith(rt);
    ev.stop();
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('TOKEN_REUSED');
    expect(r.headers['set-cookie'][0]).toMatch(/pulse_rt=;/);
    expect(ev.got).toEqual([{ userId: user.id }]);
    expect(await live(user.id)).toBe(0);
    expect((await refreshWith(rt2)).status).toBe(401); // the legitimate holder is logged out too, as before
  });

  it('every revoked token on the way must be recent: a fresh predecessor behind an old one is reuse', async () => {
    const { rt, user } = await registerUser(http);
    const rt2 = await next(rt); await next(rt2); // chain rt > rt2 > rt3 (head)
    const docs = await RefreshToken.find({ userId: user.id }).sort({ createdAt: 1 }).lean();
    await RefreshToken.updateOne({ _id: docs[1]._id }, { $set: { revokedAt: new Date(Date.now() - 20_000) } }); // the middle hop is old
    const r = await refreshWith(rt);
    expect(r.body.error.code).toBe('TOKEN_REUSED');
  });

  it('just inside the window (9 s) works, just outside (11 s) does not', async () => {
    const a = await registerUser(http); await next(a.rt); await ageRotated(a.user.id, 9);
    expect((await refreshWith(a.rt)).status).toBe(200);
    const b = await registerUser(http); await next(b.rt); await ageRotated(b.user.id, 11);
    expect((await refreshWith(b.rt)).body.error.code).toBe('TOKEN_REUSED');
  });

  it('logout is final: a rotated token cannot be revived through the leeway after logout', async () => {
    const { rt } = await registerUser(http);
    const rt2 = await next(rt);
    const out = await http().post(`${A}/logout`).set('Cookie', `pulse_rt=${rt2}`);
    expect(out.status).toBeLessThan(300);
    const r = await refreshWith(rt); // 1 s old, but the head was revoked by logout (no replacedBy)
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('TOKEN_REUSED');
    expect((await refreshWith(rt2)).status).toBe(401);
  });

  it('a head that has expired cannot be rotated through the leeway', async () => {
    const { rt, user } = await registerUser(http);
    await next(rt);
    await RefreshToken.updateOne({ userId: user.id, revokedAt: null }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await refreshWith(rt)).body.error.code).toBe('TOKEN_REUSED');
  });

  it('a revoked token with no successor (revoked by logout or revoke-all) is reuse, never a leeway case', async () => {
    const { rt, user } = await registerUser(http);
    await RefreshToken.updateMany({ userId: user.id }, { $set: { revokedAt: new Date() } }); // revoked just now, replacedBy null
    expect((await refreshWith(rt)).body.error.code).toBe('TOKEN_REUSED');
  });

  it('other families (other devices) are untouched by the leeway and by a reuse', async () => {
    const a = await registerUser(http);
    const second = await http().post(`${A}/login`).send({ identifier: a.payload.email, password: a.payload.password });
    const other = cookieValue(second.headers['set-cookie']);
    await next(a.rt);
    expect((await refreshWith(a.rt)).status).toBe(200);      // leeway in family 1
    const otherNext = await next(other);                     // family 2 rotates normally
    const family1 = (await RefreshToken.findOne({ userId: a.user.id }).sort({ createdAt: 1 }).lean()).familyId;
    await RefreshToken.updateMany({ userId: a.user.id, familyId: family1, replacedBy: { $ne: null } }, { $set: { revokedAt: new Date(Date.now() - 60_000) } }); // age family 1 only
    expect((await refreshWith(a.rt)).body.error.code).toBe('TOKEN_REUSED');   // theft in family 1 ...
    expect((await refreshWith(otherNext)).status).toBe(200);                  // ... leaves family 2's live head working
  });
});

describe('concurrency', () => {
  it('RACE: 3 stale tabs present the same rotated token at once => never TOKEN_REUSED, the family survives, one live head, a linear chain', async () => {
    for (let round = 0; round < 6; round += 1) {
      const { rt, user } = await registerUser(http);
      await next(rt);
      const rs = await Promise.all(Array.from({ length: 3 }, () => refreshWith(rt)));
      expect(rs.some((r) => r.status === 200)).toBe(true);
      // a request that loses the head claim twice gets a plain 401 (contention); never a theft verdict
      expect(rs.filter((r) => r.status !== 200).every((r) => r.status === 401 && r.body.error.code === 'UNAUTHENTICATED')).toBe(true);
      const docs = await RefreshToken.find({ userId: user.id }).lean();
      expect(docs.filter((d) => !d.revokedAt)).toHaveLength(1);
      const parents = docs.map((d) => d.replacedBy).filter(Boolean).map(String);
      expect(new Set(parents).size).toBe(parents.length); // nobody has two parents: a chain, not a tree
      const winner = rs.find((r) => r.status === 200);
      expect((await refreshWith(cookieValue(winner.headers['set-cookie']))).status).toBe(200); // the family is alive
    }
  });

  it('RACE: 8 stale tabs (more than the 3-hop cap allows) => the database stays consistent whichever way each request is judged', async () => {
    const { rt, user } = await registerUser(http);
    await next(rt);
    const rs = await Promise.all(Array.from({ length: 8 }, () => refreshWith(rt)));
    expect(rs.some((r) => r.status === 200)).toBe(true);
    const docs = await RefreshToken.find({ userId: user.id }).lean();
    const parents = docs.map((d) => d.replacedBy).filter(Boolean).map(String);
    expect(new Set(parents).size).toBe(parents.length);      // still a chain, never a tree
    const heads = docs.filter((d) => !d.revokedAt).length;
    const reused = rs.some((r) => r.body?.error?.code === 'TOKEN_REUSED');
    // a theft verdict revokes the family (a winner that was mid-insert can leave its own brand-new head live: at most one); otherwise exactly one head
    expect(reused ? heads <= 1 : heads === 1).toBe(true);
  });
});

describe('REFRESH_REUSE_LEEWAY_SEC=0 turns the leeway off', () => {
  it('any reuse is theft again', async () => {
    const prev = process.env.REFRESH_REUSE_LEEWAY_SEC;
    process.env.REFRESH_REUSE_LEEWAY_SEC = '0';
    vi.resetModules();
    try {
      const { rotateRefreshToken, issueRefreshToken } = await import('../../src/services/token.service.js');
      const { user } = await registerUser(http);
      const { token } = await issueRefreshToken(user.id, {});
      await rotateRefreshToken(token);
      await expect(rotateRefreshToken(token)).rejects.toMatchObject({ code: 'TOKEN_REUSED' });
    } finally {
      if (prev === undefined) delete process.env.REFRESH_REUSE_LEEWAY_SEC; else process.env.REFRESH_REUSE_LEEWAY_SEC = prev;
      vi.resetModules();
    }
  });
});
