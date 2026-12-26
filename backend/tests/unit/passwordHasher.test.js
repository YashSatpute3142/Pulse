// BUG-3 (X9): password hashing must not block the event loop. Real bcryptjs, real worker threads, nothing mocked.
import { describe, it, expect, afterAll } from 'vitest';
import bcrypt from 'bcryptjs';
import { hashPassword, comparePassword, passwordHasherStats, stopPasswordHasher, __killWorkersForTest } from '../../src/utils/passwordHasher.js';

afterAll(stopPasswordHasher);

/** Longest time the event loop went without running a 5 ms timer while `fn` ran. */
async function maxLoopGap(fn) {
  let last = performance.now();
  let max = 0;
  const t = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 5);
  try { await fn(); } finally { clearInterval(t); }
  return max;
}
const PW = 'correct horse battery';

describe('compatibility with bcryptjs (existing hashes keep working, nothing to migrate)', () => {
  it('a pool hash verifies with bcryptjs and a bcryptjs hash verifies in the pool, at the requested cost', async () => {
    const h = await hashPassword(PW, 5);
    expect(h).toMatch(/^\$2[aby]\$05\$/);
    expect(bcrypt.compareSync(PW, h)).toBe(true);
    expect(bcrypt.compareSync('wrong', h)).toBe(false);
    const legacy = bcrypt.hashSync(PW, 6);
    expect(await comparePassword(PW, legacy)).toBe(true);
    expect(await comparePassword('wrong', legacy)).toBe(false);
  });
  it('defaults to BCRYPT_COST; unicode and 72-byte passwords behave like bcryptjs', async () => {
    const h = await hashPassword(PW);
    expect(h).toMatch(/^\$2[aby]\$04\$/); // tests run with BCRYPT_COST=4
    const uni = 'pässwörd-日本語-🔑';
    expect(await comparePassword(uni, await hashPassword(uni))).toBe(true);
    const long = 'a'.repeat(72);
    expect(await comparePassword(long, bcrypt.hashSync(long, 4))).toBe(true);
  });
  it('a malformed hash is a plain false, not a crash or a hang', async () => {
    expect(await comparePassword(PW, 'not-a-bcrypt-hash')).toBe(false);
    expect(await comparePassword(PW, '')).toBe(false);
  });
  it('concurrent results are matched to the right caller (no cross-talk)', async () => {
    const pws = Array.from({ length: 12 }, (_, i) => `password-number-${i}`);
    const hashes = await Promise.all(pws.map((p) => hashPassword(p, 4)));
    const checks = await Promise.all(pws.map((p, i) => comparePassword(p, hashes[(i + 1) % pws.length])));
    expect(checks.every((c) => c === false)).toBe(true);
    const own = await Promise.all(pws.map((p, i) => comparePassword(p, hashes[i])));
    expect(own.every(Boolean)).toBe(true);
  });
});

describe('the event loop stays responsive', () => {
  it('10 concurrent hashes at cost 10: bcryptjs in-process stalls the loop, the pool does not', async () => {
    const N = 10;
    const inlineGap = await maxLoopGap(() => Promise.all(Array.from({ length: N }, () => bcrypt.hash(PW, 10)))); // what the server did before
    const before = passwordHasherStats().completed;
    const poolGap = await maxLoopGap(() => Promise.all(Array.from({ length: N }, () => hashPassword(PW, 10))));
    expect(passwordHasherStats().completed - before).toBe(N); // they really went through the workers
    expect(inlineGap).toBeGreaterThan(300);                    // the problem is real on this machine
    expect(poolGap).toBeLessThan(150);                         // the fix
    expect(poolGap).toBeLessThan(inlineGap / 3);
  }, 60_000);
  it('compare is off-thread as well', async () => {
    const h = bcrypt.hashSync(PW, 10);
    const gap = await maxLoopGap(() => Promise.all(Array.from({ length: 10 }, () => comparePassword(PW, h))));
    expect(gap).toBeLessThan(150);
  }, 60_000);
});

describe('pool behaviour', () => {
  it('starts lazily, never more workers than the size, queues the rest', async () => {
    await stopPasswordHasher();
    const s0 = passwordHasherStats();
    expect(s0.workers).toBe(0);
    await Promise.all(Array.from({ length: 30 }, () => hashPassword(PW, 4)));
    const s1 = passwordHasherStats();
    expect(s1.workers).toBeGreaterThanOrEqual(1);
    expect(s1.workers).toBeLessThanOrEqual(s1.size);
    expect(s1.queued).toBe(0);
  });
  it('a worker that dies mid-job does not fail the caller: the job is redone in-process, and the pool recovers', async () => {
    await hashPassword(PW, 4); // make sure workers exist
    const fell = passwordHasherStats().fellBack;
    const pending = Promise.all(Array.from({ length: 4 }, () => hashPassword(PW, 8))); // in flight
    __killWorkersForTest();
    const hashes = await pending;
    expect(hashes.every((h) => bcrypt.compareSync(PW, h))).toBe(true);
    expect(passwordHasherStats().fellBack).toBeGreaterThan(fell);
    expect(await comparePassword(PW, await hashPassword(PW, 4))).toBe(true); // a fresh worker takes over
  }, 60_000);
  it('stopPasswordHasher terminates the workers; later calls start new ones', async () => {
    await hashPassword(PW, 4);
    await stopPasswordHasher();
    expect(passwordHasherStats().workers).toBe(0);
    expect(await comparePassword(PW, bcrypt.hashSync(PW, 4))).toBe(true);
    expect(passwordHasherStats().workers).toBeGreaterThanOrEqual(1);
  });
});
