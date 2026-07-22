'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface VmMigrationJob {
  id: string; projectId: string; status: string;
  sourceVm: { hostname: string; hypervisor: string; cpuCount: number; ramGb: number; diskGb: number; osType: string };
  targetSpec: { provider: string; region: string; instanceType: string };
  estimatedDowntimeMinutes: number | null; notes: string | null; createdAt: string;
}

const HYPERVISOR_OPTIONS = ['vmware-esxi', 'hyper-v', 'kvm', 'virtualbox', 'xen'];
const PROVIDER_OPTIONS = ['aws', 'azure', 'gcp'];
const STATUS_OPTIONS = ['pending', 'running', 'completed', 'failed', 'cancelled'];
const defaultForm = { hostname: '', hypervisor: 'vmware-esxi', cpuCount: 4, ramGb: 16, diskGb: 100, osType: 'Windows Server 2022', provider: 'aws', region: 'us-east-1', instanceType: 'm5.xlarge', notes: '' };

export default function VmMigrationPage() {
  const t = useTranslations('vmMigration');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [storagePlan, setStoragePlan] = useState<Record<string, unknown> | null>(null);
  const [storagePlanJobId, setStoragePlanJobId] = useState<string | null>(null);
  const [form, setForm] = useState(defaultForm);

  const jobsQuery = useQuery<VmMigrationJob[]>({
    queryKey: ['vm-jobs', activeProjectId],
    queryFn: () => api.get(`/vm-migration/jobs?projectId=${activeProjectId}`),
    enabled: !!activeProjectId,
  });

  const createMutation = useMutation({
    mutationFn: () => api.post<VmMigrationJob>('/vm-migration/jobs', {
      projectId: activeProjectId,
      sourceVm: { hostname: form.hostname, hypervisor: form.hypervisor, cpuCount: Number(form.cpuCount), ramGb: Number(form.ramGb), diskGb: Number(form.diskGb), osType: form.osType },
      targetSpec: { provider: form.provider, region: form.region, instanceType: form.instanceType },
      notes: form.notes || undefined,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vm-jobs', activeProjectId] }); setShowForm(false); setForm(defaultForm); },
  });

  const statusMutation = useMutation({
    mutationFn: ({ jobId, status }: { jobId: string; status: string }) => api.patch(`/vm-migration/jobs/${jobId}/status`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vm-jobs', activeProjectId] }),
  });

  const handleLoad = () => { if (projectId.trim()) { setActiveProjectId(projectId.trim()); setStoragePlan(null); setStoragePlanJobId(null); } };
  const handleViewStoragePlan = async (jobId: string) => {
    if (storagePlanJobId === jobId) { setStoragePlan(null); setStoragePlanJobId(null); return; }
    const plan = await api.get(`/vm-migration/jobs/${jobId}/storage-plan`);
    setStoragePlan(plan as Record<string, unknown>); setStoragePlanJobId(jobId);
  };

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
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('hostname')}</label><input type="text" value={form.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('osType')}</label><input type="text" value={form.osType} onChange={(e) => setForm({ ...form, osType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('hypervisor')}</label><select value={form.hypervisor} onChange={(e) => setForm({ ...form, hypervisor: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">{HYPERVISOR_OPTIONS.map((h) => <option key={h} value={h}>{h}</option>)}</select></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('provider')}</label><select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">{PROVIDER_OPTIONS.map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}</select></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('cpuCount')}</label><input type="number" min={1} value={form.cpuCount} onChange={(e) => setForm({ ...form, cpuCount: Number(e.target.value) })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('ramGb')}</label><input type="number" min={1} value={form.ramGb} onChange={(e) => setForm({ ...form, ramGb: Number(e.target.value) })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('diskGb')}</label><input type="number" min={1} value={form.diskGb} onChange={(e) => setForm({ ...form, diskGb: Number(e.target.value) })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('region')}</label><input type="text" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('instanceType')}</label><input type="text" value={form.instanceType} onChange={(e) => setForm({ ...form, instanceType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div className="col-span-2"><label className="mb-1 block text-xs font-medium text-gray-500">{t('notes')}</label><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => createMutation.mutate()} disabled={!form.hostname || createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{createMutation.isPending ? t('creating') : t('createJob')}</button>
            <button onClick={() => { setShowForm(false); setForm(defaultForm); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300">Cancel</button>
          </div>
        </div>
      )}
      {storagePlan && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-gray-900 dark:text-white">{t('storagePlan')}</h2><button onClick={() => { setStoragePlan(null); setStoragePlanJobId(null); }} className="text-xs text-gray-400 hover:text-gray-600">Close</button></div>
          <pre className="overflow-x-auto rounded-lg bg-gray-50 p-4 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{JSON.stringify(storagePlan, null, 2)}</pre>
        </div>
      )}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700"><h2 className="font-semibold text-gray-900 dark:text-white">Jobs</h2></div>
        {jobsQuery.isLoading ? <p className="p-5 text-sm text-gray-400">Loading...</p> : jobs.length === 0 ? <p className="p-5 text-sm text-gray-400">{t('noJobs')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-gray-200 dark:border-gray-700"><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('hostname')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('hypervisor')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('provider')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('status')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('estimatedDowntime')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('createdAt')}</th><th className="px-5 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{jobs.map((job) => (<tr key={job.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50"><td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{job.sourceVm?.hostname ?? '-'}</td><td className="px-5 py-3 text-gray-600 dark:text-gray-400">{job.sourceVm?.hypervisor ?? '-'}</td><td className="px-5 py-3 text-gray-600 dark:text-gray-400">{(job.targetSpec?.provider ?? '').toUpperCase()}{job.targetSpec?.region ? ` / ${job.targetSpec.region}` : ''}</td><td className="px-5 py-3"><StatusBadge status={job.status} /></td><td className="px-5 py-3 tabular-nums text-gray-500">{job.estimatedDowntimeMinutes ?? '-'}</td><td className="px-5 py-3 text-gray-500">{new Date(job.createdAt).toLocaleDateString()}</td><td className="px-5 py-3 text-right"><div className="flex items-center justify-end gap-2"><button onClick={() => handleViewStoragePlan(job.id)} className="text-xs text-brand-600 hover:underline dark:text-brand-400">{t('viewStoragePlan')}</button><select value={job.status} onChange={(e) => statusMutation.mutate({ jobId: job.id, status: e.target.value })} className="rounded border border-gray-200 px-1 py-0.5 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">{STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select></div></td></tr>))}</tbody></table></div>
        )}
      </div>
    </div>
  );
}