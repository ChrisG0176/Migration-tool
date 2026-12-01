'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useSocket } from '@/lib/hooks/useSocket';

interface MigrationExecution {
  id: string;
  migrationProjectId: string;
  projectName?: string;
  status: string;
  currentPhase: string;
  currentPhaseIndex: number;
  totalPhases: number;
  startedAt: string;
  estimatedCompletionAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  executedBy: string;
}

interface MigrationProject {
  id: string;
  name: string;
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-2 rounded-full bg-gray-200 dark:bg-gray-700">
        <div
          className="h-2 rounded-full bg-brand-500 transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs text-gray-500 w-10 text-right">{pct}%</span>
    </div>
  );
}

export default function MigrationMonitoringPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState('');

  useSocket('migration-center', {
    'execution:update': () => qc.invalidateQueries({ queryKey: ['migration-center', 'executions'] }),
    'phase:change': () => qc.invalidateQueries({ queryKey: ['migration-center', 'executions'] }),
  });

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const executionsQuery = useQuery<MigrationExecution[]>({
    queryKey: ['migration-center', 'executions', selectedProjectId],
    queryFn: () => api.get(
      selectedProjectId
        ? `/migration-center/projects/${selectedProjectId}/executions`
        : '/migration-center/projects/executions/active',
    ),
    refetchInterval: 10_000,
  });

  const pauseMutation = useMutation({
    mutationFn: (projectId: string) => api.post(`/migration-center/projects/${projectId}/pause`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'executions'] }),
  });

  const resumeMutation = useMutation({
    mutationFn: (projectId: string) => api.post(`/migration-center/projects/${projectId}/resume`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'executions'] }),
  });

  const rollbackMutation = useMutation({
    mutationFn: (projectId: string) => api.post(`/migration-center/projects/${projectId}/rollback`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['migration-center', 'executions'] }),
  });

  const executions = executionsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <select
          value={selectedProjectId}
          onChange={(e) => setSelectedProjectId(e.target.value)}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
        >
          <option value="">All active executions</option>
          {projectsQuery.data?.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 text-xs text-gray-400">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
          Live updates every 10s
        </div>
      </div>

      {executionsQuery.isLoading ? (
        <div className="py-12 text-center text-sm text-gray-400">Loading executions...</div>
      ) : !executions.length ? (
        <div className="rounded-xl border border-gray-200 bg-white py-12 text-center text-sm text-gray-400 dark:border-gray-800 dark:bg-gray-900">
          {t('noExecutions')}
        </div>
      ) : (
        <div className="space-y-4">
          {executions.map((exec) => (
            <div key={exec.id} className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-900 dark:text-white">
                      {exec.projectName ?? exec.migrationProjectId}
                    </span>
                    <StatusBadge status={exec.status} size="sm" />
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    Phase {exec.currentPhaseIndex}/{exec.totalPhases}: {exec.currentPhase}
                  </p>
                </div>

                <div className="flex gap-2">
                  {exec.status === 'running' && (
                    <button
                      onClick={() => pauseMutation.mutate(exec.migrationProjectId)}
                      className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
                    >
                      {t('pause')}
                    </button>
                  )}
                  {exec.status === 'paused' && (
                    <button
                      onClick={() => resumeMutation.mutate(exec.migrationProjectId)}
                      className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                    >
                      {t('resume')}
                    </button>
                  )}
                  {['running', 'paused', 'failed'].includes(exec.status) && (
                    <button
                      onClick={() => rollbackMutation.mutate(exec.migrationProjectId)}
                      className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20"
                    >
                      {t('rollback')}
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4">
                <ProgressBar value={exec.currentPhaseIndex} max={exec.totalPhases} />
              </div>

              <div className="mt-3 flex flex-wrap gap-4 text-xs text-gray-500">
                <span>Started: {new Date(exec.startedAt).toLocaleString()}</span>
                {exec.estimatedCompletionAt && (
                  <span>ETA: {new Date(exec.estimatedCompletionAt).toLocaleString()}</span>
                )}
                {exec.completedAt && (
                  <span>Completed: {new Date(exec.completedAt).toLocaleString()}</span>
                )}
                <span>By: {exec.executedBy}</span>
              </div>

              {exec.errorMessage && (
                <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300">
                  {exec.errorMessage}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
