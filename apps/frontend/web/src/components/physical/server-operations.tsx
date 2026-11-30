'use client';

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Play, PlugZap } from 'lucide-react';
import {
  discoverServer,
  physicalKeys,
  serverErrorHintKey,
  testServerConnection,
  type ServerOperation,
  type ServerTestConnectionResult,
} from '@/lib/api/physical';
import { ApiErrorAlert, TriState, secondaryButtonClass } from '@/components/hyperv/common';
import { PhysicalErrorExplanation, PhysicalRunTracker } from './status';

/** Backend error with its message/details/request id plus a §4b-specific action hint. */
export function ServerApiError({ op, error, title, onRetry }: {
  op: ServerOperation;
  error: unknown;
  title?: string;
  onRetry?: () => void;
}) {
  const t = useTranslations('physical.apiError');
  const hint = serverErrorHintKey(op, error);
  return (
    <ApiErrorAlert error={error} title={title} onRetry={onRetry}>
      {hint && <p className="opacity-90">{t(hint)}</p>}
    </ApiErrorAlert>
  );
}

type TestOutcome = { result: ServerTestConnectionResult } | { error: unknown };

/** Per-server test-connection / discover state; each server shows its own inline result. */
export function useServerOperations(projectId: string) {
  const qc = useQueryClient();
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestOutcome>>({});
  const [queuing, setQueuing] = useState<Record<string, boolean>>({});
  const [runs, setRuns] = useState<Record<string, string>>({});
  const [discoverErrors, setDiscoverErrors] = useState<Record<string, unknown>>({});

  const refreshServer = useCallback((serverId: string) => {
    void qc.invalidateQueries({ queryKey: physicalKeys.servers(projectId) });
    void qc.invalidateQueries({ queryKey: physicalKeys.server(serverId) });
    void qc.invalidateQueries({ queryKey: physicalKeys.serverRuns(serverId) });
  }, [qc, projectId]);

  const test = useCallback(async (serverId: string) => {
    setTesting((s) => ({ ...s, [serverId]: true }));
    setTests(({ [serverId]: _drop, ...rest }) => rest);
    try {
      const result = await testServerConnection(serverId);
      setTests((s) => ({ ...s, [serverId]: { result } }));
    } catch (error) {
      setTests((s) => ({ ...s, [serverId]: { error } }));
    } finally {
      setTesting((s) => ({ ...s, [serverId]: false }));
      // The backend updates connectionStatus, may pin the host key, and records a run.
      refreshServer(serverId);
    }
  }, [refreshServer]);

  const discover = useCallback(async (serverId: string) => {
    setQueuing((s) => ({ ...s, [serverId]: true }));
    setDiscoverErrors(({ [serverId]: _drop, ...rest }) => rest);
    try {
      const { runId } = await discoverServer(serverId);
      setRuns((s) => ({ ...s, [serverId]: runId }));
      void qc.invalidateQueries({ queryKey: physicalKeys.serverRuns(serverId) });
    } catch (error) {
      setDiscoverErrors((s) => ({ ...s, [serverId]: error }));
    } finally {
      setQueuing((s) => ({ ...s, [serverId]: false }));
    }
  }, [qc]);

  const dismiss = useCallback((serverId: string) => {
    setTests(({ [serverId]: _a, ...rest }) => rest);
    setRuns(({ [serverId]: _b, ...rest }) => rest);
    setDiscoverErrors(({ [serverId]: _c, ...rest }) => rest);
  }, []);

  const hasActivity = (serverId: string) =>
    serverId in tests || serverId in runs || serverId in discoverErrors || !!testing[serverId];

  return { testing, tests, queuing, runs, discoverErrors, test, discover, refreshServer, dismiss, hasActivity };
}

export type ServerOperations = ReturnType<typeof useServerOperations>;

export function ServerOperationButtons({ serverId, ops, canTest, canDiscover }: {
  serverId: string;
  ops: ServerOperations;
  canTest: boolean;
  canDiscover: boolean;
}) {
  const t = useTranslations('physical.list');
  const testing = !!ops.testing[serverId];
  const queuing = !!ops.queuing[serverId];
  return (
    <>
      {canTest && (
        <button type="button" className={secondaryButtonClass} disabled={testing} onClick={() => void ops.test(serverId)}>
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <PlugZap className="h-3.5 w-3.5" aria-hidden />}
          {testing ? t('testing') : t('test')}
        </button>
      )}
      {canDiscover && (
        <button type="button" className={secondaryButtonClass} disabled={queuing} onClick={() => void ops.discover(serverId)}>
          {queuing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
          {queuing ? t('discovering') : t('discover')}
        </button>
      )}
    </>
  );
}

export function ServerOperationResults({ serverId, ops }: { serverId: string; ops: ServerOperations }) {
  const t = useTranslations('physical');
  const test = ops.tests[serverId];
  const runId = ops.runs[serverId];
  const discoverError = ops.discoverErrors[serverId];
  if (!test && !runId && discoverError === undefined) return null;
  return (
    <div className="space-y-2">
      {test && 'result' in test && test.result.ok && (
        <div role="status" className="space-y-1 rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200">
          <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4" aria-hidden /> {t('list.testOk')}</p>
          <ul className="text-xs">
            {test.result.hostname != null && <li>{t('detail.hostname')}: {test.result.hostname}</li>}
            {test.result.osName != null && <li>{t('detail.osName')}: {test.result.osName}</li>}
            {test.result.elevated !== undefined && <li>{t('detail.elevated')}: <TriState value={test.result.elevated} /></li>}
            {test.result.hostKeyFingerprint && <li>{t('hostKey.fingerprint')}: <span className="font-mono">{test.result.hostKeyFingerprint}</span></li>}
          </ul>
          {test.result.elevated === false && <p className="text-xs">{t('list.testNotElevated')}</p>}
        </div>
      )}
      {test && 'result' in test && !test.result.ok && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          <p className="mb-1 text-sm font-semibold">{t('list.testFailed')}</p>
          <PhysicalErrorExplanation errorType={test.result.errorType ?? 'unknown'} message={test.result.message} />
        </div>
      )}
      {test && 'error' in test && <ServerApiError op="test" error={test.error} title={t('list.testFailed')} />}
      {discoverError !== undefined && <ServerApiError op="discover" error={discoverError} title={t('list.discoverFailed')} />}
      {runId && (
        <PhysicalRunTracker
          runId={runId}
          onFinished={() => ops.refreshServer(serverId)}
          onDismiss={() => ops.dismiss(serverId)}
        />
      )}
    </div>
  );
}
