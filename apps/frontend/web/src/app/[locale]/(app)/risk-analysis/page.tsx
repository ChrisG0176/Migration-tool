'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface RiskFactor {
  factor: string;
  severity: string;
  description: string;
}

interface RiskAssessment {
  id: string;
  migrationProjectId: string;
  overallScore: number;
  overallLevel: string;
  complexityScore: number;
  estimatedDowntimeMinutes: number;
  criticalBlockers: string[];
  recommendations: string[];
  factors: RiskFactor[];
  generatedAt: string;
  generatedBy: string;
}

interface AssessmentFinding {
  id: string;
  ruleId: string;
  result: 'pass' | 'warn' | 'fail' | 'unknown';
  severity: 'blocker' | 'warning' | 'info';
  title: string;
  explanation: string;
  evidence: Record<string, unknown>;
  correctiveActions: string[];
  ref: string | null;
}

export default function RiskAnalysisPage() {
  const t = useTranslations('riskAnalysis');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [selectedAssessment, setSelectedAssessment] = useState<RiskAssessment | null>(null);

  const latestQuery = useQuery<RiskAssessment>({
    queryKey: ['risk-assessment-latest', activeProjectId],
    queryFn: () => api.get(`/risk-analysis/${activeProjectId}/latest`),
    enabled: !!activeProjectId,
    retry: false,
  });

  const findingsQuery = useQuery<AssessmentFinding[]>({
    queryKey: ['risk-assessment-findings', activeProjectId],
    queryFn: () => api.get(`/risk-analysis/${activeProjectId}/latest/findings`),
    enabled: !!activeProjectId && !!latestQuery.data,
    retry: false,
  });

  const analyzeMutation = useMutation({
    mutationFn: () => api.post(`/risk-analysis/${activeProjectId}/analyze`, {}),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['risk-assessment-latest', activeProjectId] });
      setSelectedAssessment(data as RiskAssessment);
    },
  });

  const handleLoad = () => {
    if (projectId.trim()) {
      setActiveProjectId(projectId.trim());
      setSelectedAssessment(null);
    }
  };

  const assessment = selectedAssessment ?? latestQuery.data;

  const levelColors: Record<string, string> = {
    low: 'text-green-600 bg-green-50 dark:bg-green-900/20 dark:text-green-400',
    medium: 'text-yellow-600 bg-yellow-50 dark:bg-yellow-900/20 dark:text-yellow-400',
    high: 'text-orange-600 bg-orange-50 dark:bg-orange-900/20 dark:text-orange-400',
    critical: 'text-red-600 bg-red-50 dark:bg-red-900/20 dark:text-red-400',
  };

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
          onClick={() => analyzeMutation.mutate()}
          disabled={!activeProjectId || analyzeMutation.isPending}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {analyzeMutation.isPending ? t('analyzing') : t('analyzeRisk')}
        </button>
      </div>

      {/* Loading state */}
      {latestQuery.isLoading && (
        <div className="text-sm text-gray-500">{t('analyzing')}</div>
      )}

      {/* No assessment */}
      {!assessment && !latestQuery.isLoading && (
        <div className="rounded-xl border border-dashed border-gray-300 p-8 text-center text-sm text-gray-400 dark:border-gray-700">
          {t('noAssessment')}
        </div>
      )}

      {/* Assessment card */}
      {assessment && (
        <div className="space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h2 className="mb-4 font-semibold text-gray-900 dark:text-white">{t('latestAssessment')}</h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('overallScore')}</p>
                <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">
                  {Number(assessment.overallScore).toFixed(1)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('overallLevel')}</p>
                <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${levelColors[assessment.overallLevel] ?? ''}`}>
                  {assessment.overallLevel}
                </span>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('complexityScore')}</p>
                <p className="mt-1 text-xl font-semibold text-gray-900 dark:text-white">
                  {Number(assessment.complexityScore).toFixed(1)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('estimatedDowntime')}</p>
                <p className="mt-1 text-xl font-semibold text-gray-900 dark:text-white">
                  {assessment.estimatedDowntimeMinutes}
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs text-gray-400">
              {t('generatedAt')}: {new Date(assessment.generatedAt).toLocaleString()} — {t('generatedBy')}: {assessment.generatedBy}
            </p>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h3 className="mb-3 font-semibold text-gray-900 dark:text-white">Assessment findings</h3>
            {findingsQuery.isLoading ? (
              <p className="text-sm text-gray-500">Loading findings…</p>
            ) : findingsQuery.data && findingsQuery.data.length > 0 ? (
              <div className="space-y-3">
                {findingsQuery.data.map((finding) => (
                  <details key={finding.id} className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                    <summary className="cursor-pointer list-none">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={finding.severity} />
                        <span className="font-medium text-gray-900 dark:text-white">{finding.title}</span>
                        <code className="text-xs text-gray-500">{finding.ruleId}</code>
                      </div>
                    </summary>
                    <div className="mt-3 space-y-2 text-sm text-gray-600 dark:text-gray-400">
                      <p>{finding.explanation}</p>
                      <div>
                        <p className="font-medium text-gray-700 dark:text-gray-300">Evidence</p>
                        <pre className="mt-1 overflow-x-auto rounded bg-gray-50 p-2 text-xs dark:bg-gray-950">{JSON.stringify(finding.evidence, null, 2)}</pre>
                      </div>
                      {finding.correctiveActions.length > 0 && (
                        <div>
                          <p className="font-medium text-gray-700 dark:text-gray-300">Corrective actions</p>
                          <ul className="list-disc pl-5">{finding.correctiveActions.map((action) => <li key={action}>{action}</li>)}</ul>
                        </div>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-400">No normalized findings are available for this assessment.</p>
            )}
          </div>

          {/* Risk factors */}
          {assessment.factors?.length > 0 && (
            <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
              <h3 className="mb-3 font-semibold text-gray-900 dark:text-white">{t('factors')}</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-gray-700">
                      <th className="pb-2 pr-4 text-left font-medium text-gray-500">{t('factor')}</th>
                      <th className="pb-2 pr-4 text-left font-medium text-gray-500">{t('severity')}</th>
                      <th className="pb-2 text-left font-medium text-gray-500">{t('description')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {assessment.factors.map((f, i) => (
                      <tr key={i}>
                        <td className="py-2 pr-4 font-medium text-gray-900 dark:text-white">{f.factor}</td>
                        <td className="py-2 pr-4">
                          <StatusBadge status={f.severity} />
                        </td>
                        <td className="py-2 text-gray-600 dark:text-gray-400">{f.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Critical blockers */}
          <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h3 className="mb-3 font-semibold text-gray-900 dark:text-white">{t('criticalBlockers')}</h3>
            {assessment.criticalBlockers?.length > 0 ? (
              <ul className="space-y-1.5">
                {assessment.criticalBlockers.map((b, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <span className="mt-0.5 h-4 w-4 flex-shrink-0 rounded-full bg-red-100 text-center text-xs font-bold leading-4 text-red-600 dark:bg-red-900/30 dark:text-red-400">!</span>
                    <span className="text-gray-700 dark:text-gray-300">{b}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-400">{t('noBlockers')}</p>
            )}
          </div>

          {/* Recommendations */}
          <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h3 className="mb-3 font-semibold text-gray-900 dark:text-white">{t('recommendations')}</h3>
            {assessment.recommendations?.length > 0 ? (
              <ul className="space-y-1.5">
                {assessment.recommendations.map((r, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <span className="mt-0.5 h-4 w-4 flex-shrink-0 rounded-full bg-brand-100 text-center text-xs font-bold leading-4 text-brand-600 dark:bg-brand-900/30 dark:text-brand-400">✓</span>
                    <span className="text-gray-700 dark:text-gray-300">{r}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-400">{t('noRecommendations')}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
