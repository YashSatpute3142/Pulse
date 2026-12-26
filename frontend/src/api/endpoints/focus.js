import { api } from '../client.js';

// API_CONTRACT 4.8. Creating, joining and chatting go over the WebSocket (WEBSOCKET_PROTOCOL ROOM_*).
export const focusApi = {
  list: (scope) => api.get(`/focus-rooms?scope=${scope}`).then((r) => r.data), // FocusRoom[]
  // Read-only access to a room that has ended (the socket join refuses those). Messages come newest first.
  get: (roomId) => api.get(`/focus-rooms/${encodeURIComponent(roomId)}`).then((r) => r.data), // FocusRoom
  messages: (roomId, limit = 50) => api.get(`/focus-rooms/${encodeURIComponent(roomId)}/messages?limit=${limit}`).then((r) => r.data), // RoomMessage[]
};
