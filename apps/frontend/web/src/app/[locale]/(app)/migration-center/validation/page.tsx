'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { useMigrationCenterStore } from '@/lib/stores/migration-center.store';
import { hasValidationEvidence } from '@/lib/validation/presentation';

interface MigrationProject {
  id: string;
  name: string;
  status: string;
}

interface ValidationCheck {
  id: string;
  migrationProjectId: string;
  migrationPlanId?: string;
  validationPhase?: 'pre' | 'post';
  validationType: string;
  description: string;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'warning' | 'skipped';
  result?: string | null;
  actualValue?: string | null;
  evidence?: Record<string, unknown> | null;
  runAt?: string | null;
  durationMs: number | null;
}

interface ValidationSummary {
  total: number;
  passed: number;
  failed: number;
  pending: number;
  running: number;
  warning: number;
  skipped: number;
}

function StatusDot({ status }: { status: string }) {
  const color =
    status === 'passed' ? 'bg-green-500' :
    status === 'failed' ? 'bg-red-500' :
    status === 'running' ? 'bg-blue-500' :
    status === 'blocked' ? 'bg-orange-500' : 'bg-gray-300';
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} />;
}

export default function MigrationValidationPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const activeProjectId = useMigrationCenterStore((s) => s.activeProjectId);
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId ?? '');

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const validationsQuery = useQuery<ValidationCheck[]>({
    queryKey: ['migration-center', 'validations', selectedProjectId],
    queryFn: () => api.get(`/validation?migrationProjectId=${selectedProjectId}`),
    enabled: !!selectedProjectId,
  });

  const summaryQuery = useQuery<ValidationSummary>({
    queryKey: ['migration-center', 'validation-summary', selectedProjectId],
    queryFn: () => api.get(`/validation/summary?migrationProjectId=${selectedProjectId}`),
    enabled: !!selectedProjectId,
  });

  const runAllMutation = useMutation({
    mutationFn: () => api.post(`/validation/run-all?migrationProjectId=${selectedProjectId}`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'validations'] }),
  });

  const runOneMutation = useMutation({
    mutationFn: (id: string) => api.post(`/validation/${id}/run`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'validations'] }),
  });

  const columns: Column<ValidationCheck>[] = [
    {
      key: 'status',
      header: '',
      className: 'w-8',
      render: (row) => <StatusDot status={row.status} />,
    },
    { key: 'validationType', header: t('validationCheck') },
    {
      key: 'validationPhase',
      header: 'Category',
      render: (row) => (
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">
          {row.validationPhase ?? 'project'}
        </span>
      ),
    },
    {
      key: 'result',
      header: t('validationResult'),
      render: (row) => row.result ?? '—',
    },
    {
      key: 'description',
      header: t('validationMessage'),
      render: (row) => (
        <span className="text-sm text-gray-500 dark:text-gray-400 truncate max-w-xs block">
          {row.result ?? row.description ?? '—'}{hasValidationEvidence(row) ? ' • evidence' : ''}
        </span>
      ),
    },
    {
      key: 'durationMs',
      header: 'Duration',
      render: (row) => (row.durationMs ? `${row.durationMs}ms` : '—'),
    },
    {
      key: 'id',
      header: '',
      className: 'w-24',
      render: (row) => (
        <button
          onClick={() => runOneMutation.mutate(row.id)}
          disabled={runOneMutation.isPending && runOneMutation.variables === row.id}
          className="rounded px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-400 dark:hover:bg-brand-900/20"
        >
          {t('runValidation')}
        </button>
      ),
    },
  ];

  const summary = summaryQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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

        {selectedProjectId && (
          <button
            onClick={() => runAllMutation.mutate()}
            disabled={runAllMutation.isPending}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {runAllMutation.isPending ? 'Running...' : t('runAll')}
          </button>
        )}
      </div>

      {summary && (
        <div className="grid grid-cols-5 gap-3">
          {[
            { label: 'Total', value: summary.total, color: 'gray' },
            { label: 'Passed', value: summary.passed, color: 'green' },
            { label: 'Failed', value: summary.failed, color: 'red' },
            { label: 'Pending', value: summary.pending, color: 'yellow' },
            { label: 'Running', value: summary.running, color: 'blue' },
            { label: 'Warning', value: summary.warning, color: 'orange' },
            { label: 'Skipped', value: summary.skipped, color: 'gray' },
          ].map(({ label, value, color }) => (
            <div key={label} className="rounded-xl border border-gray-200 bg-white p-4 text-center dark:border-gray-800 dark:bg-gray-900">
              <p className={`text-2xl font-bold text-${color}-600 dark:text-${color}-400`}>{value}</p>
              <p className="text-xs text-gray-500">{label}</p>
            </div>
          ))}
        </div>
      )}

      <DataTable
        columns={columns}
        data={validationsQuery.data ?? []}
        keyField="id"
        isLoading={validationsQuery.isLoading}
        emptyMessage={selectedProjectId ? t('noValidations') : 'Select a project to view validations'}
      />
    </div>
  );
}
