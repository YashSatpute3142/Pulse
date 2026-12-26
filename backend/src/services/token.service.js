import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { ApiError } from '../utils/ApiError.js';
import { hashRefreshToken, randomToken, randomId, ttlToMs } from '../utils/crypto.js';
import { events, EVENTS } from '../utils/events.js';

const MAX_LEEWAY_HOPS = 3; // CONTRACT_DECISIONS B4 (Option 1): the presented token may be up to 3 rotations behind the head, all within the leeway

const ISSUER = 'pulse';
const AUDIENCE = 'pulse-api';

/**
 * `tv` = tokenVersion, `fid` = the refresh family (session) this token belongs to. `fid` lets endpoints outside /auth know WHICH session
 * is calling without the refresh cookie, which the browser only sends to /api/v1/auth (CONTRACT_DECISIONS J5, BUG-7).
 */
export function signAccessToken(user, familyId = null) {
  return jwt.sign({ tv: user.tokenVersion ?? 0, ...(familyId ? { fid: String(familyId) } : {}) }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: String(user._id),
    expiresIn: env.ACCESS_TOKEN_TTL,
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
  } catch (err) {
    throw ApiError.unauthenticated(err?.name === 'TokenExpiredError' ? 'Session expired.' : 'Invalid token.');
  }
}

/** Create a refresh token. New login = new family; rotation passes the existing familyId. */
export async function issueRefreshToken(userId, { familyId = randomId(), userAgent = '', ip = '', _id } = {}) {
  const token = randomToken();
  const doc = await RefreshToken.create({
    ...(_id ? { _id } : {}),
    userId,
    tokenHash: hashRefreshToken(token),
    familyId,
    expiresAt: new Date(Date.now() + ttlToMs(env.REFRESH_TOKEN_TTL)),
    userAgent: String(userAgent).slice(0, 300),
    ip: String(ip).slice(0, 64),
  });
  return { token, doc };
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * B4 leeway: starting from a REVOKED token that was already rotated, follow `replacedBy` to the family's head (the one unrevoked
 * successor). Returns the head, or null when this is not a benign race. It is only benign when
 *  - every revoked token on the way was revoked by a ROTATION (it has `replacedBy`) at most REFRESH_REUSE_LEEWAY_SEC ago,
 *  - the head is at most MAX_LEEWAY_HOPS rotations away, in the same family, and not expired.
 * A token revoked by logout / revoke-all has no `replacedBy` (or leads to a revoked head with none), so it can never use the leeway.
 */
async function findHeadWithinLeeway(start, leewayMs) {
  const cutoff = Date.now() - leewayMs;
  let cur = start;
  for (let hops = 1; hops <= MAX_LEEWAY_HOPS; hops += 1) {
    if (!cur.revokedAt || cur.revokedAt.getTime() < cutoff || !cur.replacedBy) return null;
    // The successor row is inserted a few ms after the claim that points at it: allow it a moment to appear.
    let next = null;
    for (let i = 0; i < 4 && !next; i += 1) {
      next = await RefreshToken.findById(cur.replacedBy).lean();
      if (!next) await sleep(25);
    }
    if (!next || next.familyId !== start.familyId || String(next.userId) !== String(start.userId)) return null;
    if (!next.revokedAt) return next.expiresAt.getTime() > Date.now() ? next : null;
    cur = next;
  }
  return null; // more than MAX_LEEWAY_HOPS behind
}

/**
 * Rotate: atomically revoke the presented token and issue its successor in the same family. The claim also sets `replacedBy` (the
 * successor's id is generated first), so a rotated token never exists without its link.
 *  - unknown / expired token         -> UNAUTHENTICATED
 *  - already-revoked token presented -> inside the reuse leeway (B4) it is a benign multi-tab race: rotate AGAIN from the family's
 *    head (up to 3 hops, all rotations <= REFRESH_REUSE_LEEWAY_SEC ago). Anything else is reuse = theft signal: revoke the whole
 *    family, close the user's sockets (4002), -> TOKEN_REUSED.
 * Atomic claims guarantee that of two concurrent refreshes only one wins a given token. A request that loses the claim on the head
 * re-reads the chain and tries once more (the head has moved on); if that also loses, or the chain has meanwhile moved out of reach, it
 * fails with UNAUTHENTICATED WITHOUT revoking the family: contention is not evidence of theft, and revoking would log out the requests
 * that won. Known consequence of the 3-hop cap: when 5 or more requests present the SAME stale token simultaneously, the latecomers
 * start more than 3 rotations behind and get TOKEN_REUSED (the client's cross-tab Web Lock prevents this in practice).
 */
export async function rotateRefreshToken(presented, meta = {}) {
  const tokenHash = hashRefreshToken(presented);
  const now = new Date();
  const newId = new mongoose.Types.ObjectId();

  const old = await RefreshToken.findOneAndUpdate(
    { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { revokedAt: now, replacedBy: newId } },
    { new: false },
  );
  if (old) {
    const { token } = await issueRefreshToken(old.userId, { familyId: old.familyId, ...meta, _id: newId });
    return { token, userId: old.userId, familyId: old.familyId };
  }

  const existing = await RefreshToken.findOne({ tokenHash }).lean();
  if (!existing || !existing.revokedAt) throw ApiError.unauthenticated('Session expired.'); // unknown, or merely expired

  const leewayMs = env.REFRESH_REUSE_LEEWAY_SEC * 1000;
  if (leewayMs > 0) {
    for (let attempt = 0; attempt < 2; attempt += 1) { // the second attempt is the single retry after a lost head claim
      const head = await findHeadWithinLeeway(existing, leewayMs);
      // First look finds no head: genuinely stale or old, so reuse. On the retry the first look WAS benign, so an empty result only
      // means the chain moved on (other racers rotated meanwhile): contention, not theft.
      if (!head) { if (attempt === 1) throw ApiError.unauthenticated('Session expired.'); break; }
      const claimedAt = new Date();
      const claimed = await RefreshToken.findOneAndUpdate(
        { _id: head._id, revokedAt: null, expiresAt: { $gt: claimedAt } },
        { $set: { revokedAt: claimedAt, replacedBy: newId } },
        { new: false },
      );
      if (claimed) {
        const { token } = await issueRefreshToken(claimed.userId, { familyId: claimed.familyId, ...meta, _id: newId });
        return { token, userId: claimed.userId, familyId: claimed.familyId };
      }
      if (attempt === 1) throw ApiError.unauthenticated('Session expired.'); // lost twice: contention, not theft
    }
  }

  await revokeFamily(existing.userId, existing.familyId);
  events.emit(EVENTS.SESSION_REVOKED, { userId: String(existing.userId) }); // B4: close that user's sockets with 4002
  throw ApiError.tokenReused();
}

export function revokeFamily(userId, familyId) {
  return RefreshToken.updateMany({ userId, familyId, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

export function revokeAllForUser(userId, { exceptFamilyId } = {}) {
  const filter = { userId, revokedAt: null };
  if (exceptFamilyId) filter.familyId = { $ne: exceptFamilyId };
  return RefreshToken.updateMany(filter, { $set: { revokedAt: new Date() } });
}

/** Family of a presented token, without rotating (used by logout and password change). */
export async function findFamilyByToken(presented) {
  if (!presented) return null;
  const doc = await RefreshToken.findOne({ tokenHash: hashRefreshToken(presented) }).select('userId familyId').lean();
  return doc ? { userId: doc.userId, familyId: doc.familyId } : null;
}
