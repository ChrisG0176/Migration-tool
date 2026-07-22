'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface AdMigrationJob {
  id: string; projectId: string; status: string;
  sourceOu: string | null; targetDomain: string | null;
  usersCount: number | null; groupsCount: number | null;
  computersCount: number | null; gpoPoliciesCount: number | null;
  notes: string | null; createdAt: string;
}

const STATUS_OPTIONS = ['pending', 'running', 'completed', 'failed', 'cancelled'];
const defaultForm = { sourceOu: '', targetDomain: '', notes: '' };

export default function AdMigrationPage() {
  const t = useTranslations('adMigration');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [scanningJobId, setScanningJobId] = useState<string | null>(null);
  const [form, setForm] = useState(defaultForm);

  const jobsQuery = useQuery<AdMigrationJob[]>({
    queryKey: ['ad-jobs', activeProjectId],
    queryFn: () => api.get(`/ad-migration/jobs?projectId=${activeProjectId}`),
    enabled: !!activeProjectId,
  });

  const createMutation = useMutation({
    mutationFn: () => api.post<AdMigrationJob>('/ad-migration/jobs', { projectId: activeProjectId, sourceOu: form.sourceOu || undefined, targetDomain: form.targetDomain || undefined, notes: form.notes || undefined }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ad-jobs', activeProjectId] }); setShowForm(false); setForm(defaultForm); },
  });

  const statusMutation = useMutation({
    mutationFn: ({ jobId, status }: { jobId: string; status: string }) => api.patch(`/ad-migration/jobs/${jobId}/status`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ad-jobs', activeProjectId] }),
  });

  const ldapScanMutation = useMutation({
    mutationFn: (jobId: string) => api.post(`/ad-migration/jobs/${jobId}/ldap-scan`, {}),
    onMutate: (jobId) => setScanningJobId(jobId),
    onSettled: () => setScanningJobId(null),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ad-jobs', activeProjectId] }),
  });

  const handleLoad = () => { if (projectId.trim()) setActiveProjectId(projectId.trim()); };
  const jobs = jobsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
        {activeProjectId && <button onClick={() => setShowForm(!showForm)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t('newJob')}</button>}
      </div>
      <div className="flex gap-3">
        <input type="text" value={projectId} onChange={(e) => setProjectId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleLoad()} placeholder={t('projectIdPlaceholder')} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
        <button onClick={handleLoad} disabled={!projectId.trim()} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300">Load</button>
      </div>
      {showForm && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-4 font-semibold text-gray-900 dark:text-white">{t('newJob')}</h2>
          <div className="grid grid-cols-2 gap-4">
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('sourceOu')}</label><input type="text" value={form.sourceOu} onChange={(e) => setForm({ ...form, sourceOu: e.target.value })} placeholder="OU=Users,DC=corp,DC=local" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('targetDomain')}</label><input type="text" value={form.targetDomain} onChange={(e) => setForm({ ...form, targetDomain: e.target.value })} placeholder="newcorp.local" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div className="col-span-2"><label className="mb-1 block text-xs font-medium text-gray-500">{t('notes')}</label><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => createMutation.mutate()} disabled={createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{createMutation.isPending ? t('creating') : t('createJob')}</button>
            <button onClick={() => { setShowForm(false); setForm(defaultForm); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300">Cancel</button>
          </div>
        </div>
      )}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700"><h2 className="font-semibold text-gray-900 dark:text-white">Jobs</h2></div>
        {jobsQuery.isLoading ? <p className="p-5 text-sm text-gray-400">Loading...</p> : jobs.length === 0 ? <p className="p-5 text-sm text-gray-400">{t('noJobs')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-gray-200 dark:border-gray-700"><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('sourceOu')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('targetDomain')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('usersCount')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('groupsCount')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('computersCount')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('status')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('createdAt')}</th><th className="px-5 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{jobs.map((job) => (<tr key={job.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50"><td className="px-5 py-3 font-mono text-xs text-gray-700 dark:text-gray-300">{job.sourceOu ?? '-'}</td><td className="px-5 py-3 text-gray-600 dark:text-gray-400">{job.targetDomain ?? '-'}</td><td className="px-5 py-3 tabular-nums text-gray-500">{job.usersCount ?? '-'}</td><td className="px-5 py-3 tabular-nums text-gray-500">{job.groupsCount ?? '-'}</td><td className="px-5 py-3 tabular-nums text-gray-500">{job.computersCount ?? '-'}</td><td className="px-5 py-3"><StatusBadge status={job.status} /></td><td className="px-5 py-3 text-gray-500">{new Date(job.createdAt).toLocaleDateString()}</td><td className="px-5 py-3 text-right"><div className="flex items-center justify-end gap-2"><button onClick={() => ldapScanMutation.mutate(job.id)} disabled={scanningJobId === job.id} className="text-xs text-brand-600 hover:underline dark:text-brand-400 disabled:opacity-50">{scanningJobId === job.id ? t('scanning') : t('ldapScan')}</button><select value={job.status} onChange={(e) => statusMutation.mutate({ jobId: job.id, status: e.target.value })} className="rounded border border-gray-200 px-1 py-0.5 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">{STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select></div></td></tr>))}</tbody></table></div>
        )}
      </div>
    </div>
  );
}