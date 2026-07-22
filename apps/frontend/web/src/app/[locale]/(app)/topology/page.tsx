'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';

interface TopologySnapshot {
  id: string; projectId: string; label: string; snapshotType: string;
  graphData: Record<string, unknown>; createdAt: string;
}

const SNAPSHOT_TYPES = ['checkpoint', 'automated', 'pre-migration', 'post-migration'];
const defaultForm = { label: '', snapshotType: 'checkpoint' };

export default function TopologyPage() {
  const t = useTranslations('topology');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [selectedSnapshot, setSelectedSnapshot] = useState<TopologySnapshot | null>(null);
  const [diffA, setDiffA] = useState('');
  const [diffB, setDiffB] = useState('');
  const [diffResult, setDiffResult] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState(defaultForm);

  const snapshotsQuery = useQuery<TopologySnapshot[]>({
    queryKey: ['topology-snapshots', activeProjectId],
    queryFn: () => api.get(`/topology/snapshots/project/${activeProjectId}`),
    enabled: !!activeProjectId,
  });

  const createMutation = useMutation({
    mutationFn: () => api.post<TopologySnapshot>('/topology/snapshots', { projectId: activeProjectId, label: form.label, snapshotType: form.snapshotType, graphData: {} }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['topology-snapshots', activeProjectId] }); setShowForm(false); setForm(defaultForm); },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/topology/snapshots/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['topology-snapshots', activeProjectId] }); if (selectedSnapshot) setSelectedSnapshot(null); },
  });

  const handleLoad = () => { if (projectId.trim()) { setActiveProjectId(projectId.trim()); setSelectedSnapshot(null); setDiffResult(null); } };
  const handleDiff = async () => {
    if (!diffA || !diffB) return;
    const result = await api.get(`/topology/diff?a=${diffA}&b=${diffB}`);
    setDiffResult(result as Record<string, unknown>);
  };

  const snapshots = snapshotsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
        {activeProjectId && <button onClick={() => setShowForm(!showForm)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t('saveSnapshot')}</button>}
      </div>
      <div className="flex gap-3">
        <input type="text" value={projectId} onChange={(e) => setProjectId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleLoad()} placeholder={t('projectIdPlaceholder')} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
        <button onClick={handleLoad} disabled={!projectId.trim()} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300">{t('load')}</button>
      </div>
      {showForm && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-4 font-semibold text-gray-900 dark:text-white">{t('saveSnapshot')}</h2>
          <div className="grid grid-cols-2 gap-4">
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('label')}</label><input type="text" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Pre-migration snapshot" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('snapshotType')}</label><select value={form.snapshotType} onChange={(e) => setForm({ ...form, snapshotType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">{SNAPSHOT_TYPES.map((st) => <option key={st} value={st}>{st}</option>)}</select></div>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => createMutation.mutate()} disabled={!form.label || createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{createMutation.isPending ? 'Saving...' : t('saveSnapshot')}</button>
            <button onClick={() => { setShowForm(false); setForm(defaultForm); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300">Cancel</button>
          </div>
        </div>
      )}
      {selectedSnapshot && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <div className="mb-3 flex items-center justify-between"><div><h2 className="font-semibold text-gray-900 dark:text-white">{selectedSnapshot.label}</h2><p className="mt-0.5 text-xs text-gray-400">{selectedSnapshot.snapshotType} · {new Date(selectedSnapshot.createdAt).toLocaleString()}</p></div><button onClick={() => setSelectedSnapshot(null)} className="text-xs text-gray-400 hover:text-gray-600">Close</button></div>
          <pre className="overflow-x-auto rounded-lg bg-gray-50 p-4 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{JSON.stringify(selectedSnapshot.graphData, null, 2)}</pre>
        </div>
      )}
      {snapshots.length >= 2 && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-3 font-semibold text-gray-900 dark:text-white">{t('diff')}</h2>
          <div className="flex gap-3">
            <select value={diffA} onChange={(e) => setDiffA(e.target.value)} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"><option value="">{t('snapshotA')}</option>{snapshots.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
            <select value={diffB} onChange={(e) => setDiffB(e.target.value)} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"><option value="">{t('snapshotB')}</option>{snapshots.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
            <button onClick={handleDiff} disabled={!diffA || !diffB || diffA === diffB} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{t('diff')}</button>
          </div>
          {diffResult && <pre className="mt-4 overflow-x-auto rounded-lg bg-gray-50 p-4 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{JSON.stringify(diffResult, null, 2)}</pre>}
        </div>
      )}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700"><h2 className="font-semibold text-gray-900 dark:text-white">{t('snapshots')}</h2></div>
        {snapshotsQuery.isLoading ? <p className="p-5 text-sm text-gray-400">Loading...</p> : snapshots.length === 0 ? <p className="p-5 text-sm text-gray-400">{t('noSnapshots')}</p> : (
          <table className="w-full text-sm"><thead><tr className="border-b border-gray-200 dark:border-gray-700"><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('label')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('snapshotType')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('createdAt')}</th><th className="px-5 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{snapshots.map((snap) => (<tr key={snap.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50"><td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{snap.label}</td><td className="px-5 py-3 text-gray-600 dark:text-gray-400">{snap.snapshotType}</td><td className="px-5 py-3 text-gray-500">{new Date(snap.createdAt).toLocaleString()}</td><td className="px-5 py-3 text-right"><div className="flex items-center justify-end gap-3"><button onClick={() => setSelectedSnapshot(snap)} className="text-xs text-brand-600 hover:underline dark:text-brand-400">View</button><button onClick={() => deleteMutation.mutate(snap.id)} disabled={deleteMutation.isPending} className="text-xs text-red-500 hover:underline disabled:opacity-50">{t('deleteSnapshot')}</button></div></td></tr>))}</tbody></table>
        )}
      </div>
    </div>
  );
}