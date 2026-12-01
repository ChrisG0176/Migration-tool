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
  projectId: string;
  name: string;
  scenario: string;
  subScenario: 'hyperv-to-hyperv' | 'physical-to-hyperv';
  status: string;
  currentPhase: string;
  sourceEnvironment: { type?: string };
  targetEnvironment: { type?: string };
  createdAt: string;
}

interface CreateProjectDto {
  projectId: string;
  name: string;
  scenario: 'onprem-to-onprem';
  subScenario: 'hyperv-to-hyperv' | 'physical-to-hyperv';
  categories: Array<'hyperv' | 'standalone-servers'>;
  sourceEnvironment: { type: 'on-premises' };
  targetEnvironment: { type: 'on-premises' };
  description?: string;
}

const SCENARIOS = [
  { value: 'hyperv-to-hyperv', label: 'Hyper-V → Hyper-V' },
  { value: 'physical-to-hyperv', label: 'Physical → Hyper-V' },
] as const;

export default function MigrationProjectsPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const setActiveProject = useMigrationCenterStore((s) => s.setActiveProject);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<CreateProjectDto>({
    projectId: '', name: '', scenario: 'onprem-to-onprem', subScenario: 'hyperv-to-hyperv',
    categories: ['hyperv'], sourceEnvironment: { type: 'on-premises' }, targetEnvironment: { type: 'on-premises' },
  });

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const createMutation = useMutation({
    mutationFn: (dto: CreateProjectDto) => api.post('/migration-center/migration-projects', {
      ...dto,
      projectId: dto.projectId || `migration-${crypto.randomUUID()}`,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['migration-center', 'projects'] });
      setShowForm(false);
      setForm({ projectId: '', name: '', scenario: 'onprem-to-onprem', subScenario: 'hyperv-to-hyperv', categories: ['hyperv'], sourceEnvironment: { type: 'on-premises' }, targetEnvironment: { type: 'on-premises' } });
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
      key: 'subScenario',
      header: t('sourceEnv'),
      render: (row) => (
        <span className="text-sm text-gray-600 dark:text-gray-400">
          {row.subScenario} · {row.sourceEnvironment?.type ?? 'source'} → {row.targetEnvironment?.type ?? 'target'}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('status'),
      render: (row) => <StatusBadge status={row.status} size="sm" />,
    },
    {
      key: 'currentPhase',
      header: t('progress'),
      render: (row) => (
        <span className="text-sm text-gray-600 dark:text-gray-400">{row.currentPhase}</span>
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
            <div className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300">On-premises</div>
            <select
              value={form.subScenario}
              onChange={(e) => {
                const subScenario = e.target.value as CreateProjectDto['subScenario'];
                setForm((p) => ({ ...p, subScenario, categories: [subScenario === 'hyperv-to-hyperv' ? 'hyperv' : 'standalone-servers'] }));
              }}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              {SCENARIOS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <div className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300">Target: Hyper-V</div>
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
