'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { WizardStepper } from '@/components/ui/WizardStepper';

interface InstallWizard {
  id: string;
  softwareName: string;
  version?: string;
  targetOs: string;
  status: string;
  currentStep: number;
  steps: Array<{ stepNumber: number; title: string; completed: boolean }>;
}

export default function InstallWizardPage() {
  const t = useTranslations('installWizard');
  const [projectId] = useState('default');
  const [selected, setSelected] = useState<InstallWizard | null>(null);

  const query = useQuery<InstallWizard[]>({
    queryKey: ['install-wizards', projectId],
    queryFn: () => api.get(`/install-wizard/wizards?projectId=${projectId}`),
  });

  const columns: Column<InstallWizard>[] = [
    { key: 'softwareName', header: t('softwareName') },
    { key: 'version', header: t('version'), render: (r) => r.version ?? '—' },
    { key: 'targetOs', header: t('targetOs') },
    { key: 'status', header: t('status'), render: (r) => <StatusBadge status={r.status} /> },
    { key: 'currentStep', header: t('progress'), render: (r) => `${r.currentStep}/${r.steps.length}` },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
      {selected && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{selected.softwareName}</h2>
            <button onClick={() => setSelected(null)} className="text-xs text-gray-400 hover:text-gray-600">Close</button>
          </div>
          <WizardStepper steps={selected.steps.map(s => ({ title: s.title, completed: s.completed }))} currentStep={selected.currentStep} />
        </div>
      )}
      <DataTable columns={columns} data={query.data ?? []} keyField="id" onRowClick={setSelected} isLoading={query.isLoading} emptyMessage={t('noWizards')} />
    </div>
  );
}
