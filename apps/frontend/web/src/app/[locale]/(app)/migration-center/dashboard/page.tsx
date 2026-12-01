'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { api } from '@/lib/api-client';

interface DashboardSummary {
  activeProjects: number;
  completedProjects: number;
  failedProjects: number;
  pendingValidations: number;
  failedTasks: number;
  completedTasks: number;
  rollbacksTriggered: number;
  avgRiskScore: number;
  recentActivity: {
    id: string;
    projectName: string;
    action: string;
    performedBy: string;
    timestamp: string;
    details?: string;
  }[];
}

interface StatCardProps {
  label: string;
  value: number | string;
  color?: string;
}

function StatCard({ label, value, color = 'brand' }: StatCardProps) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
      <p className="text-sm text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`mt-1 text-3xl font-bold text-${color}-600 dark:text-${color}-400`}>{value}</p>
    </div>
  );
}

function RiskBadge({ score }: { score: number }) {
  const color = score >= 75 ? 'red' : score >= 50 ? 'orange' : score >= 25 ? 'yellow' : 'green';
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-${color}-100 text-${color}-800 dark:bg-${color}-900/30 dark:text-${color}-300`}>
      {score}
    </span>
  );
}

export default function MigrationCenterDashboard() {
  const t = useTranslations('migrationCenter');

  const summaryQuery = useQuery<DashboardSummary>({
    queryKey: ['migration-center', 'dashboard'],
    queryFn: () => api.get('/migration-center/migration-projects/dashboard'),
    refetchInterval: 30_000,
  });

  const summary = summaryQuery.data;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatCard label={t('activeProjects')} value={summary?.activeProjects ?? '—'} color="brand" />
        <StatCard label="Completed projects" value={summary?.completedProjects ?? '—'} color="blue" />
        <StatCard label={t('pendingValidations')} value={summary?.pendingValidations ?? '—'} color="yellow" />
        <StatCard label="Failed projects" value={summary?.failedProjects ?? '—'} color="red" />
        <StatCard label={t('failedTasks')} value={summary?.failedTasks ?? '—'} color="red" />
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('avgRiskScore')}</p>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-3xl font-bold text-gray-900 dark:text-white">{summary?.avgRiskScore ?? '—'}</span>
            {summary?.avgRiskScore !== undefined && <RiskBadge score={summary.avgRiskScore} />}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-800">
          <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{t('recentActivity')}</h2>
        </div>
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {summaryQuery.isLoading ? (
            <div className="px-5 py-8 text-center text-sm text-gray-400">Loading...</div>
          ) : !summary?.recentActivity?.length ? (
            <div className="px-5 py-8 text-center text-sm text-gray-400">{t('noActivity')}</div>
          ) : (
            summary.recentActivity.map((entry) => (
              <div key={entry.id} className="flex items-start gap-3 px-5 py-3">
                <span className="mt-0.5 h-2 w-2 flex-shrink-0 rounded-full bg-green-500" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-700 dark:text-gray-300">
                    {entry.projectName ? `${entry.projectName}: ` : ''}{entry.action}
                  </p>
                  <p className="text-xs text-gray-400">
                    {entry.details ? `${entry.details} · ` : ''}{entry.performedBy} · {new Date(entry.timestamp).toLocaleString()}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
