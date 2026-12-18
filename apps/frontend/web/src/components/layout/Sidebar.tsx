'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { clsx } from 'clsx';

import { getEnabledReleaseModules } from '@/lib/release-scope';

interface NavItem {
  key: string;
  href: string;
  icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', href: '/dashboard', icon: 'grid' },
  { key: 'discovery', href: '/discovery', icon: 'radar' },
  { key: 'topology', href: '/topology', icon: 'share-2' },
  { key: 'migration', href: '/migration', icon: 'layers' },
  { key: 'dns', href: '/dns', icon: 'globe' },
  { key: 'adMigration', href: '/ad-migration', icon: 'users' },
  { key: 'vmMigration', href: '/vm-migration', icon: 'server' },
  { key: 'cloudMigration', href: '/cloud-migration', icon: 'cloud' },
  { key: 'installWizard', href: '/install-wizard', icon: 'package' },
  { key: 'aiRunbook', href: '/ai-runbook', icon: 'book-open' },
  { key: 'troubleshoot', href: '/troubleshoot', icon: 'alert-circle' },
  { key: 'migrationCenter', href: '/migration-center', icon: 'arrow-right-circle' },
  { key: 'riskAnalysis', href: '/risk-analysis', icon: 'shield' },
  { key: 'planning', href: '/planning', icon: 'clipboard' },
  { key: 'reports', href: '/reports', icon: 'bar-chart-2' },
  { key: 'settings', href: '/settings', icon: 'settings' },
];

const ICON_MAP: Record<string, string> = {
  grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  radar: 'M12 2a10 10 0 1 0 0 20A10 10 0 0 0 12 2zm0 4a6 6 0 1 1 0 12A6 6 0 0 1 12 6zm0 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  'share-2': 'M18 16a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0-10a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm12-1l-8 4.5M18 7L9.5 12',
  layers: 'M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5',
  globe: 'M12 2a10 10 0 1 0 0 20A10 10 0 0 0 12 2zm0 0v20M2 12h20M4 6.7A15.9 15.9 0 0 0 12 9a15.9 15.9 0 0 0 8-2.3M4 17.3A15.9 15.9 0 0 1 12 15a15.9 15.9 0 0 1 8 2.3',
  users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm14 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  server: 'M2 2h20v8H2zm0 12h20v8H2zM6 6h.01M6 18h.01',
  cloud: 'M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z',
  package: 'M16.5 9.4L7.55 4.24M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16zM3.27 6.96L12 12.01l8.73-5.05M12 22.08V12',
  'book-open': 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z',
  'alert-circle': 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm0-14v4m0 4h.01',
  'arrow-right-circle': 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm-1-8l4-4-4-4m4 4H8',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  clipboard: 'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 9l2 2 4-4',
  'bar-chart-2': 'M18 20V10M12 20V4M6 20v-6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.65 1.65 0 0 0 15 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 8.6 15a1.65 1.65 0 0 0-1.82-.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 9 1.65 1.65 0 0 0 4.27 7.18l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 .33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.82.33l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.65 1.65 0 0 0 19.4 15z',
};

function NavIcon({ icon }: { icon: string }) {
  const d = ICON_MAP[icon] ?? '';
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 flex-shrink-0">
      {d.split('M').filter(Boolean).map((part, i) => (
        <path key={i} d={`M${part}`} />
      ))}
    </svg>
  );
}

export function Sidebar() {
  const t = useTranslations('nav');
  const locale = useLocale();
  const pathname = usePathname();
  const enabledModules = getEnabledReleaseModules();

  return (
    <aside className="flex h-full w-56 flex-col border-r border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950">
      <div className="flex h-14 items-center border-b border-gray-200 px-4 dark:border-gray-800">
        <span className="text-lg font-bold text-brand-600">ProWinTech</span>
        <span className="ml-1 text-lg font-light text-gray-400">Pro</span>
      </div>
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {NAV_ITEMS.filter((item) => enabledModules.has(item.key) === true).map((item) => {
          const href = `/${locale}${item.href}`;
          const isActive = pathname.includes(item.href);
          return (
            <Link
              key={item.key}
              href={href}
              className={clsx(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/20 dark:text-brand-400'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white',
              )}
            >
              <NavIcon icon={item.icon} />
              {t(item.key)}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
