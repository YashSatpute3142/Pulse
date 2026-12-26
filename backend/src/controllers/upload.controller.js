import { z } from 'zod';
import { createUpload } from '../services/attachment.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { objectId } from '../validators/common.js';

const fields = z.object({ conversationId: objectId.optional(), purpose: z.enum(['attachment', 'avatar']).default('attachment') });

export const upload = asyncHandler(async (req, res) => {
  const parsed = fields.safeParse({ conversationId: req.body?.conversationId || undefined, purpose: req.body?.purpose || undefined });
  if (!parsed.success) {
    const bad = parsed.error.issues[0]?.path[0] === 'purpose' ? 'purpose' : 'conversationId';
    throw ApiError.validation(bad === 'purpose' ? 'purpose must be attachment or avatar.' : 'Invalid conversationId.', { [bad]: 'Invalid value.' });
  }
  if (parsed.data.purpose === 'avatar' && parsed.data.conversationId) throw ApiError.validation('A profile photo does not belong to a conversation.', { conversationId: 'Not allowed with purpose=avatar.' });
  const attachment = await createUpload(req.user.id, req.file, parsed.data);
  res.status(201).json({ data: attachment });
});
