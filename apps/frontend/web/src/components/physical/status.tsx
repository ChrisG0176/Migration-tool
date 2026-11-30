'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import type { PhysicalDiscoveryWarning } from '@pwt-ms/types';
import { getServerRun, physicalKeys, type PhysicalDiscoveryRun, type PhysicalServerSummary } from '@/lib/api/physical';
import { isRunTerminal, runPollInterval } from '@/lib/hyperv/presentation';
import {
  errorTypeForPhysicalStatus,
  gapReasonKey,
  isFailureStatus,
  physicalErrorTypeKey,
  physicalStatusKey,
  physicalStatusTone,
} from '@/lib/physical/presentation';
import { ApiErrorAlert, DateTimeText, ToneBadge, Val } from '@/components/hyperv/common';
import { RunStatusBadge } from '@/components/hyperv/status';

export function PhysicalStatusBadge({ status }: { status: string | null | undefined }) {
  const t = useTranslations('physical');
  const key = physicalStatusKey(status);
  return (
    <ToneBadge tone={physicalStatusTone(status)} title={key === 'unknown' ? t('statusHint.unknown') : undefined}>
      {t(`status.${key}`)}
    </ToneBadge>
  );
}

/** Error type label, the sanitised backend message and what the user can do. */
export function PhysicalErrorExplanation({ errorType, message, compact }: {
  errorType: string | null | undefined;
  message: string | null | undefined;
  compact?: boolean;
}) {
  const t = useTranslations('physical');
  const key = physicalErrorTypeKey(errorType);
  if (!key && !message) return null;
  return (
    <div className="space-y-1 text-sm">
      {key && <p className="font-medium">{t(`errorType.${key}`)}</p>}
      {message && <p className="break-words font-mono text-xs">{message}</p>}
      {key && !compact && <p className="text-xs opacity-90">{t(`errorExplain.${key}`)}</p>}
    </div>
  );
}

/** Last error of a server: falls back to the type implied by its status (§4b mapping). */
export function ServerLastError({ server, compact }: { server: PhysicalServerSummary; compact?: boolean }) {
  const status = physicalStatusKey(server.connectionStatus);
  if (!isFailureStatus(status)) {
    return server.lastErrorMessage
      ? <PhysicalErrorExplanation errorType={server.lastErrorType} message={server.lastErrorMessage} compact={compact} />
      : <span className="text-gray-400">—</span>;
  }
  return (
    <div className="text-red-800 dark:text-red-300">
      <PhysicalErrorExplanation
        errorType={server.lastErrorType ?? errorTypeForPhysicalStatus(status)}
        message={server.lastErrorMessage}
        compact={compact}
      />
    </div>
  );
}

export function GapReasonLabel({ reason }: { reason: string }) {
  const t = useTranslations('physical.gapReason');
  const key = gapReasonKey(reason);
  return <>{key ? t(key) : reason}</>;
}

export function PhysicalRunWarnings({ warnings }: { warnings: PhysicalDiscoveryWarning[] | null | undefined }) {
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
              <span className="font-mono text-gray-500">[{w.section}{w.ref ? `: ${w.ref}` : ''}]</span>{' '}
              <span className="italic"><GapReasonLabel reason={w.reason} /></span> — {w.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PhysicalRunSummary({ run }: { run: PhysicalDiscoveryRun }) {
  const t = useTranslations('hyperv.run');
  const tp = useTranslations('physical.run');
  const terminal = isRunTerminal(run.status);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
        <RunStatusBadge status={run.status} />
        <span>{t('queuedAt')}: <DateTimeText value={run.queuedAt} /></span>
        {run.startedAt && <span>{t('startedAt')}: <DateTimeText value={run.startedAt} /></span>}
        {run.finishedAt && <span>{t('finishedAt')}: <DateTimeText value={run.finishedAt} /></span>}
        {terminal && run.status !== 'failed' && (
          <>
            <span>{tp('diskCount')}: <Val value={run.diskCount} /></span>
            <span>{tp('findingsCount')}: <Val value={run.findingsCount} /></span>
            <span>{tp('blockerCount')}: <Val value={run.blockerCount} /></span>
          </>
        )}
      </div>
      {run.status === 'partial' && <p className="text-xs text-amber-700 dark:text-amber-300">{tp('partialHint')}</p>}
      {run.status === 'failed' && (
        <div className="rounded border border-red-200 bg-red-50 p-2 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          <PhysicalErrorExplanation errorType={run.errorType} message={run.errorMessage} />
          <p className="mt-1 text-xs">{t('failedHint')}</p>
        </div>
      )}
      <PhysicalRunWarnings warnings={run.warnings} />
    </div>
  );
}

/** Polls `GET runs/:runId` every 2 s until terminal, then calls `onFinished` once. */
export function PhysicalRunTracker({ runId, onFinished, onDismiss }: {
  runId: string;
  onFinished?: (run: PhysicalDiscoveryRun) => void;
  onDismiss?: () => void;
}) {
  const t = useTranslations('hyperv.run');
  const notified = useRef(false);
  const query = useQuery({
    queryKey: physicalKeys.run(runId),
    queryFn: () => getServerRun(runId),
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
      {run && <PhysicalRunSummary run={run} />}
    </div>
  );
}
