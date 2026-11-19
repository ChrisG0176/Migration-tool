'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ProjectScope } from '@/components/hyperv/ProjectPicker';
import { HostsPanel } from '@/components/hyperv/HostsPanel';

interface StandaloneServer {
  id: string;
  hostname: string;
  ipAddress: string;
  osType: string;
  osVersion: string;
  totalCpuCores: number;
  totalMemoryGb: number;
  totalDiskGb: number;
  discoveredAt: string;
}

interface StandaloneFormState {
  hostAddress: string;
  username: string;
  password: string;
  osType: 'windows' | 'linux';
  sshPort: string;
}

export default function MigrationCenterDiscoveryPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const [tab, setTab] = useState<'hyperv' | 'standalone'>('hyperv');

  const [standaloneForm, setStandaloneForm] = useState<StandaloneFormState>({
    hostAddress: '', username: '', password: '', osType: 'windows', sshPort: '22',
  });

  const standaloneServersQuery = useQuery<StandaloneServer[]>({
    queryKey: ['migration-center', 'standalone-servers'],
    queryFn: () => api.get('/migration-center/standalone-inventory'),
  });

  const discoverStandaloneMutation = useMutation({
    mutationFn: (data: StandaloneFormState) =>
      api.post('/migration-center/standalone-inventory/discover', {
        ...data,
        sshPort: Number(data.sshPort),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'standalone-servers'] }),
  });

  const standaloneColumns: Column<StandaloneServer>[] = [
    { key: 'hostname', header: t('hostname') },
    { key: 'ipAddress', header: t('hostAddress') },
    {
      key: 'osType',
      header: 'OS',
      render: (row) => <StatusBadge status={row.osType} size="sm" />,
    },
    { key: 'osVersion', header: 'Version' },
    {
      key: 'totalCpuCores',
      header: 'Resources',
      render: (row) => `${row.totalCpuCores} CPU · ${row.totalMemoryGb.toFixed(1)} GB · ${row.totalDiskGb.toFixed(0)} GB`,
    },
    {
      key: 'discoveredAt',
      header: t('discovered'),
      render: (row) => new Date(row.discoveredAt).toLocaleDateString(),
    },
  ];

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
        // M1-07: credential-based registration, test, discover and status (replaces the
        // old form that posted hostAddress/username/password to a non-existent route).
        <ProjectScope>{(projectId) => <HostsPanel projectId={projectId} />}</ProjectScope>
      ) : (
        <>
          <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
            <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('discoverServer')}</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {(['hostAddress', 'username', 'password'] as const).map((field) => (
                <input
                  key={field}
                  type={field === 'password' ? 'password' : 'text'}
                  value={standaloneForm[field]}
                  onChange={(e) => setStandaloneForm((prev) => ({ ...prev, [field]: e.target.value }))}
                  placeholder={t(field === 'hostAddress' ? 'hostAddress' : field)}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              ))}
              <select
                value={standaloneForm.osType}
                onChange={(e) => setStandaloneForm((prev) => ({ ...prev, osType: e.target.value as 'windows' | 'linux' }))}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                <option value="windows">Windows</option>
                <option value="linux">Linux</option>
              </select>
              <input
                type="number"
                value={standaloneForm.sshPort}
                onChange={(e) => setStandaloneForm((prev) => ({ ...prev, sshPort: e.target.value }))}
                placeholder={t('port')}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
            <div className="mt-4 flex justify-end">
              <button
                onClick={() => discoverStandaloneMutation.mutate(standaloneForm)}
                disabled={!standaloneForm.hostAddress || discoverStandaloneMutation.isPending}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {discoverStandaloneMutation.isPending ? t('discovering') : t('startDiscovery')}
              </button>
            </div>
          </div>

          <DataTable
            columns={standaloneColumns}
            data={standaloneServersQuery.data ?? []}
            keyField="id"
            isLoading={standaloneServersQuery.isLoading}
            emptyMessage={t('noInventory')}
          />
        </>
      )}
    </div>
  );
}
