import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * CSRF guard for the cookie-authenticated endpoints (POST /auth/refresh, /auth/logout), CONTRACT_DECISIONS B5. Defence in depth
 * on top of SameSite: browsers always send Origin on a fetch POST, so no frontend change is needed.
 *  1. Origin header present -> it must be exactly one of CLIENT_ORIGINS. `Origin: null` (sandboxed iframes, file:, some redirects)
 *     is never in the list, so it is rejected. An Origin always wins over Referer.
 *  2. No Origin, Referer present -> the ORIGIN of the Referer must be in CLIENT_ORIGINS (a malformed Referer is rejected).
 *  3. Neither header -> a non-browser client (curl, a mobile app, server to server): allowed. It has no ambient browser cookies to
 *     abuse, and the endpoint still needs the refresh token itself. A browser that strips both headers still says
 *     `Sec-Fetch-Site: cross-site` on a cross-site request, which is rejected.
 */
export function originCheck(req, _res, next) {
  const deny = () => next(ApiError.forbidden('Origin not allowed.'));
  const allowed = (o) => env.CLIENT_ORIGINS_LIST.includes(o);

  const { origin, referer } = req.headers;
  if (origin !== undefined) return allowed(origin) ? next() : deny();
  if (referer !== undefined) {
    let refererOrigin;
    try { refererOrigin = new URL(referer).origin; } catch { return deny(); }
    return allowed(refererOrigin) ? next() : deny();
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') return deny();
  return next();
}

/** Responses of the cookie endpoints must never be cached (they carry or clear the session), errors included. */
export function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}
