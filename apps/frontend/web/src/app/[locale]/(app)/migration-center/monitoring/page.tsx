'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useSocket } from '@/lib/hooks/useSocket';

interface MigrationProject {
  id: string;
  projectId: string;
  name: string;
  status: string;
  currentPhase: string;
  createdAt: string;
  updatedAt: string;
}

interface MigrationPhase {
  id: string;
  phase: string;
  status: string;
  completionPercent: number;
  completedAt?: string;
  notes?: string;
}

function ProgressBar({ value }: { value: number }) {
  const pct = Math.min(100, Math.max(0, value));
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 rounded-full bg-gray-200 dark:bg-gray-700">
        <div className="h-2 rounded-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-10 text-right text-xs text-gray-500">{pct}%</span>
    </div>
  );
}

export default function MigrationMonitoringPage() {
  const t = useTranslations('migrationCenter');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const queryClient = useQueryClient();

  const { emit } = useSocket('/migration-center', {
    'execution:update': () => {
      void queryClient.invalidateQueries({ queryKey: ['migration-center', 'projects'] });
      void queryClient.invalidateQueries({ queryKey: ['migration-center', 'project-phases', selectedProjectId] });
    },
    'phase:change': () => {
      void queryClient.invalidateQueries({ queryKey: ['migration-center', 'projects'] });
      void queryClient.invalidateQueries({ queryKey: ['migration-center', 'project-phases', selectedProjectId] });
    },
  });

  useEffect(() => {
    if (selectedProjectId) emit('join', selectedProjectId);
  }, [emit, selectedProjectId]);

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
    refetchInterval: 10_000,
  });

  const phasesQuery = useQuery<MigrationPhase[]>({
    queryKey: ['migration-center', 'project-phases', selectedProjectId],
    queryFn: () => api.get(`/migration-center/migration-projects/${selectedProjectId}/phases`),
    enabled: Boolean(selectedProjectId),
    refetchInterval: 10_000,
  });

  const projects = projectsQuery.data ?? [];
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const phases = phasesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <select
          value={selectedProjectId}
          onChange={(e) => setSelectedProjectId(e.target.value)}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
        >
          <option value="">All migration projects</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 text-xs text-gray-400">
          <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-green-500" />
          Refreshes every 10s
        </div>
      </div>

      {projectsQuery.isLoading ? (
        <div className="py-12 text-center text-sm text-gray-400">Loading migration projects...</div>
      ) : !projects.length ? (
        <div className="rounded-xl border border-gray-200 bg-white py-12 text-center text-sm text-gray-400 dark:border-gray-800 dark:bg-gray-900">
          {t('noExecutions')}
        </div>
      ) : selectedProject ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{selectedProject.name}</h2>
                  <StatusBadge status={selectedProject.status} size="sm" />
                </div>
                <p className="mt-1 text-xs text-gray-500">Current phase: {selectedProject.currentPhase}</p>
              </div>
              <span className="text-xs text-gray-500">Updated {new Date(selectedProject.updatedAt).toLocaleString()}</span>
            </div>
          </div>

          {phasesQuery.isLoading ? (
            <div className="py-8 text-center text-sm text-gray-400">Loading phases...</div>
          ) : (
            phases.map((phase) => (
              <div key={phase.id} className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold capitalize text-gray-900 dark:text-white">{phase.phase.replaceAll('-', ' ')}</h3>
                    <StatusBadge status={phase.status} size="sm" />
                  </div>
                  <span className="text-xs text-gray-500">{phase.completedAt ? `Completed ${new Date(phase.completedAt).toLocaleString()}` : ''}</span>
                </div>
                <ProgressBar value={phase.completionPercent} />
                {phase.notes && <p className="mt-3 text-xs text-gray-500">{phase.notes}</p>}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((project) => (
            <button
              key={project.id}
              type="button"
              onClick={() => setSelectedProjectId(project.id)}
              className="rounded-xl border border-gray-200 bg-white p-5 text-left hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-gray-900 dark:text-white">{project.name}</span>
                <StatusBadge status={project.status} size="sm" />
              </div>
              <p className="mt-2 text-xs text-gray-500">Current phase: {project.currentPhase}</p>
              <p className="mt-1 text-xs text-gray-400">Updated {new Date(project.updatedAt).toLocaleString()}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
