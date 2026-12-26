import { AVATAR_MAX_BYTES, AVATAR_TYPES, BIO_MAX, NAME_MAX, PASSWORD_MAX, PASSWORD_MIN } from './constants.js';

// Control characters are rejected by the server (API_CONTRACT 4.2a).
const hasControl = (str) => [...str].some((ch) => { const c = ch.codePointAt(0); return c < 32 || c === 127; });

// Client checks give fast feedback only; the server is authoritative (API_CONTRACT 4.2).
export function validateProfile({ displayName, bio }) {
  const e = {};
  const name = displayName.trim();
  if (!name) e.displayName = 'Enter your name.';
  else if (name.length > NAME_MAX) e.displayName = `Use at most ${NAME_MAX} characters.`;
  else if (hasControl(name)) e.displayName = 'Remove special control characters.';
  if (bio.length > BIO_MAX) e.bio = `Use at most ${BIO_MAX} characters.`;
  return e;
}

/** Same password rules as register (8 to 72 characters, not your username or email) plus confirmation. */
export function validatePasswordChange({ currentPassword, newPassword, confirmPassword }, user) {
  const e = {};
  if (!currentPassword) e.currentPassword = 'Enter your current password.';
  if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) e.newPassword = `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`;
  else if (newPassword === user?.username || newPassword === user?.email) e.newPassword = 'Password cannot match your username or email.';
  else if (currentPassword && newPassword === currentPassword) e.newPassword = 'Choose a password different from your current one.';
  if (!e.newPassword && confirmPassword !== newPassword) e.confirmPassword = 'The two passwords do not match.';
  return e;
}

/** @returns {string} error text, or '' when the file is acceptable. */
export function checkAvatarFile(file) {
  if (!file) return 'Choose an image.';
  if (!AVATAR_TYPES.includes(file.type)) return 'Use a JPEG, PNG or WebP image.';
  if (file.size > AVATAR_MAX_BYTES) return 'That image is larger than 2 MB. Choose a smaller one.';
  return '';
}
