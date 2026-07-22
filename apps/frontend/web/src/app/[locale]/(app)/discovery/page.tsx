'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AssetTypeIcon } from '@/components/ui/AssetTypeIcon';

interface Asset {
  id: string;
  hostname: string;
  ipAddress: string;
  assetType: string;
  discoverySource: string;
  createdAt: string;
}

export default function DiscoveryPage() {
  const t = useTranslations('discovery');
  const qc = useQueryClient();
  const [projectId] = useState('default');
  const [scanTarget, setScanTarget] = useState('');
  const [scanMethod, setScanMethod] = useState('snmp');

  const assetsQuery = useQuery<Asset[]>({
    queryKey: ['assets', projectId],
    queryFn: () => api.get(`/discovery/assets/${projectId}`),
  });

  const scanMutation = useMutation({
    mutationFn: (data: { target: string; method: string; projectId: string }) =>
      api.post('/discovery/scan', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assets'] }),
  });

  const columns: Column<Asset>[] = [
    {
      key: 'assetType',
      header: t('type'),
      render: (row) => <AssetTypeIcon assetType={row.assetType} />,
      className: 'w-16',
    },
    { key: 'hostname', header: t('hostname') },
    { key: 'ipAddress', header: t('ipAddress') },
    {
      key: 'discoverySource',
      header: t('source'),
      render: (row) => <StatusBadge status={row.discoverySource} size="sm" />,
    },
    {
      key: 'createdAt',
      header: t('discovered'),
      render: (row) => new Date(row.createdAt).toLocaleDateString(),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('newScan')}</h2>
        <div className="flex gap-3">
          <input
            type="text"
            value={scanTarget}
            onChange={(e) => setScanTarget(e.target.value)}
            placeholder={t('targetPlaceholder')}
            className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
          <select
            value={scanMethod}
            onChange={(e) => setScanMethod(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            {['snmp', 'ssh', 'wmi', 'ldap', 'vcenter', 'aws', 'azure'].map((m) => (
              <option key={m} value={m}>{m.toUpperCase()}</option>
            ))}
          </select>
          <button
            onClick={() => scanMutation.mutate({ target: scanTarget, method: scanMethod, projectId })}
            disabled={!scanTarget || scanMutation.isPending}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {scanMutation.isPending ? t('scanning') : t('startScan')}
          </button>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={assetsQuery.data ?? []}
        keyField="id"
        isLoading={assetsQuery.isLoading}
        emptyMessage={t('noAssets')}
      />
    </div>
  );
}
