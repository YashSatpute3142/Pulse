import * as userService from '../services/user.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const search = asyncHandler(async (req, res) => res.json({ data: await userService.search(req.user.id, req.valid.query.q) }));
export const getProfile = asyncHandler(async (req, res) => res.json({ data: await userService.getProfile(req.user.id, req.valid.params.id) }));
export const updateProfile = asyncHandler(async (req, res) => res.json({ data: await userService.updateProfile(req.user.id, req.valid.body) }));
export const updateSettings = asyncHandler(async (req, res) => res.json({ data: await userService.updateSettings(req.user.id, req.valid.body) }));
export const changePassword = asyncHandler(async (req, res) => {
  // The caller's session comes from the access token's `fid` claim: the refresh cookie (Path=/api/v1/auth) never reaches this route.
  await userService.changePassword(req.user.id, req.valid.body, req.user.familyId);
  res.status(204).end();
});
