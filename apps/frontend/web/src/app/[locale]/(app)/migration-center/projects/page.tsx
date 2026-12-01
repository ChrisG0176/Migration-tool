'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { useMigrationCenterStore } from '@/lib/stores/migration-center.store';

interface MigrationProject {
  id: string;
  name: string;
  scenario: string;
  status: string;
  sourceEnvironmentType: string;
  targetEnvironmentType: string;
  currentPhaseIndex: number;
  totalPhases: number;
  estimatedCompletionDate: string | null;
  createdAt: string;
}

interface CreateProjectDto {
  name: string;
  scenario: string;
  sourceEnvironmentType: string;
  targetEnvironmentType: string;
  description?: string;
}

const SCENARIOS = [
  'onprem-to-onprem', 'onprem-to-cloud', 'onprem-to-datacenter',
  'cloud-to-cloud', 'cloud-to-onprem',
];

const ENV_TYPES = ['physical', 'hyperv', 'vmware', 'azure', 'aws', 'gcp', 'datacenter'];

export default function MigrationProjectsPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const setActiveProject = useMigrationCenterStore((s) => s.setActiveProject);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<CreateProjectDto>({
    name: '', scenario: 'onprem-to-cloud',
    sourceEnvironmentType: 'physical', targetEnvironmentType: 'azure',
  });

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const createMutation = useMutation({
    mutationFn: (dto: CreateProjectDto) => api.post('/migration-center/migration-projects', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['migration-center', 'projects'] });
      setShowForm(false);
      setForm({ name: '', scenario: 'onprem-to-cloud', sourceEnvironmentType: 'physical', targetEnvironmentType: 'azure' });
    },
  });

  const columns: Column<MigrationProject>[] = [
    {
      key: 'name',
      header: t('projectName'),
      render: (row) => (
        <button
          onClick={() => setActiveProject(row.id)}
          className="font-medium text-brand-600 hover:underline dark:text-brand-400"
        >
          {row.name}
        </button>
      ),
    },
    {
      key: 'scenario',
      header: t('scenario'),
      render: (row) => <StatusBadge status={row.scenario} size="sm" />,
    },
    {
      key: 'sourceEnvironmentType',
      header: t('sourceEnv'),
      render: (row) => (
        <span className="text-sm text-gray-600 dark:text-gray-400">
          {row.sourceEnvironmentType} → {row.targetEnvironmentType}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('status'),
      render: (row) => <StatusBadge status={row.status} size="sm" />,
    },
    {
      key: 'currentPhaseIndex',
      header: t('progress'),
      render: (row) => (
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-24 rounded-full bg-gray-200 dark:bg-gray-700">
            <div
              className="h-1.5 rounded-full bg-brand-500"
              style={{ width: `${Math.round((row.currentPhaseIndex / Math.max(row.totalPhases, 1)) * 100)}%` }}
            />
          </div>
          <span className="text-xs text-gray-500">{row.currentPhaseIndex}/{row.totalPhases}</span>
        </div>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created',
      render: (row) => new Date(row.createdAt).toLocaleDateString(),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button
          onClick={() => setShowForm(!showForm)}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          {t('newProject')}
        </button>
      </div>

      {showForm && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-4 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('createProject')}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder={t('projectName')}
              className="col-span-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
            <select
              value={form.scenario}
              onChange={(e) => setForm((p) => ({ ...p, scenario: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              {SCENARIOS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={form.sourceEnvironmentType}
              onChange={(e) => setForm((p) => ({ ...p, sourceEnvironmentType: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              {ENV_TYPES.map((e) => (
                <option key={e} value={e}>Source: {e}</option>
              ))}
            </select>
            <select
              value={form.targetEnvironmentType}
              onChange={(e) => setForm((p) => ({ ...p, targetEnvironmentType: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              {ENV_TYPES.map((e) => (
                <option key={e} value={e}>Target: {e}</option>
              ))}
            </select>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              Cancel
            </button>
            <button
              onClick={() => createMutation.mutate(form)}
              disabled={!form.name || createMutation.isPending}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {createMutation.isPending ? 'Creating...' : t('createProject')}
            </button>
          </div>
        </div>
      )}

      <DataTable
        columns={columns}
        data={projectsQuery.data ?? []}
        keyField="id"
        isLoading={projectsQuery.isLoading}
        emptyMessage={t('noProjects')}
      />
    </div>
  );
}
