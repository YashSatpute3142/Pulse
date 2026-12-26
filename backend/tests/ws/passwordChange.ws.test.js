// INTEGRATION (real MongoDB, real Express, real ws server, real `ws` clients). Nothing is mocked here.
// CONTRACT_DECISIONS J5 + BUG-7: a password change signs the OTHER sessions out and closes THEIR sockets with 4002, while the changing
// device stays signed in and connected. The caller's session is identified by the `fid` claim of its ACCESS TOKEN, because a browser
// never sends the refresh cookie (Path=/api/v1/auth) to /users/me/password. So, like the browser, NONE of these requests carries the
// refresh cookie to /users/me/password or to /auth/ws-ticket; the cookie is only used where a browser would send it: /auth/refresh.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { registerUser, cookieValue, bearer } from '../helpers/app.js';
import { startWsApp, connect } from './wsHelpers.js';
import { consumeTicket } from '../../src/services/ticket.service.js';
import { signAccessToken } from '../../src/services/token.service.js';
import { changePassword } from '../../src/services/user.service.js';
import { RefreshToken } from '../../src/models/RefreshToken.js';
import { User } from '../../src/models/User.js';

let ctx;
beforeAll(async () => { ctx = await startWsApp({ heartbeatMs: 5000, maxSocketsPerUser: 8 }); });
afterAll(async () => { await ctx.stop(); });

const A = '/api/v1/auth';
const NEW_PW = 'a brand new password';
/** A second device: a fresh login = another refresh family. Returns a user-like object whose accessToken/rt belong to that device. */
const login = async (me) => {
  const r = await ctx.http().post(`${A}/login`).send({ identifier: me.payload.email, password: me.payload.password });
  expect(r.status).toBe(200);
  return { ...me, accessToken: r.body.data.accessToken, rt: cookieValue(r.headers['set-cookie']) };
};
/** EXACTLY what the browser sends: Authorization only. No Cookie header. */
const changePassword_ = (device, body = {}) =>
  ctx.http().post('/api/v1/users/me/password').set(bearer(device.accessToken)).send({ currentPassword: device.payload.password, newPassword: NEW_PW, ...body });
const refresh = (device) => ctx.http().post(`${A}/refresh`).set('Cookie', `pulse_rt=${device.rt}`);

describe('password change, browser-realistic (no refresh cookie on the request)', () => {
  it('BUG-7 repro: the changing device stays signed in (refresh works, socket open); the other device is signed out and its socket closes 4002', async () => {
    const a = await registerUser(ctx.http);
    const b = await login(a);
    const sockA = await connect(ctx, a); // bearer-only ticket, as the browser asks for it
    const sockB = await connect(ctx, b);
    const bClosed = sockB.closed();

    const res = await changePassword_(a);
    expect(res.status).toBe(204);

    expect((await bClosed)?.code).toBe(4002);
    await sockA.quiet(400);
    expect(sockA.ws.readyState).toBe(1);
    expect(sockA.ofType('SESSION_REVOKED')).toHaveLength(0);
    const pong = sockA.nextOf('PONG'); sockA.frame('PING');
    await expect(pong).resolves.toBeTruthy();

    // the old access token is dead (tokenVersion bumped) ...
    expect((await ctx.http().get(`${A}/me`).set(bearer(a.accessToken))).status).toBe(401);
    // ... and this is the step the browser does next: refresh from the surviving family, and it works
    const kept = await refresh(a);
    expect(kept.status).toBe(200);
    expect((await ctx.http().get(`${A}/me`).set(bearer(kept.body.data.accessToken))).status).toBe(200);
    expect(jwt.decode(kept.body.data.accessToken).fid).toBe(jwt.decode(a.accessToken).fid); // same session
    expect((await refresh(b)).status).toBe(401); // the other device is signed out
    expect(await RefreshToken.countDocuments({ userId: a.user.id, revokedAt: null })).toBe(1);
  });

  it('several tabs of the changing device ALL stay (one family); every tab of the other device closes', async () => {
    const a = await registerUser(ctx.http);
    const b = await login(a);
    const [a1, a2, b1, b2] = [await connect(ctx, a), await connect(ctx, a), await connect(ctx, b), await connect(ctx, b)];
    const closes = [b1.closed(), b2.closed()];
    expect((await changePassword_(a)).status).toBe(204);
    expect((await Promise.all(closes)).map((c) => c?.code)).toEqual([4002, 4002]);
    await a1.quiet(300);
    expect([a1.ws.readyState, a2.ws.readyState]).toEqual([1, 1]);
  });

  it('works the same from the SECOND device (it is whichever device changes the password that stays)', async () => {
    const a = await registerUser(ctx.http);
    const b = await login(a);
    const [sa, sb] = [await connect(ctx, a), await connect(ctx, b)];
    const aClosed = sa.closed();
    expect((await changePassword_(b)).status).toBe(204);
    expect((await aClosed)?.code).toBe(4002);
    await sb.quiet(300);
    expect(sb.ws.readyState).toBe(1);
    expect((await refresh(b)).status).toBe(200);
    expect((await refresh(a)).status).toBe(401);
  });

  it('a wrong current password closes nothing and revokes nothing', async () => {
    const a = await registerUser(ctx.http);
    const b = await login(a);
    const sb = await connect(ctx, b);
    const r = await changePassword_(a, { currentPassword: 'not the password' });
    expect(r.status).toBe(400);
    expect(r.body.error.details.fields.currentPassword).toBeTruthy();
    await sb.quiet(300);
    expect(sb.ws.readyState).toBe(1);
    expect((await refresh(b)).status).toBe(200);
  });

  it('logout of the changing device afterwards still closes its socket (the exception is only for the password change)', async () => {
    const a = await registerUser(ctx.http);
    const sa = await connect(ctx, a);
    expect((await changePassword_(a)).status).toBe(204);
    await sa.quiet(200);
    expect(sa.ws.readyState).toBe(1);
    const closed = sa.closed();
    expect([200, 204]).toContain((await ctx.http().post(`${A}/logout`).set('Origin', 'http://localhost:5173').set('Cookie', `pulse_rt=${a.rt}`)).status);
    expect((await closed)?.code).toBe(4002);
  });
});

describe('tokens without a session claim (issued before `fid` existed) fail safe', () => {
  it('a token with no `fid` spares nothing: every family is revoked and its socket closes (never a stale exemption)', async () => {
    const a = await registerUser(ctx.http);
    const legacy = { ...a, accessToken: signAccessToken({ _id: a.user.id, tokenVersion: 0 }) }; // no family
    expect(jwt.decode(legacy.accessToken).fid).toBeUndefined();
    const sock = await connect(ctx, legacy); // ticket is unbound
    const closed = sock.closed();
    expect((await changePassword_(legacy)).status).toBe(204);
    expect((await closed)?.code).toBe(4002);
    expect((await refresh(a)).status).toBe(401);
  });

  it('a family id that is not this user\'s (or is already revoked) is never spared and never touches the other user', async () => {
    const me = await registerUser(ctx.http);
    const stranger = await registerUser(ctx.http);
    const strangerFam = jwt.decode(stranger.accessToken).fid;
    await changePassword(me.user.id, { currentPassword: me.payload.password, newPassword: NEW_PW }, strangerFam);
    expect(await RefreshToken.countDocuments({ userId: me.user.id, revokedAt: null })).toBe(0);      // nothing of mine was spared
    expect(await RefreshToken.countDocuments({ userId: stranger.user.id, revokedAt: null })).toBe(1); // the stranger is untouched
    expect((await refresh(stranger)).status).toBe(200);

    const dead = await registerUser(ctx.http);
    const deadFam = jwt.decode(dead.accessToken).fid;
    await RefreshToken.updateMany({ userId: dead.user.id }, { $set: { revokedAt: new Date() } });
    await changePassword(dead.user.id, { currentPassword: dead.payload.password, newPassword: NEW_PW }, deadFam);
    expect(await RefreshToken.countDocuments({ userId: dead.user.id, revokedAt: null })).toBe(0);
    expect((await User.findById(dead.user.id).lean()).tokenVersion).toBe(1);
  });
});

describe('ws-ticket binding', () => {
  it('a bearer-only ticket is bound to the session named by the token\'s fid, and works once', async () => {
    const me = await registerUser(ctx.http);
    const r = await ctx.http().post(`${A}/ws-ticket`).set(bearer(me.accessToken)); // no cookie
    expect(r.status).toBe(200);
    expect(consumeTicket(r.body.data.ticket)).toEqual({ userId: me.user.id, familyId: jwt.decode(me.accessToken).fid });
    expect(consumeTicket(r.body.data.ticket)).toBeNull();
  });
  it('a legacy token (no fid) falls back to the refresh cookie when present, and is unbound otherwise', async () => {
    const me = await registerUser(ctx.http);
    const legacy = signAccessToken({ _id: me.user.id, tokenVersion: 0 });
    const withCookie = await ctx.http().post(`${A}/ws-ticket`).set(bearer(legacy)).set('Cookie', `pulse_rt=${me.rt}`);
    expect(consumeTicket(withCookie.body.data.ticket).familyId).toBe(jwt.decode(me.accessToken).fid);
    const without = await ctx.http().post(`${A}/ws-ticket`).set(bearer(legacy));
    expect(consumeTicket(without.body.data.ticket).familyId).toBeNull();
  });
});
