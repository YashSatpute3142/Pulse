import * as authService from '../services/auth.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { findFamilyByToken } from '../services/token.service.js';
import { setRefreshCookie, clearRefreshCookie, readRefreshCookie } from './cookies.js';

const meta = (req) => ({ userAgent: req.headers['user-agent'] || '', ip: req.ip || '' });

function sendSession(res, status, { user, accessToken, refreshToken }) {
  setRefreshCookie(res, refreshToken);
  res.status(status).json({ data: { user, accessToken } });
}

export const register = asyncHandler(async (req, res) => sendSession(res, 201, await authService.register(req.valid.body, meta(req))));
export const login = asyncHandler(async (req, res) => sendSession(res, 200, await authService.login(req.valid.body, meta(req))));

export const refresh = asyncHandler(async (req, res) => {
  try {
    sendSession(res, 200, await authService.refresh(readRefreshCookie(req), meta(req)));
  } catch (err) {
    if (err?.status === 401) clearRefreshCookie(res); // a rejected refresh cookie is dead; do not keep sending it
    throw err;
  }
});

export const logout = asyncHandler(async (req, res) => {
  await authService.logout(readRefreshCookie(req));
  clearRefreshCookie(res);
  res.status(204).end();
});

export const me = asyncHandler(async (req, res) => res.json({ data: await authService.me(req.user.id) }));
// The access token's `fid` claim says which session is asking (the refresh cookie is only a fallback for older tokens); the socket is bound to
// that family, so a password change on this device can close the user's OTHER sockets and keep this one (CONTRACT_DECISIONS J5). No family = not bound.
export const wsTicket = asyncHandler(async (req, res) => {
  // Session = the access token's `fid` claim; the cookie is only a fallback for tokens issued before that claim existed.
  const fam = req.user.familyId ? null : await findFamilyByToken(readRefreshCookie(req));
  const familyId = req.user.familyId ?? (fam && String(fam.userId) === String(req.user.id) ? fam.familyId : null);
  res.json({ data: authService.wsTicket(req.user.id, familyId) });
});
