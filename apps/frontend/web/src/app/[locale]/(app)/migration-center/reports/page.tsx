'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { DataTable, type Column } from '@/components/ui/DataTable';

interface MigrationReport {
  id: string;
  migrationProjectId: string;
  reportType: string;
  title: string;
  status: string;
  format: string;
  filePath: string | null;
  generatedAt: string | null;
  createdAt: string;
}

interface MigrationProject {
  id: string;
  name: string;
}

const REPORT_TYPES = [
  'infrastructure-inventory',
  'migration-plan',
  'validation-results',
  'risk-report',
  'runbook',
  'executive-summary',
  'technical-summary',
];

const FORMATS = ['pdf', 'json', 'csv'];

export default function MigrationReportsPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [reportType, setReportType] = useState('infrastructure-inventory');
  const [format, setFormat] = useState('pdf');

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const reportsQuery = useQuery<MigrationReport[]>({
    queryKey: ['migration-center', 'reports', selectedProjectId],
    queryFn: () => api.get(
      selectedProjectId
        ? `/migration-center/reports?migrationProjectId=${selectedProjectId}`
        : '/migration-center/reports',
    ),
    enabled: true,
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      api.post('/migration-center/reports', {
        migrationProjectId: selectedProjectId,
        reportType,
        format,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'reports'] }),
  });

  const columns: Column<MigrationReport>[] = [
    { key: 'title', header: t('reportName') },
    {
      key: 'reportType',
      header: t('reportType'),
      render: (row) => <StatusBadge status={row.reportType} size="sm" />,
    },
    {
      key: 'format',
      header: 'Format',
      render: (row) => (
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs uppercase text-gray-600 dark:bg-gray-700 dark:text-gray-300">
          {row.format}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('status'),
      render: (row) => <StatusBadge status={row.status} size="sm" />,
    },
    {
      key: 'generatedAt',
      header: t('generatedAt'),
      render: (row) =>
        row.generatedAt ? new Date(row.generatedAt).toLocaleString() : '—',
    },
    {
      key: 'filePath',
      header: '',
      className: 'w-28',
      render: (row) =>
        row.filePath && row.status === 'completed' ? (
          <a
            href={`/api/reports/download/${row.id}`}
            className="rounded px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-900/20"
            download
          >
            {t('downloadReport')}
          </a>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('generateReport')}</h2>
        <div className="flex flex-wrap gap-3">
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="">Select project…</option>
            {projectsQuery.data?.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            {REPORT_TYPES.map((rt) => (
              <option key={rt} value={rt}>{rt}</option>
            ))}
          </select>

          <select
            value={format}
            onChange={(e) => setFormat(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            {FORMATS.map((f) => (
              <option key={f} value={f}>{f.toUpperCase()}</option>
            ))}
          </select>

          <button
            onClick={() => generateMutation.mutate()}
            disabled={!selectedProjectId || generateMutation.isPending}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {generateMutation.isPending ? 'Generating...' : t('generateReport')}
          </button>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={reportsQuery.data ?? []}
        keyField="id"
        isLoading={reportsQuery.isLoading}
        emptyMessage={t('noReports')}
      />
    </div>
  );
}
