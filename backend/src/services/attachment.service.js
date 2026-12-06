import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { LIMITS } from '../constants/limits.js';
import { ALLOWED_MIMES } from '../utils/fileType.js';
import { getStorage } from './storage/index.js';
import { sniff } from '../utils/fileType.js';
import { isMember } from './access.service.js';
import { toAttachment } from '../utils/serializers.js';
import { Upload, UPLOAD_UNUSED_TTL_SEC } from '../models/Upload.js';

const MAX_ATTACHMENTS = 5;
// Drop control characters and path separators from user-supplied names.
const cleanName = (n = '') => [...String(n)].filter((ch) => ch.charCodeAt(0) > 31 && ch.charCodeAt(0) !== 127 && ch !== '/' && ch !== '\\').join('').trim().slice(-200) || 'file';

/** POST /uploads: validates by magic bytes, stores through the adapter, returns the public Attachment shape. */
export async function createUpload(actorId, { buffer, originalname }, { conversationId } = {}) {
  const storage = getStorage();
  if (!storage) throw new ApiError('INTERNAL', 'Uploads are not configured on this server.');
  if (conversationId && !(await isMember(conversationId, actorId))) throw ApiError.notFound('Conversation not found.');

  const type = sniff(buffer, originalname);
  if (!type) throw new ApiError('UNSUPPORTED_MEDIA', 'This file type is not allowed.');

  const stored = await storage.upload({ buffer, kind: type.kind, ext: type.ext, userId: String(actorId), mime: type.mime, name: originalname });
  // Registry (DATABASE_SCHEMA 3.11): the row is the authority for "this url belongs to this user and is not used yet".
  // If it cannot be written the file would be unclaimable and unsweepable, so remove it from storage and fail the request.
  try {
    await Upload.create({ uploaderId: actorId, kind: type.kind, url: stored.url, publicId: stored.publicId });
  } catch (err) {
    await destroyAttachments([{ publicId: stored.publicId, kind: type.kind }]);
    throw err;
  }
  return toAttachment({ kind: type.kind, url: stored.url, name: cleanName(originalname), mime: type.mime, size: buffer.length, width: stored.width, height: stored.height });
}

function parseOwned(url, kind, actorId) {
  const cloud = env.CLOUDINARY_CLOUD_NAME;
  if (!cloud) return null;
  const resource = kind === 'image' ? 'image' : 'raw';
  const rx = new RegExp(`^https://res\\.cloudinary\\.com/${cloud.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/${resource}/upload/(?:v\\d+/)?(pulse/${actorId}/[A-Za-z0-9_-]{8,40}(?:\\.[a-z0-9]{1,5})?)$`);
  const m = rx.exec(url);
  if (!m) return null;
  return kind === 'image' ? m[1].replace(/\.[a-z0-9]{1,5}$/, '') : m[1]; // images: publicId has no extension
}

/**
 * Cheap, database-free checks on one client-supplied descriptor. Throws FORBIDDEN. The path check (`pulse/<actorId>/...` inside a
 * Cloudinary URL of OUR cloud) stays as a second, cheap guard; the registry claim below is the authority (DATABASE_SCHEMA 3.11).
 */
function checkDescriptor(actorId, a) {
  const ok = a && (a.kind === 'image' || a.kind === 'file') && typeof a.url === 'string' && ALLOWED_MIMES.has(a.mime)
    && Number.isFinite(a.size) && a.size > 0 && a.size <= LIMITS.ATTACHMENT_MAX_BYTES;
  if (!ok || !parseOwned(a.url, a.kind, String(actorId))) throw ApiError.forbidden('Attachment not allowed.');
}

/**
 * CHAT_MESSAGE attachments (client-supplied descriptors) -> verified server-side records for Message.attachments.
 * API_CONTRACT 4.6 / CONTRACT_DECISIONS A5: each attachment is CLAIMED atomically in the uploads registry:
 *   Upload.findOneAndUpdate({ url, uploaderId: actor, usedAt: null }, { $set: { usedAt }, $unset: { expiresAt } })
 * null (unknown url, someone else's file, or already used) => FORBIDDEN. `publicId` and `kind` come from the row, never from the client.
 * Claiming is what makes a file single-use. The caller MUST call `release()` if the message insert then fails.
 * All descriptors are shape-checked before any claim is made, and a failure part-way releases the claims already made.
 * @returns {Promise<{ records: object[], release: () => Promise<void> }>}
 */
export async function claimAttachments(actorId, attachments = []) {
  if (!Array.isArray(attachments)) throw ApiError.validation('Invalid attachments.', { attachments: 'Invalid attachments.' });
  if (attachments.length > MAX_ATTACHMENTS) throw ApiError.validation(`Attach at most ${MAX_ATTACHMENTS} files.`, { attachments: `At most ${MAX_ATTACHMENTS}.` });
  for (const a of attachments) checkDescriptor(actorId, a);
  if (new Set(attachments.map((a) => a.url)).size !== attachments.length) throw ApiError.forbidden('Attachment not allowed.'); // the same file twice

  const usedAt = new Date();
  const claimed = []; // Upload rows as claimed (new: true)
  const release = async () => {
    await Promise.all(claimed.map((row) => Upload.updateOne(
      { _id: row._id, usedAt }, // only undo OUR claim
      { $set: { usedAt: null, expiresAt: new Date(row.createdAt.getTime() + UPLOAD_UNUSED_TTL_SEC * 1000) } },
    )));
  };

  const records = [];
  try {
    for (const a of attachments) {
      const row = await Upload.findOneAndUpdate(
        { url: a.url, uploaderId: actorId, usedAt: null },
        { $set: { usedAt }, $unset: { expiresAt: 1 } },
        { new: true },
      ).lean();
      if (!row) throw ApiError.forbidden('Attachment not allowed.');
      claimed.push(row);
      records.push({
        kind: row.kind, url: row.url, publicId: row.publicId, name: cleanName(a.name), mime: a.mime, size: a.size,
        ...(Number.isFinite(a.width) ? { width: a.width } : {}), ...(Number.isFinite(a.height) ? { height: a.height } : {}),
      });
    }
  } catch (err) {
    await release();
    throw err;
  }
  return { records, release };
}

/**
 * Removes files from storage. Never throws. Returns the publicIds that were confirmed gone (an adapter that returns nothing is
 * treated as "all succeeded"); failures are the ones missing from the result.
 */
export async function destroyAttachments(attachments = []) {
  const storage = getStorage();
  if (!storage || !attachments.length) return [];
  try {
    const res = await storage.destroy(attachments.map((a) => ({ publicId: a.publicId, kind: a.kind })));
    if (!Array.isArray(res)) return attachments.map((a) => a.publicId);
    return res.filter((r) => r.ok).map((r) => r.publicId);
  } catch { return []; }
}
