// Worker thread of the password hasher pool (see passwordHasher.js). Runs bcryptjs synchronously: the thread has nothing else to do,
// and the main thread (HTTP, WebSocket, timers) is never blocked by it. Same library, same hash format as before ($2a/$2b), no native build.
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', ({ id, op, password, hash, cost }) => {
  try {
    const value = op === 'hash' ? bcrypt.hashSync(password, cost) : bcrypt.compareSync(password, hash);
    parentPort.postMessage({ id, ok: true, value });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
});
