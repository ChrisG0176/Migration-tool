'use client';

import { useQuery } from '@tanstack/react-query';
import { getSession } from './session';
import { can, type Permission } from './roles';

/**
 * Session roles for UI gating. Shares the `['auth','session']` query with the
 * UserMenu so there is one session fetch. While the session loads every
 * permission is false, so mutating actions never flash enabled.
 */
export function usePermissions() {
  const query = useQuery({
    queryKey: ['auth', 'session'],
    queryFn: getSession,
    staleTime: 60_000,
    retry: false,
  });
  const roles = query.data?.user.roles ?? [];
  return {
    roles,
    isLoading: query.isLoading,
    can: (permission: Permission) => can(roles, permission),
  };
}
