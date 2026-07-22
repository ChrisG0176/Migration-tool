'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StreamingMarkdown } from '@/components/ui/StreamingMarkdown';

interface Report {
  id: string;
  title: string;
  reportType: string;
  format: string;
  createdAt: string;
  content: string;
}

const REPORT_TYPES = ['executive-summary', 'technical-detail', 'risk-assessment', 'wave-report', 'handoff'];

export default function ReportsPage() {
  const t = useTranslations('common');
  const qc = useQueryClient();
  const [projectId] = useState('default');
  const [selected, setSelected] = useState<Report | null>(null);
  const [reportType, setReportType] = useState(REPORT_TYPES[0]);
  const [showCreate, setShowCreate] = useState(false);

  const query = useQuery<Report[]>({
    queryKey: ['reports', projectId],
    queryFn: () => api.get(`/reports?projectId=${projectId}`),
  });

  const createMutation = useMutation({
    mutationFn: (data: { projectId: string; reportType: string; title: string }) =>
      api.post('/reports', data),
    onSuccess: (r) => { setSelected(r as Report); qc.invalidateQueries({ queryKey: ['reports'] }); setShowCreate(false); },
  });

  const columns: Column<Report>[] = [
    { key: 'title', header: 'Title' },
    { key: 'reportType', header: 'Type' },
    { key: 'format', header: 'Format' },
    { key: 'createdAt', header: 'Created', render: (r) => new Date(r.createdAt).toLocaleDateString() },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Reports</h1>
        <button onClick={() => setShowCreate(true)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
          Generate Report
        </button>
      </div>
      {showCreate && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="mb-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white">
            {REPORT_TYPES.map((rt) => <option key={rt} value={rt}>{rt}</option>)}
          </select>
          <div className="flex gap-2">
            <button onClick={() => createMutation.mutate({ projectId, reportType, title: reportType })} disabled={createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {createMutation.isPending ? 'Generating...' : 'Generate'}
            </button>
            <button onClick={() => setShowCreate(false)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-700 dark:text-gray-300">{t('cancel')}</button>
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
      <DataTable columns={columns} data={query.data ?? []} keyField="id" onRowClick={setSelected} isLoading={query.isLoading} emptyMessage="No reports yet" />
    </div>
  );
}
