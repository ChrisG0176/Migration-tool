'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { clsx } from 'clsx';

const TABS = [
  { key: 'dashboard', href: '/migration-center/dashboard' },
  { key: 'discovery', href: '/migration-center/discovery' },
  { key: 'hosts', href: '/migration-center/hosts', ns: 'hyperv' },
  { key: 'vms', href: '/migration-center/vms', ns: 'hyperv' },
  { key: 'servers', href: '/migration-center/servers', ns: 'hyperv' },
  { key: 'credentials', href: '/migration-center/credentials', ns: 'hyperv' },
  { key: 'projects', href: '/migration-center/projects' },
  { key: 'validation', href: '/migration-center/validation' },
  { key: 'monitoring', href: '/migration-center/monitoring' },
  { key: 'reports', href: '/migration-center/reports' },
  { key: 'wizard', href: '/migration-center/wizard' },
] as const satisfies readonly { key: string; href: string; ns?: 'hyperv' }[];

export default function MigrationCenterLayout({ children }: { children: React.ReactNode }) {
  const t = useTranslations('migrationCenter');
  const tNav = useTranslations('hyperv.nav');
  const locale = useLocale();
  const pathname = usePathname();

  return (
    <div className="flex flex-col gap-0 h-full">
      <div className="flex items-center justify-between pb-4">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
      </div>

      <div className="flex gap-1 border-b border-gray-200 dark:border-gray-800 mb-6">
        {TABS.map((tab) => {
          const href = `/${locale}${tab.href}`;
          const isActive = pathname.includes(tab.href);
          return (
            <Link
              key={tab.key}
              href={href}
              className={clsx(
                'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
                isActive
                  ? 'border-brand-600 text-brand-600 dark:border-brand-400 dark:text-brand-400'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-200',
              )}
            >
              {'ns' in tab ? tNav(tab.key) : t(tab.key)}
            </Link>
          );
        })}
      </div>

      <div className="flex-1">{children}</div>
    </div>
  );
}
