// API_CONTRACT 4.2 / 4.2a (profile management, Chat 00 decisions 2026-12-20).
export const NAME_MAX = 40;
export const BIO_MAX = 160;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const AVATAR_ACCEPT = AVATAR_TYPES.join(',');
export const AVATAR_PX = 512; // client crops to a square this size
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72;
