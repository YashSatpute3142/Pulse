import { describe, it, expect } from 'vitest';
import { cropRect } from './cropMath.js';
import { checkAvatarFile, validatePasswordChange, validateProfile } from './validation.js';

describe('cropRect', () => {
  it('takes the largest centred square at zoom 1', () => {
    expect(cropRect(800, 600)).toEqual({ sx: 100, sy: 0, size: 600 });
    expect(cropRect(600, 800)).toEqual({ sx: 0, sy: 100, size: 600 });
  });
  it('zooms in around the centre and stays inside the image', () => {
    expect(cropRect(1000, 1000, 2)).toEqual({ sx: 250, sy: 250, size: 500 });
    const edge = cropRect(1000, 1000, 2, 0, 1);
    expect(edge).toEqual({ sx: 0, sy: 500, size: 500 });
    const far = cropRect(1000, 1000, 4, 5, -5);
    expect(far.sx + far.size).toBeLessThanOrEqual(1000);
    expect(far.sy).toBe(0);
  });
  it('never zooms out below 1', () => {
    expect(cropRect(500, 500, 0.2).size).toBe(500);
  });
});

describe('validateProfile', () => {
  it('requires a name of at most 40 characters and a bio of at most 160', () => {
    expect(validateProfile({ displayName: '  ', bio: '' }).displayName).toBeTruthy();
    expect(validateProfile({ displayName: 'a'.repeat(40), bio: 'b'.repeat(160) })).toEqual({});
    expect(validateProfile({ displayName: 'a'.repeat(41), bio: '' }).displayName).toBeTruthy();
    expect(validateProfile({ displayName: 'ok', bio: 'b'.repeat(161) }).bio).toBeTruthy();
  });
  it('rejects control characters in the name', () => {
    expect(validateProfile({ displayName: 'a\u0007b', bio: '' }).displayName).toBeTruthy();
  });
});

describe('validatePasswordChange', () => {
  const me = { username: 'aarav', email: 'a@x.io' };
  const ok = { currentPassword: 'old-password', newPassword: 'new-password-1', confirmPassword: 'new-password-1' };
  it('accepts a valid change', () => { expect(validatePasswordChange(ok, me)).toEqual({}); });
  it('applies the register rules: 8 to 72 characters, not username or email', () => {
    expect(validatePasswordChange({ ...ok, newPassword: 'short', confirmPassword: 'short' }, me).newPassword).toBeTruthy();
    expect(validatePasswordChange({ ...ok, newPassword: 'x'.repeat(73), confirmPassword: 'x'.repeat(73) }, me).newPassword).toBeTruthy();
    expect(validatePasswordChange({ ...ok, newPassword: 'a@x.io', confirmPassword: 'a@x.io' }, me).newPassword).toBeTruthy();
  });
  it('needs the current password, a different new one, and a matching confirmation', () => {
    expect(validatePasswordChange({ ...ok, currentPassword: '' }, me).currentPassword).toBeTruthy();
    expect(validatePasswordChange({ ...ok, newPassword: 'old-password', confirmPassword: 'old-password' }, me).newPassword).toBeTruthy();
    expect(validatePasswordChange({ ...ok, confirmPassword: 'different-1' }, me).confirmPassword).toBeTruthy();
  });
});

describe('checkAvatarFile', () => {
  const f = (type, size) => ({ type, size });
  it('accepts jpeg, png, webp up to 2 MB', () => {
    for (const t of ['image/jpeg', 'image/png', 'image/webp']) expect(checkAvatarFile(f(t, 2 * 1024 * 1024))).toBe('');
  });
  it('rejects other types and files over 2 MB', () => {
    expect(checkAvatarFile(f('image/gif', 10))).toMatch(/JPEG, PNG or WebP/);
    expect(checkAvatarFile(f('application/pdf', 10))).toBeTruthy();
    expect(checkAvatarFile(f('image/png', 2 * 1024 * 1024 + 1))).toMatch(/2 MB/);
    expect(checkAvatarFile(null)).toBeTruthy();
  });
});
