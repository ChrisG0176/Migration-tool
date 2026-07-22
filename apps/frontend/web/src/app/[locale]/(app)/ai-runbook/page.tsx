'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { StreamingMarkdown } from '@/components/ui/StreamingMarkdown';

interface Runbook {
  id: string;
  title: string;
  content: string;
  aiProvider: string;
  status: string;
  createdAt: string;
}

export default function AiRunbookPage() {
  const t = useTranslations('runbook');
  const qc = useQueryClient();
  const [projectId] = useState('default');
  const [selected, setSelected] = useState<Runbook | null>(null);
  const [title, setTitle] = useState('');
  const [showGenerate, setShowGenerate] = useState(false);

  const query = useQuery<Runbook[]>({
    queryKey: ['runbooks', projectId],
    queryFn: () => api.get(`/ai-runbook/runbooks?projectId=${projectId}`),
  });

  const generateMutation = useMutation({
    mutationFn: (data: { projectId: string; title: string; assets: unknown[] }) =>
      api.post('/ai-runbook/runbooks', data),
    onSuccess: (runbook) => {
      qc.invalidateQueries({ queryKey: ['runbooks'] });
      setSelected(runbook as Runbook);
      setShowGenerate(false);
    },
  });

  const columns: Column<Runbook>[] = [
    { key: 'title', header: t('title') },
    { key: 'aiProvider', header: 'AI Provider' },
    { key: 'status', header: t('status'), render: (r) => <StatusBadge status={r.status} /> },
    { key: 'createdAt', header: t('created'), render: (r) => new Date(r.createdAt).toLocaleDateString() },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
        <button
          onClick={() => setShowGenerate(true)}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          {t('generate')}
        </button>
      </div>

      {showGenerate && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('titlePlaceholder')}
            className="mb-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
          <div className="flex gap-2">
            <button
              onClick={() => generateMutation.mutate({ projectId, title, assets: [] })}
              disabled={!title || generateMutation.isPending}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {generateMutation.isPending ? t('generating') : t('generate')}
            </button>
            <button onClick={() => setShowGenerate(false)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300">
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {selected && (
        <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{selected.title}</h2>
            <button onClick={() => setSelected(null)} className="text-xs text-gray-400">Close</button>
          </div>
          <StreamingMarkdown content={selected.content} />
        </div>
      )}

      <DataTable columns={columns} data={query.data ?? []} keyField="id" onRowClick={setSelected} isLoading={query.isLoading} emptyMessage={t('noRunbooks')} />
    </div>
  );
}
