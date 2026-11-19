'use client';

import { useEffect, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { listMigrationProjects } from '@/lib/api/projects';
import { useMigrationCenterStore } from '@/lib/stores/migration-center.store';
import { ApiErrorAlert, Loading, inputClass } from './common';

/**
 * Project selector shared by the Hyper-V and credential screens. The choice is
 * stored in the existing migration-center store (`activeProjectId`). Children
 * render only once a project that exists in the backend list is selected.
 */
export function ProjectScope({ children }: { children: (projectId: string, projectName: string) => ReactNode }) {
  const t = useTranslations('hyperv.project');
  const activeProjectId = useMigrationCenterStore((s) => s.activeProjectId);
  const setActiveProject = useMigrationCenterStore((s) => s.setActiveProject);

  const query = useQuery({
    queryKey: ['migration-center', 'migration-projects'],
    queryFn: listMigrationProjects,
  });

  const projects = query.data ?? [];
  const selected = projects.find((p) => p.id === activeProjectId) ?? null;

  // Drop a persisted id that no longer exists (deleted project, other environment).
  useEffect(() => {
    if (query.isSuccess && activeProjectId && !selected) setActiveProject(null);
  }, [query.isSuccess, activeProjectId, selected, setActiveProject]);

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ApiErrorAlert error={query.error} onRetry={() => void query.refetch()} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="hv-project" className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('label')}</label>
        <select
          id="hv-project"
          value={selected?.id ?? ''}
          onChange={(e) => setActiveProject(e.target.value || null)}
          className={`${inputClass} max-w-sm`}
          disabled={projects.length === 0}
        >
          <option value="">{t('select')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {projects.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('none')}</p>
      ) : selected ? (
        children(selected.id, selected.name)
      ) : (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('required')}</p>
      )}
    </div>
  );
}
