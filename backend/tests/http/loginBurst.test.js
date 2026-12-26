// BUG-3 (X9) at the HTTP level: a burst of logins must not freeze /health or the other requests. Real MongoDB, real bcryptjs, real worker pool.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.hoisted(() => { process.env.BCRYPT_COST = '10'; }); // before the app reads its config: each hash/compare then takes real CPU time
import { startTestApp, resetDb, registerUser, mongoose } from '../helpers/app.js';
import { passwordHasherStats, stopPasswordHasher } from '../../src/utils/passwordHasher.js';

let ctx;
beforeAll(async () => { ctx = await startTestApp(); await resetDb(); });
afterAll(async () => { await stopPasswordHasher(); await mongoose.connection.dropDatabase(); await ctx.stop(); });

describe('login burst', () => {
  it('16 simultaneous logins all succeed through the pool while /health keeps answering quickly', async () => {
    const users = [];
    for (let i = 0; i < 16; i++) users.push(await registerUser(ctx.http));
    const done0 = passwordHasherStats().completed;

    let stop = false;
    let worst = 0;
    let polls = 0;
    const poller = (async () => {
      while (!stop) {
        const t = performance.now();
        const r = await ctx.http().get('/health');
        worst = Math.max(worst, performance.now() - t);
        polls += 1;
        expect(r.status).toBe(200);
        await new Promise((res) => setTimeout(res, 10));
      }
    })();
    const logins = await Promise.all(users.map((u) => ctx.http().post('/api/v1/auth/login').send({ identifier: u.payload.email, password: u.payload.password })));
    stop = true;
    await poller;

    expect(logins.map((r) => r.status)).toEqual(Array(16).fill(200));
    expect(passwordHasherStats().completed - done0).toBeGreaterThanOrEqual(16); // the compares ran in the workers
    expect(polls).toBeGreaterThan(3);   // health was actually served DURING the burst, not only before or after it
    expect(worst).toBeLessThan(400);    // in-process bcryptjs gave about 900 ms here (10 at cost 10), 3 to 4 s at cost 12 with 20
  }, 120_000);

  it('wrong passwords and unknown users still fail identically (the timing-equalizer compare also runs in the pool)', async () => {
    const u = await registerUser(ctx.http);
    const wrong = await ctx.http().post('/api/v1/auth/login').send({ identifier: u.payload.email, password: 'definitely-wrong-password' });
    const none = await ctx.http().post('/api/v1/auth/login').send({ identifier: 'nobody@example.com', password: 'definitely-wrong-password' });
    expect([wrong.status, none.status]).toEqual([401, 401]);
    expect(wrong.body.error.message).toBe(none.body.error.message);
  });
});
