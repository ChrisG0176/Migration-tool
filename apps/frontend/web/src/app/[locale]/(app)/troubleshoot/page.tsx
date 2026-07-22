'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, useRef, useEffect } from 'react';
import { api } from '@/lib/api-client';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface SessionMessage { role: 'user' | 'assistant'; content: string; timestamp: string; }
interface TroubleshootSession {
  id: string; projectId: string; title: string; description: string | null;
  status: string; messages: SessionMessage[]; resolution: string | null;
  createdAt: string; updatedAt: string;
}

const defaultForm = { title: '', description: '' };

export default function TroubleshootPage() {
  const t = useTranslations('troubleshoot');
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [activeProjectId, setActiveProjectId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [activeSession, setActiveSession] = useState<TroubleshootSession | null>(null);
  const [messageText, setMessageText] = useState('');
  const [resolutionText, setResolutionText] = useState('');
  const [showResolve, setShowResolve] = useState(false);
  const [form, setForm] = useState(defaultForm);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [activeSession?.messages]);

  const sessionsQuery = useQuery<TroubleshootSession[]>({
    queryKey: ['troubleshoot-sessions', activeProjectId],
    queryFn: () => api.get(`/troubleshoot/sessions?projectId=${activeProjectId}`),
    enabled: !!activeProjectId,
  });

  const createMutation = useMutation({
    mutationFn: () => api.post<TroubleshootSession>('/troubleshoot/sessions', { projectId: activeProjectId, title: form.title, description: form.description || undefined }),
    onSuccess: (newSession: TroubleshootSession) => { qc.invalidateQueries({ queryKey: ['troubleshoot-sessions', activeProjectId] }); setShowForm(false); setForm(defaultForm); setActiveSession(newSession); },
  });

  const messageMutation = useMutation({
    mutationFn: ({ sessionId, message }: { sessionId: string; message: string }) => api.post<TroubleshootSession>(`/troubleshoot/sessions/${sessionId}/message`, { message }),
    onSuccess: (updated: TroubleshootSession) => { setActiveSession(updated); qc.invalidateQueries({ queryKey: ['troubleshoot-sessions', activeProjectId] }); setMessageText(''); },
  });

  const resolveMutation = useMutation({
    mutationFn: ({ sessionId, resolution }: { sessionId: string; resolution: string }) => api.patch<TroubleshootSession>(`/troubleshoot/sessions/${sessionId}/resolve`, { resolution }),
    onSuccess: (updated: TroubleshootSession) => { setActiveSession(updated); qc.invalidateQueries({ queryKey: ['troubleshoot-sessions', activeProjectId] }); setShowResolve(false); setResolutionText(''); },
  });

  const handleLoad = () => { if (projectId.trim()) { setActiveProjectId(projectId.trim()); setActiveSession(null); } };
  const handleSendMessage = () => { if (!activeSession || !messageText.trim()) return; messageMutation.mutate({ sessionId: activeSession.id, message: messageText.trim() }); };

  const sessions = sessionsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('title')}</h1>
        {activeProjectId && <button onClick={() => setShowForm(!showForm)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t('newSession')}</button>}
      </div>
      <div className="flex gap-3">
        <input type="text" value={projectId} onChange={(e) => setProjectId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleLoad()} placeholder={t('projectIdPlaceholder')} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
        <button onClick={handleLoad} disabled={!projectId.trim()} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300">Load</button>
      </div>
      {showForm && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <h2 className="mb-4 font-semibold text-gray-900 dark:text-white">{t('newSession')}</h2>
          <div className="space-y-4">
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('sessionTitle')}</label><input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. AD sync failure on DC01" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
            <div><label className="mb-1 block text-xs font-medium text-gray-500">{t('description')}</label><textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t('symptom')} rows={3} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" /></div>
          </div>
          <div className="mt-4 flex gap-3">
            <button onClick={() => createMutation.mutate()} disabled={!form.title || createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{createMutation.isPending ? '...' : t('startSession')}</button>
            <button onClick={() => { setShowForm(false); setForm(defaultForm); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300">Cancel</button>
          </div>
        </div>
      )}
      {activeSession && (
        <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3 dark:border-gray-700">
            <div><h2 className="font-semibold text-gray-900 dark:text-white">{activeSession.title}</h2><p className="text-xs text-gray-400">{activeSession.description}</p></div>
            <div className="flex items-center gap-3">
              <StatusBadge status={activeSession.status} />
              {activeSession.status === 'open' && <button onClick={() => setShowResolve(!showResolve)} className="text-xs text-brand-600 hover:underline dark:text-brand-400">{t('resolve')}</button>}
              <button onClick={() => setActiveSession(null)} className="text-xs text-gray-400 hover:text-gray-600">Close</button>
            </div>
          </div>
          {showResolve && (
            <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700">
              <textarea value={resolutionText} onChange={(e) => setResolutionText(e.target.value)} placeholder={t('resolution')} rows={2} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
              <div className="mt-2 flex gap-2">
                <button onClick={() => resolveMutation.mutate({ sessionId: activeSession.id, resolution: resolutionText })} disabled={!resolutionText.trim() || resolveMutation.isPending} className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50">{t('resolve')}</button>
                <button onClick={() => setShowResolve(false)} className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
              </div>
            </div>
          )}
          <div className="max-h-96 overflow-y-auto px-5 py-4">
            {activeSession.messages.length === 0 ? <p className="text-center text-sm text-gray-400">{t('noMessages')}</p> : (
              <div className="space-y-3">
                {activeSession.messages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[75%] rounded-xl px-4 py-2.5 text-sm ${msg.role === 'user' ? 'bg-brand-600 text-white' : 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white'}`}>
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      <p className={`mt-1 text-xs ${msg.role === 'user' ? 'text-brand-200' : 'text-gray-400'}`}>{new Date(msg.timestamp).toLocaleTimeString()}</p>
                    </div>
                  </div>
                ))}
                {messageMutation.isPending && <div className="flex justify-start"><div className="rounded-xl bg-gray-100 px-4 py-2.5 text-sm text-gray-400 dark:bg-gray-800">{t('typing')}</div></div>}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
          {activeSession.status === 'open' && (
            <div className="flex gap-2 border-t border-gray-200 px-5 py-3 dark:border-gray-700">
              <input type="text" value={messageText} onChange={(e) => setMessageText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSendMessage()} placeholder={t('addMessage')} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" />
              <button onClick={handleSendMessage} disabled={!messageText.trim() || messageMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">{t('send')}</button>
            </div>
          )}
          {activeSession.resolution && <div className="border-t border-gray-200 px-5 py-3 dark:border-gray-700"><p className="text-xs font-medium text-gray-500">{t('resolution')}</p><p className="mt-1 text-sm text-gray-700 dark:text-gray-300">{activeSession.resolution}</p></div>}
        </div>
      )}
      <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-3 dark:border-gray-700"><h2 className="font-semibold text-gray-900 dark:text-white">{t('sessions')}</h2></div>
        {sessionsQuery.isLoading ? <p className="p-5 text-sm text-gray-400">Loading...</p> : sessions.length === 0 ? <p className="p-5 text-sm text-gray-400">{t('noSessions')}</p> : (
          <table className="w-full text-sm"><thead><tr className="border-b border-gray-200 dark:border-gray-700"><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('sessionTitle')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('status')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">{t('messages')}</th><th className="px-5 py-2.5 text-left font-medium text-gray-500">Updated</th><th className="px-5 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{sessions.map((session) => (<tr key={session.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50"><td className="px-5 py-3 font-medium text-gray-900 dark:text-white">{session.title}</td><td className="px-5 py-3"><StatusBadge status={session.status} /></td><td className="px-5 py-3 tabular-nums text-gray-500">{session.messages?.length ?? 0}</td><td className="px-5 py-3 text-gray-500">{new Date(session.updatedAt).toLocaleDateString()}</td><td className="px-5 py-3 text-right"><button onClick={() => setActiveSession(session)} className="text-xs text-brand-600 hover:underline dark:text-brand-400">Open</button></td></tr>))}</tbody></table>
        )}
      </div>
    </div>
  );
}