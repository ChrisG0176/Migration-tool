'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface CloudMigrationPlan {
  id: string; projectId: string; status: string; cloudProvider: string;
  migrationStrategy: string; estimatedMonthlyCost: number | null; notes: string | null; createdAt: string;
}

const PROVIDER_OPTIONS = ['aws', 'azure', 'gcp'];
const STRATEGY_OPTIONS = ['lift-and-shift', 'replatform', 'refactor'];
const STATUS_OPTIONS = ['pending', 'running', 'completed', 'failed', 'cancelled'];
const defaultForm = { cloudProvider: 'aws', migrationStrategy: 'lift-and-shift', notes: '' };

export default function CloudMigrationPage() {
  const t = useTranslations('cloudMigration');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [costEstimate, setCostEstimate] = useState<Record<string, unknown> | null>(null);
  const [costPlanId, setCostPlanId] = useState<string | null>(null);
  const [form, setForm] = useState(defaultForm);

  const plansQuery = useQuery<CloudMigrationPlan[]>({
    queryKey: ['cloud-plans', activeProjectId],
    queryFn: () => api.get(`/cloud-migration/plans?projectId=${activeProjectId}`),
    enabled: !!activeProjectId,
  });

  const createMutation = useMutation({
    mutationFn: () => api.post<CloudMigrationPlan>('/cloud-migration/plans', { projectId: activeProjectId, cloudProvider: form.cloudProvider, migrationStrategy: form.migrationStrategy, notes: form.notes || undefined }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['cloud-plans', activeProjectId] }); setShowForm(false); setForm(defaultForm); },
  });

  const statusMutation = useMutation({
    mutationFn: ({ planId, status }: { planId: string; status: string }) => api.patch(`/cloud-migration/plans/${planId}/status`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cloud-plans', activeProjectId] }),
  });

  const handleLoad = () => { if (projectId.trim()) { setActiveProjectId(projectId.trim()); setCostEstimate(null); setCostPlanId(null); } };
  const handleViewCostEstimate = async (planId: string) => {
    if (costPlanId === planId) { setCostEstimate(null); setCostPlanId(null); return; }
    const estimate = await api.get(`/cloud-migration/plans/${planId}/cost-estimate`);
    setCostEstimate(estimate as Record<string, unknown>); setCostPlanId(planId);
  };

  const plans = plansQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
        {activeProjectId && <button onClick={() => setShowForm(!showForm)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t('newPlan')}</button>}
      </div>
      <div className="flex gap-3">
        <input type="text" value={projectId} onChange={(e) => setProjectId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleLoad()} placeholder={t('projectIdPlaceholder')} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
        <button onClick={handleLoad} disabled={!projectId.trim()} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300">Load</button>
      </div>
      {showForm && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-4 font-semibold text-gray-900 dark:text-white">{t('newPlan')}</h2>
          <div className="grid grid-cols-2 gap-4">
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('cloudProvider')}</label><select value={form.cloudProvider} onChange={(e) => setForm({ ...form, cloudProvider: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">{PROVIDER_OPTIONS.map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}</select></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('migrationStrategy')}</label><select value={form.migrationStrategy} onChange={(e) => setForm({ ...form, migrationStrategy: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">{STRATEGY_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
            <div className="col-span-2"><label className="mb-1 block text-xs font-medium text-gray-500">{t('notes')}</label><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => createMutation.mutate()} disabled={createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{createMutation.isPending ? t('creating') : t('createPlan')}</button>
            <button onClick={() => { setShowForm(false); setForm(defaultForm); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300">Cancel</button>
          </div>
        </div>
      )}
      {costEstimate && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-gray-900 dark:text-white">{t('costEstimate')}</h2><button onClick={() => { setCostEstimate(null); setCostPlanId(null); }} className="text-xs text-gray-400 hover:text-gray-600">Close</button></div>
          <pre className="overflow-x-auto rounded-lg bg-gray-50 p-4 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{JSON.stringify(costEstimate, null, 2)}</pre>
        </div>
      )}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700"><h2 className="font-semibold text-gray-900 dark:text-white">Plans</h2></div>
        {plansQuery.isLoading ? <p className="p-5 text-sm text-gray-400">Loading...</p> : plans.length === 0 ? <p className="p-5 text-sm text-gray-400">{t('noPlans')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-gray-200 dark:border-gray-700"><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('cloudProvider')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('migrationStrategy')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('status')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('estimatedMonthlyCost')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('createdAt')}</th><th className="px-5 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{plans.map((plan) => (<tr key={plan.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50"><td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{(plan.cloudProvider ?? '').toUpperCase()}</td><td className="px-5 py-3 text-gray-600 dark:text-gray-400">{plan.migrationStrategy ?? '-'}</td><td className="px-5 py-3"><StatusBadge status={plan.status} /></td><td className="px-5 py-3 tabular-nums text-gray-500">{plan.estimatedMonthlyCost != null ? `$${Number(plan.estimatedMonthlyCost).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}</td><td className="px-5 py-3 text-gray-500">{new Date(plan.createdAt).toLocaleDateString()}</td><td className="px-5 py-3 text-right"><div className="flex items-center justify-end gap-2"><button onClick={() => handleViewCostEstimate(plan.id)} className="text-xs text-brand-600 hover:underline dark:text-brand-400">{t('viewCostEstimate')}</button><select value={plan.status} onChange={(e) => statusMutation.mutate({ planId: plan.id, status: e.target.value })} className="rounded border border-gray-200 px-1 py-0.5 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">{STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select></div></td></tr>))}</tbody></table></div>
        )}
      </div>
    </div>
  );
}