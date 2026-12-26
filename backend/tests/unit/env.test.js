// UNIT tests (no database): environment validation and cookie policy.
import { describe, it, expect } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const base = {
  NODE_ENV: 'development',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/pulse',
  JWT_ACCESS_SECRET: 'change-me-access',
  JWT_REFRESH_SECRET: 'change-me-refresh',
  CLIENT_ORIGINS: 'http://localhost:5173',
};
const prod = {
  ...base,
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  CLIENT_ORIGINS: 'https://pulse.vercel.app',
  CLOUDINARY_CLOUD_NAME: 'x', CLOUDINARY_API_KEY: 'y', CLOUDINARY_API_SECRET: 'z',
};

describe('BCRYPT_WORKERS (BUG-3)', () => {
  it('is optional (unset = automatic), accepts 0 to 16, rejects negatives, fractions and more than 16', () => {
    expect(parseEnv(base).BCRYPT_WORKERS).toBeUndefined();
    expect(parseEnv({ ...base, BCRYPT_WORKERS: '0' }).BCRYPT_WORKERS).toBe(0);
    expect(parseEnv({ ...base, BCRYPT_WORKERS: '3' }).BCRYPT_WORKERS).toBe(3);
    for (const bad of ['-1', '1.5', '17', 'many']) expect(() => parseEnv({ ...base, BCRYPT_WORKERS: bad }), bad).toThrow();
  });
});

describe('parseEnv', () => {
  it('accepts the documented .env.example values in development', () => {
    const e = parseEnv(base);
    expect(e.PORT).toBe(8080);
    expect(e.CLIENT_ORIGINS_LIST).toEqual(['http://localhost:5173']);
    expect(e.BCRYPT_COST).toBe(12);
  });
  it('development: SameSite=Lax, not Secure', () => {
    const e = parseEnv(base);
    expect(e.COOKIE_SAMESITE).toBe('lax');
    expect(e.COOKIE_SECURE).toBe(false);
  });
  it('production: SameSite=Lax by default (B5), Secure; SameSite=None only when asked for explicitly, and it forces Secure', () => {
    const e = parseEnv(prod);
    expect(e.COOKIE_SAMESITE).toBe('lax');
    expect(e.COOKIE_SECURE).toBe(true);
    const none = parseEnv({ ...prod, COOKIE_SAMESITE: 'none' });
    expect(none.COOKIE_SAMESITE).toBe('none');
    expect(none.COOKIE_SECURE).toBe(true);
    expect(parseEnv({ ...base, COOKIE_SAMESITE: 'none' }).COOKIE_SECURE).toBe(true); // browsers require Secure with SameSite=None
    expect(parseEnv({ ...prod, COOKIE_SAMESITE: 'strict' }).COOKIE_SAMESITE).toBe('strict');
  });
  it('REFRESH_REUSE_LEEWAY_SEC: default 10, 0 turns it off, rejects negatives, non-numbers and more than 60', () => {
    expect(parseEnv(base).REFRESH_REUSE_LEEWAY_SEC).toBe(10);
    expect(parseEnv({ ...base, REFRESH_REUSE_LEEWAY_SEC: '0' }).REFRESH_REUSE_LEEWAY_SEC).toBe(0);
    expect(parseEnv({ ...base, REFRESH_REUSE_LEEWAY_SEC: '60' }).REFRESH_REUSE_LEEWAY_SEC).toBe(60);
    for (const bad of ['-1', '61', 'abc', '1.5']) expect(() => parseEnv({ ...base, REFRESH_REUSE_LEEWAY_SEC: bad })).toThrow();
  });

  it('fails fast listing every problem', () => {
    expect(() => parseEnv({})).toThrow(/MONGODB_URI[\s\S]*JWT_ACCESS_SECRET[\s\S]*CLIENT_ORIGINS/);
  });
  it('rejects identical access and refresh secrets', () => {
    expect(() => parseEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET })).toThrow(/must differ/);
  });
  it('rejects wildcard and malformed origins', () => {
    expect(() => parseEnv({ ...base, CLIENT_ORIGINS: '*' })).toThrow(/wildcard/);
    expect(() => parseEnv({ ...base, CLIENT_ORIGINS: 'http://localhost:5173/' })).toThrow(/invalid origin/);
  });
  it('production rejects placeholder/short secrets, low bcrypt cost, http origins, missing Cloudinary', () => {
    expect(() => parseEnv({ ...prod, JWT_ACCESS_SECRET: 'change-me-' + 'a'.repeat(30) })).toThrow(/placeholder/);
    expect(() => parseEnv({ ...prod, JWT_ACCESS_SECRET: 'short-but-16-chars!' })).toThrow(/at least 32/);
    expect(() => parseEnv({ ...prod, BCRYPT_COST: '10' })).toThrow(/at least 12/);
    expect(() => parseEnv({ ...prod, CLIENT_ORIGINS: 'http://pulse.example.com' })).toThrow(/must be https/);
    expect(() => parseEnv({ ...prod, CLOUDINARY_API_KEY: '' })).toThrow(/CLOUDINARY_API_KEY/);
  });
});
