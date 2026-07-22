'use client';

import { useTranslations } from 'next-intl';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { ThemeSwitcher } from '@/components/ui/ThemeSwitcher';

export default function SettingsPage() {
  const t = useTranslations('settings');

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>

      <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
        <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('appearance')}</h2>
        <div className="flex items-center justify-between">
          <span className="text-sm text-gray-600 dark:text-gray-400">{t('theme')}</span>
          <ThemeSwitcher />
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
        <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('language')}</h2>
        <div className="flex items-center justify-between">
          <span className="text-sm text-gray-600 dark:text-gray-400">{t('selectLanguage')}</span>
          <LanguageSwitcher />
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
        <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('apiConfig')}</h2>
        <div className="space-y-3">
          {[
            { label: 'Gateway URL', env: 'NEXT_PUBLIC_GATEWAY_URL', value: process.env['NEXT_PUBLIC_GATEWAY_URL'] ?? 'http://localhost:3100' },
            { label: 'Keycloak URL', env: 'NEXT_PUBLIC_KEYCLOAK_URL', value: process.env['NEXT_PUBLIC_KEYCLOAK_URL'] ?? 'http://localhost:8080' },
          ].map((item) => (
            <div key={item.env} className="flex items-center justify-between">
              <span className="text-sm text-gray-600 dark:text-gray-400">{item.label}</span>
              <code className="rounded bg-gray-100 px-2 py-1 text-xs dark:bg-gray-800">{item.value}</code>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
