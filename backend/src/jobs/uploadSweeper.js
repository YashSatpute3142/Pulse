import mongoose from 'mongoose';
import { Upload, UPLOAD_UNUSED_TTL_SEC } from '../models/Upload.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { getStorage as defaultGetStorage } from '../services/storage/index.js';

/**
 * Upload sweeper (DATABASE_SCHEMA 3.11 / 13.4, CONTRACT_DECISIONS F2). Runs hourly and removes files nobody will ever see, from
 * storage first and from the registry second, so a storage failure never loses the evidence needed to retry.
 *
 *  Rule A, unused: rows with usedAt = null older than 24 h (the user uploaded and never sent it).
 *    1. CLAIM the row exactly like a message would (usedAt: null -> now). From here a message can no longer claim it, so a file
 *       can never be both sent and destroyed. A row a message claimed first is skipped.
 *    2. destroy the file in storage.
 *    3. ok -> delete the row. Failed -> release the claim (usedAt: null, expiresAt restored) so the next run retries it. The
 *       48 h `expiresAt` TTL is only a backstop and is deliberately longer than the 24 h cutoff.
 *  Rule B, orphans: rows with usedAt set that no message references. That is a claim whose message insert never happened
 *    (crash between claim and insert) or a claim this sweeper itself made and could not finish. Same destroy-then-delete order.
 *    A failed destroy bumps usedAt to now so the row is looked at again next run.
 *
 * Index use (no collection scans): Rule A selects on `expiresAt` (indexed; only unused rows have one; unused older than 24 h
 * is the same as expiresAt < now + 24 h). Rule B's candidate scan is bounded by `_id` and `usedAt`. "Is this file referenced by a
 * message" is ONE exact lookup on the partial index `messages.attachments.publicId_1` (schema v1.3, P1), however long after the claim the
 * message was created; there is no time-window assumption. DEPLOY ORDER: `npm run db:sync-indexes` must have built that index first.
 * A grace period (10 min) keeps in-flight sends out of the check. Rule B only looks back `orphanLookbackMs` (26 h): older orphans are
 * left to the weekly storage-vs-messages job (Chat 08).
 *
 * Never throws: failures are logged and retried next hour. Safe with several instances (every step is an atomic update; destroying
 * twice is harmless).
 */
const HOUR = 60 * 60 * 1000;
export const SWEEPER_DEFAULTS = Object.freeze({
  intervalMs: HOUR,
  initialDelayMs: 60_000,
  unusedAfterMs: 24 * HOUR,
  orphanGraceMs: 10 * 60_000,
  orphanLookbackMs: 26 * HOUR,
  batch: 50,
});
const TTL_MS = UPLOAD_UNUSED_TTL_SEC * 1000;
const oidAt = (ms) => mongoose.Types.ObjectId.createFromTime(Math.floor(ms / 1000));

export function createUploadSweeper({ logger, now = () => new Date(), getStorage = defaultGetStorage, ...overrides } = {}) {
  const o = { ...SWEEPER_DEFAULTS, ...overrides };
  if (o.unusedAfterMs >= TTL_MS) throw new Error('uploadSweeper: unusedAfterMs must be shorter than UPLOAD_UNUSED_TTL_SEC (the TTL is only a backstop)');
  const log = logger ?? { info() {}, warn() {}, error() {} };
  let timer = null;
  let interval = null;
  let inflight = null;
  let lastScanTo = null; // Rule B has examined everything claimed up to here

  /** Destroys files; returns a Set of publicIds confirmed gone. Never throws. */
  async function destroy(storage, rows) {
    try {
      const res = await storage.destroy(rows.map((r) => ({ publicId: r.publicId, kind: r.kind })));
      if (!Array.isArray(res)) return new Set(rows.map((r) => r.publicId)); // legacy adapter: success unless it threw
      return new Set(res.filter((r) => r.ok).map((r) => r.publicId));
    } catch (err) {
      log.warn({ err }, 'upload sweeper: storage.destroy threw');
      return new Set();
    }
  }

  async function sweepUnused(storage, runAt, stats) {
    const cutoffExpires = new Date(runAt.getTime() - o.unusedAfterMs + TTL_MS); // unused for > unusedAfterMs
    let lastId = null;
    for (;;) {
      const candidates = await Upload.find({ usedAt: null, expiresAt: { $lt: cutoffExpires }, ...(lastId ? { _id: { $gt: lastId } } : {}) })
        .sort({ _id: 1 }).limit(o.batch).lean();
      if (!candidates.length) return;
      lastId = candidates[candidates.length - 1]._id;
      const mine = [];
      for (const c of candidates) {
        const row = await Upload.findOneAndUpdate({ _id: c._id, usedAt: null }, { $set: { usedAt: runAt }, $unset: { expiresAt: 1 } }, { new: true }).lean();
        if (row) mine.push(row); else stats.skippedClaimed += 1; // a message got there first: leave it alone
      }
      if (!mine.length) continue;
      const gone = await destroy(storage, mine);
      for (const row of mine) {
        if (gone.has(row.publicId)) {
          await Upload.deleteOne({ _id: row._id, usedAt: runAt });
          stats.unusedDestroyed += 1;
        } else {
          await Upload.updateOne({ _id: row._id, usedAt: runAt }, { $set: { usedAt: null, expiresAt: new Date(row.createdAt.getTime() + TTL_MS) } });
          stats.failed += 1;
          log.warn({ publicId: row.publicId }, 'upload sweeper: could not delete file from storage; will retry next run');
        }
      }
    }
  }

  // Referenced = a message holds the file (exact, index-backed, P1) OR it is the uploader's current avatar (lookup by _id, no new index;
  // CONTRACT_DECISIONS J2). Without the second check Rule B would destroy a live profile photo.
  const referenced = async (row) => !!(await Message.exists({ 'attachments.publicId': row.publicId }))
    || !!(await User.exists({ _id: row.uploaderId, avatarUrl: row.url }));

  async function sweepOrphans(storage, runAt, stats) {
    const cutoff = new Date(runAt.getTime() - o.orphanGraceMs);
    const since = new Date(Math.max(lastScanTo?.getTime() ?? 0, runAt.getTime() - o.orphanLookbackMs));
    let lastId = oidAt(since.getTime() - TTL_MS - 60_000); // a claim happens at most ~48 h after the upload (unused rows are swept before that)
    for (;;) {
      const page = await Upload.find({ _id: { $gt: lastId }, usedAt: { $gt: since, $lte: cutoff } }).sort({ _id: 1 }).limit(o.batch).lean();
      if (!page.length) break;
      lastId = page[page.length - 1]._id;
      const orphans = [];
      for (const row of page) if (!(await referenced(row))) orphans.push(row);
      if (!orphans.length) continue;
      const gone = await destroy(storage, orphans);
      for (const row of orphans) {
        if (gone.has(row.publicId)) {
          await Upload.deleteOne({ _id: row._id, usedAt: row.usedAt });
          stats.orphansDestroyed += 1;
        } else {
          await Upload.updateOne({ _id: row._id, usedAt: row.usedAt }, { $set: { usedAt: runAt } }); // re-enter the next window
          stats.failed += 1;
          log.warn({ publicId: row.publicId }, 'upload sweeper: could not delete orphan from storage; will retry next run');
        }
      }
    }
    lastScanTo = new Date(cutoff.getTime() - 1); // `usedAt > since`: keeps a row bumped to exactly `cutoff` inside the next window
  }

  async function runOnce() {
    if (inflight) return inflight; // never overlap two runs
    inflight = (async () => {
      const stats = { unusedDestroyed: 0, orphansDestroyed: 0, skippedClaimed: 0, failed: 0, skipped: null };
      try {
        const storage = getStorage();
        if (!storage) { stats.skipped = 'no storage configured'; log.warn('upload sweeper: storage is not configured, nothing swept'); return stats; }
        const runAt = now();
        await sweepUnused(storage, runAt, stats);
        await sweepOrphans(storage, runAt, stats);
        if (stats.unusedDestroyed || stats.orphansDestroyed || stats.failed) log.info(stats, 'upload sweeper run finished');
      } catch (err) {
        stats.skipped = 'error';
        log.error({ err }, 'upload sweeper run failed; will retry next run');
      }
      return stats;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  return {
    runOnce,
    start() {
      if (timer || interval) return;
      timer = setTimeout(() => { timer = null; runOnce(); interval = setInterval(runOnce, o.intervalMs); interval.unref?.(); }, o.initialDelayMs);
      timer.unref?.();
    },
    async stop() {
      clearTimeout(timer); clearInterval(interval); timer = null; interval = null;
      await inflight;
    },
  };
}
