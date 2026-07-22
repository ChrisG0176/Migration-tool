'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface Wave {
  id: string;
  name: string;
  waveNumber: number;
  status: string;
  scheduledStart?: string;
  scheduledEnd?: string;
}

export default function MigrationPage() {
  const t = useTranslations('migration');
  const qc = useQueryClient();
  const [projectId] = useState('default');
  const [showCreate, setShowCreate] = useState(false);
  const [newWaveName, setNewWaveName] = useState('');

  const wavesQuery = useQuery<Wave[]>({
    queryKey: ['migration-waves', projectId],
    queryFn: () => api.get(`/migration/waves?projectId=${projectId}`),
  });

  const createMutation = useMutation({
    mutationFn: (data: { projectId: string; name: string; waveNumber: number }) =>
      api.post('/migration/waves', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['migration-waves'] });
      setShowCreate(false);
      setNewWaveName('');
    },
  });

  const columns: Column<Wave>[] = [
    { key: 'waveNumber', header: '#', className: 'w-12' },
    { key: 'name', header: t('waveName') },
    {
      key: 'status',
      header: t('status'),
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'scheduledStart',
      header: t('scheduledStart'),
      render: (row) => row.scheduledStart ? new Date(row.scheduledStart).toLocaleDateString() : '—',
    },
    {
      key: 'scheduledEnd',
      header: t('scheduledEnd'),
      render: (row) => row.scheduledEnd ? new Date(row.scheduledEnd).toLocaleDateString() : '—',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
        <button
          onClick={() => setShowCreate(true)}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          {t('createWave')}
        </button>
      </div>

      {showCreate && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-4 text-sm font-semibold">{t('newWave')}</h2>
          <div className="flex gap-3">
            <input
              type="text"
              value={newWaveName}
              onChange={(e) => setNewWaveName(e.target.value)}
              placeholder={t('waveNamePlaceholder')}
              className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
            <button
              onClick={() =>
                createMutation.mutate({
                  projectId,
                  name: newWaveName,
                  waveNumber: (wavesQuery.data?.length ?? 0) + 1,
                })
              }
              disabled={!newWaveName || createMutation.isPending}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t('create')}
            </button>
            <button
              onClick={() => setShowCreate(false)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      <DataTable
        columns={columns}
        data={wavesQuery.data ?? []}
        keyField="id"
        isLoading={wavesQuery.isLoading}
        emptyMessage={t('noWaves')}
      />
    </div>
  );
}
