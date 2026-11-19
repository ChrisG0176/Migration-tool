'use client';

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Play, PlugZap } from 'lucide-react';
import {
  discoverHost,
  hypervKeys,
  testHostConnection,
  type HyperVDiscoveryRun,
  type HyperVHostRecord,
  type TestConnectionResult,
} from '@/lib/api/hyperv';
import { ApiErrorAlert, secondaryButtonClass } from './common';
import { ErrorExplanation, RunTracker } from './status';

type TestOutcome = { result: TestConnectionResult } | { error: unknown };

/**
 * Per-host test-connection / discover state, so several hosts can be tested
 * or discovered in parallel and each shows its own inline result.
 */
export function useHostOperations(projectId: string) {
  const qc = useQueryClient();
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestOutcome>>({});
  const [queuing, setQueuing] = useState<Record<string, boolean>>({});
  const [runs, setRuns] = useState<Record<string, string>>({});
  const [discoverErrors, setDiscoverErrors] = useState<Record<string, unknown>>({});

  const refreshHost = useCallback((hostId: string) => {
    void qc.invalidateQueries({ queryKey: hypervKeys.hosts(projectId) });
    void qc.invalidateQueries({ queryKey: hypervKeys.host(hostId) });
    void qc.invalidateQueries({ queryKey: hypervKeys.hostRuns(hostId) });
  }, [qc, projectId]);

  const test = useCallback(async (hostId: string) => {
    setTesting((s) => ({ ...s, [hostId]: true }));
    setTests(({ [hostId]: _drop, ...rest }) => rest);
    try {
      const result = await testHostConnection(hostId);
      setTests((s) => ({ ...s, [hostId]: { result } }));
    } catch (error) {
      setTests((s) => ({ ...s, [hostId]: { error } }));
    } finally {
      setTesting((s) => ({ ...s, [hostId]: false }));
      // The backend updates connectionStatus and records a test-connection run.
      refreshHost(hostId);
    }
  }, [refreshHost]);

  const discover = useCallback(async (hostId: string) => {
    setQueuing((s) => ({ ...s, [hostId]: true }));
    setDiscoverErrors(({ [hostId]: _drop, ...rest }) => rest);
    try {
      const { runId } = await discoverHost(hostId);
      setRuns((s) => ({ ...s, [hostId]: runId }));
      void qc.invalidateQueries({ queryKey: hypervKeys.hostRuns(hostId) });
    } catch (error) {
      setDiscoverErrors((s) => ({ ...s, [hostId]: error }));
    } finally {
      setQueuing((s) => ({ ...s, [hostId]: false }));
    }
  }, [qc]);

  const onRunFinished = useCallback((hostId: string, _run: HyperVDiscoveryRun) => {
    refreshHost(hostId);
    void qc.invalidateQueries({ queryKey: ['hyperv', 'vms'] });
    void qc.invalidateQueries({ queryKey: hypervKeys.hostSwitches(hostId) });
  }, [qc, refreshHost]);

  const dismiss = useCallback((hostId: string) => {
    setTests(({ [hostId]: _a, ...rest }) => rest);
    setRuns(({ [hostId]: _b, ...rest }) => rest);
    setDiscoverErrors(({ [hostId]: _c, ...rest }) => rest);
  }, []);

  const hasActivity = (hostId: string) =>
    hostId in tests || hostId in runs || hostId in discoverErrors || !!testing[hostId];

  return { testing, tests, queuing, runs, discoverErrors, test, discover, onRunFinished, dismiss, hasActivity };
}

export type HostOperations = ReturnType<typeof useHostOperations>;

export function HostOperationButtons({ host, ops, disabled }: { host: HyperVHostRecord; ops: HostOperations; disabled: boolean }) {
  const t = useTranslations('hyperv.hosts');
  const testing = !!ops.testing[host.id];
  const queuing = !!ops.queuing[host.id];
  return (
    <>
      <button type="button" className={secondaryButtonClass} disabled={disabled || testing} onClick={() => void ops.test(host.id)}>
        {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <PlugZap className="h-3.5 w-3.5" aria-hidden />}
        {testing ? t('testing') : t('test')}
      </button>
      <button type="button" className={secondaryButtonClass} disabled={disabled || queuing} onClick={() => void ops.discover(host.id)}>
        {queuing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
        {queuing ? t('discovering') : t('discover')}
      </button>
    </>
  );
}

/** Inline results: test-connection outcome and the live discovery run. */
export function HostOperationResults({ hostId, ops }: { hostId: string; ops: HostOperations }) {
  const t = useTranslations('hyperv');
  const test = ops.tests[hostId];
  const runId = ops.runs[hostId];
  const discoverError = ops.discoverErrors[hostId];
  if (!test && !runId && !discoverError) return null;
  return (
    <div className="space-y-2">
      {test && 'result' in test && test.result.ok && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200">
          <CheckCircle2 className="h-4 w-4" aria-hidden /> {t('hosts.testOk')}
        </div>
      )}
      {test && 'result' in test && !test.result.ok && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          <p className="mb-1 text-sm font-semibold">{t('hosts.testFailed')}</p>
          <ErrorExplanation errorType={test.result.errorType ?? 'unknown'} message={test.result.message} />
        </div>
      )}
      {test && 'error' in test && <ApiErrorAlert error={test.error} title={t('hosts.testFailed')} />}
      {discoverError !== undefined && <ApiErrorAlert error={discoverError} />}
      {runId && (
        <RunTracker
          runId={runId}
          onFinished={(run) => ops.onRunFinished(hostId, run)}
          onDismiss={() => ops.dismiss(hostId)}
        />
      )}
    </div>
  );
}
