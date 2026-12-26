import { useQuery } from '@tanstack/react-query';
import { usersApi } from '../api/endpoints/users.js';
import { queryKeys } from '../api/queryKeys.js';

/** Another user's public profile (GET /users/:id). 404 means disabled or blocked: shown as "User not found". */
export const useProfile = (userId, enabled = true) => useQuery({
  queryKey: queryKeys.users.profile(userId),
  queryFn: () => usersApi.get(userId),
  enabled: enabled && !!userId,
  retry: false,
  staleTime: 30_000,
});
