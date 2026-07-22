'use client';

import { useTranslations } from 'next-intl';

export default function DashboardPage() {
  return <DashboardContent />;
}

function DashboardContent() {
  const t = useTranslations('dashboard');

  const stats = [
    { label: t('totalAssets'), value: '—', icon: 'server' },
    { label: t('activeMigrations'), value: '—', icon: 'activity' },
    { label: t('dnsZones'), value: '—', icon: 'globe' },
    { label: t('openIssues'), value: '—', icon: 'alert-triangle' },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900"
          >
            <p className="text-sm font-medium text-gray-500 dark:text-gray-400">{stat.label}</p>
            <p className="mt-1 text-3xl font-bold text-gray-900 dark:text-white">{stat.value}</p>
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-gray-900">
        <h2 className="mb-4 text-lg font-semibold text-gray-900 dark:text-white">{t('recentActivity')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('noRecentActivity')}</p>
      </div>
    </div>
  );
}
