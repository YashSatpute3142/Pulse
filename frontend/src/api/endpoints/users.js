import { api } from '../client.js';

export const usersApi = {
  // API_CONTRACT 4.2 / 4.2a. PATCH returns Me; password change is 204; GET /users/:id returns User + friendship.
  updateProfile: (body) => api.patch('/users/me', body).then((r) => r.data), // { displayName?, bio?, avatarUrl? } -> Me
  changePassword: (body) => api.post('/users/me/password', body).then(() => undefined), // { currentPassword, newPassword }
  get: (id) => api.get(`/users/${encodeURIComponent(id)}`).then((r) => r.data), // User & { friendship }
  // Contract 4.2 (master plan's /users/me/privacy is superseded by /settings).
  updateSettings: (body) => api.patch('/users/me/settings', body).then((r) => r.data),
  search: (q) => api.get(`/users/search?q=${encodeURIComponent(q)}`).then((r) => r.data), // User[] (max 20)
};
