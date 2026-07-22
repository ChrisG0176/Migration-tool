'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { getSession, logout } from '@/lib/auth/session';
import { getUserDisplayName, getUserInitials } from '@/lib/auth/user';

export function UserMenu() {
  const t = useTranslations('nav');
  const locale = useLocale();

  const { data: session, isLoading } = useQuery({
    queryKey: ['auth', 'session'],
    queryFn: getSession,
    staleTime: 60_000,
    retry: false,
  });

  const user = session?.user;
  const initials = user ? getUserInitials(user) : '…';
  const displayName = user ? getUserDisplayName(user) : '';

  async function handleLogout() {
    await logout(locale);
  }

  return (
    <div className="flex items-center gap-2">
      <div
        className="hidden max-w-[10rem] truncate text-right sm:block"
        title={displayName}
      >
        <p className="text-xs font-medium text-gray-700 dark:text-gray-200">
          {isLoading ? t('loadingSession') : displayName}
        </p>
        {user?.roles?.[0] && (
          <p className="text-[10px] uppercase tracking-wide text-gray-400 dark:text-gray-500">
            {user.roles[0]}
          </p>
        )}
      </div>

      <div
        className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white"
        title={displayName}
        aria-hidden
      >
        {initials}
      </div>

      <button
        type="button"
        onClick={handleLogout}
        className="rounded border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-900 dark:hover:text-white"
      >
        {t('signOut')}
      </button>
    </div>
  );
}
