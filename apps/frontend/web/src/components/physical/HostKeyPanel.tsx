'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { physicalKeys, resetServerHostKey, type PhysicalServerSummary } from '@/lib/api/physical';
import { hostKeyState } from '@/lib/physical/presentation';
import {
  Modal,
  Notice,
  Section,
  dangerButtonClass,
  secondaryButtonClass,
} from '@/components/hyperv/common';
import { ServerApiError } from './server-operations';

/** Linux SSH host key pinning (ADR-013). Reset is admin-only and audited by the backend. */
export function HostKeyPanel({ server, canReset }: { server: PhysicalServerSummary; canReset: boolean }) {
  const t = useTranslations('physical.hostKey');
  const th = useTranslations('hyperv.common');
  const qc = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const state = hostKeyState(server);

  const mutation = useMutation({
    mutationFn: () => resetServerHostKey(server.id),
    onSuccess: () => {
      setConfirmOpen(false);
      void qc.invalidateQueries({ queryKey: physicalKeys.server(server.id) });
      void qc.invalidateQueries({ queryKey: physicalKeys.servers(server.migrationProjectId) });
    },
  });

  if (state === 'not-applicable') return null;

  return (
    <Section
      title={<span className="flex items-center gap-2"><KeyRound className="h-4 w-4" aria-hidden /> {t('title')}</span>}
      actions={
        canReset ? (
          <button
            type="button"
            className={dangerButtonClass}
            onClick={() => { mutation.reset(); setAcknowledged(false); setConfirmOpen(true); }}
          >
            {t('reset')}
          </button>
        ) : undefined
      }
    >
      <div className="space-y-3 text-sm">
        {state === 'mismatch' && (
          <div role="alert" className="flex gap-2 rounded-lg border border-red-400 bg-red-50 p-3 text-red-900 dark:border-red-700 dark:bg-red-950/50 dark:text-red-200">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <div className="space-y-1">
              <p className="font-semibold">{t('mismatchTitle')}</p>
              <p>{t('mismatchBody')}</p>
              <p>{canReset ? t('mismatchAdmin') : t('mismatchNonAdmin')}</p>
            </div>
          </div>
        )}
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t('fingerprint')}</p>
          {server.sshHostKeySha256 ? (
            <p className="break-all font-mono text-sm text-gray-900 dark:text-gray-100">{server.sshHostKeySha256}</p>
          ) : (
            <p className="italic text-gray-500">{t('notPinned')}</p>
          )}
        </div>
        <p className="text-xs text-gray-600 dark:text-gray-400">{server.sshHostKeySha256 ? t('pinnedNote') : t('notPinnedNote')}</p>
        {!canReset && state !== 'not-pinned' && <p className="text-xs text-gray-500">{t('adminOnly')}</p>}
        {mutation.isSuccess && <Notice tone="success">{t('resetDone')}</Notice>}
      </div>

      <Modal open={confirmOpen} title={t('confirmTitle', { address: server.address })} onClose={() => setConfirmOpen(false)} wide>
        <div className="space-y-3 text-sm text-gray-700 dark:text-gray-300">
          <p>{t('confirmBody1')}</p>
          <p>{t('confirmBody2')}</p>
          <p className="font-medium">{t('confirmBody3')}</p>
          {server.sshHostKeySha256 && (
            <p>{t('currentPin')}: <span className="break-all font-mono text-xs">{server.sshHostKeySha256}</span></p>
          )}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
            <span>{t('confirmAck')}</span>
          </label>
          {mutation.isError && <ServerApiError op="resetHostKey" error={mutation.error} title={t('resetFailed')} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={secondaryButtonClass} onClick={() => setConfirmOpen(false)}>{th('cancel')}</button>
            <button type="button" className={dangerButtonClass} disabled={!acknowledged || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? t('resetting') : t('confirmReset')}
            </button>
          </div>
        </div>
      </Modal>
    </Section>
  );
}
