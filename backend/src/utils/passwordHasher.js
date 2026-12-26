import { Worker } from 'node:worker_threads';
import os from 'node:os';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

// BUG-3 (X9, 2026-12-18): bcryptjs is pure JavaScript. Its async API only slices the work, so 20 simultaneous logins at cost 12 kept the single
// event loop busy for 4 to 6 s: /health took up to 4 s and WebSocket traffic (messages, typing, timers) froze for everyone.
// This pool moves hashing and comparing to worker threads. The main thread only posts a message and awaits the answer.
//  - Same library and the same hashes as before: existing password hashes keep working, nothing to migrate, no native module to build.
//  - Size: env BCRYPT_WORKERS (default: min(4, CPUs - 1), at least 1). 0 = no workers, bcryptjs runs in-process as before (escape hatch).
//  - Workers start lazily, are unref'd (they never keep the process alive) and are stopped by stopPasswordHasher() on shutdown.
//  - One job per worker at a time, FIFO queue. If a worker dies mid-job the job is redone in-process, so a login never fails because of the pool.
// The rate limits (RATE_LIMIT_AUTH_PER_MIN) and CONTRACT H2 are untouched; a burst now takes about the same wall time on a multi-core
// machine (or longer on one core) but the server stays responsive while it runs.

const WORKER_URL = new URL('./passwordWorker.js', import.meta.url);

const defaultSize = () => Math.max(1, Math.min(4, (os.availableParallelism?.() ?? os.cpus().length) - 1));
const poolSize = () => (env.BCRYPT_WORKERS ?? defaultSize());

const idle = [];        // workers waiting for a job
const busy = new Map(); // worker -> its current job
const queue = [];       // jobs waiting for a worker
let spawned = 0;
let completed = 0;
let fellBack = 0;
let nextId = 1;

const inline = (job) => (job.op === 'hash' ? bcrypt.hash(job.password, job.cost) : bcrypt.compare(job.password, job.hash));

function spawn() {
  const w = new Worker(WORKER_URL);
  w.unref();
  spawned += 1;
  w.on('message', (m) => {
    const job = busy.get(w);
    if (!job || job.id !== m.id) return;
    busy.delete(w);
    completed += 1;
    if (m.ok) job.resolve(m.value); else job.reject(new Error(m.error));
    idle.push(w);
    pump();
  });
  const dead = () => {
    const i = idle.indexOf(w);
    if (i >= 0) idle.splice(i, 1);
    const job = busy.get(w);
    busy.delete(w);
    if (job) { fellBack += 1; inline(job).then(job.resolve, job.reject); } // redo in-process: the caller never sees the crash
    pump();
  };
  w.on('error', dead);
  w.on('exit', () => { if (idle.includes(w) || busy.has(w)) dead(); });
  return w;
}

function pump() {
  while (queue.length) {
    let w = idle.pop();
    if (!w && idle.length + busy.size < poolSize()) {
      try { w = spawn(); } catch { break; }
    }
    if (!w) break;
    const job = queue.shift();
    busy.set(w, job);
    w.postMessage({ id: job.id, op: job.op, password: job.password, hash: job.hash, cost: job.cost });
  }
  if (queue.length && idle.length + busy.size === 0) { // no worker could be started at all: degrade to in-process hashing
    for (const job of queue.splice(0)) { fellBack += 1; inline(job).then(job.resolve, job.reject); }
  }
}

function run(op, fields) {
  const job = { id: nextId++, op, ...fields };
  if (poolSize() === 0) return inline(job);
  return new Promise((resolve, reject) => { queue.push({ ...job, resolve, reject }); pump(); });
}

/** bcrypt hash of `password` (default cost: BCRYPT_COST). */
export const hashPassword = (password, cost = env.BCRYPT_COST) => run('hash', { password, cost });
/** true if `password` matches the bcrypt `hash`. */
export const comparePassword = (password, hash) => run('compare', { password, hash });

/** For tests and diagnostics. */
export const passwordHasherStats = () => ({ size: poolSize(), workers: idle.length + busy.size, spawned, completed, fellBack, queued: queue.length });

/** Stops the workers (server shutdown). A later call starts new ones, so this is safe to call more than once. */
export async function stopPasswordHasher() {
  const all = [...idle, ...busy.keys()];
  idle.length = 0;
  for (const [w, job] of [...busy]) { busy.delete(w); job.reject(new Error('Password hasher stopped.')); }
  for (const job of queue.splice(0)) job.reject(new Error('Password hasher stopped.'));
  await Promise.all(all.map((w) => { w.removeAllListeners('exit'); w.removeAllListeners('error'); return w.terminate(); }));
}

/** Test hook: kills every worker without telling the pool (simulates a crash). */
export function __killWorkersForTest() {
  for (const w of [...idle, ...busy.keys()]) w.terminate();
}
