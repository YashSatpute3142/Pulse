import { DRAWABLE_ROOM_STATUS } from './constants.js';
import { myRole } from '../conversations/utils.js';

/** Context: { ownerType: 'conversation'|'room', conversation?, room?, meId }. The server enforces these too. */
export function canDraw({ ownerType, room }) {
  if (ownerType === 'room') return !!room && DRAWABLE_ROOM_STATUS.has(room.status);
  return true;
}
/** Clear: group = owner/admin; direct = both members; room = host while lobby/running. */
export function canClear({ ownerType, conversation, room, meId }) {
  if (ownerType === 'room') return !!room && room.hostId === meId && DRAWABLE_ROOM_STATUS.has(room.status);
  if (!conversation) return false;
  if (conversation.type === 'direct') return true;
  const role = myRole(conversation, meId);
  return role === 'owner' || role === 'admin';
}
