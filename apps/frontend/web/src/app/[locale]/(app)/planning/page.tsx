'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { StreamingMarkdown } from '@/components/ui/StreamingMarkdown';

interface AiRecommendation {
  id: string;
  migrationProjectId: string;
  type: string;
  title: string;
  contentMd: string;
  provider: string;
  modelUsed: string;
  generatedAt: string;
}

interface MigrationPlan {
  id: string;
  migrationProjectId: string;
  sourceServerId: string;
  targetType: string;
  estimatedDurationMinutes: number;
  storageRequiredGb: number;
  status: string;
  createdAt: string;
}

export default function PlanningPage() {
  const t = useTranslations('planning');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [selectedRec, setSelectedRec] = useState<AiRecommendation | null>(null);

  const recommendationsQuery = useQuery<AiRecommendation[]>({
    queryKey: ['planning-recommendations', activeProjectId],
    queryFn: () => api.get(`/planning/${activeProjectId}/recommendations`),
    enabled: !!activeProjectId,
  });

  const plansQuery = useQuery<MigrationPlan[]>({
    queryKey: ['planning-plans', activeProjectId],
    queryFn: () => api.get(`/planning/${activeProjectId}/plans`),
    enabled: !!activeProjectId,
  });

  const generateMutation = useMutation({
    mutationFn: (type: string) =>
      api.post(`/planning/${activeProjectId}/generate`, { type }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning-recommendations', activeProjectId] });
    },
  });

  const handleLoad = () => {
    if (projectId.trim()) {
      setActiveProjectId(projectId.trim());
      setSelectedRec(null);
    }
  };

  const recommendations = recommendationsQuery.data ?? [];
  const plans = plansQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
      </div>

      {/* Project selector */}
      <div className="flex gap-3">
        <input
          type="text"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleLoad()}
          placeholder={t('projectIdPlaceholder')}
          className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
        />
        <button
          onClick={handleLoad}
          disabled={!projectId.trim()}
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300"
        >
          {t('projectId')}
        </button>
        <button
          onClick={() => generateMutation.mutate('runbook')}
          disabled={!activeProjectId || generateMutation.isPending}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {generateMutation.isPending ? t('generating') : t('generatePlan')}
        </button>
      </div>

      {/* Recommendation detail panel */}
      {selectedRec && (
        <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-gray-900 dark:text-white">{selectedRec.title}</h2>
              <p className="mt-0.5 text-xs text-gray-400">
                {selectedRec.type} · {selectedRec.provider} / {selectedRec.modelUsed} · {new Date(selectedRec.generatedAt).toLocaleString()}
              </p>
            </div>
            <button
              onClick={() => setSelectedRec(null)}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              Close
            </button>
          </div>
          <StreamingMarkdown content={selectedRec.contentMd} />
        </div>
      )}

      {/* AI Recommendations */}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3 dark:border-gray-700">
          <h2 className="font-semibold text-gray-900 dark:text-white">{t('recommendations')}</h2>
          {generateMutation.isPending && (
            <span className="text-xs text-gray-400">{t('generating')}</span>
          )}
        </div>
        {recommendations.length === 0 ? (
          <p className="p-5 text-sm text-gray-400">{t('noRecommendations')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('type')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('planTitle')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">AI</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('createdAt')}</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {recommendations.map((rec) => (
                <tr key={rec.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                  <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{rec.type}</td>
                  <td className="px-5 py-3 text-gray-600 dark:text-gray-400">{rec.title}</td>
                  <td className="px-5 py-3 text-gray-500">{rec.provider}</td>
                  <td className="px-5 py-3 text-gray-500">{new Date(rec.generatedAt).toLocaleDateString()}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      onClick={() => setSelectedRec(rec)}
                      className="text-xs text-brand-600 hover:underline dark:text-brand-400"
                    >
                      {t('viewContent')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Migration Plans */}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700">
          <h2 className="font-semibold text-gray-900 dark:text-white">{t('plans')}</h2>
        </div>
        {plans.length === 0 ? (
          <p className="p-5 text-sm text-gray-400">{t('noPlans')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('sourceServer')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('targetType')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('status')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('estimatedDuration')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('storageRequired')}</th>
                <th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('createdAt')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {plans.map((plan) => (
                <tr key={plan.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                  <td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{plan.sourceServerId}</td>
                  <td className="px-5 py-3 text-gray-600 dark:text-gray-400">{plan.targetType}</td>
                  <td className="px-5 py-3">
                    <StatusBadge status={plan.status} />
                  </td>
                  <td className="px-5 py-3 text-gray-500">{plan.estimatedDurationMinutes}</td>
                  <td className="px-5 py-3 text-gray-500">{Number(plan.storageRequiredGb).toFixed(1)}</td>
                  <td className="px-5 py-3 text-gray-500">{new Date(plan.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
