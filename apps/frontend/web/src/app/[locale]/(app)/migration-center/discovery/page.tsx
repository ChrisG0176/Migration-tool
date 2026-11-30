'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { ProjectScope } from '@/components/hyperv/ProjectPicker';
import { HostsPanel } from '@/components/hyperv/HostsPanel';
import { primaryButtonClass } from '@/components/hyperv/common';

export default function MigrationCenterDiscoveryPage() {
  const t = useTranslations('migrationCenter');
  const tp = useTranslations('physical.legacy');
  const locale = useLocale();
  const [tab, setTab] = useState<'hyperv' | 'standalone'>('hyperv');

  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        {(['hyperv', 'standalone'] as const).map((type) => (
          <button
            key={type}
            onClick={() => setTab(type)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              tab === type
                ? 'bg-brand-600 text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
            }`}
          >
            {type === 'hyperv' ? t('discoverHyperV') : t('discoverServer')}
          </button>
        ))}
      </div>

      {tab === 'hyperv' ? (
        // M1-07: credential-based registration, test, discover and status.
        <ProjectScope>{(projectId) => <HostsPanel projectId={projectId} />}</ProjectScope>
      ) : (
        // M2-06 / M7-01: the legacy form posted hostAddress/username/password to the
        // deprecated `standalone-inventory/discover` route. Physical servers are now
        // registered with a stored credential on the dedicated servers page.
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-2 text-sm font-semibold text-gray-800 dark:text-gray-200">{tp('title')}</h2>
          <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">{tp('body')}</p>
          <Link href={`/${locale}/migration-center/servers`} className={primaryButtonClass}>
            {tp('open')} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      )}
    </div>
  );
}
