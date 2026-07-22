'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface DnsZone {
  id: string;
  zoneName: string;
  sourceNameserver: string;
  targetNameserver: string;
  propagationStatus: string;
  cutoverAt?: string;
}

export default function DnsPage() {
  const t = useTranslations('dns');
  const qc = useQueryClient();
  const [projectId] = useState('default');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ zoneName: '', sourceNameserver: '', targetNameserver: '' });

  const zonesQuery = useQuery<DnsZone[]>({
    queryKey: ['dns-zones', projectId],
    queryFn: () => api.get(`/dns/zones?projectId=${projectId}`),
  });

  const createMutation = useMutation({
    mutationFn: (data: typeof form & { projectId: string }) => api.post('/dns/zones', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dns-zones'] });
      setShowCreate(false);
      setForm({ zoneName: '', sourceNameserver: '', targetNameserver: '' });
    },
  });

  const columns: Column<DnsZone>[] = [
    { key: 'zoneName', header: t('zoneName') },
    { key: 'sourceNameserver', header: t('source') },
    { key: 'targetNameserver', header: t('target') },
    {
      key: 'propagationStatus',
      header: t('propagation'),
      render: (row) => <StatusBadge status={row.propagationStatus} />,
    },
    {
      key: 'cutoverAt',
      header: t('cutover'),
      render: (row) => row.cutoverAt ? new Date(row.cutoverAt).toLocaleDateString() : '—',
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
          {t('addZone')}
        </button>
      </div>
      {showCreate && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <div className="grid grid-cols-3 gap-3">
            {(['zoneName', 'sourceNameserver', 'targetNameserver'] as const).map((field) => (
              <input
                key={field}
                type="text"
                value={form[field]}
                onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
                placeholder={t(field)}
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => createMutation.mutate({ ...form, projectId })}
              disabled={!form.zoneName || createMutation.isPending}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t('save')}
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
        data={zonesQuery.data ?? []}
        keyField="id"
        isLoading={zonesQuery.isLoading}
        emptyMessage={t('noZones')}
      />
    </div>
  );
}
