'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import type { DiscoveryErrorType } from '@pwt-ms/types';
import { getRun, hypervKeys, type HyperVDiscoveryRun } from '@/lib/api/hyperv';
import {
  connectionStatusKey,
  connectionStatusTone,
  errorTypeKey,
  runPollInterval,
  runStatusTone,
  isRunTerminal,
} from '@/lib/hyperv/presentation';
import { ApiErrorAlert, DateTimeText, ToneBadge, Val } from './common';

export function ConnectionStatusBadge({ status }: { status: string | null | undefined }) {
  const t = useTranslations('hyperv');
  const key = connectionStatusKey(status);
  return (
    <ToneBadge tone={connectionStatusTone(status)} title={key === 'unknown' ? t('statusHint.unknown') : undefined}>
      {t(`status.${key}`)}
    </ToneBadge>
  );
}

/** Error type label, the backend message and an actionable explanation. */
export function ErrorExplanation({ errorType, message, compact }: {
  errorType: DiscoveryErrorType | string | null | undefined;
  message: string | null | undefined;
  compact?: boolean;
}) {
  const t = useTranslations('hyperv');
  const key = errorTypeKey(errorType);
  if (!key && !message) return null;
  return (
    <div className="space-y-1 text-sm">
      {key && <p className="font-medium">{t(`errorType.${key}`)}</p>}
      {message && <p className="break-words font-mono text-xs">{message}</p>}
      {key && !compact && <p className="text-xs opacity-90">{t(`errorExplain.${key}`)}</p>}
    </div>
  );
}

export function RunStatusBadge({ status }: { status: string }) {
  const t = useTranslations('hyperv.runStatus');
  const known = ['queued', 'running', 'succeeded', 'partial', 'failed'].includes(status);
  return (
    <ToneBadge tone={runStatusTone(status)}>
      {(status === 'queued' || status === 'running') && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}
      {known ? t(status) : status}
    </ToneBadge>
  );
}

export function RunWarnings({ warnings }: { warnings: HyperVDiscoveryRun['warnings'] | null | undefined }) {
  const t = useTranslations('hyperv.run');
  const [open, setOpen] = useState(false);
  const list = warnings ?? [];
  if (list.length === 0) return <span className="text-xs text-gray-500">{t('warningsCount', { count: 0 })}</span>;
  return (
    <div className="text-xs">
      <button type="button" onClick={() => setOpen((v) => !v)} className="font-medium text-amber-700 underline dark:text-amber-300">
        {t('warningsCount', { count: list.length })} · {open ? t('hideWarnings') : t('showWarnings')}
      </button>
      {open && (
        <ul className="mt-1 space-y-1">
          {list.map((w, i) => (
            <li key={i} className="break-words">
              <span className="font-mono text-gray-500">[{w.scope}{w.ref ? `: ${w.ref}` : ''}]</span> {w.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Compact summary of one run (status, times, VM count, error, warnings). */
export function RunSummary({ run }: { run: HyperVDiscoveryRun }) {
  const t = useTranslations('hyperv.run');
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
        <RunStatusBadge status={run.status} />
        <span>{t('queuedAt')}: <DateTimeText value={run.queuedAt} /></span>
        {run.startedAt && <span>{t('startedAt')}: <DateTimeText value={run.startedAt} /></span>}
        {run.finishedAt && <span>{t('finishedAt')}: <DateTimeText value={run.finishedAt} /></span>}
        {isRunTerminal(run.status) && <span>{t('vmCount')}: <Val value={run.vmCount} /></span>}
      </div>
      {run.status === 'partial' && <p className="text-xs text-amber-700 dark:text-amber-300">{t('partialHint')}</p>}
      {run.status === 'failed' && (
        <div className="rounded border border-red-200 bg-red-50 p-2 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          <ErrorExplanation errorType={run.errorType} message={run.errorMessage} />
          <p className="mt-1 text-xs">{t('failedHint')}</p>
        </div>
      )}
      <RunWarnings warnings={run.warnings} />
    </div>
  );
}

/**
 * Polls `GET /runs/:runId` every 2 s until the run is terminal, then calls
 * `onFinished` once (callers invalidate host/VM queries there).
 */
export function RunTracker({ runId, onFinished, onDismiss }: {
  runId: string;
  onFinished?: (run: HyperVDiscoveryRun) => void;
  onDismiss?: () => void;
}) {
  const t = useTranslations('hyperv.run');
  const notified = useRef(false);
  const query = useQuery({
    queryKey: hypervKeys.run(runId),
    queryFn: () => getRun(runId),
    refetchInterval: (q) => runPollInterval(q.state.data?.status),
    refetchIntervalInBackground: false,
  });

  const run = query.data;
  useEffect(() => {
    if (run && isRunTerminal(run.status) && !notified.current) {
      notified.current = true;
      onFinished?.(run);
    }
  }, [run, onFinished]);

  return (
    <div className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
          {t('title')} <span className="font-mono font-normal text-gray-500">{runId}</span>
        </p>
        {onDismiss && run && isRunTerminal(run.status) && (
          <button type="button" onClick={onDismiss} className="text-xs text-gray-500 underline">{t('dismiss')}</button>
        )}
      </div>
      {query.isLoading && <p className="text-xs text-gray-500">{t('polling')}</p>}
      {query.isError && <ApiErrorAlert error={query.error} title={t('pollFailed')} onRetry={() => void query.refetch()} />}
      {run && <RunSummary run={run} />}
    </div>
  );
}
